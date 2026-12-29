// A place as one set: its pieces side by side on one wall, in hanging order, and
// who a press is for: all of them or one. Pure: no timer, no network, no card.
// Contract: docs/place-set.md.
//
// "One picture" is one pattern over the whole wall. A card that says
// capabilities.wallPicture is told where its piece hangs (wallPlaces) and draws
// its own part of it. When a piece cannot, the look is passed from left to right
// by the shared clock instead, and wallSentence says so and names the piece.
import { buildShapeMap } from './cardShapeMap.js';
import { getNormBounds, normalizedPatternPoint } from './frameEngine.js';
import { clockPlan, clockProblems, clockSentence } from './placeClock.js';
import { RIPPLE_STEP_MS } from './placeRipple.js';
import { normalizeProjectRenderStrips } from './renderGeometry.js';

const text = value => String(value ?? '').trim();
const listOf = value => (Array.isArray(value) ? value : []);

// ---- order ----

const SPOTS = { 2: ['Left', 'Right'], 3: ['Left', 'Middle', 'Right'] };

// The pieces from left to right: by position, then by name.
export function orderPieces(pieces) {
  return [...listOf(pieces)]
    .sort((a, b) => ((a?.position ?? 0) - (b?.position ?? 0)) || text(a?.name).localeCompare(text(b?.name)));
}

// Which pieces of a place play together, and which are on their own. `link` is
// the list kept with the place, { linked: [id] | null }. Without one, every
// piece is linked in the order it hangs. One piece alone is not linked to
// anything, so then all of them are on their own. Ids nobody knows are skipped.
//   { linked: [artwork], own: [artwork] }, each from left to right
export function placeMembers(artworks, link = null) {
  const ordered = orderPieces(artworks);
  const list = link?.linked;
  if (ordered.length < 2 || !Array.isArray(list)) return { linked: ordered, own: [] };
  const linked = [...new Set(list)].map(id => ordered.find(artwork => artwork.id === id)).filter(Boolean);
  if (linked.length < 2) return { linked: [], own: ordered };
  return { linked, own: ordered.filter(artwork => !linked.includes(artwork)) };
}

// "3 pieces play together", or nothing to say.
export function togetherLine(artworks, link = null) {
  const { linked } = placeMembers(artworks, link);
  return linked.length >= 2 ? `${linked.length} pieces play together` : '';
}

// What the piece at `index` of `total` is called: always a number from 1, and
// Left and Right for two, Left, Middle, Right for three. More have only numbers.
export function pieceSpot(index, total) {
  return { number: index + 1, label: SPOTS[total]?.[index] || '' };
}

export function spotLabel({ number, label }) {
  return label ? `${number} · ${label}` : `${number}`;
}

// The positions to save so the pieces hang in the order of `ids`. The places
// the pieces already take are dealt out again, so a piece of the place that is
// not in this list keeps where it was. Answers only what changes:
//   [{ id, position, before }]
export function positionChanges(pieces, ids) {
  const ordered = orderPieces(pieces);
  const byId = new Map(ordered.map(piece => [piece.id, piece]));
  const next = listOf(ids).map(id => byId.get(id)).filter(Boolean);
  if (next.length !== ordered.length) return [];
  const held = ordered.map(piece => piece.position);
  const clear = held.every((value, index) => Number.isInteger(value) && (index === 0 || value > held[index - 1]));
  return next
    .map((piece, index) => ({ id: piece.id, position: clear ? held[index] : index, before: piece.position }))
    .filter(change => change.position !== change.before);
}

// Where a dragged piece lands: its place among the others by where its middle
// is. `middles` are the resting middles of all pieces, left to right.
export function dropIndex(middles, from, middle) {
  return listOf(middles).filter((value, index) => index !== from && value < middle).length;
}

// ---- the wall ----

const GAP = 0.2;            // of the longest side of any piece
const DEFAULT_PX_PER_MM = 3.7795;

const moved = (pt, place) => {
  const next = { ...pt, ...place(pt.x, pt.y) };
  if (pt.patternX !== undefined || pt.patternY !== undefined) {
    const from = place(pt.patternX ?? pt.x, pt.patternY ?? pt.y);
    next.patternX = from.x;
    next.patternY = from.y;
  }
  return next;
};

