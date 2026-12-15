import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARD_LARGE_TABLE_LIMITS,
  CARD_LEGACY_TABLE_LIMITS,
  assertCardTableCapacity,
  readCardTableLimits,
} from './cardHardwareContract.js';
import { buildCardRuntimeConfig } from './cardRuntimeContract.js';
import { prepareCardDeployment } from './cardDeployment.js';

const zone = (index, ranges = 1) => ({
  id: `z${index}`,
  label: `Z${index}`,
  patternId: 'aurora',
  ranges: Array.from({ length: ranges }, (_, r) => ({ start: index * 10 + r, count: 1 })),
});
const zones = count => Array.from({ length: count }, (_, i) => zone(i));
const led = { pixels: 400 };

test('a card without largeTables gets the legacy numbers whatever its limits say', () => {
  const limits = readCardTableLimits({ capabilities: {}, limits: { zones: 32, looks: 64 } });
  assert.equal(limits.zones, CARD_LEGACY_TABLE_LIMITS.zones);
  assert.equal(limits.looks, 32);
  assert.equal(limits.large, false);
});

test('a largeTables card gets min(reported, ceiling); missing reports use the ceiling', () => {
  const limits = readCardTableLimits({ capabilities: { largeTables: 1 }, limits: { zones: 20, looks: 500, zoneSets: 'x' } });
  assert.equal(limits.zones, 20);
  assert.equal(limits.looks, CARD_LARGE_TABLE_LIMITS.looks);
  assert.equal(limits.zoneSets, CARD_LARGE_TABLE_LIMITS.zoneSets);
  assert.equal(limits.large, true);
});

test('refusal is a plain sentence naming the firmware', () => {
  assert.throws(
    () => assertCardTableCapacity({ zones: 20 }, readCardTableLimits({ capabilities: {} })),
    error => error.message === 'This project uses 20 sections. This card holds 12 until it gets its next card update.'
      && error.reason === 'card-table-capacity' && error.delivery === 'not-sent',
  );
});

test('no card evidence keeps today: 12 sections build, 13 still stop as before', () => {
  assert.equal(buildCardRuntimeConfig({ led, zones: zones(12) }).zones.length, 12);
  assert.throws(() => buildCardRuntimeConfig({ led, zones: zones(13) }), /Hardware supports at most 12 zones/);
});

test('a connected legacy card refuses 14 sections instead of trimming', () => {
  assert.throws(
    () => buildCardRuntimeConfig({ led, zones: zones(14), tableLimits: readCardTableLimits({ capabilities: {} }) }),
    /This project uses 14 sections\. This card holds 12 until it gets its next card update\./,
  );
});

test('a large-table card takes 20 sections and 9 ranges; 33 sections are refused', () => {
  const limits = readCardTableLimits({ capabilities: { largeTables: 1 }, limits: { zones: 32, rangesPerZone: 12 } });
  const config = buildCardRuntimeConfig({ led, zones: [...zones(19), zone(19, 9)], tableLimits: limits });
  assert.equal(config.zones.length, 20);
  assert.equal(config.zones[19].ranges.length, 9);
  assert.throws(() => buildCardRuntimeConfig({ led, zones: zones(33), tableLimits: limits }), /33 sections\. This card holds 32 right now\./);
});

test('too many looks and zone sets are refused for the connected card', () => {
  const legacy = readCardTableLimits({ capabilities: {} });
  const looks = Array.from({ length: 33 }, (_, i) => ({ id: `l${i}`, preset: 'aurora' }));
  assert.throws(() => buildCardRuntimeConfig({ led, looks, tableLimits: legacy }), /33 looks\. This card holds 32 until/);
  const large = readCardTableLimits({ capabilities: { largeTables: 1 }, limits: { looks: 64 } });
  assert.equal(buildCardRuntimeConfig({ led, looks, tableLimits: large }).looks.length, 33);
});

test('prepareCardDeployment holds a build to the connected card only when it reports capabilities', () => {
  const project = { projectId: 'p', projectName: 'P', strips: [], standaloneController: {} };
  assert.doesNotThrow(() => prepareCardDeployment(project, {}));
  assert.doesNotThrow(() => prepareCardDeployment(project, { capabilities: {} }));
});

// Authoring helpers beside the connected card (cardCapabilityEvidence.js).
import {
  cardRoomNotice,
  cardWiringCapabilities,
  connectedCardTableLimits,
  connectedCardTableLimitsKey,
  tableLimitsFromKey,
} from './cardCapabilityEvidence.js';
import { CARD_HARDWARE_CONTRACT } from './cardHardwareContract.js';
import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { MAX_SPLIT_SECTIONS, planStripSplitCounts, planStripSplitFromCounts } from './stripSplit.js';

const connectedLink = (capabilities, limits) => ({
  status: 'connected', state: 'connected', transport: 'direct',
  readiness: { cardId: 'lw-test', capabilities, limits },
  card: { id: 'lw-test' },
});

test('no card or an old card keeps the legacy authoring numbers', () => {
  assert.deepEqual({ ...connectedCardTableLimits(null) }, { ...CARD_LEGACY_TABLE_LIMITS, large: false });
  assert.equal(connectedCardTableLimitsKey(null), `${CARD_LEGACY_TABLE_LIMITS.zones}:${CARD_LEGACY_TABLE_LIMITS.rangesPerZone}:${CARD_LEGACY_TABLE_LIMITS.looks}:${CARD_LEGACY_TABLE_LIMITS.zoneSets}:${CARD_LEGACY_TABLE_LIMITS.playlistEntries}:O`);
});

