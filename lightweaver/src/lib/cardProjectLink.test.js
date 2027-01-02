import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveCardProjectLink, libraryVersionForPartial, verifyLibraryVersion } from './cardProjectLink.js';
import { BENCH_PROJECT_ID } from './benchConfig.js';
import { createCardWriteLeaseRegistry } from './cardWriteLease.js';
import { readCardLayoutBackup } from './cardLayoutBackup.js';
import { createCardLink, deferPassiveLayoutRead, deferredLayoutNotice } from './cardLink.js';
import { recordStatusRead } from './cardConnection.js';
import { studioWindowId } from './studioStreamIdentity.js';
import { whenPickupVisible } from './passiveCardPickup.js';
import { beginCardSwitch } from './cardSwitch.js';
import { LOAD_VERSION_ROUTE } from './artworkSend.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { editorPaused, guardSwitchedEditor, resumeEditor } from './installedLook.js';
import { reconcileCardProjectFingerprint } from './cardProjectResolver.js';

const FP_A = 'a'.repeat(32);
const FP_B = 'b'.repeat(32);
const testStrip = { id: 'strip-proj', name: 'Test Strip', fingerprint: FP_A };
const lotusCard = { projectId: 'lotus', projectName: 'Gallery Lotus', projectFingerprint: FP_B };

// Exercise the actual passive hook effect with a controllable clock, not the
// explicit pickup or save paths. The JSX providers are not loaded by Node.
function passivePickup(t, { misses = 1, writing = false, visibility = {}, initial, checked, comparison } = {}) {
  const document = Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible' }, visibility);
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
  const registry = tabId => createCardWriteLeaseRegistry({ tabId, storage, BroadcastChannel: null });
  const local = registry('this-tab'), other = registry('other-tab');
  t.after(() => { local.close(); other.close(); });
  const cardId = 'lw-123456789abc';
  const initialWriter = writing && local.acquire({ cardId, operation: 'activate-wiring' });
  const readiness = { cardId, projectId: 'tree', bootId: 'first', projectHead: 'layout', projectRevision: 1 };
  const cardLink = initial || { card: { id: cardId }, host: 'practice.invalid', transport: 'direct', readiness, operationGeneration: 7 };
  const EMPTY_CARD_BACKUP = Symbol();
  const requested = [], results = [];
  const compiled = [];
  const variants = () => { compiled.push('build'); return [FP_A, FP_B]; };
  let selected = cardLink, timer, cleanup, dependencies;
  const deps = {
    window: { location: { hash: '#screen=pattern' } }, LOAD_VERSION_ROUTE,
    useMemo: build => build(), projectId: comparison?.id, projectLifecycle: comparison,
    switchingCard: false, serializeProject: () => ({}), studioFingerprintsForCard: variants, readStudioFingerprints: null,
    studioFingerprintForCard: () => variants()[1], reconcileCardProjectFingerprint,
    whenPickupVisible: start => whenPickupVisible(start, document),
    cardLink, readiness, cardId, installedId: readiness.projectId, connected: true, backupRead: null, EMPTY_CARD_BACKUP,
    getCardLinkState: () => selected, isCardLinkConnected: link => Boolean(link?.card), installedProjectIdFromCardStatus,
    deferPassiveLayoutRead, getCardWriteLeaseRegistry: () => local, useEffect: (effect, next) => {
      if (dependencies && next.every((value, i) => value === dependencies[i])) return;
      cleanup?.();
      dependencies = next;
      cleanup = effect();
    },
    setTimeout: (fn, ms) => { assert.equal(ms, 1500); timer = fn; return 1; }, clearTimeout: () => { timer = null; },
    setBackupRead: value => { deps.backupRead = value; if (value) results.push(value); },
    readCardBackupResult: link => checked ? Promise.resolve(checked) : readCardLayoutBackup({
      authority: { ownerNoTouch: 1, issueOwnerCapability: async options => {
        requested.push([link.card.id, options.layoutRead]);
        if (misses-- > 0) throw new Error('Permission changed during the first read');
      } },
      repositoryFactory: () => ({ list: async () => [] }), emptyResult: EMPTY_CARD_BACKUP,
    }),
  };
  const source = readFileSync(new URL('../v3/useCardProjectLink.js', import.meta.url), 'utf8');
  const hook = new Function(...Object.keys(deps),
    source.slice(source.indexOf('function nameForCardStrips('), source.indexOf('export function useCardProjectLink('))
    + source.slice(source.indexOf('  const openFingerprint'), source.indexOf('  // Never merge'))
    + 'return { openFingerprint, draftMoved };');
  const render = (link, switchingCard = false) => {
    selected = link;
    Object.assign(deps, { cardLink: link, readiness: link.readiness, installedId: link.readiness.projectId, switchingCard });
    return hook(...Object.values(deps));
  };
  render(cardLink);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return { requested, results, cardId, flush, cleanup: () => cleanup?.(), initialWriter, document, render, compiled,
    location: deps.window.location,
    stored: () => deps.backupRead,
    activate: async () => {
      Object.assign(document, { hidden: false, visibilityState: 'visible', prerendering: false });
      for (const event of ['prerenderingchange', 'visibilitychange', 'pageshow']) document.dispatchEvent(new Event(event));
      await flush();
    },
    hold: (writer = local, id = cardId) => writer.acquire({ cardId: id, operation: 'install-project' }), other,
    change: patch => { selected = { ...cardLink, ...patch }; },
    tick: async () => { const callback = timer; timer = null; callback?.(); await flush(); },
  };
}

test('switching skips hidden comparisons and builds both fingerprint variants once when ready', t => {
  const cardId = 'lw-123456789abc';
  const initial = { card: { id: cardId }, host: 'practice.invalid', transport: 'direct', operationGeneration: 7,
    readiness: { cardId, bootId: 'first', projectId: 'tree', projectFingerprint: FP_B } };
  const comparison = { id: 'tree', installation: { cardId, projectFingerprint: FP_B, studioFingerprint: FP_A } };
  const { render, compiled, cleanup } = passivePickup(t, { initial, comparison, visibility: { hidden: true } });
  t.after(cleanup);
  compiled.length = 0;
  render(initial, true);
  assert.equal(compiled.length, 0, 'the card and editor are still switching');
  assert.deepEqual(render(initial), { openFingerprint: FP_B, draftMoved: false });
  assert.equal(compiled.length, 1, 'same snapshot supplies both comparisons');
  comparison.installation.studioFingerprint = 'c'.repeat(32);
  assert.equal(render(initial).draftMoved, true);
  comparison.installation.cardId = 'other';
  assert.equal(render(initial).draftMoved, null);
});

function streamReports(t) {
  const host = 'practice.local', card = { id: 'lw-123456789abc' };
  const link = createCardLink({ host, fetchImpl: null });
  t.after(() => link.destroy());
  return (streamWindow = '', streamScreen = '', { at = performance.now(), explicitRecheck, patch } = {}) => {
    const readiness = {
      app: 'Lightweaver', provisioningContractVersion: 1, runtimePhase: 'ready',
      cardId: card.id, bootId: 'first', firmwareVersion: '1.9.1', buildId: 'b'.repeat(40),
      knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true,
      projectId: 'tree', projectRevision: 1, projectHead: 'layout', projectFingerprint: FP_A,
      capabilities: { studioStreamPriority: 1 }, studioStream: !!streamWindow, streamWindow, streamScreen, ...patch,
    };
    if (at !== null) recordStatusRead(readiness, at);
    return link.dispatch({ type: 'direct-status', host, connected: true, card, expectedCard: card, readiness, explicitRecheck });
  };
}

// A normal connected viewer schedules its next request after the prior reply.
function nextStreamPoll(t) {
  let time = 0;
  t.mock.method(performance, 'now', () => ++time);
  return () => { time += 5000; };
}

const restarting = { buildNumber: 3500, resetReason: 3, uptimeMs: 4000 };

for (const projectHead of ['', 'previous']) {
  test(`a restarted layout waits before passive permission even with ${projectHead || 'no'} head`, async t => {
    const report = streamReports(t);
    const first = report('', '', { patch: { ...restarting, projectHead } });
    const p = passivePickup(t, { initial: first, misses: 0 });
    await p.flush();
    assert.deepEqual(p.requested, []);
    assert.equal(p.stored(), null);
    assert.equal(deferPassiveLayoutRead(first, { starter: true }), true, 'do not reconstruct before the first commit');
    assert.equal(deferredLayoutNotice(first), 'The card just restarted. The saved layout will be checked shortly.');
    const update = (uptimeMs, at) => report('', '', { at, patch: { ...restarting, uptimeMs, projectHead: 'committed' } });
    p.render(update(11999));
    p.render(update(12000, -1)); // A response to an older request is not proof of a fresh check.
    p.render(update(12000, null));
    p.render(update(undefined));
    await p.flush();
    assert.deepEqual(p.requested, []);
    p.render(update(12000));
    await p.flush();
    assert.deepEqual(p.requested, [[p.cardId, true]]);
    p.cleanup();
  });
}

