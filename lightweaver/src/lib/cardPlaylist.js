import { DEFAULT_CARD_PATTERN_BANK } from './cardRuntimeContract.js';
import { CARD_PATTERN_BANK } from './cardPatternBank.js';
import { CARD_LEGACY_TABLE_LIMITS, assertCardTableCapacity } from './cardHardwareContract.js';
import { WHOLE_PIECE, groupingLines, uncoveredGrouping, normalizeGroupings, swatchOf } from './groupings.js';
import { brightnessLevelAt, speedRateAt } from './timeline.js';

export const CARD_PLAYLIST_LIMIT = CARD_LEGACY_TABLE_LIMITS.looks;

// The card firmware's timed-playlist entry cap — distinct from CARD_PLAYLIST_LIMIT
// above, which bounds the dial's pattern-cycle list. F2 (the firmware lane
// building this same contract) adds `maxPlaylistEntries` to
// packages/lightweaver-contract/card-hardware.json; until that key exists on
// this base, 16 is hardcoded here and must be kept in step with it by hand.
export const CARD_PLAYLIST_ENTRY_LIMIT = CARD_LEGACY_TABLE_LIMITS.playlistEntries;

export const DEFAULT_PLAYLIST_DWELL_SECONDS = 30;
export const MIN_PLAYLIST_DWELL_SECONDS = 1;
export const MAX_PLAYLIST_DWELL_SECONDS = 3600;

export const DEFAULT_PLAYLIST_FADE_MS = 1500;
// A Moment added on the Timeline arrives with a slow blend; Moments already in a project keep what they have.
export const NEW_MOMENT_FADE = Object.freeze({ ms: 6000, kind: 'blend' });
export const MIN_PLAYLIST_FADE_MS = 0;
export const MAX_PLAYLIST_FADE_MS = 10000;
// What cards before the Timeline (capabilities.timeline) hold. The same number
// as MAX_PLAYLIST_FADE_MS; named separately so the two meanings can part.
export const LEGACY_MAX_PLAYLIST_FADE_MS = 10000;
// A Moment's own fade, a layer change's fade, and the playlist fade for a card
// that advertises `timeline` (docs/timeline.md, section 1).
export const MAX_TIMELINE_FADE_MS = 60000;
export const TIMELINE_FADE_KINDS = Object.freeze(['blend', 'wipe', 'dissolve', 'dark', 'cut']);
// A layer change mixes as one of these (blend is the absence of a kind).
export const TIMELINE_CHANGE_KINDS = Object.freeze(['blend', 'wipe', 'dissolve']);
// Wipe directions; forward is the absence of a dir.
export const TIMELINE_WIPE_DIRS = Object.freeze(['forward', 'back', 'out', 'in']);
export const TIMELINE_END_CHOICES = Object.freeze(['repeat', 'shuffle', 'hold']);
export const MAX_MOMENT_CHANGES = 24;
export const MAX_MOMENT_BRIGHTNESS_POINTS = 16;
export const MIN_MOMENT_BRIGHTNESS = 5;
// The speed line: at most 16 points, rate in whole percent.
export const MAX_MOMENT_SPEED_POINTS = 16;
export const MIN_MOMENT_SPEED = 25;
export const MAX_MOMENT_SPEED = 400;
export const MAX_MOMENT_BRIGHTNESS = 100;

const PATTERN_BY_ID = new Map(CARD_PATTERN_BANK.map(pattern => [pattern.id, pattern]));

function clampDwellSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PLAYLIST_DWELL_SECONDS;
  return Math.max(MIN_PLAYLIST_DWELL_SECONDS, Math.min(MAX_PLAYLIST_DWELL_SECONDS, Math.round(n)));
}

function clampFadeMs(value, max = LEGACY_MAX_PLAYLIST_FADE_MS) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PLAYLIST_FADE_MS;
  return Math.max(MIN_PLAYLIST_FADE_MS, Math.min(max, Math.round(n)));
}

// The playlist-wide "played on the card" settings (fadeMs, enabled) live
// beside the per-entry array, not inside it — a bare array has nowhere to
// carry them that survives JSON round-tripping. They are stored at
// `standaloneController.controls.playlist` (see lw-playlist.jsx): `controls`
// is spread through untouched by defaultStandaloneController's overrides
// merge (projectModel.js), so an extra key there — unlike a bare top-level
// `standaloneController` field — round-trips through save/load without
// projectModel.js needing to know its shape.
//
// `end` (what happens after the last Moment) is stored only when it is
// 'shuffle' or 'hold'; 'repeat' is the absence of the key, so a project that
// never chose one serialises exactly as before. A fade above 10000 ms is kept
// only when the caller says the card holds it (`maxFadeMs`, raised to
// MAX_TIMELINE_FADE_MS for a card that advertises `timeline`); everyone else
// still gets the old ceiling.
export function normalizePlaylistTiming(raw = {}, { maxFadeMs = LEGACY_MAX_PLAYLIST_FADE_MS } = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: source.enabled === true,
    fadeMs: clampFadeMs(source.fadeMs, Math.min(maxFadeMs, MAX_TIMELINE_FADE_MS)),
    ...(source.end === 'shuffle' || source.end === 'hold' ? { end: source.end } : {}),
  };
}

