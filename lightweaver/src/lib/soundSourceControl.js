// The one sound source for the whole Studio session: this computer's microphone,
// or a silent test sound. Every Sound row reads and drives this one thing, so two
// rows never open two microphones. The levels go to soundLevelStore, which the
// Layout preview samples; nothing here is React.

import { SILENT_BANDS, createLiveAudioBands } from './liveAudioBands.js';
import { TEST_SOUNDS } from './soundReaction.js';
import { pushSoundLevels, setSoundSource } from './soundLevelStore.js';

const TEST_ORDER = TEST_SOUNDS.map(entry => entry.id);

export const testSoundName = kind => TEST_SOUNDS.find(entry => entry.id === kind)?.name || '';

// The test sound that follows `kind` in the cycle Beat, Music, Room, then off (null).
export function nextTestKind(kind) {
  const at = TEST_ORDER.indexOf(kind);
  if (at < 0) return TEST_ORDER[0];
  return at + 1 < TEST_ORDER.length ? TEST_ORDER[at + 1] : null;
}

export const HIDDEN_RELEASE_MS = 60000;

export function createSoundSourceControl({
  createEngine = options => createLiveAudioBands({
    getUserMedia: constraints => navigator.mediaDevices.getUserMedia(constraints),
    AudioContextCtor: globalThis.AudioContext || globalThis.webkitAudioContext,
    ...options,
  }),
  applySource = setSoundSource,
  applyLevels = pushSoundLevels,
  // A microphone left on in a tab nobody is looking at is let go after this long.
  hiddenReleaseMs = HIDDEN_RELEASE_MS,
  doc = typeof document !== 'undefined' ? document : null,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = handle => globalThis.clearTimeout(handle),
} = {}) {
  let state = { mode: 'off', testKind: null, error: '' };
  let engine = null;
  const listeners = new Set();
  // The full bands (with energy) of the microphone, for screens that draw them.
  const bandListeners = new Set();
  const tellBands = bands => { for (const listener of [...bandListeners]) listener(bands); };

  const set = next => {
    if (next.mode === state.mode && next.testKind === state.testKind && next.error === state.error) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };
  let hiddenTimer = null;
  const clearHidden = () => { if (hiddenTimer !== null) { clearTimer(hiddenTimer); hiddenTimer = null; } };
  const onVisibility = () => {
    if (state.mode !== 'mic') { clearHidden(); return; }
    if (doc?.hidden) {
      if (hiddenTimer === null) hiddenTimer = setTimer(() => { hiddenTimer = null; if (state.mode === 'mic' && doc?.hidden) stopAll(); }, hiddenReleaseMs);
    } else clearHidden();
  };
  doc?.addEventListener?.('visibilitychange', onVisibility);
  const dropEngine = () => {
    const old = engine;
    engine = null;
    try { old?.stop(); } catch { /* already released */ }
    if (old) tellBands({ ...SILENT_BANDS });
  };

  function stopAll() {
    clearHidden();
    dropEngine();
    applySource({ kind: null });
    set({ mode: 'off', testKind: null, error: '' });
  }

  async function startMic() {
    if (state.mode === 'mic') return;
    dropEngine();
    const mine = createEngine({ onBands: bands => { applyLevels({ bass: bands.bass, mid: bands.mid, hi: bands.hi }); tellBands(bands); } });
    engine = mine;
    applySource({ kind: 'mic' });
    set({ mode: 'mic', testKind: null, error: '' });
    let result;
    try { result = await mine.start(); } catch { result = { ok: false, message: "Studio can't hear: the microphone could not be started." }; }
    if (engine !== mine) return; // stopped or replaced while the browser was asking
    if (!result?.ok) {
      engine = null;
      applySource({ kind: null });
      set({ mode: 'off', testKind: null, error: result?.message || '' });
    }
  }

  function setTest(kind) {
    if (!TEST_ORDER.includes(kind)) { if (state.mode === 'test') stopAll(); return; }
    dropEngine();
    applySource({ kind: 'test', testKind: kind });
    set({ mode: 'test', testKind: kind, error: '' });
  }

  return {
    getState: () => state,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    // Called with each reading of the microphone, and with silence when it lets go.
    subscribeBands(listener) { bandListeners.add(listener); return () => { bandListeners.delete(listener); }; },
    startMic,
    stopMic() { if (state.mode === 'mic') stopAll(); },
    toggleMic() { if (state.mode === 'mic') stopAll(); else return startMic(); return undefined; },
    setTest,
    cycleTest() { setTest(nextTestKind(state.mode === 'test' ? state.testKind : null)); },
    clearError() { set({ ...state, error: '' }); },
    // Layout is closing: let go of the microphone and rest the reaction.
    release: stopAll,
  };
}

export const soundSource = createSoundSourceControl();
