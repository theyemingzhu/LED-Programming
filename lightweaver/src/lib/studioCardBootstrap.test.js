import test from 'node:test';
import assert from 'node:assert/strict';

import { bootstrapStudioCardConnection } from './studioCardBootstrap.js';
import { forgetPickerCard, rememberPickerCard } from './cardPicker.js';
import { singleGrantedEspPort } from './serialPortSelection.js';

function changedAddress(overrides = {}) {
  const paired = { id: 'lw-441bf681feb0', address: '192.168.18.70', pickerSelectionId: 'first' };
  const bootId = 'boot-usb';
  const next = '192.168.18.88';
  const calls = [];
  const reply = { cardId: paired.id, bootId, wifi: { transition: 'station', stationIp: next } };
  const options = {
    bootstrapLink: async () => ({ connected: false }),
    getLinkState: () => ({ operationGeneration: 1 }),
    canPushDirect: () => true,
    isConnected: () => false,
    readIdentity: () => paired,
    readHost: () => paired.address,
    readUpdateSession: () => null,
    candidateHosts: () => [paired.address],
    grantedPort: async () => { calls.push('grant'); return {}; },
    hello: async () => { calls.push('hello'); return reply; },
    probeTransport: async ({ host, expectedCardId, pinLocalHandoff }) => {
      calls.push(host);
      assert.equal(expectedCardId, paired.id);
      if (host !== next) return { connected: false };
      assert.equal(pinLocalHandoff, true);
      return { connected: true, host, card: paired, readiness: { bootId } };
    },
    activateTransport: probe => ({ ...probe, cardId: paired.id, bootId }),
    persistIdentity: value => { calls.push('save ' + value.address); },
    ...overrides,
  };
  return { options, calls, paired, next, reply };
}

function hostedCable(t) {
  const previous = globalThis.window;
  const stored = new Map();
  const storage = {
    get length() { return stored.size; },
    key: i => [...stored.keys()][i] ?? null,
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: key => stored.delete(key),
  };
  const page = { isSecureContext: true, location: { origin: 'https://led.mandalacodes.com', hash: '' }, localStorage: storage };
  page.top = page;
  globalThis.window = page;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { options, calls, paired, reply, next } = changedAddress({ canPushDirect: () => false });
  paired.acknowledgedAt = new Date(Date.now() - 180000).toISOString();
  storage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, ...paired }));
  storage.setItem('lw_card_picker_label_v1:lw-33333333c123', 'Label only');
  storage.setItem('lw_card_picker_card_v1:unrelated', 'Not a hardware ID');
  assert.ok(rememberPickerCard({ ...paired, host: paired.address }));
  const other = 'lw-22222222b123';
  const remember = () => rememberPickerCard({ id: other, host: '192.168.18.72' });
  const port = {
    getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
    open: async () => { calls.push('open B'); },
  };
  const serial = { getPorts: async () => { calls.push('grant'); return [port]; } };
  options.grantedPort = opts => singleGrantedEspPort(serial, opts);
  options.hello = async ({ port }) => { await port.open(); return { ...reply, cardId: other }; };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return { options, calls, paired, other, remember, port, serial, flush, next, reply, storage };
}

test('a Studio release reload lets slow Wi-Fi restore the saved card without opening a lone grant to another card', async t => {
  const { options, calls, paired, flush } = hostedCable(t);
  options.afterReleaseReload = true;
  options.readCardInventory = () => ({ session: { status: 'unauthenticated' }, cards: [], artworks: [] });
  options.probeTransport = async ({ host, expectedCardId }) => {
    calls.push(host);
    assert.equal(expectedCardId, paired.id);
    await new Promise(resolve => setTimeout(resolve, 680));
    return { connected: true, host, card: paired, readiness: { cardId: paired.id, bootId: 'wifi-A' } };
  };
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  t.mock.timers.tick(360);
  await flush();
  t.mock.timers.tick(320);
  assert.equal((await restoring).host, paired.address);
  assert.deepEqual(calls, [paired.address, 'save ' + paired.address]);
});

test('a Studio release reload retries a dropped Wi-Fi reply without a cable', async t => {
  const { options, calls, paired, flush } = hostedCable(t);
  options.afterReleaseReload = true;
  options.probeTransport = async ({ host }) => {
    calls.push(host);
    if (calls.length === 1) return { connected: false, reason: 'direct-unavailable', cause: new TypeError('reset') };
    return { connected: true, host, card: paired, readiness: { cardId: paired.id, bootId: 'wifi-A' } };
  };
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  t.mock.timers.tick(90);
  assert.equal((await restoring).host, paired.address);
  assert.deepEqual(calls, [paired.address, paired.address, 'save ' + paired.address]);
});

test('a manual reload retains USB recovery of a changed address with a matching boot', async () => {
  const { options, calls, paired, next } = changedAddress({ afterReleaseReload: false });
  assert.equal((await bootstrapStudioCardConnection(options)).host, next);
  assert.deepEqual(calls, [paired.address, 'grant', 'hello', next, 'save ' + next]);
});

