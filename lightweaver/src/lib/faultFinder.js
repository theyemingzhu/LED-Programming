// Finding a dead light: which lights to show, and what the answer means.
// The person looks, Studio asks one question at a time, and each answer halves
// the strip, so 200 lights take about nine looks. Pure: it makes pictures and
// words. Nothing here is saved to the card or changes the project.
//
// A light is named by its place on the wire ("slot"): what the card counts, and
// what a person counts along the real strip.
import { WIRING_MARKER_DEFAULT_LEVEL } from './wiringMarker.js';

export const FAULTS = Object.freeze([
  { id: 'nothing', title: 'Nothing lights up', detail: 'The whole piece is dark.', scope: 'none' },
  { id: 'strip', title: 'One whole strip is dark', detail: 'Other strips still work.', scope: 'strip' },
  { id: 'after', title: 'Dark from one point on', detail: 'A strip starts well, then stops.', scope: 'strip', search: true },
  { id: 'one', title: 'One light is dark or the wrong color', detail: 'The lights after it still work.', scope: 'strip', search: true },
  { id: 'fades', title: 'The far end is dim, yellow or pink', detail: 'It is worst when the piece is white.', scope: 'none' },
  { id: 'flicker', title: 'Lights flicker or flash random colors', detail: 'On one strip or all of them.', scope: 'none' },
]);
export const faultById = id => FAULTS.find(fault => fault.id === id) || null;

// Each strip on the wire: its slots in wire order, and the output it hangs on.
export function wireStrips(compiled, strips = []) {
  if (!compiled?.ok) return [];
  const names = new Map(strips.map(strip => [strip.id, strip.name || strip.id]));
  const byStrip = new Map();
  (compiled.outputs || []).forEach((output, index) => {
    for (const run of compiled.runs || []) {
      if (run.outputId !== output.id || run.type !== 'strip' || !(run.count > 0)) continue;
      const id = run.source.stripId;
      const entry = byStrip.get(id) || { stripId: id, name: names.get(id) || id, output: index + 1, slots: [] };
      for (let offset = 0; offset < run.count; offset++) entry.slots.push(run.start + offset);
      byStrip.set(id, entry);
    }
  });
  const list = [...byStrip.values()].sort((a, b) => a.slots[0] - b.slots[0]);
  // The strip before it on the same output: where its data comes from.
  return list.map((entry, index) => ({ ...entry, before: list[index - 1]?.output === entry.output ? list[index - 1] : null }));
}

// Where each slot is drawn. This is the Wiring marker's own rule (wiringMarkerOnArtwork):
// only a drawing that was turned round moves a light away from its place in the list.
export function drawnSlots(compiled) {
  const at = (compiled?.pixels || []).map((_, index) => index);
  for (const run of compiled?.runs || []) {
    if (run.playbackReversed === undefined || run.playbackReversed === run.reversed) continue;
    for (let offset = 0; offset < run.count; offset++) at[run.start + offset] = run.start + run.count - 1 - offset;
  }
  return at;
}

export const startSearch = count => ({ lo: 0, hi: count - 1, history: [], result: null });

// The lights the question is about: the first half of what is left. The first
// fault lies in it, or after it.
export function testRange({ lo, hi }) {
  return { from: lo, to: lo + Math.floor((hi - lo) / 2) };
}

// `good`: every light in the test range was on and white.
export function answerSearch(search, good) {
  if (search.result) return search;
  const test = testRange(search);
  const history = [...search.history, { lo: search.lo, hi: search.hi }];
  if (test.from === test.to && !good) return { lo: test.from, hi: test.from, history, result: { found: test.from } };
  if (!good) return { ...search, hi: test.to, history };
  if (test.to === search.hi) return { ...search, history, result: { found: null } };
  return { lo: test.to + 1, hi: search.hi, history, result: null };
}

export function backSearch(search) {
  const last = search.history.at(-1);
  return last ? { ...last, history: search.history.slice(0, -1), result: null } : search;
}

// How many more looks at most, this one included.
export function looksLeft({ lo, hi, result }) {
  return result ? 0 : Math.ceil(Math.log2(hi - lo + 1)) + 1;
}

/**
 * What every slot shows: 'white' | 'blue' | 'dim'.
 * No strip: the whole piece is white. A strip alone: that strip is white.
 * With `test` { from, to } the test lights are white and the rest of what is
 * still in question, `rest`, is blue. The numbers are places along the strip.
 */
export function faultMarks(total, slots = null, { test = null, rest = null } = {}) {
  const marks = Array.from({ length: total }, () => (slots ? 'dim' : 'white'));
  if (!slots) return marks;
  slots.forEach((slot, place) => {
    if (!test) marks[slot] = 'white';
    else if (place >= test.from && place <= test.to) marks[slot] = 'white';
    else if (rest && place >= rest.from && place <= rest.to) marks[slot] = 'blue';
  });
  return marks;
}

