import test from 'node:test';
import assert from 'node:assert/strict';
import { helloUsbCard } from './usbCardHello.js';
import { chooseUsbCard, readUsbCards } from './usbCards.js';
import { serialPortCleanupState } from './flashConnection.js';
import { canReuseUsbHello, connectHelloCardOverWifi, describeUsbHello, usbHelloNextStep } from './usbCardHelloFollowUp.js';

const GOOD = {
  cardId: 'lw-b0fe81f61b44', bootId: 'boot-1', firmwareVersion: '1.2.19', buildId: 'a'.repeat(40),
  buildNumber: 3205, freshInstallEligible: false, ok: true,
  wifi: { transition: 'station', stationIp: '192.168.18.70', apActive: false },
};

// reply(request) returns an array of lines (objects or raw strings) to emit.
function fakePort(reply, { openFails = false } = {}) {
  const decoder = new TextDecoder();
  const port = { writes: [], closed: 0, opened: 0 };
  let controller; let input = '';
  port.open = async () => {
    port.opened += 1;
    if (openFails) throw new Error('busy');
    port.readable = new ReadableStream({ start(c) { controller = c; } });
    port.writable = new WritableStream({ write(bytes) {
      input += decoder.decode(bytes, { stream: true });
      let end;
      while ((end = input.indexOf('\n')) >= 0) {
        const request = JSON.parse(input.slice(0, end)); input = input.slice(end + 1);
        port.writes.push(request);
        for (const line of reply(request, controller) || []) {
          controller.enqueue(new TextEncoder().encode((typeof line === 'string' ? line : JSON.stringify(line)) + '\n'));
        }
      }
    } });
  };
  port.close = async () => { port.closed += 1; };
  return port;
}
const ok = (request, extra = {}) => ({ ...GOOD, protocol: 'lightweaver-usb-wifi', version: 1, id: request.id, command: 'hello', ...extra });

function nativeCable(reply = request => [ok(request)]) {
  const port = fakePort(reply);
  const history = [];
  port.getInfo = () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 });
  port.setSignals = async lines => { history.push(lines); };
  port.close = async () => { history.push('close'); port.closed++; port.readable = port.writable = null; };
  return { port, history };
}

function pairedCable(extra = {}) {
  const { port, history } = nativeCable(request => [ok(request, extra)]);
  const controller = new AbortController();
  const paired = { id: GOOD.cardId, pickerSelectionId: 'chosen' };
  const link = {
    state: 'connected-direct', card: paired, expectedCard: paired, host: 'card.invalid',
    validatedBootId: GOOD.bootId, operationGeneration: 2, disconnectGeneration: 1,
    readiness: { ...GOOD, app: 'Lightweaver', provisioningContractVersion: 1, runtimePhase: 'ready',
      knownGoodProject: true, commandReady: true, outputReady: true, projectId: 'mandala' },
  };
  const current = structuredClone(link);
  const selection = { paired, current: () => true, operationGeneration: link.operationGeneration };
  const check = { link, selection, currentLink: () => current };
  const serial = { requestPort: async () => port, getPorts: async () => [port] };
  return { port, history, controller, current, check, options: { serial, signal: controller.signal, pairedCheck: check } };
}

test('the deliberate paired USB check releases exactly the current native boot after one hello', async () => {
  const { port, history, options } = pairedCable();
  assert.equal((await chooseUsbCard(options)).card.usb.hello.bootId, GOOD.bootId);
  assert.deepEqual(history, [{ requestToSend: false }, { dataTerminalReady: false }, 'close']);
  assert.deepEqual(port.writes.map(item => item.command), ['hello']);
  assert.equal(port.opened, 1);
});

