import assert from 'node:assert/strict';
import test from 'node:test';
import { getSharedCardLink } from './cardLink.js';
import { activateCardTransport, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { cardStorageJson, pushConfigToCard } from './cardPushClient.js';
import { canControlCard, observeCardController, requestCardControl, selectCardController } from './cardController.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

const cardId = 'lw-aabbccddeeff', bootId = 'boot-one', host = '192.168.18.70';
const projectId = 'ring', projectHead = 'c'.repeat(64);
const previous = 'a'.repeat(64), next = 'b'.repeat(64);

async function editor(t, id = cardId) {
  const cardId = id;
  const win = globalThis.window;
  const store = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, exactWritesRequired: true })]]);
  globalThis.window = { location: { protocol: 'https:' }, localStorage: {
    getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key),
  } };
  t.after(() => {
    revokeActiveCardTransportAuthority();
    if (win === undefined) delete globalThis.window;
    else globalThis.window = win;
  });
  const unrelated = t.mock.method(globalThis, 'fetch', () => { throw Error('unrelated request'); });
  const led = { type: 'WS2815', colorOrder: 'RGB', maxMilliamps: 2000, pixels: 12, brightnessLimit: 0.45,
    outputGammaEnabled: true, outputs: [{ id: 'out1', pin: 16, pixels: 12, segments: [{ id: 'run-1', count: 12, direction: 'forward' }] }] };
  const pkg = { format: 'lightweaver-card-runtime-package', config: {
    version: 1, piece: { id: projectId, name: 'Ring' }, projectRevision: 5, projectFingerprint: next, led,
    startupPatternId: 'ocean', looks: [{ id: 'ocean', label: 'Ocean', mode: 'procedural', preset: 'ocean' },
      { id: 'fire', label: 'Fire', mode: 'procedural', preset: 'fire' }],
    zones: [{ id: 'ring', patternId: 'ocean', ranges: [{ start: 0, count: 12 }] }],
  } };
  const status = { app: 'Lightweaver', ok: true, cardId, bootId, projectId, projectHead, projectFingerprint: previous,
    projectRevision: 4, buildId: 'f'.repeat(40), firmwareVersion: '1.9.1', buildNumber: 3570, provisioningContractVersion: 1,
    runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true, streaming: false,
    capabilities: { liveLookSave: 1, exactWrites: { version: 1 }, ownerNoTouch: 1, powerSavesDirectly: 1, segmentsSaveDirectly: 1 },
    currentPatternId: 'fire', lookCount: 1, outputs: structuredClone(led.outputs), led: { type: led.type, pixels: led.pixels,
      colorOrder: led.colorOrder, outputGammaEnabled: true, outputGammaValue: 2.2, maxMilliamps: led.maxMilliamps,
      calibration: { red: 1, green: 1, blue: 1 } },
  };
  const info = { ...structuredClone(status), projectHead: undefined, projectId: undefined, piece: pkg.config.piece,
    ledType: led.type, led: { brightnessLimit: led.brightnessLimit }, maxMilliamps: led.maxMilliamps, pixels: led.pixels };
  const link = { card: { id: cardId }, expectedCard: { id: cardId }, state: 'connected-direct', host, transport: 'direct',
    operationGeneration: 3, disconnectGeneration: 0, validatedBootId: bootId, readiness: structuredClone(status) };
  const calls = [];
  const receipt = { ok: true, requiresReboot: false, liveLookSaved: true, cardId, bootId, stateRevision: 12,
    projectId, projectRevision: 5, projectFingerprint: next, patternId: 'ocean' };
  const f = { pkg, status, info, link, calls, receipt, unrelated, reply: () => Response.json(receipt) };
  t.mock.method(getSharedCardLink(), 'getState', () => { f.onLinkRead?.(); return link; });
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, init });
    if (path === '/api/status') return Response.json(status);
    if (path === '/api/firmware-info') return Response.json(info);
    if (path === '/api/patterns') {
      f.beforeSend?.();
      return Response.json({ patterns: [{ id: 'fire', mode: 'procedural', preset: 'fire' }] });
    }
    if (path === '/api/exact/v1/owner/capability') return f.permission?.() || Response.json({ ok: true, cardId, bootId, capability: 'test-owner' });
    if (path === '/api/exact/v1/config') return f.reply();
    if (path === '/api/exact/v1/reboot') return Response.json({ ok: true });
    throw Error('unexpected route ' + path);
  };
  f.authority = activateCardTransport({ connected: true, host, card: link.card, readiness: link.readiness },
    { link: getSharedCardLink(), acknowledge: false, fetchImpl });
  assert.equal(f.authority.connected, true);
  await f.authority.issueOwnerCapability({ commissioningProof: 'existing editor', expectedProjectHead: projectHead });
  calls.length = 0;
  f.send = overrides => pushConfigToCard(pkg, { host, transport: 'direct', reboot: 'if-needed', fetchImpl, readTries: 1,
    canApply: evidence => evidence.cardId === cardId && evidence.bootId === bootId && evidence.projectFingerprint === previous,
    ...overrides });
  f.writes = () => calls.filter(call => call.init.method === 'POST');
  return f;
}