const hex2 = value => value.toString(16).padStart(2, '0');
const LEVEL = hex2(WIRING_MARKER_DEFAULT_LEVEL);
const PAINT = { white: LEVEL + LEVEL + LEVEL, blue: `0000${LEVEL}`, dim: '000000' };

// The marks as one live frame, at the Wiring marker's own low level.
export const faultFrame = marks => marks.map(mark => PAINT[mark] || PAINT.dim);

const CUT = { WS2815: 'WS2815, 12 V', WS2812B: 'WS2812B, 5 V' };

/**
 * What to do about it: { title, where, steps, power }. `place` counts from 0
 * along the strip; `strip` is an entry of wireStrips.
 */
export function faultAdvice({ fault, strip = null, place = null, chipset = 'WS2815' }) {
  const type = CUT[chipset] || chipset;
  const plate = strip ? `output ${strip.output}` : '';
  if (fault === 'nothing') {
    return {
      title: 'Start at the power supply',
      where: 'When every light is dark at once, the lights are almost never the problem.',
      steps: [
        'See that the supply is plugged in and switched on. If it has a small lamp, it should be lit.',
        'Measure plus and minus where they enter the first strip. You should read 5 V or 12 V, whichever is printed on the strip.',
        'If the card answers in Studio but nothing lights, look at the minus wire. The card and the lights must share one minus.',
        'Then look at the data wire from the card to the first strip.',
      ],
    };
  }
  if (fault === 'fades') {
    return {
      title: 'It needs power in more places',
      where: 'The strip itself uses up some of the voltage, so the lights furthest from the power get too little. Blue goes first, which leaves yellow or pink.',
      steps: [
        'Open the power sheet. It shows where to add power on this piece.',
        'Unplug the piece, then add a plus and minus wire at the dim end.',
        'Turn everything white again and compare the two ends.',
      ],
      power: true,
    };
  }
  if (fault === 'flicker') {
    return {
      title: 'Look at the minus and the first data wire',
      where: 'Flicker means the lights hear the card badly. The lights are usually fine.',
      steps: [
        'See that the minus of the supply also goes to the card. A missing shared minus is the most common cause.',
        'Press gently on each joint of the first strip while it flickers. If it changes, solder that joint again.',
        'Keep the data wire from the card to the first light short, and away from the mains cable.',
        'If it flickers only on bright looks, open the power sheet: it may need power in more places.',
      ],
      power: true,
    };
  }
  if (!strip) return null;
  if (fault === 'strip') {
    const from = strip.before;
    return {
      title: from ? `Look between ${from.name} and ${strip.name}` : `Look at the wire into ${strip.name}`,
      where: from
        ? `${strip.name} gets its data from the last light of ${from.name}, on ${plate}.`
        : `${strip.name} is the first strip on ${plate}, so its data comes straight from the card.`,
      steps: [
        'Unplug the piece.',
        from ? `Look at both ends of the short wire that joins them: the end of ${from.name} and the start of ${strip.name}.` : `Look at both ends of the data wire: output ${strip.output} on the card and the start of ${strip.name}.`,
        'Solder any joint that is loose, dull or cracked.',
        `See that the arrows printed on ${strip.name} point away from where the wire comes in.`,
        'If it has its own plus and minus wires, measure them.',
      ],
    };
  }
  if (place === null) {
    return {
      title: `Every light on ${strip.name} works`,
      where: `Studio knows ${strip.slots.length} lights on this strip and all of them are on.`,
      steps: [
        'If there are more real lights after the last one, Studio has too few. Type the real number beside the strip in Wiring, then Save to card.',
        'If the fault comes and goes, look again while you press gently along the strip. That finds a loose joint.',
      ],
    };
  }
  const number = place + 1;
  const previous = place > 0 ? `light ${place}` : strip.before ? `the last light of ${strip.before.name}` : 'the wire from the card';
  if (fault === 'one') {
    return {
      title: `Light ${number} on ${strip.name}`,
      where: `Count ${number} from the end where the data wire comes in. It is on ${plate}.`,
      steps: [
        'Unplug the piece.',
        `Cut out light ${number} at the marked lines on each side of it.`,
        `Solder in one light from the same kind of strip (${type}), with its arrow pointing the same way.`,
        'Or leave it: the lights after it still work, so this one is only a dark spot.',
      ],
    };
  }
  return {
    title: `The data stops at light ${number} on ${strip.name}`,
    where: `Count ${number} from the end where the data wire comes in. It is on ${plate}. The break is between ${previous} and light ${number}.`,
    steps: [
      'Unplug the piece.',
      `Look for a crack or a loose joint between ${previous} and light ${number}, and solder it again.`,
      chipset === 'WS2815'
        ? 'Look at both data wires there. This kind of strip has a spare one that carries on past a single dead light, so a full stop usually means a broken joint.'
        : `If the joint is good, replace light ${number} first. If it stays dark, replace ${place > 0 ? `light ${place}` : 'the wire before it'}.`,
      `New lights must be the same kind (${type}), with the arrow pointing the same way.`,
    ],
  };
}
