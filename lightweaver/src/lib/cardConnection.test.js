import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as cardConnection from './cardConnection.js';
import { initialCardLinkState, noteCardCheckHold, noteCardCheckRelease, noteCardRestartPlanned, reduceCardLink } from './cardLink.js';

test('preview ordering uses only the request time of this exact reading', () => {
  const slow = Object.freeze({ currentPatternId: 'fire' });
  const fresh = Object.freeze({ ...slow });
  cardConnection.recordStatusRead(fresh, 30);
  // The earlier request finished last and both showed the same pattern.
  assert.equal(cardConnection.recordStatusRead(slow, 10), slow);
  assert.equal(cardConnection.statusReadBefore(slow, 20), true);
  assert.equal(cardConnection.statusReadBefore(fresh, 20), false);
  assert.equal(cardConnection.statusReadBefore(fresh, 30), false);
  assert.equal(cardConnection.statusReadBefore(slow, null), false);
  assert.equal(cardConnection.statusReadBefore({ ...slow }, 20), false);
  assert.equal(cardConnection.statusReadBefore(null, 20), false);
  assert.deepEqual(slow, { currentPatternId: 'fire' });
});

test('an active card operation keeps checking its verified host until the operation ends', async () => {
  const host = 'lightweaver.local';
  const card = { id: 'lw-abc' };
  const status = { cardId: card.id, bootId: 'boot' };
  const activeLink = { state: 'connected-direct', host, card, readiness: status, validatedBootId: status.bootId };
  const calls = [];
  const check = (reply, options = {}) => cardConnection.discoverCardStatus({
    preferredHost: host, expectedCard: card, activeLink, persist: false, pinLiveRoute: true,
    fetchImpl: async url => {
      const at = new URL(url).hostname;
      calls.push(at);
      if (at === host && !reply) throw Error('slow response');
      return { ok: true, json: async () => at === host ? reply : status };
    },
    ...options,
  });
  assert.equal((await check(null)).connected, false);
  assert.deepEqual(calls.splice(0), [host]);
  const wifi = { transport: 'station', transition: 'station', transitionPending: false, stationIp: '192.168.1.21' };
  assert.equal((await check({ ...status, wifi })).host, host);
  assert.equal((await check({ ...status, cardId: 'lw-other' })).reason, 'wrong-card');
  assert.equal((await check({ ok: true })).reason, 'identity-missing');
  assert.equal((await check({ ...status, bootId: 'next' })).status.bootId, 'next');
  assert.deepEqual(calls.splice(0), [host, host, host, host]);
  for (const overrides of [{ pinLiveRoute: false }, { activeLink: null }]) {
    const fallback = await check(null, overrides);
    assert.equal(fallback.connected, true);
    assert.notEqual(fallback.host, host);
  }
});

function trialRestart() {
  const host = 'lightweaver.local';
  const card = { id: 'lw-aabbccddeeff', address: '192.168.18.70', pickerSelectionId: 'first' };
  const readiness = {
    app: 'Lightweaver', provisioningContractVersion: 1, cardId: card.id,
    firmwareVersion: '1.0.0', buildId: 'a'.repeat(40), bootId: 'before',
    runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true,
  };
  const read = { type: 'direct-status', connected: true, host, card, expectedCard: card, readiness };
  const live = reduceCardLink(initialCardLinkState(host), read);
  const restart = reduceCardLink(live, { type: 'card-restart-planned' });
  const next = { ...read, readiness: { ...readiness, bootId: 'trial' } };
  const candidate = reduceCardLink(restart, next);
  const verified = reduceCardLink(candidate, next);
  assert.equal(candidate.candidateBootId, 'trial');
  assert.equal(verified.validatedBootId, 'trial');
  return { host, card, live, restart, candidate, verified, status: next.readiness };
}

