// Plays a Layout arrangement (lib/groupings.js) on the card. Studio already
// compiled the wiring into card zones, one per strip (or per side or group);
// this turns the active arrangement into the zones the card plays instead, so
// the wall shows what the Layout preview shows. The card only plays them: every
// line, mirror and look is worked out here.
//
//   A PLAYER layer (a root layer, or a sublayer with its own look) is ONE
//   continuous zone: its ranges are its strips' pixels in listed order, so the
//   pattern runs from the first strip into the next, whatever GPIO each is on.
//   A strip with its own look is its own zone.
//   A MIRROR layer is a zone that copies its source layer's line, stretched to
//   its own length, first with first and last with last (the card's
//   lwMirrorSourceIndex is groupings.js mirrorSource). When one zone draws the
//   whole source line, the mirror names that zone. When several do (the source
//   has a sublayer or a strip with its own look), the line is sent as one more
//   zone marked `sourceOnly`: it draws nothing and only names the pixels to
//   read. That needs card capability `layerArrangements`.
//   A KALEIDOSCOPE group chains its strips into one line (neighbouring runs
//   joined) and cuts it into equal parts by LED count. Part 1 is a played zone
//   (`kal-<group>`); each other part is a mirror zone of it, flipped when the
//   Kaleidoscope reflects and the part is odd. A group uses one card part per
//   side. No firmware change: they are ordinary zones and mirrors.
//   Strips in no layer keep the zone they had, less any placed strip.
//
// Contract: docs/layout-layers-design.md, "How it plays on the card".
import { physicalStrips } from './stripTwins.js';
import { getCardPatternRuntimeId } from './cardPatternBank.js';
import { isBuiltPatternId, normalizeBuiltPattern, BUILT_ID_PREFIX } from './builtPattern.js';
import { builtRecipeFor } from './builtPatternRegistry.js';
import { flowIndexes, flowSampleCount } from './layerFlow.js';
import { playbackSourceIndices } from './wiringCompiler.js';
import { groupingLines, kaleidoscopeParts, playedGrouping, playsOwnLook, wholePlays, lookWithPattern, normalizeGroupings, resolveGrouping, resolvedActiveGrouping } from './groupings.js';
import { entryArrangementId, entryColumnId, entryGrouping } from './playlistArrangements.js';
import { columnView, viewKey } from './compColumns.js';
import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { CARD_LEGACY_TABLE_LIMITS } from './cardHardwareContract.js';
import { sanitizeProjectId } from './projectIdentity.js';

// The same id rule the card contract applies, so ids pass through unchanged.
const cardId = value => sanitizeProjectId(value) || 'part';

// The card's hue shift is -128..128; a swatch's is 0..255 of a full turn.
export function cardHueShift(value) {
  const n = Math.round(Number(value) || 0);
  const turn = ((n % 256) + 256) % 256;
  return turn > 128 ? turn - 256 : turn;
}

// Logical card pixels per strip, as ranges in the order the strip plays.
function stripRanges(compiled) {
  const byStrip = new Map();
  for (const zone of compiled?.zones || []) {
    for (const range of zone.ranges || []) {
      for (let offset = 0; offset < range.count; offset++) {
        const index = range.start + offset;
        const stripId = compiled.pixels?.[index]?.stripId;
        if (!stripId) continue;
        if (!byStrip.has(stripId)) byStrip.set(stripId, []);
        byStrip.get(stripId).push(index);
      }
    }
  }
  const out = new Map();
  for (const [stripId, indices] of byStrip) out.set(stripId, joinIndices(indices));
  return out;
}

function joinIndices(indices) {
  const ranges = [];
  for (const index of indices) {
    const last = ranges[ranges.length - 1];
    if (last && last.start + last.count === index) last.count += 1;
    else ranges.push({ start: index, count: 1 });
  }
  return ranges;
}

// One line through several strips: their ranges in order, neighbours joined.
function lineRanges(stripIds, rangesByStrip) {
  const ranges = [];
  for (const stripId of stripIds) {
    for (const range of rangesByStrip.get(stripId) || []) {
      const last = ranges[ranges.length - 1];
      if (last && last.start + last.count === range.start) last.count += range.count;
      else ranges.push({ ...range });
    }
  }
  return ranges;
}

// The LEDs `start` to `start + count` of a line given as ranges, as ranges.
export function sliceRanges(ranges, start, count) {
  const out = [];
  let at = 0;
  const end = start + count;
  for (const range of ranges) {
    const from = Math.max(start, at);
    const to = Math.min(end, at + range.count);
    if (to > from) {
      const piece = { start: range.start + (from - at), count: to - from };
      const last = out[out.length - 1];
      if (last && last.start + last.count === piece.start) last.count += piece.count;
      else out.push(piece);
    }
    at += range.count;
  }
  return out;
}

