import test from 'node:test';
import assert from 'node:assert/strict';
import * as status from './cardSearchStatus.js';
import { matchesPickerProject } from './cardPicker.js';

const liveId = 'lw-010203040501';
const id = 'lw-010203040502';
const found = { id, cardName: 'Spirit' };
const cable = { ...found, usb: { onWifi: true } };
const search = { liveId, targetId: liveId, targetPiece: { name: 'Tree' }, listing: true, cableIds: [id] };

test('a new answer from a changed installation cannot revive an old replacement choice', () => {
  const row = { ...found, lastSeenAt: new Date(10).toISOString(), projectId: 'piece',
    projectRevision: 3, projectFingerprint: 'abc', bootId: 'boot' };
  const poll = { checkedAt: 11, bootId: 'boot', station: { ...row, exactWrites: true } };
  assert.equal(status.searchRowStatus(row, poll), row);
  assert.equal(status.searchRowStatus(row, { ...poll, checkedAt: 10, missed: true }), row);
  assert.equal(status.searchRowStatus(row, { ...poll, missed: true }).missed, true);
  assert.equal(status.searchRowStatus(row, { ...poll, bootId: 'other' }).changed, true);
  for (const patch of [{ id: liveId }, { projectId: 'other' }, { projectRevision: 4 },
    { projectFingerprint: 'def' }, { wifiPending: true }, { incompatible: true }, { exactWrites: false }]) {
    assert.equal(status.searchRowStatus(row, { ...poll, station: { ...poll.station, ...patch } }).changed, true);
  }
});

test('a later station reply can replace a USB offer only for the same card, boot and project', () => {
  const onCable = { ...cable, projectId: 'piece', checkedAt: 10,
    usb: { ...cable.usb, hello: { bootId: 'b' } } };
  const station = { ...found, host: 'studio.local', exactWrites: true, projectId: 'piece' };
  const poll = { checkedAt: 11, bootId: 'b', station };
  assert.deepEqual(status.laterStation(onCable, poll), { ...station, bootId: 'b' });
  assert.equal('bootId' in station, false);
  for (const patch of [{ id: liveId }, { host: '' }, { exactWrites: false }, { wifiPending: true },
    { projectId: 'changed' }, { noProject: true }, { incompatible: true }]) {
    assert.equal(status.laterStation(onCable, { ...poll, station: { ...station, ...patch } }), null);
  }
  for (const patch of [{ checkedAt: 9 }, { checkedAt: 10 }, { bootId: 'old' }, { station: null }]) {
    assert.equal(status.laterStation(onCable, { ...poll, ...patch }), null);
  }
  assert.equal(status.laterStation({ ...onCable, wifiPending: true }, poll), null);
  assert.equal(status.laterStation({ ...onCable, usb: null }, poll), null);
});

const version = { projectId: 'piece', projectRevision: 0, projectFingerprint: 'abc' };
const inspected = { ...cable, projectId: 'piece', checkedAt: 10,
  usb: { ...cable.usb, hello: { ...version, bootId: 'a' } } };
const answer = { checkedAt: 11, bootId: 'a', station: { ...found, host: 'studio.local',
  exactWrites: true, ...version, lastSeenAt: new Date(11).toISOString() } };

test('a late Wi-Fi answer cannot promote a different version than the USB inspection', () => {
  for (const change of [{ projectRevision: 1 }, { projectFingerprint: 'def' },
    { projectRevision: null }, { projectFingerprint: '' }]) {
    assert.equal(status.laterStation(inspected, { ...answer, station: { ...answer.station, ...change } }), null);
  }
});

test('a card restarting between a late Wi-Fi reply and selection invalidates that row immediately', () => {
  const offer = status.laterStation(inspected, answer);
  assert.ok(offer);
  assert.equal(matchesPickerProject({ ...version, bootId: 'a' }, offer), true);
  assert.equal(matchesPickerProject({ ...version, bootId: 'b' }, offer), false);
  assert.equal(status.searchRowStatus(offer, { ...answer, checkedAt: 12, bootId: 'b' }).changed, true);
});

