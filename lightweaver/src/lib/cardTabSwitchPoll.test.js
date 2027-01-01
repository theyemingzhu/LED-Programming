import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as tabs from './cardTabs.js';
import { pieceFromReads, readCardTab } from './placeSession.js';
import { pickerCardFromStatus } from './cardPicker.js';
import { wifiJoinPending } from './wifiJoinPending.js';

const source = readFileSync(new URL('../v3/CardTabsContext.jsx', import.meta.url), 'utf8');
const hook = source.slice(source.indexOf('const tabAnswer ='), source.indexOf('export function CardTabsProvider'));
const A = 'lw-40402bad4f7c', B = 'lw-283e4e8fee68', C = 'lw-aabbccddeeff';
function connected(id) {
  const readiness = {
    cardId: id, bootId: 'boot-' + id, app: 'Lightweaver', firmwareVersion: '1.9.1', buildId: 'build',
    provisioningContractVersion: 1, runtimePhase: 'ready', commandReady: true, playbackReady: true,
    knownGoodProject: true, outputReady: true, capabilities: { exactWrites: { version: 1 } },
    projectId: 'piece-' + id, projectRevision: 3, projectFingerprint: 'f'.repeat(32), projectHead: 'a'.repeat(64),
    currentLookId: 'ocean', currentPatternId: 'ocean',
  };
  return { card: { id }, host: id + '.local', transport: 'direct', state: 'connected-direct',
    validatedBootId: readiness.bootId, readiness, expectedCard: { id, pickerSelectionId: id + '-choice' } };
}

// Mount the real inactive-card poll for the new selection. Both HTTP replies
// and the 400 ms first check are controlled independently of the switch.
function afterSwitch(t, { extra = false, reply = body => body, during = () => {} } = {}) {
  const previous = connected(A), live = connected(B);
  const opening = { cardId: B };
  let pending = opening;
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const rows = (extra ? [A, B, C] : [A, B]).map(id => ({
    id, host: connected(id).host, projectId: connected(id).readiness.projectId, exactWrites: true,
  }));
  const calls = [];
  const fetchImpl = async url => {
    const { hostname, pathname } = new URL(url);
    calls.push(pathname);
    const id = hostname.split('.')[0];
    const body = pathname === '/api/status' ? connected(id).readiness
      : { currentId: 'ocean', patterns: [{ id: 'ocean', label: 'Ocean' }] };
    return Response.json(await reply(body, pathname, id));
  };
  let reset;
  const deps = {
    ...tabs, hostsOf: tabs.cardTabHosts, getCardLinkState: () => live, currentCardSwitch: () => pending,
    pieceFromReads, pickerCardFromStatus, wifiJoinPending, document, CARD_LOOK_MS: 30000, PLACE_TIMEOUT_MS: 4000,
    canPushDirectlyToCard: () => true, readCardTab: (row, options) => readCardTab(row, { ...options, fetchImpl }),
    useRef: current => ({ current }), useCallback: fn => fn, useMemo: fn => fn(),
    useState: value => [typeof value === 'function' ? value() : extra && typeof value === 'object'
      ? { [C]: { piece: pieceFromReads({ cardId: C }, connected(C).host, connected(C).readiness),
        poll: { checkedAt: Date.now(), bootId: connected(C).validatedBootId } } } : value, () => {}],
    noteSeenCard() {}, useEffect: fn => fn(), useLayoutEffect(fn) {
      let unmount = fn();
      reset = () => { pending = opening; unmount(); unmount = fn(); pending = null; };
      t.after(() => unmount());
    },
  };
  const mount = Function(...Object.keys(deps), hook + '\nreturn useOtherCards;')(...Object.values(deps));
  const target = pieceFromReads({ id: B, cardId: B }, live.host, live.readiness);
  const switched = { opening, previous, target, current: () => true };
  let next = null;
  during({ live, switched, pending: value => { next = value; }, document, rows });
  const { look } = mount(rows, B, [], B);
  pending = next;
  return { calls, look, switched, live, document, reset };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('a settled tab switch does not poll the card just left twice in 400 ms', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { calls, look, switched } = afterSwitch(t);
  await look(switched);
  const pair = ['/api/status', '/api/patterns'];
  assert.deepEqual(calls, pair);
  t.mock.timers.tick(400);
  await flush();
  assert.deepEqual(calls, pair, 'the queued first poll repeated an exact inactive-card check');
  t.mock.timers.tick(29600);
  await flush();
  assert.deepEqual(calls, [...pair, ...pair], 'the regular poll stays on time');
});