test('a missed live route after a Studio release reload is a new recovery attempt', async () => {
  const { options, calls, paired, next } = changedAddress({ afterReleaseReload: true });
  options.getLinkState = () => ({
    state: 'reconnecting', reason: 'card-stopped-answering', transport: 'direct', host: paired.address,
    expectedCard: paired, validatedBootId: 'wifi-A', operationGeneration: 1, disconnectGeneration: 0,
  });
  options.reconnectSignal = new AbortController().signal;
  assert.equal((await bootstrapStudioCardConnection(options)).host, next);
  assert.deepEqual(calls, ['grant', 'hello', next, 'save ' + next]);
});

function accountCable(t) {
  const cable = hostedCable(t);
  const inventory = {
    session: { status: 'authenticated' }, cardsLoaded: true, artworksLoaded: true,
    cards: [{ cardId: cable.paired.id }], artworks: [{ cardId: cable.paired.id }, { cardId: null }],
  };
  cable.options.readCardInventory = () => inventory;
  return { ...cable, inventory };
}

for (const source of ['cards', 'artworks']) {
  test('automatic USB stays closed after another card from ' + source + ' is forgotten mid-lookup', async t => {
    const { options, calls, paired, other, inventory } = accountCable(t);
    inventory[source].push({ cardId: other });
    const restoring = bootstrapStudioCardConnection(options);
    inventory[source].pop();
    await restoring;
    assert.deepEqual(calls, [paired.address]);
  });

  test('automatic USB waits for ' + source + ' and refuses a newly listed second card', async t => {
    const { options, calls, paired, other, inventory, flush } = accountCable(t);
    inventory[source + 'Loaded'] = false;
    inventory[source] = [];
    const restoring = bootstrapStudioCardConnection(options);
    await flush();
    assert.deepEqual(calls, [paired.address]);
    inventory[source].push({ cardId: other });
    inventory[source + 'Loaded'] = true;
    t.mock.timers.tick(600);
    await restoring;
    assert.deepEqual(calls, [paired.address]);
  });
}

test('automatic USB stays closed on a signed-in lookup that never finished loading', async t => {
  const { options, calls, paired, inventory, flush } = accountCable(t);
  inventory.cardsLoaded = false;
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  t.mock.timers.tick(600);
  await restoring;
  assert.deepEqual(calls, [paired.address]);
});

test('automatic USB rechecks artwork links after USB enumeration', async t => {
  const { options, calls, paired, other, serial, port, inventory } = accountCable(t);
  serial.getPorts = async () => { calls.push('grant'); inventory.artworks.push({ cardId: other }); return [port]; };
  await bootstrapStudioCardConnection(options);
  assert.deepEqual(calls, [paired.address, 'grant']);
});

for (const outcome of ['cancelled', 'other card']) {
  test('automatic USB on a dropped live route checks the current account before opening, ' + outcome, async t => {
    const { options, calls, paired, other, inventory, flush } = accountCable(t);
    options.getLinkState = () => ({
      state: 'reconnecting', reason: 'card-stopped-answering', transport: 'direct', host: paired.address,
      expectedCard: paired, validatedBootId: 'wifi-A', operationGeneration: 1, disconnectGeneration: 0,
    });
    const controller = new AbortController();
    options.reconnectSignal = controller.signal;
    inventory.cardsLoaded = false;
    const restoring = bootstrapStudioCardConnection(options);
    await flush();
    inventory.cardsLoaded = true;
    if (outcome === 'cancelled') controller.abort();
    else {
      inventory.cards.push({ cardId: other });
      t.mock.timers.tick(600);
    }
    await restoring;
    assert.deepEqual(calls, []);
  });
}

test('automatic USB rechecks the latest account before an adapter retry', async t => {
  const { options, calls, paired, other, port, inventory, flush } = accountCable(t);
  delete options.hello;
  port.open = async () => {
    calls.push('open');
    throw new DOMException('Driver still releasing', 'NetworkError');
  };
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  inventory.cards.push({ cardId: other });
  t.mock.timers.tick(200);
  await restoring;
  assert.deepEqual(calls, [paired.address, 'grant', 'open']);
});

test('automatic USB waiting on the account cannot delay or outlive a Wi-Fi win', async t => {
  const { options, calls, paired, inventory, flush } = accountCable(t);
  inventory.session = { status: 'loading' };
  options.probeTransport = async ({ host }) => {
    calls.push(host);
    await new Promise(resolve => setTimeout(resolve, 450));
    return { connected: true, host, card: paired, readiness: { bootId: 'wifi-A' } };
  };
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  t.mock.timers.tick(360);
  await flush();
  t.mock.timers.tick(90);
  assert.equal((await restoring).host, paired.address);
  inventory.session = { status: 'authenticated' };
  t.mock.timers.tick(600);
  await flush();
  assert.deepEqual(calls, [paired.address, 'save ' + paired.address]);
});