test('a passive, unpaired, stale or different USB reply never opts into a paired line release', async () => {
  for (const scenario of ['passive', 'unpaired', 'other card', 'different boot', 'stale', 'changed selection',
    'reconnecting', 'new operation', 'disconnected', 'different host', 'obsolete chooser']) {
    const { history, check, current, options } = pairedCable(scenario === 'other card' ? { cardId: 'lw-123456abcdef' }
      : scenario === 'different boot' ? { bootId: 'new-boot' } : {});
    if (scenario === 'unpaired') check.selection.paired = null;
    if (scenario === 'stale') current.missedPings = 1;
    if (scenario === 'changed selection') current.expectedCard.pickerSelectionId = 'selected-again';
    if (scenario === 'reconnecting') current.requiresStableRevalidation = true;
    if (scenario === 'new operation') current.operationGeneration++;
    if (scenario === 'disconnected') current.disconnectGeneration++;
    if (scenario === 'different host') current.host = 'changed.invalid';
    if (scenario === 'obsolete chooser') check.currentLink = () => null;
    if (scenario === 'passive') await readUsbCards(options);
    else await chooseUsbCard(options);
    assert.deepEqual(history, ['close'], scenario);
  }
});

test('the paired USB chooser cannot drop DTR after RTS is rejected, cancelled, superseded or stalled', async () => {
  for (const scenario of ['rejected', 'cancelled', 'superseded', 'new boot', 'stalled']) {
    const { port, history, check, controller, current, options } = pairedCable();
    let finish;
    port.setSignals = async lines => {
      history.push(lines);
      if (scenario === 'rejected') throw new Error('RTS unavailable');
      if (scenario === 'cancelled') controller.abort();
      if (scenario === 'superseded') check.selection.current = () => false;
      if (scenario === 'new boot') current.validatedBootId = current.readiness.bootId = 'new-boot';
      if (scenario === 'stalled') await new Promise(resolve => { finish = resolve; });
    };
    const result = await chooseUsbCard(options);
    if (scenario === 'cancelled') assert.equal(result.cancelled, true);
    if (scenario === 'stalled') {
      assert.equal(result.ok, false);
      assert.equal(serialPortCleanupState(port), 'pending');
      assert.equal(port.closed, 0);
      finish();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(serialPortCleanupState(port), '');
    }
    assert.deepEqual(history, [{ requestToSend: false }, 'close'], scenario);
    assert.deepEqual(port.writes.map(item => item.command), ['hello']);
  }
});

test('a first-use native hello releases RTS before DTR, never in a combined request or before identifying the cable', async () => {
  const { port, history } = nativeCable();
  port.setSignals = async lines => {
    history.push(lines);
    assert.deepEqual(port.writes.map(request => request.command), ['hello']);
    await new Promise(resolve => setImmediate(resolve));
    history.push('done');
  };
  assert.equal((await helloUsbCard({ port, nativeReleaseCurrent: () => true }))?.cardId, GOOD.cardId);
  assert.deepEqual(history, [{ requestToSend: false }, 'done', { dataTerminalReady: false }, 'done', 'close']);
  assert.equal(serialPortCleanupState(port), '');
});

test('native release is opt-in and never runs on unverified, removed or unrecognized ports', async () => {
  for (const scenario of ['not opted in', 'invalid', 'silent', 'removed', 'wrong pid', 'changed']) {
    const { port, history } = nativeCable(request => scenario === 'silent' ? []
      : [ok(request, scenario === 'invalid' ? { bootId: '' } : {})]);
    if (scenario === 'removed') port.connected = false;
    if (scenario === 'wrong pid') port.getInfo = () => ({ usbVendorId: 0x303a, usbProductId: 1 });
    await helloUsbCard({ port, timeoutMs: 150, nativeReleaseCurrent: scenario === 'not opted in' ? undefined : () => scenario !== 'changed' });
    assert.deepEqual(history, ['close'], scenario);
  }
});

test('a rejected, disconnected, cancelled or superseded RTS release never drops DTR', async () => {
  for (const scenario of ['rejected', 'removed', 'cancelled', 'superseded']) {
    const { port, history } = nativeCable();
    let current = true;
    const controller = new AbortController();
    port.setSignals = async lines => {
      history.push(lines);
      if (scenario === 'rejected') throw new Error('no control lines');
      if (scenario === 'removed') port.connected = false;
      if (scenario === 'cancelled') controller.abort();
      if (scenario === 'superseded') current = false;
    };
    await helloUsbCard({ port, signal: controller.signal, nativeReleaseCurrent: () => current });
    assert.deepEqual(history, [{ requestToSend: false }, 'close'], scenario);
  }
});