const sameRanges = (a, b) => a.length === b.length && a.every((range, i) => range.start === b[i].start && range.count === b[i].count);
const lengthOf = ranges => ranges.reduce((sum, range) => sum + range.count, 0);

const LOOK_KEYS = ['patternId', 'brightness', 'speed', 'hueShift', 'customHue', 'customSaturation', 'customBreathe',
  'breatheLowerPct', 'breatheUpperPct', 'breatheCycleSeconds', 'customDrift', 'react', 'evolve', 'palette'];
const lookFieldsOf = zone => Object.fromEntries(LOOK_KEYS.filter(key => zone?.[key] !== undefined).map(key => [key, zone[key]]));

// A pattern kept from Explore has no zone form on the card yet: a comp using
// one plays from a recording (compOverlayRecording.js). Where no recording is
// made, the zone gets this calm stand-in so the card never sees an unknown id.
export const BUILT_PATTERN_CARD_STAND_IN = 'aurora';

// ---------------------------------------------------------------------------
// Native Flow and Explore patterns (docs/native-flow-and-recipes.md).
//
// A card that reports `layerFlow` plays a layer's Flow itself: the zone names a
// `flows[]` entry { samples, map }, where `map` holds one byte per light of the
// zone, in the zone's light order, saying which of `samples` virtual samples
// that light takes. A card that reports `layerRecipes` plays an Explore pattern
// by id: the zone's patternId is `built:<hash>` and the recipe rides in
// `recipes[]`. Without either, nothing here runs and the config is unchanged.
//
// `native` is built once per save by cardNativeContext and passed down; null
// means the card has neither.
// ---------------------------------------------------------------------------
export const CARD_MAX_FLOWS = 16;
export const CARD_MAX_FLOW_BYTES = 4096;
export const CARD_MAX_RECIPES = 16;
export const CARD_MAX_RECIPE_ID_BYTES = 64;

export function cardNativeContext({ capabilities = null, strips = [], built = {}, compiled = null } = {}) {
  // A flow on a zone that also has a Kaleidoscope mapping is refused by the card.
  const flow = Number(capabilities?.layerFlow) >= 1 && !(compiled?.kaleidoscopeMappings?.length > 0);
  const recipes = Number(capabilities?.layerRecipes) >= 1;
  if (!flow && !recipes) return null;
  const recipeCache = new Map();
  let playback = null;
  return {
    flow,
    recipes,
    stripsById: new Map((physicalStrips(strips) || []).map(strip => [strip.id, strip])),
    playbackSource: () => (playback ||= playbackSourceIndices(compiled)),
    // The normalized recipe a `built:<hash>` id names, or null.
    recipe(id) {
      if (!recipes || !isBuiltPatternId(id)) return null;
      if (!recipeCache.has(id)) recipeCache.set(id, normalizeBuiltPattern(built?.[id.slice(BUILT_ID_PREFIX.length)] || builtRecipeFor(id)));
      return recipeCache.get(id);
    },
  };
}

const base64Of = bytes => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x2000) text += String.fromCharCode(...bytes.subarray(at, at + 0x2000));
  return btoa(text);
};

// The artwork position of every light a zone writes, in the zone's LIGHT ORDER:
// its ranges in listed order, each range from its first to its last logical
// index. Logical index j is what the card writes at position j of the zone; the
// card's output segments then carry it to a physical slot, and a reversed
// run sends logical j to the slot playbackSourceIndices[j]. The light that
// logical j therefore lights is compiled.pixels[playbackSourceIndices[j]]. The
// position is the strip's own LED position, as the Layout preview reads it
// (layerFlow.flowLightPositions), not the compiler's offset copy.
function zoneLightPositions(ranges, compiled, native) {
  const source = native.playbackSource();
  const out = [];
  for (const range of ranges) {
    for (let offset = 0; offset < range.count; offset++) {
      const pixel = compiled.pixels?.[source[range.start + offset]];
      const own = pixel ? native.stripsById.get(pixel.stripId)?.pixels?.[pixel.sourceLed] : null;
      out.push(own ? { x: Number(own.x) || 0, y: Number(own.y) || 0 } : { x: Number(pixel?.x) || 0, y: Number(pixel?.y) || 0 });
    }
  }
  return out;
}

// The flow of one played layer as the wire form, or null when it plays along
// the wire. `count` is the zone's light count (decoded map length).
function nativeFlowOf(layer, ranges, compiled, native) {
  if (!native?.flow || !layer?.flow) return null;
  const positions = zoneLightPositions(ranges, compiled, native);
  if (positions.length < 1) return null;
  const samples = flowSampleCount(positions.length);
  const map = Uint8Array.from(flowIndexes(layer.flow, positions, samples));
  return { samples, map: base64Of(map), count: map.length };
}

