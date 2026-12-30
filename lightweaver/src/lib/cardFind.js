import {
  candidateCardHosts,
  CARD_HOST_FALLBACKS,
  isLocalCardHost,
  normalizeCardHost,
  readStoredCardHost,
  readStoredCardHostHistory,
  sweepKnownSubnetsForCard,
  DEFAULT_CARD_HOST,
} from './cardConnection.js';
import { cardIdentityForgotAfter, cardRequiresExactWrites, normalizeCardIdentity, readPersistedCardIdentity } from './cardIdentity.js';
import { getCardBridgeState, sendCardBridgeRequest, startCardBridgeSearch } from './cardBridge.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { classifyCardReadiness, isDifferentCardMismatch } from './cardReadiness.js';
import { getCardLinkState, getSharedCardLink, isCardLinkConnected, reportCardStatusEnvelope, reportDirectCardStatus, resumeCardLink } from './cardLink.js';
import { directProbingBlocked } from './cardPicker.js';
import { activateCardTransport, interruptedStatusRead, probeCardTransport } from './cardTransport.js';
import { pairDiscoveredCard } from './cardPairing.js';
import { allowLanProbes, getActiveUsbInspection } from './usbInspection.js';

import { cardPageAnswers, directReach } from './cardReach.js';
import { localStudioHandoffCandidate } from './cardStudioHandoff.js';
import { cardNameFromId } from './cardDiscoveryHints.js';
export { cardNameFromId };

export const CARD_FIND_TIMEOUT_MS = 45_000;
export const CARD_FIND_HANDOFF_TIMEOUT_MS = 240_000;
const DIRECT_PROBE_MS = 6_000;
const CARD_PAGE_HOST_MS = 12_000;
// One pass over a network takes about 7 s. A card can stay silent for up to
// 12 s after a restart, so a pass that finds nothing is repeated.
const SWEEP_AGAIN_MS = 4_000;
let activeSearch;

export function bestKnownHost(link = {}) {
  const paired = readPersistedCardIdentity();
  const candidates = [paired?.address, readStoredCardHost(), link.host]
    .map(value => value ? normalizeCardHost(value) : '')
    .filter(value => value && value !== '192.168.4.1' && isLocalCardHost(value));
  const stationIp = candidates.find(value => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value));
  return stationIp || candidates[0] || DEFAULT_CARD_HOST;
}

function pauseForCard(ms, signal, permission) {
  if (signal.aborted) return Promise.resolve();
  const win = typeof window === 'undefined' ? null : window;
  return new Promise(resolve => {
    function wake() {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
      permission?.removeEventListener?.('change', wake);
      win?.removeEventListener?.('online', wake);
      resolve();
    }
    const timer = setTimeout(wake, ms);
    signal.addEventListener('abort', wake, { once: true });
    permission?.addEventListener?.('change', wake, { once: true });
    win?.addEventListener?.('online', wake, { once: true });
  });
}

function needsHandoffWindow(link, host, expected) {
  return Boolean(link.handoffCorrelation
    || ['wifi-network-switch', 'card-restarting'].includes(link.reason)
    || host === '192.168.4.1'
    || (expected?.id && (/^\d+\./.test(expected.address || '') || /^\d+\./.test(host))));
}

function connectionFailure(evidence, popupUnavailable) {
  if (evidence?.reason === 'wrong-card') {
    return { ...evidence, ok: false, message: 'A different card answered, not the one Studio was looking for. Nothing was changed on it.' };
  }
  if (evidence?.reason === 'firmware-incompatible') {
    return { ...evidence, ok: false, message: 'This card answered, but its firmware cannot provide the safety evidence Studio needs. Update this card to continue.' };
  }
  const base = { ok: false, reason: 'not-found' };
  if (popupUnavailable) {
    return { ...base, message: 'No reply from the card. Check its power and Wi-Fi, allow local network access, or allow the card page to open.' };
  }
  return { ...base, message: 'No reply from the card. Check its power and that this device is on the card’s Wi-Fi, then try again.' };
}

// This browser cannot ask the card anything, so searching on would only make
// the person wait. The card's own page is offered as a button, never opened.
function reachFailure(state, host, localHandoff) {
  // A card that takes exact writes only opens in this tab, never in a second window.
  const page = localHandoff ? { localHandoff } : { cardPageHost: host };
  return state === 'denied'
    ? { ok: false, reason: 'network-denied', ...page,
      message: 'This browser is not allowed to look on your Wi-Fi. Open this site’s settings, set Local network access to Allow, then look again.' }
    : { ok: false, reason: 'browser-blocked', ...page,
      message: 'This browser cannot look for a card on your Wi-Fi. Use Chrome or Edge, or open the card’s own page.' };
}

