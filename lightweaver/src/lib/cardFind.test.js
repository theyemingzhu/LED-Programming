import assert from 'node:assert/strict';
import test from 'node:test';
import { bestKnownHost, findAndConnectCard } from './cardFind.js';
import { discoverCardStatus, reduceCardConnectionState } from './cardConnection.js';
import { disconnectCardLink, getCardLinkState, reportDirectCardStatus, resumeCardLink } from './cardLink.js';

test('public reconnect prefers a verified paired or remembered IP over unresolved mDNS', () => {
  const previous = globalThis.window;
  const values = new Map([['lw_chip_card_host', 'lightweaver.local']]);
  globalThis.window = { localStorage: { getItem: key => values.get(key) ?? null } };
  try {
    assert.equal(bestKnownHost({ host: '192.168.18.50' }), '192.168.18.50');
    values.set('lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-gallery', address: '192.168.18.51' }));
    assert.equal(bestKnownHost({ host: 'lightweaver.local' }), '192.168.18.51');
    values.set('lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-gallery', address: '192.168.4.1' }));
    assert.equal(bestKnownHost({ host: 'lightweaver.local' }), 'lightweaver.local');
  } finally { globalThis.window = previous; }
});

test('one settled Guest lookup offers ID entry only for silence at the default names with permission', async t => {
  const previousWindow = globalThis.window;
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const access = new EventTarget();
  const storage = new Map();
  globalThis.window = { location: { protocol: 'https:' }, localStorage: { getItem: key => storage.get(key) ?? null } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { permissions: { query: async () => access } } });
  t.after(() => {
    globalThis.window = previousWindow;
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
  });
  const hosts = [];
  let malformed = false;
  let waiting;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    hosts.push(new URL(url).host);
    assert.equal(init.method, 'GET');
    if (waiting) await waiting;
    if (malformed) return new Response('{}');
    throw new TypeError('No reply');
  });
  const check = async (options = {}) => {
    const stop = new AbortController();
    const pending = findAndConnectCard({ offerCardId: true, signal: stop.signal, ...options });
    await new Promise(resolve => setImmediate(resolve));
    stop.abort();
    return pending;
  };
  access.state = 'granted';
  const result = await check();
  assert.deepEqual(hosts.sort(), ['192.168.4.1', 'lightweaver.local']);
  assert.equal(result.suggestCardId, true);
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.message || '', /power/i);
  for (const options of [{ offerCardId: false }, { exactHost: true }, { bridgeFirst: true }, { link: { reason: 'card-restarting' } },
    { link: { handoffCorrelation: 'active' } }, { link: { expectedCard: { id: 'lw-123456789abc' } } },
    { preferredHost: '192.168.4.1' }, { knownHosts: ['lightweaver-9abc.local'] }]) {
    assert.equal((await check(options)).reason, 'cancelled');
  }
  malformed = true;
  assert.equal((await check()).reason, 'cancelled');
  malformed = false;
  access.state = 'prompt';
  assert.equal((await check()).reason, 'cancelled');
  access.state = 'denied';
  assert.equal((await check()).reason, 'network-denied');
  assert.equal(storage.size, 0);

  // Both pending GETs may fail as Chrome delivers Allow. The next normal
  // round must still check both addresses with the new permission.
  access.state = 'prompt';
  hosts.length = 0;
  let release;
  waiting = new Promise(resolve => { release = resolve; });
  const delayed = findAndConnectCard({ offerCardId: true, retryDelayMs: 1, timeoutMs: 1000 });
  await new Promise(resolve => setImmediate(resolve));
  access.state = 'granted';
  access.dispatchEvent(new Event('change'));
  release();
  assert.equal((await delayed).suggestCardId, true);
  assert.deepEqual(hosts, ['lightweaver.local', '192.168.4.1', 'lightweaver.local', '192.168.4.1']);
});

