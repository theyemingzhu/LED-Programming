import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CARD_HOST_CHANGED_EVENT,
  CARD_CONNECTION_MISS_LIMIT,
  conflictsWithHeldRoute,
  connectCardStatus,
  discoverCardStatus,
  readStoredCardHost,
  reduceCardConnectionState,
  restoredCardStatus,
} from '../lib/cardConnection.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { getCardLinkState, getSharedCardLink, isCardLinkUserDisconnected, subscribeCardLink } from '../lib/cardLink.js';
import { lanProbesHeld } from '../lib/usbInspection.js';
import { hasStudioHardwareOperation } from '../lib/studioHardwareOperation.js';
import { lightsHeld } from '../lib/lightsHold.js';

// Layout can mount the timeline, wiring and live controls at once. In the
// local Studio they all watch the same card as the status bar. Keep one
// poller and one set of network/visibility listeners for that window.
export const StudioCardStatus = createContext(null);

// A save holds the card from its first check, before it writes anything. The
// same card found at its other address (name or number) in that time must not
// move the link: the save would rightly refuse the changed address.
function routeHeldByOperation() {
  return hasStudioHardwareOperation() || getCardLinkState().checkHoldUntil > Date.now();
}

function supersededByOperation(result, previewHeld = false) {
  const link = getCardLinkState();
  if (!routeHeldByOperation() && !(previewHeld && link.validatedBootId === result.status?.bootId)) return false;
  return conflictsWithHeldRoute(result, link, readPersistedCardIdentity(), readStoredCardHost());
}

