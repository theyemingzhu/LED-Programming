import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { formatFirmwareBuildLabel } from './firmwareRelease.js';
import { canChangeWifiOverUsb, canReuseUsbHello, describeUsbHello, usbHelloNextStep } from './usbCardHelloFollowUp.js';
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

test('Find connected card reports the current USB firmware independently of Wi-Fi and drops stale evidence', async () => {
  // Exercise both the real inspection callback and its firmware summary.
  const source = readFileSync(new URL('../v3/lw-flash.jsx', import.meta.url), 'utf8');
  const labels = source.slice(source.indexOf('const resetOption ='), source.indexOf('// The recovery disclosure owns'));
  const summary = source.slice(source.indexOf('<div className="install-firmware-summary">'), source.indexOf('<span>Install</span>'));
  const { code } = transformSync(`function render(cardState, cardLink, updatePlan, React) {
    const preservingMode = true, bootAreaErased = false;
    ${labels}
    return ${summary}</div>;
  }`, { loader: 'jsx' });
  const render = new Function(code + '\nreturn render;')();
  const manifest = { firmwareVersion: '1.9.1', buildNumber: 3500 };
  const hello = { ...identity, ...manifest, wifi: { stationIp: '192.168.1.40' }, hasProject: true, usbWifiChange: false };
  const port = { connected: true };
  const lifetime = new AbortController();
  const link = {};
  let cardState, note, changeWifi, inspection, dismissed = false, current = true, reason = 'direct-unavailable';
  const selection = { current: () => current };
  const find = handler('../v3/lw-flash.jsx', 'findCard', 'inspectGranted.current = findCard;', {
    findingRef: {}, installingRef: {}, mountedRef: { current: true }, pendingInspection: {}, inspectionReleaseRef: {},
    inspectionInvalidRef: {}, inspectionRef: {}, loaderRef: {}, transportRef: {}, usbSelectionRef: { current: lifetime.signal },
    setPreservingUsbStationHost: noop, setEraseConfirmed: noop, setUsbFirmwareRead: noop, setUsbEmptyCardId: noop,
    setUsbHelloCard: value => { changeWifi = value; },
    onUsbSetupChecked: (id, kind) => { inspection = id ? { id, kind } : null; },
    getCardLinkState: () => link,
    setCardState: value => { cardState = value; }, setUsbHelloNote: value => { note = value; },
    stopFirmwareRead: noop, factoryReset: false, uncertainUsbRecovery: false, preservingMode: false,
    newCard: false, cardLinkIsConnected: false, navigator: { serial: { requestPort: noop } },
    selectEspSerialPort: () => { if (dismissed) throw new DOMException('cancelled', 'NotFoundError'); return port; },
    helloUsbCard: async () => hello, releaseState: { state: 'ready', release: { manifest } },
    formatFirmwareBuildLabel, canChangeWifiOverUsb, canReuseUsbHello, describeUsbHello, usbHelloNextStep,
    connectHelloCardOverWifi: async () => ({ ok: false, reason, message: 'Wi-Fi check failed.' }),
  });
  const view = (link = {}, installedLabel = '') => render(cardState, link, { installedLabel }, {
    createElement: (tag, props, ...text) => text.flat(),
  });
  const unchecked = ['Current firmware', 'Not checked yet'];
  const reported = ['Current firmware', '1.9.1 · Build 3500 (reported over USB)'];
  const history = { id: identity.cardId, kind: 'inspection' };
  await find({ selection });
  assert.deepEqual(inspection, history);
  assert.match(note, /Firmware 1.9.1, build 3500.*Wi-Fi check failed/);
  assert.equal(cardState.hardware, null);
  assert.deepEqual(view(), reported);
  assert.deepEqual(view({}, 'Build 3400'), reported);
  assert.deepEqual(view({ card: { id: 'lw-998877665544' } }), unchecked);
  assert.deepEqual(view({ validatedBootId: 'another-boot' }), unchecked);
  assert.deepEqual(view({ readiness: { cardId: hello.cardId, bootId: 'another-boot' } }), unchecked);
  port.connected = false;
  assert.deepEqual(view(), unchecked);
  assert.deepEqual(inspection, history, 'unplugging changes the live report, not the fact of the inspection');
  port.connected = true;
  current = false;
  assert.deepEqual(view(), unchecked);
  current = true;
  dismissed = true;
  await find({ selection });
  assert.deepEqual(view(), unchecked);
  assert.equal(inspection, null);
  dismissed = false;
  hello.usbWifiChange = true;
  await find({ selection });
  assert.equal(changeWifi?.port, port);
  for (reason of ['status-http', 'invalid-status', 'network-denied', 'network-prompt-timeout']) {
    await find({ selection });
    assert.deepEqual(inspection, history, reason);
    assert.deepEqual(view(), reported, reason);
    assert.equal(changeWifi, null, reason);
  }
  for (reason of ['wrong-card', 'boot-changed', 'cancelled', 'identity-missing', 'connection-superseded',
    'controls-changed', 'restart-unverified', 'restart-wifi-mismatch', 'unknown']) {
    await find({ selection });
    assert.equal(inspection, null, reason);
    assert.deepEqual(view(), unchecked, reason);
    assert.equal(changeWifi, null, reason);
  }
  reason = 'status-http';
  hello.buildNumber = 0;
  await find({ selection });
  assert.equal(inspection, null);
  assert.deepEqual(view(), unchecked);
  hello.buildNumber = manifest.buildNumber;
  hello.cardId = '4455';
  await find({ selection });
  assert.equal(inspection, null, 'a suffix is not a verified hardware ID');
  hello.cardId = identity.cardId;
  link.expectedCard = { id: 'lw-998877665544' };
  await find({ selection });
  assert.equal(inspection, null, 'a conflicting selected card invalidates the inspection');
  delete link.expectedCard;
  link.validatedBootId = 'another-boot';
  await find({ selection });
  assert.equal(inspection, null, 'a known conflicting boot invalidates the inspection');
  delete link.validatedBootId;
  await find({ selection });
  assert.deepEqual(view(), reported);
  lifetime.abort();
  assert.deepEqual(view(), unchecked);
});

test('the installer records the USB identity but stops before inspection of the connected card', async () => {
  let refused = 0;
  const find = handler('../v3/lw-flash.jsx', 'findCard', 'inspectGranted.current = findCard;', {
    findingRef: {}, installingRef: {}, getCardLinkState: () => ({}), mountedRef: { current: true },
    pendingInspection: {}, inspectionReleaseRef: {}, inspectionInvalidRef: {}, inspectionRef: {}, loaderRef: {}, transportRef: {},
    setPreservingUsbStationHost: noop, usbSelectionRef: { current: new AbortController().signal }, onUsbSetupChecked: noop,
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