// ---------------------------------------------------------------------------
// Moments: the optional fields an entry gains for the Timeline
// (docs/timeline.md, section 1). Every field is absent unless the owner set it.
// ---------------------------------------------------------------------------

const wholeBetween = (value, min, max, fallback) => {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
};

// The wipe direction kept on the wire: only a wipe that is not forward has one.
const wipeDir = (kind, dir) => (kind === 'wipe' && ['back', 'out', 'in'].includes(dir) ? { dir } : {});

// { ms, kind, dir? } or null. A cut is always 0 ms; only a wipe holds a dir, and
// only when it is not forward.
export function normalizeMomentFade(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const kind = TIMELINE_FADE_KINDS.includes(raw.kind) ? raw.kind : 'blend';
  if (raw.ms === undefined || raw.ms === null || raw.ms === '' || !Number.isFinite(Number(raw.ms))) return null;
  return { ms: kind === 'cut' ? 0 : wholeBetween(raw.ms, 0, MAX_TIMELINE_FADE_MS, 0), kind, ...wipeDir(kind, raw.dir) };
}

// The player layers (the lines a layer change can name) of one arrangement, as
// a Set of layer ids; null when the arrangements are not known.
function playerLayerIdsOf(groupings, groupingId) {
  if (!groupings || typeof groupings !== 'object') return null;
  const state = normalizeGroupings(groupings);
  const grouping = state.groupings?.find(item => item.id === groupingId) || state.groupings?.[0];
  if (!grouping) return new Set();
  // A layer waiting under a group, or under the whole-piece pattern, keeps its changes.
  return new Set([grouping, uncoveredGrouping(grouping)].flatMap(view => groupingLines(view).players.map(({ layer }) => layer.id))
    .concat(grouping.whole ? [WHOLE_PIECE] : []));
}

// Changes: sorted by `at` (then array order), one per layer per `at` (the later
// wins), unknown layers and swatches dropped when the arrangements are known,
// ids unique inside the Moment (c1, c2, ...), at most 24.
export function normalizeMomentChanges(raw, { dwellSeconds = MAX_PLAYLIST_DWELL_SECONDS, groupings = null, groupingId = null } = {}) {
  if (!Array.isArray(raw)) return [];
  const known = groupings ? playerLayerIdsOf(groupings, groupingId) : null;
  const state = groupings ? normalizeGroupings(groupings) : null;
  const maxAt = dwellSeconds * 10;
  const staged = [];
  raw.forEach((item, order) => {
    if (!item || typeof item !== 'object') return;
    const layerId = typeof item.layerId === 'string' ? item.layerId.trim() : '';
    const swatchId = typeof item.swatchId === 'string' ? item.swatchId.trim() : '';
    if (!layerId || !swatchId) return;
    if (known && !known.has(layerId)) return;
    if (state && !swatchOf(state, swatchId)) return;
    staged.push({
      order,
      id: typeof item.id === 'string' ? item.id.trim() : '',
      at: wholeBetween(item.at, 0, maxAt, 0),
      layerId,
      swatchId,
      // A change with no fade of its own eases in like a Moment's default fade.
      fadeMs: wholeBetween(item.fadeMs, 0, MAX_TIMELINE_FADE_MS, DEFAULT_PLAYLIST_FADE_MS),
      ...(item.kind === 'wipe' || item.kind === 'dissolve' ? { kind: item.kind } : {}),
      ...wipeDir(item.kind, item.dir),
    });
  });
  staged.sort((a, b) => a.at - b.at || a.order - b.order);
  // Two changes for one layer at one `at` keep the later one.
  const kept = staged.filter((item, index) => !staged.some((other, otherIndex) => (
    otherIndex > index && other.layerId === item.layerId && other.at === item.at
  )));
  const limited = kept.slice(0, MAX_MOMENT_CHANGES);
  const used = new Set();
  const named = limited.map(item => {
    if (item.id && !used.has(item.id)) { used.add(item.id); return item; }
    return { ...item, id: '' };
  });
  let next = 1;
  return named.map(({ order, ...item }) => {
    if (item.id) return item;
    while (used.has(`c${next}`)) next += 1;
    const id = `c${next}`;
    used.add(id);
    return { ...item, id };
  });
}