const station = phaseStartedMs => ({ transport: 'station', transition: 'station', phase: 'station',
  transitionPending: false, phaseStartedMs });

for (const [network, wifi, deadline] of [
  ['without a phase timestamp', undefined, 16860],
  ['with a confirmed station', station(7800), 16800],
]) {
  test('a late Wi-Fi return does not ask for layout permission during the writer’s last chunks ' + network, async t => {
    const report = streamReports(t);
    const sample = (uptimeMs, projectHead = '', at) => report('', '', { at, patch: { ...restarting, uptimeMs, wifi, projectHead } });
    const first = sample(10860);
    const p = passivePickup(t, { initial: first, misses: 0 });
    assert.equal(deferPassiveLayoutRead(first, { starter: true, savedMatch: true }), false);
    p.render(sample(12105));
    await p.flush();
    assert.deepEqual(p.requested, [], 'a second viewer must not displace the upload permission');
    p.render(sample(deadline - 1, 'committed'));
    p.render(sample(18000, 'committed', -1));
    await p.flush();
    assert.deepEqual(p.requested, [], 'neither an advancing head nor an old request releases the hold');
    p.render(sample(deadline, 'committed'));
    await p.flush();
    assert.deepEqual(p.requested, [[p.cardId, true]]);
    p.cleanup();
  });
}

function restartHeartbeat(t, uptime) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const host = 'practice.invalid', card = { id: 'lw-123456789abc' };
  const page = Object.assign(new EventTarget(), { hidden: false });
  const readiness = { ...restarting, app: 'Lightweaver', provisioningContractVersion: 1, runtimePhase: 'ready',
    cardId: card.id, bootId: 'first', firmwareVersion: '1.9.1', buildId: 'b'.repeat(40),
    knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true,
    projectId: 'tree', projectRevision: 0, projectHead: '', projectFingerprint: FP_A };
  const requests = [];
  const link = createCardLink({ host, visibilityTarget: page, directPingIntervalMs: 20000, fetchImpl: async url => {
    assert.equal(url, 'http://practice.invalid/api/status');
    requests.push(now);
    return { ok: true, json: async () => ({ ...readiness, uptimeMs: uptime(now, requests.length) }) };
  } });
  t.after(() => link.destroy());
  const report = (patch, at = now) => link.dispatch({ type: 'direct-status', host, card, expectedCard: card,
    connected: true, readiness: recordStatusRead({ ...readiness, ...patch }, at) });
  const tick = async ms => { now += ms; t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  return { link, page, requests, tick, report };
}

for (const [first, wifi, deadline] of [
  [10860, station(7800), 16800],
  [10860, station(2300), 12000],
  [10860, undefined, 16860],
  [11999, station('7800'), 17999],
  [12200, { ...station(7800), phase: undefined }, 16800],
  [12300, { ...station(8200), transition: undefined }, 17200],
  [14300, station(14000), 22000],
]) {
  test(`restart at ${first} ms keeps one status check at ${deadline} ms despite phase changes`, async t => {
    const { link, requests, tick, report } = restartHeartbeat(t, now => first + now - 1000);
    report({ uptimeMs: first, wifi });
    await tick(100);
    report({ uptimeMs: first + 100, wifi: station(2000) });
    await tick(100);
    report({ uptimeMs: first + 200, wifi: station(first + 150) });
    await tick(deadline - first - 201);
    assert.deepEqual(requests, []);
    assert.equal(deferPassiveLayoutRead(link.getState()), true);
    await tick(1);
    assert.deepEqual(requests, [1000 + deadline - first]);
    assert.equal(deferPassiveLayoutRead(link.getState()), false);
    report({ uptimeMs: deadline + 1, wifi: station(deadline), projectHead: 'updated' });
    assert.equal(deferPassiveLayoutRead(link.getState()), false, 'a later network transition cannot rearm startup');
    await tick(9000);
    assert.equal(requests.length, 1);
  });
}

test('only verified station evidence extends an initial sighting at or after twelve seconds', t => {
  for (const wifi of [
    station(null), station(-1), station('7800'), station(7800.5), station(12001),
    { ...station(7800), transport: 'ap' }, { ...station(7800), transitionPending: true },
    { ...station(7800), transition: 'handoff-ready' }, { ...station(7800), phase: 'reconnecting' },
    { ...station(7800), transition: null }, { ...station(7800), phase: null },
  ]) {
    const report = streamReports(t);
    const sample = (uptimeMs, wifi) => report('', '', { patch: { ...restarting, uptimeMs, wifi } });
    assert.equal(deferPassiveLayoutRead(sample(12000, wifi)), false);
    assert.equal(deferPassiveLayoutRead(sample(12500, station(12300))), false);
  }
});

test('a restarted layout brings forward one ordinary status only for the remaining uptime', async t => {
  const { link, requests, tick, report } = restartHeartbeat(t, (_, i) => i === 1 ? 11999 : 12000);
  report({ commandReady: false, runtimePhase: 'recovering' });
  report({ commandReady: true });
  await tick(7999);
  assert.deepEqual(requests, []);
  await tick(1);
  assert.deepEqual(requests, [9000]);
  await tick(19999);
  assert.equal(requests.length, 1);
  assert.equal(deferPassiveLayoutRead(link.getState()), true);
  await tick(1);
  assert.equal(requests.length, 2);
  assert.equal(deferPassiveLayoutRead(link.getState()), false);
});

test('a restarted layout keeps the first deadline across an early check, a visibility bounce and stale status', async t => {
  const { link, page, requests, tick, report } = restartHeartbeat(t, now => 3000 + now);
  report();
  await tick(1000);
  assert.ok(link.checkForController(link.getState()));
  await tick(1);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  await tick(1400);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await tick(1);
  report({ uptimeMs: 60000 }, 500);
  await tick(5597);
  assert.deepEqual(requests, [2001, 3402]);
  assert.equal(deferPassiveLayoutRead(link.getState()), true);
  await tick(1);
  assert.deepEqual(requests, [2001, 3402, 9000]);
  assert.equal(deferPassiveLayoutRead(link.getState()), false);
});

test('a restarted layout wait is confined to the verified legacy software boot and installed project', t => {
  for (const change of [
    { resetReason: 1 }, { resetReason: '3' }, { buildNumber: 3499 }, { buildNumber: 3501 },
    { uptimeMs: -1 }, { uptimeMs: null }, { uptimeMs: '4000' }, { uptimeMs: 12000 },
    { capabilities: { controllerLease: 1 } }, { knownGoodProject: false }, { projectId: '' },
    { projectRevision: null }, { projectFingerprint: '' }, { provisionalSetup: true }, { safeMode: true },
  ]) {
    const link = streamReports(t)('', '', { patch: { ...restarting, ...change } });
    assert.equal(deferPassiveLayoutRead(link), false, JSON.stringify(change));
  }
  const report = streamReports(t);
  const link = report('', '', { patch: { ...restarting, projectRevision: 0 } });
  assert.equal(deferPassiveLayoutRead(link), true);
  assert.equal(deferPassiveLayoutRead(link, { starter: true, savedMatch: true }), false);
  for (const change of [{ host: 'other.local' }, { operationGeneration: 8 }, { validatedBootId: 'changed' },
    { card: { id: 'lw-123456789999' } }, { state: 'connected-bridge', transport: 'bridge' }]) {
    assert.equal(deferPassiveLayoutRead({ ...link, ...change }), false);
  }
});

test('a restarted layout does not interrupt a local writer or bypass a named preview', async t => {
  const advance = nextStreamPoll(t);
  const report = streamReports(t);
  const p = passivePickup(t, { initial: report('', '', { patch: restarting }), writing: true, misses: 0 });
  const live = report('writer', 'pattern', { patch: restarting });
  assert.equal(deferPassiveLayoutRead(live, { starter: true, savedMatch: true }), true);
  assert.match(deferredLayoutNotice(live), /Another Studio window/);
  p.render(live);
  const clear = () => report('', '', { patch: { ...restarting, uptimeMs: 12001 } });
  const first = clear();
  assert.match(deferredLayoutNotice(first), /confirm the preview has stopped/);
  p.render(first);
  advance();
  p.render(clear());
  await p.tick();
  assert.deepEqual(p.requested, []);
  p.initialWriter.release();
  await p.tick();
  assert.deepEqual(p.requested, [[p.cardId, true]]);
  p.cleanup();
});