for (const session of [
  { status: 'unauthenticated' }, { status: 'loading', signedOutConfirmed: true }, { status: 'error', error: { state: 'offline' } },
]) {
  test('automatic USB can use a single local pairing immediately with session ' + session.status, async t => {
    const { options, calls, paired, inventory, reply, next } = accountCable(t);
    Object.assign(inventory, { session, cards: [], artworks: [], cardsLoaded: false, artworksLoaded: false });
    options.hello = async () => { calls.push('hello A'); return reply; };
    assert.equal((await bootstrapStudioCardConnection(options)).host, next);
    assert.deepEqual(calls, [paired.address, 'grant', 'hello A', next, 'save ' + next]);
  });
}

for (const status of ['unauthenticated', 'offline', 'authenticated']) {
  test('automatic USB can recover one paired card when the account check finishes ' + status, async t => {
    const { options, calls, paired, inventory, reply, next, flush } = accountCable(t);
    inventory.session = { status: 'loading' };
    inventory.cardsLoaded = inventory.artworksLoaded = false;
    options.hello = async () => { calls.push('hello A'); return reply; };
    const restoring = bootstrapStudioCardConnection(options);
    await flush();
    assert.deepEqual(calls, [paired.address]);
    t.mock.timers.tick(500);
    inventory.session = status === 'offline' ? { status: 'error', error: { state: 'offline' } } : { status };
    inventory.cardsLoaded = inventory.artworksLoaded = status === 'authenticated';
    t.mock.timers.tick(100);
    assert.equal((await restoring).host, next);
    assert.deepEqual(calls, [paired.address, 'grant', 'hello A', next, 'save ' + next]);
  });
}

for (const forget of [false, true]) {
  test('an old paired address answers after 600 ms without opening another known card, forget=' + forget, async t => {
    const { options, calls, paired, other, remember, flush } = hostedCable(t);
    assert.ok(remember());
    options.probeTransport = async ({ host, expectedCardId }) => {
      calls.push(host);
      assert.equal(expectedCardId, paired.id);
      await new Promise(resolve => setTimeout(resolve, 600));
      return { connected: true, host, card: paired, readiness: { cardId: paired.id, bootId: 'wifi-A' } };
    };
    const restoring = bootstrapStudioCardConnection(options);
    await flush();
    if (forget) assert.ok(forgetPickerCard(other));
    t.mock.timers.tick(360);
    await flush();
    t.mock.timers.tick(240);
    assert.equal((await restoring).host, paired.address);
    assert.deepEqual(calls, [paired.address, 'save ' + paired.address]);
  });
}

for (const fault of ['broken record', 'missing record', 'mismatched id', 'length throws', 'key throws', 'key disappears']) {
  test('an uncertain picker registry prevents automatic USB when ' + fault, async t => {
    const { options, calls, paired, other, storage } = hostedCable(t);
    const key = 'lw_card_picker_card_v1:' + other;
    storage.setItem(key, fault === 'broken record' ? '{' : fault === 'missing record' ? '' : JSON.stringify({ id: paired.id }));
    const fail = () => { throw new Error('Storage denied'); };
    if (fault === 'length throws') Object.defineProperty(storage, 'length', { get: fail });
    if (fault === 'key throws') storage.key = fail;
    if (fault === 'key disappears') storage.key = () => null;
    await bootstrapStudioCardConnection(options);
    assert.deepEqual(calls, [paired.address]);
  });
}

test('a new lookup after Forget can still recover the one paired card over an authorized cable', async t => {
  const { options, calls, paired, other, remember, reply, next } = hostedCable(t);
  assert.ok(remember());
  assert.ok(forgetPickerCard(other));
  options.hello = async () => { calls.push('hello A'); return reply; };
  assert.equal((await bootstrapStudioCardConnection(options)).host, next);
  assert.deepEqual(calls, [paired.address, 'grant', 'hello A', next, 'save ' + next]);
});

test('a second remembered card does not block the saved Wi-Fi retry', async t => {
  const { options, calls, paired, remember, flush } = hostedCable(t);
  assert.ok(remember());
  options.probeTransport = async ({ host, signal }) => {
    calls.push(host);
    if (calls.length > 1) return { connected: true, host, card: paired, readiness: { bootId: 'wifi-A' } };
    return new Promise(resolve => signal.addEventListener('abort', () => resolve({ connected: false }), { once: true }));
  };
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  t.mock.timers.tick(1200);
  assert.equal((await restoring).host, paired.address);
  assert.deepEqual(calls, [paired.address, paired.address, 'save ' + paired.address]);
});

test('a missed live route cannot open another known card over USB', async t => {
  const { options, calls, paired, remember } = hostedCable(t);
  assert.ok(remember());
  options.getLinkState = () => ({
    state: 'reconnecting', reason: 'card-stopped-answering', transport: 'direct', host: paired.address,
    expectedCard: paired, validatedBootId: 'wifi-A', operationGeneration: 1, disconnectGeneration: 0,
  });
  options.reconnectSignal = new AbortController().signal;
  await bootstrapStudioCardConnection(options);
  assert.deepEqual(calls, []);
});

