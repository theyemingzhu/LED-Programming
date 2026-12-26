import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseUsbCard, putUsbCardOnWifi, readUsbCards, scanFromUsbCard, usbCardRow } from './usbCards.js';

const hello = { cardId: 'lw-283e4e8fee68', bootId: 'b1', firmwareVersion: '1.9.1', buildId: 'x', buildNumber: 1, hasProject: true, projectId: 'p', projectName: 'Mandala', usbWifiChange: true, wifi: { stationIp: '', transition: 'ap' } };
const port = (more = {}) => ({ connected: true, readable: null, writable: null, getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }), ...more });
const cable = (more = {}) => { const calls = []; return { calls, session: async args => { calls.push(['open', args.expected]); return { close: async () => calls.push(['close']), ...more }; } }; };
const joined = { state: 'station', stationIp: '192.168.18.9' };
const status = more => ({ app: 'Lightweaver', cardId: hello.cardId, bootId: 'b1', buildId: 'x', wifi: {}, ...more });
const quick = { wait: async () => {} };

test('reads every allowed cable that is free, and asks nobody', async () => {
  const other = port({ getInfo: () => ({ usbVendorId: 1, usbProductId: 2 }) });
  const serial = { getPorts: async () => [port(), port({ readable: {} }), other], requestPort: () => assert.fail('asked') };
  const rows = await readUsbCards({ serial, busyWaitMs: 0, hello: async () => hello });
  assert.deepEqual(rows.map(row => [row.id, row.projectTitle, row.usb.canJoin, row.usb.onWifi]), [[hello.cardId, 'Mandala', true, false]]);
  // A card that is plugged in and silent is told apart from no cable at all.
  let ports = null;
  assert.deepEqual(await readUsbCards({ serial, busyWaitMs: 0, hello: async () => null, onPorts: count => { ports = count; } }), []);
  assert.equal(ports, 2);
  // One that Studio itself is still reading is waited for, then asked.
  const held = port({ readable: {} });
  setTimeout(() => { held.readable = null; }, 20);
  assert.equal((await readUsbCards({ serial: { getPorts: async () => [held] }, hello: async () => hello })).length, 1);
});

test('a card that does not say what it holds is never called empty, and an old one cannot join', () => {
  const row = usbCardRow({ ...hello, hasProject: null, usbWifiChange: false }, port());
  assert.equal(row.noProject, false);
  assert.equal(row.usb.canJoin, false);
});

test('an empty USB list says what to check; a silent card says what to do', async () => {
  const closed = { requestPort: async () => { throw Object.assign(new Error(), { name: 'NotFoundError' }); } };
  const none = await chooseUsbCard({ serial: closed });
  assert.match(none.message, /carries data/);
  assert.equal(none.silent, undefined);
  const silent = await chooseUsbCard({ serial: { requestPort: async () => port() }, hello: async () => null });
  assert.match(silent.message, /did not answer/);
  assert.equal(silent.silent, true);
});

test('networks come strongest first, each name once, and the cable is let go', async () => {
  const { calls, session } = cable({ scan: async () => ({ scanning: false, networks: [{ ssid: 'A', rssi: -80 }, { ssid: 'B', rssi: -40 }, { ssid: 'A', rssi: -50 }] }) });
  const list = await scanFromUsbCard({ port: port(), hello }, { session, ...quick });
  assert.deepEqual(list.map(item => [item.ssid, item.rssi]), [['B', -40], ['A', -50]]);
  assert.deepEqual(calls.at(-1), ['close']);
});

test('the new network is confirmed only to the same card', async () => {
  const { session } = cable({ join: async () => joined });
  const acks = [];
  const replies = [null, status({ wifi: { transitionPending: true, transition: 'handoff-ready', handoffGeneration: 4 } }), status()];
  const ok = await putUsbCardOnWifi({ port: port(), hello }, {}, { session, ...quick, readStatus: async () => replies.shift(), acknowledge: async (host, ack) => { acks.push([host, ack]); return true; } });
  assert.equal(ok.ok, true);
  assert.deepEqual(acks, [['192.168.18.9', { bootId: 'b1', handoffGeneration: 4 }]]);
  const wrong = await putUsbCardOnWifi({ port: port(), hello }, {}, { session, ...quick, readStatus: async () => status({ cardId: 'lw-000000000001' }), acknowledge: () => assert.fail('confirmed another card') });
  assert.equal(wrong.ok, false);
  assert.match(wrong.message, /Another card/);
});

test('a failed join keeps the reason the card gave, and lets the cable go', async () => {
  const { calls, session } = cable({ join: async () => ({ state: 'failed', message: 'Check the Wi-Fi password.' }) });
  const result = await putUsbCardOnWifi({ port: port(), hello }, {}, { session, ...quick, readStatus: () => assert.fail('looked') });
  assert.deepEqual(result, { ok: false, message: 'Check the Wi-Fi password.' });
  assert.deepEqual(calls.at(-1), ['close']);
});