test('Card Home identifies a preview wait without disclosing window or unknown screen labels', t => {
  const advance = nextStreamPoll(t);
  const report = streamReports(t);
  assert.equal(deferredLayoutNotice(report('other-window', 'layout')),
    'Another Studio window is sending from Layout. The saved layout check is waiting.');
  assert.equal(deferredLayoutNotice(report('other-window', 'untrusted')),
    'Another Studio window is sending a preview. The saved layout check is waiting.');
  const clear = report();
  assert.equal(deferredLayoutNotice(clear), 'Waiting for the card to confirm the preview has stopped.');
  assert.equal(deferredLayoutNotice({ ...clear, operationGeneration: 9 }), '');
  advance();
  assert.equal(deferredLayoutNotice(report()), '');
  assert.equal(deferredLayoutNotice(report(studioWindowId(), 'pattern')), '');
  assert.equal(deferredLayoutNotice(report('', '', { patch: { studioStream: true } })), '');
  assert.equal(deferredLayoutNotice(report('other-window', 'pattern', { patch: { projectHead: '' } })), '');
});

test('Card Home hides idle starter settings through a preview wait and pickup, keeping hardware operations mounted', t => {
  const advance = nextStreamPoll(t);
  const setup = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../v3/lw-card.jsx', import.meta.url), 'utf8');
  const showFacts = new Function('openingInstalled', 'hardwareActionState',
    'return ' + card.match(/\{(\(!openingInstalled .*?\)) && <CardFacts/)[1]);
  const deps = { installedHome: true, keepProjectForCardControls: () => false, resolution: { kind: 'none' }, cardState: {},
    artworkReadOnly: false, deferPassiveLayoutRead, deferredLayoutNotice, switchingCard: false, saveDeadline: null };
  const render = new Function(...Object.keys(deps), 'cardLink', 'session', 'untouchedStarter', 'pickupFinished', 'renderHomePanels',
    setup.slice(setup.indexOf('  const autoPickupTarget ='), setup.indexOf('  useEffect(', setup.indexOf('  const openingInstalled =')))
    + 'return ' + setup.match(/\{(renderHomePanels\?\.\([^}]+\))\}/)[1]);
  const facts = (link, { untouched = true, status = 'idle', finished = '', ready = true } = {}) =>
    render(...Object.values(deps), link, { capabilities: { installedControl: ready }, draft: { relationship: 'none' },
      installation: { fingerprint: FP_A }, identity: link.readiness }, untouched, finished, pending => showFacts(pending, { status }));
  const report = streamReports(t);
  assert.equal(facts(report('', '', { patch: { projectHead: '' } })), true, 'nothing to wait for or open');
  const recent = report('', '', { patch: { ...restarting, projectHead: '' } });
  assert.equal(facts(recent), false, 'the first layout may still arrive after a restart');
  assert.equal(facts(recent, { untouched: false }), true);
  assert.equal(facts(recent, { status: 'loading' }), true);
  deps.resolution.kind = 'saved-match';
  deps.cardState.evidence = { ...recent.readiness, bootId: 'previous' };
  assert.equal(facts(recent), false, 'a different boot cannot expedite pickup');
  deps.cardState.evidence = recent.readiness;
  assert.equal(facts(recent), true, 'an exact local copy can open now');
  deps.resolution.kind = 'none';
  const active = report('writer', 'pattern');
  assert.equal(facts(active), false);
  assert.equal(facts(active, { status: 'loading' }), true);
  assert.equal(facts(active, { untouched: false }), true);
  assert.equal(facts(active, { ready: false }), true);
  assert.equal(facts(report()), false, 'first clear still waits');
  advance();
  const stopped = report();
  assert.equal(deferPassiveLayoutRead(stopped), false);
  assert.equal(facts(stopped), false, 'ordinary pickup is now opening');
  assert.equal(facts(stopped, { finished: stopped.card.id + ':' + stopped.validatedBootId }), true);
});

test('a direct Card visit puts project and reset choices after a waiting installation', t => {
  const advance = nextStreamPoll(t);
  const setup = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../v3/lw-card.jsx', import.meta.url), 'utf8');
  const choices = new Function('route', 'layoutWaiting', 'playbackHome', 'showPlayback', 'cardLifecycle',
    'const showPublicWorkerStart = false, setupLoadOffer = false, installIntentOpen = false, cardRoute = new Map(), wiringTestActive = false, cardBlackedOut = false;'
    + card.slice(card.indexOf('  const offerProjectStart ='), card.indexOf('  const canContinue ='))
    + 'return { first: showProjectStart, below: choicesBelow };');
  // Run the presentation handoff and its cleanups as Card Home updates.
  const effects = [];
  let index, waiting = false;
  const React = { useLayoutEffect(run, deps) {
    const slot = index++, previous = effects[slot];
    if (previous && deps.every((value, i) => previous.deps[i] === value)) return;
    previous?.cleanup?.();
    effects[slot] = { deps, cleanup: run() };
  } };
  const notify = value => { waiting = value; };
  const present = new Function('React', 'onLayoutWaitChange', 'layoutWait', 'autoPickupTarget', 'openingInstalled',
    setup.slice(setup.indexOf('  const pendingTarget ='), setup.indexOf('  const identityStatus =')));
  const report = streamReports(t);
  const overview = (link, target = 'verified', opening = false) => {
    index = 0;
    present(React, notify, deferredLayoutNotice(link), target, opening);
    return choices({ section: 'overview' }, waiting, false, false);
  };
  assert.deepEqual(overview(report(), 'verified', true), { first: true, below: false });
  const active = report('writer', 'pattern');
  assert.deepEqual(overview(active), { first: false, below: true });
  assert.deepEqual(overview(report()), { first: false, below: true });
  advance();
  assert.deepEqual(overview(report(), 'verified', true), { first: false, below: true });
  assert.deepEqual(overview(report(), 'another', true), { first: true, below: false });
  assert.deepEqual(overview(report()), { first: true, below: false });
  assert.deepEqual(choices({ section: 'setup' }, true, false, false), { first: false, below: false });
  assert.deepEqual(choices({ section: 'overview' }, false, true, false), { first: false, below: true });
  assert.deepEqual(choices({ section: 'overview' }, false, false, false, { state: 'update-recovering' }),
    { first: false, below: false });
});

test('two clear polls during a Patterns to Layout handoff cannot take the writer’s permission', async t => {
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const report = streamReports(t);
  const p = passivePickup(t, { initial: report('writer', 'pattern'), misses: 0 });
  t.after(p.cleanup);
  const clear = (at, received) => {
    time = received;
    p.render(report('', '', { at }));
  };
  // Relative to the writer stopping Patterns. Its Layout lease is still in flight.
  clear(1745, 1824);
  clear(4333, 4412);
  await p.flush();
  assert.deepEqual(p.requested, []);
  time = 4765;
  const layout = report('writer', 'layout', { at: 4686 });
  p.render(layout);
  assert.match(deferredLayoutNotice(layout), /from Layout/);
  clear(5600, 5700);
  clear(7000, 7080); // Beyond the original clear, not the new one.
  clear(10699, 10820); // Started too early, even though it arrived after the cutoff.
  await p.flush();
  assert.deepEqual(p.requested, []);
  clear(10900, 10980);
  await p.flush();
  assert.deepEqual(p.requested, [[p.cardId, true]]);
});

test('an idle editor releases the passive reader at the next five-second poll without another probe', async t => {
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const report = streamReports(t);
  const p = passivePickup(t, { initial: report('writer', 'layout'), misses: 0 });
  t.after(p.cleanup);
  time = 1200;
  p.render(report('', '', { at: 1100 }));
  time = 6200;
  await p.tick();
  assert.deepEqual(p.requested, [], 'elapsed time alone cannot release permission');
  time = 6300;
  p.render(report('', '', { at: 6200 }));
  await p.flush();
  assert.deepEqual(p.requested, [[p.cardId, true]]);
});

test('back-to-back clear replies still wait but our own active editor ends the wait immediately', t => {
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const report = streamReports(t);
  report('writer', 'pattern');
  time = 4505;
  assert.equal(deferPassiveLayoutRead(report('', '', { at: 4423 })), true);
  time = 4627;
  assert.equal(deferPassiveLayoutRead(report('', '', { at: 4543 })), true);
  time = 4700;
  assert.equal(deferPassiveLayoutRead(report(studioWindowId(), 'layout', { at: 4630 })), false);
});