test('a second card remembered during USB enumeration blocks the hello', async t => {
  const { options, calls, paired, port, serial, remember } = hostedCable(t);
  serial.getPorts = async () => { calls.push('grant'); remember(); return [port]; };
  await bootstrapStudioCardConnection(options);
  assert.deepEqual(calls, [paired.address, 'grant']);
});

test('a second card remembered during a failed CH340 open blocks the automatic retry', async t => {
  const { options, calls, paired, port, remember, flush } = hostedCable(t);
  delete options.hello;
  port.open = async () => {
    calls.push('open');
    throw new DOMException('Driver still releasing', 'NetworkError');
  };
  const restoring = bootstrapStudioCardConnection(options);
  await flush();
  assert.deepEqual(calls, [paired.address, 'grant', 'open']);
  assert.ok(remember());
  t.mock.timers.tick(200);
  await restoring;
  assert.deepEqual(calls, [paired.address, 'grant', 'open']);
});

test('stale DHCP address heals with one authorized hello and one independent same-boot LAN check', async () => {
  const { options, calls, paired, next } = changedAddress();
  assert.equal((await bootstrapStudioCardConnection(options)).connected, true);
  assert.deepEqual(calls, [paired.address, 'grant', 'hello', next, 'save ' + next]);
});

test('a dropped verification after DHCP can repeat only the same read while the pairing is current', async () => {
  for (const scenario of ['lost', 'timeout', 'switched', 'cancelled during pause']) {
    const { options, calls, paired, next } = changedAddress();
    const probe = options.probeTransport;
    let reads = 0;
    options.probeTransport = async args => {
      const result = await probe(args);
      if (args.host !== next || ++reads > 1) return result;
      if (scenario === 'switched') paired.pickerSelectionId = 'other';
      if (scenario === 'cancelled during pause') setTimeout(() => { paired.pickerSelectionId = 'other'; }, 25);
      const cause = scenario === 'timeout' ? new DOMException('Timed out', 'AbortError') : new TypeError('reset');
      return { connected: false, reason: 'direct-unavailable', cause };
    };
    await bootstrapStudioCardConnection(options);
    const success = scenario === 'lost' || scenario === 'timeout';
    assert.deepEqual(calls, [paired.address, 'grant', 'hello', next, ...(success ? [next, 'save ' + next] : [])], scenario);
  }
});

test('only a top-level secure Studio tab can reuse its website USB grant for a paired card', async t => {
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  for (const scenario of ['hosted', 'other origin', 'different port', 'insecure', 'embedded', 'unpaired', 'install', 'unavailable']) {
    const origin = scenario === 'other origin' ? 'https://example.org'
      : scenario === 'different port' ? 'https://led.mandalacodes.com:8443' : 'https://led.mandalacodes.com';
    const page = { isSecureContext: scenario !== 'insecure', location: { origin, hash: '' } };
    page.top = scenario === 'embedded' ? {} : page;
    globalThis.window = page;
    const { calls, options, paired, next } = changedAddress({ canPushDirect: () => false });
    paired.exactWritesRequired = true;
    const probe = options.probeTransport;
    options.probeTransport = async args => {
      const result = await probe(args);
      if (result.connected) result.readiness.capabilities = { exactWrites: { version: 1 } };
      return result;
    };
    if (scenario === 'unpaired') options.readIdentity = () => null;
    if (scenario === 'install') options.locationHash = '#screen=flash&mode=install';
    if (scenario === 'unavailable') options.grantedPort = async () => null;
    await bootstrapStudioCardConnection(options);
    if (scenario === 'hosted') {
      assert.deepEqual(calls, [paired.address, 'grant', 'hello', next, 'save ' + next]);
    } else {
      assert.deepEqual(calls, scenario === 'unpaired' ? [] : [paired.address], scenario);
    }
  }
});

test('one dropped link rechecks only a changed address and cannot revive a superseded connection', async () => {
  for (const scenario of ['moved', 'same address', 'bridge', 'switch', 'disconnect', 'cancel', 'install', 'new boot', 'retired boot']) {
    const { options, paired, reply, next, calls } = changedAddress();
    const controller = new AbortController();
    const link = {
      state: 'reconnecting', reason: 'card-stopped-answering', transport: 'direct', host: paired.address,
      expectedCard: { ...paired }, validatedBootId: reply.bootId, operationGeneration: 1, disconnectGeneration: 0,
    };
    options.getLinkState = () => ({ ...link });
    options.reconnectSignal = controller.signal;
    options.bootstrapLink = () => assert.fail('existing links already own their retries');
    options.candidateHosts = () => assert.fail('do not start another address search');
    if (scenario === 'same address') reply.wifi.stationIp = paired.address;
    if (scenario === 'bridge') link.transport = 'bridge';
    if (scenario === 'install') options.readUpdateSession = () => ({ phase: 'sending' });
    if (scenario === 'retired boot') link.retiredBootId = reply.bootId;
    const probe = options.probeTransport;
    options.probeTransport = async args => {
      const result = await probe(args);
      if (scenario === 'disconnect') link.disconnectGeneration++;
      if (scenario === 'cancel') controller.abort();
      if (scenario === 'switch') paired.pickerSelectionId = 'another';
      if (scenario === 'new boot') result.readiness.bootId = 'other';
      return result;
    };
    if (scenario !== 'moved') options.activateTransport = () => assert.fail(scenario);
    await bootstrapStudioCardConnection(options);
    if (scenario === 'moved') assert.deepEqual(calls, ['grant', 'hello', next, 'save ' + next]);
    if (scenario === 'same address') assert.deepEqual(calls, ['grant', 'hello']);
    if (scenario === 'bridge' || scenario === 'install') assert.deepEqual(calls, []);
    if (['switch', 'disconnect', 'cancel', 'new boot', 'retired boot'].includes(scenario)) {
      assert.deepEqual(calls, ['grant', 'hello', next], scenario);
    }
  }
});

