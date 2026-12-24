// Artwork in, finished show out: gives every part of a piece (lib/artworkReading.js)
// a look, six times over, and puts the six in time.
//
//   planShow     parts + a mood + a seed -> what each comp plays on each part.
//                Pure numbers and recipes; the animated pictures are drawn from it.
//   applyShow    the plan -> ordinary project data: one new arrangement (layers,
//                flows, comps) and playlist entries. Nothing here is new to the
//                project or the card, so everything stays editable by hand.
//
// Every look is a built pattern (lib/builtPattern.js) of slow sine waves or soft
// noise over a floor colour that never goes out. The six comps share one set of
// layers and flows, so the card needs one zone set, at most eight flows, and few
// recipes: a dimmer version of a look is the same recipe at a lower brightness.

import { addBlankGrouping, addBuiltSwatch, duplicateSwatch, seedGrouping, setLayerFlow, setLayerLook, updateSwatch } from './groupings.js';
import { addColumn, columnsOf, renameColumn, selectColumn } from './compColumns.js';
import { hexToRgb, sealBuiltPattern } from './builtPattern.js';
import { hslToHex, rgbToHsl } from './exploreGenerator.js';
import { makeCompPlaylistItem } from './cardPlaylist.js';
import { fitToMinutes, pacedSpeedLine, seededRandom } from './timelineGenerator.js';
import { moodById } from './showMoods.js';