test('a live look uses the same exact config and current editor grant without a reboot or extra read', async t => {
  const f = await editor(t);
  const result = await f.send();
  assert.deepEqual(result, f.receipt);
  assert.equal(f.writes().length, 1);
  const [{ path, init }] = f.writes();
  assert.equal(path, '/api/exact/v1/config');
  assert.equal(init.body, cardStorageJson(f.pkg));
  assert.equal(init.redirect, 'error');
  for (const [name, value] of Object.entries({ 'Live-Look': previous, 'Expected-Head': projectHead, 'Card-Id': cardId,
    'Boot-Id': bootId, 'Owner-Session': f.authority.ownerSessionId, 'Operation-Generation': '3', Capability: 'test-owner' })) {
    assert.equal(init.headers.get('X-Lightweaver-' + name), value, name);
  }
  assert.deepEqual(f.calls.map(call => call.path), ['/api/status', '/api/firmware-info', '/api/patterns', path]);
});

test('a later save uses the advanced editable head and current fingerprint on the same grant', async t => {
  const f = await editor(t);
  await f.send();
  f.calls.length = 0;
  const head = 'd'.repeat(64);
  f.authority.advanceOwnerCapabilityHead(head);
  for (const source of [f.link.readiness, f.status, f.info]) {
    Object.assign(source, { projectFingerprint: next, projectRevision: 5 });
    if (source !== f.info) source.projectHead = head;
  }
  Object.assign(f.pkg.config, { projectRevision: 6, projectFingerprint: 'e'.repeat(64) });
  Object.assign(f.receipt, { projectRevision: 6, projectFingerprint: 'e'.repeat(64), stateRevision: 13 });
  assert.deepEqual(await f.send({ canApply: evidence => evidence.projectFingerprint === next }), f.receipt);
  assert.equal(f.writes().length, 1);
  const [{ init }] = f.writes();
  assert.equal(init.headers.get('X-Lightweaver-Live-Look'), next);
  assert.equal(init.headers.get('X-Lightweaver-Expected-Head'), head);
});

test('a negotiated normal install reboots once, with no repeat config', async t => {
  const f = await editor(t);
  f.reply = () => Response.json({ ok: true, requiresReboot: true, liveLookSaved: false, cardId, bootId });
  assert.equal((await f.send()).rebooting, true);
  assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config', '/api/exact/v1/reboot']);
});

async function controlledEditor(t, cardId) {
  const f = await editor(t, cardId);
  const claimed = [];
  const controller = { active: true, generation: 1, busy: false, expiresInMs: 15000 };
  for (const report of [f.link.readiness, f.status, f.info]) {
    report.capabilities.controllerLease = 1;
    report.controller = report === f.link.readiness ? { ...controller, active: false, generation: 0, expiresInMs: 0 } : controller;
  }
  t.after(() => {
    selectCardController(null);
    resetCardWriteLeaseRegistryForTests();
  });
  selectCardController(f.link);
  const fetchImpl = async (_, init) => {
    claimed.push(JSON.parse(init.body).action);
    return Response.json({ ok: true, cardId, bootId, controller });
  };
  assert.equal((await requestCardControl(f.link, { fetchImpl, screen: 'Patterns', editor: true })).ok, true);
  await f.authority.issueOwnerCapability({ commissioningProof: 'existing editor', expectedProjectHead: projectHead });
  f.calls.length = 0;
  f.reply = () => Response.json({ ok: true, requiresReboot: true, liveLookSaved: false, cardId, bootId });
  f.claimed = claimed;
  return f;
}

