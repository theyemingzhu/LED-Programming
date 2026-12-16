import { formatGpio } from './cardPinout.js';
import { confirmedBoardProfile, selectBoardLedPins } from './boardLedPins.js';
import manifest from '../../../packages/lightweaver-contract/card-hardware.json' with { type: 'json' };


// Table sizes. Cards before firmware 1.5.0 hold the legacy numbers; a card that
// reports capabilities.largeTables >= 1 holds up to the large-table ceiling.
// The manifest carries them (legacyLimits, maxLooks, maxZoneSets) once the
// hardware contract is regenerated; until then these literals stand in.
const LEGACY_LITERALS = { zones: 12, rangesPerZone: 6, looks: 32, zoneSets: 3, playlistEntries: 16 };
const LARGE_LITERALS = { zones: 32, rangesPerZone: 12, looks: 64, zoneSets: 8, playlistEntries: 32 };
const manifestLegacy = manifest.legacyLimits || {};
const manifestLimits = manifest.limits || {};
const hasLargeManifest = manifestLimits.maxLooks !== undefined && manifestLimits.maxZoneSets !== undefined
  && manifest.legacyLimits !== undefined;

export const CARD_LEGACY_TABLE_LIMITS = Object.freeze({
  zones: manifestLegacy.maxZones ?? LEGACY_LITERALS.zones,
  rangesPerZone: manifestLegacy.maxRangesPerZone ?? LEGACY_LITERALS.rangesPerZone,
  looks: manifestLegacy.maxLooks ?? LEGACY_LITERALS.looks,
  zoneSets: manifestLegacy.maxZoneSets ?? LEGACY_LITERALS.zoneSets,
  playlistEntries: manifestLegacy.maxPlaylistEntries ?? LEGACY_LITERALS.playlistEntries,
});

export const CARD_LARGE_TABLE_LIMITS = Object.freeze(hasLargeManifest
  ? {
      zones: manifestLimits.maxZones,
      rangesPerZone: manifestLimits.maxRangesPerZone,
      looks: manifestLimits.maxLooks,
      zoneSets: manifestLimits.maxZoneSets,
      playlistEntries: manifestLimits.maxPlaylistEntries ?? LARGE_LITERALS.playlistEntries,
    }
  : { ...LARGE_LITERALS });

export const CARD_HARDWARE_CONTRACT = Object.freeze({
  outputPins: Object.freeze([...manifest.outputPins]),
  maxOutputs: manifest.limits.maxOutputs,
  defaultOutputLimit: manifest.limits.defaultOutputLimit ?? 4,
  maxPixels: manifest.limits.maxPixels,
  // What a card with no table evidence can take: the legacy numbers. Never the
  // manifest ceiling, so raising the ceiling for firmware 1.5.0 cannot raise
  // authoring defaults for an old card. A connected card's room comes from
  // readCardTableLimits.
  maxZones: CARD_LEGACY_TABLE_LIMITS.zones,
  maxRangesPerZone: CARD_LEGACY_TABLE_LIMITS.rangesPerZone,
  configCapacityBytes: manifest.limits.configCapacityBytes,
});

const TABLE_LIMIT_KEYS = Object.keys(LEGACY_LITERALS);
const TABLE_LIMIT_WORDS = {
  zones: ['section', 'sections'],
  rangesPerZone: ['wiring run in one section', 'wiring runs in one section'],
  looks: ['look', 'looks'],
  zoneSets: ['arrangement set', 'arrangement sets'],
  playlistEntries: ['playlist entry', 'playlist entries'],
};