test('putting a piece on an empty card still requires the boot verified by the late reply', () => {
  const blank = { projectId: '', noProject: true };
  const offer = status.laterStation({ ...inspected, ...blank, usb: { onWifi: true, hello: { bootId: 'a' } } },
    { ...answer, station: { ...found, ...blank, host: 'studio.local', exactWrites: true } });
  assert.ok(offer);
  const expected = status.replacementTarget(offer);
  assert.equal(matchesPickerProject({ ...blank, bootId: 'a' }, expected), true);
  assert.equal(matchesPickerProject({ ...blank, bootId: 'b' }, expected), false);
  assert.equal(matchesPickerProject({ ...version, bootId: 'a' }, expected), false);
  assert.equal(status.replacementTarget(answer.station), answer.station);
  assert.equal(status.replacementTarget(found), undefined);
});

test('Card settings describes the active Wi-Fi link without claiming it scanned the network', () => {
  const idle = { ...search, listing: false, connected: true, busy: false, ended: false, cableIds: [] };
  assert.equal(status.whereItLooked(idle, [], true), 'This card is connected on Wi-Fi. No USB check for this connection.');
  assert.equal(status.whereItLooked(idle, [], false), 'This card is connected on Wi-Fi.');
  assert.equal(status.whereItLooked({ ...idle, cableIds: [liveId] }, [], true),
    'This card is connected on Wi-Fi. The same card also answered on the USB cable.');
  assert.equal(status.whereItLooked({ ...idle, ended: true, listing: true }, [found], true),
    '2 cards on Wi-Fi. USB cable not checked yet.');
});

test('an earlier manual inspection describes only the exact active card, separately from cable state', () => {
  const checked = { liveId, inspectedUsbId: liveId, cableIds: [] };
  const history = 'This card is connected on Wi-Fi. USB checked earlier.';
  assert.equal(status.whereItLooked(checked, [], true), history);
  assert.equal(status.whereItLooked(checked, [], false), history);
  for (const change of [{ liveId: id }, { liveId: '' }, { busy: true }, { listing: true },
    { cableIds: [id] }, { cableState: 'silent' }, { cableState: 'changed' }]) {
    assert.doesNotMatch(status.whereItLooked({ ...checked, ...change }, [], true), /checked earlier/);
  }
  assert.match(status.whereItLooked({ ...checked, cableIds: [liveId] }, [], true), /also answered/);
});

test('a verified USB setup is history for this Wi-Fi card, never evidence for a current cable search', () => {
  const setup = { liveId, setupUsbId: liveId, cableIds: [] };
  assert.equal(status.whereItLooked(setup, [], true),
    'This card is connected on Wi-Fi. USB checked during setup.');
  assert.equal(status.whereItLooked({ ...setup, liveId: id }, [], true),
    'This card is connected on Wi-Fi. No USB check for this connection.');
  assert.equal(status.whereItLooked({ ...setup, cableIds: [liveId] }, [], true),
    'This card is connected on Wi-Fi. The same card also answered on the USB cable.');
  assert.equal(status.whereItLooked({ ...setup, cableState: 'changed' }, [], true),
    'This card is connected on Wi-Fi. Check the USB cable again.');
  for (const changed of [{ liveId: '' }, { cableIds: [id] }, { busy: true }, { cableState: 'silent' }]) {
    assert.doesNotMatch(status.whereItLooked({ ...setup, ...changed }, [], true), /during setup/);
  }
});

test('after Stop and Look for another card, a fresh answer from Spirit still counts as an answer', () => {
  const noCable = { ...search, cableIds: [] };
  assert.equal(status.cardSearchMessage(status.NO_OTHER, [found], noCable), '');
  assert.equal(status.cardSearchMessage(status.NO_OTHER, [cable], search), '');
  assert.equal(status.cardSearchMessage(status.NO_OTHER, [], { ...noCable, cableState: 'reading' }), '');
  assert.equal(status.cardSearchMessage(status.NO_OTHER, [], noCable), status.NO_OTHER);
  assert.equal(status.cardSearchMessage('Network access blocked.', [cable], search), 'Network access blocked.');
});