test('planned wiring restart keeps the original route through both new boot reads, without reusing old readiness', async () => {
  const { host, card, restart, candidate, status } = trialRestart();
  const calls = [];
  const poll = (activeLink, reply, pinLiveRoute = true) => cardConnection.discoverCardStatus({
    preferredHost: host, expectedCard: card, activeLink, pinLiveRoute, persist: false,
    fetchImpl: async url => {
      const at = new URL(url).hostname;
      calls.push(at);
      if (at === host && !reply) throw new Error('restarting');
      return { ok: true, json: async () => at === host ? reply : status };
    },
  });
  for (const link of [restart, candidate]) {
    assert.equal(cardConnection.restoredCardStatus(link, card, host), null);
    const missed = await poll(link, null);
    assert.equal(missed.connected, false);
    assert.equal(missed.host, host);
    assert.equal((await poll(link, status)).host, host);
    assert.equal((await poll(link, { ...status, cardId: 'another' })).reason, 'wrong-card');
    assert.deepEqual(calls.splice(0), [host, host, host]);
  }
  assert.equal((await poll(restart, null, false)).host, card.address);
  for (const override of [
    { plannedRestartUntil: Date.now() - 1 }, { state: 'reconnecting' }, { transport: 'bridge' },
    { validatedBootId: '' }, { handoffCorrelation: 'active' }, { card: { id: 'other' } },
    { expectedCard: { ...card, pickerSelectionId: 'next' } },
  ]) assert.equal((await poll({ ...restart, ...override }, null)).host, card.address);
});

test('a scheduled save cannot report a different card on a fallback address during its planned restart', async () => {
  const { host, card, live, status } = trialRestart();
  const other = { ...status, cardId: 'lw-001122334455', bootId: 'other' };
  let activeLink = live;
  const link = { dispatch(event) { activeLink = reduceCardLink(activeLink, event); } };
  const poll = (selected, alternate = other, current = activeLink) => cardConnection.discoverCardStatus({
    preferredHost: host, expectedCard: card, activeLink: current, persist: false,
    fetchImpl: async url => {
      const at = new URL(url).hostname;
      const reply = at === host ? selected : at === card.address ? alternate : null;
      if (!reply) throw new TypeError('no answer');
      return Response.json(reply);
    },
  });
  const checkHeld = async () => {
    const missed = await poll(null);
    assert.equal(missed.connected, false);
    assert.notEqual(missed.reason, 'wrong-card', activeLink.reason);
    assert.equal(missed.detectedStatus, undefined);
    assert.equal(missed.host, host);
    assert.equal((await poll(other, null)).reason, 'wrong-card', 'a different card at the selected address still stops the save');
  };
  noteCardCheckHold({ link });
  await checkHeld();
  noteCardRestartPlanned({ link });
  await checkHeld();
  link.dispatch({ type: 'direct-ping-ok', host, card, expectedCard: card, readiness: { ...status, commandReady: false, uptimeMs: 72 } });
  assert.equal(activeLink.candidateBootId, status.bootId);
  await checkHeld();
  for (const change of [
    { checkHoldUntil: Date.now() - 1 },
    { plannedRestartUntil: Date.now() - 1 },
    { expectedCard: { ...card, pickerSelectionId: 'replacement' } },
    { card: { id: other.cardId } },
  ]) {
    assert.equal((await poll(null, status, { ...activeLink, ...change })).host, card.address);
  }
  noteCardCheckRelease({ link });
  assert.equal((await poll(null, status)).host, card.address, 'ordinary discovery can find the same card at another address');
});

test('an alternate address found by a poll started before the trial cannot replace the current route', async () => {
  const { host, card, live, restart, candidate, verified, status } = trialRestart();
  let reply;
  const delayed = cardConnection.discoverCardStatus({
    preferredHost: host, expectedCard: card, persist: false,
    fetchImpl: () => new Promise(resolve => { reply = resolve; }),
  });
  reply({ ok: true, json: async () => status });
  const result = await delayed;
  assert.equal(result.host, card.address);
  for (const link of [live, restart, candidate, verified]) {
    assert.equal(cardConnection.conflictsWithHeldRoute(result, link, card, host), true);
    assert.equal(cardConnection.conflictsWithHeldRoute({ ...result, host }, link, card, host), false);
  }
  assert.equal(cardConnection.conflictsWithHeldRoute(result, null, card, host), false);
  assert.equal(cardConnection.conflictsWithHeldRoute(result, { ...restart, plannedRestartUntil: 0 }, card, host), false);
});