test('a setup page offered without permission information cannot follow a cancelled or changed selection', async t => {
  const previous = globalThis.window;
  const storage = new Map();
  let openings = 0;
  globalThis.window = {
    location: { protocol: 'https:' }, localStorage: { getItem: key => storage.get(key) ?? null },
    addEventListener() {}, removeEventListener() {},
    open() { openings++; return null; },
  };
  t.after(() => { globalThis.window = previous; });
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    methods.push(options.method || 'GET');
    throw new TypeError('No route');
  });
  for (const cause of ['cancel', 'change']) {
    const stop = new AbortController();
    let open;
    const pending = findAndConnectCard({
      preferredHost: '192.168.4.1', exactHost: true, bridgeFirst: true, signal: stop.signal,
      onProgress: (_, action) => { open = action; },
    });
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(typeof open, 'function');
      if (cause === 'cancel') stop.abort();
      else storage.set('lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-aabbccddeeff', address: '192.168.77.20' }));
      open();
      assert.equal(openings, 0);
    } finally {
      stop.abort();
      assert.equal((await pending).reason, 'cancelled');
    }
  }
  assert.ok(methods.length && methods.every(method => method === 'GET'));
});

test('one explicit find retries an initially unavailable card without pairing the first answer', async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const storage = new Map([['lw_chip_card_host', '192.168.77.19']]);
  const host = '192.168.77.19';
  let targetReads = 0;
  globalThis.window = {
    location: { protocol: 'https:' },
    localStorage: { getItem: key => storage.get(key) ?? null },
  };
  globalThis.fetch = async url => {
    if (!String(url).startsWith(`http://${host}/`)) throw new TypeError('Different route');
    targetReads += 1;
    if (targetReads === 1) throw new TypeError('Card is still joining Wi-Fi');
    return new Response(JSON.stringify({
      app: 'Lightweaver', provisioningContractVersion: 1, cardId: 'lw-aabbccddeeff',
      firmwareVersion: '1.2.10', buildId: 'a'.repeat(40), bootId: 'boot-1',
      runtimePhase: 'ready', knownGoodProject: true, commandReady: true,
    }));
  };
  try {
    const result = await findAndConnectCard({ timeoutMs: 120, retryDelayMs: 5 });
    assert.equal(result.how, 'found-unpaired');
    assert.equal(result.card?.id, 'lw-aabbccddeeff');
    assert.ok(targetReads >= 2);
    assert.equal(storage.has('lw_card_identity_v1'), false);
  } finally {
    globalThis.window = priorWindow;
    globalThis.fetch = priorFetch;
  }
});

test('a cancelled find ignores a successful reply from its old target', async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const previousDiscovery = getCardLinkState().discoveredCard?.id;
  const abort = new AbortController();
  const host = '192.168.78.19';
  let release;
  globalThis.window = { location: { protocol: 'https:' }, localStorage: { getItem: () => null } };
  globalThis.fetch = () => new Promise(resolve => { release = resolve; });
  try {
    const pending = findAndConnectCard({ preferredHost: host, exactHost: true, signal: abort.signal });
    abort.abort();
    assert.deepEqual(await pending, { ok: false, reason: 'cancelled' });
    release(new Response(JSON.stringify({
      app: 'Lightweaver', provisioningContractVersion: 1, cardId: 'lw-112233445566',
      firmwareVersion: '1.2.10', buildId: 'a'.repeat(40), bootId: 'late-boot',
      runtimePhase: 'ready', knownGoodProject: true, commandReady: true,
    })));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(getCardLinkState().discoveredCard?.id, previousDiscovery);
  } finally {
    globalThis.window = priorWindow;
    globalThis.fetch = priorFetch;
  }
});

test('an unavailable remembered exact card offers only its verified same-tab target', async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const host = '192.168.77.23';
  const selected = { version: 1, id: 'lw-aabbccddeeff', address: host, exactWritesRequired: true, pickerSelectionId: 'picker-original' };
  globalThis.window = {
    location: { protocol: 'https:' },
    localStorage: { getItem: key => key === 'lw_card_identity_v1' ? JSON.stringify(selected) : null },
  };
  globalThis.fetch = async () => { throw new TypeError('Local network denied'); };
  try {
    const attempt = await findAndConnectCard({ preferredHost: host, exactHost: true, timeoutMs: 30, retryDelayMs: 5 });
    assert.equal(attempt.reason, 'not-found');
    assert.deepEqual(attempt.localHandoff, {
      host, expectedCardId: selected.id, pickerSelectionId: 'picker-original',
    });
    selected.exactWritesRequired = false;
    const old = await findAndConnectCard({ preferredHost: host, exactHost: true, timeoutMs: 30, retryDelayMs: 5 });
    assert.equal(old.localHandoff, undefined);
  } finally {
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});

