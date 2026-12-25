// The one place the Layout preview reads sound from each frame. Not React: the
// microphone (or a silent test sound) writes here, the preview samples here.
// One shared sound state serves the whole preview, as one serves the whole card.

import { createLevelsGuard } from './flashGuard.js';
import { createSoundMotion } from './soundMotion.js';
import { createSoundState, testSoundLevels } from './soundReaction.js';

const ZERO = Object.freeze({ bass: 0, mid: 0, hi: 0 });
let source = { kind: null, testKind: null };
let micLevels = { ...ZERO };
let shown = { ...ZERO };
let sound = createSoundState();
let motion = createSoundMotion();
// A whole-zone reaction follows levels that never rise more than three times a
// second; the moving ones guard themselves (soundMotion.js).
let guard = createLevelsGuard();
let lastMs = null;
let lastResult = null;
const listeners = new Set();

const notify = () => { for (const listener of [...listeners]) listener(soundSourceInfo()); };

export function soundSourceInfo() {
  return { kind: source.kind, testKind: source.testKind };
}

// kind: 'mic' | 'test' | null (nothing listening, the reaction rests).
export function setSoundSource({ kind = null, testKind = null } = {}) {
  const next = kind === 'mic' ? { kind, testKind: null } : kind === 'test' ? { kind, testKind: testKind || 'beat' } : { kind: null, testKind: null };
  if (next.kind === source.kind && next.testKind === source.testKind) return;
  source = next;
  if (source.kind !== 'mic') micLevels = { ...ZERO };
  notify();
}

export function pushSoundLevels(levels) {
  micLevels = { bass: Number(levels?.bass) || 0, mid: Number(levels?.mid) || 0, hi: Number(levels?.hi) || 0, ...(Number.isInteger(levels?.note) ? { note: levels.note } : {}) };
}

// Tick the shared state once per distinct nowMs; same nowMs gives the same result.
export function sampleSound(nowMs) {
  if (lastResult && nowMs === lastMs) return lastResult;
  shown = source.kind === 'test' ? testSoundLevels(source.testKind, nowMs / 1000)
    : source.kind === 'mic' ? micLevels : { ...ZERO };
  lastMs = nowMs;
  const alive = source.kind !== null;
  lastResult = { ...sound.tick(nowMs, guard(shown, nowMs), alive), motion: motion.tick(nowMs, shown, alive), levels: { ...shown } };
  return lastResult;
}

export const currentSoundLevels = () => ({ ...shown });

export function subscribeSoundSource(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetSoundStore() {
  source = { kind: null, testKind: null };
  micLevels = { ...ZERO };
  shown = { ...ZERO };
  sound = createSoundState();
  motion = createSoundMotion();
  guard = createLevelsGuard();
  lastMs = null;
  lastResult = null;
  listeners.clear();
}
