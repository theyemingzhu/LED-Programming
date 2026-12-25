// "Make a timeline for me": a whole loop of Moments built from what the
// project already has (docs/timeline.md). Pure and deterministic: the same
// inputs and seed always give the same loop, and "Try another" is seed + 1.
//
// The result is ordinary playlist entries made with the playlist's own
// helpers, so nothing here needs the card to know anything new. Preference:
// comps, then saved looks, then card patterns.
//
// Source shapes (the caller resolves names and colours, so this file needs no
// palettes of its own):
//   comps       { id, columnId? (a comp of that arrangement), name, colours?: string[], layers?: [{ layerId, swatchId? }], open?: boolean }
//   savedLooks  { id, name, colours? }
//   patterns    { id, name, colours? }
//   swatches    { id, name?, colours? }   what a layer change can switch to
// A comp, look or pattern marked `calm: false` is left out of calm and drift loops.
//
// Any source may also carry `looks: [{ patternId, speed }]`, what it plays.
// When it does, a calm or drifting loop slows each Moment towards gallery pace
// (lib/patternPace.js) with a speed line that eases a little slower through
// the middle of the Moment and back, so a pattern never moves the same way for
// long. A loop may be given a length in `minutes`: the Moments then share it.

import {
  CARD_PLAYLIST_ENTRY_LIMIT, MAX_MOMENT_CHANGES, MAX_PLAYLIST_DWELL_SECONDS, MIN_MOMENT_SPEED,
  makeComboPlaylistItem, makeCompPlaylistItem, makePatternPlaylistItem,
} from './cardPlaylist.js';
import { compPlayerLayers } from './timeline.js';
import { busiestRatio } from './patternPace.js';

// Every card takes this many entries (the legacy table limit).
export const GENERATED_ENTRY_LIMIT = Math.min(16, CARD_PLAYLIST_ENTRY_LIMIT || 16);
export const CHARACTERS = Object.freeze(['calm', 'drift', 'lively']);

// --- small helpers ---------------------------------------------------------