test('a visible viewer waits through the other editor’s screen change, then reads the same head once', async t => {
  const advance = nextStreamPoll(t);
  const report = streamReports(t);
  const p = passivePickup(t, { initial: report('writer', 'pattern'), misses: 0 });
  await p.tick();
  assert.deepEqual(p.requested, []);
  const gap = report();
  p.render(gap);
  p.render({ ...gap });
  p.render(report('writer', 'layout'));
  p.render(report());
  await p.tick();
  assert.deepEqual(p.requested, []);
  assert.equal(p.stored(), null);
  advance();
  p.render(report());
  await p.flush();
  const checked = p.stored();
  assert.equal(checked.backup, null); // Only a real empty list can confirm this.
  p.render(report('writer', 'pattern'));
  assert.equal(p.stored(), checked);
  p.render(report());
  advance();
  p.render(report());
  await p.flush();
  assert.equal(p.stored(), checked);
  assert.deepEqual(p.requested, [[p.cardId, true]]);
  p.cleanup();
});

test('a checked layout stays available on the same selection during another editor’s preview', async t => {
  const report = streamReports(t);
  const checked = { projectId: 'tree', head: 'layout', project: { id: 'tree' } };
  const p = passivePickup(t, { initial: report(), checked });
  await p.flush();
  assert.equal(p.stored().backup, checked);
  p.render(report('writer', 'pattern'));
  assert.equal(p.stored().backup, checked);
  p.render(report('', '', { patch: { projectHead: 'different' } }));
  assert.equal(p.stored(), null);
  p.cleanup();
});

test('old, overlapping, unmeasured and explicit reports cannot settle a passive screen change', t => {
  let time = 10;
  t.mock.method(performance, 'now', () => ++time);
  const report = streamReports(t);
  const old = performance.now();
  report('writer', 'pattern');
  const held = options => assert.equal(deferPassiveLayoutRead(report('', '', options)), true);
  held({ at: old });
  assert.equal(deferPassiveLayoutRead(report(studioWindowId(), 'pattern', { at: old })), true);
  held({ at: null });
  const overlap = performance.now();
  held();
  time += 5000;
  held({ at: overlap });
  held({ explicitRecheck: true });
  assert.equal(deferPassiveLayoutRead(report()), false);
  report('writer', 'layout');
  const first = report();
  assert.equal(deferPassiveLayoutRead(first), true);
  for (const patch of [{ host: 'new.local' }, { operationGeneration: 9 }, { validatedBootId: 'new' },
    { card: { id: 'lw-222222222222' } }, { transport: 'bridge' }]) {
    assert.equal(deferPassiveLayoutRead({ ...first, ...patch }), false);
  }
  assert.equal(deferPassiveLayoutRead(report('', '', { patch: { projectHead: 'different' } })), false);
});

test('a second clear status during a switch waits and rechecks the original layout before asking for permission', async t => {
  const advance = nextStreamPoll(t);
  for (const outcome of ['cancelled', 'changed', 'card', 'boot', 'renewed', 'closed']) {
    const report = streamReports(t);
    const p = passivePickup(t, { initial: report('writer', 'pattern'), misses: 0 });
    p.render(report());
    const finish = beginCardSwitch('lw-777777778888', 'Other');
    t.after(finish);
    advance();
    const clear = report();
    p.render(clear);
    await p.flush();
    assert.deepEqual(p.requested, []);
    if (outcome === 'changed') p.change({ ...clear, operationGeneration: 9 });
    if (outcome === 'card') p.change({ ...clear, card: { id: 'lw-777777778888' },
      readiness: { ...clear.readiness, cardId: 'lw-777777778888' } });
    if (outcome === 'boot') p.change({ ...clear, validatedBootId: 'next', readiness: { ...clear.readiness, bootId: 'next' } });
    if (outcome === 'renewed') p.change(report('writer', 'layout'));
    if (outcome === 'closed') p.cleanup();
    finish();
    await p.flush();
    assert.equal(p.requested.length, outcome === 'cancelled' ? 1 : 0);
    p.cleanup();
  }
});

test('an active foreign stream arriving before activation or a retry stops the passive permission request', async t => {
  for (const hidden of [false, true]) {
    const report = streamReports(t);
    const p = passivePickup(t, { initial: report(), visibility: { hidden }, misses: hidden ? 0 : 1 });
    await p.flush();
    p.change(report('other', 'pattern')); // Before React can commit the latest report.
    if (hidden) await p.activate();
    else await p.tick();
    assert.equal(p.requested.length, hidden ? 0 : 1);
    assert.equal(p.stored(), null);
    p.cleanup();
  }
});

test('only an exact named active stream on a legacy direct link defers passive layout reads', t => {
  const link = streamReports(t)('writer', 'pattern');
  const status = link.readiness;
  assert.equal(deferPassiveLayoutRead(link), true);
  for (const patch of [
    { studioStream: false }, { streamWindow: '' }, { streamWindow: studioWindowId() },
    { capabilities: {} }, { capabilities: { studioStreamPriority: 1, controllerLease: 1 } },
    { cardId: 'lw-222222222222' }, { bootId: 'different' },
  ]) assert.equal(deferPassiveLayoutRead({ ...link, readiness: { ...status, ...patch } }), false);
  assert.equal(deferPassiveLayoutRead({ ...link, transport: 'bridge', state: 'connected-bridge' }), false);
  assert.equal(deferPassiveLayoutRead({ ...link, state: 'disconnected' }), false);
});

for (const visibility of [{ hidden: true }, { visibilityState: 'hidden' }, { prerendering: true }]) {
  test(`a passive layout waits for activation before even requesting permission (${Object.keys(visibility)[0]})`, async t => {
    const p = passivePickup(t, { misses: 0, visibility });
    await p.tick();
    assert.deepEqual(p.requested, []);
    assert.deepEqual(p.results, []);
    await p.activate();
    await p.activate();
    assert.deepEqual(p.requested, [[p.cardId, true]]);
    assert.equal(p.results.length, 1);
    p.cleanup();
  });
}

test('activation during a card switch waits for cancellation and never follows the new selection', async t => {
  for (const change of ['cancelled', 'switched', 'unmounted']) {
    const p = passivePickup(t, { misses: 0, visibility: { hidden: true } });
    const finish = beginCardSwitch('lw-777777778888', 'Other');
    t.after(finish);
    await p.activate();
    assert.equal(p.requested.length, 0);
    if (change === 'switched') p.change({ operationGeneration: 8 });
    if (change === 'unmounted') p.cleanup();
    finish();
    await p.flush();
    assert.equal(p.requested.length, change === 'cancelled' ? 1 : 0);
    p.cleanup();
  }
});

test('a project swap defers passive permission from switch release through the installer claim', async t => {
  const cardId = 'lw-123456789abc';
  const initial = { card: { id: cardId }, host: 'practice.invalid', transport: 'direct', operationGeneration: 7,
    readiness: { cardId, projectId: 'mandala', bootId: 'first', projectHead: 'layout', projectRevision: 1,
      capabilities: { controllerLease: 1 }, controller: { active: false, generation: 0, busy: false } } };
  const finish = beginCardSwitch(cardId, 'Neon');
  t.after(finish);
  const p = passivePickup(t, { initial, misses: 0 });
  t.after(p.cleanup);
  // putPiece publishes the replacement before releasing the switch. The
  // installer has not yet mounted to request control or reserve the writer.
  p.location.hash = LOAD_VERSION_ROUTE;
  finish();
  await p.flush();
  assert.deepEqual(p.requested, [], 'no unfenced read may race the arriving controller claim');
  await p.tick();
  assert.deepEqual(p.requested, [], 'a slow handoff still waits');
  const writer = p.hold();
  assert.equal(writer.ok, true);
  p.location.hash = '#screen=pattern';
  await p.tick();
  assert.deepEqual(p.requested, []);
  writer.release();
  await p.tick();
  assert.deepEqual(p.requested, [[cardId, true]]);
});

test('the replacement handoff leaves ordinary switches and pre-lease cards readable', async t => {
  for (const lease of [true, false]) {
    const initial = streamReports(t)('', '', { patch: { capabilities: lease ? { controllerLease: 1 } : {} } });
    const finish = beginCardSwitch(initial.card.id, 'Neon');
    t.after(finish);
    const p = passivePickup(t, { initial, misses: 0 });
    if (!lease) p.location.hash = LOAD_VERSION_ROUTE;
    finish();
    await p.flush();
    assert.deepEqual(p.requested, [[p.cardId, true]]);
    p.cleanup();
  }
});