test('a reset connection to the saved station takes one more read before USB, including on the installer', async () => {
  for (const scenario of ['cold', 'recent', 'installer']) {
    const { options, paired, calls } = changedAddress();
    if (scenario === 'recent') paired.acknowledgedAt = new Date().toISOString();
    if (scenario === 'installer') options.locationHash = '#screen=card&section=install';
    options.candidateHosts = () => [paired.address, 'lightweaver.local', '192.168.4.1'];
    options.probeTransport = async ({ host, expectedCardId }) => {
      calls.push(host);
      assert.equal(expectedCardId, paired.id);
      if (calls.length === 1) return { connected: false, reason: 'direct-unavailable', cause: new TypeError('reset') };
      return { connected: true, host, card: paired, readiness: { bootId: 'same' } };
    };
    assert.equal((await bootstrapStudioCardConnection(options)).host, paired.address, scenario);
    assert.deepEqual(calls, [paired.address, paired.address, 'save ' + paired.address], scenario);
  }
});

test('a dropped first reply and a delayed Wi-Fi recheck do not open the authorized USB cable', async () => {
  const { options, paired, calls, reply } = changedAddress();
  reply.wifi.stationIp = paired.address;
  options.probeTransport = async ({ host, expectedCardId }) => {
    calls.push(host);
    assert.equal(expectedCardId, paired.id);
    if (calls.length === 1) return { connected: false, reason: 'direct-unavailable', cause: new TypeError('reset') };
    // The one recheck takes longer than the ordinary silent-address lead.
    await new Promise(resolve => setTimeout(resolve, 420));
    return { connected: true, host, card: paired, readiness: { bootId: reply.bootId } };
  };
  assert.equal((await bootstrapStudioCardConnection(options)).host, paired.address);
  assert.deepEqual(calls, [paired.address, paired.address, 'save ' + paired.address]);
});

test('an interrupted station read cannot retry after a switch or override an explicit refusal', async () => {
  for (const scenario of ['lost twice', 'refused', 'malformed', 'wrong-card', 'switch', 'busy', 'update', 'exact writes missing']) {
    const { options, paired, calls } = changedAddress({
      grantedPort: async () => null,
      getLinkState: () => ({ connected: false, operationGeneration: 1 }),
    });
    const count = scenario === 'lost twice' ? 2 : 1;
    if (scenario === 'exact writes missing') paired.exactWritesRequired = true;
    if (scenario === 'update') options.readUpdateSession = () => ({ mode: 'usb' });
    let busy = false;
    options.probesHeld = () => busy;
    options.probeTransport = async ({ host }) => {
      calls.push(host);
      if (scenario === 'busy') setTimeout(() => { busy = true; }, 20);
      if (scenario === 'switch') setTimeout(() => { paired.pickerSelectionId = 'changed'; }, 20);
      if (scenario === 'wrong-card') return { connected: false, reason: 'wrong-card' };
      if (scenario === 'exact writes missing') return { connected: true, card: paired, readiness: { bootId: 'same' } };
      const cause = scenario === 'refused' ? new Error('HTTP 403') : scenario === 'malformed' ? new SyntaxError('JSON') : new TypeError('reset');
      return { connected: false, reason: 'direct-unavailable', cause };
    };
    assert.equal((await bootstrapStudioCardConnection(options)).connected, false, scenario);
    assert.deepEqual(calls, Array(count).fill(paired.address), scenario);
  }
});

test('a recent station reply during Layout startup avoids the hotspot and other hostnames', async () => {
  const { options, paired, calls } = changedAddress();
  paired.acknowledgedAt = new Date().toISOString();
  options.candidateHosts = () => [paired.address, 'gallery.local', 'lightweaver.local', '192.168.4.1'];
  options.probeTransport = async ({ host }) => {
    calls.push(host);
    if (host !== paired.address) return { connected: false };
    await new Promise(resolve => setTimeout(resolve, 310));
    return { connected: true, host, card: paired, readiness: { bootId: 'same' } };
  };
  assert.equal((await bootstrapStudioCardConnection(options)).host, paired.address);
  assert.deepEqual(calls, [paired.address, 'save ' + paired.address]);
});