// Brightness points: sorted by `at`, one per `at` (the later wins), at most 16.
export function normalizeMomentBrightness(raw, { dwellSeconds = MAX_PLAYLIST_DWELL_SECONDS } = {}) {
  if (!Array.isArray(raw)) return [];
  const maxAt = dwellSeconds * 10;
  const staged = [];
  raw.forEach((item, order) => {
    if (!item || typeof item !== 'object') return;
    if (item.level === undefined || item.level === null || item.level === '' || !Number.isFinite(Number(item.level))) return;
    staged.push({ order, at: wholeBetween(item.at, 0, maxAt, 0), level: wholeBetween(item.level, MIN_MOMENT_BRIGHTNESS, MAX_MOMENT_BRIGHTNESS, MAX_MOMENT_BRIGHTNESS) });
  });
  staged.sort((a, b) => a.at - b.at || a.order - b.order);
  return staged
    .filter((item, index) => !staged.some((other, otherIndex) => otherIndex > index && other.at === item.at))
    .slice(0, MAX_MOMENT_BRIGHTNESS_POINTS)
    .map(({ order, ...point }) => point);
}

// Speed points: sorted by `at`, one per `at` (the later wins), at most 16,
// rate 25..400 percent. A line of one point at 100 is still a line.
export function normalizeMomentSpeed(raw, { dwellSeconds = MAX_PLAYLIST_DWELL_SECONDS } = {}) {
  if (!Array.isArray(raw)) return [];
  const maxAt = dwellSeconds * 10;
  const staged = [];
  raw.forEach((item, order) => {
    if (!item || typeof item !== 'object') return;
    if (item.rate === undefined || item.rate === null || item.rate === '' || !Number.isFinite(Number(item.rate))) return;
    staged.push({ order, at: wholeBetween(item.at, 0, maxAt, 0), rate: wholeBetween(item.rate, MIN_MOMENT_SPEED, MAX_MOMENT_SPEED, 100) });
  });
  staged.sort((a, b) => a.at - b.at || a.order - b.order);
  return staged
    .filter((item, index) => !staged.some((other, otherIndex) => otherIndex > index && other.at === item.at))
    .slice(0, MAX_MOMENT_SPEED_POINTS)
    .map(({ order, ...point }) => point);
}

function momentFields(item, { isComp, dwellSeconds, groupings }) {
  const fade = normalizeMomentFade(item.fade);
  const changes = isComp ? normalizeMomentChanges(item.changes, { dwellSeconds, groupings, groupingId: item.groupingId }) : [];
  const brightness = normalizeMomentBrightness(item.brightness, { dwellSeconds });
  const speed = normalizeMomentSpeed(item.speed, { dwellSeconds });
  return {
    ...(fade ? { fade } : {}),
    ...(changes.length ? { changes } : {}),
    ...(brightness.length ? { brightness } : {}),
    ...(speed.length ? { speed } : {}),
  };
}