test('looking for another card does not report the connected or deliberately skipped Tree as missing', () => {
  assert.equal(status.missingSearchTarget(search, [cable]), '');
  assert.equal(status.missingSearchTarget({ ...search, listing: false }, [found]), '');
  assert.equal(status.missingSearchTarget({ ...search, liveId: '' }, [found]), '');
  assert.equal(status.missingSearchTarget({ ...search, liveId: '', listing: false }, [found]), 'Tree');
  assert.equal(status.missingSearchTarget({ ...search, liveId: '', listing: false, cut: true }, [found]), '');
});

test('Spirit on USB and Wi-Fi is one result in either order, and its cable stays identified beside Sky', () => {
  for (const pair of [[cable, found], [found, cable]]) {
    const rows = pair.reduce((list, card) => status.mergeFoundCard(list, card), []);
    assert.deepEqual(rows, [found]);
    assert.equal(status.whereItLooked(search, rows, true), '2 cards on Wi-Fi. Spirit also answered on the USB cable.');
  }
  assert.equal(status.whereItLooked({ ...search, cableIds: [liveId] }, [], true),
    '1 card on Wi-Fi. The same card also answered on the USB cable.');
});

test('a fresh reply replaces the same card in place without moving a later result', () => {
  const lotus = { id: 'lw-010203040503' };
  const rows = [cable, lotus];
  assert.deepEqual(status.mergeFoundCard(rows, found), [found, lotus]);
  assert.deepEqual(rows, [cable, lotus]);
});

test('Look for another card keeps the previous order only for fresh replies, ahead of new cards', () => {
  const tree = { id: liveId, host: 'old.local' };
  const previous = [tree, { id: 'lw-010203040504' }, found];
  const lotus = { id: 'lw-010203040503' };
  const fresh = { ...tree, host: 'new.local' };
  let rows = status.mergeFoundCard([], lotus, previous);
  assert.deepEqual(rows, [lotus]);
  rows = status.mergeFoundCard(rows, cable, previous);
  assert.deepEqual(rows, [cable, lotus]);
  assert.deepEqual(status.mergeFoundCard(rows, fresh, previous), [fresh, cable, lotus]);
});

test('a USB station hint remains unverified until both the scan and its separate address check finish', () => {
  for (const progress of [{ busy: true }, { checkingUsbWifi: true }, { busy: true, checkingUsbWifi: true }]) {
    const scanning = { ...search, liveId: '', ...progress };
    assert.equal(status.whereItLooked(scanning, [cable], true), 'Looking on Wi-Fi. 1 card on a USB cable.');
    assert.equal(status.wifiScanPending(scanning, cable), true);
    assert.equal(status.wifiScanPending(scanning, { ...cable, usb: { onWifi: false } }), false);
    assert.equal(status.wifiScanPending(scanning, { ...cable, wifiPending: true }), false);
  }
  assert.equal(status.wifiScanPending(search, cable), false);
  assert.equal(status.whereItLooked(search, [cable], true), '1 card on Wi-Fi. 1 card on a USB cable.');
});

test('a prior search cannot mask a fresh USB-only answer after Spirit leaves the network', () => {
  const offline = { ...cable, usb: { onWifi: false } };
  const before = [found];
  const next = status.mergeFoundCard(before, offline, before);
  assert.deepEqual(next, [offline]);
  assert.deepEqual(status.mergeFoundCard([{ ...found }], offline, before), [found]);
  assert.deepEqual(before, [found]);
});

test('a pending handoff never becomes a second Wi-Fi card through late discovery', () => {
  for (const pending of [{ ...found, wifiPending: true }, { ...cable, wifiPending: true }]) {
    const rows = status.mergeFoundCard(status.mergeFoundCard([found], pending), found);
    assert.deepEqual(rows, [pending]);
    assert.equal(status.whereItLooked(search, rows, true), '1 card on Wi-Fi. 1 card on a USB cable.');
  }
});