function withLook(base, look, native = null) {
  if (!look) return base;
  const full = lookWithPattern(look);
  return {
    ...base,
    patternId: isBuiltPatternId(full.patternId)
      ? (native?.recipe(full.patternId) ? full.patternId : BUILT_PATTERN_CARD_STAND_IN)
      : getCardPatternRuntimeId(full.patternId) || full.patternId,
    brightness: Number.isFinite(full.brightness) ? Math.max(0, Math.min(1, full.brightness)) : 1,
    speed: Number.isFinite(full.speed) ? full.speed : 1,
    hueShift: cardHueShift(full.hueShift),
    ...feelFieldsOf(full),
  };
}

// A swatch's feel reaches the zone as its breathe and drift fields, only when
// the look carries them, so a look without a feel compiles exactly as before.
// A sound reaction rides the same way, as its 11 card bytes in `react`; the
// save indexes those into the card's `reactions` table (indexReactions) or, for a
// card that does not play them, removes them.
const FEEL_KEYS = ['customBreathe', 'breatheLowerPct', 'breatheUpperPct', 'breatheCycleSeconds', 'customDrift', 'react', 'evolve', 'palette'];
const feelFieldsOf = look => Object.fromEntries(FEEL_KEYS.filter(key => look[key] !== undefined).map(key => [key, look[key]]));

export class CardArrangementError extends Error {
  constructor(message, code, over = 0) {
    super(message);
    this.over = over; // how many parts too many
    this.name = 'CardArrangementError';
    this.code = code;
  }
}

// Does this record ask the card for anything? Only an active arrangement with
// a layer, or a strip with its own look.
// The card holds one set of zones, so it plays one arrangement. When the
// playlist names arrangements, it is the one the first enabled entry plays on
// (what the card shows at power-on); otherwise the arrangement open in Layout.
export function cardArrangementOf(groupings, playlist = []) {
  if (!groupings || typeof groupings !== 'object') return null;
  const state = normalizeGroupings(groupings);
  const enabled = (Array.isArray(playlist) ? playlist : []).filter(entry => entry && entry.enabled !== false);
  if (enabled.some(entry => typeof entry.groupingId === 'string')) {
    // The entry's own comp (column) of that arrangement, resolved, so a
    // swatch's own speed, brightness and hue reach the card.
    const chosen = entryGrouping(enabled[0], state);
    if (chosen) return resolveGrouping(state, chosen);
  }
  return resolvedActiveGrouping(state);
}

// Does this one arrangement ask the card for anything?
export function groupingPlays(grouping) {
  if (!grouping) return false;
  return wholePlays(grouping) || Boolean(grouping.layers?.length) || Object.keys(grouping.stripLooks || {}).length > 0;
}

// The zones a COMP plays: the named arrangement's own zones, swatches resolved,
// exactly what Layout shows. A comp is a reference to the arrangement, so there
// is no copy to keep in step. Null when the arrangement or the wiring is
// missing. An arrangement that asks for nothing plays the plain section zones.
export function compLookZones({ groupings, groupingId, columnId = null, zones = [], compiled, capabilities = CARD_HARDWARE_CAPABILITIES, native = null } = {}) {
  if (!groupings || typeof groupings !== 'object' || !compiled?.ok) return null;
  const state = normalizeGroupings(groupings);
  const grouping = columnView(state, groupingId, columnId);
  if (!grouping) return null;
  const built = arrangementCardZonesForGrouping({ grouping: resolveGrouping(state, grouping), zones, compiled, capabilities, native });
  return built ? built.zones : zones;
}

export function arrangementPlays(groupings, playlist = []) {
  return groupingPlays(cardArrangementOf(groupings, playlist));
}

/**
 * zones: the runtime zones Studio would send without an arrangement (patterns
 * applied, sides mirrored). compiled: the compileWiring result they came from.
 * Returns { zones, sourceOnly } or null when there is no arrangement to play.
 */
export function arrangementCardZones({ groupings, zones = [], compiled, playlist = [], capabilities = CARD_HARDWARE_CAPABILITIES, native = null } = {}) {
  if (!arrangementPlays(groupings, playlist) || !compiled?.ok) return null;
  return arrangementCardZonesForGrouping({ grouping: cardArrangementOf(groupings, playlist), zones, compiled, capabilities, native });
}