test('a truncated status body is a missed read, not evidence of a card or identity change', async () => {
  for (const expectedCard of [null, { id: 'lw-abc' }]) {
    const result = await cardConnection.discoverCardStatus({
      expectedCard, persist: false,
      fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError('unexpected end'); } }),
    });
    assert.equal(result.connected, false);
    assert.equal(result.reason, undefined);
    assert.equal(result.detectedStatus, undefined);
    assert.ok(result.error instanceof SyntaxError);
  }
});

test('only a fresh live startup check for this same direct pairing can seed the first poll', () => {
  const host = '192.168.18.47', now = Date.now();
  const card = { id: 'lw-abc', pickerSelectionId: 'first' };
  const status = { cardId: card.id, bootId: 'boot' };
  const link = {
    state: 'connected-direct', host, card, expectedCard: card, readiness: status,
    validatedBootId: status.bootId, acknowledgedAt: new Date(now - 20).toISOString(),
  };
  const read = (override, expected = card, route = host) =>
    cardConnection.restoredCardStatus({ ...link, ...override }, expected, route, now);
  assert.deepEqual(read({}), { connected: true, host, status });
  for (const change of [
    { state: 'revalidating' }, { state: 'connected-bridge' }, { handoffCorrelation: 'active' },
    { card: null }, { validatedBootId: 'other' }, { readiness: null }, { readiness: { ...status, cardId: 'other' } },
    { acknowledgedAt: '' }, { acknowledgedAt: new Date(now - 1000).toISOString() },
    { acknowledgedAt: new Date(now + 1).toISOString() },
  ]) assert.equal(read(change), null);
  assert.equal(read({}, null), null);
  assert.equal(read({}, { ...card, pickerSelectionId: 'next' }), null);
  assert.equal(read({}, card, 'lightweaver.local'), null);
});

// ── F36: every card-reaching call must forward the link's transport ────────
//
// W1-6 (b6a9bfa9) / F33 (97f71964) / F33b (0598fe44) each fixed ONE site that
// built its own `{ host }` and let the callee guess "bridge" from the page
// protocol (`isMixedContentBlocked()`, always true on https) instead of
// consulting the link it actually held — so a directly connected card read as
// unreachable. Each fix was scoped to the one screen that reported the bug.
// This is the sweep that makes a fourth recurrence a source-level failure
// instead of another ticket: it greps every call in src/v3/*.jsx,
// src/components/**/*.jsx and src/hooks/*.js to the helpers that consult
// `transport` (directly, via `recoveryUsesBridge`, via `selectedTransport`, or
// via `preferBridge` on the live-preview family) and fails when a call's
// options literal reaches by host but never mentions transport.
const LIGHTWEAVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const GUARDED_CALLS = [
  'recoverCardLightsVerified',
  'readCardStatusEnvelope',
  'readCardZonesFromCard',
  'readCardPatternsFromCard',
  'pushLivePreviewToCard',
  'connectCardTransport',
  'readCardProjectEvidence',
  'requestCardReboot',
  'pushConfigToCard',
  'pushLiveHardwareToCard',
  'postPlaylistControlToCard',
  'identifyCardLights',
  'stopCardLights',
  'pushSectionPreviewToCard',
  'resetLiveOutputOnCard',
  'repairMirroredLedOutputOnCard',
  'readBackLivePreview',
  'recoverCardLights',
];