const between = (random, a, b) => a + (b - a) * random();
const round = (value, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

// ---- movements
//
// A pattern sees its part as a line from 0 to 1 along the part's flow: from the
// middle outward, round the piece, or up it. On a flow that goes round, 1 meets
// 0 again, so there only whole numbers of waves are used and no noise.

const solid = level => ({ source: { node: 'solid', colorIndex: 1, brightness: level }, blend: 'crossfade', opacity: 1 });
const wave = (frequency, speed, phase, opacity = 1) => ({ source: { node: 'wave', frequency, speed: round(speed), phase: round(phase), brightness: 1 }, blend: 'max', opacity: round(opacity) });

const MOVES = {
  // The whole part swells and sinks together, with a slight lean from end to end.
  breathe: ({ tempo, a, loops }) => [solid(0.5), wave(loops ? 1 : 0.22, 0.034 * tempo, a), wave(loops ? 2 : 0.4, -0.021 * tempo, a * 0.6, 0.55)],
  // Soft patches come and go, like coals or leaves.
  haze: ({ tempo, a, seed }) => [solid(0.6),
    { source: { node: 'fastled-noise', scale: 1.1, speed: round(0.03 * tempo), brightness: 1 }, blend: 'max', opacity: 1 },
    wave(0.5, 0.017 * tempo, a + (seed % 7) / 7, 0.5)],
  // Light sets out from the start of the part and travels to its end.
  // `waves` keeps about one crest inside the part, so it never dims all at once.
  travel: ({ tempo, a, loops, waves }) => [solid(0.55), wave(loops ? 1 : waves, -0.044 * tempo, a), wave(loops ? 2 : waves * 1.9, -0.029 * tempo, a + 0.35, 0.5)],
  // Round the piece one way, with a fainter wave coming back.
  turn: ({ tempo, a, way }) => [solid(0.55), wave(1, way * 0.036 * tempo, a), wave(2, way * -0.023 * tempo, a + 0.2, 0.5)],
  // Neighbours rise and fall out of step.
  twinkle: ({ tempo, a }) => [solid(0.45), wave(3, 0.05 * tempo, a), wave(5, -0.037 * tempo, a + 0.4, 0.75)],
};

// ---- arcs: how a piece opens
//
// Each comp says, for a part at distance d from the heart (0 the heart, 1 the
// farthest), which move and ramp it plays and how bright: 1, 'low' or 'faint'.
// `own` is the part's own colour and the mood's own move for its role.

const LEVELS = Object.freeze({ full: 1, half: 0.62, low: 0.34, faint: 0.16 });
const rest = level => ({ move: 'breathe', ramp: 'own', level });
const own = level => ({ move: 'own', ramp: 'own', level });
const dreaming = d => ({ move: 'own', ramp: 'drift', level: d < 0.01 ? 'half' : 'full' });

const ARCS = {
  outward: [
    ['First light', d => rest(d < 0.01 ? 'full' : 'faint')],
    ['Opening', d => (d < 0.55 ? own('full') : rest('faint'))],
    ['In bloom', d => (d < 0.01 ? rest('half') : own(d < 0.85 ? 'full' : 'low'))],
    ['Full glow', () => own('full')],
    ['Drifting', dreaming],
    ['Last light', d => rest(d < 0.01 ? 'half' : 'low')],
  ],
  inward: [
    ['Rim of light', d => rest(d > 0.9 ? 'full' : 'faint')],
    ['Closing in', d => (d > 0.45 ? own('full') : rest('faint'))],
    ['Reaching the heart', d => own(d > 0.9 ? 'low' : 'full')],
    ['Full glow', () => own('full')],
    ['Drifting', dreaming],
    ['Heart alone', d => rest(d < 0.01 ? 'full' : 'faint')],
  ],
  answer: [
    ['Quiet', d => rest(d < 0.01 ? 'half' : 'low')],
    ['Middle calls', d => (d < 0.5 ? own('full') : rest('faint'))],
    ['Edge answers', d => (d >= 0.5 ? own('full') : rest('low'))],
    ['Full glow', () => own('full')],
    ['Drifting', dreaming],
    ['Settling', d => rest(d < 0.01 ? 'full' : 'low')],
  ],
};
const ARC_IDS = Object.keys(ARCS);

// How long each comp stays, against the others.
const WEIGHTS = [0.8, 1, 1.15, 1.3, 1.2, 0.85];

const turnHue = (hex, degrees) => { const c = rgbToHsl(hexToRgb(hex)); return hslToHex({ ...c, h: c.h + degrees }); };

/**
 * What a show plays, before it touches the project.
 * -> { mood, seed, parts, recipes: Map(key -> { recipe, name }), comps: [{ name, weight, cells: { partId: { key, level } } }] }
 */
export function planShow({ parts, moodId, seed = 0 }) {
  const mood = moodById(moodId);
  const random = seededRandom(seed * 31 + mood.id.length * 7 + mood.id.charCodeAt(0));
  // The first show is the mood as designed; another keeps its colours and moves the rest.
  const first = seed === 0;
  const arc = first ? mood.arc : ARC_IDS[Math.floor(random() * ARC_IDS.length)];
  const tempo = mood.tempo * (first ? 1 : between(random, 0.8, 1.2));
  const hue = first ? 0 : between(random, -7, 7);
  const way = random() < 0.5 ? 1 : -1;
  const phase = { heart: random(), field: random(), accent: random(), frame: random(), drift: random() };
  const moves = first ? mood.moves : {
    field: random() < 0.6 ? mood.moves.field : random() < 0.5 ? 'travel' : 'haze',
    accent: random() < 0.7 ? mood.moves.accent : 'travel',
    frame: random() < 0.6 ? mood.moves.frame : random() < 0.5 ? 'turn' : 'breathe',
  };
  const heart = parts.find(part => part.role === 'heart') || parts[0];
  const farthest = Math.max(1e-6, ...parts.map(part => Math.abs(part.order - heart.order)));
  // A piece that is all one part still gets the whole rise and fall, as a middle part would.
  const distance = part => (parts.length === 1 ? 0.5 : part === heart ? 0 : Math.max(0.02, Math.abs(part.order - heart.order) / farthest));

  // A part that starts far from the middle (petals round a hub) fills only the end of its line.
  const wavesOf = role => {
    const spans = parts.filter(part => part.role === role && part.flow?.kind === 'centre' && part.far > 0).map(part => (part.far - part.near) / part.far);
    return spans.length ? round(Math.min(2, Math.max(0.9, 0.95 / Math.max(...spans)))) : 0.95;
  };
  const recipes = new Map();
  const cellFor = (part, want) => {
    const loops = part.flow?.kind === 'around';
    let move = want.move === 'own' ? (part === heart ? 'breathe' : moves[part.role] || moves.field) : want.move;
    if (loops && move === 'haze') move = 'turn'; // noise would show a seam where the end meets the start
    if (!loops && move === 'turn') move = 'travel';
    const ramp = want.ramp === 'own' ? part.role : part.role === 'field' || part === heart ? 'drift' : part.role;
    const key = `${move}:${ramp}:${loops ? 'loop' : 'line'}`;
    if (!recipes.has(key)) {
      recipes.set(key, {
        name: `${mood.name} ${{ heart: 'heart', field: 'body', accent: 'sparks', frame: 'edge', drift: 'drift' }[ramp]}${move === 'breathe' && ramp !== 'heart' ? ' at rest' : ''}`,
        recipe: sealBuiltPattern({
          seed: 1 + ((seed * 97 + key.length * 13 + key.charCodeAt(0)) % 60000),
          palette: mood.ramps[ramp].map(hex => (hue ? turnHue(hex, hue) : hex)),
          layers: MOVES[move]({ tempo, loops, waves: wavesOf(part.role), way: ramp === 'frame' ? way : -way, a: phase[ramp], seed }),
        }),
      });
    }
    return { key, level: want.level };
  };
  const comps = ARCS[arc].map(([name, want], index) => ({
    name, weight: WEIGHTS[index], cells: Object.fromEntries(parts.map(part => [part.id, cellFor(part, want(distance(part)))])),
  }));
  return { mood, seed, arc, parts, recipes, comps };
}

export const levelOf = cell => LEVELS[cell.level] ?? 1;

// ---- in time

// One round is the whole arc. Longer shows go round again without the first
// comp and with the middle in another order, so an evening is not one loop.
const AGAIN = [[1, 2, 4, 3, 5], [2, 1, 3, 4, 5]];
const MAX_ENTRIES = 16; // every card holds this many

export function showOrder(minutes) {
  const rounds = minutes >= 120 ? 3 : minutes >= 45 ? 2 : 1;
  return [0, 1, 2, 3, 4, 5, ...AGAIN.slice(0, rounds - 1).flat()].slice(0, MAX_ENTRIES);
}

function showEntries(grouping, plan, minutes) {
  const random = seededRandom(plan.seed * 19 + 3);
  const columns = columnsOf(grouping);
  const order = showOrder(minutes);
  const total = order.reduce((sum, index) => sum + plan.comps[index].weight, 0);
  let entries = order.map((index, at) => ({
    ...makeCompPlaylistItem(grouping, columns[index].id),
    id: `show-${grouping.id}-${at + 1}`, label: plan.comps[index].name, createdAt: at,
    dwellSeconds: Math.max(20, Math.round((minutes * 60 * plan.comps[index].weight) / total / 10) * 10),
  }));
  entries = fitToMinutes(entries, minutes);
  return entries.map((entry, at) => {
    const tenths = entry.dwellSeconds * 10;
    const fadeMs = Math.round(Math.min(20000, Math.max(6000, entry.dwellSeconds * 160)) / 500) * 500;
    // The show rises out of the dark end of the loop and goes back down into it.
    const brightness = at === 0 ? [{ at: 0, level: 60 }, { at: Math.round(tenths * 0.6), level: 100 }]
      : at === order.length - 1 ? [{ at: Math.round(tenths * 0.4), level: 100 }, { at: tenths, level: 60 }] : null;
    const speed = order[at] === 4 ? pacedSpeedLine(100, entry.dwellSeconds, random) : [];
    return { ...entry, fade: { ms: fadeMs, kind: 'blend' }, ...(brightness ? { brightness } : {}), ...(speed.length ? { speed } : {}) };
  });
}

// ---- into the project

// One card part holds so many separate stretches of wire. A part spread over
// more (16 dots on 8 outputs) becomes two layers that play the same look.
function splitByWire(part, wiringOrder, maxRuns) {
  const at = new Map((wiringOrder || []).map((id, index) => [id, index]));
  const ids = [...part.stripIds].sort((a, b) => (at.get(a) ?? 1e9) - (at.get(b) ?? 1e9));
  const pieces = [[]];
  let runs = 0; let last = null;
  for (const id of ids) {
    const here = at.get(id);
    if (last === null || here === undefined || here !== last + 1) runs += 1;
    if (runs > maxRuns) { pieces.push([]); runs = 1; }
    pieces.at(-1).push(id);
    last = here ?? null;
  }
  return pieces;
}

const NAME_OF_LEVEL = { half: ', half', low: ', low', faint: ', faint' };

/**
 * Write the plan as a new arrangement, open on its first comp, with a playlist to go with it.
 * `state` is the project's (normalised) arrangement state. Nothing already in it changes.
 * -> { state, groupingId, playlist, timing }
 */
export function applyShow({ state, plan, minutes = 15, name = '', wiringOrder = null, maxRuns = 12, maxLayers = 12 }) {
  const taken = new Set(state.groupings.map(grouping => grouping.name));
  const wanted = name || plan.mood.name;
  let label = wanted;
  for (let n = 2; taken.has(label); n += 1) label = `${wanted} ${n}`;
  let next = addBlankGrouping(state, label);
  const groupingId = next.activeId;
  const divide = runs => plan.parts.flatMap(part => splitByWire(part, wiringOrder, runs)
    .map((stripIds, i) => ({ part, stripIds, name: i ? `${part.name} (${i + 1})` : part.name })));
  let buckets = divide(maxRuns);
  // Too scattered for an older card either way: keep one layer per part, which every current card holds.
  if (buckets.length > maxLayers) buckets = divide(Math.max(12, maxRuns));
  next = seedGrouping(next, groupingId, buckets);
  const layers = next.groupings.find(grouping => grouping.id === groupingId).layers.map((layer, i) => ({ id: layer.id, part: buckets[i].part }));
  for (const layer of layers) if (layer.part.flow) next = setLayerFlow(next, groupingId, layer.id, layer.part.flow);

  // A look is kept once. Its dimmer versions are copies of it, unless the show only ever plays it dim.
  const everFull = new Set(plan.comps.flatMap(comp => Object.values(comp.cells)).filter(cell => levelOf(cell) === 1).map(cell => cell.key));
  const swatches = new Map();
  const swatchFor = cell => {
    const key = `${cell.key}@${cell.level}`;
    if (swatches.has(key)) return swatches.get(key);
    const { recipe, name: called } = plan.recipes.get(cell.key);
    const made = addBuiltSwatch(next, recipe, called);
    next = made.state;
    let id = made.swatchId;
    if (levelOf(cell) !== 1) {
      const dimName = `${called}${NAME_OF_LEVEL[cell.level]}`;
      if (everFull.has(cell.key) || [...swatches.values()].includes(id)) ({ state: next, swatchId: id } = duplicateSwatch(next, id, dimName));
      next = updateSwatch(next, id, { brightness: levelOf(cell), name: dimName });
    }
    swatches.set(key, id);
    return id;
  };
  plan.comps.forEach((comp, index) => {
    if (index) next = addColumn(next, groupingId, { name: comp.name }).state;
    for (const layer of layers) {
      const swatchId = swatchFor(comp.cells[layer.part.id]); // may add a swatch to `next` first
      next = setLayerLook(next, groupingId, layer.id, { swatchId });
    }
  });
  const columns = columnsOf(next.groupings.find(grouping => grouping.id === groupingId));
  next = renameColumn(next, groupingId, columns[0].id, plan.comps[0].name);
  next = selectColumn(next, groupingId, columns[0].id);
  const grouping = next.groupings.find(item => item.id === groupingId);
  return { state: next, groupingId, playlist: showEntries(grouping, plan, minutes), timing: { end: 'repeat' } };
}