// Place the pieces side by side, in the order given, level with each other.
//   pieces: [{ id, strips, pxPerMm? }], strips from the piece's project (or none)
// Every piece keeps its true size: its drawing's own scale turns it into
// millimeters. A piece with no known strips is a square as big as the largest.
// Answers { width, height, bounds, pieces: [{ id, placeholder, box, reach, strips, lights }] }
//   box      { x, y, w, h } on the wall, from its top left corner
//   reach    how long 1 of the piece's own position table is on the wall
//   strips   the piece's strips with their points moved onto the wall
//   lights   [{ x, y }] for every light, in the wall's own 0..1 space (one range
//            for both axes, as getNormBounds and cardShapeMap have it)
export function wallLayout(pieces) {
  const drawn = listOf(pieces).map(piece => {
    const strips = listOf(piece?.strips).flatMap(strip => {
      if (!strip || strip.hidden) return [];
      return Array.isArray(strip.pts) ? [strip] : normalizeProjectRenderStrips([strip]);
    });
    const pts = strips.flatMap(strip => strip.pts || []);
    const scale = 1 / (Number(piece?.pxPerMm) > 0 ? Number(piece.pxPerMm) : DEFAULT_PX_PER_MM);
    if (!pts.length) return { id: piece?.id, strips: [], placeholder: true };
    const own = getNormBounds(pts);
    return {
      id: piece.id, strips, scale, left: own.minX, top: own.minY, placeholder: false,
      reach: own.range * scale, w: own.width * own.range * scale, h: own.height * own.range * scale,
    };
  });
  const largest = Math.max(0, ...drawn.filter(piece => !piece.placeholder).map(piece => Math.max(piece.w, piece.h))) || 1;
  const sized = drawn.map(piece => (piece.placeholder ? { ...piece, w: largest, h: largest } : piece));
  const height = Math.max(0, ...sized.map(piece => piece.h));
  let left = 0;
  const placed = sized.map((piece, index) => {
    if (index > 0) left += largest * GAP;
    const box = { x: left, y: (height - piece.h) / 2, w: piece.w, h: piece.h };
    left += piece.w;
    const place = (x, y) => ({ x: box.x + (x - piece.left) * piece.scale, y: box.y + (y - piece.top) * piece.scale });
    return {
      id: piece.id, placeholder: piece.placeholder, box, reach: piece.reach ?? null,
      strips: piece.strips.map(strip => ({ ...strip, pts: (strip.pts || []).map(pt => moved(pt, place)) })),
    };
  });
  const corners = placed.flatMap(({ box }) => [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }]);
  const bounds = getNormBounds(corners);
  return {
    width: left, height, bounds,
    pieces: placed.map(piece => ({
      ...piece, lights: piece.strips.flatMap(strip => strip.pts.map(pt => normalizedPatternPoint(pt, bounds))),
    })),
  };
}

// What wallLayout needs from a piece's project to say where its card's own
// position table hangs: the strips that table is made from (cardShapeMap.js).
export const pieceOutline = project => (listOf(project?.layout?.strips).length
  ? { strips: project.layout.strips, pxPerMm: project.layout.pxPerMm } : null);

const MIN_WALL_SIDE = 0.001; // the card wants a wall with a height, also for one straight line
const round6 = value => Math.round(value * 1e6) / 1e6;
const within1 = value => Math.min(1, Math.max(0, round6(value)));

// Where each card's piece hangs, as POST /api/control { wall } wants it: a light
// at (u, v) of the piece's own position table is at (x + u*s, y + v*s) on the
// wall, which fills w by h of the same 0..1 box. A Map from id to
// { x, y, s, w, h }, or to null for a piece whose strips are not known.
//   pieces: as wallLayout, left to right
export function wallPlaces(pieces) {
  const wall = wallLayout(pieces);
  const { minX, minY, range } = wall.bounds;
  return new Map(wall.pieces.map(({ id, placeholder, box, reach }) => [id, placeholder ? null : {
    x: within1((box.x - minX) / range), y: within1((box.y - minY) / range), s: within1(reach / range),
    w: Math.max(MIN_WALL_SIDE, within1(wall.width / range)), h: Math.max(MIN_WALL_SIDE, within1(wall.height / range)),
  }]));
}

// Does the card already say this place? It keeps the numbers as 32 bit floats.
export function sameWallPlace(a, b) {
  if (!a || !b) return !a && !b;
  return ['x', 'y', 's', 'w', 'h'].every(key => Math.abs(a[key] - b[key]) < 2e-5);
}

// What keeps the pieces that were found from showing one picture, one entry for
// each piece: { name, why: 'update' | 'places' | 'drawing' | 'look' }. None: they can.
//   places: as wallPlaces answers
export function pictureProblems(pieces, places) {
  return listOf(pieces).filter(piece => piece?.reachable).flatMap(piece => {
    const why = !piece.wallPicture || !piece.sharedClock ? 'update'
      : !piece.placesReady ? 'places'
        : !places?.get(piece.artworkId) ? 'drawing'
          : listOf(piece.looks).find(look => look.id === piece.currentLookId)?.staysOwn ? 'look' : '';
    return why ? [{ name: piece.name, why }] : [];
  });
}

// The position table of each piece in the wall's space: what a card shows once
// it applies its wallPlaces to its own table. The tests hold the two together.
//   pieces: [{ id, strips, pxPerMm?, compiledWiring }], left to right
// Answers [{ id, bytes, count, sha256, inactive }] for the pieces that have strips.
export async function wallShapeMaps(pieces) {
  const wall = wallLayout(pieces);
  const wiring = new Map(listOf(pieces).map(piece => [piece?.id, piece?.compiledWiring]));
  return Promise.all(wall.pieces.filter(piece => !piece.placeholder && wiring.get(piece.id)).map(async piece => ({
    id: piece.id,
    ...await buildShapeMap({ strips: piece.strips, compiledWiring: wiring.get(piece.id), bounds: wall.bounds }),
  })));
}