for (const [name, during] of Object.entries({
  'an ordinary refresh': ({ switched }) => { delete switched.opening; },
  'a different press': ({ switched }) => { switched.opening = { cardId: B }; },
  'an unverified editor': ({ switched }) => { switched.current = () => false; },
  'a changed destination boot': ({ switched }) => { switched.target.bootId = 'old'; },
  'a changed destination route': ({ live }) => { live.host = 'other.local'; },
  'another switch': ({ pending }) => pending({ cardId: C }),
  'a missed heartbeat': ({ live }) => { live.missedPings = 1; },
  'a pending connection check': ({ live }) => { live.requiresStableRevalidation = true; },
  'a missing route': ({ rows }) => rows.push({ id: C }),
  'an alternate route still possible': ({ rows }) => { rows[0].hostname = 'elsewhere.local'; },
})) test('the scheduled tab check survives ' + name, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { calls, look, switched } = afterSwitch(t, { during });
  await look(switched);
  const immediate = calls.length;
  t.mock.timers.tick(400);
  await flush();
  assert.ok(calls.length > immediate);
});

for (const [name, alter] of Object.entries({
  'unavailable status': () => { throw new TypeError('no network'); },
  'different physical ID': row => ({ ...row, cardId: B }),
  'other boot': row => ({ ...row, bootId: 'new' }),
  'changed project': row => ({ ...row, projectId: 'another' }),
  'different project head': row => ({ ...row, projectHead: 'changed' }),
  'missing exact writes': row => ({ ...row, capabilities: {} }),
  'missing pattern reply': row => { if (row.patterns) throw new TypeError('offline'); return row; },
  'changed current look': row => row.patterns ? { ...row, currentId: 'fire' } : row,
  'other boot on patterns': row => row.patterns ? { ...row, bootId: 'old' } : row,
  'failed patterns': row => row.patterns ? { ...row, ok: false } : row,
  'all exact': row => row,
})) test('the whole inactive list must answer before replacing its timer · ' + name, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { calls, look, switched } = afterSwitch(t, { extra: true, reply: (row, path, id) => id === C ? alter(row) : row });
  await look(switched);
  const immediate = calls.length;
  t.mock.timers.tick(400);
  await flush();
  assert.equal(calls.length, name === 'all exact' ? immediate : 2 * immediate);
});

for (const [name, status, patterns, keepTimer] of [
  ['legacy optional fields omitted', {}, {}, false],
  ['explicit success', { ok: true, errorCode: 0 }, { ok: true }, false],
  ['malformed project readiness', { knownGoodProject: 1 }, {}, true],
  ['malformed command readiness', { commandReady: 'false' }, {}, true],
  ['malformed output readiness', { outputReady: 'true' }, {}, true],
  ['malformed status result', { ok: 'false' }, {}, true],
  ['malformed patterns result', {}, { ok: 1 }, true],
  ['reported error', { ok: true, errorCode: 1 }, {}, true],
  ['malformed error code', { errorCode: '0' }, {}, true],
]) test('a tab poll needs explicit readiness · ' + name, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { calls, look, switched } = afterSwitch(t, {
    reply: (body, path) => ({ ...body, ...(path === '/api/status' ? status : patterns) }),
  });
  await look(switched);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(400);
  await flush();
  assert.equal(calls.length, keepTimer ? 4 : 2);
});

test('a slow first read cannot hold off a scheduled check or retire a newer one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let release;
  const { calls, look, switched } = afterSwitch(t, { reply: async row => {
    if (row.patterns && !release) await new Promise(resolve => { release = resolve; });
    return row;
  } });
  const pending = look(switched);
  await flush();
  t.mock.timers.tick(399);
  await flush();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls.length, 4);
  release();
  await pending;
  assert.equal(calls.length, 4);
});

for (const change of ['timer reset', 'earlier poll', 'new route', 'reboot', 'reselection', 'unmount']) {
  test('keep the first check when the switch has lost its place · ' + change, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    let release;
    const { calls, look, switched, reset, live } = afterSwitch(t, { reply: async row => {
      if (row.patterns && !release && change !== 'earlier poll') await new Promise(resolve => { release = resolve; });
      return row;
    } });
    if (change === 'earlier poll') await look();
    if (change === 'timer reset') reset();
    const pending = look(switched);
    await flush();
    if (change === 'new route') live.host = 'different.local';
    if (change === 'reboot') live.readiness.bootId = live.validatedBootId = 'other';
    if (change === 'reselection') live.expectedCard.pickerSelectionId = 'other';
    if (change === 'unmount') reset();
    release?.();
    await pending;
    const immediate = calls.length;
    t.mock.timers.tick(400);
    await flush();
    assert.equal(calls.length, immediate + 2);
  });
}

test('foreground return supersedes the immediate poll, including while it is reading patterns', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let release;
  const { calls, look, switched, document } = afterSwitch(t, { reply: async row => {
    if (row.patterns && !release) await new Promise(resolve => { release = resolve; });
    return row;
  } });
  const pending = look(switched);
  await flush();
  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  release();
  await pending;
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
  assert.equal(calls.length, 4);
  t.mock.timers.tick(400);
  await flush();
  assert.equal(calls.length, 4);
});
