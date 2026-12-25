// Keeps one level from making the lights flash more than three times a second
// (WCAG 2.3.1; more can trigger seizures). A flash is a clear rise followed by a
// clear fall. A rise of more than `delta` may only begin `gapMs` after the last
// one began; until then the level is held just above the low it came from. Falls
// are never held, so the light still answers the end of a sound at once.
//
// Repeated on the card (firmware LightweaverSoundMotion.h, FlashGuard).

export const FLASH_GAP_MS = 340;
export const FLASH_DELTA = 0.08;

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

export function createFlashGuard({ gapMs = FLASH_GAP_MS, delta = FLASH_DELTA } = {}) {
  let value = 0;
  let low = 0;
  let peak = 0;
  let rising = false;
  let lastRise = Number.NEGATIVE_INFINITY;
  return {
    step(target, nowMs) {
      const goal = clamp01(target);
      if (rising) {
        if (goal > peak) peak = goal;
        else if (goal < peak - delta) { rising = false; low = goal; }
        value = goal;
      } else if (goal - low <= delta) {
        value = goal;
        if (goal < low) low = goal;
      } else if (nowMs - lastRise >= gapMs) {
        rising = true;
        lastRise = nowMs;
        peak = goal;
        value = goal;
      } else value = low + delta;
      return value;
    },
    get value() { return value; },
  };
}

// The three levels, each guarded on its own.
export function createLevelsGuard(options) {
  const guards = { bass: createFlashGuard(options), mid: createFlashGuard(options), hi: createFlashGuard(options) };
  return (levels, nowMs) => ({
    bass: guards.bass.step(Number(levels?.bass) || 0, nowMs),
    mid: guards.mid.step(Number(levels?.mid) || 0, nowMs),
    hi: guards.hi.step(Number(levels?.hi) || 0, nowMs),
  });
}