test('a recent working address gets through a delayed first reply without opening USB', async () => {
  const { options, paired, calls } = changedAddress();
  paired.acknowledgedAt = new Date().toISOString();
  options.probeTransport = async ({ host }) => {
    calls.push(host);
    if (host !== paired.address) return { connected: false };
    await new Promise(resolve => setTimeout(resolve, 1040));
    return { connected: true, host, card: paired };
  };
  const result = await bootstrapStudioCardConnection(options);
  assert.equal(result.host, paired.address);
  assert.deepEqual(calls, [paired.address, 'save ' + paired.address]);
});

test('a silent first read from a recently used card gets one fresh status read before opening USB', { timeout: 3000 }, async () => {
  const { options, paired, calls } = changedAddress();
  paired.acknowledgedAt = new Date().toISOString();
  let stalled;
  options.probeTransport = async ({ host, signal, expectedCardId }) => {
    calls.push(host);
    assert.equal(expectedCardId, paired.id);
    if (!stalled) {
      stalled = signal;
      return new Promise(resolve => signal.addEventListener('abort', () => resolve({ connected: false })));
    }
    return { connected: true, host, card: paired, readiness: { bootId: 'same' } };
  };
  assert.equal((await bootstrapStudioCardConnection(options)).host, paired.address);
  assert.equal(stalled.aborted, true);
  assert.deepEqual(calls, [paired.address, paired.address, 'save ' + paired.address]);
});

test('an older Wi-Fi pairing still recovers a silent first read without a cable', { timeout: 4000 }, async () => {
  await Promise.all(['', '#screen=card&section=install'].map(async locationHash => {
    const { options, paired, calls } = changedAddress({ locationHash, grantedPort: async () => null });
    paired.acknowledgedAt = new Date(Date.now() - 86400000).toISOString();
    let first;
    options.probeTransport = async ({ host, signal, expectedCardId }) => {
      calls.push(host);
      assert.equal(expectedCardId, paired.id);
      if (first) return { connected: true, host, card: paired, readiness: { bootId: 'same' } };
      first = signal;
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve({ connected: false }), 2500);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve({ connected: false }); });
      });
    };
    assert.equal((await bootstrapStudioCardConnection(options)).host, paired.address);
    assert.equal(first.aborted, true);
    assert.deepEqual(calls, [paired.address, paired.address, 'save ' + paired.address]);
  }));
});

test('a refused recent address can use the cable while another lookup is silent', { timeout: 1000 }, async () => {
  const { options, paired, next } = changedAddress();
  paired.acknowledgedAt = new Date().toISOString();
  const probe = options.probeTransport;
  options.candidateHosts = () => [paired.address, 'lightweaver.local'];
  options.probeTransport = args => args.host === 'lightweaver.local'
    ? new Promise(resolve => args.signal.addEventListener('abort', () => resolve({ connected: false })))
    : probe(args);
  const result = await bootstrapStudioCardConnection(options);
  assert.equal(result.host, next);
});

test('a silent old IP does not delay USB recovery for a full network timeout', { timeout: 1500 }, async () => {
  const { options, next, paired } = changedAddress();
  let oldSignal;
  const probe = options.probeTransport;
  options.probeTransport = args => {
    if (args.host !== paired.address) return probe(args);
    oldSignal = args.signal;
    return new Promise(resolve => args.signal.addEventListener('abort', () => resolve({ connected: false })));
  };
  const result = await bootstrapStudioCardConnection(options);
  assert.equal(result.host, next);
  assert.equal(oldSignal.aborted, true);
});

test('a late LAN win cancels a USB read without accepting a second address', { timeout: 1500 }, async () => {
  const { options, next, paired, calls, reply } = changedAddress();
  let finish, usbSignal;
  options.probeTransport = async ({ host }) => {
    calls.push(host);
    return new Promise(resolve => { finish = () => resolve({ connected: true, host, card: paired }); });
  };
  options.hello = async ({ signal }) => {
    usbSignal = signal;
    finish();
    return new Promise(resolve => signal.addEventListener('abort', () => resolve(reply)));
  };
  const result = await bootstrapStudioCardConnection(options);
  assert.equal(result.host, paired.address);
  assert.equal(usbSignal.aborted, true);
  assert.ok(!calls.includes(next));
});

test('normal Wi-Fi, an update, inspection or a missing grant never open a background port', async () => {
  for (const override of [
    { probeTransport: async () => ({ connected: true }) },
    { locationHash: '#screen=flash&mode=install' },
    { locationHash: '#screen=card&section=install' },
    { readUpdateSession: () => ({ phase: 'sending' }) },
    { canPushDirect: () => false },
    { probesHeld: () => true },
    { grantedPort: async () => null },
    { grantedPort: async () => ({ readable: {} }) },
  ]) {
    const { options, calls } = changedAddress(override);
    await bootstrapStudioCardConnection(options);
    assert.ok(!calls.includes('hello'));
  }
});