test('a guarded normal install keeps its exact reboot after the controller pauses ordinary control', async t => {
  const f = await controlledEditor(t, 'lw-aabbccddee01');
  const result = await f.send();
  assert.equal(result.rebooting, true);
  assert.equal(result.rebootRequest, 'sent');
  assert.deepEqual(f.claimed, ['claim']);
  assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config', '/api/exact/v1/reboot']);
  const [config, restart] = f.writes();
  for (const header of ['Controller', 'Controller-Generation', 'Card-Id', 'Boot-Id']) {
    const name = 'X-Lightweaver-' + header;
    assert.ok(config.init.headers.get(name));
    assert.equal(restart.init.headers.get(name), config.init.headers.get(name));
  }
  assert.equal(canControlCard(f.link), false);
  assert.equal(f.authority.ownerCapability, '');
});

async function grantBriefPermission(f) {
  f.permission = () => Response.json({ ok: true, cardId: f.link.card.id, bootId, capability: 'brief', expiresInMs: 10 });
  await f.authority.issueOwnerCapability({ commissioningProof: 'existing editor', expectedProjectHead: projectHead });
  f.calls.length = 0;
}

test('a quiet save can finish its normal restart after renewing an expired owner permission', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const id = 'lw-aabbccddee02';
  const f = await controlledEditor(t, id);
  await grantBriefPermission(f);
  t.mock.timers.tick(11);
  assert.equal(f.authority.ownerCapability, '');
  f.permission = () => Response.json({ ok: true, cardId: id, bootId, capability: 'renewed' });
  const result = await f.send({ lookEdit: { projectId, isCurrent: () => true } });
  assert.equal(result.rebootRequest, 'sent');
  assert.deepEqual(f.claimed, ['claim']);
  assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/owner/capability', '/api/exact/v1/config', '/api/exact/v1/reboot']);
});

for (const [index, change] of ['expired', 'other owner', 'project', 'head', 'card', 'boot', 'revoked', 'unsupported'].entries()) {
  test('an accepted config cannot use a changed restart grant: ' + change, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const id = 'lw-aabbccddee1' + index;
    const f = await controlledEditor(t, id);
    if (change === 'expired') await grantBriefPermission(f);
    // First link read after the real controller has accepted the config
    // and paused all commands other than its own restart.
    let changed = false;
    f.onLinkRead = () => {
      if (changed || canControlCard(f.link)) return;
      changed = true;
      if (change === 'expired') t.mock.timers.tick(11);
      if (change === 'other owner') observeCardController({ ...f.link, readiness: { ...f.link.readiness,
        controller: { active: true, generation: 2, busy: false, expiresInMs: 15000 } } });
      if (change === 'project') f.link.readiness.projectRevision++;
      if (change === 'head') f.link.readiness.projectHead = 'd'.repeat(64);
      if (change === 'card') f.link.expectedCard = { id: 'lw-000000000000' };
      if (change === 'boot') f.link.validatedBootId = 'next';
      if (change === 'revoked') f.authority.revoke();
      if (change === 'unsupported') delete f.link.readiness.capabilities.liveLookSave;
    };
    await assert.rejects(f.send(), { reason: 'live-look-unconfirmed' });
    assert.equal(changed, true);
    assert.deepEqual(f.claimed, ['claim']);
    assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config']);
  });
}

test('an unrecognized or lost restart reply under a controller never repeats config or sends reboot', async t => {
  const f = await controlledEditor(t, 'lw-aabbccddee03');
  for (const reply of [() => Response.json({ ok: true, requiresReboot: true }), () => { throw new TypeError('lost'); }]) {
    f.calls.length = 0;
    f.reply = reply;
    await assert.rejects(f.send(), { reason: 'live-look-unconfirmed' });
    assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config']);
    assert.deepEqual(f.claimed, ['claim']);
  }
});

test('missing or contradictory proof, a dropped header and a lost reply never replay or reboot', async t => {
  const f = await editor(t);
  for (const change of [
    ...Object.keys(f.receipt).map(key => ({ [key]: undefined })),
    { ok: false }, { cardId: 'lw-000000000000' }, { bootId: 'another' }, { stateRevision: '12' },
    { stateRevision: 0 }, { stateRevision: 0x100000000 }, { stateRevision: 1.1 }, { patternId: 'fire' },
    { projectRevision: 4 }, { projectId: 'other' }, { projectFingerprint: previous }, { requiresReboot: true },
    { requiresConfirmation: true }, { state: 'staged' }, { rebooting: true }, { liveLookSaved: false },
    () => Response.json({ ok: true, requiresReboot: true }), () => new Response('broken'),
    () => { throw new TypeError('lost'); },
  ]) {
    f.calls.length = 0;
    f.reply = typeof change === 'function' ? change : () => Response.json({ ...f.receipt, ...change });
    await assert.rejects(f.send(), { reason: 'live-look-unconfirmed' });
    assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config']);
    assert.equal(f.unrelated.mock.callCount(), 0);
  }
});

