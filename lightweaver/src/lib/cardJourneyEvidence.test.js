import test from 'node:test';
import assert from 'node:assert/strict';

// The store installs its hardware-operation listener at import time, so the
// window has to exist first. Everything below shares that one window.
class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
  clear() { this.map.clear(); }
}

const target = new EventTarget();
globalThis.window = {
  location: { protocol: 'http:', href: 'http://localhost/', hash: '' },
  localStorage: new FakeStorage(),
  sessionStorage: new FakeStorage(),
  CustomEvent,
  addEventListener: (...args) => target.addEventListener(...args),
  removeEventListener: (...args) => target.removeEventListener(...args),
  dispatchEvent: event => target.dispatchEvent(event),
};
globalThis.localStorage = globalThis.window.localStorage;

const {
  freshJourneyEvidence,
  getCardJourneyEvidence,
  hasFreshCardJourneyBlackout,
  hasFreshCardJourneyEvidence,
  invalidateCardJourneyEvidence,
  publishCardJourneyEvidence,
  refreshCardJourneyBlackout,
  refreshCardJourneyEvidence,
  resetCardJourneyEvidence,
  subscribeCardJourneyEvidence,
} = await import('./cardJourneyEvidence.js');
const { beginStudioHardwareOperation } = await import('./studioHardwareOperation.js');

const CARD_LINK = Object.freeze({
  state: 'connected-direct',
  host: '192.168.18.70',
  transport: 'direct',
  card: { id: 'lw-evidence-test' },
  readiness: { cardId: 'lw-evidence-test', bootId: 'boot-1' },
});

test.beforeEach(() => { resetCardJourneyEvidence(); });

test('a tab switch waits to read setup evidence until the editor and card agree', async t => {
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { beginCardSwitch } = await import('./cardSwitch.js');
  const { useSetupJourney } = await import('../hooks/useSetupJourney.js');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    calls.push([path, init.method || 'GET']);
    const json = path === '/api/zones' ? { zones: [{ id: 'all', blackout: true }] } : CARD_LINK.readiness;
    return new Response(JSON.stringify(json));
  });
  const ownerDocument = { nodeType: 9, addEventListener() {} };
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.HTMLIFrameElement = class {};
  const finish = beginCardSwitch(CARD_LINK.card.id, 'Opening');
  t.after(async () => {
    await act(async () => root.unmount());
    finish();
    delete window.HTMLIFrameElement;
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  });
  function Screen({ project }) {
    useSetupJourney({ cardLink: CARD_LINK, project, commissioningFlow: null });
    return null;
  }
  const render = id => act(async () => root.render(React.createElement(Screen, { project: { id } })));
  await render('outgoing');
  await render('incoming');
  assert.deepEqual(calls, [], 'no setup reads under the switch lock');
  await act(async () => finish());
  assert.deepEqual(calls, [['/api/status', 'GET'], ['/api/wiring/status', 'GET'], ['/api/zones', 'GET']]);
  assert.equal(getCardJourneyEvidence().projectId, 'incoming');
  assert.equal(getCardJourneyEvidence().blackout, true);
});

