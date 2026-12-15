// What the connected card reports it can do, read from the card link.
//
// What Studio builds for a card depends on those capabilities: a project whose
// playlist spans several Layout arrangements compiles to zone sets only for a
// card that reports `lookZoneSets`. So anything that builds a card config to
// WRITE it, or to COMPARE it with what the card holds (fingerprints, wall
// checks, edit-pending verdicts), must pass the same capabilities the save path
// did. Otherwise a card that holds exactly the open project reads back as
// "differs" (THINKING.md, 2026-12-01, "Open").
//
// The card link's `readiness` is the card's own status envelope, which carries
// `capabilities` as the card reported them.
import { getCardLinkState, isCardLinkConnected } from './cardLink.js';
import { cardConfigLimitBytes, prepareCardStoragePayload } from './cardStoragePayload.js';
import { prepareCardDeployment } from './cardDeployment.js';
import { CARD_LEGACY_TABLE_LIMITS, hasCardTableEvidence, readCardTableLimits } from './cardHardwareContract.js';
import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { cardProjectFingerprintVariants, reconcileCardProjectFingerprint } from './cardProjectResolver.js';

// The size check that runs before a save: measures the config built for the
// connected card (zone sets included), not the one an older card would get.
export function preflightCardStorage(project, { link = getCardLinkState(), evidence = connectedCardEvidence(link), maxBytes = connectedCardConfigLimitBytes(link) } = {}) {
  return prepareCardStoragePayload(prepareCardDeployment(project, evidence).runtimePackage, { maxBytes });
}

// Capabilities of the card Studio is connected to right now, or undefined when
// no card is connected (export, offline preview) or the card reported none.
// With `cardId`, only that card's capabilities: a different card's answer is
// never evidence about this one.
export function connectedCardCapabilities(link = getCardLinkState(), { cardId = '' } = {}) {
  if (!link || !isCardLinkConnected(link)) return undefined;
  const expected = String(cardId || '').trim();
  const actual = String(link.card?.id || link.readiness?.cardId || '').trim();
  if (expected && actual && expected !== actual) return undefined;
  const capabilities = link.readiness?.capabilities;
  return capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities)
    ? capabilities
    : undefined;
}

// The byte limit for a save to the connected card; the fixed limit when no
// card is connected or the card does not report the file store.
export function connectedCardConfigLimitBytes(link = getCardLinkState()) {
  return cardConfigLimitBytes(link && isCardLinkConnected(link) ? link.readiness : undefined);
}

// The evidence argument of prepareCardDeployment for the connected card.
export function connectedCardEvidence(link = getCardLinkState()) {
  const capabilities = connectedCardCapabilities(link);
  if (!capabilities) return {};
  const limits = link?.readiness?.limits;
  return limits && typeof limits === 'object' && !Array.isArray(limits) ? { capabilities, limits } : { capabilities };
}

// The Studio structural fingerprint(s) of a project, built the way the
// connected card was (or would be) written: for the card's capabilities first,
// then without them, which is how cards written before capabilities were passed
// along hold it. Compare a recorded or card-reported fingerprint against the
// whole list; record the first (or `reconcileCardProjectFingerprint`'s pick).
export function studioFingerprintsForCard(project, link = getCardLinkState()) {
  return cardProjectFingerprintVariants(project, connectedCardCapabilities(link));
}

// One fingerprint to show or record: the variant a reference (the card's own
// report, a recorded stand-in) already holds, else the card-capability one.
export function studioFingerprintForCard(project, link = getCardLinkState(), ...references) {
  return reconcileCardProjectFingerprint(studioFingerprintsForCard(project, link), ...references);
}

// Table sizes for authoring against the card. A connected card that reports
// capabilities.largeTables unlocks more; an old card keeps today's numbers
// (readCardTableLimits). With no card connected, the room the last connected
// card reported is used, so a project built for a big card is not shrunk by the
// link dropping; with nothing remembered, the legacy numbers.
export const CARD_TABLE_ROOM_STORAGE_KEY = 'lw_card_table_room_v1';
let rememberedRoom;

function roomStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function sanitizeRoom(value) {
  if (!value || typeof value !== 'object' || !value.limits || typeof value.limits !== 'object') return null;
  const limits = { large: value.limits.large === true };
  for (const key of TABLE_KEYS) {
    const n = Number(value.limits[key]);
    if (!Number.isSafeInteger(n) || n < 1) return null;
    limits[key] = n;
  }
  return { cardId: String(value.cardId || ''), limits: Object.freeze(limits) };
}