test('a passive layout retry pauses while hidden and cannot follow a switch or closed view', async t => {
  for (const change of ['current', 'closed', 'switched']) {
    const p = passivePickup(t);
    await p.flush();
    p.document.hidden = true;
    await p.tick();
    assert.equal(p.requested.length, 1);
    if (change === 'closed') p.cleanup();
    if (change === 'switched') p.change({ operationGeneration: 8 });
    await p.activate();
    assert.equal(p.requested.length, change === 'current' ? 2 : 1);
    p.cleanup();
  }
});

test('a passive layout retry waits out the same card write, then opens on the first free attempt', async t => {
  for (const remote of [false, true]) {
    const p = passivePickup(t);
    await p.flush();
    const writer = p.hold(remote ? p.other : undefined);
    assert.equal(writer.ok, true);
    for (let i = 0; i < 7; i++) await p.tick();
    assert.deepEqual(p.requested, [[p.cardId, true]]);
    assert.equal(p.results.length, 0);
    writer.release();
    await p.tick();
    assert.deepEqual(p.requested, [[p.cardId, true], [p.cardId, true]]);
    assert.equal(p.results.length, 1);
    assert.equal(p.results[0].backup, null);
    p.cleanup();
  }
});

test('a passive first read waits during activation and a closed view never resumes it', async t => {
  for (const close of [false, true]) {
    const p = passivePickup(t, { misses: 0, writing: true });
    assert.equal(p.initialWriter.ok, true);
    await p.flush();
    assert.deepEqual(p.requested, []);
    if (close) p.cleanup();
    p.initialWriter.release();
    await p.tick();
    assert.equal(p.requested.length, close ? 0 : 1);
    assert.equal(p.results.length, close ? 0 : 1);
  }
});

test('a passive retry cannot follow another selection or a cancelled view', async t => {
  for (const patch of [{ card: { id: 'another' } }, { operationGeneration: 8 }, { host: 'other.invalid' }, { readiness: { bootId: 'second' } }, null]) {
    const p = passivePickup(t);
    await p.flush();
    if (patch) p.change(patch);
    else p.cleanup();
    await p.tick();
    assert.deepEqual(p.requested, [[p.cardId, true]]);
  }
});

test('a passive result returning after reselection cannot mark the new card empty', async t => {
  const p = passivePickup(t, { misses: 0 });
  p.change({ operationGeneration: 8 });
  await p.flush();
  assert.equal(p.requested.length, 1);
  assert.equal(p.results.length, 0);
});

test('a write on another card does not delay or extend the normal six layout attempts', async t => {
  const p = passivePickup(t, { misses: 10 });
  await p.flush();
  const writer = p.hold(undefined, 'other');
  for (let i = 0; i < 8; i++) await p.tick();
  assert.equal(p.requested.length, 6);
  assert.equal(p.results.length, 0);
  writer.release();
});

test('the open project on the card matches, with no action', () => {
  const link = deriveCardProjectLink({ card: { projectId: 'strip-proj', projectName: 'Test Strip', projectFingerprint: FP_A }, openProject: testStrip });
  assert.equal(link.state, 'matches');
  assert.equal(link.line, 'Test Strip is on this card');
  assert.equal(link.primary, null);
  assert.equal(link.editsPending, false);
});

test('a shared id never attributes the local title to the card or removes a pending rename', () => {
  const card = { projectId: 'mandala', projectName: 'Mandala Test', projectFingerprint: FP_A };
  const openProject = { id: card.projectId, name: 'Tree', fingerprint: FP_B };
  const guest = deriveCardProjectLink({ card, openProject, libraryReady: true });
  assert.equal(guest.line, 'Mandala Test is on this card');
  assert.equal(guest.primary.id, 'sign-in-to-save');
  assert.equal(guest.editsPending, true);
  const ordinary = deriveCardProjectLink({ card, openProject });
  assert.equal(ordinary.line, guest.line);
  assert.equal(ordinary.primary, null);
  const renamed = deriveCardProjectLink({ card, openProject: { ...openProject, draftMoved: true } });
  assert.equal(renamed.line, 'Mandala Test is on this card, but your latest changes are not');
  assert.equal(renamed.changesNotOnCard, true);
  assert.equal(renamed.primary.id, 'save-changes');
});

test('same id with a different well-formed fingerprint still matches but has edits pending', () => {
  const link = deriveCardProjectLink({ card: { projectId: 'strip-proj', projectFingerprint: FP_B }, openProject: testStrip });
  assert.equal(link.state, 'matches');
  assert.equal(link.editsPending, true);
  // A fingerprint difference alone claims nothing: an adopted project can
  // never recompute the card's fingerprint.
  assert.equal(link.line, 'Test Strip is on this card');
  assert.equal(link.changesNotOnCard, undefined);
});

test('a draft that moved on since its recorded install says the card does not have the changes', () => {
  const link = deriveCardProjectLink({ card: { projectId: 'strip-proj', projectFingerprint: FP_B }, openProject: { ...testStrip, draftMoved: true } });
  assert.equal(link.state, 'matches');
  assert.equal(link.changesNotOnCard, true);
  assert.equal(link.line, 'Test Strip is on this card, but your latest changes are not');
  assert.deepEqual(link.primary, { id: 'save-changes', label: 'Save changes to card' });
});

test('a legacy card with no fingerprint matches on id alone', () => {
  const link = deriveCardProjectLink({ card: { projectId: 'strip-proj', projectFingerprint: '' }, openProject: testStrip });
  assert.equal(link.state, 'matches');
  assert.equal(link.editsPending, false);
});