test('the limits key round-trips', () => {
  const key = `${CARD_LARGE_TABLE_LIMITS.zones}:${CARD_LARGE_TABLE_LIMITS.rangesPerZone}:${CARD_LARGE_TABLE_LIMITS.looks}:${CARD_LARGE_TABLE_LIMITS.zoneSets}:${CARD_LARGE_TABLE_LIMITS.playlistEntries}:L`;
  const limits = tableLimitsFromKey(key);
  assert.equal(limits.large, true);
  assert.equal(limits.zones, CARD_LARGE_TABLE_LIMITS.zones);
  assert.equal(limits.playlistEntries, CARD_LARGE_TABLE_LIMITS.playlistEntries);
});

test('the contract fields that stand for "what a card can take" are the legacy numbers', () => {
  assert.equal(CARD_HARDWARE_CONTRACT.maxZones, CARD_LEGACY_TABLE_LIMITS.zones);
  assert.equal(CARD_HARDWARE_CONTRACT.maxRangesPerZone, CARD_LEGACY_TABLE_LIMITS.rangesPerZone);
  assert.equal(CARD_HARDWARE_CAPABILITIES.maxZones, CARD_LEGACY_TABLE_LIMITS.zones);
  assert.equal(MAX_SPLIT_SECTIONS, CARD_LEGACY_TABLE_LIMITS.zones);
});

test('wiring capabilities widen only for a large-table card', () => {
  assert.equal(cardWiringCapabilities(CARD_LEGACY_TABLE_LIMITS), CARD_HARDWARE_CAPABILITIES);
  const wide = cardWiringCapabilities(readCardTableLimits({ capabilities: { largeTables: 1 } }));
  assert.equal(wide.maxZones, CARD_LARGE_TABLE_LIMITS.zones);
  assert.equal(wide.maxRangesPerZone, CARD_LARGE_TABLE_LIMITS.rangesPerZone);
  assert.equal(wide.maxPixels, CARD_HARDWARE_CAPABILITIES.maxPixels);
});

test('splitting a strip honours the room it is given', () => {
  assert.equal(planStripSplitCounts(100, 20).sections, MAX_SPLIT_SECTIONS);
  assert.equal(planStripSplitCounts(100, 20, 32).sections, 20);
  assert.equal(planStripSplitFromCounts(100, Array(20).fill(5)), null);
  assert.equal(planStripSplitFromCounts(100, Array(20).fill(5), 32).sections, 20);
});

test('the room sentence appears only for a connected old card over its room', () => {
  const old = readCardTableLimits({});
  const large = readCardTableLimits({ capabilities: { largeTables: 1 } });
  const sentence = cardRoomNotice({ kind: 'zones', count: 20, noun: 'sections', limits: old, connected: true });
  assert.equal(sentence, `This project uses 20 sections. This card holds ${old.zones} until it gets its next card update.`);
  assert.equal(/—/.test(sentence), false);
  assert.equal(cardRoomNotice({ kind: 'zones', count: 20, noun: 'sections', limits: old, connected: false }), '');
  assert.equal(cardRoomNotice({ kind: 'zones', count: 3, noun: 'sections', limits: old, connected: true }), '');
  assert.equal(cardRoomNotice({ kind: 'zones', count: 99, noun: 'sections', limits: large, connected: true }), '');
});

test('the last room a connected card reported is remembered and used offline', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const mod = await import('./cardCapabilityEvidence.js');
  mod.forgetRememberedCardTableRoom();
  const link = (caps, id = 'lw-aabbccddeeff') => ({
    state: 'connected-direct',
    card: { id },
    readiness: { app: 'Lightweaver', provisioningContractVersion: 1, cardId: id, firmwareVersion: '1.0.0', buildId: 'a'.repeat(40), bootId: 'boot-1', runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true, capabilities: caps },
  });
  const { isCardLinkConnected } = await import('./cardLink.js');
  assert.equal(isCardLinkConnected(link({})), true);
  // nothing remembered: legacy
  assert.equal(mod.connectedCardTableLimits(null).zones, CARD_LEGACY_TABLE_LIMITS.zones);
  assert.equal(mod.connectedCardTableLimits(link({ largeTables: 1 })).zones, CARD_LARGE_TABLE_LIMITS.zones);
  assert.ok(store.get(mod.CARD_TABLE_ROOM_STORAGE_KEY).includes('lw-aabbccddeeff'));
  // disconnected: remembered, even after the in-memory copy is dropped
  assert.equal(mod.connectedCardTableLimits(null).zones, CARD_LARGE_TABLE_LIMITS.zones);
  // a connected old card still gets legacy numbers
  assert.equal(mod.connectedCardTableLimits(link({})).zones, CARD_LEGACY_TABLE_LIMITS.zones);
  // wiring offline never shrinks below legacy; a live old card does not widen
  assert.equal(mod.cardWiringLimits({ limits: readCardTableLimits({}), connected: false }).zones, CARD_LEGACY_TABLE_LIMITS.zones);
  assert.equal(mod.cardWiringLimits({ limits: readCardTableLimits({ capabilities: { largeTables: 1 } }), connected: false }).zones, CARD_LARGE_TABLE_LIMITS.zones);
  assert.equal(mod.cardWiringLimits({ limits: readCardTableLimits({}), connected: true }).zones, CARD_LEGACY_TABLE_LIMITS.zones);
  mod.forgetRememberedCardTableRoom();
  delete globalThis.localStorage;
});