test('automatic frames wait for the current power check, even on the same boot with a cached on report', async t => {
  const { followPowerKey, followPowerHold, checkFollowPower } = await import('../components/layout/hooks/useFollowPower.js');
  const withOutput = byte => ({ ...CARD_LINK, readiness: {
    ...CARD_LINK.readiness, currentPatternId: 'fire', lwOutput: { requestedBrightnessByte: byte, brightnessByte: byte },
  } });
  const lit = withOutput(166);
  const dark = withOutput(0); // physical switch leaves the project and pattern unchanged
  const prior = publishCardJourneyEvidence({ cardLink: lit, projectId: 'piece', blackout: false, zones: [] });
  const replies = [];
  t.mock.method(globalThis, 'fetch', url => {
    assert.match(String(url), /\/api\/zones$/);
    return new Promise(resolve => replies.push(response => resolve({ ok: true, json: async () => response })));
  });
  const first = checkFollowPower(lit, 'piece');
  assert.equal(followPowerHold(lit, null, prior), 'checking-lights');
  replies.shift()({ blackout: true, zones: [{ id: 'left', blackout: false }] });
  const entry = await first;
  assert.equal(followPowerHold(lit, entry), 'lights-off');
  assert.notEqual(followPowerKey(lit), followPowerKey(dark));
  const away = checkFollowPower(dark, 'piece');
  replies.shift()({ blackout: true, zones: [] });
  const off = await away;
  assert.equal(followPowerHold(dark, off), 'lights-off');
  const back = checkFollowPower(lit, 'piece');
  assert.equal(followPowerHold(lit, off), 'lights-off');
  replies.shift()({ blackout: false, zones: [{ id: 'left', blackout: false }] });
  const on = await back;
  assert.equal(followPowerHold(lit, on), '');
  assert.equal(followPowerHold(dark, on), 'checking-lights');
  const dimmer = checkFollowPower(dark, 'piece');
  replies.shift()({ blackout: false, zones: [{ id: 'left', blackout: true }, { id: 'right' }] });
  assert.equal(followPowerHold(dark, await dimmer), '', 'a dimmer set to zero alone is not an off switch');
  const rebooted = { ...lit, readiness: { ...lit.readiness, bootId: 'boot-2' } };
  assert.equal(followPowerHold(rebooted, on), 'checking-lights');
  assert.equal(followPowerHold({ ...lit, card: { id: 'different' } }, on), 'checking-lights');
  assert.equal(replies.length, 0);
});

test('automatic frames tolerate an older card without power information but a failed check never clears off', async t => {
  const { followPowerHold, checkFollowPower } = await import('../components/layout/hooks/useFollowPower.js');
  let response = { ok: true, json: async () => ({ zones: [{ id: 'only' }] }) };
  t.mock.method(globalThis, 'fetch', async () => response);
  assert.equal(followPowerHold(CARD_LINK, await checkFollowPower(CARD_LINK, 'piece')), '');
  response = { ok: false, status: 503 };
  publishCardJourneyEvidence({ cardLink: CARD_LINK, blackout: true, zones: [] });
  assert.equal(followPowerHold(CARD_LINK, await checkFollowPower(CARD_LINK, 'piece')), 'lights-off');
  const modern = { ...CARD_LINK, readiness: { ...CARD_LINK.readiness, lwOutput: { brightnessByte: 166 } } };
  publishCardJourneyEvidence({ cardLink: modern, blackout: false, zones: [] });
  assert.equal(followPowerHold(modern, await checkFollowPower(modern, 'piece')), 'checking-lights');
});

test('a published snapshot is what every subscriber reads', () => {
  const seen = [];
  const unsubscribe = subscribeCardJourneyEvidence(snapshot => seen.push(snapshot));
  publishCardJourneyEvidence({
    cardLink: CARD_LINK,
    projectId: 'lotus-gate',
    status: { projectId: 'lotus-gate' },
    wiringStatus: { state: 'testing', activationId: 'a1' },
    resolutionKind: 'matches-current',
    matchesOpenProject: true,
  });
  unsubscribe();

  const snapshot = getCardJourneyEvidence();
  assert.equal(snapshot.cardId, 'lw-evidence-test');
  assert.equal(snapshot.bootId, 'boot-1');
  assert.equal(snapshot.host, '192.168.18.70');
  assert.equal(snapshot.read, true);
  assert.equal(snapshot.fullRead, true);
  assert.equal(snapshot.matchesOpenProject, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], snapshot);

  publishCardJourneyEvidence({ cardLink: CARD_LINK });
  assert.equal(seen.length, 1, 'an unsubscribed listener stops hearing');
});

test('a snapshot from another boot is not evidence about this one', () => {
  publishCardJourneyEvidence({
    cardLink: CARD_LINK,
    wiringStatus: { state: 'testing', activationId: 'a1' },
  });
  const otherBoot = { ...CARD_LINK, readiness: { cardId: 'lw-evidence-test', bootId: 'boot-2' } };
  const otherCard = { ...CARD_LINK, card: { id: 'lw-somebody-else' }, readiness: { cardId: 'lw-somebody-else', bootId: 'boot-1' } };

  assert.equal(freshJourneyEvidence(getCardJourneyEvidence(), CARD_LINK).read, true);
  assert.equal(freshJourneyEvidence(getCardJourneyEvidence(), otherBoot).read, false);
  assert.equal(freshJourneyEvidence(getCardJourneyEvidence(), otherCard).read, false);
  assert.equal(freshJourneyEvidence(getCardJourneyEvidence(), null).read, false);
  assert.equal(freshJourneyEvidence(getCardJourneyEvidence(), otherBoot).wiringStatus, null);
});