export function normalizeCardPlaylist(playlist = [], {
  savedLooks = [],
  sequenceAssets = [],
  fallbackPatternIds = [],
  allowEmpty = false,
  // The ids of the arrangements that exist. A comp entry names one; when this
  // is given, a comp whose arrangement is gone is dropped. Left out, comps are
  // kept as they are (callers that cannot see the arrangements).
  groupingIds = null,
  // The project's `layout.groupings` state. When given, a layer change whose
  // layer or swatch no longer exists is dropped; without it changes are kept.
  groupings = null,
} = {}) {
  const knownGroupingIds = Array.isArray(groupingIds) ? new Set(groupingIds) : null;
  const savedLookById = new Map((Array.isArray(savedLooks) ? savedLooks : [])
    .filter(Boolean)
    .map(look => [sanitizeId(look.id), look]));
  const sequenceAssetById = new Map((Array.isArray(sequenceAssets) ? sequenceAssets : [])
    .filter(asset => asset?.mediaRef?.sha256 === asset?.manifest?.lwseqSha256)
    .map(asset => [sanitizeId(asset.id), asset]));
  const input = Array.isArray(playlist) ? playlist : [];
  const normalized = [];
  const usedIds = new Set();

  const pushPattern = (item = {}, index = normalized.length) => {
    const patternId = sanitizeId(item.patternId || item.pattern || item.preset || item.id);
    const pattern = PATTERN_BY_ID.get(patternId);
    if (!pattern) return;
    const requestedId = sanitizeId(item.id || patternId);
    normalized.push({
      id: uniqueId(requestedId || patternId, usedIds),
      type: 'pattern',
      patternId,
      label: String(item.label || pattern.label || titleFromId(patternId)),
      enabled: item.enabled !== false,
      dwellSeconds: clampDwellSeconds(item.dwellSeconds),
      createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : index,
      ...groupingIdField(item.groupingId),
      ...tuningField(item.tuning),
      ...momentFields(item, { isComp: false, dwellSeconds: clampDwellSeconds(item.dwellSeconds), groupings }),
    });
  };

  const pushCombo = (item = {}, index = normalized.length) => {
    const lookId = sanitizeId(item.lookId || item.comboId || item.id);
    const savedLook = savedLookById.get(lookId);
    if (!savedLook) return;
    const requestedId = sanitizeId(item.id || `combo-${lookId}`);
    const baseId = requestedId === lookId ? `combo-${lookId}` : requestedId;
    normalized.push({
      id: uniqueId(baseId, usedIds),
      type: 'combo',
      lookId,
      label: String(item.label || savedLook.label || titleFromId(lookId)),
      enabled: item.enabled !== false,
      dwellSeconds: clampDwellSeconds(item.dwellSeconds),
      createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : index,
      ...groupingIdField(item.groupingId),
      ...tuningField(item.tuning),
      ...momentFields(item, { isComp: false, dwellSeconds: clampDwellSeconds(item.dwellSeconds), groupings }),
    });
  };

  const pushSequence = (item = {}, index = normalized.length) => {
    const sequenceAssetId = sanitizeId(item.sequenceAssetId || item.id);
    const asset = sequenceAssetById.get(sequenceAssetId);
    if (!asset) return;
    normalized.push({
      id: uniqueId(sanitizeId(item.id || sequenceAssetId), usedIds),
      type: 'sequence', sequenceAssetId,
      label: String(item.label || asset.label || titleFromId(sequenceAssetId)),
      enabled: item.enabled !== false,
      dwellSeconds: clampDwellSeconds(item.dwellSeconds),
      createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : index,
      ...groupingIdField(item.groupingId),
      ...tuningField(item.tuning),
      ...momentFields(item, { isComp: false, dwellSeconds: clampDwellSeconds(item.dwellSeconds), groupings }),
    });
  };

  // A comp plays an arrangement, by reference: the entry holds only the id, so
  // a change to the arrangement is a change to the comp.
  const pushComp = (item = {}, index = normalized.length) => {
    const groupingId = item.groupingId;
    if (!isValidPlaylistGroupingId(groupingId)) return;
    if (knownGroupingIds && !knownGroupingIds.has(groupingId)) return;
    normalized.push({
      id: uniqueId(sanitizeId(item.id) || `comp-${sanitizeId(groupingId)}`, usedIds),
      type: 'comp',
      groupingId,
      // The comp (column) of the arrangement this entry plays; absent means its first.
      ...(typeof item.columnId === 'string' && item.columnId.trim() ? { columnId: item.columnId.trim() } : {}),
      label: String(item.label || titleFromId(sanitizeId(groupingId))),
      enabled: item.enabled !== false,
      dwellSeconds: clampDwellSeconds(item.dwellSeconds),
      createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : index,
      ...tuningField(item.tuning),
      ...momentFields(item, { isComp: true, dwellSeconds: clampDwellSeconds(item.dwellSeconds), groupings }),
    });
  };

  input.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    if (item.type === 'comp') { pushComp(item, index); return; }
    if (item.type === 'sequence' || item.sequenceAssetId) { pushSequence(item, index); return; }
    if (item.type === 'combo' || item.lookId || item.comboId) {
      pushCombo(item, index);
      return;
    }
    pushPattern(item, index);
  });

  if (!normalized.length) {
    const fallbackIds = uniqueStrings(fallbackPatternIds).length
      ? uniqueStrings(fallbackPatternIds)
      : allowEmpty ? [] : DEFAULT_CARD_PATTERN_BANK.map(pattern => pattern.id);
    fallbackIds.forEach((patternId, index) => pushPattern({ patternId }, index));
  }

  return normalized;
}

export function playlistFromPatternCycleIds(patternCycleIds = [], {
  startupPatternId = '',
} = {}) {
  return normalizeCardPlaylist([], {
    fallbackPatternIds: [
      startupPatternId,
      ...(Array.isArray(patternCycleIds) ? patternCycleIds : []),
    ].filter(Boolean),
  });
}

export function isDefaultPatternCycle(ids = []) {
  const normalized = uniqueStrings(ids);
  const defaults = DEFAULT_CARD_PATTERN_BANK.map(pattern => pattern.id);
  return normalized.length === defaults.length && normalized.every((id, index) => id === defaults[index]);
}

export function isImplicitDefaultPatternPlaylist(playlist = []) {
  const input = Array.isArray(playlist) ? playlist : [];
  const defaults = DEFAULT_CARD_PATTERN_BANK.map(pattern => pattern.id);
  if (input.length !== defaults.length) return false;
  return input.every((item, index) => {
    const patternId = sanitizeId(item?.patternId || item?.pattern || item?.preset || item?.id);
    const createdAt = Number(item?.createdAt);
    const defaultCreatedAt = !Number.isFinite(createdAt) || createdAt === index;
    return patternId === defaults[index] &&
      (!item?.type || item.type === 'pattern') &&
      item?.enabled !== false &&
      defaultCreatedAt;
  });
}

