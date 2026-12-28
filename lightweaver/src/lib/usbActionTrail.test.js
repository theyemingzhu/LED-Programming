import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { clearCardActionTrail, readCardActionTrail } from './cardActionTrail.js';
import { beginUsbAction } from './usbActionTrail.js';

// Run just the UI handlers with inert dependencies. This fixture never opens
// a cable, reads storage, sends credentials, or starts an installation.
function handler(path, name, end, dependencies) {
  clearCardActionTrail();
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const start = source.indexOf('const ' + name + ' = ');
  const stop = source.indexOf(end.includes('.') ? end : 'const ' + end + ' = ', start + 1);
  assert.ok(start >= 0 && stop > start);
  const code = source.slice(start, stop).replaceAll('import.meta.env.DEV', 'false');
  return new Function('beginUsbAction', ...Object.keys(dependencies), code + '\nreturn ' + name)(
    beginUsbAction, ...Object.values(dependencies));
}

const noop = () => {};
const identity = { cardId: 'lw-001122aa4455', bootId: 'new-boot', freshInstallEligible: true };

test('the installer records the USB identity but stops before inspection of the connected card', async () => {
  let refused = 0;
  const find = handler('../v3/lw-flash.jsx', 'findCard', 'inspectGranted.current = findCard;', {
    findingRef: {}, installingRef: {}, getCardLinkState: () => ({}), mountedRef: { current: true },
    pendingInspection: {}, inspectionReleaseRef: {}, inspectionInvalidRef: {}, inspectionRef: {}, loaderRef: {}, transportRef: {},
    setPreservingUsbStationHost: noop, usbSelectionRef: { current: new AbortController().signal },
    setCardState: noop, setEraseConfirmed: noop, setUsbFirmwareRead: noop, setUsbHelloNote: noop, setUsbHelloCard: noop,
    stopFirmwareRead: noop, factoryReset: false, uncertainUsbRecovery: false, preservingMode: false,
    newCard: true, cardLinkIsConnected: true, navigator: { serial: { requestPort: noop } },
    selectEspSerialPort: () => ({}), helloUsbCard: () => identity,
    refuseConnectedCard: id => {
      assert.equal(id, identity.cardId);
      refused++;
      throw Object.assign(new Error('private detail'), { connectedId: id });
    },
  });
  await find({ selection: { paired: { id: identity.cardId } } });
  assert.equal(refused, 1);
  const { recent } = readCardActionTrail();
  assert.deepEqual(recent.map(row => row.step), ['start', 'port', 'identity', 'blocked']);
  assert.equal(recent.at(-1).cardId, recent[2].cardId);
  assert.doesNotMatch(JSON.stringify(recent), /private|001122aa4455/);
});

test('installer return is a verified milestone only for the exact live session, with no duplicate result', async () => {
  for (const state of ['ready', 'timeout', 'identity_mismatch', 'superseded']) {
    let reads = 0, reports = 0, closed = 0;
    const context = { justReset: true, expected: { cardId: identity.cardId }, flow: {}, factoryWriteVerified: true };
    const wifiInstallRef = { current: context };
    const connect = handler('../v3/lw-flash.jsx', 'connectWifiUsb', 'checkCurrentWifiUsbAttempt', {
      wifiInstallRef, mountedRef: { current: true }, wifiStatus: {}, setWifiStatus: noop, wifiSessionRef: {},
      usbSelectionRef: {}, isCh340Port: () => false, usbWifiErrorMessage: () => 'private detail',
      getPieceSetup: () => ({}), usbWifiSetupMessage: noop,
      reportInstallFirmwareEvidence: () => { reports++; },
      openUsbWifiSession: async ({ expected }) => {
        reads++;
        assert.equal(expected, context.expected);
        if (state === 'superseded') wifiInstallRef.current = {};
        else if (state !== 'ready') throw Object.assign(new Error('private detail'), { code: state });
        return { identity, close: async () => { closed++; } };
      },
    });
    const trail = beginUsbAction('install', 'install', context.expected);
    trail.note('startup');
    const session = await connect({ trail });
    assert.equal(reads, 1);
    assert.equal(reports, Number(state === 'ready'));
    assert.equal(closed, Number(state === 'superseded'));
    assert.equal(!!session, state === 'ready');
    const rows = readCardActionTrail().recent;
    assert.ok(rows.every(row => row.click === rows[0].click && row.kind === 'install'));
    assert.equal(rows.at(-1).step, ({ ready: 'ok', timeout: 'failed', identity_mismatch: 'blocked', superseded: 'cancelled' })[state]);
    assert.equal(rows.some(row => row.step === 'return' && row.bootId), state === 'ready');
    assert.doesNotMatch(JSON.stringify(rows), /private|new-boot|001122aa4455/);
  }
});

test('USB Wi-Fi join records one outcome without network details or retrying an uncertain attempt', async () => {
  for (const state of ['station', 'timeout']) {
    let attempts = 0, complete = 0;
    const session = {
      identity, join: async (_, { onAttempt }) => {
        attempts++;
        await onAttempt({ id: 'private-attempt', bootId: identity.bootId });
        if (state === 'timeout') throw Object.assign(new Error('private detail'), { code: state });
        return { state, identity, stationIp: '192.168.42.73' };
      }, close: noop,
    };
    const run = handler('../v3/lw-flash.jsx', 'joinWifiUsb', 'scanWifiUsb', {
      wifiSessionRef: { current: session }, wifiBusyRef: {}, wifiInstallRef: { current: { expected: {}, flow: {} } },
      mountedRef: { current: true }, getPieceSetup: () => ({}), newCard: false, setWifiStatus: noop,
      setWifiPassword: noop, setWifiPasswordVisible: noop, wifiSsid: 'private network', wifiPassword: 'private input',
      wifiOpenNetwork: false, readCardCommissioning: noop, recordCardUsbWifiAttempt: () => ({}),
      writeCardCommissioning: async () => true, usbWifiErrorMessage: noop, completeWifiSetup: () => { complete++; },
    });
    await run();
    assert.equal(attempts, 1);
    assert.equal(complete, Number(state === 'station'));
    const { recent } = readCardActionTrail();
    assert.equal(recent.at(-1)?.step, state === 'station' ? 'ok' : 'failed');
    assert.ok(recent.some(row => row.step === 'wifi'));
    assert.doesNotMatch(JSON.stringify(recent), /private|192\.168|001122aa4455/);
  }
});

test('Put back only records a project opened for review, never an installed or stored result', async () => {
  for (const ok of [true, false]) {
    const mounted = { current: true };
    const act = handler('../components/card/NewCard.jsx', 'act', 'find', {
      useCallback: fn => fn, setChosen: noop, mounted,
      actions: { putPiece: async () => { mounted.current = false; return { ok, message: 'private detail' }; } },
    });
    await act({ id: identity.cardId, bootId: identity.bootId }, 'putPiece', { source: 'device', raw: { project: { id: 'private-project' } } });
    const { recent } = readCardActionTrail();
    assert.deepEqual(recent.map(row => row.step), ['start', 'project', ok ? 'ok' : 'failed']);
    assert.ok(recent.every(row => row.kind === 'restore' && row.click === recent[0].click));
    assert.ok(recent[1].projectId);
    assert.equal(recent.at(-1).code, ok ? 'opened' : 'unverified');
    assert.doesNotMatch(JSON.stringify(recent), /private|001122aa4455/);
  }
});
