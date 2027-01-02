import assert from 'node:assert/strict';
import test from 'node:test';
import { getCardLinkState, getSharedCardLink, reportDirectCardStatus } from './cardLink.js';
import { controllerForCommand, getCardController, observeCardController, releaseCardControl, requestCardControl } from './cardController.js';
import { saveInstalledLayoutBackup } from './installedLayoutBackup.js';
import { flashSectionOnCard, postPlaylistControlToCard, startInstalledControl, stopCardLights } from './cardLiveControl.js';

async function bench(t, cardId) {
  const host = '192.168.1.70';
  const card = { id: cardId };
  const status = { app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.9.1',
    buildId: 'b'.repeat(40), runtimePhase: 'ready', cardId, bootId: 'boot-1', knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true, projectId: 'tree', projectHead: 'a'.repeat(64),
    projectRevision: 2, projectFingerprint: 'c'.repeat(16),
    capabilities: { controllerLease: 1, ownerNoTouch: 1 }, controller: { active: false, generation: 0, busy: false } };
  const connect = () => reportDirectCardStatus({ connected: true, host, card, status, allowAdopt: true });
  connect();
  t.after(() => getSharedCardLink().destroy());
  const fetchImpl = async (_, init) => {
    const { action, expectedGeneration } = JSON.parse(init.body);
    return Response.json({ ok: true, cardId, bootId: status.bootId, controller: { active: action !== 'release',
      generation: expectedGeneration + 1, busy: false, expiresInMs: 15000 } });
  };
  const target = getCardLinkState();
  assert.equal((await requestCardControl(target, { fetchImpl })).ok, true);
  const reclaim = async () => {
    assert.equal((await releaseCardControl(target)).ok, true);
    assert.equal((await requestCardControl(target, { take: true, fetchImpl })).ok, true);
  };
  const roundTrip = () => {
    getSharedCardLink().dispatch({ type: 'operation-boundary-lost', reason: 'card-stopped-answering' });
    connect();
    assert.notEqual(getCardLinkState().operationGeneration, target.operationGeneration);
  };
  return { host, reclaim, roundTrip };
}

test('a Timeline menu for one project cannot step another playlist even if its head stayed the same', async t => {
  const id = 'lw-10aa20230114';
  const { host, reclaim } = await bench(t, id);
  const original = getCardLinkState().readiness;
  const posts = [];
  const next = readStatusImpl => postPlaylistControlToCard('next', {
    host, expectedCardId: id, expectedProjectId: 'tree', readStatusImpl, autoDiscover: false,
    authority: { request: async (path, init) => { posts.push(init.body); return { ok: true }; } },
  });
  for (const changed of [{ projectId: 'mandala' }, { projectId: '' }, { cardId: 'lw-10aa20230115' },
    { projectHead: 'foreign' }, { bootId: 'new' }, { commandReady: false }]) {
    await assert.rejects(next(async () => ({ ...original, ...changed })));
  }
  await assert.rejects(next(async () => { await reclaim(); return original; }));
  let current = true;
  await assert.rejects(postPlaylistControlToCard('next', {
    host, expectedCardId: id, expectedProjectId: 'tree', previewStillCurrent: () => current,
    readStatusImpl: async () => { current = false; return original; },
    authority: { request: async (path, init) => { posts.push(init.body); return { ok: true }; } },
  }));
  assert.deepEqual(posts, []);
  await next(async () => ({ ...original }));
  assert.deepEqual(posts, [{ playlist: 'next' }]);
});

test('a delayed Stop cannot turn the lights off on a newly claimed grant', async t => {
  const { host, reclaim } = await bench(t, 'lw-10aa20230001');
  let posts = 0;
  await assert.rejects(stopCardLights({ host, suspendLightsImpl: reclaim,
    pushImpl: async () => { posts++; throw new Error('a stale Stop was posted'); },
  }), { reason: 'controller-changed' });
  assert.equal(posts, 0);
});