function positiveInt(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

// What the card can hold. A connected card that reports largeTables >= 1 gets
// the smaller of what it reports (limits.x) and the ceiling; every other card,
// whatever its limits say, gets the legacy numbers. With no evidence at all the
// caller keeps today's authoring defaults (the legacy numbers) and does not
// refuse; use hasCardTableEvidence() to tell the two apart.
export function readCardTableLimits(evidence = {}) {
  const large = Number(evidence?.capabilities?.largeTables) >= 1;
  // A card that advertises `timeline` also reports how many layer changes and
  // brightness points it holds (docs/timeline.md, section 4); 96 and 64 when
  // it does not say. Other cards carry no such keys.
  const timeline = Number(evidence?.capabilities?.timeline) >= 1
    ? { timelineCues: positiveInt(evidence?.limits?.timelineCues) ?? 96, timelinePoints: positiveInt(evidence?.limits?.timelinePoints) ?? 64, timelineSpeedPoints: positiveInt(evidence?.limits?.timelineSpeedPoints) ?? 64 }
    : {};
  if (!large) return Object.freeze({ ...CARD_LEGACY_TABLE_LIMITS, large: false, ...timeline });
  const reported = evidence?.limits || {};
  const limits = { large: true, ...timeline };
  for (const key of TABLE_LIMIT_KEYS) {
    const value = positiveInt(reported[key]);
    limits[key] = value === null ? CARD_LARGE_TABLE_LIMITS[key] : Math.min(value, CARD_LARGE_TABLE_LIMITS[key]);
  }
  return Object.freeze(limits);
}

export function hasCardTableEvidence(evidence = {}) {
  const caps = evidence?.capabilities;
  return Boolean(caps && typeof caps === 'object' && !Array.isArray(caps));
}

function tableRefusal(count, key, limits) {
  const [one, many] = TABLE_LIMIT_WORDS[key];
  const noun = count === 1 ? one : many;
  const holds = limits[key];
  const tail = limits.large
    ? `This card holds ${holds} right now.`
    : `This card holds ${holds} until it gets its next card update.`;
  const error = new RangeError(`This project uses ${count} ${noun}. ${tail}`);
  error.reason = 'card-table-capacity';
  error.delivery = 'not-sent';
  error.capability = key;
  error.maximum = holds;
  return error;
}

// Refuses before anything is sent; never trims. `counts` names what the built
// project holds: { zones, rangesPerZone (largest), looks, zoneSets, playlistEntries }.
export function assertCardTableCapacity(counts = {}, limits = CARD_LEGACY_TABLE_LIMITS) {
  for (const key of ['zones', 'rangesPerZone', 'looks', 'zoneSets', 'playlistEntries']) {
    const count = counts[key];
    if (Number.isFinite(count) && count > limits[key]) throw tableRefusal(count, key, limits);
  }
}

// Authoring uses the Studio schema ceiling. A deploy or discovery operation
// uses the connected firmware's ceiling, with the original four-output limit
// for a card that predates capacity reporting.
export function readCardOutputCapabilities(evidence = {}) {
  const topology = evidence?.capabilities?.outputTopology;
  const reportedLimit = evidence?.limits?.outputs ?? evidence?.maxOutputs;
  const maxOutputs = Number.isSafeInteger(reportedLimit) && reportedLimit > 0
    ? Math.min(reportedLimit, CARD_HARDWARE_CONTRACT.maxOutputs)
    : CARD_HARDWARE_CONTRACT.defaultOutputLimit;
  const reportedPins = topology?.version === 1 && Array.isArray(topology.outputPins)
    ? topology.outputPins
    : (Array.isArray(evidence?.outputPins) ? evidence.outputPins : null);
  const outputPins = reportedPins === null ? null : Object.freeze(CARD_HARDWARE_CONTRACT.outputPins
    .filter(pin => reportedPins.includes(pin)));
  return { maxOutputs, outputPins };
}

export function assertCardOutputCapacity(config = {}, evidence = {}) {
  const outputs = (config.config || config)?.led?.outputs;
  if (!Array.isArray(outputs)) return;
  const { maxOutputs, outputPins } = readCardOutputCapabilities(evidence);
  if (outputs.length > maxOutputs) {
    const error = new RangeError(`This design uses ${outputs.length} LED outputs. The card supports up to ${maxOutputs}.`);
    error.reason = 'card-output-capacity';
    error.delivery = 'not-sent';
    throw error;
  }
  const maxPixels = evidence?.limits?.pixels ?? evidence?.maxPixels;
  const pixelCount = outputs.reduce((total, output) => total + Number(output.pixels ?? output.count), 0);
  if (Number.isSafeInteger(maxPixels) && maxPixels > 0 && pixelCount > maxPixels) {
    const error = new RangeError(`This design uses ${pixelCount} LEDs. The card supports up to ${maxPixels}.`);
    error.reason = 'card-pixel-capacity';
    throw error;
  }
  const profile = confirmedBoardProfile(evidence?.cardId ?? evidence?.id);
  const eligiblePins = profile
    ? selectBoardLedPins({ profile, firmwarePins: outputPins ?? CARD_HARDWARE_CONTRACT.outputPins })
    : outputPins;
  const unsupported = eligiblePins && outputs.find(output => !eligiblePins.includes(Number(output.pin ?? output.gpio)));
  if (unsupported) {
    const error = new RangeError(`${formatGpio(unsupported.pin ?? unsupported.gpio)} is unavailable for LED output on this card.`);
    error.reason = 'card-output-pin';
    error.delivery = 'not-sent';
    throw error;
  }
}

// The card drives one chipset for every output: RuntimeConfig carries a single
// `ledType` (LightweaverTypes.h) and main.cpp's addLedsForOrder() branches on
// that one value for every output. validateRuntimeConfigJsonStrict()
// (LightweaverStorage.cpp) rejects any other value outright, so Studio must
// never offer or forward a third option.
export const CARD_LED_TYPES = Object.freeze(['WS2812B', 'WS2815']);

// Reel-facing hints so the owner can match what is printed on the strip.
export const CARD_LED_TYPE_HINTS = Object.freeze({
  WS2812B: '5V strip (also sold as WS2812/NeoPixel)',
  WS2815: '12V strip with a backup data line',
});

export function isCardLedType(value) {
  return CARD_LED_TYPES.includes(value);
}

export function normalizeCardLedType(value, fallback = CARD_LED_TYPES[0]) {
  const upper = String(value ?? '').trim().toUpperCase();
  if (isCardLedType(upper)) return upper;
  return isCardLedType(fallback) ? fallback : CARD_LED_TYPES[0];
}