// lw-flash.jsx is a different agent's concurrent worktree for this same
// ticket family (F36 brief) — this contract does not police it. Every other
// deliberate exception (a probe that IS how a transport gets discovered, not
// a call that already knows one) is silenced call-by-call with the
// `// transport: n/a (reason)` comment instead, so a different bare call in
// the same file still fails loudly.
const EXCLUDED_FILES = new Set(['src/v3/lw-flash.jsx']);

function listFilesRecursive(dir, pattern) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, pattern));
    else if (pattern.test(entry.name)) out.push(full);
  }
  return out;
}

function guardedSourceFiles(root = LIGHTWEAVER_ROOT) {
  const files = [
    ...fs.readdirSync(path.join(root, 'src/v3'))
      .filter(name => name.endsWith('.jsx'))
      .map(name => path.join('src/v3', name)),
    ...listFilesRecursive(path.join(root, 'src/components'), /\.jsx$/)
      .map(full => path.relative(root, full)),
    ...(fs.existsSync(path.join(root, 'src/hooks'))
      ? fs.readdirSync(path.join(root, 'src/hooks'))
        .filter(name => name.endsWith('.js') && !name.endsWith('.test.js'))
        .map(name => path.join('src/hooks', name))
      : []),
  ];
  return files
    .map(file => file.split(path.sep).join('/'))
    .filter(file => !EXCLUDED_FILES.has(file));
}

// The text of one call, from its opening paren through the BALANCED closing
// paren — skipping string/template contents and comments so a stray paren in
// a message (or the word "host" in a comment) never desyncs the scan.
function callSpan(text, openParenIndex) {
  let depth = 0;
  for (let i = openParenIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openParenIndex, i + 1);
    } else if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') i += 1;
        i += 1;
      }
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
    }
  }
  return text.slice(openParenIndex);
}

function lineNumberAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

function allowListedNearby(lines, lineIndex) {
  for (const n of [lineIndex, lineIndex - 1]) {
    const line = lines[n - 1];
    if (line && /\/\/\s*transport:\s*n\/a\s*\(.+\)/.test(line)) return true;
  }
  return false;
}

const CALL_NAME_RE = new RegExp(`(?<![A-Za-z0-9_.])(${GUARDED_CALLS.join('|')})\\s*\\(`, 'g');

function findTransportForwardingViolations(root = LIGHTWEAVER_ROOT) {
  const violations = [];
  for (const relFile of guardedSourceFiles(root)) {
    const full = path.join(root, relFile);
    const text = fs.readFileSync(full, 'utf8');
    const lines = text.split('\n');
    CALL_NAME_RE.lastIndex = 0;
    let match;
    while ((match = CALL_NAME_RE.exec(text))) {
      const openParenIndex = match.index + match[0].length - 1;
      const span = callSpan(text, openParenIndex);
      if (!/\bhost\b/.test(span)) continue;
      const compliant = /\bcardConnectionOptionsFor\b/.test(span) || /\btransport\b/.test(span);
      if (compliant) continue;
      const lineIndex = lineNumberAt(text, match.index);
      if (allowListedNearby(lines, lineIndex)) continue;
      violations.push(`${relFile}:${lineIndex} ${match[1]}(...) -> ${span.replace(/\s+/g, ' ').slice(0, 140)}`);
    }
  }
  return violations;
}

test('every card-reaching call in Studio forwards the link transport (F36)', () => {
  const files = guardedSourceFiles();
  assert.ok(files.length > 20, `expected the sweep to see a substantial file set, saw ${files.length}`);
  const violations = findTransportForwardingViolations();
  assert.deepEqual(
    violations,
    [],
    `card-reaching call(s) build { host } without transport, so a directly-connected card on https will be guessed at instead of reached (W1-6/F33/F33b/F36). Fix by spreading cardConnectionOptionsFor(cardLink, host), or add "// transport: n/a (reason)" on the call's line (or the line above) when the omission is deliberate:\n${violations.join('\n')}`,
  );
});

