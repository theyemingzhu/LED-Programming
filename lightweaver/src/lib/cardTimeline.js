// The Timeline as the card receives it (docs/timeline.md, section 4), and the
// plain sentences a card without it is owed (section 5).
//
// The wire `playlist` block does not change. Everything a Moment adds rides in
// one root `timeline` key, keyed by the Moment's id (its look id, the entry's
// own id), so it follows a Moment when the keeper reorders on the phone:
//
//   { v: 1, end, fades: [{ id, ms, kind, dir? }], cues: [{ id, at, zone, fadeMs, kind?, dir?, look }],
//     bright: [{ id, at, level }], speed: [{ id, at, rate }] }
//
// `kind` on a fade is blend, wipe, dissolve, dark or cut; on a cue wipe or
// dissolve (absent is blend). `dir` (back, out, in) is present only for a wipe
// that is not forward. A speed point's `at` is in milliseconds.
//
// A layer change becomes a cue: the comp is compiled with that layer's swatch
// swapped in, and the zone look the compile gives that layer's zone is what the
// cue carries. That is the same compile the comp itself uses (compLookZones),
// so a cue can never disagree with what the arrangement would play.

import { compLookZones, zoneLooksFromZones } from './cardArrangement.js';
import { compNeedsRecording } from './compOverlayRecording.js';
import { normalizeGroupings, resolveGrouping } from './groupings.js';
import { columnView, setCellLook } from './compColumns.js';
import { sanitizeProjectId } from './projectIdentity.js';

export const CARD_TIMELINE_CUE_LIMIT = 96;
export const CARD_TIMELINE_POINT_LIMIT = 64;
export const CARD_TIMELINE_SPEED_LIMIT = 64;
const LEGACY_MAX_FADE_MS = 10000;

export const cardPlaysTimeline = capabilities => Number(capabilities?.timeline) >= 1;

// The same voice as the table refusals (cardHardwareContract.js): what the
// project uses, what the card holds, and nothing is sent.
function timelineRefusal(count, noun, holds) {
  const error = new RangeError(`This project uses ${count} ${noun}. This card holds ${holds} right now.`);
  error.reason = 'card-table-capacity';
  error.delivery = 'not-sent';
  error.capability = 'timeline';
  error.maximum = holds;
  return error;
}

// The id the arrangement compile gives a player layer's zone (cardArrangement.js
// idFor('layer', id)): `layer-<id>`, cut to 40 characters.
const layerZoneId = layerId => `layer-${sanitizeProjectId(layerId) || 'part'}`.slice(0, 40).replace(/-+$/, '');

const cueLookOf = zoneLook => {
  const { id, label, mirrorOf, mirrorFlip, react, ...look } = zoneLook;
  return Object.fromEntries(Object.entries(look).filter(([, value]) => value !== undefined));
};

/**
 * The root `timeline` object for a card, or undefined when the card does not
 * advertise `timeline` >= 1, the timed playlist is off, or there is nothing to
 * say (no per-Moment fades, cues, brightness or speed points, and the end is repeat).
 *
 * playlist       the normalised playlist (cardPlaylist.js), entry ids = look ids
 * timing         { enabled, end }
 * groupings      the project's layout.groupings
 * zones, compiled   the section zones and compileWiring result the comps compile from
 * native         cardNativeContext(...), so a comp that must be a recording gets no cues
 * zoneCapabilities  forwarded to compLookZones (the card's zone and range room)
 * limits         the card's reported limits ({ timelineCues, timelinePoints, timelineSpeedPoints })
 *
 * Throws a RangeError sentence when the cues or points are over the card's room.
 * A cue's look carries the zone's appearance only: a flow or an Explore
 * pattern does not ride in a cue (the cue compile is the one for a card that
 * plays neither), and a sound reaction is not carried.
 */