export function deriveLegacyPatternCycleIds(playlist = []) {
  return uniqueStrings((Array.isArray(playlist) ? playlist : [])
    .filter(item => item?.type === 'pattern' && item.enabled !== false)
    .map(item => item.patternId));
}

export function derivePlaylistLookIds(playlist = []) {
  return uniqueStrings((Array.isArray(playlist) ? playlist : [])
    .filter(item => item?.enabled !== false)
    .map(item => item.id));
}

// The card-facing timed-playlist contract block:
//   { enabled, fadeMs, entries: [{ patternId, dwellSeconds }] }
// `entries[].patternId` is derived the same way derivePlaylistLookIds already
// derives the dial's patternCycleIds — each entry's own `id`, which is the
// installed look id a combo entry produces or the built-in pattern id a
// pattern entry names. Only enabled entries reach the card, in playlist
// order. Active timed playback refuses more than 16 entries; a disabled timed
// playlist may retain the manual bank of up to 32 installed looks.
export function buildCardPlaylistConfig(playlist = [], savedLooks = [], timing = {}, sequenceAssets = [], tableLimits = null, { timeline = false } = {}) {
  const { enabled, fadeMs: timingFadeMs } = normalizePlaylistTiming(timing, { maxFadeMs: timeline ? MAX_TIMELINE_FADE_MS : LEGACY_MAX_PLAYLIST_FADE_MS });
  const normalized = normalizeCardPlaylist(playlist, { savedLooks, sequenceAssets, allowEmpty: true });
  const activeCount = normalized.filter(item => item.enabled !== false).length;
  if (tableLimits) {
    assertCardTableCapacity({ looks: activeCount, playlistEntries: enabled ? activeCount : 0 }, tableLimits);
  } else if (activeCount > CARD_PLAYLIST_LIMIT) throw new RangeError(`The card supports ${CARD_PLAYLIST_LIMIT} installed looks. Remove entries before installation.`);
  else if (enabled && activeCount > CARD_PLAYLIST_ENTRY_LIMIT) throw new RangeError(`The timeline supports ${CARD_PLAYLIST_ENTRY_LIMIT} entries. Remove entries before installation.`);
  const active = normalized.filter(item => item.enabled !== false);
  const entries = active.map(item => ({
    patternId: item.id,
    dwellSeconds: clampDwellSeconds(item.dwellSeconds),
  }));
  // A card without the Timeline has one fade for the whole playlist, so it
  // gets the first Moment's (docs/timeline.md, section 5), never above the
  // old 10 second ceiling. A Moment that never set its own changes nothing.
  const fadeMs = timeline || !active[0]?.fade
    ? timingFadeMs
    : Math.min(LEGACY_MAX_PLAYLIST_FADE_MS, active[0].fade.ms);
  return { enabled, fadeMs, entries };
}

// ---------------------------------------------------------------------------
// Moment edits. Each takes a playlist array and returns a new one; the entry it
// changes is normalised again, so a Moment can never be left holding a change
// past its length. An unknown id hands back the very same array.
// ---------------------------------------------------------------------------

const MOMENT_KEYS = ['fade', 'changes', 'brightness', 'speed'];

function rebuildMoment(entry) {
  const { fade, changes, brightness, speed, ...rest } = entry;
  return {
    ...rest,
    ...momentFields(entry, {
      isComp: entry.type === 'comp',
      dwellSeconds: clampDwellSeconds(entry.dwellSeconds),
      groupings: null,
    }),
  };
}

function editMoment(playlist, id, edit) {
  const list = Array.isArray(playlist) ? playlist : [];
  const at = list.findIndex(entry => entry?.id === id);
  if (at < 0) return playlist;
  const next = edit(list[at]);
  if (!next) return playlist;
  const copy = list.slice();
  copy[at] = rebuildMoment(next);
  return copy;
}

const withoutMomentKeys = entry => Object.fromEntries(Object.entries(entry).filter(([key]) => !MOMENT_KEYS.includes(key)));

/** Set a Moment's own fade ({ ms, kind }); null or an invalid fade removes it. */
export function setMomentFade(playlist, id, fade) {
  return editMoment(playlist, id, entry => {
    const clean = normalizeMomentFade(fade);
    if (clean) return { ...entry, fade: clean };
    const { fade: _gone, ...rest } = entry;
    return rest;
  });
}

/** Set a Moment's length in whole seconds (1..3600). Changes and points past the new end move to it. */
export function setMomentLength(playlist, id, seconds) {
  return editMoment(playlist, id, entry => ({ ...entry, dwellSeconds: clampDwellSeconds(seconds) }));
}