test('automatic USB address recovery cannot pair the wrong card, follow a hotspot, or accept a stale response', async () => {
  for (const failure of ['wrong USB', 'wrong LAN', 'hotspot', 'joining', 'other boot', 'picker', 'busy', 'inspection', 'unplugged']) {
    const { options, calls, paired, reply, next } = changedAddress();
    let held = false;
    options.probesHeld = () => held;
    const current = { ...paired };
    options.readIdentity = () => current;
    let operationGeneration = 1;
    options.getLinkState = () => ({ connected: false, operationGeneration });
    options.hello = async () => {
      if (failure === 'wrong USB') reply.cardId = 'lw-001122334455';
      if (failure === 'hotspot') reply.wifi.stationIp = '192.168.4.1';
      if (failure === 'joining') reply.wifi.transition = 'joining';
      if (failure === 'picker') current.pickerSelectionId = 'second';
      if (failure === 'busy') operationGeneration++;
      if (failure === 'inspection') held = true;
      if (failure === 'unplugged') throw Error('gone');
      return reply;
    };
    const probe = options.probeTransport;
    options.probeTransport = async args => {
      const found = await probe(args);
      if (found.connected && failure === 'other boot') found.readiness.bootId = 'stale';
      if (found.connected && failure === 'wrong LAN') found.card = { id: 'lw-001122334455' };
      return found;
    };
    options.activateTransport = () => assert.fail('must not activate: ' + failure);
    const observations = [];
    options.onOtherUsbCard = observation => observations.push(observation.hello.cardId);
    assert.equal((await bootstrapStudioCardConnection(options)).connected, false, failure);
    assert.deepEqual(observations, failure === 'wrong USB' ? ['lw-001122334455'] : [], failure);
    assert.equal(calls.includes(next), ['wrong LAN', 'other boot'].includes(failure), failure);
  }
});

test('Studio reload restores its persisted exact card through direct transport', async () => {
  const calls = [];
  let persisted = null;
  const authority = {
    connected: true,
    host: '192.168.18.70',
    cardId: 'lw-card-a',
    bootId: 'boot-new',
    // A real transport authority publishes host/cardId/bootId and the observed
    // card — never a top-level buildId. Keep the fake honest about that.
    card: { id: 'lw-card-a', name: 'Lightweaver' },
  };
  const result = await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => ({ id: 'lw-card-a', name: 'Saved card' }),
    readHost: () => 'lightweaver.local',
    candidateHosts: () => ['192.168.18.70', 'lightweaver.local'],
    probeTransport: async options => { calls.push(options); return authority; },
    activateTransport: probe => probe,
    persistIdentity: value => { persisted = value; return true; },
  });

  assert.equal(result, authority);
  assert.deepEqual(calls.map(({ host, expectedCardId }) => ({ host, expectedCardId })), [
    { host: '192.168.18.70', expectedCardId: 'lw-card-a' },
  ]);
  assert.equal(persisted.id, 'lw-card-a');
  assert.equal(persisted.address, '192.168.18.70');
  assert.equal(persisted.bootId, 'boot-new');
});

test('Studio falls through stale hosts until the exact paired card answers', async () => {
  const calls = [];
  const result = await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => ({ id: 'lw-card-a', address: '192.168.18.70' }),
    readHost: () => 'lightweaver.local',
    candidateHosts: () => ['lightweaver.local', '192.168.18.70'],
    probeTransport: async ({ host }) => {
      calls.push(host);
      return host === '192.168.18.70'
        ? { connected: true, host, cardId: 'lw-card-a', card: { id: 'lw-card-a' } }
        : { connected: false, reason: 'direct-unavailable' };
    },
    activateTransport: probe => probe,
    persistIdentity: () => true,
  });
  assert.equal(result.connected, true);
  assert.deepEqual(calls, ['lightweaver.local', '192.168.18.70']);
});

test('a silent remembered route cannot hold up a matching alternate or activate a late reply', { timeout: 1000 }, async () => {
  const calls = [];
  const activations = [];
  const remembered = { id: 'lw-card-a', address: '192.168.18.70' };
  const matching = { connected: true, host: 'lightweaver.local', cardId: remembered.id };
  let firstSignal;
  const result = await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => remembered,
    candidateHosts: () => [remembered.address, '192.168.4.1', matching.host],
    probeTransport: async ({ host, expectedCardId, signal }) => {
      assert.equal(expectedCardId, remembered.id);
      calls.push(host);
      if (host === remembered.address) {
        firstSignal = signal;
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        return { ...matching, host };
      }
      if (host === '192.168.4.1') return { connected: false, reason: 'wrong-card' };
      return matching;
    },
    activateTransport: probe => { activations.push(probe); return probe; },
    persistIdentity: () => true,
  });
  assert.equal(result, matching);
  assert.deepEqual(calls, [remembered.address, '192.168.4.1', matching.host]);
  assert.deepEqual(activations, [matching]);
  assert.equal(firstSignal.aborted, true);
});