export function buildCardTimelineConfig({
  playlist = [], timing = {}, groupings = null, zones = [], compiled = null, native = null,
  zoneCapabilities, capabilities = null, limits = null,
} = {}) {
  if (!cardPlaysTimeline(capabilities) || timing?.enabled !== true) return undefined;
  const entries = (Array.isArray(playlist) ? playlist : []).filter(entry => entry && entry.enabled !== false);
  const end = timing.end === 'shuffle' || timing.end === 'hold' ? timing.end : 'repeat';
  const state = groupings && typeof groupings === 'object' ? normalizeGroupings(groupings) : null;

  const fades = entries.filter(entry => entry.fade).map(entry => ({
    id: entry.id, ms: entry.fade.kind === 'cut' ? 0 : entry.fade.ms, kind: entry.fade.kind,
    ...(entry.fade.kind === 'wipe' && entry.fade.dir && entry.fade.dir !== 'forward' ? { dir: entry.fade.dir } : {}),
  }));
  const speed = entries.flatMap(entry => (entry.speed || []).map(point => ({ id: entry.id, at: point.at * 100, rate: point.rate })));
  const bright = entries.flatMap(entry => (entry.brightness || []).map(point => ({ id: entry.id, at: point.at * 100, level: point.level })));

  const cues = [];
  const compiledLooks = new Map();
  const compile = (groupingId, columnId, layerId, swatchId) => {
    const key = `${groupingId}\u0000${columnId || ''}\u0000${layerId}\u0000${swatchId}`;
    if (!compiledLooks.has(key)) {
      // The change lands on the entry's own comp (column) of the arrangement.
      const changed = setCellLook(state, groupingId, columnId, layerId, { swatchId });
      const arranged = compLookZones({ groupings: changed, groupingId, columnId, zones, compiled, ...(zoneCapabilities ? { capabilities: zoneCapabilities } : {}) });
      const zoneId = layerZoneId(layerId);
      const found = arranged ? arranged.find(zone => zone.id === zoneId) : null;
      compiledLooks.set(key, found ? { zone: zoneId, look: cueLookOf(zoneLooksFromZones([found])[0]) } : null);
    }
    return compiledLooks.get(key);
  };
  for (const entry of entries) {
    if (entry.type !== 'comp' || !entry.changes?.length || !state) continue;
    const grouping = columnView(state, entry.groupingId, entry.columnId || null);
    if (!grouping || compNeedsRecording(resolveGrouping(state, grouping), native)) continue;
    for (const change of entry.changes) {
      const built = compile(entry.groupingId, entry.columnId || null, change.layerId, change.swatchId);
      if (built) {
        cues.push({
          id: entry.id, at: change.at * 100, zone: built.zone, fadeMs: change.fadeMs,
          ...(change.kind === 'wipe' || change.kind === 'dissolve' ? { kind: change.kind } : {}),
          ...(change.kind === 'wipe' && change.dir && change.dir !== 'forward' ? { dir: change.dir } : {}),
          look: built.look,
        });
      }
    }
  }

  const cueRoom = Number.isSafeInteger(limits?.timelineCues) && limits.timelineCues > 0 ? limits.timelineCues : CARD_TIMELINE_CUE_LIMIT;
  const pointRoom = Number.isSafeInteger(limits?.timelinePoints) && limits.timelinePoints > 0 ? limits.timelinePoints : CARD_TIMELINE_POINT_LIMIT;
  if (cues.length > cueRoom) throw timelineRefusal(cues.length, cues.length === 1 ? 'layer change' : 'layer changes', cueRoom);
  const speedRoom = Number.isSafeInteger(limits?.timelineSpeedPoints) && limits.timelineSpeedPoints > 0 ? limits.timelineSpeedPoints : CARD_TIMELINE_SPEED_LIMIT;
  if (speed.length > speedRoom) throw timelineRefusal(speed.length, speed.length === 1 ? 'speed point' : 'speed points', speedRoom);
  if (bright.length > pointRoom) throw timelineRefusal(bright.length, bright.length === 1 ? 'brightness point' : 'brightness points', pointRoom);

  if (!fades.length && !cues.length && !bright.length && !speed.length && end === 'repeat') return undefined;
  return {
    v: 1,
    end,
    ...(fades.length ? { fades } : {}),
    ...(cues.length ? { cues } : {}),
    ...(bright.length ? { bright } : {}),
    ...(speed.length ? { speed } : {}),
  };
}