function fakeBrowser(search, storedHost = cardConnection.DEFAULT_CARD_HOST) {
  const values = new Map([[cardConnection.CARD_HOST_STORAGE_KEY, storedHost]]);
  const events = [];
  return {
    events,
    window: {
      location: { search },
      localStorage: {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
      },
      dispatchEvent: event => events.push(event),
    },
  };
}

async function withFakeBrowser(browser, run) {
  const previousWindow = globalThis.window;
  const previousCustomEvent = globalThis.CustomEvent;
  globalThis.window = browser.window;
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, options = {}) {
      this.type = type;
      this.detail = options.detail;
    }
  };
  try {
    await run();
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
    else globalThis.CustomEvent = previousCustomEvent;
  }
}

test('ordinary recovery alternates a failed paired IP and local name', () => {
  assert.equal(typeof cardConnection.ordinaryCardRecoveryHost, 'function');
  assert.equal(cardConnection.ordinaryCardRecoveryHost('192.168.18.70', {
    id: 'lw-gallery',
    hostname: 'gallery-card.local',
    address: '192.168.18.70',
  }), 'gallery-card.local');
  assert.equal(cardConnection.ordinaryCardRecoveryHost('gallery-card.local', {
    id: 'lw-gallery',
    hostname: 'gallery-card.local',
    address: '192.168.18.70',
  }), '192.168.18.70');
  assert.equal(cardConnection.ordinaryCardRecoveryHost('192.168.18.70', {
    id: 'lw-gallery',
    hostname: 'card.example.com',
    address: '192.168.18.70',
  }), '192.168.18.70');
  assert.equal(cardConnection.ordinaryCardRecoveryHost('192.168.4.1', {
    id: 'lw-gallery', hostname: 'gallery-card.local', address: '192.168.4.1',
  }), 'gallery-card.local');
});

test('URL bootstrap adopts a private card IP before mDNS and dispatches one host change', async () => {
  const browser = fakeBrowser('?cardBridge=1&cardHost=192.168.18.70');
  await withFakeBrowser(browser, () => {
    assert.equal(cardConnection.bootstrapCardHostFromLocation(), '192.168.18.70');
    assert.equal(cardConnection.readStoredCardHost(), '192.168.18.70');
    assert.deepEqual(cardConnection.readStoredCardHostHistory(), ['192.168.18.70']);
    assert.deepEqual(browser.events.map(event => ({ type: event.type, detail: event.detail })), [{
      type: cardConnection.CARD_HOST_CHANGED_EVENT,
      detail: { host: '192.168.18.70' },
    }]);
    assert.deepEqual(cardConnection.candidateCardHosts('', {
      id: 'lw-gallery',
      hostname: 'lightweaver.local',
      address: '192.168.4.1',
    }).slice(0, 3), [
      '192.168.18.70',
      'lightweaver.local',
      '192.168.4.1',
    ]);
    assert.equal(cardConnection.bootstrapCardHostFromLocation(), '192.168.18.70');
    assert.equal(browser.events.length, 1);
  });
});

test('a paired station IP precedes its mDNS name on reconnect', () => {
  const hosts = cardConnection.candidateCardHosts('lightweaver.local', {
    id: 'lw-gallery', hostname: 'lightweaver.local', address: '192.168.18.50',
  });
  assert.ok(hosts.indexOf('192.168.18.50') < hosts.indexOf('lightweaver.local'));
});