test('a refused live save cannot fall back to a restarted install or a second address', async t => {
  const f = await editor(t);
  for (const status of [409, 423, 503]) {
    f.calls.length = 0;
    f.reply = () => Response.json({ ok: false }, { status });
    await assert.rejects(f.send({ busyRetryMs: 1, busyWaitMs: 6 }), { status });
    assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config']);
    assert.equal(f.unrelated.mock.callCount(), 0);
  }
});

test('a changed head, boot, old installation, grant or later edit stops the config before dispatch', async t => {
  const f = await editor(t);
  const original = structuredClone(f.status);
  for (const patch of [{ projectHead: 'd'.repeat(64) }, { bootId: 'other' }, { projectRevision: 10 },
    { projectId: 'two' }, { projectFingerprint: 'e'.repeat(64) }, { safeMode: true }]) {
    f.calls.length = 0;
    Object.assign(f.status, original, patch);
    await assert.rejects(f.send({ canApply: undefined }), { delivery: 'not-sent' });
    assert.equal(f.writes().length, 0, JSON.stringify(patch));
  }
  delete f.status.safeMode;
  let current = true;
  f.beforeSend = () => { current = false; };
  await assert.rejects(f.send({ canApply: () => current }), { delivery: 'not-sent' });
  f.beforeSend = () => { f.link.expectedCard = { id: 'lw-000000000000' }; };
  await assert.rejects(f.send(), { delivery: 'not-sent' });
  f.link.expectedCard = f.link.card;
  f.beforeSend = () => f.link.disconnectGeneration++;
  await assert.rejects(f.send(), { delivery: 'not-sent' });
  f.beforeSend = () => f.authority.revoke();
  await assert.rejects(f.send(), { delivery: 'not-sent' });
  assert.equal(f.writes().length, 0);
});

test('an older card, a missing grant, a placeholder layout head or a replacement stays on the ordinary path', async t => {
  const f = await editor(t);
  const original = structuredClone(f.link.readiness);
  f.reply = () => Response.json({ ok: true, requiresReboot: true });
  for (const change of [
    () => { f.link.readiness.capabilities.liveLookSave = '1'; },
    () => { delete f.link.readiness.capabilities.liveLookSave; },
    () => { f.link.readiness.projectHead = ''; },
    () => { f.link.readiness.projectHead = previous; },
    () => { f.link.readiness.projectFingerprint = next; },
    () => ({ allowProjectChange: true }), () => ({ allowLayoutChange: true }),
    () => { f.authority.revoke(); },
  ]) {
    f.calls.length = 0;
    f.link.readiness = structuredClone(original);
    assert.equal((await f.send(change())).rebooting, true);
    assert.equal(f.calls[0].path, '/api/firmware-info');
    assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/config', '/api/exact/v1/reboot']);
    const headers = f.writes()[0].init.headers;
    for (const key of ['Live-Look', 'Expected-Head', 'Owner-Session', 'Operation-Generation', 'Capability']) {
      assert.equal(headers.has('X-Lightweaver-' + key), false);
    }
  }
});

test('directly saveable hardware, limits, calibration and non-look features cannot opt in', async t => {
  const f = await editor(t);
  const original = structuredClone(f.pkg.config);
  f.reply = () => Response.json({ ok: true, requiresReboot: true });
  for (const change of [
    config => { config.led.brightnessLimit = 0.7; },
    config => { config.led.maxMilliamps = 4400; },
    config => { config.led.colorOrder = 'GRB'; },
    config => { config.led.outputGammaEnabled = false; },
    config => { config.led.calibration = { red: 0.9, blue: 1, green: 1 }; },
    config => { config.led.outputs[0].pixels++; config.led.pixels++; },
    config => { config.led.outputs[0].segments[0].direction = 'reverse'; },
    config => { config.led.outputs[0].segments[0].count--; },
    config => { config.playlist = []; },
    config => { config.looks[0].mode = 'recorded'; },
  ]) {
    f.calls.length = 0;
    f.pkg.config = structuredClone(original);
    change(f.pkg.config);
    assert.equal((await f.send()).rebooting, true, String(change));
    assert.equal(f.writes()[0].init.headers.has('X-Lightweaver-Live-Look'), false, String(change));
  }
});