export function renameMoment(playlist, id, label) {
  const text = String(label ?? '').trim();
  if (!text) return playlist;
  return editMoment(playlist, id, entry => (entry.label === text ? null : { ...entry, label: text }));
}

/** Add a layer change ({ at, layerId, swatchId, fadeMs }) to a comp Moment. */
export function addMomentChange(playlist, id, change) {
  return editMoment(playlist, id, entry => (entry.type !== 'comp' ? null : {
    ...entry,
    changes: [...(Array.isArray(entry.changes) ? entry.changes : []), { ...change, id: '' }],
  }));
}

export function updateMomentChange(playlist, id, changeId, patch = {}) {
  return editMoment(playlist, id, entry => {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    if (!changes.some(change => change.id === changeId)) return null;
    return { ...entry, changes: changes.map(change => (change.id === changeId ? { ...change, ...patch, id: changeId } : change)) };
  });
}

export function removeMomentChange(playlist, id, changeId) {
  return editMoment(playlist, id, entry => {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    if (!changes.some(change => change.id === changeId)) return null;
    return { ...entry, changes: changes.filter(change => change.id !== changeId) };
  });
}

/** Replace a Moment's brightness line ([{ at, level }], `at` in tenths of a second). An empty list removes it. */
export function setMomentBrightnessPoints(playlist, id, points) {
  return editMoment(playlist, id, entry => ({ ...entry, brightness: Array.isArray(points) ? points : [] }));
}

/** Replace a Moment's speed line ([{ at, rate }], `at` in tenths of a second, `rate` in percent). An empty list removes it. */
export function setMomentSpeedPoints(playlist, id, points) {
  return editMoment(playlist, id, entry => ({ ...entry, speed: Array.isArray(points) ? points : [] }));
}

function freshMomentId(playlist, base) {
  const used = new Set(playlist.map(entry => entry?.id));
  const stem = sanitizeId(base) || 'moment';
  let n = 2;
  while (used.has(`${stem}-${n}`)) n += 1;
  return `${stem}-${n}`;
}

/** A copy of a Moment, placed right after it, with its own id. */
export function duplicateMoment(playlist, id) {
  const list = Array.isArray(playlist) ? playlist : [];
  const at = list.findIndex(entry => entry?.id === id);
  if (at < 0) return playlist;
  const copy = structuredClone(list[at]);
  copy.id = freshMomentId(list, id);
  return [...list.slice(0, at + 1), copy, ...list.slice(at + 1)];
}

/**
 * Cut a Moment in two at `atSeconds` (whole seconds from its start, 1..length-1;
 * anything else returns the playlist unchanged). Both halves play the same
 * source. The second half starts as the first ends, so it carries no fade of
 * its own (a cut, which for the same comp shows nothing), starts with a
 * change at 0 for every layer that had changed by then, and has the later
 * changes shifted. The brightness line is cut with an interpolated point at
 * the join, so the level does not jump.
 */
export function splitMoment(playlist, id, atSeconds) {
  const list = Array.isArray(playlist) ? playlist : [];
  const at = list.findIndex(entry => entry?.id === id);
  if (at < 0) return playlist;
  const entry = rebuildMoment(list[at]);
  const length = clampDwellSeconds(entry.dwellSeconds);
  const split = Math.round(Number(atSeconds));
  if (!Number.isFinite(split) || split < 1 || split >= length) return playlist;
  const cutTenths = split * 10;

  const changes = entry.changes || [];
  const reached = new Map();
  for (const change of changes) if (change.at <= cutTenths) reached.set(change.layerId, change);
  const firstChanges = changes.filter(change => change.at < cutTenths);
  const secondChanges = [
    ...[...reached.values()].map(change => ({ at: 0, layerId: change.layerId, swatchId: change.swatchId, fadeMs: change.at === cutTenths ? change.fadeMs : 0, ...(change.at === cutTenths && change.kind ? { kind: change.kind } : {}), ...(change.at === cutTenths && change.dir ? { dir: change.dir } : {}) })),
    ...changes.filter(change => change.at > cutTenths).map(change => ({ ...change, at: change.at - cutTenths })),
  ].map(change => ({ ...change, id: '' }));

  const points = entry.brightness || [];
  const level = points.length ? brightnessLevelAt(points.map(point => ({ atMs: point.at * 100, level: point.level })), cutTenths * 100) : null;
  const firstPoints = points.length ? [...points.filter(point => point.at < cutTenths), { at: cutTenths, level }] : [];
  const secondPoints = points.length ? [{ at: 0, level }, ...points.filter(point => point.at > cutTenths).map(point => ({ ...point, at: point.at - cutTenths }))] : [];

  // The speed line is cut the same way, so the pattern does not change pace at the join.
  const speedPoints = entry.speed || [];
  const rate = speedPoints.length ? speedRateAt(speedPoints.map(point => ({ atMs: point.at * 100, rate: point.rate })), cutTenths * 100) : null;
  const firstSpeed = speedPoints.length ? [...speedPoints.filter(point => point.at < cutTenths), { at: cutTenths, rate }] : [];
  const secondSpeed = speedPoints.length ? [{ at: 0, rate }, ...speedPoints.filter(point => point.at > cutTenths).map(point => ({ ...point, at: point.at - cutTenths }))] : [];

  const first = rebuildMoment({ ...withoutMomentKeys(entry), dwellSeconds: split, ...(entry.fade ? { fade: entry.fade } : {}), changes: firstChanges, brightness: firstPoints, speed: firstSpeed });
  const second = rebuildMoment({
    ...withoutMomentKeys(entry), id: freshMomentId(list, id), dwellSeconds: length - split,
    fade: { ms: 0, kind: 'cut' }, changes: secondChanges, brightness: secondPoints, speed: secondSpeed,
  });
  return [...list.slice(0, at), first, second, ...list.slice(at + 1)];
}