test('explicit Connect remembers the exact preferred route only while its request is current', async () => {
  const browser = fakeBrowser('', 'lightweaver.local');
  await withFakeBrowser(browser, async () => {
    cardConnection.bootstrapCardHostFromLocation();
    const expectedCard = { version: 1, id: 'lw-gallery' };
    browser.window.localStorage.setItem('lw_card_identity_v1', JSON.stringify(expectedCard));
    const preferredHost = '192.168.18.71';
    let current = true;
    let requestStarted;
    const request = new Promise(resolve => { requestStarted = resolve; });
    const status = { cardId: expectedCard.id };
    const options = { preferredHost, expectedCard, isCurrent: () => current };
    const pending = cardConnection.connectCardStatus({ ...options, fetchImpl: url => {
      if (new URL(url).hostname !== preferredHost) throw new Error('offline');
      return new Promise(resolve => { requestStarted(resolve); });
    } });
    const reply = await request;
    current = false;
    reply({ ok: true, json: async () => status });
    assert.equal((await pending).superseded, true);
    assert.equal(cardConnection.readStoredCardHost(), 'lightweaver.local');

    current = true;
    const result = await cardConnection.connectCardStatus({ ...options, fetchImpl: async url => {
      if (new URL(url).hostname !== preferredHost) throw new Error('offline');
      return { ok: true, json: async () => status };
    } });
    assert.equal(result.host, preferredHost);
    assert.equal(cardConnection.readStoredCardHost(), preferredHost);
    assert.equal(JSON.parse(browser.window.localStorage.getItem('lw_card_identity_v1')).address, preferredHost);
  });
});

test('verified host persistence refuses another card and setup AP address', async () => {
  const browser = fakeBrowser('', 'lightweaver.local');
  await withFakeBrowser(browser, () => {
    browser.window.localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id: 'lw-gallery', address: '192.168.18.50',
    }));
    assert.equal(cardConnection.rememberVerifiedPairedCardHost('192.168.18.99', 'lw-other'), false);
    assert.equal(cardConnection.readStoredCardHost(), 'lightweaver.local');
    assert.equal(cardConnection.rememberVerifiedPairedCardHost('192.168.4.1', 'lw-gallery'), true);
    assert.equal(JSON.parse(browser.window.localStorage.getItem('lw_card_identity_v1')).address, '192.168.18.50');
    assert.equal(cardConnection.rememberVerifiedPairedCardHost('192.168.18.51', 'lw-gallery'), true);
    assert.equal(JSON.parse(browser.window.localStorage.getItem('lw_card_identity_v1')).address, '192.168.18.51');
  });
});

test('a verified live route gets time for a busy screen to process its reply', async () => {
  const host = '192.168.18.50';
  const card = { id: 'lw-gallery', address: host };
  const status = { cardId: card.id, bootId: 'live' };
  const requested = [];
  const result = await cardConnection.discoverCardStatus({
    expectedCard: card, preferredHost: host, persist: false,
    activeLink: { state: 'connected-direct', host, card, expectedCard: card, validatedBootId: 'live', readiness: status },
    fetchImpl: async url => {
      requested.push(new URL(url).hostname);
      if (new URL(url).hostname !== host) throw new TypeError('other route');
      await new Promise(resolve => setTimeout(resolve, 310));
      return { ok: true, json: async () => status };
    },
  });
  assert.equal(result.connected, true);
  assert.deepEqual(requested, [host]);
});