// The same, for one named arrangement (a grouping, with its swatches resolved
// when it carries looks). Returns null when that arrangement asks for nothing.
export function arrangementCardZonesForGrouping({ grouping: stored, zones = [], compiled, capabilities = CARD_HARDWARE_CAPABILITIES, native = null } = {}) {
  if (!groupingPlays(stored) || !compiled?.ok) return null;
  const grouping = playedGrouping(stored, [...new Set((compiled.pixels || []).map(pixel => pixel?.stripId).filter(Boolean))]);
  const { players, mirrors, strips: ownStrips, kaleidoscopes } = groupingLines(grouping);
  const rangesByStrip = stripRanges(compiled);
  const zoneOfStrip = new Map();
  for (const zone of zones) {
    for (const range of zone.ranges || []) {
      const stripId = compiled.pixels?.[range.start]?.stripId;
      if (stripId && !zoneOfStrip.has(stripId)) zoneOfStrip.set(stripId, zone);
    }
  }
  const placed = new Set();
  const collect = layer => { for (const node of layer.children) { if (typeof node.stripId === 'string') placed.add(node.stripId); else collect(node); } };
  for (const layer of grouping.layers || []) collect(layer);
  for (const { stripId } of ownStrips) placed.add(stripId);
  for (const { stripIds } of kaleidoscopes) stripIds.forEach(stripId => placed.add(stripId));

  const taken = new Set();
  const idFor = (prefix, raw) => {
    const stem = `${prefix}-${cardId(raw)}`.slice(0, 40).replace(/-+$/, '');
    let id = stem;
    for (let n = 2; taken.has(id); n++) id = `${stem}-${n}`;
    taken.add(id);
    return id;
  };
  // Each card zone remembers where its look comes from, so a saved stack (a
  // look with one entry per old section) can be laid over the arrangement.
  const plan = new Map();
  // Strips that stay outside the arrangement: their zone, less placed strips.
  const kept = [];
  const intact = new Set();
  for (const zone of zones) {
    const indices = [];
    for (const range of zone.ranges || []) {
      for (let offset = 0; offset < range.count; offset++) {
        const index = range.start + offset;
        if (!placed.has(compiled.pixels?.[index]?.stripId)) indices.push(index);
      }
    }
    if (!indices.length) continue;
    const ranges = joinIndices(indices);
    taken.add(zone.id);
    const next = { ...zone, ranges };
    if (sameRanges(ranges, zone.ranges || [])) intact.add(zone.id);
    else if (!(zone.continuous === true && ranges.length > 1)) delete next.continuous;
    kept.push(next);
    plan.set(zone.id, { fromZoneId: zone.id, ownLook: false, kept: true });
  }
  // A kept zone's mirror survives only if its source kept every pixel.
  for (const zone of kept) {
    if (zone.mirrorOf && !intact.has(zone.mirrorOf)) {
      delete zone.mirrorOf;
      delete zone.mirrorFlip;
    }
  }

  const fromZoneOf = stripIds => stripIds.map(stripId => zoneOfStrip.get(stripId)).find(Boolean) || zones[0] || null;
  const played = [];
  for (const { layer, stripIds } of players) {
    const ranges = lineRanges(stripIds, rangesByStrip);
    if (!ranges.length) continue;
    const look = playsOwnLook(layer) ? layer.look : null;
    const from = fromZoneOf(stripIds);
    const flowDef = nativeFlowOf(layer, ranges, compiled, native);
    const zone = {
      ...withLook(lookFieldsOf(from), look, native),
      id: idFor('layer', layer.id),
      label: String(layer.name || 'Layer'),
      ...(ranges.length > 1 ? { continuous: true } : {}),
      ...(flowDef ? { flowDef } : {}),
      ranges,
    };
    played.push(zone);
    plan.set(zone.id, { fromZoneId: from?.id || '', ownLook: Boolean(look) });
  }
  for (const { stripId, look } of ownStrips) {
    const ranges = lineRanges([stripId], rangesByStrip);
    if (!ranges.length) continue;
    const from = zoneOfStrip.get(stripId) || null;
    const zone = {
      ...withLook(lookFieldsOf(from || zones[0]), look, native),
      id: idFor('own', stripId),
      label: String(from?.label || stripId),
      ...(ranges.length > 1 ? { continuous: true } : {}),
      ranges,
    };
    played.push(zone);
    plan.set(zone.id, { fromZoneId: from?.id || '', ownLook: true });
  }

  // Kaleidoscope groups: part 0 plays, the others mirror it.
  const kaleidoscopeMirrors = [];
  for (const { groupId, groupName, stripIds, sides, reflect, look } of kaleidoscopes) {
    const line = lineRanges(stripIds, rangesByStrip);
    const parts = kaleidoscopeParts(lengthOf(line), sides);
    if (!parts.length) continue;
    const from = fromZoneOf(stripIds);
    const head = sliceRanges(line, parts[0].start, parts[0].count);
    const headZone = {
      ...withLook(lookFieldsOf(from), look, native),
      id: idFor('kal', groupId),
      label: String(groupName || 'Kaleidoscope'),
      ...(head.length > 1 ? { continuous: true } : {}),
      ranges: head,
    };
    played.push(headZone);
    plan.set(headZone.id, { fromZoneId: from?.id || '', ownLook: Boolean(look) });
    parts.slice(1).forEach((part, at) => {
      const flip = reflect && (at + 1) % 2 === 1;
      const ranges = sliceRanges(line, part.start, part.count);
      const zone = {
        ...lookFieldsOf(from),
        id: idFor('kal', `${groupId}-${at + 2}`),
        label: `${groupName || 'Kaleidoscope'} ${at + 2}`,
        ...(ranges.length > 1 ? { continuous: true } : {}),
        mirrorOf: headZone.id,
        mirrorFlip: flip,
        ranges,
      };
      kaleidoscopeMirrors.push(zone);
      plan.set(zone.id, { fromZoneId: from?.id || '', ownLook: false, mirrorOf: headZone.id, mirrorFlip: flip });
    });
  }

  // Mirrors, each after any mirror whose strips sit in its source line, so
  // the card's one copy pass (in zone order) copies an already copied line.
  const pending = mirrors.map(entry => ({
    ...entry,
    ranges: lineRanges(entry.stripIds, rangesByStrip),
    sourceRanges: lineRanges(entry.sourceStripIds, rangesByStrip),
  })).filter(entry => lengthOf(entry.ranges) > 0 && lengthOf(entry.sourceRanges) > 0);
  const ordered = [];
  while (pending.length) {
    const ready = pending.findIndex(entry => !pending.some(other => other !== entry
      && other.stripIds.some(stripId => entry.sourceStripIds.includes(stripId))));
    ordered.push(...pending.splice(ready >= 0 ? ready : 0, 1));
  }
  const mirrorZones = [];
  const lineZones = [];
  for (const entry of ordered) {
    const id = idFor('layer', entry.layer.id);
    let sourceId = played.find(zone => sameRanges(zone.ranges, entry.sourceRanges))?.id;
    if (!sourceId) {
      sourceId = idFor('line', entry.source.id);
      lineZones.push({
        ...lookFieldsOf(played[0] || zones[0] || {}),
        id: sourceId,
        label: `${entry.source.name || 'Layer'} line`,
        sourceOnly: true,
        ranges: entry.sourceRanges,
      });
      plan.set(sourceId, { sourceOnly: true });
    }
    const from = fromZoneOf(entry.stripIds);
    mirrorZones.push({
      ...lookFieldsOf(from || {}),
      id,
      label: String(entry.layer.name || 'Layer'),
      ...(entry.ranges.length > 1 ? { continuous: true } : {}),
      mirrorOf: sourceId,
      mirrorFlip: entry.flip === true,
      ranges: entry.ranges,
    });
    plan.set(id, { fromZoneId: from?.id || '', ownLook: false, mirrorOf: sourceId, mirrorFlip: entry.flip === true });
  }

  const result = [...played, ...kept, ...mirrorZones, ...kaleidoscopeMirrors, ...lineZones];
  const tooLong = result.find(zone => zone.ranges.length > capabilities.maxRangesPerZone);
  if (tooLong) {
    throw new CardArrangementError(
      `${tooLong.label} crosses ${tooLong.ranges.length} separate runs of wiring, and one card part holds ${capabilities.maxRangesPerZone}. Wire its strips one after another, or split the layer.`,
      'arrangement-range-limit',
    );
  }
  if (result.length > capabilities.maxZones) {
    throw new CardArrangementError(
      `This arrangement needs ${result.length} parts on the card, and a card plays up to ${capabilities.maxZones}. Put more strips into layers, or choose a smaller arrangement.${kaleidoscopes.length ? ' Each group in a Kaleidoscope uses one card part per side.' : ''}`,
      'arrangement-zone-limit',
      result.length - capabilities.maxZones,
    );
  }
  const intactIds = intact;
  return {
    zones: result,
    sourceOnly: lineZones.length > 0,
    groupingId: grouping.id,
    // Lay a saved look's per-section entries (keyed by the old zone ids) over
    // the arrangement: a layer with its own look keeps it, every other part
    // takes the entry of the section its first strip came from, and mirrors
    // stay the arrangement's.
    lookZones(entries = []) {
      const byId = new Map(entries.map(entry => [entry.id, entry]));
      // A source-only line is listed too, so a mirror's source is in the look.
      return result.map(zone => {
        const step = plan.get(zone.id) || {};
        if (step.sourceOnly) return { id: zone.id, label: zone.label, ...lookFieldsOf(zone) };
        const entry = byId.get(step.fromZoneId);
        const fields = !step.ownLook && entry ? lookFieldsOf(entry) : lookFieldsOf(zone);
        const mirror = step.mirrorOf
          ? { mirrorOf: step.mirrorOf, mirrorFlip: step.mirrorFlip === true }
          : step.kept && entry?.mirrorOf && intactIds.has(entry.mirrorOf)
            ? { mirrorOf: entry.mirrorOf, mirrorFlip: entry.mirrorFlip === true }
            : {};
        return { id: zone.id, label: zone.label, ...mirror, ...fields };
      });
    },
  };
}