test('Studio never races direct transport against a restored bridge', async () => {
  let directCalls = 0;
  const bridge = { state: 'connected-bridge' };
  const result = await bootstrapStudioCardConnection({
    bootstrapLink: async () => bridge,
    isConnected: state => state.state === 'connected-bridge',
    probeTransport: async () => { directCalls += 1; },
  });
  assert.equal(result, bridge);
  assert.equal(directCalls, 0);
});

test('Studio does not well-known-probe an unpaired card during Install or an in-flight update', async () => {
  let directCalls = 0;
  const readStatus = async () => { directCalls += 1; };
  await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => null,
    canPushDirect: () => true,
    locationHash: '#screen=card&section=install',
    readStatus,
  });
  assert.equal(directCalls, 0);
  await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => null,
    canPushDirect: () => true,
    locationHash: '#screen=card&section=setup',
    readUpdateSession: () => '{"phase":"valid"}',
    readStatus,
  });
  assert.equal(directCalls, 0);
});

test('Studio does not probe an unpaired card when this page cannot reach the LAN', async () => {
  let directCalls = 0;
  await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => null,
    canPushDirect: () => false,
    readStatus: async () => { directCalls += 1; },
  });
  assert.equal(directCalls, 0);
});

test('Studio probes only well-known hosts for a plugged-in card this browser has never paired', async () => {
  const calls = [];
  const reports = [];
  let persistCalls = 0;
  const status = {
    app: 'Lightweaver',
    cardId: 'lw-plugged-in',
    bootId: 'boot-first',
  };
  const foundUnpaired = {
    state: 'disconnected',
    reason: 'found-unpaired',
    host: 'lightweaver.local',
    discoveredCard: { id: 'lw-plugged-in' },
  };
  const result = await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => null,
    canPushDirect: () => true,
    unpairedHosts: ['lightweaver.local', '192.168.4.1'],
    readStatus: async options => { calls.push(options); return status; },
    reportStatus: report => { reports.push(report); },
    getLinkState: () => foundUnpaired,
    activateTransport: probe => probe,
    persistIdentity: () => { persistCalls += 1; return true; },
  });
  assert.equal(result, foundUnpaired);
  assert.deepEqual(calls, [
    { host: 'lightweaver.local', transport: 'direct', timeoutMs: 900 },
  ]);
  assert.deepEqual(reports, [{
    connected: true,
    host: 'lightweaver.local',
    status,
    allowAdopt: false,
  }]);
  assert.equal(persistCalls, 0);
});

test('an unpaired probe does not sweep past the well-known card addresses', async () => {
  const calls = [];
  await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => null,
    canPushDirect: () => true,
    unpairedHosts: ['lightweaver.local', '192.168.4.1'],
    readStatus: async options => {
      calls.push(options.host);
      throw new Error('unreachable');
    },
  });
  assert.deepEqual(calls, ['lightweaver.local', '192.168.4.1']);
});

// F13. This test used to assert the opposite — that a reload must KEEP the
// remembered build so a reflash "stays visible" — and the code it protected is
// what stranded Adrian's card on 2026-09-07. That code did not keep the note;
// it tore it: the live `card` was spread in, carrying its buildNumber, while
// only firmwareVersion and buildId were pinned back to the remembered ones. So
// after the 1524 → 1548 update the stored record held build number 1548 beside
// the buildId of 1524 — a firmware identity describing no build that has ever
// existed — and every firmware comparison in Studio refused the card in front
// of him.
//
// A same-id firmware change is what an official update always produces. The
// change worth stopping for is a DIFFERENT CARD, and that is unreachable here:
// `connectTransport` is given the remembered id and refuses any other as
// `wrong-card`. So the note is brought current, whole.
test('Studio reload writes down the firmware the card is actually running, whole', async () => {
  let persisted = null;
  await bootstrapStudioCardConnection({
    bootstrapLink: async () => ({ state: 'disconnected' }),
    isConnected: () => false,
    readIdentity: () => ({
      id: 'lw-card-a', firmwareVersion: '1.0.0', buildId: 'a'.repeat(40), buildNumber: 1524,
    }),
    readHost: () => 'lightweaver.local',
    candidateHosts: () => ['lightweaver.local'],
    probeTransport: async () => ({
      connected: true,
      host: 'lightweaver.local',
      cardId: 'lw-card-a',
      bootId: 'boot-new',
      // The card now answers on a newer signed build: it was updated.
      card: {
        id: 'lw-card-a', firmwareVersion: '1.1.0', buildId: 'b'.repeat(40), buildNumber: 1548,
      },
    }),
    activateTransport: probe => probe,
    persistIdentity: value => { persisted = value; return true; },
  });
  // All three firmware fields move together, or the record describes a build
  // that never existed.
  assert.equal(persisted.buildId, 'b'.repeat(40));
  assert.equal(persisted.firmwareVersion, '1.1.0');
  assert.equal(persisted.buildNumber, 1548);
  // The pairing itself is untouched — this is the same card.
  assert.equal(persisted.id, 'lw-card-a');
  assert.equal(persisted.bootId, 'boot-new');
});