test('a superseded status request stops the pending read without starting alternate routes', async () => {
  const host = '192.168.18.50';
  const controller = new AbortController();
  const requested = [];
  let first;
  const response = cardConnection.discoverCardStatus({
    preferredHost: host, expectedCard: { id: 'lw-gallery', address: host }, persist: false,
    signal: controller.signal, timeoutMs: 250,
    fetchImpl: async (url, { signal }) => {
      requested.push(new URL(url).hostname);
      if (first) throw new TypeError('other route');
      first = signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
  });
  controller.abort();
  const result = await response;
  assert.equal(first.aborted, true);
  assert.equal(result.connected, false);
  assert.deepEqual(requested, [host]);
  assert.equal((await cardConnection.discoverCardStatus({
    preferredHost: host, signal: controller.signal, fetchImpl: async () => { requested.push('late'); throw new TypeError(); },
  })).connected, false);
  assert.deepEqual(requested, [host]);
});

test('a verified mDNS link polls just the card, with fresh data and immediate fallback on refusal', async () => {
  const browser = fakeBrowser('', 'lightweaver.local');
  await withFakeBrowser(browser, async () => {
    const card = { id: 'lw-gallery', pickerSelectionId: 'one' };
    const host = 'lightweaver.local';
    const link = {
      state: 'connected-direct', host, card, expectedCard: card, validatedBootId: 'boot',
      readiness: { cardId: card.id, bootId: 'boot' },
    };
    const poll = async (activeLink, refuse = false) => {
      const requested = [];
      const result = await cardConnection.discoverCardStatus({
        expectedCard: card, preferredHost: host, activeLink, persist: false,
        fetchImpl: async url => {
          const name = new URL(url).hostname;
          requested.push(name);
          if (refuse && name === host) throw new TypeError('unreachable');
          return { ok: true, json: async () => ({ cardId: card.id, bootId: 'new-boot' }) };
        },
      });
      assert.equal(result.status.bootId, 'new-boot');
      return requested;
    };
    assert.deepEqual(await poll(link), [host]);
    assert.deepEqual(await poll(link, true), [host, '192.168.4.1']);
    for (const changed of [
      null, { ...link, state: 'revalidating' }, { ...link, validatedBootId: 'other' },
      { ...link, handoffCorrelation: 'transfer' }, { ...link, expectedCard: { ...card, id: 'other' } },
      { ...link, card: { id: 'other' } }, { ...link, expectedCard: { ...card, pickerSelectionId: 'two' } },
    ]) assert.deepEqual(await poll(changed), [host, '192.168.4.1']);
  });
});

test('a stalled URL card hint gets only a bounded head start before mDNS fallback', async () => {
  const browser = fakeBrowser('?cardHost=192.168.18.70');
  await withFakeBrowser(browser, async () => {
    cardConnection.bootstrapCardHostFromLocation();
    const startedAt = performance.now();
    const requested = [];
    const found = await cardConnection.discoverCardStatus({
      expectedCard: { id: 'lw-gallery', hostname: 'lightweaver.local' },
      timeoutMs: 5_000,
      persist: false,
      fetchImpl: (url, { signal } = {}) => {
        const host = new URL(url).hostname;
        requested.push(host);
        if (host === '192.168.18.70') {
          return new Promise((resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ cardId: 'lw-gallery' }),
        });
      },
    });
    assert.equal(requested[0], '192.168.18.70');
    assert.equal(found.host, 'lightweaver.local');
    assert.ok(performance.now() - startedAt < 1_000, 'fallback should start after the bounded head start, not the fetch timeout');
  });
});

test('discovery uses a remembered station IP when mDNS stalls', async () => {
  const browser = fakeBrowser('', 'lightweaver.local');
  await withFakeBrowser(browser, async () => {
    cardConnection.rememberCardHost('192.168.18.70');
    const requested = [];
    const found = await cardConnection.discoverCardStatus({
      preferredHost: 'lightweaver.local',
      timeoutMs: 200,
      persist: false,
      fetchImpl: (url, { signal } = {}) => {
        const host = new URL(url).hostname;
        requested.push(host);
        if (host === 'lightweaver.local' || host === '192.168.4.1') {
          return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
        }
        if (host === '192.168.18.70') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ app: 'Lightweaver', cardId: 'lw-b0fe81f61b44' }),
          });
        }
        return Promise.reject(new Error(`unexpected ${host}`));
      },
    });
    assert.equal(found.connected, true);
    assert.equal(found.host, '192.168.18.70');
    assert.ok(requested.includes('192.168.18.70'));
  });
});

test('URL bootstrap rejects a public card host and preserves the stored local host', async () => {
  const browser = fakeBrowser('?cardHost=card.attacker.example');
  await withFakeBrowser(browser, () => {
    assert.equal(cardConnection.bootstrapCardHostFromLocation(), cardConnection.DEFAULT_CARD_HOST);
    assert.equal(cardConnection.readStoredCardHost(), cardConnection.DEFAULT_CARD_HOST);
    assert.deepEqual(cardConnection.readStoredCardHostHistory(), []);
    assert.equal(browser.events.length, 0);
  });
});