// A strip with reflection points is a Kaleidoscope mapping bound to ONE card
// part by zone id, and its spans must lie inside that part's ranges. An
// arrangement replaces the sections' zones, so the part a mapping was compiled
// against can be gone (the strip now plays in a layer). Re-aim each mapping at
// the part that draws its pixels: a continuous part folds the strip inside its
// run (card capability `sideReflections`), any other part folds it in place.
// A mapping whose part still holds its pixels is returned untouched; one that no
// single drawing part holds stops the save with a sentence.
export function retargetKaleidoscopeMappings(mappings, zones = []) {
  if (!Array.isArray(mappings) || !mappings.length) return mappings;
  const holds = (zone, spans) => spans.every(span => {
    for (let offset = 0; offset < span.count; offset++) {
      const pixel = span.start + offset;
      if (!(zone.ranges || []).some(range => pixel >= range.start && pixel < range.start + range.count)) return false;
    }
    return true;
  });
  const draws = zone => zone.sourceOnly !== true && !zone.mirrorOf;
  return mappings.map(mapping => {
    const spans = Array.isArray(mapping.spans) ? mapping.spans : [];
    const current = zones.find(zone => zone.id === mapping.zoneId);
    if (current && holds(current, spans)) return mapping;
    const target = zones.find(zone => draws(zone) && holds(zone, spans));
    if (!target) {
      throw new CardArrangementError(
        'A strip with reflection points has to play inside one card part. Keep it in one layer, or turn its reflection points off.',
        'arrangement-reflection-split',
      );
    }
    return { ...mapping, zoneId: target.id };
  });
}