function freshCardFound(card, host, how, readiness) {
  return { ok: true, connected: false, how: 'found-unpaired', transport: how, card, host, readiness };
}

/**
 * One user-initiated search, with one deadline and one accepted route. Direct
 * probes are read-only until a matching winner is selected, and a card page
 * earns its place with the same exact status evidence rather than a tab-open.
 */
export async function findAndConnectCard({
  link = {},
  preferredHost = '',
  exactHost = false,
  bridgeFirst = false,
  explicitPage = false,
  pair = false,
  offerCardId = false,
  onProgress = () => {},
  signal,
  timeoutMs,
  retryDelayMs,
  // Addresses the account remembers for this card, from any computer.
  knownHosts = [],
  // Called with { host, status } for each other card met while searching.
  onOther = null,
} = {}) {
  activeSearch?.abort();
  if (signal?.aborted) return { ok: false, reason: 'cancelled' };
  if (getActiveUsbInspection()) return { ok: false, reason: 'usb-inspection', message: 'Finish the USB inspection before connecting over Wi-Fi.' };
  if (pair && link.discoveredCard?.id) {
    onProgress('Pairing this card…');
    const paired = await pairDiscoveredCard(link, { signal });
    return paired.ok
      ? { ok: true, connected: true, how: 'paired' }
      : { ok: false, reason: paired.reason, message: paired.message };
  }
  const persistedCard = readPersistedCardIdentity();
  const expectedCard = persistedCard || link.expectedCard || link.card || null;
  const expectedCardId = expectedCard?.id || '';
  const exactWritesRequired = Boolean(expectedCardId && cardRequiresExactWrites(expectedCardId));
  const host = preferredHost ? normalizeCardHost(preferredHost) : bestKnownHost(link);
  if (!isLocalCardHost(host)) return { ok: false, reason: 'invalid-host', message: 'Enter a valid local Lightweaver hostname.' };
  const live = resumeCardLink();
  if (!bridgeFirst && expectedCardId && isCardLinkConnected(live) && live.card?.id === expectedCardId
    && (!exactHost || normalizeCardHost(live.host) === host)) {
    return { ok: true, connected: true, how: live.transport, card: live.card, host: live.host };
  }

  const search = new AbortController();
  activeSearch = search;
  const abort = () => search.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const stopped = search.signal;
  const start = Date.now();
  const selectionStillCurrent = () => {
    const paired = readPersistedCardIdentity();
    return !getActiveUsbInspection()
      && getCardLinkState().disconnectGeneration === live.disconnectGeneration
      && !cardIdentityForgotAfter(start)
      && (paired?.id || '') === (persistedCard?.id || '')
      && paired?.pickerSelectionId === persistedCard?.pickerSelectionId
      && (!expectedCardId || !getCardLinkState().expectedCard?.id
        || expectedCardId === getCardLinkState().expectedCard.id);
  };
  const current = () => !stopped.aborted && selectionStillCurrent();
  const win = typeof window === 'undefined' ? null : window;
  // A new visitor with no known route can supply the missing card name.
  // Keep the full reconnect window for known cards and network handoffs.
  let anonymous = offerCardId && !pair && !bridgeFirst && !preferredHost && !exactHost
    && !expectedCardId && !knownHosts.length && !link.discoveredCard?.id
    && host === DEFAULT_CARD_HOST && !readStoredCardHostHistory().length
    && !needsHandoffWindow(link, host, expectedCard) && win?.navigator?.onLine !== false;
  let timer;
  const scheduleEnd = ms => {
    clearTimeout(timer);
    timer = setTimeout(abort, Math.max(0, start + ms - Date.now()));
  };
  const networkChanged = () => {
    anonymous = false;
    if (timeoutMs == null) scheduleEnd(CARD_FIND_HANDOFF_TIMEOUT_MS);
  };
  scheduleEnd(timeoutMs ?? (needsHandoffWindow(link, host, expectedCard) || win?.navigator?.onLine === false
    ? CARD_FIND_HANDOFF_TIMEOUT_MS
    : CARD_FIND_TIMEOUT_MS));
  win?.addEventListener?.('offline', networkChanged);

  let stationHostFromExactCard = '';
  const accountHosts = knownHosts.filter(Boolean).map(normalizeCardHost).filter(value => isLocalCardHost(value) && value !== '192.168.4.1');
  const eligibleHosts = () => {
    if (exactHost) return [host];
    // Follow a fresh station address for the same persisted card after an
    // independent verified handoff, while retaining known returning routes.
    const latest = readPersistedCardIdentity();
    return [...new Set([
      stationHostFromExactCard, host, ...accountHosts, ...candidateCardHosts(host, latest || expectedCard), cardNameFromId(expectedCardId),
    ].filter(Boolean))];
  };
  let observedFailure;
  let winner;
  let reachProblem = '';
  const reachWork = directReach();
  let bridgeSearch;
  let reportedMismatch = false;
  const saveFailure = (result, status = result?.readiness) => {
    if (!current() || !['wrong-card', 'firmware-incompatible'].includes(result?.reason)) return;
    // A different card on one route is useful progress, not the verdict.
    // An arbitrary JSON id or an old firmware note is not a confirmed reply.
    if (result.reason === 'wrong-card' && status) onOther?.({ host: result.host, status });
    if (!reportedMismatch && result.reason === 'wrong-card') {
      const reply = classifyCardReadiness(status || {}, { expectedCardId });
      if (isDifferentCardMismatch(reply)) {
        reportedMismatch = true;
        onProgress('Another card answered. Still looking for yours.');
      }
    }
    if (!observedFailure || result.reason === 'wrong-card') observedFailure = result;
  };
  const finish = (result, keepPage = false) => {
    if (winner) return winner;
    winner = result;
    bridgeSearch?.finish(keepPage);
    abort();
    return result;
  };
  const finishVerifiedBridge = active => {
    const bridge = getCardBridgeState();
    const status = active.readiness;
    const bootId = active.validatedBootId;
    if (!expectedCardId || active.state !== 'connected-bridge' || active.card?.id !== expectedCardId
      || active.host !== bridge.host || (exactHost && active.host !== host)
      || !bootId || status?.bootId !== bootId || status?.cardId !== expectedCardId
      || !bridge.connected || !bridge.verified || !bridge.identityVerified
      || bridge.card?.id !== expectedCardId || active.bridgeLifecycle !== bridge.lifecycle
      || (active.handoffCorrelation ? !active.handoffStationVerified : !bridgeSearch?.current())) return;
    return finish({ ok: true, connected: true, how: 'card-page', host: active.host, card: active.card }, true);
  };
  const settleDirect = probe => {
    if (!current() || winner) return;
    // An explicit card-page choice (in particular the setup AP) gives that
    // page time to open and verify before a direct answer can close it.
    if (bridgeFirst && bridgeSearch?.current() && Date.now() - start < CARD_PAGE_HOST_MS) return;
    const station = probe.readiness?.wifi;
    const stationHost = station?.stationIp || station?.ip;
    if (expectedCardId && station?.transport === 'station' && station.transition === 'station'
      && station.transitionPending === false && stationHost && isLocalCardHost(stationHost)) {
      stationHostFromExactCard = normalizeCardHost(stationHost);
    }
    // An armed Wi-Fi commissioning handoff owns this transition and the card
    // page's ack. An ordinary direct answer cannot bypass it.
    const active = getCardLinkState();
    if (active.handoffCorrelation && !active.handoffStationVerified) return;
    if (finishVerifiedBridge(active)) return winner;
    if (!expectedCardId) {
      reportDirectCardStatus({ connected: true, host: probe.host, status: probe.readiness, card: probe.card, exactHost });
      return finish(freshCardFound(probe.card, probe.host, 'direct', probe.readiness));
    }
    if (exactWritesRequired && !supportsExactCardWrites(probe.readiness)) {
      saveFailure({ reason: 'firmware-incompatible', host: probe.host, observedCard: probe.card });
      return;
    }
    const authority = activateCardTransport(probe, {
      expectedCardId,
      expectedPersistedCardId: persistedCard?.id || '',
      expectedPickerSelectionId: persistedCard?.pickerSelectionId || '',
      signal: stopped,
    });
    if (!authority.connected) return;
    const verified = getCardLinkState();
    if (verified.state !== 'connected-direct' || verified.card?.id !== expectedCardId
      || verified.host !== probe.host || verified.validatedBootId !== probe.readiness.bootId) return;
    return finish({ ok: true, connected: true, how: 'found-direct', host: probe.host, card: probe.card, authority });
  };
  const testDirect = async candidates => {
    // Each candidate checks exact identity before it can win. A wrong card on
    // one address cannot prevent a matching card on another from answering.
    const probes = candidates.map(async candidate => {
      const result = await probeCardTransport({ host: candidate, expectedCardId, signal: stopped, timeoutMs: DIRECT_PROBE_MS });
      if (result.connected) return settleDirect(result);
      saveFailure(result);
      return interruptedStatusRead(result);
    });
    return (await Promise.all(probes)).every(answer => answer === true);
  };
  let firstRoundDone;
  const firstRound = new Promise(resolve => { firstRoundDone = resolve; });
  let permissionPending = false;
  const direct = async () => {
    while (current()) {
      const candidates = eligibleHosts();
      const round = testDirect(candidates);
      void round.then(firstRoundDone);
      const silent = await round;
      if (!current()) return;
      if (!silent) anonymous = false;
      if (anonymous && !bridgeSearch && candidates.every(candidate => CARD_HOST_FALLBACKS.includes(candidate))) {
        const { state, permission } = await reachWork;
        if (!current()) return;
        // A probe started under a permission prompt may have failed before
        // Allow. Give the next ordinary round a chance to get a real answer.
        const active = getCardLinkState();
        if (state === 'direct' && permission?.state === 'granted' && !permissionPending
          && anonymous && !active.handoffCorrelation && !getCardBridgeState().handoffCorrelation
          && !active.card?.id && !active.expectedCard?.id && !active.discoveredCard?.id) {
          return finish({ ok: false, reason: 'not-found', suggestCardId: true, message: '' });
        }
        permissionPending = permission?.state === 'prompt';
      }
      await pauseForCard(retryDelayMs ?? (Date.now() - start < 20_000 ? 2_500 : 6_000), stopped);
    }
  };
  const readBridgeStatus = async (candidate, search) => {
    const reply = sendCardBridgeRequest('status', { cache: 'no-store', nonce: Date.now() }, {
      host: candidate, timeoutMs: 3_500, retryOnTimeout: false,
    }).catch(() => null);
    if (!bridgeFirst || !search.closed) return reply;
    // A closed setup window cannot reply. Observe only our own WindowProxy
    // while this read is pending. Do not issue another request or shorten
    // the response deadline for a page that is still loading.
    let timer;
    const closed = new Promise(resolve => {
      timer = setInterval(() => {
        if (stopped.aborted || search.closed()) resolve(null);
      }, 200);
    });
    try { return await Promise.race([reply, closed]); }
    finally { clearInterval(timer); }
  };
  const runBridge = async () => {
    if (bridgeFirst && !bridgeSearch) await openCardPage();
    if (!bridgeSearch || !current()) return;
    if (!bridgeFirst) await pauseForCard(1_800, stopped);
    while (current() && bridgeSearch) {
      if (exactHost && bridgeSearch.host && bridgeSearch.host !== host) return;
      if (!bridgeSearch.current()) {
        if (!bridgeFirst || !bridgeSearch.closed?.() || getCardBridgeState().handoffCorrelation) return;
        bridgeSearch.finish(false);
        bridgeSearch = null;
        await openCardPage({ closed: true });
        continue;
      }
      // A page opened for one address stays there. Walking it along other
      // guesses would show the browser's error page for each wrong one.
      const candidate = bridgeSearch.host || host;
      if (!bridgeSearch.navigate(candidate)) return;
      const slice = Date.now() + CARD_PAGE_HOST_MS;
      do {
        const status = await readBridgeStatus(candidate, bridgeSearch);
        if (!current()) return;
        if (!bridgeSearch.current()) break;
        const bridge = getCardBridgeState();
        if (bridge.host !== candidate) break;
        const card = normalizeCardIdentity(status || {}, candidate);
        if (card.id && expectedCardId && card.id !== expectedCardId) {
          saveFailure({ reason: 'wrong-card', expectedCardId, observedCardId: card.id, host: candidate }, status);
          break;
        }
        const readiness = classifyCardReadiness(status || {}, { expectedCard: expectedCardId ? { id: expectedCardId } : null });
        if (bridge.verified && card.id && readiness.identityValid && readiness.bootId && readiness.state !== 'checking') {
          if (!expectedCardId && bridge.discoveredCard?.id === card.id) {
            return finish(freshCardFound(card, candidate, 'bridge', status), true);
          }
          if (card.id === expectedCardId && bridge.identityVerified && bridge.card?.id === card.id) {
            const verified = reportCardStatusEnvelope({ host: candidate, status, transport: 'bridge' });
            if (finishVerifiedBridge(verified)) return winner;
          }
        }
        if (current()) await pauseForCard(1_250, stopped);
      } while (current() && bridgeSearch.current() && (bridgeSearch.host || Date.now() < slice));
      // A page that answers wrongly at once must not be reloaded without a breath.
      if (current() && bridgeSearch.current()) await pauseForCard(1_250, stopped);
    }
  };
  // Setup can prefer the card page, but confirming a Wi-Fi change is
  // not a request to open an unreachable address under a network prompt.
  let pageRefused = false;
  const openCardPage = async ({ closed = false } = {}) => {
    if (exactWritesRequired || link.handoffCorrelation || getCardBridgeState().handoffCorrelation) return;
    const { state, permission } = await reachWork;
    if (!explicitPage && permission) {
      while (current() && permission.state === 'prompt') {
        await pauseForCard(1_250, stopped, permission);
      }
      if (!current()) return;
      if (permission.state === 'denied') {
        reachProblem = 'denied';
        abort();
        return;
      }
      if (permission.state !== 'granted') return;
    }
    const canAsk = !closed && state === 'direct' && (!permission || permission.state === 'granted');
    while (canAsk && current() && !await cardPageAnswers(host, { signal: stopped })) {
      if (current()) await pauseForCard(1_250, stopped);
    }
    // A browser without a permission query might still reach the page.
    // An opaque reply allows navigation only. Pairing still needs the card.
    const askFirst = closed || (!explicitPage && (state === 'blocked'
      || (state === 'unknown' && current() && !await cardPageAnswers(host, { signal: stopped }))));
    const canOpen = () => current() && !winner && !bridgeSearch && !getCardBridgeState().handoffCorrelation
      && (explicitPage || !permission || permission.state === 'granted');
    if (!canOpen()) return;
    // An explicit Safari opening may already have been refused in the click.
    if (!askFirst && !pageRefused) {
      bridgeSearch = startCardBridgeSearch({ openHost: host });
      if (bridgeSearch || !current()) return;
      pageRefused = true;
    }
    // Keep the direct search, its deadline and its selection. Only a new
    // gesture can open this page. A direct winner cancels this wait.
    await new Promise(resolve => {
      const done = () => {
        stopped.removeEventListener('abort', done);
        resolve();
      };
      stopped.addEventListener('abort', done, { once: true });
      const blocked = 'The card page did not open. Allow pop-ups for Studio and try again. Looking for your card on Wi-Fi.';
      const checkWifi = host === '192.168.4.1'
        ? 'Check that you joined the card’s setup Wi-Fi, then open its page.'
        : 'Check that this device and the card are on the same Wi-Fi, then open the card’s page.';
      const lifecycle = getCardBridgeState().lifecycle;
      const open = () => {
        if (!canOpen() || getCardBridgeState().lifecycle !== lifecycle) return;
        bridgeSearch = startCardBridgeSearch({ openHost: host });
        if (!bridgeSearch) {
          pageRefused = true;
          onProgress(blocked, open);
          return;
        }
        pageRefused = false;
        onProgress('Looking for your card on Wi-Fi.');
        done();
      };
      const prompt = closed ? 'The card page closed before setup finished. Check Wi-Fi and open the page again.' : checkWifi;
      onProgress(pageRefused ? blocked : prompt, open);
    });
  };
  const disposeBridge = () => bridgeSearch?.finish(winner?.how === 'card-page' || winner?.transport === 'bridge');
  stopped.addEventListener('abort', disposeBridge, { once: true });
  const unsubscribe = getSharedCardLink().subscribe(() => {
    if (stopped.aborted || winner) return;
    if (!selectionStillCurrent()) return abort();
    // The card page's own handshake can supply verified status before our
    // next search poll. Keep the exact verified page now, before the open
    // Connection Center sees the same result and dismisses itself.
    finishVerifiedBridge(getCardLinkState());
  });
  try {
    // Both operations start in the initiating click. Clean up the direct
    // probes and listeners even if reserving the card page throws.
    allowLanProbes();
    onProgress('Looking for your card. Allow local network access if asked.');
    const directWork = direct();
    if (!exactWritesRequired && !link.handoffCorrelation && !getCardBridgeState().handoffCorrelation) {
      // Safari needs a click. Only an explicit page request is that click.
      const openHost = bridgeFirst && explicitPage && directProbingBlocked() ? host : '';
      bridgeSearch = startCardBridgeSearch({ openHost });
      pageRefused = Boolean(openHost && !bridgeSearch);
    }
    const bridgeWork = runBridge();
    const reachCheck = reachWork.then(async ({ state, permission }) => {
      if (state === 'direct') {
        permissionPending = permission?.state === 'prompt';
        const refused = () => {
          if (permission.state !== 'denied' || !current() || bridgeSearch) return;
          reachProblem = 'denied';
          abort();
        };
        permission?.addEventListener?.('change', refused);
        stopped.addEventListener('abort', () => permission?.removeEventListener?.('change', refused), { once: true });
      } else if (state !== 'unknown' && !bridgeFirst && !bridgeSearch) {
        // The setting is only what the browser reports. One real question at
        // the known addresses settles it before anyone is told to change it.
        await Promise.race([firstRound, pauseForCard(DIRECT_PROBE_MS, stopped)]);
        if (!current()) return;
        reachProblem = state;
        abort();
      }
    });
    const sweepWork = (async () => {
      if (!persistedCard?.id || exactHost) return;
      const { state, permission } = await reachWork;
      // An unreported setting usually means the browser refuses these reads.
      if (state !== 'direct') return;
      await Promise.race([firstRound, pauseForCard(DIRECT_PROBE_MS, stopped)]);
      while (current()) {
        // Never put 254 requests behind a permission question still open.
        if (permission?.state !== 'prompt') {
          onProgress('It is not where it was last time.\nLooking across your Wi-Fi.');
          const swept = await sweepKnownSubnetsForCard({
            expectedCard, knownHosts: [host, persistedCard.address, ...accountHosts, readStoredCardHost(), ...readStoredCardHostHistory()].filter(Boolean),
            signal: stopped, persist: false, onOther,
          }).catch(() => null);
          if (swept && current()) await testDirect([swept.host]);
        }
        if (current()) await pauseForCard(SWEEP_AGAIN_MS, stopped);
      }
    })();
    const finished = new Promise(resolve => {
      if (stopped.aborted) resolve();
      else stopped.addEventListener('abort', resolve, { once: true });
    });
    await Promise.race([finished, Promise.all([directWork, bridgeWork, sweepWork, reachCheck])]);
    if (winner) return winner;
    if (signal?.aborted || activeSearch !== search || !selectionStillCurrent()) {
      return { ok: false, reason: 'cancelled' };
    }
    if (observedFailure?.reason === 'wrong-card') {
      getSharedCardLink().dispatch({ type: 'direct-status', connected: false, host: observedFailure.host, reason: 'wrong-card' });
    }
    if (reachProblem && !observedFailure) return reachFailure(reachProblem, host, localStudioHandoffCandidate(host, persistedCard));
    const failure = connectionFailure(observedFailure, pageRefused);
    if (failure.reason !== 'not-found' || (bridgeFirst && (explicitPage || bridgeSearch))
      || link.handoffCorrelation || getCardBridgeState().handoffCorrelation) return failure;
    const reach = await reachWork;
    if (reach.permission?.state === 'prompt') {
      const handoff = localStudioHandoffCandidate(host, persistedCard);
      return { ...failure, reason: 'network-prompt', ...(handoff ? { localHandoff: handoff } : { cardPageHost: host }), message: 'The browser is still asking about your local network. Choose Allow, then look again.' };
    }
    if (bridgeFirst) return failure;
    // The same-tab way in loads the card's page here. Offer it only while the
    // browser cannot tell us that nothing is there.
    const localHandoff = reach.state !== 'direct' && localStudioHandoffCandidate(host, persistedCard);
    if (reach.state === 'unknown' && !localHandoff && !exactWritesRequired) return { ...failure, cardPageHost: host };
    return localHandoff ? { ...failure, localHandoff } : failure;
  } finally {
    clearTimeout(timer);
    unsubscribe();
    win?.removeEventListener?.('offline', networkChanged);
    signal?.removeEventListener('abort', abort);
    abort();
    if (activeSearch === search) activeSearch = null;
  }
}