test('a finished hardware operation marks the evidence stale without discarding it', () => {
  publishCardJourneyEvidence({
    cardLink: CARD_LINK,
    wiringStatus: { state: 'testing', activationId: 'a1' },
  });
  assert.equal(hasFreshCardJourneyEvidence(CARD_LINK), true);

  const finish = beginStudioHardwareOperation('wiring-test', globalThis.window);
  assert.equal(getCardJourneyEvidence().stale, false, 'starting an operation does not invalidate');
  finish();

  const snapshot = getCardJourneyEvidence();
  assert.equal(snapshot.stale, true);
  assert.equal(snapshot.read, true, 'the last account is kept until the re-read lands');
  assert.equal(snapshot.wiringStatus.activationId, 'a1');
  assert.equal(hasFreshCardJourneyEvidence(CARD_LINK), false);
});

test('invalidating an empty store changes nothing', () => {
  const before = getCardJourneyEvidence();
  invalidateCardJourneyEvidence();
  assert.equal(getCardJourneyEvidence(), before);
});

test('concurrent refreshes for one card and boot share a single flight', async () => {
  let calls = 0;
  const release = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    calls += 1;
    return new Promise(resolve => release.push(() => resolve({ ok: false, status: 503, json: async () => ({}) })));
  };
  try {
    const first = refreshCardJourneyEvidence({ cardLink: CARD_LINK, reason: 'mount' });
    const second = refreshCardJourneyEvidence({ cardLink: CARD_LINK, reason: 'mount' });
    assert.equal(first, second, 'a second caller joins the flight in progress');
    // Three reads per flight: the status envelope, the wiring status, and the
    // zones envelope (F16 — the blackout fact lives only in /api/zones).
    assert.equal(calls, 3);
    for (const resolve of release) resolve();
    await first;
    // Both card reads failed, so the snapshot records the attempt and nothing
    // more. It must never throw — a screen asking for evidence is not an
    // operation the owner can be shown an error about.
    const snapshot = getCardJourneyEvidence();
    assert.equal(snapshot.read, true);
    assert.equal(snapshot.status, null);
    assert.equal(snapshot.wiringStatus, null);
    assert.equal(snapshot.blackout, false, 'a failed zones read must not assert a blackout that was never seen');

    const third = refreshCardJourneyEvidence({ cardLink: CARD_LINK });
    assert.notEqual(third, first, 'a finished flight does not block the next read');
    for (const resolve of release.splice(0)) resolve();
    await third;
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// F16: Card lw-b0fe81f61b44 held the open project, reported "Connected"/
// "Card firmware 1548 ✓", yet /api/zones held blackout:true and the strip was
// dark. Studio never surfaced it because nothing read /api/zones into the
// shared journey evidence — this is the read, plus the preserve-on-publish
// contract SetupScreen's own richer publish (which knows nothing about
// zones) depends on to not clobber it every poll.
test('a successful zones read publishes blackout, and a plain publish for the same card preserves it', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.includes('/api/zones')) {
      return { ok: true, json: async () => ({ zones: [{ id: 'zone-all', blackout: true }] }) };
    }
    if (href.includes('/api/status')) {
      return { ok: true, json: async () => ({ cardId: 'lw-evidence-test', bootId: 'boot-1' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    await refreshCardJourneyEvidence({ cardLink: CARD_LINK, reason: 'mount' });
    assert.equal(getCardJourneyEvidence().blackout, true, 'a zones read reporting blackout must be recorded');

    // SetupScreen's own richer read (lw-setup.jsx) re-publishes evidence
    // directly on every card poll and passes no blackout field at all — it
    // must not silently clear a real blackout a moment after the zones read
    // learned it.
    publishCardJourneyEvidence({ cardLink: CARD_LINK, projectId: 'lotus-gate' });
    assert.equal(
      getCardJourneyEvidence().blackout,
      true,
      'a plain publish for the same card and boot must preserve the last known blackout fact',
    );

    // A snapshot for a DIFFERENT boot must never inherit a fact it never read.
    const otherBoot = { ...CARD_LINK, readiness: { cardId: 'lw-evidence-test', bootId: 'boot-2' } };
    publishCardJourneyEvidence({ cardLink: otherBoot });
    assert.equal(
      getCardJourneyEvidence().blackout,
      false,
      'a snapshot for a different boot must not inherit a blackout fact it never read',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// F22c — bench 2026-09-08: under load, a hash navigation from Card Home to
// Patterns can outrun Card Home's own status/wiring/project read entirely, so
// Patterns' `useSetupJourney(refresh: true)` effect is the FIRST thing ever
// to call `refreshCardJourneyEvidence` for this card+boot. Before this fix,
// that refresh always published `projectId: previous.projectId` — and with
// no previous publish, `previous` is the EMPTY snapshot, so the evidence
// carried a real `blackout: true` next to an empty `projectId` forever.
// `setupJourneyBlackout`'s exact-id scoping check then could never match the
// open project, no matter how many times the store notified subscribers.
test('a first-ever refresh with no prior publish still tags the evidence with the caller\'s open project', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.includes('/api/zones')) {
      return { ok: true, json: async () => ({ zones: [{ id: 'zone-all', blackout: true }] }) };
    }
    if (href.includes('/api/status')) {
      return { ok: true, json: async () => ({ cardId: 'lw-evidence-test', bootId: 'boot-1', projectId: 'lwproj-matrix-piece' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    assert.equal(getCardJourneyEvidence().read, false, 'nothing has published for this card yet');
    await refreshCardJourneyEvidence({ cardLink: CARD_LINK, reason: 'setup-journey', openProjectId: 'lwproj-matrix-piece' });
    const snapshot = getCardJourneyEvidence();
    assert.equal(snapshot.blackout, true, 'the real zones read must still be recorded');
    assert.equal(snapshot.projectId, 'lwproj-matrix-piece', 'the caller-supplied open project must not be discarded for lack of a previous publish');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// Same gap, the `refresh: false` sibling path (Card Home / CardScreen). A
// caller using the blackout-only refresh must not depend on some OTHER
// component's richer publish having already landed the project tag.
test('the blackout-only refresh also tags a first-ever read with the caller\'s open project', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.includes('/api/zones')) {
      return { ok: true, json: async () => ({ zones: [{ id: 'zone-all', blackout: true }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    assert.equal(getCardJourneyEvidence().read, false, 'nothing has published for this card yet');
    await refreshCardJourneyBlackout({ cardLink: CARD_LINK, reason: 'setup-journey-blackout', openProjectId: 'lwproj-matrix-piece' });
    const snapshot = getCardJourneyEvidence();
    assert.equal(snapshot.blackout, true);
    assert.equal(snapshot.projectId, 'lwproj-matrix-piece', 'the caller-supplied open project must not be discarded for lack of a previous publish');
    assert.equal(
      hasFreshCardJourneyEvidence(CARD_LINK),
      false,
      'a zones-only read must not prevent a working screen from fetching status and wiring evidence',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// A refresh that does not know the open project (existing callers, existing
// tests above) must behave exactly as before: preserve whatever the store
// already had, never assert an empty tag over a real one.
test('omitting openProjectId still preserves whatever the store already knew', async () => {
  publishCardJourneyEvidence({ cardLink: CARD_LINK, projectId: 'lotus-gate', blackout: true });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.includes('/api/zones')) return { ok: true, json: async () => ({ zones: [{ id: 'zone-all', blackout: true }] }) };
    if (href.includes('/api/status')) return { ok: true, json: async () => ({ cardId: 'lw-evidence-test', bootId: 'boot-1' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    await refreshCardJourneyEvidence({ cardLink: CARD_LINK, reason: 'mount' });
    assert.equal(getCardJourneyEvidence().projectId, 'lotus-gate', 'no openProjectId argument must not clobber the known tag');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Card Home and Patterns share one zones reply without blocking fresh status', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let answer;
  let zoneReads = 0;
  const statusReady = new Promise(resolve => {
    const off = subscribeCardJourneyEvidence(snapshot => {
      if (snapshot.fullRead) { off(); resolve(); }
    });
    t.after(off);
  });
  globalThis.fetch = async url => {
    if (!String(url).includes('/api/zones')) return { ok: false, status: 404 };
    zoneReads++;
    return new Promise(resolve => { answer = resolve; });
  };
  const options = { cardLink: CARD_LINK, openProjectId: 'lotus-gate' };
  const home = refreshCardJourneyBlackout(options);
  const patterns = refreshCardJourneyEvidence(options);
  await statusReady;
  assert.equal(zoneReads, 1);
  assert.equal(hasFreshCardJourneyBlackout(CARD_LINK), false);
  answer({ ok: true, json: async () => ({ zones: [{ id: 'strip', blackout: true }] }) });
  await Promise.all([home, patterns]);
  assert.equal(getCardJourneyEvidence().blackout, true);
  assert.equal(hasFreshCardJourneyEvidence(CARD_LINK), true);
  assert.equal(hasFreshCardJourneyBlackout(CARD_LINK), true);
});

test('late replies from before a light change cannot undo the latest read', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const pending = [];
  globalThis.fetch = () => new Promise(resolve => pending.push(resolve));
  const link = { cardLink: CARD_LINK, openProjectId: 'lotus-gate' };
  const old = refreshCardJourneyEvidence(link);
  const first = pending.splice(0);
  invalidateCardJourneyEvidence();
  const latest = refreshCardJourneyEvidence(link);
  assert.notEqual(latest, old);
  const answer = (list, blackout) => {
    for (const resolve of list) resolve({ ok: true, json: async () => ({
      ...CARD_LINK.readiness, zones: [{ id: 'strip', blackout }],
    }) });
  };
  answer(pending, true);
  await latest;
  assert.equal(getCardJourneyEvidence().blackout, true);
  const fresh = getCardJourneyEvidence();
  answer(first, false);
  await old;
  assert.equal(getCardJourneyEvidence(), fresh);
});

test('journey blackout follows the global switch or all zones, never just the first strip', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const [global, flags, expected] of [
    [true, [false, false], true],
    [false, [true, false], false],
    [false, [false, true], false],
    [false, [true, true], true],
    [undefined, [true], true],
    [undefined, [true, false], false],
    [false, [], false],
  ]) {
    const zones = flags.map((blackout, index) => ({ id: String(index), blackout }));
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ blackout: global, zones }) });
    const observed = await refreshCardJourneyBlackout({ cardLink: CARD_LINK });
    assert.equal(observed.blackout, expected, JSON.stringify({ global, flags }));
    assert.deepEqual(observed.zones.map(zone => zone.blackout), flags);
  }
});

test('a failed zones read cannot turn an unknown or invalidated answer into fresh evidence', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  await refreshCardJourneyEvidence({ cardLink: CARD_LINK });
  assert.equal(hasFreshCardJourneyBlackout(CARD_LINK), false);
  publishCardJourneyEvidence({ cardLink: CARD_LINK, blackout: true });
  invalidateCardJourneyEvidence();
  await refreshCardJourneyEvidence({ cardLink: CARD_LINK });
  assert.equal(getCardJourneyEvidence().blackout, true);
  assert.equal(hasFreshCardJourneyBlackout(CARD_LINK), false);
});

test('a zones reply for the old boot cannot replace the new boot', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let answer;
  globalThis.fetch = () => new Promise(resolve => { answer = resolve; });
  const old = refreshCardJourneyBlackout({ cardLink: CARD_LINK });
  const newer = publishCardJourneyEvidence({
    cardId: CARD_LINK.card.id, bootId: 'boot-2', projectId: 'lotus-gate', blackout: false,
  });
  answer({ ok: true, json: async () => ({ zones: [{ id: 'strip', blackout: true }] }) });
  await old;
  assert.equal(getCardJourneyEvidence(), newer);
});

test('a link with no card id is never read from', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; return Promise.reject(new Error('no')); };
  try {
    await refreshCardJourneyEvidence({ cardLink: { state: 'disconnected' } });
    assert.equal(calls, 0);
    assert.equal(getCardJourneyEvidence().read, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