test('an installed look is named only on confirmation under its original grant', async t => {
  const id = 'lw-10aa20230004';
  const { reclaim } = await bench(t, id);
  const operation = await startInstalledControl(getCardLinkState());
  assert.equal(getCardController(id).source, '');
  operation.confirm({ id: 'ocean', label: 'Ocean' });
  assert.equal(getCardController(id).source, 'Ocean');
  assert.equal(getCardController(id).screen, 'Card');
  await reclaim();
  assert.throws(() => operation.confirm({ id: 'fire', label: 'Fire' }), { reason: 'controller-changed' });
  assert.equal(getCardController(id).source, '');
});

test('a drawer press waits for the manual install backup and uses its verified head only', async t => {
  const id = 'lw-10aa20230005';
  const { host } = await bench(t, id);
  const link = getCardLinkState();
  const status = link.readiness;
  const operation = await startInstalledControl(link);
  const commit = await controllerForCommand(link, '/api/projects/commit');
  const head = 'f'.repeat(64);
  let completed;
  const copy = saveInstalledLayoutBackup({
    host, project: { id: status.projectId }, prepared: { cardId: id, config: { ...status, piece: { id: status.projectId } } },
    getAuthority: () => ({ cardId: id, bootId: status.bootId, request: async () => status }),
    read: async ({ emptyResult }) => emptyResult,
    write: () => new Promise(resolve => { completed = resolve; }),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof completed, 'function');
  let ready = false;
  const sending = operation.beforeWrite().then(() => { ready = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ready, false, 'the press is held while its own backup is in flight');
  commit.accepted({ expectedHead: status.projectHead, contentHash: head });
  completed({ ok: true, verifiedHead: head });
  await copy;
  observeCardController(getCardLinkState());
  await sending;
  assert.equal(getCardLinkState().readiness.projectHead, head);
  operation.check();
  operation.confirm({ id: 'fire', label: 'Fire' });
  assert.equal(getCardController(id).source, 'Fire');
  reportDirectCardStatus({ connected: true, host, card: { id },
    status: { ...status, projectHead: 'c'.repeat(64) }, allowAdopt: true });
  await assert.rejects(operation.beforeWrite(), { reason: 'controller-changed' });
});

test('a zone flash cannot restore brightness after leaving and returning to the same card', async t => {
  const { host, roundTrip } = await bench(t, 'lw-10aa20230002');
  const posts = [];
  const result = await flashSectionOnCard({ host, zoneId: 'left', zones: [{ id: 'left' }, { id: 'right', brightness: 0.5 }],
    sleep: roundTrip, postControlImpl: async patch => posts.push(patch),
  });
  assert.equal(posts.length, 1);
  assert.deepEqual(result.restored, []);
});

test('a zone read started on the previous grant cannot start a new flash', async t => {
  const { host, reclaim } = await bench(t, 'lw-10aa20230003');
  let posts = 0;
  await assert.rejects(flashSectionOnCard({ host, zoneId: 'left',
    readZonesImpl: async () => { await reclaim(); return { zones: [{ id: 'left' }, { id: 'right', brightness: 0.5 }] }; },
    sleep: async () => {}, postControlImpl: async () => { posts++; },
  }), { reason: 'controller-changed' });
  assert.equal(posts, 0);
});

// The editor's journey snapshot can outlive a live save on the same boot.
// Only the current zone response knows what a section pulse may restore.
function pulse(host, expectedCardId, level, change = {}) {
  const zones = [
    { id: 'inner', brightness: 1, ranges: [{ start: 0, count: 6 }] },
    { id: 'outer', brightness: 0.8, ranges: [{ start: 6, count: 6 }] },
  ];
  const current = { blackout: false, zones: structuredClone(zones) };
  const outer = current.zones[1];
  Object.assign(outer, { brightness: level }, change);
  const posts = [];
  const run = overrides => flashSectionOnCard({
    host, expectedCardId, zoneId: 'inner', zones,
    readZonesImpl: async () => structuredClone(current),
    postControlImpl: async payload => { posts.push(payload); outer.brightness = payload.brightness; },
    sleep: async () => {}, ...overrides,
  });
  return { run, posts, outer, current };
}

test('after a same-boot save, the section pulse dims and restores the current level, not the old display cache', async t => {
  const id = 'lw-10aa20230120';
  const { host } = await bench(t, id);
  const { run, posts } = pulse(host, id, 0.4);
  await run();
  assert.deepEqual(posts, [0.4 * 0.2, 0.4].map(brightness => ({ zone: 'outer', syncZones: false, brightness })));
});

test('a section pulse never lights an off or blacked-out neighbor or raises a dim one', async t => {
  const id = 'lw-10aa20230121';
  const { host } = await bench(t, id);
  for (const [level, extra] of [[0], [0.01], [0.05], [0.6, { blackout: true }], [0.4, { patternId: 'off' }]]) {
    const { run, posts } = pulse(host, id, level, extra);
    const result = await run({ sleep: () => assert.fail('nothing to dim') });
    assert.equal(result.flashed, false);
    assert.deepEqual(posts, []);
  }
});

test('a section pulse refuses missing or invalid levels, changed layout and global blackout', async t => {
  const id = 'lw-10aa20230122';
  const { host } = await bench(t, id);
  for (const edit of [
    ...[undefined, null, '1', NaN, -0.1, 1.1].map(value => p => { p.outer.brightness = value; }),
    p => { p.current.blackout = true; },
    p => { p.outer.id = 'other'; },
    p => { p.outer.ranges[0].count--; },
    p => { p.current.zones[0].ranges[0].start++; },
    p => { p.current.zones.push(p.outer); },
    p => { p.current.cardId = 'lw-10aa20230126'; },
    p => { p.current.bootId = 'other-boot'; },
  ]) {
    const p = pulse(host, id, 0.6);
    edit(p);
    const result = await p.run();
    assert.equal(result.flashed, false);
    assert.deepEqual(p.posts, []);
  }
});

test('a new level or blackout during a section pulse wins over restore', async t => {
  const id = 'lw-10aa20230123';
  const { host } = await bench(t, id);
  for (const edit of [
    p => { p.outer.brightness = 0.15; }, p => { p.outer.blackout = true; },
    p => { p.current.blackout = true; }, p => { p.outer.ranges[0].count--; },
  ]) {
    const p = pulse(host, id, 0.4);
    const result = await p.run({ sleep: () => edit(p) });
    assert.equal(p.posts.length, 1);
    assert.deepEqual(result.restored, []);
  }
});

test('a dropped restore read can be checked once without repeating either write', async t => {
  const id = 'lw-10aa20230124';
  const { host } = await bench(t, id);
  for (const outcome of ['answered', 'silent', 'refused']) {
    const p = pulse(host, id, 0.4);
    let reads = 0;
    const result = await p.run({ readZonesImpl: async () => {
      reads++;
      if (reads === 1) return structuredClone(p.current);
      if (outcome === 'refused') throw Object.assign(new Error('Denied'), { status: 403 });
      if (reads === 2 || outcome === 'silent') throw Object.assign(new Error('No answer'), { reason: 'timeout' });
      return { zones: [p.current.zones[0], { ...p.outer, brightness: Math.fround(p.outer.brightness) }] };
    } });
    assert.equal(reads, outcome === 'refused' ? 2 : 3);
    assert.equal(p.posts.length, outcome === 'answered' ? 2 : 1);
    assert.deepEqual(result.restored, outcome === 'answered' ? ['outer'] : []);
  }
});

test('a section pulse does not inherit a later selection, reboot, or grant', async t => {
  const id = 'lw-10aa20230125';
  const { host, reclaim, roundTrip } = await bench(t, id);
  const p = pulse(host, id, 0.7);
  assert.equal((await p.run({ expectedBootId: 'other' })).flashed, false);
  assert.equal((await p.run({ expectedCardId: 'lw-10aa20230126' })).flashed, false);
  assert.equal((await p.run({ readZonesImpl: async () => { await reclaim(); return p.current; } })).flashed, false);
  await assert.rejects(p.run({ previewStillCurrent: () => false }), { reason: 'superseded' });
  assert.equal(p.posts.length, 0);
  const result = await p.run({ sleep: roundTrip });
  assert.equal(p.posts.length, 1);
  assert.deepEqual(result.restored, []);
});