test('a late native release stays reserved and cannot act on the next owner', async () => {
  const { port, history } = nativeCable();
  let finish;
  const stalled = new Promise(resolve => { finish = resolve; });
  port.setSignals = async lines => { history.push(lines); await stalled; };
  try {
    assert.equal(await helloUsbCard({ port, nativeReleaseCurrent: () => true }), null);
    assert.deepEqual(history, [{ requestToSend: false }]);
    assert.equal(serialPortCleanupState(port), 'pending');
    assert.equal(await helloUsbCard({ port }), null);
    assert.equal(port.opened, 1);
  } finally {
    finish();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(history, [{ requestToSend: false }, 'close']);
  assert.equal(serialPortCleanupState(port), '');
  assert.equal((await helloUsbCard({ port }))?.cardId, GOOD.cardId);
  assert.deepEqual(history, [{ requestToSend: false }, 'close', 'close']);
});

test('cancelling a background hello releases the port and never sends another request', async () => {
  const controller = new AbortController();
  const port = fakePort(() => { controller.abort(); return []; });
  assert.equal(await helloUsbCard({ port, signal: controller.signal }), null);
  assert.equal(await helloUsbCard({ port, signal: controller.signal }), null);
  assert.equal(port.writes.length, 1);
  assert.equal(port.opened, 1);
  assert.equal(port.closed, 1);
});

test('an expired CH340 signal cannot drop DTR during the next USB check', async () => {
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const signals = [];
  const port = fakePort(request => {
    if (port.opened === 2) release();
    return [ok(request)];
  });
  port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
  port.setSignals = async lines => {
    signals.push([port.opened, lines]);
    if (port.opened === 1) await paused;
  };
  port.close = async () => { port.closed++; port.readable = port.writable = null; };
  for (const session of [1, 2]) {
    assert.equal((await helloUsbCard({ port, singleRequest: true }))?.cardId, GOOD.cardId);
    assert.equal(port.closed, session);
  }
  assert.deepEqual(port.writes.map(request => request.command), ['hello', 'hello']);
  assert.deepEqual(signals, [
    [1, { requestToSend: false }],
    [2, { requestToSend: false }], [2, { dataTerminalReady: false }],
  ]);
});

test('a cancelled, detached, changed or overdue CH340 open stops before DTR', async t => {
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  for (const change of ['cancel', 'detach', 'adapter', 'deadline']) {
    const controller = new AbortController();
    const port = fakePort(request => [ok(request)]);
    port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    const signals = [];
    port.setSignals = async lines => {
      signals.push(lines);
      if (change === 'cancel') controller.abort();
      if (change === 'detach') port.connected = false;
      if (change === 'adapter') port.getInfo = () => ({});
      if (change === 'deadline') now += 300; // Elapsed even before the timer runs.
    };
    await helloUsbCard({ port, singleRequest: true, signal: controller.signal });
    assert.deepEqual(signals, [{ requestToSend: false }], change);
    if (change === 'cancel') assert.equal(port.writes.length, 0);
    assert.equal(port.closed, 1);
  }
});

test('a temporarily unavailable CH340 opens again before the first hello without an extra close', async () => {
  const port = fakePort(r => [ok(r)]);
  port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
  const open = port.open;
  let attempts = 0;
  port.open = async () => {
    if (++attempts === 1) throw new DOMException('Driver still releasing', 'NetworkError');
    return open();
  };
  assert.equal((await helloUsbCard({ port }))?.cardId, GOOD.cardId);
  assert.equal(attempts, 2);
  assert.equal(port.closed, 1);
  assert.deepEqual(port.writes.map(r => r.command), ['hello']);
});

test('a wall clock step during the CH340 retry does not consume the USB hello budget', async t => {
  let wallTime = Date.now();
  t.mock.method(Date, 'now', () => wallTime);
  const port = fakePort(r => [ok(r)]);
  port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
  const open = port.open;
  let attempts = 0;
  port.open = async () => {
    if (++attempts === 1) {
      // Adjust only the wall clock during the driver's real 200 ms pause.
      setTimeout(() => { wallTime += 60_000; }, 25);
      throw new DOMException('Driver still releasing', 'NetworkError');
    }
    return open();
  };
  const hello = await helloUsbCard({ port });
  assert.equal(hello?.cardId, GOOD.cardId);
  assert.equal(hello.bootId, GOOD.bootId);
  assert.equal(attempts, 2);
  assert.equal(port.opened, 1);
  assert.equal(port.closed, 1);
  assert.deepEqual(port.writes.map(r => r.command), ['hello']);
});

test('a temporary CH340 open failure never gets a second attempt after cancellation, timeout or removal', async () => {
  for (const stop of ['cancel', 'deadline', 'remove', 'denied', 'occupied']) {
    const controller = new AbortController();
    const port = fakePort(() => []);
    port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    port.open = async () => {
      port.opened++;
      if (stop === 'cancel') setTimeout(() => controller.abort(), 10);
      if (stop === 'remove') port.connected = false;
      if (stop === 'occupied') port.readable = {};
      throw new DOMException('Cannot open', stop === 'denied' ? 'SecurityError' : 'NetworkError');
    };
    assert.equal(await helloUsbCard({ port, signal: controller.signal, timeoutMs: stop === 'deadline' ? 50 : 900 }), null);
    if (stop === 'cancel') await new Promise(resolve => setTimeout(resolve, 280));
    assert.equal(port.opened, 1, stop);
    assert.equal(port.closed, 0, stop);
  }
});

test('explicit USB inspection can distinguish an unavailable port from a silent board', async () => {
  const denied = fakePort(() => []);
  denied.open = async () => { throw new DOMException('Failed', 'SecurityError'); };
  await assert.rejects(helloUsbCard({ port: denied, requireOpen: true }), { code: 'usb-open-failed' });
  assert.equal(await helloUsbCard({ port: denied }), null);
  assert.equal(denied.closed, 0);
  const silent = fakePort(() => []);
  assert.equal(await helloUsbCard({ port: silent, requireOpen: true, timeoutMs: 110 }), null);
  assert.equal(silent.closed, 1);
});

test('a short address check can lose the first hello and still finish on the same port', async () => {
  const port = fakePort(r => port.writes.length === 2 ? [ok(r)] : []);
  const hello = await helloUsbCard({ port, timeoutMs: 800 });
  assert.equal(hello?.cardId, GOOD.cardId);
  assert.equal(port.opened, 1);
  assert.equal(port.closed, 1);
  assert.deepEqual(port.writes.map(r => r.command), ['hello', 'hello']);
  assert.notEqual(port.writes[0].id, port.writes[1].id);
});

test('USB discovery keeps an explicit pending join separate from a settled station and drops credentials', async () => {
  for (const transitionPending of [true, false]) {
    const wifi = { ...GOOD.wifi, transitionPending, password: 'private', ssid: 'private' };
    const hello = await helloUsbCard({ port: fakePort(r => [ok(r, { wifi })]) });
    assert.equal(hello.wifi.transitionPending, transitionPending);
    assert.doesNotMatch(JSON.stringify(hello), /private/);
  }
});

test('requireOpen rejects a stalled native open but cancellation is quiet and a late handle closes once', async () => {
  for (const cancel of [false, true]) {
    const port = fakePort(() => []);
    let finish;
    port.open = async () => { port.opened++; await new Promise(resolve => { finish = resolve; }); };
    const controller = new AbortController();
    const read = helloUsbCard({ port, requireOpen: true, timeoutMs: 100, signal: controller.signal });
    try {
      if (cancel) { controller.abort(); assert.equal(await read, null); }
      else await assert.rejects(read, { code: 'usb-open-failed', timedOut: true });
      assert.equal(serialPortCleanupState(port), 'pending');
      assert.equal(port.closed, 0);
      assert.equal(await helloUsbCard({ port, timeoutMs: 100 }), null);
    } finally {
      finish();
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(port.opened, 1);
    assert.equal(port.closed, 1);
    assert.deepEqual(port.writes, []);
    assert.equal(serialPortCleanupState(port), '');
  }
});

test('cancelling a pending native open returns control and closes its eventual handle once', async () => {
  const port = fakePort(r => [ok(r)]);
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const open = port.open;
  port.open = async () => { await waiting; return open(); };
  const controller = new AbortController();
  const call = helloUsbCard({ port, timeoutMs: 1800, signal: controller.signal });
  controller.abort();
  try {
    const result = await Promise.race([call, new Promise(resolve => setTimeout(() => resolve('pending'), 300))]);
    assert.equal(result, null);
    assert.equal(serialPortCleanupState(port), 'pending');
    assert.equal(await helloUsbCard({ port, timeoutMs: 100 }), null);
  } finally {
    release();
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(serialPortCleanupState(port), '');
  assert.equal(port.closed, 1);
  assert.equal(port.opened, 1);
  assert.equal(port.writes.length, 0);
});

test('a silent port that opens promptly keeps the short response deadline', async () => {
  const port = fakePort(() => []);
  const result = await Promise.race([
    helloUsbCard({ port, replyTimeoutMs: 240 }),
    new Promise(resolve => setTimeout(() => resolve('still waiting'), 1000)),
  ]);
  assert.equal(result, null);
  assert.equal(port.closed, 1);
  assert.equal(port.writes.length, 1);
});

test('valid reply resolves a frozen identity and closes the port', async () => {
  const port = fakePort(r => [ok(r)]);
  const hello = await helloUsbCard({ port, timeoutMs: 1500 });
  assert.equal(hello.cardId, GOOD.cardId);
  assert.equal(hello.buildNumber, 3205);
  assert.equal(hello.wifi.stationIp, '192.168.18.70');
  assert.ok(Object.isFrozen(hello) && Object.isFrozen(hello.wifi));
  assert.deepEqual(Object.keys(port.writes[0]).sort(), ['command', 'id', 'protocol', 'version']);
  assert.equal(port.writes[0].command, 'hello');
  assert.equal(port.closed, 1);
});

test('the hello returns the project and card name fields when the card sends them', async () => {
  const extra = { projectId: 'hall-lotus', projectName: ' Hall lotus ', projectRevision: 4, projectFingerprint: 'f'.repeat(16),
    hasProject: true, cardName: ' Hallway ', usbWifiChange: true };
  const hello = await helloUsbCard({ port: fakePort(r => [ok(r, extra)]), timeoutMs: 1500 });
  assert.equal(hello.projectId, 'hall-lotus');
  assert.equal(hello.projectName, 'Hall lotus');
  assert.equal(hello.projectRevision, 4);
  assert.equal(hello.projectFingerprint, 'f'.repeat(16));
  assert.equal(hello.hasProject, true);
  assert.equal(hello.cardName, 'Hallway');
  assert.equal(hello.usbWifiChange, true);
});

test('an older card sends none of them and nothing is guessed', async () => {
  const hello = await helloUsbCard({ port: fakePort(r => [ok(r)]), timeoutMs: 1500 });
  assert.equal(hello.hasProject, null);
  assert.equal(hello.projectRevision, null);
  assert.equal(hello.projectName, '');
  assert.equal(hello.cardName, '');
  assert.equal(hello.usbWifiChange, false);
});

test('malformed or oversize project and name fields are dropped or bounded', async () => {
  const hello = await helloUsbCard({ port: fakePort(r => [ok(r, {
    projectName: 'n'.repeat(500), cardName: 'c'.repeat(500), projectId: 42, projectRevision: -1, hasProject: 'yes', usbWifiChange: 'true',
  })]), timeoutMs: 1500 });
  assert.equal(hello.projectName.length, 48);
  assert.equal(hello.cardName.length, 32);
  assert.equal(hello.projectId, '');
  assert.equal(hello.projectRevision, null);
  assert.equal(hello.hasProject, null);
  assert.equal(hello.usbWifiChange, false);
});

test('garbage before the reply line is ignored', async () => {
  const port = fakePort(r => ['boot noise {{', '{"protocol":"other"}', ok(r)]);
  const hello = await helloUsbCard({ port, timeoutMs: 1500 });
  assert.equal(hello?.cardId, GOOD.cardId);
  assert.equal(port.closed, 1);
});

test('a reply with a different id is not accepted', async () => {
  const port = fakePort(r => [ok(r, { id: 'someone-else' })]);
  assert.equal(await helloUsbCard({ port, timeoutMs: 300 }), null);
  assert.equal(port.closed, 1);
});

test('a malformed card id, version or build number resolves null', async () => {
  for (const extra of [{ cardId: 'lw-xyz' }, { firmwareVersion: 'one' }, { buildNumber: 1.5 }, { bootId: '' }, { ok: false }]) {
    const port = fakePort(r => [ok(r, extra)]);
    assert.equal(await helloUsbCard({ port, timeoutMs: 200 }), null, JSON.stringify(extra));
    assert.equal(port.closed, 1);
  }
});

test('a strict USB check reports an unverified reply without revealing it', async () => {
  for (const extra of [{ buildNumber: null }, { cardId: 'bad' }, { bootId: '' }, { ok: false }]) {
    const port = fakePort(r => [ok(r, { ...extra, detail: 'private payload' })]);
    await assert.rejects(helloUsbCard({ port, requireOpen: true, timeoutMs: 180 }), error => {
      assert.equal(error.code, 'usb-hello-unverified');
      assert.match(error.message, /replied.*could not verify.*cable/i);
      assert.doesNotMatch(error.message, /private|silent|restart|erase/i);
      return true;
    });
    assert.equal(port.closed, 1);
    assert.deepEqual(port.writes.map(req => req.command), ['hello']);
  }
});

test('a strict check waits for a later valid hello on the same open port', async () => {
  const port = fakePort(r => [ok(r, port.writes.length === 1 ? { buildNumber: null } : {})]);
  const reply = await helloUsbCard({ port, requireOpen: true, timeoutMs: 900 });
  assert.equal(reply.cardId, GOOD.cardId);
  assert.deepEqual(port.writes.map(req => req.command), ['hello', 'hello']);
  assert.equal(port.opened, 1);
  assert.equal(port.closed, 1);
});

test('strict checks leave silence, serial noise and unrelated replies on the silent path', async () => {
  for (const reply of [() => [], r => [
    'bad data', 'null', ok(r, { id: 'old' }), ok(r, { protocol: 'different' }), ok(r, { command: 'status' }),
  ]]) {
    const port = fakePort(reply);
    assert.equal(await helloUsbCard({ port, requireOpen: true, timeoutMs: 180 }), null);
    assert.equal(port.closed, 1);
  }
});

test('an interrupted USB read, early EOF or write is distinct from silence only for strict checks', async () => {
  for (const interrupt of [
    (_, sink) => sink.error(new DOMException('private driver detail', 'NetworkError')),
    (_, sink) => sink.close(),
    () => { throw new Error('private driver detail'); },
  ]) {
    for (const requireOpen of [false, true]) {
      const port = fakePort(interrupt);
      const check = helloUsbCard({ port, requireOpen, timeoutMs: 500 });
      if (requireOpen) await assert.rejects(check, error => {
        assert.equal(error.code, 'usb-read-interrupted');
        assert.match(error.message, /interrupted.*cable/i);
        assert.doesNotMatch(error.message, /private|silent|restart|erase/i);
        return true;
      });
      else assert.equal(await check, null);
      assert.deepEqual(port.writes.map(req => req.command), ['hello']);
      assert.equal(port.closed, 1);
    }
  }
});

test('cancelling a strict USB check after a malformed reply stays quiet', async () => {
  const stop = new AbortController();
  const port = fakePort(r => {
    setTimeout(() => stop.abort(), 10);
    return [ok(r, { buildNumber: null })];
  });
  assert.equal(await helloUsbCard({ port, requireOpen: true, signal: stop.signal, timeoutMs: 800 }), null);
  assert.equal(port.closed, 1);
  assert.equal(port.writes.length, 1);
});

test('silence resolves null and the port is closed', async () => {
  const port = fakePort(() => []);
  const started = performance.now();
  assert.equal(await helloUsbCard({ port, timeoutMs: 250 }), null);
  assert.ok(performance.now() - started < 1500);
  assert.equal(port.closed, 1);
});

test('the single restart confirmation never repeats a silent hello', async () => {
  const port = fakePort(() => []);
  assert.equal(await helloUsbCard({ port, singleRequest: true, timeoutMs: 850 }), null);
  assert.deepEqual(port.writes.map(frame => frame.command), ['hello']);
  assert.equal(port.closed, 1);
});

test('a port that fails to open resolves null', async () => {
  const port = fakePort(() => [], { openFails: true });
  assert.equal(await helloUsbCard({ port, timeoutMs: 250 }), null);
  assert.equal(port.opened, 1);
});

test('describeUsbHello words the result and the update', () => {
  assert.equal(describeUsbHello(GOOD, 3300),
    'Lightweaver card lw-b0fe81f61b44. Firmware 1.2.19, build 3205. On Wi-Fi at 192.168.18.70. Update ready: build 3300.');
  const off = { ...GOOD, wifi: { stationIp: '', transition: 'ap', apActive: true } };
  assert.match(describeUsbHello(off, 3205), /Not on Wi-Fi yet\.$/);
  assert.doesNotMatch(describeUsbHello(GOOD, 3300), /—/);
});

test('next step follows the station address then eligibility', () => {
  assert.equal(usbHelloNextStep(GOOD), 'connect-wifi');
  const off = { ...GOOD, wifi: { stationIp: '192.168.4.1' } };
  assert.equal(usbHelloNextStep({ ...off, freshInstallEligible: true }), 'usb-wifi-setup');
  assert.equal(usbHelloNextStep(off), 'join-card-network');
});

test('Wi-Fi connect passes the USB card id as the expected id and reports a different card', async () => {
  const calls = [];
  const connected = await connectHelloCardOverWifi(GOOD, { select: async (record, options) => {
    calls.push([record, options.connect, options.expectedBootId]); return { ok: true, connected: true, card: { id: record.id } };
  } });
  assert.deepEqual(calls, [[{ id: GOOD.cardId, host: '192.168.18.70' }, true, GOOD.bootId]]);
  assert.equal(connected.ok, true);
  for (const bootId of [null, '', '  ']) {
    const incomplete = await connectHelloCardOverWifi({ ...GOOD, bootId }, { select: async () => assert.fail('a missing boot id would weaken USB matching') });
    assert.equal(incomplete.reason, 'identity-missing');
  }
  const wrong = await connectHelloCardOverWifi(GOOD, { select: async () => ({ ok: false, reason: 'wrong-card' }) });
  assert.equal(wrong.message, 'A different card answered at that address.');
  const changed = await connectHelloCardOverWifi(GOOD, { select: async () => ({ ok: false, reason: 'boot-changed' }) });
  assert.equal(changed.reason, 'boot-changed');
  assert.ok(!changed.host);
  assert.equal(canReuseUsbHello(changed), false);
  assert.equal(canReuseUsbHello(wrong), false);
  assert.equal(canReuseUsbHello({ ok: true }), true);
  for (const reason of ['no-address', 'not-reached', 'direct-unavailable']) {
    assert.equal(canReuseUsbHello({ ok: false, reason }), true);
  }
  for (const [reason, expected] of [
    ['storage-unavailable', /storage/], ['card-busy', /operation/], ['usb-inspection', /USB/],
    ['connection-superseded', /selected card changed/], ['disconnected-by-user', /disconnected/],
    ['exact-writes-unavailable', /firmware/], ['firmware-incompatible', /firmware/],
    ['wifi-pending', /still joining Wi-Fi/], ['status-http', /HTTP/],
    ['invalid-status', /answered.*verify/], ['identity-missing', /answered.*verify/],
  ]) {
    const blocked = await connectHelloCardOverWifi(GOOD, { select: async () => ({ ok: false, reason }) });
    assert.equal(blocked.reason, reason);
    assert.match(blocked.message, expected);
    assert.ok(!blocked.host, 'no direct IP fallback for a refused selection');
    assert.equal(canReuseUsbHello(blocked), false, reason);
  }
  assert.doesNotMatch(describeUsbHello({ ...GOOD, buildId: 'dev', buildNumber: 0 }, 3406), /Update ready/);
  const none = await connectHelloCardOverWifi({ ...GOOD, wifi: { stationIp: '' } }, { select: async () => { throw new Error('no'); } });
  assert.equal(none.reason, 'no-address');
});
