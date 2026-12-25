// What the lights play while a piece is filmed, so a film can say which light is which.
//
// Every light has its own word: a row of colours (red, green, blue) in which no colour is
// ever repeated straight after itself. So a lit light never goes dark, which lets a shaking
// film be held steady on the lights themselves, and every beat shows as a change, which
// means a late or slow card does not matter. Any two words differ in at least MIN_APART places.
//
// One round is a moment of dark, then all lit lights red, green and blue together (this
// teaches how each colour looks on this camera and this strip, whatever its colour order),
// then each light its word. Only every 5th light is lit in a round, so neighbours do not
// blend; five rounds show every light. Then six rounds light every 6th, so two lights that
// happened to lie side by side the first time are apart the second time. A few anchor
// lights are on in nearly every round: they join the rounds when the camera moves between them.
// The rounds repeat for as long as they are played, so a film can start and stop anywhere.

export const CAMERA_MAX_LIGHTS = 2048;
export const HEADER = [0, 1, 2]; // red, green, blue
const STRIDES = [5, 6];
const MIN_APART = 4;
// Red, green and blue look about equally bright to a camera at these values. They pass
// through the card's own brightness like any other frame, so nothing gets brighter than usual.
const COLOURS = ['c80000', '009600', '0000f0'];
const DARK = '000000';

function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeWords(count, length) {
  const random = randomFrom(count * 31 + length);
  const words = [];
  for (let tries = 0; words.length < count && tries < count * 12 + 400; tries += 1) {
    const word = new Uint8Array(length);
    let last = HEADER[HEADER.length - 1];
    for (let i = 0; i < length; i += 1) { last = (last + 1 + Math.floor(random() * 2)) % 3; word[i] = last; }
    const clear = words.every(other => {
      let apart = 0;
      for (let i = 0; i < length; i += 1) if (other[i] !== word[i] && (apart += 1) >= MIN_APART) return true;
      return false;
    });
    if (clear) words.push(word);
  }
  return words.length === count ? words : null;
}

const beatFor = count => (count <= 320 ? 0.3 : count <= 640 ? 0.4 : 0.5);

const plans = new Map();

/** The whole plan for `count` lights. The same count always gives the same plan. */
export function cameraPlan(count) {
  if (!Number.isInteger(count) || count < 1 || count > CAMERA_MAX_LIGHTS) throw new RangeError(`A film can map 1 to ${CAMERA_MAX_LIGHTS} lights.`);
  if (plans.has(count)) return plans.get(count);
  let words = null;
  for (let length = Math.max(6, Math.ceil(Math.log2(count)) + 2); !words; length += 1) words = makeWords(count, length);
  const anchors = Math.min(count, Math.max(4, Math.min(16, Math.round(count / 10))));
  const isAnchor = new Uint8Array(count);
  for (let k = 0; k < anchors; k += 1) isAnchor[Math.floor((k + 0.5) * count / anchors)] = 1;
  const rounds = [];
  for (const stride of STRIDES) {
    for (let turn = 0; turn < stride; turn += 1) {
      const lit = new Uint8Array(count);
      for (let i = turn; i < count; i += stride) lit[i] = 1;
      for (let i = 0; i < count; i += 1) if (isAnchor[i] && !lit[i - 1] && !lit[i + 1]) lit[i] = 1;
      rounds.push(lit);
    }
  }
  const beat = beatFor(count);
  const gap = 0.5;
  const beats = HEADER.length + words[0].length;
  const roundSeconds = gap + beats * beat;
  const plan = Object.freeze({ count, words, rounds, beat, gap, beats, roundSeconds, seconds: roundSeconds * rounds.length });
  plans.set(count, plan);
  return plan;
}

/** The colours of every light, in the card's wire order, `seconds` after the start. */
export function cameraFrame(plan, seconds) {
  const t = ((seconds % plan.seconds) + plan.seconds) % plan.seconds;
  const lit = plan.rounds[Math.min(plan.rounds.length - 1, Math.floor(t / plan.roundSeconds))];
  const beat = Math.floor(((t % plan.roundSeconds) - plan.gap) / plan.beat + 1e-9);
  const frame = new Array(plan.count).fill(DARK);
  if ((t % plan.roundSeconds) < plan.gap || beat >= plan.beats) return frame;
  for (let i = 0; i < plan.count; i += 1) {
    if (lit[i]) frame[i] = COLOURS[beat < HEADER.length ? HEADER[beat] : plan.words[i][beat - HEADER.length]];
  }
  return frame;
}
