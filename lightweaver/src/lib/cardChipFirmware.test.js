import assert from 'node:assert/strict';
import test from 'node:test';
import { CHIP_FRESH_MS, chipFirmware } from './cardChipFirmware.js';
import { pieceFromReads } from './placeSession.js';

const id = 'lw-111111111111';
const host = '192.168.41.52';
const bootId = 'first-boot';
const release = { buildId: 'b'.repeat(40), buildNumber: 3576 };
const status = { cardId: id, host, bootId, buildId: 'a'.repeat(40), buildNumber: 3500, firmwareVersion: '1.9.1' };
const tab = { id, dot: 'on', record: { id, host }, isLive: true };
const link = {
  card: { id, ...status }, readiness: status, validatedBootId: bootId, state: 'connected-direct', host,
};
const other = {
  ...tab, isLive: false, answer: { ...status, reachable: true, exact: true, firmwareBuild: 3500, displayFirmwareVersion: '1.9.1' },
  poll: { checkedAt: 1000, bootId, missed: false, station: { id, bootId, host, exactWrites: true } },
};

test('tab read preserves the same exact boot’s version without enabling live pattern inventory', () => {
  const read = evidence => pieceFromReads({ cardId: id }, host, evidence);
  const piece = read(status);
  assert.equal(piece.displayFirmwareVersion, '1.9.1');
  assert.equal(piece.firmwareVersion, undefined);
  assert.equal(read({ ...status, cardId: 'lw-222222222222' }).displayFirmwareVersion, undefined);
  assert.equal(read({ ...status, bootId: '' }).displayFirmwareVersion, undefined);
});

test('firmware chip uses the installed version, falls back to the build, and only offers a verified update', () => {
  const active = (fields, latest = release) => chipFirmware(tab, { ...link, readiness: { ...status, ...fields }, card: { ...link.card, ...fields } }, latest);
  assert.equal(active({}).version, '1.9.1');
  assert.equal(active({}).build, 3500);
  assert.equal(active({}).update, true);
  assert.equal(active({ firmwareVersion: undefined }).version, '');
  assert.equal(active({ firmwareVersion: 'bogus' }).version, '');
  assert.equal(active(release).update, false);
  assert.equal(active({ buildNumber: 4000 }).update, false);
  assert.equal(active({ buildId: '' }).update, false);
  assert.equal(active({ buildNumber: 0 }).update, true);
  assert.equal(active({ buildNumber: 0, buildId: 'dev', firmwareVersion: '1.9.2' },
    { ...release, firmwareVersion: '1.9.1' }), null);
  assert.equal(active({}, null).update, false);
  assert.equal(active({ controller: { busy: true } }).update, false);
  assert.equal(active({ safeMode: true }).update, false);
  for (const patch of [{ missedPings: 1 }, { handoffCorrelation: 'next' }, { requiresStableRevalidation: true },
    { validatedBootId: 'another' }, { expectedCard: { id: 'other' } }, { readiness: { ...status, cardId: 'other' } }]) {
    assert.equal(chipFirmware(tab, { ...link, ...patch }, release), null);
  }
});

test('inactive firmware requires a current, exact station response for the displayed card and boot', () => {
  const read = (fields, time = 2000) => chipFirmware({ ...other, ...fields }, null, release, time);
  assert.equal(read({}).update, true);
  assert.equal(read({}).version, '1.9.1');
  assert.equal(read({}, other.poll.checkedAt + CHIP_FRESH_MS).update, true);
  assert.equal(read({}, other.poll.checkedAt + CHIP_FRESH_MS + 1), null);
  assert.equal(read({}, other.poll.checkedAt - 1), null);
  for (const fields of [{ safeMode: true }, { provisionalSetup: true }, { wiringProbation: { active: true } }]) {
    const answer = pieceFromReads({ cardId: id }, host, { ...status, ...fields });
    assert.equal(read({ answer: { ...other.answer, ...answer, exact: true } }).update, false);
  }
  for (const fields of [{ dot: 'off' }, { firstCheck: true }, { restarting: true }, { wifiPending: true }, { poll: null },
    { poll: { ...other.poll, missed: true } }, { poll: { ...other.poll, bootId: 'different' } },
    { record: { id, host: 'another' } }, { record: { id: 'other', host } }, { answer: { ...other.answer, cardId: 'other' } }]) {
    assert.equal(read(fields), null);
  }
  for (const fields of [{ host: 'another' }, { bootId: 'another' }, { id: 'another' }, { exactWrites: false }, { wifiPending: true }]) {
    assert.equal(read({ poll: { ...other.poll, station: { ...other.poll.station, ...fields } } }), null);
  }
});

test('stale, conflicting and busy Control readings cannot offer firmware review for either card', () => {
  for (const candidate of [tab, other]) {
    const info = fields => chipFirmware(candidate, link, release, 2000, { id, ...fields });
    assert.equal(info({ stale: true }), null);
    assert.equal(info({ bootLabel: '4F0C33B1' }), null);
    assert.equal(info({ id: 'other' }), null);
    assert.equal(info({ buildNumber: 3400 }), null);
    assert.equal(info({ busy: true }).update, false);
  }
});