// How the open arrangement fits on a card, for the Layers panel: the exact
// number of card parts it needs (the same zones a save would send, including
// strips in no layer, mirrors and source-only lines), and the first limit it
// breaks, if any. Never throws.
export function arrangementCardFit({ groupings, groupingId = null, compiled, capabilities = CARD_HARDWARE_CAPABILITIES } = {}) {
  const maxParts = capabilities.maxZones;
  const maxRanges = capabilities.maxRangesPerZone;
  if (!groupings || !compiled?.ok) return { parts: 0, maxParts, problem: null };
  const state = normalizeGroupings(groupings);
  const open = groupingId && state.groupings?.some(grouping => grouping.id === groupingId)
    ? { ...state, activeId: groupingId } : state;
  const sections = compiled.zones || [];
  let zones;
  try {
    const result = arrangementCardZones({
      groupings: open, zones: sections, compiled,
      capabilities: { ...capabilities, maxZones: Number.POSITIVE_INFINITY, maxRangesPerZone: Number.POSITIVE_INFINITY },
    });
    zones = result ? result.zones : sections;
  } catch {
    return { parts: 0, maxParts, problem: null };
  }
  const tooLong = zones.find(zone => (zone.ranges || []).length > maxRanges);
  const hasKaleidoscope = zones.some(zone => /^kal-/.test(zone.id));
  const problem = tooLong
    ? { code: 'arrangement-range-limit', message: `${tooLong.label} crosses ${tooLong.ranges.length} separate runs of wiring; a card part holds ${maxRanges}.` }
    : zones.length > maxParts
      ? { code: 'arrangement-zone-limit', message: `This needs ${zones.length} parts on the card; a card plays up to ${maxParts}.${hasKaleidoscope ? ' Each group in a Kaleidoscope uses one card part per side.' : ''}` }
      : null;
  return { parts: zones.length, maxParts, problem };
}


// ---------------------------------------------------------------------------
// Zone sets: a playlist whose entries name different arrangements.
//
// The card holds one live set of zones (set 0) and up to three more sets, each
// a full zone layout with no appearance. A look names the set it plays on
// (`zoneSet`: absent or 0 is the live zones, k is zoneSets[k - 1]) and carries
// appearance only: no `mirrorOf`, and mirror and source-only zones are not
// listed, because the set already holds them.
//
// Set 0 is the first enabled entry's arrangement (cardArrangementOf), so a
// playlist that names one arrangement gets no sets and is byte-identical to
// today. Entries sharing an arrangement share a set, and so do arrangements
// whose zones come out identical (two arrangements with no layers).
// ---------------------------------------------------------------------------
export const CARD_MAX_ZONE_SETS = CARD_LEGACY_TABLE_LIMITS.zoneSets;

const isSequenceEntry = entry => entry?.type === 'sequence' || Boolean(entry?.sequenceAssetId);

// What a set zone carries on the wire: geometry and mirrors, no appearance.
function setZoneOf(zone) {
  return {
    id: zone.id,
    ...(zone.label && zone.label !== zone.id ? { label: zone.label } : {}),
    ranges: (zone.ranges || []).map(range => ({ start: range.start, count: range.count })),
    ...(zone.continuous === true ? { continuous: true } : {}),
    ...(zone.mirrorOf ? { mirrorOf: zone.mirrorOf, ...(zone.mirrorFlip === true ? { mirrorFlip: true } : {}) } : {}),
    ...(zone.sourceOnly === true ? { sourceOnly: true } : {}),
    ...(zone.flowDef ? { flowDef: zone.flowDef } : {}),
  };
}
export const zonesGeometryKey = zones => JSON.stringify(zones.map(setZoneOf));
const geometryKey = zonesGeometryKey;