test('a different project that is in the library offers to open it', () => {
  const link = deriveCardProjectLink({ card: lotusCard, libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', revision: 3 }, signedIn: true, openProject: testStrip });
  assert.equal(link.state, 'different-in-library');
  assert.equal(link.line, 'This card plays Gallery Lotus');
  assert.deepEqual(link.primary, { id: 'open-library-project', label: 'Open Gallery Lotus' });
  assert.deepEqual(link.secondary, { id: 'keep-and-save', label: 'Keep Test Strip and save to card' });
});

test('a project that is not in the library offers a copy when signed in, signs in otherwise', () => {
  const inn = deriveCardProjectLink({ card: lotusCard, signedIn: true, openProject: testStrip });
  assert.equal(inn.state, 'different-not-in-library');
  assert.equal(inn.line, "This card plays Gallery Lotus, which isn't in your library");
  assert.deepEqual(inn.primary, { id: 'take-a-copy', label: 'Make my own copy' });
  assert.equal(inn.secondary.id, 'keep-and-save');
  const out = deriveCardProjectLink({ card: lotusCard, signedIn: false, openProject: testStrip });
  assert.deepEqual(out.primary, { id: 'sign-in', label: 'Sign in' });
});

test('nothing open: no secondary', () => {
  const link = deriveCardProjectLink({ card: lotusCard, libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus' }, openProject: { id: 's', name: 'New', starterPending: true } });
  assert.equal(link.primary.id, 'open-library-project');
  assert.equal(link.secondary, null);
});

test('the strip-finding setup with a real project open saves that project', () => {
  const card = { projectId: BENCH_PROJECT_ID, provisionalSetup: true, outputs: [{ pin: 18, pixels: 41 }] };
  const link = deriveCardProjectLink({ card, openProject: testStrip });
  assert.equal(link.state, 'bench-with-project');
  assert.equal(link.line, 'This card has the strip-finding setup: 41 lights on one output');
  assert.deepEqual(link.primary, { id: 'save-open', label: 'Save Test Strip to card' });
  assert.deepEqual(link.secondary, { id: 'make-from-strips', label: 'Make a project from these strips' });
});

test('the strip-finding setup with nothing open makes a project from the strips', () => {
  const card = { projectId: BENCH_PROJECT_ID, provisionalSetup: true, outputs: [{ pin: 18, pixels: 21 }, { pin: 19, pixels: 20 }] };
  const link = deriveCardProjectLink({ card, openProject: null });
  assert.equal(link.state, 'bench-starter');
  assert.equal(link.line, 'This card has the strip-finding setup: 41 lights on 2 outputs');
  assert.equal(link.primary.id, 'make-from-strips');
  assert.equal(link.secondary, null);
});

test('a browser note cannot authorize a restore or prove what an empty card played', () => {
  const link = deriveCardProjectLink({ card: { blank: true }, memory: { projectId: 'lotus', name: 'Gallery Lotus' } });
  assert.equal(link.state, 'blank');
  assert.equal(link.primary, null);
  assert.equal(deriveCardProjectLink({ card: {}, memory: { projectId: 'lotus' } }), null);
});

test('an empty card with nothing remembered leaves the blank flow alone', () => {
  const link = deriveCardProjectLink({ card: { blank: true } });
  assert.equal(link.state, 'blank');
  assert.equal(link.primary, null);
});

test('no copy contains a dash used as punctuation', () => {
  const link = deriveCardProjectLink({ card: lotusCard, openProject: testStrip });
  assert.doesNotMatch(`${link.line}${link.primary.label}${link.secondary.label}`, /[—–]/);
});

const backup = { projectId: 'lotus', revision: 4, owner: { accountId: 'acct-adrian', name: 'Adrian' } };

test('a pending read on a second installed card never offers to overwrite it with the first project', () => {
  const input = { card: { ...lotusCard, cardId: 'B' }, openProject: testStrip };
  for (const signedIn of [true, false]) {
    const pending = deriveCardProjectLink({ ...input, signedIn, backupPending: true });
    assert.equal(pending.secondary, null);
    const confirmedEmpty = deriveCardProjectLink({ ...input, signedIn, backupPending: false });
    assert.equal(confirmedEmpty.secondary.id, 'keep-and-save', 'an intentional transfer remains available');
    const recovered = { ...testStrip, origin: { kind: 'card-partial', cardId: 'A' } };
    assert.equal(deriveCardProjectLink({ ...input, signedIn, openProject: recovered }).secondary, null);
    assert.equal(deriveCardProjectLink({ ...input, signedIn, openProject: { ...testStrip, installedCardId: 'A' } }).secondary, null);
  }
  const arrived = deriveCardProjectLink({ ...input, backup });
  assert.equal(arrived.primary.id, 'open-offline-backup');
});

test('signed out with a backup: the offline copy is primary, sign in is secondary', () => {
  const link = deriveCardProjectLink({ card: lotusCard, signedIn: false, openProject: testStrip, backup });
  assert.equal(link.state, 'different-not-in-library');
  assert.deepEqual(link.primary, { id: 'open-offline-backup', label: 'Open the offline copy' });
  assert.deepEqual(link.secondary, { id: 'sign-in', label: 'Sign in' });
});

test('signed in as the backup owner, with the project gone from the library, says it was removed', () => {
  const link = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-adrian' }, openProject: testStrip, backup });
  assert.equal(link.state, 'removed-from-library');
  assert.equal(link.line, 'Gallery Lotus was removed from your library. The card still has its strips and wiring, without the artwork.');
  assert.deepEqual(link.primary, { id: 'open-offline-backup', label: "Open the card's copy" });
  assert.deepEqual(link.secondary, { id: 'keep-and-save', label: 'Keep Test Strip and save to card' });
  const none = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-adrian' }, openProject: { id: 's', name: 'New', starterPending: true }, backup });
  assert.equal(none.secondary, null);
});

test('the removed-library message describes the artwork actually in the card copy', () => {
  for (const svgText of ['<svg><path d="M0 0L4 3"/></svg>', '', null]) {
    const project = { id: backup.projectId, layout: { svgText } };
    const link = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-adrian' },
      openProject: testStrip, backup: { ...backup, project } });
    assert.equal(link.state, 'removed-from-library');
    assert.equal(link.line, svgText
      ? 'Gallery Lotus was removed from your library. The card still has its artwork, strips and wiring.'
      : 'Gallery Lotus was removed from your library. The card still has its strips and wiring, without the artwork.');
    assert.equal(link.primary.id, 'open-offline-backup');
  }
});

test('the owner is matched by username when ids are not both known', () => {
  const named = { projectId: 'lotus', owner: { name: 'Adrian', username: 'Adrian' } };
  const mine = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { username: 'adrian' }, openProject: testStrip, backup: named });
  assert.equal(mine.state, 'removed-from-library');
  const theirs = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { username: 'guest' }, openProject: testStrip, backup: named });
  assert.equal(theirs.state, 'another-account');
});

test('a library match with a newer library revision does not silently load', () => {
  const link = deriveCardProjectLink({
    card: { ...lotusCard, projectRevision: 3 },
    libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', cardRevision: 5 },
    signedIn: true, openProject: testStrip, backup,
  });
  assert.equal(link.state, 'revision-differs');
  assert.equal(link.direction, 'card-behind');
  assert.equal(link.line, 'This card plays an older Gallery Lotus. Your library has newer changes.');
  assert.deepEqual(link.primary, { id: 'open-library-project', label: 'Open Gallery Lotus' });
  assert.deepEqual(link.secondary, { id: 'keep-card-version', label: "Keep the card's version" });
});

test('a card behind the library keeps the date when the card has one', () => {
  const link = deriveCardProjectLink({
    card: { ...lotusCard, projectRevision: 3, savedAt: Date.UTC(2026, 11, 1) },
    libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', cardRevision: 5 },
    signedIn: true, openProject: testStrip,
  });
  assert.equal(link.line, 'This card plays an older Gallery Lotus from Dec 1. Your library has newer changes.');
});

test('a card ahead of the library offers the card version first', () => {
  const link = deriveCardProjectLink({
    card: { ...lotusCard, projectRevision: 7, savedAt: Date.UTC(2026, 10, 4) },
    libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', cardRevision: 5 },
    signedIn: true, openProject: testStrip,
  });
  assert.equal(link.state, 'revision-differs');
  assert.equal(link.direction, 'card-ahead');
  assert.equal(link.line, 'This card has a newer Gallery Lotus than your library.');
  assert.deepEqual(link.primary, { id: 'keep-card-version', label: "Open the card's version" });
  assert.deepEqual(link.secondary, { id: 'open-library-project', label: 'Open library version' });
});

test('direction falls back to saved times when revisions are unknown', () => {
  const behind = deriveCardProjectLink({
    card: { ...lotusCard, savedAt: 1000 },
    libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', fingerprint: FP_A, updatedAt: 2000 },
    signedIn: true, openProject: testStrip,
  });
  assert.equal(behind.direction, 'card-behind');
  const ahead = deriveCardProjectLink({
    card: { ...lotusCard, savedAt: 3000 },
    libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', fingerprint: FP_A, updatedAt: 2000 },
    signedIn: true, openProject: testStrip,
  });
  assert.equal(ahead.direction, 'card-ahead');
});

test('differing fingerprints with no ordering say both changed', () => {
  const link = deriveCardProjectLink({
    card: lotusCard,
    libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', fingerprint: FP_A },
    signedIn: true, openProject: testStrip,
  });
  assert.equal(link.state, 'revision-differs');
  assert.equal(link.direction, 'both-changed');
  assert.equal(link.line, 'This card and your library have different versions of Gallery Lotus.');
  assert.deepEqual(link.primary, { id: 'open-library-project', label: 'Open library version' });
  assert.deepEqual(link.secondary, { id: 'keep-card-version', label: "Open the card's version" });
});

