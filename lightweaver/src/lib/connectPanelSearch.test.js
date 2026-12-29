import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { beginCardSwitch, currentCardSwitch } from './cardSwitch.js';

// Exercise the panel's own click and submit handlers with two deferred searches.
const panel = readFileSync(new URL('../components/card/CardConnectionCenter.jsx', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const between = (start, end) => panel.slice(panel.indexOf(start), panel.indexOf(end, panel.indexOf(start)));
const handlers = between('const connect = async', 'const retryConnection =')
  + between('const submitHost =', 'const launchBridge =')
  + between('const sameWifiFailure =', '// A successful id match');
const actions = between('{firstRunConnect ? (\n              <>', '{incompatibleFirmware &&');
const pickerView = between('const showDirectConnect =', 'const boardCardId = link.card');
const focused = between('{focusPicker && introPicker && (', '{!focusPicker && <>');
const details = between('<summary>Connection details</summary>', '<form onSubmit={submitHost}>');
const { code } = transformSync(`${pickerView}
  const buttons = () => <>${actions}</>;
  const pickerControls = () => <>${focused}</>;
  const detailsControls = () => <>${details}</>;`, { loader: 'jsx' });

function guest(overrides = {}, autoStart = true) {
  const requests = [];
  const state = {
    intent: '', directAttempt: null, directSearch: null, connectProgress: '', detailsMode: '',
    hasKnownCard: false, hasRememberedAddress: false, setupNetworkRequested: false, hasSetupHost: false,
    intro: false, installerSetup: false, connectIntent: '', __LIGHTWEAVER_BUILD_TARGET__: 'studio',
    otherUsbCard: null, usbInspection: null, bridgeResult: null, showSetupSteps: false, pairingBusy: false,
    incompatibleFirmware: null, firmwareNoteQuestion: false, failedDirectRecovery: false,
    bridgeBusy: false, usbLocateBusy: false, CardPicker: 'CardPicker', exactCardId: /^lw-[a-f\d]{12}$/,
    chooseBlankCard() {}, chooseFactoryBeacon() {}, returnToIdEntry: { current: false },
    firstRunConnect: true, genericFirstRunVerdict: true, link: { state: 'disconnected' }, capabilities: {}, rememberedCard: null, flowEvidence: {},
    connectRun: { current: null }, SETUP_HOST: '192.168.4.1', normalizeCardHost: value => value, isLocalCardHost: () => true,
    cancelUsbLookup() {}, getActiveUsbInspection: () => null, deriveCardAction: () => ({ route: 'local-card-recovery' }),
    findAndConnectCard: options => new Promise(resolve => requests.push({ ...options, resolve })),
    React: { createElement: (tag, props, ...children) => tag && tag !== 'div' ? { ...props, label: children[0] } : children },
    ...overrides,
  };
  function render() {
    const deps = { ...state, findingAddress: state.detailsMode === 'find', directBusy: Boolean(state.directSearch) };
    for (const key of ['DirectSearch', 'DirectAttempt', 'ConnectProgress', 'Failure', 'Intent', 'DetailsMode', 'Host']) {
      const field = key[0].toLowerCase() + key.slice(1);
      deps['set' + key] = value => { state[field] = typeof value === 'function' ? value(state[field]) : value; };
    }
    return new Function(...Object.keys(deps), handlers + code
      + '\nreturn {chooseWorkingCard, submitHost, buttons, enteringAddress, showDirectConnect, showActionBody, suggestCardId, focusPicker, picker, pickerControls, detailsControls};')(...Object.values(deps));
  }
  if (autoStart) {
    render().chooseWorkingCard();
    state.firstRunConnect = false;
  }
  const address = () => render().buttons().flat().find(button => button?.label === 'Enter a known card IP');
  return { requests, state, render, address };
}

const intro = { intro: true, installerSetup: true, connectIntent: 'first-card' };
const idButton = render => render().buttons().flat().find(button => button?.label === 'Enter card ID or address');

test('a new Guest can identify a Wi-Fi card before waiting for discovery, with USB still first', () => {
  const { render, requests } = guest({ ...intro, capabilities: { canWebSerialInstall: true } }, false);
  const actions = render().buttons().flat().filter(item => item?.label);
  const entry = idButton(render);
  assert.equal(actions[0].label, 'Inspect card over USB');
  assert.match(actions[1].label, /full card ID, its last four characters or the card’s IP address/);
  assert.equal(entry['aria-describedby'], actions[1].id);
  assert.equal(actions[2].label, entry.label);
  assert.ok(actions.slice(3).some(item => item.label === 'Find card already on Wi-Fi'));
  assert.ok(actions.slice(3).some(item => item.label === 'Use Lightweaver setup Wi-Fi'));
  assert.deepEqual(requests, []);
});

test('an ordinary first Wi-Fi search can offer the existing ID field after a silent granted round', async () => {
  for (const connectIntent of ['', 'connect-card']) {
    const { requests, state, render, address } = guest({ connectIntent });
    assert.equal(requests[0].offerCardId, true);
    assert.equal(render().picker.unavailable, true);
    assert.ok(address(), 'the exact IP shortcut still works during the pending round');
    requests[0].resolve({ ok: false, reason: 'not-found', suggestCardId: true, message: '' });
    await Promise.resolve();
    assert.equal(render().suggestCardId, true);
    assert.equal(render().picker.unavailable, false);
    assert.equal(idButton(render), undefined, 'the ordinary panel already has a visible ID field');
    assert.equal(state.failure, '');
    assert.equal(requests.length, 1);
    render().chooseWorkingCard();
    assert.equal(requests[1].offerCardId, true, 'a deliberate Try again is still a clean lookup');
  }
});

test('the ordinary ID hint does not shorten pairing, remembered targets or protected tasks', () => {
  for (const change of [
    { connectIntent: 'pair-card' }, { connectIntent: 'reconnect-card' }, { connectIntent: 'installer' },
    { firstRunConnect: false }, { hasKnownCard: true }, { hasRememberedAddress: true },
    { link: { discoveredCard: { id: 'lw-001122334f7c' } } }, { link: { handoffCorrelation: 'active' } },
    { usbInspection: {} }, { bridgeBusy: true }, { showSetupSteps: true }, { genericFirstRunVerdict: false },
  ]) assert.notEqual(guest(change).requests[0].offerCardId, true, JSON.stringify(change));
});

// Run the standard panel's actual Check address handler. Discovery is
// read-only, and a remembered picker row by itself is not a fresh answer.
async function checkAddress(picker, card, { aborted = false } = {}) {
  const source = readFileSync(new URL('../components/card/CardPicker.jsx', import.meta.url), 'utf8');
  const start = source.indexOf('function search(event');
  const deps = {
    ...picker, busy: false, reachable: new Map(), verified: '', accountCards: [],
    typedPickerTarget: () => ({ host: 'lightweaver-4f7c.local' }),
    run: (_, work) => work({ aborted }),
    searchPickerCards: async ({ onCard }) => {
      if (card) onCard(card);
      return { cards: card ? [card] : [], reason: card ? '' : 'wrong-card' };
    },
    noteCard() {}, setMessage() {}, setReachable() {},
  };
  return new Function(...Object.keys(deps), source.slice(start, source.indexOf('function choose(card)', start))
    + 'return search({preventDefault(){}}, "4f7c");')(...Object.values(deps));
}

test('a current address answer retires the ordinary Wi-Fi miss before Connect', async () => {
  const { requests, state, render } = guest();
  const card = { id: 'lw-001122334f7c' };
  requests[0].resolve({ ok: false, reason: 'not-found', message: 'No reply', cardPageHost: 'lightweaver.local' });
  await Promise.resolve();
  assert.equal(render().showDirectConnect, true);
  await checkAddress(render().picker, null);
  await checkAddress(render().picker, card, { aborted: true });
  assert.equal(render().showDirectConnect, true);
  assert.equal(state.failure, 'No reply');
  await checkAddress(render().picker, card);
  assert.equal(render().showDirectConnect, false);
  assert.equal(render().showActionBody, false, 'do not replace the miss with another generic retry prompt');
  state.genericFirstRunVerdict = false;
  assert.equal(render().showActionBody, true, 'a later specific diagnosis remains visible');
  assert.equal(state.failure, '');
  assert.equal(state.directAttempt?.cardPageHost, undefined);
  assert.ok(!state.directAttempt?.connected, 'the answer confers no connection');
  const authority = { connected: true, card };
  render().picker.onConnected(authority);
  assert.equal(state.directAttempt, authority);
  assert.equal(state.failure, '');
});

test('Connect from a known row retires only the prior no-reply alert', async () => {
  for (const independent of ['', 'Separate USB warning']) {
    const { requests, state, render } = guest();
    requests[0].resolve({ ok: false, reason: 'not-found', message: 'No reply' });
    await Promise.resolve();
    if (independent) state.failure = independent;
    render().picker.onConnected({ connected: true });
    assert.equal(state.failure, independent);
  }
});

test('address lookup preserves active mismatches, permissions and independent warnings', async () => {
  for (const reason of ['wrong-card', 'network-prompt', 'network-denied', 'not-found']) {
    const { requests, state, render } = guest();
    requests[0].resolve({ ok: false, reason, message: 'Diagnostic' });
    await Promise.resolve();
    if (reason === 'not-found') state.failure = 'Separate USB warning';
    await checkAddress(render().picker, { id: 'lw-001122334f7c' });
    if (reason !== 'not-found') assert.equal(state.directAttempt.reason, reason);
    assert.equal(state.failure, reason === 'not-found' ? 'Separate USB warning' : 'Diagnostic');
  }
});

test('Escape and clicks on the opening dialog do not close the underlying picker mid-switch', () => {
  const inside = {};
  let closes = 0;
  const deps = {
    currentCardSwitch, onClose: () => { closes += 1; }, document: { activeElement: inside },
    panelRef: { current: { contains: target => target === inside } }, shouldRestoreFocusRef: {},
  };
  const { onKeyDown, onPointerDown } = new Function(...Object.keys(deps),
    between('const onKeyDown =', 'const onFocusIn =') + 'return { onKeyDown, onPointerDown };')(...Object.values(deps));
  const finish = beginCardSwitch('sky', 'Opening the installed piece…');
  try {
    onKeyDown({ key: 'Escape' });
    onPointerDown({ target: {} });
    assert.equal(closes, 0);
  } finally {
    finish();
  }
  onPointerDown({ target: inside });
  assert.equal(closes, 0);
  onKeyDown({ key: 'Escape' });
  onPointerDown({ target: {} });
  assert.equal(closes, 2, 'ordinary searches and completed connections remain dismissible');
});

test('a picker row waits for the selected project before reporting Connected', () => {
  const picker = readFileSync(new URL('../components/card/CardPicker.jsx', import.meta.url), 'utf8');
  const start = picker.indexOf('const connected = card.id');
  const status = new Function('lastSeenDate', 'card', 'activeCardId', 'pending', 'reachable', 'verified', 'searched',
    picker.slice(start, picker.indexOf('return (', start)) + 'return status;').bind(null, () => '');
  const sky = { id: 'sky', exactWrites: true };
  const reachable = new Set([sky.id]);
  assert.equal(status(sky, sky.id, sky.id, reachable), 'Connecting…');
  assert.equal(status(sky, sky.id, '', reachable), 'Connected');
  assert.equal(status(sky, sky.id, 'spirit', reachable), 'Connected');
  assert.equal(status(sky, 'spirit', '', reachable), 'Reachable', 'cancelled before replacement');
  assert.equal(status({ ...sky, wifiPending: true }, sky.id, sky.id, reachable), 'Still joining Wi-Fi');
});

test('the first visit can open the checked picker without starting a search or losing the verified result', () => {
  for (const connectIntent of ['first-card', 'first-find']) {
    const { state, requests, render } = guest({ ...intro, connectIntent }, false);
    assert.equal(render().picker, false);
    const enter = idButton(render);
    assert.ok(enter, connectIntent);
    assert.equal(enter.className, 'btn');
    enter.onClick();
    const opened = render();
    assert.equal(opened.focusPicker, true);
    assert.equal(opened.picker.unavailable, false);
    assert.deepEqual(requests, []);
    assert.equal(state.directAttempt, null);
    const connected = { connected: true, card: { id: 'lw-11111111a123' } };
    state.link = { state: 'connected-direct', card: connected.card };
    state.hasKnownCard = true;
    assert.equal(render().focusPicker, true, 'the connecting picker stays mounted until its callback');
    opened.picker.onConnected(connected);
    assert.equal(render().focusPicker, false);
    assert.equal(state.directAttempt, connected);
  }
});

test('after a clean Wi-Fi miss, the intro can check an ID without another search', async () => {
  const { requests, state, render, address } = guest(intro);
  assert.ok(idButton(render));
  assert.equal(address(), undefined, 'one primary entry covers the ID and IP address');
  requests[0].resolve({ ok: false, reason: 'not-found', suggestCardId: true, message: '' });
  await Promise.resolve();
  const enter = idButton(render);
  assert.ok(enter);
  assert.equal(enter.className, 'btn primary');
  enter.onClick();
  assert.equal(render().focusPicker, true);
  assert.equal(requests.length, 1);
  render().picker.onConnected({ connected: true });
  assert.equal(state.failure, '');
});

test('the Guest ID shortcut fences only its own default search, including a late successful answer', async () => {
  const { requests, state, render } = guest(intro);
  const pending = requests[0];
  const button = idButton(render);
  assert.ok(button);
  assert.equal(pending.offerCardId, true);
  assert.equal(pending.signal.aborted, false);
  button.onClick();
  assert.equal(pending.signal.aborted, true);
  assert.equal(state.intent, '');
  assert.equal(render().focusPicker, true);
  assert.equal(render().picker.unavailable, false);
  const selected = { connected: true, card: { id: 'lw-111111112222' } };
  render().picker.onConnected(selected);
  pending.onProgress('Old card');
  pending.resolve({ ok: true, how: 'found-direct', authority: { connected: true, card: { id: 'lw-111111113333' } } });
  await Promise.resolve();
  assert.equal(state.directAttempt, selected);
  assert.equal(state.connectProgress, '');
  assert.equal(requests.length, 1);
});

test('an old ID entry cannot cancel a newer operation or interrupt a protected selection', () => {
  const { requests, state, render } = guest(intro);
  const button = idButton(render);
  const newer = new AbortController();
  state.connectRun.current = newer;
  button.onClick();
  assert.equal(newer.signal.aborted, false);
  assert.equal(requests[0].signal.aborted, false);
  assert.equal(state.detailsMode, '');
  for (const protectedState of [{ usbLocateBusy: true }, { pairingBusy: true }, { bridgeBusy: true },
    { hasRememberedAddress: true }, { hasKnownCard: true }, { link: { handoffCorrelation: 'active' } }]) {
    const operation = guest({ ...intro, ...protectedState });
    assert.equal(idButton(operation.render), undefined);
    assert.notEqual(operation.requests[0].offerCardId, true);
  }
});

test('Back restores the Wi-Fi choices and keeps the original IP form in Connection details', async () => {
  const { requests, state, render, address } = guest(intro);
  requests[0].resolve({ ok: false, reason: 'not-found', message: 'No reply' });
  await Promise.resolve();
  idButton(render).onClick();
  render().pickerControls().flat().find(control => control?.label === 'Back').onClick();
  assert.equal(render().focusPicker, false);
  assert.ok(idButton(render));
  assert.equal(address(), undefined, 'only one main address choice');
  render().detailsControls().find(control => control?.label === 'Enter a known card IP').onClick();
  assert.equal(state.detailsMode, 'find');
  assert.equal(requests.length, 1);
});

test('first-visit ID entry cannot replace a pairing, USB, recovery, setup network or another active operation', () => {
  for (const change of [
    { hasKnownCard: true }, { hasRememberedAddress: true }, { showSetupSteps: true }, { usbInspection: {} },
    { hasSetupHost: true }, { bridgeResult: {} }, { genericFirstRunVerdict: false }, { usbLocateBusy: true },
    { link: { handoffCorrelation: 'active' } }, { link: { discoveredCard: { id: 'lw-11111111a123' } } },
    { __LIGHTWEAVER_BUILD_TARGET__: 'card-local' },
  ]) assert.equal(idButton(guest({ ...intro, ...change }, false).render), undefined);
  const { state, render } = guest(intro, false);
  const old = idButton(render);
  assert.ok(old);
  const newer = new AbortController();
  state.connectRun.current = newer;
  old.onClick();
  assert.equal(render().focusPicker, false);
  assert.equal(newer.signal.aborted, false);
});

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