const joinNames = names => (names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const nameOf = entry => String(entry?.label || '').trim() || 'a Moment';
const upperFirst = text => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const seconds = ms => `${Math.round(ms / 100) / 10}`.replace(/\.0$/, '');

/**
 * What the owner should hear when Save to card sends something the Timeline
 * holds but the card cannot play yet: one plain sentence for each thing that
 * applies. A card that plays the Timeline (capabilities.timeline >= 1) only
 * hears about comps that play as a recording, whose layer changes cannot play.
 *
 * `recorded` is a list of entry ids that go to the card as recordings (pass
 * the ids of the comp entries that compNeedsRecording says are recordings).
 */
export function timelineCardSentences({ playlist = [], timing = {}, capabilities = null, recorded = [] } = {}) {
  const entries = (Array.isArray(playlist) ? playlist : []).filter(entry => entry && entry.enabled !== false);
  const sentences = [];
  const recordedIds = new Set(recorded);
  const stuck = entries.filter(entry => entry.changes?.length && recordedIds.has(entry.id));
  if (stuck.length) {
    const names = joinNames(stuck.map(nameOf));
    sentences.push(`The layer changes in ${names} cannot play, because ${stuck.length === 1 ? 'it plays' : 'they play'} as a recording.`);
  }
  if (cardPlaysTimeline(capabilities)) return sentences;

  const withChanges = entries.filter(entry => entry.changes?.length && !recordedIds.has(entry.id));
  if (withChanges.length) {
    sentences.push(`The layer changes in ${joinNames(withChanges.map(nameOf))} wait for the card update.`);
  }
  const withBrightness = entries.filter(entry => entry.brightness?.length);
  if (withBrightness.length) {
    sentences.push(`The brightness line in ${joinNames(withBrightness.map(nameOf))} waits for the card update.`);
  }
  // A Wipe or a Dissolve is a blend with a pattern to it; an older card plays
  // the blend. The speed line is not played at all.
  const withMix = entries.filter(entry => entry.fade?.kind === 'wipe' || entry.fade?.kind === 'dissolve');
  if (withMix.length) {
    sentences.push(`The Wipe or Dissolve in ${joinNames(withMix.map(nameOf))} plays as the card's ordinary fade until the card is updated.`);
  }
  const withSpeed = entries.filter(entry => entry.speed?.length);
  if (withSpeed.length) {
    sentences.push(`The speed line in ${joinNames(withSpeed.map(nameOf))} is not played until the card is updated.`);
  }
  // An older card has one blend for the whole playlist: the first Moment's.
  if (entries.length) {
    const plainKind = kind => (kind === 'wipe' || kind === 'dissolve' ? 'blend' : kind);
    const first = entries[0].fade ? { ...entries[0].fade, kind: plainKind(entries[0].fade.kind) } : { ms: timing?.fadeMs, kind: 'blend' };
    const firstMs = first.kind === 'cut' ? 0 : Number.isFinite(Number(first.ms)) ? Number(first.ms) : 1500;
    const fadesDiffer = entries.some(entry => entry.fade && (plainKind(entry.fade.kind) !== 'blend' || entry.fade.ms !== firstMs));
    const tooLong = firstMs > LEGACY_MAX_FADE_MS;
    if (fadesDiffer || first.kind !== 'blend' || tooLong) {
      sentences.push(`Each Moment's own fade waits for the card update. Until then every Moment uses the fade of the first one, up to ${seconds(LEGACY_MAX_FADE_MS)} seconds.`);
    }
  }
  if (timing?.end === 'shuffle' || timing?.end === 'hold') {
    sentences.push(`Choosing to ${timing.end === 'shuffle' ? 'shuffle' : 'hold on the last Moment'} at the end waits for the card update. Until then the Timeline repeats.`);
  }
  return sentences.map(upperFirst);
}