/**
 * zones: the section zones Studio would send without an arrangement, as for
 * arrangementCardZones. playlist: the (normalised) playlist entries.
 * Returns null unless enabled entries name more than one arrangement.
 * Otherwise { base, baseZones, zoneSets, setOfEntry, lookZones }:
 *   base       the arrangement result for set 0, or null when set 0 is the
 *              plain sections
 *   zoneSets   up to three arrays of set zones (ranges as { start, count })
 *   setOfEntry entry id -> set number (0 = live zones)
 *   lookZones(setNumber, entries) the appearance entries for a look on a set
 * Throws CardArrangementError('arrangement-set-limit') past three sets.
 */
export function arrangementCardZoneSets({
  groupings, zones = [], compiled, playlist = [], capabilities = CARD_HARDWARE_CAPABILITIES, maxSets = CARD_MAX_ZONE_SETS, tableLimits = null, native = null,
} = {}) {
  if (!groupings || typeof groupings !== 'object' || !compiled?.ok) return null;
  const state = normalizeGroupings(groupings);
  const enabled = (Array.isArray(playlist) ? playlist : []).filter(entry => entry && entry.enabled !== false);
  if (!enabled.some(entry => typeof entry.groupingId === 'string')) return null;
  // A "view" is one comp of one arrangement: the arrangement's id, plus the
  // column an entry plays when it has columns. Comps of one arrangement share a
  // layout through the geometry key below, so they use one set.
  const baseGrouping = cardArrangementOf(state, enabled);
  const viewOfEntry = entry => entryGrouping(entry, state);
  const drawing = enabled.filter(entry => !isSequenceEntry(entry));
  const views = new Map([[viewKey(baseGrouping), columnView(state, baseGrouping.id, baseGrouping.columnId)]]);
  for (const entry of drawing) {
    const view = viewOfEntry(entry);
    if (view && !views.has(viewKey(view))) views.set(viewKey(view), view);
  }
  const ids = [...views.keys()];
  if (ids.length < 2) return null;

  // One layout per arrangement, then identical layouts merged.
  const layouts = [];
  const setOfArrangement = new Map();
  for (const id of ids) {
    const grouping = resolveGrouping(state, views.get(id));
    const built = arrangementCardZonesForGrouping({ grouping, zones, compiled, capabilities, native });
    const layoutZones = built ? built.zones : zones;
    const key = geometryKey(layoutZones);
    const same = layouts.findIndex(layout => layout.key === key);
    if (same >= 0) { layouts[same].shared = true; setOfArrangement.set(id, same); continue; }
    layouts.push({ key, built, zones: layoutZones });
    setOfArrangement.set(id, layouts.length - 1);
  }
  if (layouts.length - 1 > maxSets) {
    const until = tableLimits && !tableLimits.large ? ' until it gets its next card update' : '';
    throw new CardArrangementError(
      `This timeline plays on ${layouts.length} different arrangements, and this card holds ${maxSets + 1}${until}. Use fewer arrangements across the Moments.`,
      'arrangement-set-limit',
    );
  }
  if (layouts.length < 2) return null;

  const setOfEntry = new Map();
  for (const entry of drawing) setOfEntry.set(entry.id, setOfArrangement.get(viewKey(viewOfEntry(entry) || {})) ?? 0);
  const zoneSets = layouts.slice(1).map(layout => layout.zones.map(setZoneOf));

  return {
    base: layouts[0].built,
    baseZones: layouts[0].zones,
    zoneSets,
    setOfEntry,
    // `own` says the entries are already the arrangement's own zones with their
    // looks (a comp's). On a layout several comps share, they are kept as they
    // are: the layout's first comp must not overwrite another comp's looks.
    lookZones(setNumber, entries = [], { own = false } = {}) {
      const layout = layouts[setNumber] || layouts[0];
      const all = layout.built && !(own && layout.shared) ? layout.built.lookZones(entries) : entries;
      if (!setNumber) return all;
      // A look on a set carries appearance only: the set holds the mirrors and
      // the source-only lines. Labels the set zone already has are left out.
      const byId = new Map(layout.zones.map(zone => [zone.id, zone]));
      return all
        .filter(entry => {
          const zone = byId.get(entry.id);
          return !(zone && (zone.mirrorOf || zone.sourceOnly === true)) && !entry.mirrorOf;
        })
        .map(({ mirrorOf, mirrorFlip, ...rest }) => (
          byId.get(rest.id)?.label === rest.label ? (({ label, ...lean }) => lean)(rest) : rest
        ));
    },
  };
}

// ---------------------------------------------------------------------------
// Gathering the root `flows[]` and `recipes[]` of a config.
// ---------------------------------------------------------------------------