test('no version evidence keeps the plain library state', () => {
  const link = deriveCardProjectLink({ card: { ...lotusCard, projectRevision: 3 }, libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus' }, signedIn: true, openProject: testStrip });
  assert.equal(link.state, 'different-in-library');
});

test('another account owns the backup: say whose library it came from and offer a copy', () => {
  const link = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-guest' }, openProject: testStrip, backup });
  assert.equal(link.state, 'another-account');
  assert.equal(link.line, "This card plays Gallery Lotus from Adrian's library. A copy here is yours, and theirs stays as it is.");
  assert.deepEqual(link.primary, { id: 'take-a-copy', label: 'Make my own copy' });
  assert.deepEqual(link.secondary, { id: 'keep-and-save', label: 'Keep Test Strip and save to card' });
});

test('signed in with no backup offers a copy instead of a rebuild', () => {
  const none = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-guest' }, openProject: testStrip });
  assert.equal(none.state, 'different-not-in-library');
  assert.deepEqual(none.primary, { id: 'take-a-copy', label: 'Make my own copy' });
});

test('an unknown owner keeps the not-in-library line and offers a copy', () => {
  const link = deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-guest' }, openProject: testStrip, backup: { projectId: 'lotus', owner: null } });
  assert.equal(link.state, 'different-not-in-library');
  assert.equal(link.line, "This card plays Gallery Lotus, which isn't in your library");
  assert.equal(link.primary.id, 'take-a-copy');
});

test('signed out stays as it was', () => {
  const link = deriveCardProjectLink({ card: lotusCard, signedIn: false, account: null, openProject: testStrip, backup });
  assert.equal(link.state, 'different-not-in-library');
  assert.equal(link.primary.id, 'open-offline-backup');
});

const archived = { cloudId: 'c9', title: 'Gallery Lotus' };

test('a project in the archive offers to restore it', () => {
  const link = deriveCardProjectLink({ card: lotusCard, archivedMatch: archived, signedIn: true, openProject: testStrip });
  assert.equal(link.state, 'in-archive');
  assert.equal(link.line, 'This card plays Gallery Lotus, which is in your archive');
  assert.deepEqual(link.primary, { id: 'restore-archived', label: 'Restore Gallery Lotus' });
  assert.deepEqual(link.secondary, { id: 'keep-and-save', label: 'Keep Test Strip and save to card' });
  const none = deriveCardProjectLink({ card: lotusCard, archivedMatch: archived, signedIn: true, openProject: { id: 's', name: 'New', starterPending: true } });
  assert.equal(none.secondary, null);
});

test('an active match beats an archived match, and a matching open project beats both', () => {
  const active = deriveCardProjectLink({ card: lotusCard, libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus' }, archivedMatch: archived, signedIn: true, openProject: testStrip });
  assert.equal(active.state, 'different-in-library');
  const open = deriveCardProjectLink({ card: lotusCard, archivedMatch: archived, signedIn: true, openProject: { id: 'lotus', name: 'Gallery Lotus' } });
  assert.equal(open.state, 'matches');
});

test('an archive match beats another-account and removed-from-library', () => {
  const link = deriveCardProjectLink({ card: lotusCard, archivedMatch: archived, signedIn: true, account: { id: 'acct-adrian' }, openProject: testStrip, backup });
  assert.equal(link.state, 'in-archive');
});

const copyOrigin = { kind: 'card-copy', sourceProjectId: 'lotus', cardId: 'lw-abc123' };
const myCopy = { id: 'copy-1', name: 'My Lotus', origin: copyOrigin };

test('an open copy of the card project waits to be saved to the card', () => {
  const link = deriveCardProjectLink({ card: { ...lotusCard, cardId: 'lw-abc123' }, signedIn: true, account: { id: 'acct-guest' }, openProject: myCopy, backup });
  assert.equal(link.state, 'copy-pending');
  assert.equal(link.line, "My Lotus is your copy of this card's project. Save it to the card to link them.");
  assert.deepEqual(link.primary, { id: 'save-open', label: 'Save My Lotus to card' });
  assert.equal(link.secondary, null);
});

test('copy-pending beats the library and archive branches, but needs the same card and project', () => {
  const beats = deriveCardProjectLink({ card: lotusCard, libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus' }, archivedMatch: archived, signedIn: true, openProject: myCopy });
  assert.equal(beats.state, 'copy-pending');
  const otherCard = deriveCardProjectLink({ card: { ...lotusCard, cardId: 'lw-other' }, signedIn: true, openProject: myCopy });
  assert.equal(otherCard.state, 'different-not-in-library');
  const otherProject = deriveCardProjectLink({ card: { ...lotusCard, projectId: 'rose' }, signedIn: true, openProject: myCopy });
  assert.notEqual(otherProject.state, 'copy-pending');
});

test('new copy has no dash punctuation', () => {
  const links = [
    deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'x' }, openProject: testStrip, backup }),
    deriveCardProjectLink({ card: lotusCard, signedIn: true, account: { id: 'acct-adrian' }, openProject: testStrip, backup }),
    deriveCardProjectLink({ card: lotusCard, archivedMatch: archived, signedIn: true, openProject: testStrip }),
    deriveCardProjectLink({ card: lotusCard, signedIn: true, openProject: myCopy }),
    deriveCardProjectLink({ card: lotusCard, libraryMatch: { cloudId: 'c1', title: 'Gallery Lotus', fingerprint: FP_A }, signedIn: true, openProject: testStrip }),
  ];
  for (const link of links) {
    assert.doesNotMatch(`${link.line}${link.primary.label}${link.secondary?.label || ''}`, /[—–]/);
  }
});

const onCard = { projectId: 'strip-proj', projectName: 'Test Strip', projectFingerprint: FP_A };

test('a partial card copy keeps playback and offers its library version for an explicit press', () => {
  const cardId = 'lw-123456789abc';
  const input = {
    card: { ...onCard, cardId }, signedIn: true, role: 'worker', libraryReady: true,
    openProject: { ...testStrip, partial: true, origin: { kind: 'card-partial', cardId } },
    libraryMatch: { cloudId: 'c1', title: 'Tree', canOpenVersion: true },
  };
  const link = deriveCardProjectLink(input);
  assert.equal(link.state, 'matches');
  assert.deepEqual(link.primary, { id: 'open-library-version', label: 'Open library version' });
  assert.match(link.line, /leaves the card unchanged/i);
  assert.equal(link.secondary, null);
  for (const unavailable of [
    { signedIn: false }, { libraryReady: false }, { role: 'customer' },
    { openProject: testStrip }, { card: { ...onCard, cardId: 'lw-123456789aff' } },
    { libraryMatch: { cloudId: 'c1', canOpenVersion: false } },
  ]) assert.equal(deriveCardProjectLink({ ...input, ...unavailable }).primary, null);
  assert.equal(deriveCardProjectLink({ ...input, openProject: { ...input.openProject, draftMoved: true } }).primary.id, 'save-changes');
});

test('a card copy never guesses between library versions or follows a changed binding during the read', () => {
  const cardId = 'lw-123456789abc';
  const other = 'lw-123456789def';
  const project = { id: 'tree', origin: { kind: 'card-partial', cardId }, cardBinding: { cardId } };
  const record = { id: 'c-tree', revision: 7, createdBy: 'owner', embeddedProjectId: project.id,
    boundCardId: cardId, summary: { art: true } };
  const library = { librarySettled: true, syncState: { online: true }, activeProjects: [record],
    session: { role: 'owner', status: 'authenticated' } };
  assert.equal(libraryVersionForPartial(library, cardId, project), record);
  for (const patch of [
    { activeProjects: [record, { ...record, id: 'another' }] }, { activeRemoteProject: record },
    { session: { role: 'customer', status: 'authenticated' } }, { librarySettled: false },
    { syncState: { online: false } }, { syncState: { online: true, conflict: {} } },
    ...[{ boundCardId: other }, { draftOfProjectId: 'parent' }, { archived: true },
      { summary: { partial: true } }].map(change => ({ activeProjects: [{ ...record, ...change }] })),
  ]) assert.equal(libraryVersionForPartial({ ...library, ...patch }, cardId, project), null);
  assert.equal(libraryVersionForPartial(library, other, project), null);
  assert.equal(libraryVersionForPartial(library, cardId, { ...project, cardBinding: { cardId: other } }), null);
  const document = { id: project.id, cardBinding: { cardId }, layout: { svgText: '<svg/>' } };
  const remote = { ...record, document };
  assert.equal(verifyLibraryVersion(record, remote, cardId), true);
  for (const patch of [
    { id: 'another' }, { revision: 8 }, { archived: true }, { draftOfProjectId: 'parent' },
    { createdBy: 'someone-else' }, { missingRecordingNotice: true }, { boundCardId: other },
    { document: project }, { document: { ...document, id: 'another' } },
    { document: { ...document, layout: {} } }, { document: { ...document, cardBinding: null } },
    { document: { ...document, cardBinding: { cardId: other } } },
  ]) assert.equal(verifyLibraryVersion(record, { ...remote, ...patch }, cardId), false, JSON.stringify(patch));
  const unbound = { ...record, boundCardId: null };
  assert.equal(libraryVersionForPartial({ ...library, activeProjects: [unbound] }, cardId, project), unbound);
  assert.equal(verifyLibraryVersion(unbound, { ...unbound, document: { ...document, cardBinding: null } }, cardId), true);
});

test('an explicit library open accepts the chosen older drawing but rejects a swapped hash at the same revision', () => {
  const cardId = 'lw-123456789abc';
  const record = { id: 'c-tree', embeddedProjectId: 'tree', title: 'Tree in winter',
    hash: 'a'.repeat(64), revision: 3, boundCardId: cardId, boundCardRevision: 1 };
  const document = { id: 'tree', name: record.title, cardBinding: { cardId, projectRevision: 1 } };
  const remote = { ...record, document };
  assert.equal(verifyLibraryVersion(record, remote, cardId), true);
  assert.equal(verifyLibraryVersion(record, { ...remote, hash: 'b'.repeat(64) }, cardId), false);
  assert.equal(verifyLibraryVersion(record, { ...remote, hash: undefined }, cardId), false);
  assert.equal(verifyLibraryVersion(record, { ...remote, title: 'Another tree' }, cardId), false);
  assert.equal(verifyLibraryVersion(record, { ...remote, boundCardRevision: 2 }, cardId), false);
  assert.equal(verifyLibraryVersion(record, { ...remote, document: { ...document,
    cardBinding: { cardId, projectRevision: 2 } } }, cardId), false);
});

test('a changed list entry retires the previous offer even if its project and revision still agree', () => {
  const source = readFileSync(new URL('../v3/useCardProjectLink.js', import.meta.url), 'utf8');
  const key = new Function('version', 'library', 'role', 'bootKey',
    source.slice(source.indexOf('const versionKey ='), source.indexOf('const offered =')) + 'return versionKey;');
  const record = { id: 'c-tree', embeddedProjectId: 'tree', title: 'Tree in winter',
    hash: 'a'.repeat(64), revision: 3, boundCardId: 'lw-123456789abc', boundCardRevision: 1 };
  const offer = patch => key({ ...record, ...patch }, { session: { accountId: 'owner' } }, 'owner', 'card');
  for (const changed of [{ hash: 'b'.repeat(64) }, { hash: undefined }, { title: 'Other' },
    { boundCardId: null }, { boundCardRevision: 2 }]) assert.notEqual(offer(changed), offer({}));
});

test('the explicit library press rechecks both the card and the open edit after loading', async () => {
  const source = readFileSync(new URL('../v3/useCardProjectLink.js', import.meta.url), 'utf8');
  const cardId = 'lw-123456789abc';
  const selected = { card: { id: cardId }, operationGeneration: 1, state: 'connected-direct',
    readiness: { cardId, bootId: 'a', projectId: 'tree', projectRevision: 5, projectFingerprint: FP_A } };
  const version = { id: 'c1', revision: 2, embeddedProjectId: 'tree' };
  const remote = { ...version, document: { id: 'tree', layout: { svgText: '<svg/>' } } };
  const offered = { current: 'offer' };
  let live = selected, revision = 3, generation = 9, check;
  const owned = { state: 'owned', reason: 'take', generation: 4 };
  let control = owned;
  const deps = {
    cardId, selected, cardLink: selected, installedProjectIdFromCardStatus, version, versionKey: 'offer', offered, verifyLibraryVersion,
    getCardController: () => control, readProjectLifecycle: () => ({ generation, editedRevision: revision }),
    guardSwitchedEditor: (target, read) => guardSwitchedEditor(target, read, () => control),
    projectLifecycle: { generation: 9, editedRevision: revision },
    link: { primary: { id: 'open-library-version' } }, actionId: 'open-library-version', report: () => {},
    cardSwitchPending: () => false, getCardLinkState: () => live, isCardLinkConnected: value => value.state === 'connected-direct',
    isProjectLifecycleMarkerCurrent: marker => marker.generation === generation && marker.revision === revision,
    wifiJoinPending: wifi => wifi?.transitionPending,
    openCardProject: options => { assert.equal(options.cloudId, version.id); check = options.switchCheck; },
  };
  const run = new Function(...Object.keys(deps),
    source.slice(source.indexOf('function backupSelectionKey('), source.indexOf('export function useCardProjectLink('))
    + 'const bootKey = backupSelectionKey(selected); switch (actionId) {'
    + source.slice(source.indexOf("case 'open-library-version':"), source.indexOf("case 'open-library-project':")) + '}');
  assert.equal(check, undefined);
  run(...Object.values(deps));
  assert.equal(check.verify(remote), true);
  for (const patch of [
    { state: 'reconnecting' }, { operationGeneration: 2 },
    ...[{ cardId: 'lw-123456789def' }, { bootId: 'b' }, { projectId: 'lotus' }, { projectRevision: 6 },
      { projectFingerprint: FP_B }, { wifi: { transitionPending: true } }].map(change => ({ readiness: { ...selected.readiness, ...change } })),
  ]) {
    live = { ...selected, ...patch };
    assert.equal(check.verify(remote), false);
    assert.equal(check.current(), false);
  }
  live = selected;
  for (control of [{ ...owned, state: 'checking' }, { ...owned, generation: 5 }]) {
    assert.equal(check.current(), false, 'a delayed open cannot borrow a different controller');
    assert.equal(check.verify(remote), false);
  }
  control = owned;
  offered.current = null;
  assert.equal(check.current(), false);
  offered.current = 'offer';
  revision += 1;
  assert.equal(check.current(), false);
  assert.equal(check.verify(remote), false);
  assert.equal(editorPaused(cardId, 'tree'), false, 'reads and refusals leave the current picture alone');
  revision -= 1;
  assert.equal(check.verify(remote), true);
  generation += 1;
  check.onReplaced();
  assert.equal(editorPaused(cardId, 'tree'), true);
  resumeEditor(cardId, 'tree');
  assert.equal(editorPaused(cardId, 'tree'), false);
});

test('signed in, library listed, project not in it: offers to save it online', () => {
  const link = deriveCardProjectLink({ card: onCard, openProject: testStrip, signedIn: true, libraryReady: true, role: 'owner' });
  assert.equal(link.state, 'matches');
  assert.equal(link.notInLibrary, true);
  assert.deepEqual(link.primary, { id: 'save-online', label: 'Save this project online' });
  assert.equal(link.secondary, null);
  assert.equal(link.line, 'Test Strip is on this card');
});

test('signed out and not in any library: offers to sign in to save it online', () => {
  const link = deriveCardProjectLink({ card: onCard, openProject: testStrip, signedIn: false, libraryReady: true });
  assert.equal(link.notInLibrary, true);
  assert.deepEqual(link.primary, { id: 'sign-in-to-save', label: 'Sign in to save this project online' });
});

test('a library or archive match, or a list still loading, offers nothing new', () => {
  const base = { card: onCard, openProject: testStrip, signedIn: true, role: 'owner' };
  const inLibrary = deriveCardProjectLink({ ...base, libraryReady: true, libraryMatch: { cloudId: 'c1', title: 'Test Strip' } });
  assert.equal(inLibrary.notInLibrary, undefined);
  assert.equal(inLibrary.primary, null);
  const archived = deriveCardProjectLink({ ...base, libraryReady: true, archivedMatch: { cloudId: 'c2', title: 'Test Strip' } });
  assert.equal(archived.primary, null);
  const loading = deriveCardProjectLink({ ...base, libraryReady: false });
  assert.equal(loading.notInLibrary, undefined);
  assert.equal(loading.primary, null);
});

test('a customer is never offered the online save', () => {
  const link = deriveCardProjectLink({ card: onCard, openProject: testStrip, signedIn: true, libraryReady: true, role: 'customer' });
  assert.equal(link.primary, null);
  assert.equal(link.notInLibrary, undefined);
});

const sentVersion = { version: 7, artworkId: 'art-1', artworkName: 'Lotus', publisher: 'the owner', maker: false, projectOpen: false };

test('a version sent for this card is the line for a customer, with one button', () => {
  const link = deriveCardProjectLink({ card: lotusCard, role: 'customer', signedIn: true, openProject: testStrip, newVersion: sentVersion });
  assert.equal(link.state, 'new-version');
  assert.equal(link.line, 'New version from the maker');
  assert.deepEqual(link.primary, { id: 'load-artwork-version', label: 'Load version 7' });
  assert.equal(link.secondary, null);
});

test('the sender is the maker, never a name, on the screen of the person who owns the piece', () => {
  const link = deriveCardProjectLink({ card: lotusCard, newVersion: { ...sentVersion, publisher: 'Adrian' } });
  assert.equal(link.line, 'New version from the maker');
});

test('a sent version outranks every other state, including a blank card and a matching card', () => {
  const blank = deriveCardProjectLink({ card: { blank: true }, newVersion: sentVersion });
  assert.equal(blank.state, 'new-version');
  const matching = deriveCardProjectLink({ card: { projectId: 'strip-proj', projectFingerprint: FP_A }, openProject: testStrip, newVersion: sentVersion });
  assert.equal(matching.state, 'new-version');
});

test('an owner or worker is told a version is ready and offered the artwork', () => {
  const link = deriveCardProjectLink({ card: lotusCard, role: 'owner', openProject: testStrip, newVersion: { ...sentVersion, maker: true } });
  assert.equal(link.state, 'new-version');
  assert.equal(link.line, 'Version 7 is ready for this card');
  assert.deepEqual(link.primary, { id: 'open-artwork-project', label: 'Open Lotus' });
});

test('an owner who already has the artwork open is offered Save to card', () => {
  const link = deriveCardProjectLink({ card: lotusCard, role: 'owner', openProject: testStrip, newVersion: { ...sentVersion, maker: true, projectOpen: true } });
  assert.deepEqual(link.primary, { id: 'save-changes', label: 'Save to card' });
});

test('with no version sent every existing state is unchanged', () => {
  const link = deriveCardProjectLink({ card: { projectId: 'strip-proj', projectFingerprint: FP_A }, openProject: testStrip, newVersion: null });
  assert.equal(link.state, 'matches');
});