// Both the list shown on the Patterns tiles and the one written by a star
// click need the recording manifest. Without it every sequence is dropped.
export function patternPickerPlaylist(items, { savedLooks, groupingIds, sequenceAssets } = {}) {
  return normalizeCardPlaylist(isImplicitDefaultPatternPlaylist(items) ? [] : items, {
    savedLooks, groupingIds, sequenceAssets, allowEmpty: true,
  });
}

export function playlistContainsPattern(playlist = [], patternId = '') {
  const id = sanitizeId(patternId);
  return (Array.isArray(playlist) ? playlist : [])
    .some(item => item?.type === 'pattern' && item.patternId === id);
}

export function playlistContainsCombo(playlist = [], lookId = '') {
  const id = sanitizeId(lookId);
  return (Array.isArray(playlist) ? playlist : [])
    .some(item => item?.type === 'combo' && item.lookId === id);
}

export function playlistContainsComp(playlist = [], groupingId = '', columnId = null) {
  return (Array.isArray(playlist) ? playlist : [])
    .some(item => item?.type === 'comp' && item.groupingId === groupingId && (columnId == null || (item.columnId || null) === columnId));
}

// Does this entry play the comp `columnId` of `grouping`? An entry with no
// column, or with one that is gone, plays the first comp, as the card does.
// With no `columnId` any comp of the arrangement counts.
export function entryPlaysComp(entry, grouping, columnId = null) {
  if (entry?.type !== 'comp' || !grouping || entry.groupingId !== grouping.id) return false;
  const columns = Array.isArray(grouping.columns) ? grouping.columns : [];
  if (columnId == null || !columns.length) return true;
  const played = columns.some(column => column.id === entry.columnId) ? entry.columnId : columns[0].id;
  return played === columnId;
}

export function playlistContainsSequence(playlist = [], assetId = '') {
  const id = sanitizeId(assetId);
  return (Array.isArray(playlist) ? playlist : [])
    .some(item => item?.type === 'sequence' && item.sequenceAssetId === id);
}

export function playlistLabels(playlist = [], limit = 3) {
  return (Array.isArray(playlist) ? playlist : [])
    .filter(item => item?.enabled !== false)
    .slice(0, limit)
    .map(item => item.label || item.patternId || item.lookId || item.id);
}

export function makePatternPlaylistItem(patternId = '', { groupingId } = {}) {
  const id = sanitizeId(patternId);
  const pattern = PATTERN_BY_ID.get(id);
  if (!pattern) return null;
  return {
    id,
    type: 'pattern',
    patternId: id,
    label: pattern.label || titleFromId(id),
    enabled: true,
    dwellSeconds: DEFAULT_PLAYLIST_DWELL_SECONDS,
    createdAt: Date.now(),
    ...groupingIdField(groupingId),
  };
}

export function makeComboPlaylistItem(savedLook = {}, { groupingId } = {}) {
  const lookId = sanitizeId(savedLook.id);
  if (!lookId) return null;
  return {
    id: `combo-${lookId}`,
    type: 'combo',
    lookId,
    label: savedLook.label || titleFromId(lookId),
    enabled: true,
    dwellSeconds: DEFAULT_PLAYLIST_DWELL_SECONDS,
    createdAt: Date.now(),
    ...groupingIdField(groupingId),
  };
}