export function readRememberedCardTableRoom() {
  if (rememberedRoom !== undefined) return rememberedRoom;
  let room = null;
  try { room = sanitizeRoom(JSON.parse(roomStorage()?.getItem(CARD_TABLE_ROOM_STORAGE_KEY) || 'null')); } catch { room = null; }
  rememberedRoom = room;
  return room;
}

export function rememberCardTableRoom(cardId, limits) {
  const room = sanitizeRoom({ cardId, limits });
  if (!room) return;
  const before = readRememberedCardTableRoom();
  if (before && before.cardId === room.cardId && TABLE_KEYS.every(key => before.limits[key] === room.limits[key]) && before.limits.large === room.limits.large) return;
  rememberedRoom = room;
  try { roomStorage()?.setItem(CARD_TABLE_ROOM_STORAGE_KEY, JSON.stringify({ cardId: room.cardId, limits: room.limits })); } catch { /* storage may be unavailable */ }
}

export function forgetRememberedCardTableRoom() {
  rememberedRoom = null;
  try { roomStorage()?.removeItem(CARD_TABLE_ROOM_STORAGE_KEY); } catch { /* ignore */ }
}

export function connectedCardTableLimits(link = getCardLinkState()) {
  if (link && isCardLinkConnected(link)) {
    const evidence = connectedCardEvidence(link);
    const limits = readCardTableLimits(evidence);
    if (hasCardTableEvidence(evidence)) rememberCardTableRoom(link.card?.id || link.readiness?.cardId || '', limits);
    return limits;
  }
  return readRememberedCardTableRoom()?.limits || readCardTableLimits({});
}

// What the wiring compile may use. A live card sets its own room (an old card
// gets the legacy numbers); with no card connected the compile never fails on
// section counts, using the larger of the remembered room and the legacy room,
// and the save and send path refuses.
export function cardWiringLimits({ limits = CARD_LEGACY_TABLE_LIMITS, connected = false } = {}) {
  if (connected) return limits;
  return { ...limits, zones: Math.max(limits.zones, CARD_LEGACY_TABLE_LIMITS.zones), rangesPerZone: Math.max(limits.rangesPerZone, CARD_LEGACY_TABLE_LIMITS.rangesPerZone) };
}

// A primitive that changes only when the limits do, so a store subscription
// does not re-render on every status poll.
export function connectedCardTableLimitsKey(link = getCardLinkState()) {
  const limits = connectedCardTableLimits(link);
  return TABLE_KEYS.map(key => limits[key]).join(':') + (limits.large ? ':L' : ':O');
}

const TABLE_KEYS = ['zones', 'rangesPerZone', 'looks', 'zoneSets', 'playlistEntries'];

export function tableLimitsFromKey(key) {
  const parts = String(key).split(':');
  const limits = { large: parts[5] === 'L' };
  TABLE_KEYS.forEach((name, index) => { limits[name] = Number(parts[index]); });
  return Object.freeze(limits);
}

// The capabilities compileWiring checks against: the legacy sixes and twelves
// unless the card reports more room.
export function cardWiringCapabilities(limits = CARD_LEGACY_TABLE_LIMITS) {
  if (limits.zones === CARD_HARDWARE_CAPABILITIES.maxZones && limits.rangesPerZone === CARD_HARDWARE_CAPABILITIES.maxRangesPerZone) {
    return CARD_HARDWARE_CAPABILITIES;
  }
  return { ...CARD_HARDWARE_CAPABILITIES, maxZones: limits.zones, maxRangesPerZone: limits.rangesPerZone };
}

// One plain sentence when the project already holds more than a connected old
// card has room for. Empty when no card is connected, the card has room, or the
// card is a large-table card (that case is refused at send with its own words).
// `kind` is a key of the table limits; `noun` is the plural the owner reads.
export function cardRoomNotice({ kind = 'zones', count = 0, noun = 'sections', limits = CARD_LEGACY_TABLE_LIMITS, connected = false } = {}) {
  if (!connected || limits.large || !(count > limits[kind])) return '';
  return `This project uses ${count} ${noun}. This card holds ${limits[kind]} until it gets its next card update.`;
}
