import { useEffect, useMemo, useState } from 'react';
import { loadProductionFirmwareManifest } from '../lib/firmwareRelease.js';
import { observeReinstallRelease } from '../lib/cardCommissioningFlow.js';

const initialState = () => Object.freeze({ state: 'loading', manifest: null, error: '' });

function verifiedState(manifest) {
  return Object.freeze({ state: 'verified', manifest, error: '' });
}

function unknownState() {
  return Object.freeze({
    state: 'release-unknown',
    manifest: null,
    error: 'release-verification-failed',
  });
}

export function createFirmwareReleaseIdentityLifecycle({ loadManifest, onChange = () => {} }) {
  let state = initialState();
  let generation = 0;
  let identityKey = null;

  const publish = next => {
    state = next;
    onChange(state);
    return state;
  };

  const load = async (nextIdentityKey, force) => {
    if (!force && nextIdentityKey === identityKey) return state;
    identityKey = nextIdentityKey;
    const requestGeneration = ++generation;
    publish(initialState());
    try {
      const manifest = await loadManifest();
      if (requestGeneration === generation) publish(verifiedState(manifest));
    } catch {
      if (requestGeneration === generation) publish(unknownState());
    }
    return state;
  };

  return Object.freeze({
    getState: () => state,
    reload: nextIdentityKey => load(String(nextIdentityKey || ''), false),
    retry: () => load(identityKey, true),
    stop: () => { generation += 1; identityKey = null; },
  });
}

async function loadBrowserFirmwareManifest() {
  // An open installer can share this first check. A stalled request must
  // still let it proceed to its independently verified download.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    return await loadProductionFirmwareManifest((url, init) => window.fetch(url, { ...init, signal: controller.signal }), window.crypto);
  } finally {
    clearTimeout(timer);
  }
}

export function useFirmwareReleaseIdentity(studioIdentityKey, {
  loadManifest = loadBrowserFirmwareManifest,
} = {}) {
  const [state, setState] = useState(initialState);
  const lifecycle = useMemo(() => createFirmwareReleaseIdentityLifecycle({
    loadManifest,
    onChange: next => {
      if (loadManifest === loadBrowserFirmwareManifest) observeReinstallRelease(next.manifest);
      setState(next);
    },
  }), [loadManifest]);

  useEffect(() => {
    void lifecycle.reload(studioIdentityKey);
  }, [lifecycle, studioIdentityKey]);

  useEffect(() => {
    const retryOnline = () => { void lifecycle.retry(); };
    window.addEventListener('online', retryOnline);
    return () => window.removeEventListener('online', retryOnline);
  }, [lifecycle]);

  useEffect(() => () => {
    lifecycle.stop();
    if (loadManifest === loadBrowserFirmwareManifest) observeReinstallRelease(null);
  }, [lifecycle, loadManifest]);
  // `retry` is the one manual check: it asks the website again, once, and
  // answers with the settled state. Nothing calls it on a timer.
  return useMemo(() => Object.freeze({ ...state, retry: lifecycle.retry }), [state, lifecycle]);
}
