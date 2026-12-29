import test from 'node:test';
import assert from 'node:assert/strict';
import * as status from './cardSearchStatus.js';

const liveId = 'lw-010203040501';
const id = 'lw-010203040502';
const found = { id, cardName: 'Spirit' };
const cable = { ...found, usb: { onWifi: true } };
const search = { liveId, targetId: liveId, targetPiece: { name: 'Tree' }, listing: true, cableIds: [id] };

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