test('a lost receipt allows one observation but never an inferred save, even when the new look is visible in status', async t => {
  const f = await editor(t);
  f.reply = () => {
    Object.assign(f.status, { projectRevision: 5, projectFingerprint: next, currentPatternId: 'ocean' });
    throw new TypeError('connection lost');
  };
  await assert.rejects(f.send(), { reason: 'live-look-unconfirmed', message: /reports this look/ });
  assert.deepEqual(f.calls.map(row => row.path), [
    '/api/status', '/api/firmware-info', '/api/patterns', '/api/exact/v1/config', '/api/status',
  ]);
});

test('a changed selection while waiting cannot acknowledge this save or request a restart on the next card', async t => {
  const f = await editor(t);
  f.reply = () => {
    f.link.operationGeneration++;
    return Response.json(f.receipt);
  };
  await assert.rejects(f.send(), { reason: 'live-look-unconfirmed' });
  assert.equal(f.writes().length, 1);
  assert.equal(f.calls.at(-1).path, '/api/exact/v1/config');
});

test('a registered Patterns editor can renew a quiet save after its earlier owner grant expires', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  const f = await editor(t);
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    locks: { request: async (key, options, grant) => grant({}) },
  } });
  t.after(() => {
    selectCardController(null);
    resetCardWriteLeaseRegistryForTests();
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    else delete globalThis.navigator;
  });
  selectCardController(f.link);
  assert.equal((await requestCardControl(f.link, { screen: 'Patterns', editor: true })).ok, true);
  await f.authority.issueOwnerCapability({ commissioningProof: 'existing editor', expectedProjectHead: projectHead });
  f.calls.length = 0;
  assert.deepEqual(await f.send(), f.receipt);
  assert.equal(canControlCard(f.link), true);
  assert.equal(f.writes().length, 1);

  // Installed single patterns have no frame stream to renew the card's
  // 60 s permission. The editor still owns the same controller at 120 s.
  const quiet = async () => {
    for (let i = 0; i < 24; i++) {
      t.mock.timers.tick(5000);
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(canControlCard(f.link), true);
    assert.equal(f.authority.ownerCapability, '');
    f.calls.length = 0;
  };
  await quiet();
  let current = true;
  const lookEdit = { projectId, isCurrent: () => current };
  for (const change of [{ projectHead: 'd'.repeat(64) }, { bootId: 'other' }, { streaming: true }, { streaming: undefined },
    { capabilities: { ...f.status.capabilities, ownerNoTouch: 0 } }]) {
    const original = { ...f.status };
    Object.assign(f.status, change);
    await assert.rejects(f.send({ lookEdit }), { delivery: 'not-sent' });
    assert.equal(f.writes().length, 0);
    Object.assign(f.status, original);
  }
  await assert.rejects(f.send({ lookEdit, canApply: () => false }), { delivery: 'not-sent' });
  current = false;
  await assert.rejects(f.send({ lookEdit }), { delivery: 'not-sent' });
  assert.equal(f.writes().length, 0);
  current = true;
  f.permission = () => Response.json({ ok: false, reason: 'controller-held' }, { status: 409 });
  await assert.rejects(f.send({ lookEdit }), { delivery: 'not-sent' });
  assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/owner/capability']);
  f.calls.length = 0;
  f.permission = () => Response.json({ ok: true, cardId, bootId, capability: 'renewed' });
  assert.deepEqual(await f.send({ lookEdit }), f.receipt);
  assert.deepEqual(f.calls.map(call => call.path), ['/api/status', '/api/firmware-info', '/api/patterns',
    '/api/exact/v1/owner/capability', '/api/exact/v1/config']);
  assert.equal(JSON.parse(f.writes()[0].init.body).expectedProjectHead, projectHead);
  assert.equal(f.writes()[1].init.headers.get('X-Lightweaver-Capability'), 'renewed');
  await quiet();
  f.permission = () => {
    current = false;
    return Response.json({ ok: true, cardId, bootId, capability: 'no-longer-current' });
  };
  await assert.rejects(f.send({ lookEdit }), { delivery: 'not-sent' });
  assert.deepEqual(f.writes().map(row => row.path), ['/api/exact/v1/owner/capability']);
});
