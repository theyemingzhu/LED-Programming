// The one input for the whole Studio session: this computer's microphone, a
// music or video file, a video's picture, the camera, a brainwave headband, the
// generated Drift, a shared browser tab, or a silent test sound
// (lib/lightInputs.js lists them). Every
// Sound row reads and drives this one thing, so two rows never open two
// microphones. Whatever the input, it fills the same three levels, which go to
// soundLevelStore (the Layout preview samples it, the card pump sends it to the
// wall); nothing here is React.
//
// The kick. Whenever an input carries real sound (the microphone, a file, a
// shared tab with its sound), a beat detector (lib/beatDetector.js) listens to
// its bass and folds each hit into the bass as a short flash, so every
// reaction that follows the bass jumps on the beat, on today's cards too.

import { SILENT_BANDS, createLiveAudioBands } from './liveAudioBands.js';
import { TEST_SOUNDS } from './soundReaction.js';
import { pushSoundLevels, setSoundSource } from './soundLevelStore.js';
import { KICK_INPUTS, PRIVATE_INPUTS, isLightInput } from './lightInputs.js';
import { bassWithKick, createBeatDetector } from './beatDetector.js';
import { createTabInput } from './inputTab.js';
import { createMediaFileInput } from './inputMedia.js';
import { createPictureInput } from './inputPicture.js';
import { createBrainInput } from './inputBrain.js';
import { createDriftInput } from './inputDrift.js';

// The engine for every input other than the microphone. Each has the same
// contract: start() resolves to { ok } or { ok: false, message }; stop() is safe
// at any time.
export function createInputEngine(mode, { file = null, onBands, onLost } = {}) {
  if (mode === 'file') return createMediaFileInput({ file, onBands });
  if (mode === 'picture') return createPictureInput({ file, onBands });
  if (mode === 'camera') return createPictureInput({ onBands });
  if (mode === 'brain') return createBrainInput({ onBands, onLost });
  if (mode === 'drift') return createDriftInput({ onBands });
  if (mode === 'tab') return createTabInput({ onBands, onLost });
  return null;
}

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
  createOtherEngine = createInputEngine,
  applySource = setSoundSource,
  applyLevels = pushSoundLevels,
  // A microphone left on in a tab nobody is looking at is let go after this long.
  hiddenReleaseMs = HIDDEN_RELEASE_MS,
  doc = typeof document !== 'undefined' ? document : null,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  clearTimer = handle => globalThis.clearTimeout(handle),
} = {}) {
  // mode: 'off' | 'test' | an input id (lib/lightInputs.js). label: the file's name.
  let state = { mode: 'off', testKind: null, error: '', label: '' };
  let engine = null;
  const listeners = new Set();
  // The full bands (with energy) of the microphone, for screens that draw them.
  const bandListeners = new Set();
  const tellBands = bands => { for (const listener of [...bandListeners]) listener(bands); };

  const set = next => {
    const full = { label: '', ...next };
    if (full.mode === state.mode && full.testKind === state.testKind && full.error === state.error && full.label === state.label) return;
    state = full;
    for (const listener of [...listeners]) listener();
  };
  let hiddenTimer = null;
  const clearHidden = () => { if (hiddenTimer !== null) { clearTimer(hiddenTimer); hiddenTimer = null; } };
  const onVisibility = () => {
    if (!PRIVATE_INPUTS.includes(state.mode)) { clearHidden(); return; }
    if (doc?.hidden) {
      if (hiddenTimer === null) hiddenTimer = setTimer(() => { hiddenTimer = null; if (PRIVATE_INPUTS.includes(state.mode) && doc?.hidden) stopAll(); }, hiddenReleaseMs);
    } else clearHidden();
  };
  doc?.addEventListener?.('visibilitychange', onVisibility);
  const dropEngine = () => {
    const old = engine;
    engine = null;
    try { old?.stop(); } catch { /* already released */ }
    if (old) tellBands({ ...SILENT_BANDS });
    resetBeat();
  };

  function stopAll() {
    clearHidden();
    dropEngine();
    applySource({ kind: null });
    set({ mode: 'off', testKind: null, error: '' });
  }

  // The kick, for whatever input carries sound. `beat` is what screens show.
  let detector = createBeatDetector();
  let beat = { kick: 0, bpm: 0, hits: 0 };
  let beatClock = null;
  const resetBeat = () => { detector = createBeatDetector(); beat = { kick: 0, bpm: 0, hits: 0 }; beatClock = null; };
  const feed = bands => {
    let bass = bands.bass;
    if (KICK_INPUTS.includes(state.mode) && !(state.mode === 'tab' && engine?.hasSound?.() === false)) {
      const at = now() / 1000;
      const dt = beatClock === null ? 0 : at - beatClock;
      beatClock = at;
      const step = detector.step(bands.bass, at, dt);
      beat = { kick: step.kick, bpm: step.bpm, hits: detector.hits };
      bass = bassWithKick(bands.bass, step.kick);
    }
    applyLevels({ bass, mid: bands.mid, hi: bands.hi, ...(Number.isInteger(bands.note) ? { note: bands.note } : {}) });
    tellBands(bass === bands.bass ? bands : { ...bands, bass });
  };

  // Starts one input. The store hears every live input the same way (as 'mic':
  // live levels pushed in); only a test sound is made inside the store.
  async function startInput(mode, { file = null } = {}) {
    if (!isLightInput(mode)) return;
    if (state.mode === mode && !file) return;
    dropEngine();
    let mine = null;
    const onLost = message => {
      if (engine !== mine) return;
      engine = null;
      applySource({ kind: null });
      set({ mode: 'off', testKind: null, error: message || '' });
    };
    mine = mode === 'mic' ? createEngine({ onBands: feed }) : createOtherEngine(mode, { file, onBands: feed, onLost });
    if (!mine) return;
    engine = mine;
    applySource({ kind: 'mic' });
    set({ mode, testKind: null, error: '', label: file?.name ? String(file.name) : '' });
    onVisibility();
    let result;
    try { result = await mine.start(); } catch { result = { ok: false, message: mode === 'mic' ? "Studio can't hear: the microphone could not be started." : 'That input could not be started.' }; }
    if (engine !== mine) return; // stopped or replaced while the browser was asking
    if (result?.ok && result.note) set({ ...state, error: result.note });
    if (!result?.ok) {
      engine = null;
      applySource({ kind: null });
      set({ mode: 'off', testKind: null, error: result?.message || '' });
    }
  }
  const startMic = () => startInput('mic');

  function setTest(kind) {
    if (!TEST_ORDER.includes(kind)) { if (state.mode === 'test') stopAll(); return; }
    dropEngine();
    applySource({ kind: 'test', testKind: kind });
    set({ mode: 'test', testKind: kind, error: '' });
  }

  return {
    getState: () => state,
    // The kick right now: { kick 0..1, bpm (0 while unsure), hits so far }.
    getBeat: () => beat,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    // Called with each reading of the microphone, and with silence when it lets go.
    subscribeBands(listener) { bandListeners.add(listener); return () => { bandListeners.delete(listener); }; },
    startMic,
    stopMic() { if (state.mode === 'mic') stopAll(); },
    toggleMic() { if (state.mode === 'mic') stopAll(); else return startMic(); return undefined; },
    startInput,
    // Stops whatever input or test sound is on.
    stop: stopAll,
    setTest,
    cycleTest() { setTest(nextTestKind(state.mode === 'test' ? state.testKind : null)); },
    clearError() { set({ ...state, error: '' }); },
    // Layout is closing: let go of the microphone and rest the reaction.
    release: stopAll,
  };
}

export const soundSource = createSoundSourceControl();