const flowKeyOf = def => `${def.samples}:${def.map}`;
const utf8Bytes = text => new TextEncoder().encode(String(text)).length;

/** The sentence for a pool that is over a card limit, or '' when it fits. */
export function nativeLimitProblem({ flows = [], recipes = [] } = {}) {
  if (flows.length > CARD_MAX_FLOWS) return 'more flow detail than the card holds';
  if (flows.reduce((sum, flow) => sum + flow.count, 0) > CARD_MAX_FLOW_BYTES) return 'more flow detail than the card holds';
  if (recipes.length > CARD_MAX_RECIPES || recipes.some(recipe => utf8Bytes(recipe.id) > CARD_MAX_RECIPE_ID_BYTES)) return 'more Explore patterns than the card holds';
  return '';
}

/**
 * Turn the zones' transient `flowDef`s into `flow` indexes and gather the
 * recipes they and the looks name. zones: the live zones. zoneSets: arrays of
 * set zones. looks: the runtime looks (their zones may name a recipe).
 * Returns { zones, zoneSets, flows, recipes }. flows and recipes are empty
 * arrays when the card has neither capability. Throws CardArrangementError
 * when the pool is over a limit (the comp save path records instead, so this
 * is the safety net for a pool that grew after that decision).
 */
export function finishNativeZones({ zones = [], zoneSets = null, looks = [], native = null } = {}) {
  const pool = new Map();
  const flows = [];
  const attach = zone => {
    const { flowDef, ...rest } = zone;
    if (!flowDef) return rest;
    const key = flowKeyOf(flowDef);
    if (!pool.has(key)) { pool.set(key, flows.length); flows.push({ samples: flowDef.samples, map: flowDef.map, count: flowDef.count }); }
    return { ...rest, flow: pool.get(key) };
  };
  const finishedZones = zones.map(attach);
  const finishedSets = zoneSets ? zoneSets.map(set => set.map(attach)) : null;

  const recipes = [];
  const seen = new Set();
  const note = patternId => {
    if (seen.has(patternId)) return;
    const recipe = native?.recipe(patternId);
    if (!recipe) return;
    seen.add(patternId);
    recipes.push({ id: patternId, recipe });
  };
  for (const zone of finishedZones) note(zone.patternId);
  for (const look of looks) for (const zone of look.zones || []) note(zone.patternId);

  const problem = nativeLimitProblem({ flows, recipes });
  if (problem) {
    throw new CardArrangementError(
      `This project has ${problem}. Use fewer flows or Explore patterns in the arrangements the timeline plays.`,
      'native-limit',
    );
  }
  return {
    zones: finishedZones,
    zoneSets: finishedSets,
    flows: flows.map(({ samples, map }) => ({ samples, map })),
    bytes: flows.reduce((sum, flow) => sum + flow.count, 0),
    recipes,
  };
}

/**
 * What one comp (a RESOLVED arrangement) asks of a card that plays Flow and
 * Explore natively: the flows (by identity, with their byte size) and the
 * recipe ids its zones use. Null when the arrangement cannot be laid out.
 */
export function nativeCompNeeds({ grouping, compiled, native } = {}) {
  if (!native || !grouping || !compiled?.ok) return null;
  let built;
  try {
    built = arrangementCardZonesForGrouping({
      grouping, zones: compiled.zones || [], compiled, native,
      capabilities: { ...CARD_HARDWARE_CAPABILITIES, maxZones: Number.POSITIVE_INFINITY, maxRangesPerZone: Number.POSITIVE_INFINITY },
    });
  } catch {
    return null;
  }
  const flows = new Map();
  const recipes = new Set();
  for (const zone of built?.zones || []) {
    if (zone.flowDef) flows.set(flowKeyOf(zone.flowDef), zone.flowDef.count);
    if (native.recipe(zone.patternId)) recipes.add(zone.patternId);
  }
  return { flows, recipes };
}

// The appearance of each zone as a look's `zones[]` entry (what a comp look
// carries, and what a Timeline cue carries without its id).
export function zoneLooksFromZones(zones = []) {
  return zones.map(zone => ({
    id: zone.id,
    label: zone.label,
    ...(zone.mirrorOf ? { mirrorOf: zone.mirrorOf, mirrorFlip: zone.mirrorFlip === true } : {}),
    patternId: zone.patternId,
    brightness: zone.brightness,
    speed: zone.speed,
    hueShift: zone.hueShift,
    customHue: zone.customHue,
    customSaturation: zone.customSaturation,
    customBreathe: zone.customBreathe,
    breatheLowerPct: zone.breatheLowerPct,
    breatheUpperPct: zone.breatheUpperPct,
    breatheCycleSeconds: zone.breatheCycleSeconds,
    customDrift: zone.customDrift,
    ...(zone.react ? { react: zone.react } : {}),
    ...(zone.evolve === true ? { evolve: true } : {}),
    ...(zone.palette ? { palette: zone.palette } : {}),
  }));
}