// ---- who a press is for ----

export const PLACE_SET_KEY = 'lightweaver.placeSet.v1:';
export const ALL_PIECES = 'all';
const storageOf = storage => {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
};

const cleanSet = held => ({
  target: typeof held?.target === 'string' && held.target ? held.target : ALL_PIECES,
  play: held?.play === 'same' ? 'same' : 'one',
});

// { target: 'all' | <artwork id>, play: 'one' | 'same' } of a place, as this
// browser last left it. An older note held only a lock, which reads as all.
export function readPlaceSet(placeId, storage = null) {
  try {
    return cleanSet(JSON.parse(storageOf(storage).getItem(`${PLACE_SET_KEY}${placeId}`)));
  } catch {
    return cleanSet(null);
  }
}

export function writePlaceSet(placeId, set, storage = null) {
  const next = cleanSet(set);
  try { storageOf(storage).setItem(`${PLACE_SET_KEY}${placeId}`, JSON.stringify(next)); } catch { /* it then lasts for this visit */ }
  return next;
}

// The piece a press is for, or 'all'. A piece that has left the place is
// forgotten, and a place with one piece has nothing to choose.
export function placeTarget(target, artworks) {
  const ids = listOf(artworks).map(artwork => artwork.id);
  if (ids.length === 1) return ids[0];
  return ids.includes(target) ? target : ALL_PIECES;
}

// ---- how they play ----

const CLOCK_BASE_MS = 600000;

// The clock of each piece: the same on every piece, or each piece one step
// later than the one on its left, so a look passes along the wall.
export function wallClockPlan(pieces, play = 'one') {
  const list = listOf(pieces);
  return clockPlan(list, play === 'same' || !list.length
    ? { baseMs: CLOCK_BASE_MS }
    : { startArtworkId: list[0].artworkId, stepMs: RIPPLE_STEP_MS, baseMs: CLOCK_BASE_MS });
}

const joinNames = names => (names.length <= 1 ? (names[0] || '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// Why it is not one picture, and what would make it one. A piece that was just
// named as needing a card update is not named again.
function pictureSentences(problems, list) {
  const said = new Set(list.filter(result => result.status === 'needs-update').map(result => result.name));
  const named = why => problems.filter(problem => problem.why === why).map(problem => problem.name);
  const update = named('update');
  const unsaid = update.filter(name => !said.has(name));
  const places = named('places');
  const drawing = named('drawing');
  return [
    unsaid.length ? `One picture across the pieces needs a card update${unsaid.length === problems.length && unsaid.length === list.length ? '' : ` on ${joinNames(unsaid)}`}.` : '',
    places.length ? `To join one picture, save ${joinNames(places)} to ${places.length === 1 ? 'its card' : 'their cards'} once more.` : '',
    drawing.length ? `The drawing of ${joinNames(drawing)} could not be read, so there is no one picture yet.` : '',
    named('look').length && problems.every(problem => problem.why === 'look') ? 'This look cannot be one picture across the pieces.' : '',
  ].filter(Boolean);
}

// One plain account of what the wall does after sendClock: `results` as it answers them.
//   picture   every piece that was found shows its part of one picture
//   problems  why it does not, as pictureProblems answers
export function wallSentence(results, play = 'one', { picture = false, problems: why = [] } = {}) {
  const list = listOf(results);
  if (!list.length) return '';
  if (play === 'same') return clockSentence(list);
  const changed = list.filter(result => result.status === 'changed').length;
  const problems = clockProblems(list);
  if (picture && changed === list.length) return `Playing one picture across the ${list.length} pieces.`;
  if (picture && changed >= 2) return [`Playing one picture on ${changed} of ${list.length}.`, ...problems].join(' ');
  const lead = changed < 2 ? 'Not playing left to right yet.'
    : changed === list.length ? 'Playing left to right.' : `Playing left to right on ${changed} of ${list.length}.`;
  return [lead, ...problems, ...(changed < 2 ? [] : pictureSentences(listOf(why), list))].join(' ');
}

// The look every piece that was found plays now, or null when they differ.
export function sharedLook(pieces) {
  const names = listOf(pieces).filter(piece => piece?.reachable)
    .map(piece => text(listOf(piece.looks).find(look => look.id === piece.currentLookId)?.name));
  if (!names.length || !names[0]) return null;
  return names.every(name => name.toLowerCase() === names[0].toLowerCase()) ? names[0] : null;
}

// "3 of 3 found"
export function foundSentence(pieces) {
  const list = listOf(pieces);
  return `${list.filter(piece => piece?.reachable).length} of ${list.length} found`;
}