export function useCardStatus({
  enabled: allowDirect = true,
  restoring = false,
  intervalMs = 5000,
  reconnectIntervalMs = 2500,
  timeoutMs = 12000,
  missLimit = CARD_CONNECTION_MISS_LIMIT,
} = {}) {
  const paused = useSyncExternalStore(subscribeCardLink, isCardLinkUserDisconnected, () => false);
  const shared = useContext(StudioCardStatus);
  const enabled = allowDirect && !paused && !shared;
  const requestGeneration = useRef(0);
  const connectFlight = useRef(0);
  const firstRestore = useRef(restoring);
  const contextKey = () => {
    const card = readPersistedCardIdentity();
    return `${getCardLinkState().disconnectGeneration}:${readStoredCardHost()}:${card?.id || ''}:${card?.pickerSelectionId || ''}`;
  };
  const [state, setState] = useState({
    checking: Boolean(enabled),
    connected: false,
    reconnecting: Boolean(enabled),
    host: readStoredCardHost(),
    status: null,
    detectedStatus: null,
    reason: '',
    allowAdopt: false,
    error: null,
    checkedAt: 0,
    missCount: 0,
    lastConnectedAt: 0,
  });

  const refresh = useCallback(async () => {
    if (!enabled || isCardLinkUserDisconnected()) return { connected: false, host: readStoredCardHost(), error: new Error('direct card access disabled') };
    if (lanProbesHeld()) return { connected: false, host: readStoredCardHost(), error: new Error('LAN probes held') };
    setState(prev => ({ ...prev, checking: true, error: null }));
    const generation = ++requestGeneration.current;
    const context = contextKey();
    const result = await discoverCardStatus({
      preferredHost: readStoredCardHost(),
      expectedCard: readPersistedCardIdentity(),
      activeLink: getCardLinkState(),
      pinLiveRoute: routeHeldByOperation(),
      timeoutMs,
      persist: false,
    });
    if (generation !== requestGeneration.current || context !== contextKey()) return { ...result, superseded: true };
    if (supersededByOperation(result)) {
      setState(prev => ({ ...prev, checking: false }));
      return { ...result, superseded: true };
    }
    setState(prev => reduceCardConnectionState(prev, { ...result, allowAdopt: false }, { now: Date.now(), missLimit }));
    return result;
  }, [enabled, missLimit, timeoutMs]);

  const connect = useCallback(async (preferredHost = '') => {
    if (!allowDirect || isCardLinkUserDisconnected()) return { connected: false, host: readStoredCardHost(), error: new Error('direct card access disabled') };
    setState(prev => ({ ...prev, checking: true, reconnecting: true, error: null }));
    const generation = ++requestGeneration.current;
    const context = contextKey();
    const disconnectGeneration = getCardLinkState().disconnectGeneration;
    connectFlight.current = generation;
    try {
      const result = await connectCardStatus({
        preferredHost: preferredHost || readStoredCardHost(),
        expectedCard: readPersistedCardIdentity(),
        timeoutMs: Math.max(timeoutMs, 12000),
        isCurrent: () => generation === requestGeneration.current && context === contextKey(),
      });
      if (result.superseded) return result;
      if (connectFlight.current !== generation || getCardLinkState().disconnectGeneration !== disconnectGeneration) {
        return { ...result, superseded: true };
      }
      setState(prev => reduceCardConnectionState(prev, { ...result, allowAdopt: false }, { now: Date.now(), missLimit }));
      return result;
    } finally {
      if (connectFlight.current === generation) connectFlight.current = 0;
    }
  }, [allowDirect, missLimit, timeoutMs]);

  useEffect(() => {
    if (!enabled) {
      setState(prev => ({
        ...prev,
        checking: false,
        connected: false,
        reconnecting: false,
        error: null,
      }));
      return undefined;
    }
    // The app already probes a remembered card during restoration. Let its
    // verified result seed this poll without delaying an explicit Connect.
    if (restoring) return undefined;
    let active = true;
    let timer = null;
    let latestState = state;
    let pending = null;
    const cancelPending = () => {
      pending?.abort();
      pending = null;
    };

    const guardedRefresh = async () => {
      if (!active || pending || connectFlight.current || lanProbesHeld() || isCardLinkUserDisconnected()) return;
      const controller = new AbortController();
      pending = controller;
      try {
        const generation = ++requestGeneration.current;
        const context = contextKey();
        // Changing a live preview's address stops its stream. Give the
        // verified route one full read before racing the setup hotspot.
        // A miss frees the next poll to find a genuinely moved card.
        const previewHeld = () => lightsHeld() && !latestState.missCount;
        const link = getSharedCardLink();
        const activeLink = link.getState();
        const preferredHost = readStoredCardHost();
        const holdingRoute = routeHeldByOperation();
        const result = await discoverCardStatus({
          preferredHost,
          expectedCard: readPersistedCardIdentity(),
          activeLink,
          pinLiveRoute: holdingRoute || previewHeld(),
          signal: controller.signal,
          // Three independent 12s misses must not disconnect a counting card
          // answering the same save's 15s keepalive at 13s.
          timeoutMs: holdingRoute && activeLink.state === 'connected-direct' && preferredHost === activeLink.host
            ? link.probeTimeout(timeoutMs) : timeoutMs,
          persist: false,
        });
        if (!active || controller.signal.aborted || generation !== requestGeneration.current || context !== contextKey()) return;
        if (supersededByOperation(result, previewHeld())) return;
        setState(prev => {
          const next = reduceCardConnectionState(prev, { ...result, allowAdopt: false }, { now: Date.now(), missLimit });
          latestState = next;
          return next;
        });
      } finally {
        if (pending === controller) pending = null;
      }
    };
    const schedule = (delayMs) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        await guardedRefresh();
        if (!active) return;
        const nextDelay = latestState.connected && !latestState.reconnecting
          ? intervalMs
          : reconnectIntervalMs;
        schedule(document.visibilityState === 'hidden' ? Math.max(nextDelay, 15000) : nextDelay);
      }, delayMs);
    };
    const reconnectNow = () => {
      setState(prev => ({ ...prev, checking: true, reconnecting: true, error: null }));
      guardedRefresh();
    };

    const applyVerifiedReply = () => {
      if (connectFlight.current || lanProbesHeld() || isCardLinkUserDisconnected()) return false;
      const restored = restoredCardStatus(getCardLinkState(), readPersistedCardIdentity(), readStoredCardHost());
      if (!restored) return false;
      setState(prev => reduceCardConnectionState(prev, restored, { missLimit }));
      return true;
    };
    const restored = firstRestore.current && applyVerifiedReply();
    firstRestore.current = false;
    if (!restored) reconnectNow();
    schedule(reconnectIntervalMs);
    // A cable can establish the new address while the old search is silent.
    // Release that search before starting the new one, without waiting for
    // its timeout or letting its cleanup cancel the replacement.
    const onHostChange = () => {
      const generation = ++requestGeneration.current;
      cancelPending();
      // Activation publishes the address just before the matching status.
      // Let both finish before deciding whether another read is needed.
      queueMicrotask(() => {
        if (active && generation === requestGeneration.current && !applyVerifiedReply()) reconnectNow();
      });
    };
    const onOnline = () => reconnectNow();
    const onVisible = () => {
      if (document.visibilityState === 'visible') reconnectNow();
    };
    window.addEventListener?.(CARD_HOST_CHANGED_EVENT, onHostChange);
    window.addEventListener?.('pagehide', cancelPending);
    window.addEventListener?.('online', onOnline);
    document.addEventListener?.('visibilitychange', onVisible);
    return () => {
      active = false;
      cancelPending();
      requestGeneration.current += 1;
      clearTimeout(timer);
      window.removeEventListener?.(CARD_HOST_CHANGED_EVENT, onHostChange);
      window.removeEventListener?.('pagehide', cancelPending);
      window.removeEventListener?.('online', onOnline);
      document.removeEventListener?.('visibilitychange', onVisible);
    };
  }, [enabled, restoring, intervalMs, missLimit, reconnectIntervalMs, timeoutMs]);

  const local = useMemo(() => ({
    ...state,
    ...(paused ? { connected: false, checking: false, reconnecting: false, status: null, detectedStatus: null } : {}),
    refresh, connect,
  }), [state, paused, refresh, connect]);
  return allowDirect && !paused && shared ? shared : local;
}