export function seededRandom(seed = 0) {
  let state = (Math.trunc(Number(seed) || 0) * 2654435761 + 0x9e3779b9) >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  next(); next(); next();
  return next;
}
const between = (random, low, high, step = 1) => low + Math.floor(random() * (Math.floor((high - low) / step) + 1)) * step;
const shuffled = (list, random) => {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

function rgbOf(colour) {
  const text = String(colour || '').trim();
  let m = /^#([0-9a-f]{3})$/i.exec(text);
  if (m) return [...m[1]].map(ch => parseInt(ch + ch, 16));
  m = /^#([0-9a-f]{6})/i.exec(text);
  if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// The mean hue (degrees) of a colour list, or null when it has no colour.
export function hueOfColours(colours) {
  let x = 0; let y = 0; let n = 0;
  for (const colour of colours || []) {
    const rgb = rgbOf(colour);
    if (!rgb) continue;
    const [r, g, b] = rgb.map(v => v / 255);
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
    if (d < 0.04) continue; // grey has no hue
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = ((h * 60) + 360) % 360;
    x += Math.cos(h * Math.PI / 180) * d; y += Math.sin(h * Math.PI / 180) * d; n += 1;
  }
  return n ? ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360 : null;
}
const hueGap = (a, b) => {
  if (a === null || b === null) return 90;
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

// --- choosing and ordering sources ----------------------------------------

// A source marked `calm: false` (it strobes, steps or flashes by nature) is left
// out of calm and drifting loops.
function sourcePool({ comps = [], savedLooks = [], patterns = [] }, character = 'calm') {
  const pool = [];
  const fits = source => character === 'lively' || source?.calm !== false;
  for (const comp of comps) if (comp?.id && fits(comp) && compItem(comp)) pool.push({ tier: 0, kind: 'comp', ...comp });
  for (const look of savedLooks) if (look?.id && fits(look) && makeComboPlaylistItem({ id: look.id, label: look.name })) pool.push({ tier: 1, kind: 'look', ...look });
  for (const pattern of patterns) if (pattern?.id && fits(pattern) && makePatternPlaylistItem(pattern.id)) pool.push({ tier: 2, kind: 'pattern', ...pattern });
  return pool;
}
// Two comps of one arrangement are two sources: they share its id, not its light.
const keyOf = source => `${source.kind}:${source.id}${source.columnId ? `#${source.columnId}` : ''}`;
const compItem = source => makeCompPlaylistItem({
  id: source.id, name: source.name, ...(source.columnId ? { columns: [{ id: source.columnId, name: source.name }] } : {}),
}, source.columnId || null);

// `count` sources, best tier first, each tier in a seeded order; a short pool is cycled.
function pickSources(pool, count, random) {
  if (!pool.length) return [];
  const ranked = [0, 1, 2].flatMap(tier => shuffled(pool.filter(item => item.tier === tier), random));
  const wanted = pool.length === 1 ? 1 : Math.min(count, Math.max(pool.length, 2) * 2);
  return Array.from({ length: wanted }, (_, i) => ranked[i % ranked.length]);
}

// Neighbours with related colours (nearest hue next), never the same source twice
// running, and not at the loop's join either when it can be helped.
export function orderSources(sources, random) {
  const left = sources.slice();
  if (left.length < 2) return left;
  const hues = new Map(left.map(source => [source, hueOfColours(source.colours)]));
  const order = [left.splice(Math.floor(random() * left.length), 1)[0]];
  while (left.length) {
    const last = order[order.length - 1];
    const candidates = left.filter(item => keyOf(item) !== keyOf(last));
    const from = candidates.length ? candidates : left;
    const best = from.reduce((a, b) => (hueGap(hues.get(b), hues.get(last)) < hueGap(hues.get(a), hues.get(last)) ? b : a));
    order.push(left.splice(left.indexOf(best), 1)[0]);
  }
  const clashAt = (list, i) => i > 0 && keyOf(list[i]) === keyOf(list[i - 1]);
  const clean = list => list.every((_, i) => !clashAt(list, i)) && (list.length < 2 || keyOf(list[0]) !== keyOf(list[list.length - 1]));
  // Repair: swap a clashing item with a later one that fits, else drop it.
  let repaired = order.slice();
  for (let i = 1; i < repaired.length; i += 1) {
    if (!clashAt(repaired, i)) continue;
    const swap = repaired.findIndex((item, j) => j > i && keyOf(item) !== keyOf(repaired[i - 1]) && keyOf(repaired[i]) !== keyOf(repaired[j + 1] || {}) );
    if (swap > 0) [repaired[i], repaired[swap]] = [repaired[swap], repaired[i]];
    else { repaired.splice(i, 1); i -= 1; }
  }
  if (!clean(repaired) && repaired.length > 1 && keyOf(repaired[0]) === keyOf(repaired[repaired.length - 1])) repaired = repaired.slice(0, -1);
  return repaired;
}

// --- building entries ------------------------------------------------------

const freshId = (used, base) => {
  let id = base; let n = 2;
  while (used.has(id)) { id = `${base}-${n}`; n += 1; }
  used.add(id);
  return id;
};

function entryFor(source, used, index) {
  const item = source.kind === 'comp' ? compItem(source)
    : source.kind === 'look' ? makeComboPlaylistItem({ id: source.id, label: source.name })
      : makePatternPlaylistItem(source.id);
  if (!item) return null;
  const entry = { ...item, id: freshId(used, item.id), createdAt: index };
  if (source.name) entry.label = source.name;
  return entry;
}

const withFade = (entry, ms) => ({ ...entry, fade: { ms, kind: 'blend' } });

// Wipe directions the generator picks from; forward is the absence of a dir.
const WIPE_CHOICES = [undefined, 'back', 'out', 'in'];
const withWipe = (item, random) => {
  const dir = WIPE_CHOICES[Math.floor(random() * WIPE_CHOICES.length)];
  return { ...item, kind: 'wipe', ...(dir ? { dir } : {}) };
};

/** `count` changes (2 or 3) for one comp Moment: distinct times, swatches of colour near `hue`. */
function makeChanges({ layers, swatches, hue, dwellSeconds, random, count }) {
  if (!layers.length || !swatches.length) return [];
  const gapTenths = Math.max(50, Math.floor((dwellSeconds * 10 * 0.65) / count / 50) * 50);
  const first = Math.floor(dwellSeconds * 10 * 0.2 / 50) * 50;
  const out = [];
  const layerOrder = shuffled(layers, random);
  for (let i = 0; i < count; i += 1) {
    const layer = layerOrder[i % layerOrder.length];
    const near = swatches
      .filter(swatch => swatch.id !== layer.swatchId)
      .map(swatch => ({ swatch, gap: hueGap(hueOfColours(swatch.colours), hue) }))
      .sort((a, b) => a.gap - b.gap || String(a.swatch.id).localeCompare(String(b.swatch.id)))
      .slice(0, 4);
    if (!near.length) continue;
    const at = Math.min(dwellSeconds * 10, first + i * gapTenths + between(random, 0, 2) * 50);
    out.push({ id: '', at, layerId: layer.layerId, swatchId: near[Math.floor(random() * near.length)].swatch.id, fadeMs: between(random, 8000, 15000, 500) });
  }
  // One change per layer per time; ids c1, c2, ...
  const seen = new Set();
  return out.filter(change => { const key = `${change.layerId}@${change.at}`; if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, MAX_MOMENT_CHANGES).sort((a, b) => a.at - b.at).map((change, i) => ({ ...change, id: `c${i + 1}` }));
}

// The brightness line of a calm loop: from 100 down to `low` (smoothly) by the
// last Moment's two-thirds point, then back up to 100 at the very end, so the
// loop's join does not jump.
function calmLevel(tSeconds, totalSeconds, lastStart, lastLength, low) {
  const bottom = lastStart + lastLength * (2 / 3);
  if (tSeconds >= bottom) return Math.round(low + (100 - low) * Math.min(1, (tSeconds - bottom) / Math.max(1, totalSeconds - bottom)));
  const f = Math.max(0, Math.min(1, tSeconds / Math.max(1, bottom)));
  const eased = (1 - Math.cos(Math.PI * f)) / 2;
  return Math.round(100 - (100 - low) * eased);
}

function calmBrightness(entries, low) {
  const total = entries.reduce((sum, entry) => sum + entry.dwellSeconds, 0);
  const last = entries.length - 1;
  const lastStart = total - entries[last].dwellSeconds;
  let start = 0;
  return entries.map((entry, index) => {
    const level = t => Math.max(5, Math.min(100, calmLevel(t, total, lastStart, entries[last].dwellSeconds, low)));
    const len = entry.dwellSeconds;
    const points = index === last
      ? [{ at: 0, level: level(start) }, { at: Math.round(len * 10 * 2 / 3), level: level(start + len * 2 / 3) }, { at: len * 10, level: level(start + len) }]
      : [{ at: 0, level: level(start) }, { at: len * 10, level: level(start + len) }];
    start += len;
    return { ...entry, brightness: points };
  });
}

// --- pace and length -------------------------------------------------------

// Lengths offered for "Make a timeline for me"; null keeps each character's own.
export const LENGTHS = Object.freeze([
  Object.freeze({ id: 'hour', minutes: 60, name: 'An hour' }),
  Object.freeze({ id: 'quarter', minutes: 15, name: '15 minutes' }),
  Object.freeze({ id: 'evening', minutes: 180, name: 'All evening' }),
  Object.freeze({ id: 'loop', minutes: null, name: 'Short loop' }),
]);
// How long a Moment of each character usually lasts, for choosing how many fit a length.
const TYPICAL_SECONDS = { calm: 300, drift: 180 };
export const MIN_GENERATED_SECONDS = 20;

/** The number of Moments a length wants, within the card's limit; null for no length. */
export function momentCountFor(character, minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0 || !TYPICAL_SECONDS[character]) return null;
  return Math.max(3, Math.min(GENERATED_ENTRY_LIMIT, Math.round((minutes * 60) / TYPICAL_SECONDS[character])));
}

// Stretch or shrink every Moment (and the times inside it) so they add up to `minutes`.
export function fitToMinutes(entries, minutes) {
  if (!entries.length || !Number.isFinite(minutes) || minutes <= 0) return entries;
  const total = entries.reduce((sum, entry) => sum + entry.dwellSeconds, 0);
  const factor = (minutes * 60) / Math.max(1, total);
  const lengths = entries.map(entry => Math.max(MIN_GENERATED_SECONDS, Math.min(MAX_PLAYLIST_DWELL_SECONDS, Math.round((entry.dwellSeconds * factor) / 10) * 10)));
  return entries.map((entry, index) => {
    const dwellSeconds = lengths[index];
    const scale = dwellSeconds / entry.dwellSeconds;
    const tenths = dwellSeconds * 10;
    const fit = list => list.map(item => ({ ...item, at: Math.min(tenths, Math.round((item.at * scale) / 50) * 50) }));
    return {
      ...entry, dwellSeconds,
      ...(entry.changes ? { changes: fit(entry.changes) } : {}),
      ...(entry.brightness ? { brightness: fit(entry.brightness) } : {}),
      ...(entry.speed ? { speed: fit(entry.speed) } : {}),
    };
  });
}

// The rate (percent) that brings a source to gallery pace: only ever slower,
// never below the card's slowest. Null when the source does not say what it plays.
export function galleryRate(source) {
  const ratio = busiestRatio(source?.looks);
  if (ratio === null) return null;
  return Math.max(MIN_MOMENT_SPEED, Math.min(100, Math.round(100 * ratio)));
}

// A speed line that starts at `rate`, eases 10 to 30 percent slower somewhere
// through the middle, and comes back by the end.
export function pacedSpeedLine(rate, dwellSeconds, random) {
  if (!Number.isFinite(rate)) return [];
  const tenths = dwellSeconds * 10;
  const low = Math.max(MIN_MOMENT_SPEED, Math.round(rate * (0.7 + random() * 0.2)));
  if (low >= rate) return [{ at: 0, rate }];
  const middle = Math.round((tenths * (0.35 + random() * 0.3)) / 50) * 50;
  return [{ at: 0, rate }, { at: middle, rate: low }, { at: tenths, rate }];
}

// --- the three characters --------------------------------------------------

/**
 * generateTimeline({ character, comps, savedLooks, patterns, swatches, seed, minutes })
 *   -> { playlist, timing: { end, fadeMs }, preview: [{ id, seconds, colours }] }
 * An empty playlist when there is nothing to build from.
 */
export function generateTimeline({ character = 'calm', comps = [], savedLooks = [], patterns = [], swatches = [], seed = 0, minutes = null } = {}) {
  const random = seededRandom(seed * 7 + CHARACTERS.indexOf(character) + 1);
  // Wipes and dissolves are chosen from a stream of their own, so the loop
  // itself (sources, lengths, order, changes) is the one it always was.
  const mixRandom = seededRandom(seed * 13 + CHARACTERS.indexOf(character) + 101);
  const pool = sourcePool({ comps, savedLooks, patterns }, character);
  const empty = { playlist: [], timing: { end: 'repeat', fadeMs: 1500 }, preview: [] };
  if (!pool.length) return empty;
  const used = new Set();
  let entries = [];
  let sources = [];
  let timing = { end: 'repeat', fadeMs: 1500 };

  if (character === 'drift') {
    const compPool = pool.filter(item => item.kind === 'comp');
    const comp = compPool.find(item => item.open) || compPool.reduce((best, item) => ((item.layers?.length || 0) > (best?.layers?.length || -1) ? item : best), null);
    if (comp) {
      const count = momentCountFor('drift', minutes) ?? Math.min(GENERATED_ENTRY_LIMIT, between(random, 3, 5));
      let hue = hueOfColours(comp.colours) ?? 0;
      const turn = random() < 0.5 ? 1 : -1;
      for (let i = 0; i < count; i += 1) {
        const base = entryFor({ ...comp, name: `${comp.name || comp.id} ${i + 1}` }, used, i);
        if (!base) continue;
        const dwellSeconds = between(random, 120, 240, 10);
        const changes = makeChanges({ layers: comp.layers || [], swatches, hue, dwellSeconds, random, count: between(random, 2, 3) });
        // Slow drift lets some of its layer changes wipe along the layer instead of blending.
        const shaped = changes.map(change => (mixRandom() < 0.4 ? withWipe(change, mixRandom) : change));
        entries.push({ ...withFade(base, 15000), dwellSeconds, ...(shaped.length ? { changes: shaped } : {}) });
        sources.push(comp);
        hue = (hue + turn * between(random, 20, 50, 10) + 360) % 360;
      }
      timing = { end: 'repeat', fadeMs: 15000 };
    }
  }
  if (!entries.length) {
    const calm = character === 'calm';
    const count = momentCountFor(character, minutes) ?? Math.min(GENERATED_ENTRY_LIMIT, calm ? between(random, 4, 6) : character === 'drift' ? between(random, 3, 5) : between(random, 6, 10));
    sources = orderSources(pickSources(pool, count, random), random);
    const slow = calm || character === 'drift';
    entries = sources.map((source, index) => {
      const base = entryFor(source, used, index);
      if (!base) return null;
      const dwellSeconds = calm ? between(random, 180, 360, 10) : character === 'drift' ? between(random, 120, 240, 10) : between(random, 30, 60, 5);
      return { ...withFade(base, calm ? 20000 : slow ? 15000 : 2000), dwellSeconds };
    }).filter(Boolean);
    timing = { end: 'repeat', fadeMs: calm ? 20000 : slow ? 15000 : 2000 };
    if (calm && TYPICAL_SECONDS[character]) entries = fitToMinutes(entries, minutes);
    if (calm && entries.length) entries = calmBrightness(entries, between(random, 50, 60));
    // A lively loop mixes in some Wipes and Dissolves; a calm one stays a Blend.
    if (character === 'lively') {
      entries = entries.map(entry => {
        const pick = mixRandom();
        if (pick < 0.35) return { ...entry, fade: withWipe(entry.fade, mixRandom) };
        if (pick < 0.6) return { ...entry, fade: { ...entry.fade, kind: 'dissolve' } };
        return entry;
      });
    }
  }
  if (character === 'drift') entries = fitToMinutes(entries, minutes);
  // Calm and drifting loops ease each Moment to gallery pace, from a stream of
  // their own so the loop itself stays the one it always was.
  if (character !== 'lively') {
    const paceRandom = seededRandom(seed * 17 + CHARACTERS.indexOf(character) + 211);
    entries = entries.map((entry, index) => {
      const rate = galleryRate(sources[index]);
      const speed = pacedSpeedLine(rate, entry.dwellSeconds, paceRandom);
      return speed.length ? { ...entry, speed } : entry;
    });
  }
  entries = entries.slice(0, GENERATED_ENTRY_LIMIT);
  return {
    playlist: entries,
    timing,
    preview: entries.map((entry, i) => ({ id: entry.id, seconds: entry.dwellSeconds, colours: (sources[i]?.colours || []).slice(0, 4) })),
  };
}

/**
 * Two or three layer changes for one comp Moment, to swatches of related
 * colour. The Moment's earlier changes are replaced: the screen asks first.
 * `groupings` is the project's arrangement state; `swatches` what a change can
 * switch to (as for generateTimeline), by default the project's own swatches.
 */
export function varyMoment(playlist, momentId, { groupings = null, swatches = null, layers = null, seed = 0, hue = null } = {}) {
  const list = Array.isArray(playlist) ? playlist : [];
  const index = list.findIndex(entry => entry?.id === momentId);
  const entry = list[index];
  if (!entry || entry.type !== 'comp') return playlist;
  const own = layers || compPlayerLayers(groupings, entry.groupingId, entry.columnId || null);
  const options = swatches || Object.keys(groupings?.swatches || {}).map(id => ({ id, colours: [] }));
  const random = seededRandom(seed * 11 + 5);
  const changes = makeChanges({ layers: own, swatches: options, hue: hue ?? hueOfColours(options[0]?.colours) ?? 0, dwellSeconds: entry.dwellSeconds || 30, random, count: between(random, 2, 3) });
  if (!changes.length) return playlist;
  return list.map((item, i) => (i === index ? { ...item, changes } : item));
}
