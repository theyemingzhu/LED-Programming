import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

// Exercise the panel's own click and submit handlers with two deferred searches.
const panel = readFileSync(new URL('../components/card/CardConnectionCenter.jsx', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const between = (start, end) => panel.slice(panel.indexOf(start), panel.indexOf(end, panel.indexOf(start)));
const handlers = between('const connect = async', 'const retryConnection =')
  + between('const submitHost =', 'const launchBridge =')
  + between('const sameWifiFailure =', '// A successful id match');
const actions = between('{firstRunConnect ? (\n              <>', '{incompatibleFirmware &&');
const { code } = transformSync(`const buttons = () => <>${actions}</>`, { loader: 'jsx' });

function guest(overrides = {}) {
  const requests = [];
  const state = {
    intent: '', directAttempt: null, directSearch: null, connectProgress: '', detailsMode: '',
    hasKnownCard: false, hasRememberedAddress: false, setupNetworkRequested: false, hasSetupHost: false,
    firstRunConnect: true, genericFirstRunVerdict: true, link: { state: 'disconnected' }, capabilities: {}, rememberedCard: null, flowEvidence: {},
    connectRun: { current: null }, SETUP_HOST: '192.168.4.1', normalizeCardHost: value => value, isLocalCardHost: () => true,
    cancelUsbLookup() {}, getActiveUsbInspection: () => null, deriveCardAction: () => ({ route: 'local-card-recovery' }),
    findAndConnectCard: options => new Promise(resolve => requests.push({ ...options, resolve })),
    React: { createElement: (tag, props, ...children) => tag ? { ...props, label: children[0] } : children },
    ...overrides,
  };
  function render() {
    const deps = { ...state, findingAddress: state.detailsMode === 'find', directBusy: Boolean(state.directSearch) };
    for (const key of ['DirectSearch', 'DirectAttempt', 'ConnectProgress', 'Failure', 'Intent', 'DetailsMode', 'Host']) {
      deps['set' + key] = value => { state[key[0].toLowerCase() + key.slice(1)] = value; };
    }
    return new Function(...Object.keys(deps), handlers + code + '\nreturn {chooseWorkingCard, submitHost, buttons, enteringAddress};')(...Object.values(deps));
  }
  render().chooseWorkingCard();
  state.firstRunConnect = false;
  const address = () => render().buttons().flat().find(button => button?.label === 'Enter a known card IP');
  return { requests, state, render, address };
}

test('a guest can switch the first Wi-Fi search to one exact address and ignore a late result', async () => {
  const { requests, state, render, address } = guest();
  assert.equal(requests.length, 1);
  assert.ok(address(), 'Enter a known card IP while Connecting');
  address().onClick();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(state.detailsMode, 'find');
  assert.equal(render().enteringAddress, true);
  assert.equal(requests.length, 1, 'opening the form does not search');
  state.host = '192.168.1.72';
  const submission = render().submitHost({ preventDefault() {} });
  assert.equal(requests[1].preferredHost, state.host);
  assert.equal(requests[1].exactHost, true);
  assert.equal(address(), undefined, 'the exact probe is never interrupted by that shortcut');
  requests[1].onProgress('Checking the address');
  requests[0].onProgress('Old search');
  requests[0].resolve({ ok: true, how: 'found-direct', authority: { connected: true } });
  await Promise.resolve();
  assert.equal(state.directAttempt, null);
  assert.equal(state.connectProgress, 'Checking the address');
  assert.equal(state.connectRun.current.signal, requests[1].signal);
  requests[1].resolve({ ok: true, how: 'found-unpaired' });
  await submission;
  assert.equal(state.directAttempt, null);
  assert.equal(requests.length, 2);
});

test('the address choice leaves automatic search running and never cancels a replacement operation', async () => {
  const { requests, state, address } = guest();
  const oldButton = address();
  assert.equal(requests[0].signal.aborted, false);
  requests[0].resolve({ ok: true, how: 'found-unpaired' });
  await Promise.resolve();
  assert.equal(state.directSearch, null);
  const next = new AbortController();
  state.connectRun.current = next;
  oldButton.onClick();
  assert.equal(next.signal.aborted, false);
  assert.equal(state.connectRun.current, next);
  assert.equal(state.detailsMode, '');
});

test('the shortcut is limited to a clean first Wi-Fi search', () => {
  for (const options of [
    { hasKnownCard: true }, { hasRememberedAddress: true }, { firstRunConnect: false },
    { link: { discoveredCard: { id: 'lw-123456789012' } } }, { link: { handoffCorrelation: 'pending' } },
  ]) assert.equal(guest(options).address(), undefined);
});

test('letting the automatic search fail still offers retry and the original address option', async () => {
  const { requests, state, render, address } = guest({ chooseFactoryBeacon() {} });
  requests[0].resolve({ ok: false, reason: 'unavailable', message: 'No card found' });
  await Promise.resolve();
  assert.equal(state.directSearch, null);
  assert.ok(render().buttons().flat().some(button => button?.label === 'Try again'));
  address().onClick();
  assert.equal(state.detailsMode, 'find');
  assert.equal(requests.length, 1);
});