test('a slow background HTTP poll cannot replace the exact unpaired address in the open dialog', async t => {
  const previous = globalThis.window;
  const storage = new Map();
  globalThis.window = {
    location: { protocol: 'http:', hostname: 'localhost' },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  };
  t.after(() => {
    disconnectCardLink();
    resumeCardLink();
    globalThis.window = previous;
  });
  const host = '192.168.8.24';
  const selected = 'lw-123411112222';
  const other = 'lw-123411113333';
  const response = cardId => new Response(JSON.stringify({
    app: 'Lightweaver', provisioningContractVersion: 1, cardId, firmwareVersion: '1.2.10',
    buildId: 'a'.repeat(40), bootId: 'boot-1', runtimePhase: 'ready', knownGoodProject: true, commandReady: true,
    outputReady: true, playbackReady: true,
  }));
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method || 'GET', 'GET');
    if (new URL(url).host === 'lightweaver.local') {
      await slow;
      return response(other);
    }
    if (new URL(url).host === host) return response(selected);
    throw new TypeError('No reply');
  });
  const poll = discoverCardStatus({ preferredHost: 'lightweaver.local', expectedCard: null, persist: false });
  const found = await findAndConnectCard({ preferredHost: host, exactHost: true, timeoutMs: 500 });
  assert.equal(found.how, 'found-unpaired');
  const offer = getCardLinkState();
  assert.equal(offer.discoveredCard.id, selected);
  release();
  const late = reduceCardConnectionState({}, await poll);
  assert.equal(late.status.cardId, other);
  reportDirectCardStatus({ ...late, backgroundWhileChoosing: true });
  assert.equal(getCardLinkState().discoveredCard.id, selected);
  assert.equal(getCardLinkState().host, host);
  reportDirectCardStatus({ checking: true, backgroundWhileChoosing: true });
  reportDirectCardStatus({ connected: false, backgroundWhileChoosing: true });
  assert.equal(getCardLinkState(), offer);

  // Another deliberate search may change the offer. Neither one pairs it.
  await findAndConnectCard({ preferredHost: 'lightweaver.local', exactHost: true, timeoutMs: 500 });
  assert.equal(getCardLinkState().discoveredCard.id, other);
  assert.equal(storage.has('lw_card_identity_v1'), false);

  // After closing the panel a new poll can offer a card again.
  const refreshed = { connected: true, host, status: await response(selected).json() };
  reportDirectCardStatus({ ...refreshed, backgroundWhileChoosing: false });
  assert.equal(getCardLinkState().discoveredCard.id, selected);
  reportDirectCardStatus({ ...late, backgroundWhileChoosing: true });
  assert.equal(getCardLinkState().discoveredCard.id, other);

  disconnectCardLink();
  reportDirectCardStatus({ ...late, backgroundWhileChoosing: true });
  assert.equal(getCardLinkState().discoveredCard, null);
  assert.equal(getCardLinkState().reason, 'disconnected-by-user');
  resumeCardLink();

  // An actual pairing always takes precedence over an outstanding offer.
  await findAndConnectCard({ preferredHost: host, exactHost: true, timeoutMs: 500 });
  assert.equal(getCardLinkState().discoveredCard.id, selected);
  storage.set('lw_card_identity_v1', JSON.stringify({ version: 1, id: other, address: late.host }));
  reportDirectCardStatus({ ...late, backgroundWhileChoosing: true });
  assert.equal(getCardLinkState().card?.id, other);
  assert.equal(getCardLinkState().state, 'connected-direct');
});