// A playlist entry that plays one arrangement, live. `grouping` is the
// arrangement record ({ id, name }); null when its id cannot be an entry's.
// With a `columnId` the entry plays that comp of the arrangement; its label is
// the comp's name and its id carries the column.
export function makeCompPlaylistItem(grouping = {}, columnId = null) {
  const groupingId = grouping?.id;
  if (!isValidPlaylistGroupingId(groupingId)) return null;
  const column = columnId ? (grouping.columns || []).find(item => item.id === columnId) : null;
  return {
    id: column ? `comp-${sanitizeId(groupingId)}-${sanitizeId(column.id)}` : `comp-${sanitizeId(groupingId)}`,
    type: 'comp',
    groupingId,
    ...(column ? { columnId: column.id } : {}),
    label: String((column && grouping.columns.length > 1 && column.name !== grouping.name ? `${grouping.name} ${column.name}`.trim() : grouping.name) || titleFromId(sanitizeId(groupingId))),
    enabled: true,
    dwellSeconds: DEFAULT_PLAYLIST_DWELL_SECONDS,
    createdAt: Date.now(),
  };
}

// The standalone controller with a comp for `grouping` added to (present) or
// taken out of (not present) its playlist. The untouched default patterns are
// not an authored playlist, so the first comp starts a new one. The dial cycle
// follows, as every playlist write does. Same object when nothing changes. With
// a `columnId` only that comp of the arrangement is added or taken out.
export function withCompInController(controller, grouping, present, { groupingIds = null, columnId = null } = {}) {
  const current = controller || {};
  const has = (Array.isArray(current.playlist) ? current.playlist : []).some(entry => entryPlaysComp(entry, grouping, columnId));
  if (Boolean(present) === has) return controller;
  const base = isImplicitDefaultPatternPlaylist(current.playlist) ? [] : (Array.isArray(current.playlist) ? current.playlist : []);
  const item = present ? makeCompPlaylistItem(grouping, columnId) : null;
  if (present && !item) return controller;
  const next = normalizeCardPlaylist(
    present ? [...base, item] : base.filter(entry => !entryPlaysComp(entry, grouping, columnId)),
    { allowEmpty: true, groupingIds, savedLooks: current.looks, sequenceAssets: current.sequenceAssets },
  );
  return {
    ...current,
    playlist: next,
    controls: {
      ...(current.controls || {}),
      encoder: { ...(current.controls?.encoder || {}), patternCycleIds: derivePlaylistLookIds(next) },
    },
  };
}

export function makeSequencePlaylistItem(asset = {}, { groupingId } = {}) {
  const sequenceAssetId = sanitizeId(asset.id);
  if (!sequenceAssetId || asset?.mediaRef?.sha256 !== asset?.manifest?.lwseqSha256) return null;
  return {
    id: sequenceAssetId, type: 'sequence', sequenceAssetId,
    label: asset.label || titleFromId(sequenceAssetId), enabled: true,
    dwellSeconds: DEFAULT_PLAYLIST_DWELL_SECONDS, createdAt: Date.now(),
    ...groupingIdField(groupingId),
  };
}

function uniqueStrings(values = []) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const id = sanitizeId(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function uniqueId(base = 'playlist-item', usedIds) {
  const cleanBase = sanitizeId(base) || 'playlist-item';
  let candidate = cleanBase;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${cleanBase}-${suffix++}`;
  }
  usedIds.add(candidate);
  return candidate;
}

// The arrangement an entry plays on. Absent unless the owner chose one, so a
// playlist that never used arrangements serialises exactly as it always did.
export const PLAYLIST_GROUPING_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export function isValidPlaylistGroupingId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 40 && PLAYLIST_GROUPING_ID_PATTERN.test(value);
}
function groupingIdField(value) {
  return isValidPlaylistGroupingId(value) ? { groupingId: value } : {};
}

// Per-entry tuning, applied on top of the look the entry plays. Absent unless
// the owner changed something, so an untuned playlist serialises exactly as it
// always did. `speed` multiplies the look's speed, `hueShift` (degrees) turns
// its colours, and `brightness` multiplies its brightness and can only lower it.
export const PLAYLIST_TUNING_LIMITS = Object.freeze({
  speedMin: 0.25, speedMax: 4, hueMin: -180, hueMax: 180, brightnessMin: 0.05, brightnessMax: 1,
});

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

// Returns a complete { speed, hueShift, brightness }, or null when it changes
// nothing (so callers drop the field).
export function normalizePlaylistTuning(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const limits = PLAYLIST_TUNING_LIMITS;
  const speed = Math.round(clampNumber(raw.speed, limits.speedMin, limits.speedMax, 1) * 100) / 100;
  const hueShift = Math.round(clampNumber(raw.hueShift, limits.hueMin, limits.hueMax, 0));
  const brightness = Math.round(clampNumber(raw.brightness, limits.brightnessMin, limits.brightnessMax, 1) * 100) / 100;
  if (speed === 1 && hueShift === 0 && brightness === 1) return null;
  return { speed, hueShift, brightness };
}

function tuningField(value) {
  const tuning = normalizePlaylistTuning(value);
  return tuning ? { tuning } : {};
}

function sanitizeId(value = '') {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function titleFromId(id = '') {
  return String(id || '')
    .split('-')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
