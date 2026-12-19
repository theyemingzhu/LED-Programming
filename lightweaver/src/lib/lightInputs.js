// What a sound reaction can listen to. Every reaction (Pulse, Swell, Bloom,
// Sparkle, Full) reads three levels, low, middle and high, each 0 to 1. The
// microphone is one way to make them; this is the list of all of them. Each
// input fills the same three levels, so every reaction works with every input,
// in the preview and on the wall (the card takes the levels Studio sends it,
// whatever made them).
//
// The rule the reactions already keep stays: an input changes HOW MUCH, never
// HOW FAST. No input makes a pattern run quicker, and nothing here blinks the
// lights at an input's own rhythm, so a brainwave at 10 Hz steers the light
// but is never shown as a 10 Hz flicker (more than 3 flashes a second can
// trigger seizures).

export const LIGHT_INPUTS = Object.freeze([
  Object.freeze({
    id: 'mic', name: 'Room', menu: 'Room microphone',
    hint: "Listens through this computer's microphone.",
    bands: ['Bass', 'Mids', 'Highs'],
  }),
  Object.freeze({
    id: 'file', name: 'File', menu: 'Music or video file…',
    hint: 'Plays a music or video file here and follows its sound.',
    bands: ['Bass', 'Mids', 'Highs'],
  }),
  Object.freeze({
    id: 'tab', name: 'Tab', menu: 'A browser tab…',
    hint: 'Follows a tab you share: Strudel, a visualiser, a video. Turn on "Also share tab audio" to follow its sound; without it the lights follow its picture.',
    bands: ['Bass', 'Mids', 'Highs'],
  }),
  Object.freeze({
    id: 'picture', name: 'Video', menu: 'Video picture…',
    hint: 'Plays a video silently and follows its picture: light, movement and sudden change.',
    bands: ['Light', 'Movement', 'Change'],
  }),
  Object.freeze({
    id: 'camera', name: 'Camera', menu: 'Camera',
    hint: "Watches the room through this computer's camera: light, movement and sudden change. Nothing is recorded.",
    bands: ['Light', 'Movement', 'Change'],
  }),
  Object.freeze({
    id: 'brain', name: 'Brainwaves', menu: 'Brainwave headband',
    hint: 'Connects a Muse headband over Bluetooth: deep (delta and theta), calm (alpha) and focus (beta and gamma).',
    bands: ['Deep', 'Calm', 'Focus'],
  }),
  Object.freeze({
    id: 'drift', name: 'Drift', menu: 'Drift (generated)',
    hint: 'A slow generated signal that never repeats, so the lights breathe on their own.',
    bands: ['Slow', 'Middle', 'Quick'],
  }),
]);

const BY_ID = new Map(LIGHT_INPUTS.map(input => [input.id, input]));
export const lightInput = id => BY_ID.get(id) || null;
export const isLightInput = id => BY_ID.has(id);

// The three band words an input fills, in the reaction's bass, mid, high order.
export function inputBandNames(id) {
  return (lightInput(id) || BY_ID.get('mic')).bands;
}

// Inputs whose low band is a sound's bass, so a kick can be found in it.
export const KICK_INPUTS = Object.freeze(['mic', 'file', 'tab']);

// Inputs that see or hear the room: let go when nobody is looking at the tab.
export const PRIVATE_INPUTS = Object.freeze(['mic', 'camera']);

// The file kinds each file input accepts, for the file chooser.
export const INPUT_FILE_ACCEPT = Object.freeze({
  file: 'audio/*,video/*,.mp3,.m4a,.wav,.aac,.ogg,.flac,.mp4,.mov,.webm',
  picture: 'video/*,.mp4,.mov,.webm',
});

// No light change from an input may repeat faster than this (WCAG 2.3.1).
export const MAX_FLASHES_PER_SECOND = 3;

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

/**
 * A level follower that rises quickly and falls slowly, then keeps any rise
 * and fall from happening more than MAX_FLASHES_PER_SECOND times a second:
 * a rise that starts sooner than 1/3 s after the last one began is held back
 * to the level it had. `riseS` and `fallS` are time constants in seconds.
 */
export function createLevelFollower({ riseS = 0.06, fallS = 0.45, maxPerSecond = MAX_FLASHES_PER_SECOND } = {}) {
  let value = 0;
  let rising = false;
  let lastRiseAt = Number.NEGATIVE_INFINITY;
  const minGap = 1 / maxPerSecond;
  return {
    // `t` in seconds, `dt` the seconds since the last step.
    step(target, t, dt) {
      const goal = clamp01(target);
      const step = Math.max(0, Math.min(1, Number(dt) || 0));
      if (goal > value) {
        if (!rising) {
          if (t - lastRiseAt < minGap) return value; // too soon after the last flash
          rising = true;
          lastRiseAt = t;
        }
        value += (goal - value) * (1 - Math.exp(-step / riseS));
      } else {
        rising = false;
        value += (goal - value) * (1 - Math.exp(-step / fallS));
      }
      value = clamp01(value);
      return value;
    },
    get value() { return value; },
  };
}

/**
 * Scales a raw reading to 0..1 against the loudest recent reading, so a dim
 * room and a bright one both use the whole range. The peak falls back over
 * `memoryS` seconds; `floor` keeps noise from being stretched to full.
 */
export function createAutoGain({ memoryS = 20, floor = 0.02 } = {}) {
  let peak = floor;
  return {
    step(raw, dt) {
      const value = Math.max(0, Number(raw) || 0);
      peak = Math.max(floor, value, peak * Math.exp(-Math.max(0, Number(dt) || 0) / memoryS));
      return clamp01(value / peak);
    },
    get peak() { return peak; },
  };
}
