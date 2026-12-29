import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectUsbStation, openUsbWifiSession, usbWifiErrorMessage, usbWifiInputIssue } from './usbWifiProvisioning.js';
import { connectEspWithResetSequence, quarantineSerialPort, releaseEspTransport, serialPortCleanupState } from './flashConnection.js';
const expected = { cardId: 'lw-123456789abc', firmwareVersion: '1.2.3', buildId: 'a'.repeat(40), buildNumber: 123 };

test('a reload can resume only the interrupted new card inspection with a complete install target', async () => {
  const { interruptedNewCardTarget } = await import('./usbWifiProvisioning.js');
  const installTarget = { id: expected.cardId, firmwareVersion: expected.firmwareVersion,
    buildId: expected.buildId, buildNumber: expected.buildNumber, previousBootId: 'boot-old' };
  const flow = { flowId: 'new-install', source: 'web-serial', stage: 'install-safely', operation: 'inspect-card',
    flowType: 'studio-project', strategy: 'clean-recovery', installTarget };
  assert.deepEqual(interruptedNewCardTarget(flow, flow.flowId), installTarget);
  assert.equal(interruptedNewCardTarget(flow, ''), null);
  for (const change of [{ flowId: 'changed' }, { source: 'wifi' }, { operation: 'install-current-release' },
    { stage: 'check-lights' }, { flowType: 'production-job' }, { strategy: 'preserve-in-place' },
    { installTarget: { ...installTarget, id: '' } }, { installTarget: { ...installTarget, buildId: '' } },
    { installTarget: { ...installTarget, buildNumber: 0 } }]) {
    assert.equal(interruptedNewCardTarget({ ...flow, ...change }, flow.flowId), null);
  }
});

test('new card recovery verifies an empty card and a different boot before offering Wi-Fi', async () => {
  const target = { ...expected, previousBootId: 'boot-old', requireEmpty: true };
  for (const [hello, code] of [[{ hasProject: true }, 'occupied_card'], [{ hasProject: true, freshInstallEligible: true }, 'occupied_card'],
    [{ hasProject: false, projectId: 'changed' }, 'occupied_card'], [{}, 'occupied_card'],
    [{ hasProject: false, bootId: 'boot-old' }, 'stale_boot'], [{ hasProject: false, cardId: 'lw-000000000000' }, 'identity_mismatch']]) {
    const port = fakePort(r => response(r, hello));
    await assert.rejects(openUsbWifiSession({ port, expected: target }), { code });
    assert.deepEqual(port.writes.map(r => r.command), ['hello']);
  }
  const ready = fakePort(r => response(r, { hasProject: false, freshInstallEligible: true }));
  const session = await openUsbWifiSession({ port: ready, expected: target });
  assert.equal(session.identity.cardId, target.cardId);
  assert.deepEqual(ready.writes.map(r => r.command), ['hello']);
  await session.close();
});

function serialClock(t, requestTimeoutMs) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.method(performance, 'now', () => Date.now());
  // The deadline starts before the first paced write. Let the fake streams
  // finish each chunk before advancing the 20 ms pace or the request timeout.
  return async function onSerialClock(pending) {
    let settled = false;
    const finish = () => { settled = true; };
    pending.then(finish, finish);
    for (let ms = 0; ms <= 4 * requestTimeoutMs; ms += 10) {
      await new Promise(resolve => setImmediate(resolve));
      if (settled) return pending;
      t.mock.timers.tick(10);
    }
    assert.fail('USB join did not settle within four request windows');
  };
}

test('one missing USB join status gets one read-only recheck, never another provision', async t => {
  const requestTimeoutMs = 350;
  const onSerialClock = serialClock(t, requestTimeoutMs);
  for (const condition of ['ready', 'another boot', 'silent']) {
    let attemptId;
    let reads = 0;
    const port = fakePort(request => {
      if (request.command === 'provision') attemptId = request.id;
      if (request.command === 'status') {
        if (++reads === 1 || condition === 'silent') return null;
        return response(request, { attemptId, ...(condition === 'another boot' ? { bootId: 'different' } : {}),
          wifi: { transition: 'station', handoffGeneration: 2, stationIp: '192.168.18.22' } });
      }
      return response(request, { attemptId, wifi: { transition: 'joining', handoffGeneration: 2 } });
    });
    const session = await onSerialClock(openUsbWifiSession({ port, expected, requestTimeoutMs }));
    try {
      const pending = onSerialClock(session.join({ ssid: 'Gallery', openNetwork: true }, { pollMs: 0 }));
      if (condition === 'ready') assert.equal((await pending).stationIp, '192.168.18.22');
      else await assert.rejects(pending, { code: condition === 'silent' ? 'timeout' : 'identity_mismatch' });
      assert.deepEqual(port.writes.map(r => r.command), ['hello', 'provision', 'status', 'status']);
    } finally { await session.close(); }
  }
});
test('a permission refusal ends USB Wi-Fi setup immediately without another open', async () => {
  for (const name of ['NotAllowedError', 'SecurityError']) {
    let opens = 0;
    const port = { async open() { opens++; throw new DOMException('Blocked', name); } };
    await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 950 }), { code: 'port_denied' });
    assert.equal(opens, 1);
  }
  assert.match(usbWifiErrorMessage('port_denied'), /permission/);
});

test('Wi-Fi setup checks the same byte limits before installation and at the port', () => {
  const valid = { ssid: 'é'.repeat(16), password: 'abcd1234' };
  assert.equal(usbWifiInputIssue(valid), '');
  for (const ssid of ['', 'a\nb', 'a'.repeat(33), 'é'.repeat(17)]) {
    assert.equal(usbWifiInputIssue({ ...valid, ssid }), 'ssid');
  }
  for (const password of ['', '1234567', 'a'.repeat(64), 'abcde123é']) {
    assert.equal(usbWifiInputIssue({ ...valid, password }), 'password');
  }
  assert.equal(usbWifiInputIssue({ ssid: 'Gallery', openNetwork: true }), '');
  assert.equal(usbWifiInputIssue({ ssid: 'Gallery', password: ' '.repeat(63) }), '');
});

function fakePort(reply) {
  const writes = [];
  const decoder = new TextDecoder();
  let controller;
  let input = '';
  return { writes, receive(text) { controller.enqueue(new TextEncoder().encode(text)); }, async open() {
    this.readable = new ReadableStream({ start(c) { controller = c; } });
    this.writable = new WritableStream({ write(bytes) {
      input += decoder.decode(bytes, { stream: true });
      let end;
      while ((end = input.indexOf('\n')) >= 0) {
        const request = JSON.parse(input.slice(0, end));
        input = input.slice(end + 1);
        writes.push(request);
        const result = reply(request);
        if (result) controller.enqueue(new TextEncoder().encode(JSON.stringify(result) + '\n'));
      }
    } });
  }, async close() {} };
}
function response(request, extra = {}) { return { ...expected, bootId: 'boot-new', protocol: 'lightweaver-usb-wifi', version: 1, id: request.id, command: request.command, ok: true, usbWifiProvisioning: true, wifi: {}, ...extra }; }
function boundedNativeUsbPort() {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const port = { chunks: [], droppedBytes: 0, requests: [] };
  let controller;
  let queued = '';
  let line = '';
  let scheduled = false;
  const drain = () => {
    scheduled = false;
    line += queued;
    queued = '';
    let end;
    while ((end = line.indexOf('\n')) >= 0) {
      const frame = line.slice(0, end);
      line = line.slice(end + 1);
      let request;
      try { request = JSON.parse(frame); } catch { continue; }
      port.requests.push(request);
      const extra = request.command === 'hello' ? { freshInstallEligible: true }
        : request.command === 'scan' ? { scanning: false, networks: [{ ssid: 'Gallery', secure: true, rssi: -40 }] }
          : { accepted: request.command === 'provision', attemptId: port.attemptId || request.id, wifi: { handoffGeneration: 2 } };
      if (request.command === 'provision') port.attemptId = request.id;
      controller.enqueue(encoder.encode(JSON.stringify(response(request, extra)) + '\n'));
    }
  };
  port.open = async () => {
    port.readable = new ReadableStream({ start(c) { controller = c; } });
    port.writable = new WritableStream({ write(bytes) {
      port.chunks.push(bytes.length);
      const room = Math.max(0, 256 - queued.length);
      queued += decoder.decode(bytes.subarray(0, room), { stream: true });
      port.droppedBytes += Math.max(0, bytes.length - room);
      if (!scheduled) { scheduled = true; setTimeout(drain, 10); }
    } });
  };
  port.close = async () => {};
  return port;
}
test('the joined result identifies the USB session and its exact pending handoff', async () => {
  let attemptId;
  const port = fakePort(request => {
    if (request.command === 'provision') attemptId = request.id;
    return response(request, { attemptId, wifi: { transition: 'handoff-ready', transitionPending: true,
      apActive: true, stationIp: '192.168.18.70', handoffGeneration: attemptId ? 3 : 1 } });
  });
  const session = await openUsbWifiSession({ port, expected });
  try {
    const joined = await session.join({ ssid: 'Gallery', openNetwork: true });
    assert.equal(joined.identity.bootId, 'boot-new');
    assert.equal(joined.handoffGeneration, 3);
    assert.equal(joined.stationIp, '192.168.18.70');
  } finally { await session.close(); }
});

test('after UART reset the first hello waits for the fragmented ready line and still pins identity', async () => {
  const port = fakePort(r => response(r));
  const opening = openUsbWifiSession({ port, expected, requestTimeoutMs: 100, helloReadyTimeoutMs: 700, waitForUartBoot: true });
  port.receive('boot log\r\nLW_USB_WIFI_RE');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(port.writes, []);
  port.receive('ADY_1\r\n');
  const session = await opening;
  assert.equal(session.helloAttempts, 1);
  assert.equal(session.identity.cardId, expected.cardId);
  assert.deepEqual(port.writes.map(r => r.command), ['hello']);
  await session.close();
});

test('a wall clock jump at USB reopen does not consume the recovery hello or excuse a stale boot', async t => {
  let wall = Date.now();
  t.mock.method(Date, 'now', () => wall);
  for (const bootId of ['boot-new', 'boot-old']) {
    const port = fakePort(request => response(request, { bootId }));
    const open = port.open.bind(port);
    let closes = 0;
    port.open = async () => { await open(); wall += 60_000; };
    port.close = async () => { closes++; };
    const opening = openUsbWifiSession({ port, expected: { ...expected, previousBootId: 'boot-old' },
      helloReadyTimeoutMs: 12_000 });
    if (bootId === 'boot-old') await assert.rejects(opening, { code: 'stale_boot' });
    else {
      const session = await opening;
      try { assert.equal(session.identity.bootId, 'boot-new'); }
      finally { await session.close(); }
    }
    assert.equal(closes, 1);
    assert.deepEqual(port.writes.map(r => r.command), ['hello']);
  }
});

test('a backward wall clock step cannot extend the USB join deadline or authorize another read', async t => {
  let elapsed = 0, wall = Date.now(), attemptId, reads = 0;
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(performance, 'now', () => elapsed);
  const port = fakePort(request => {
    if (request.command === 'provision') attemptId = request.id;
    if (request.command === 'status') {
      elapsed += 40_000;
      wall -= 60_000;
      if (++reads > 1) return response(request, { attemptId, wifi: {
        transition: 'station', handoffGeneration: 1, stationIp: '192.168.42.73',
      } });
    }
    return response(request, { attemptId, wifi: { transition: 'joining', handoffGeneration: 1 } });
  });
  const session = await openUsbWifiSession({ port, expected });
  try {
    const result = await session.join({ ssid: 'Test', openNetwork: true }, { pollMs: 0 });
    assert.equal(result.state, 'pending');
    assert.deepEqual(port.writes.map(r => r.command), ['hello', 'provision', 'status']);
  } finally { await session.close(); }
});

test('a ready line never authorizes a different card', async () => {
  const port = fakePort(r => response(r, { cardId: 'lw-111111111111' }));
  const opening = openUsbWifiSession({ port, expected, requestTimeoutMs: 100, helloReadyTimeoutMs: 500, waitForUartBoot: true });
  port.receive('\nLW_USB_WIFI_READY_1\n');
  await assert.rejects(opening, { code: 'identity_mismatch' });
  assert.deepEqual(port.writes.map(r => r.command), ['hello']);
});
test('a missed UART boot message leaves time for a normal pinned hello', async () => {
  const port = fakePort(r => response(r));
  const session = await openUsbWifiSession({ port, expected, requestTimeoutMs: 180,
    helloReadyTimeoutMs: 240, waitForUartBoot: true });
  assert.equal(session.helloAttempts, 1);
  await session.close();
});
test('authenticated USB commands survive a 256-byte native receive queue drained once per 10 ms loop', async () => {
  const port = boundedNativeUsbPort();
  const session = await openUsbWifiSession({ port, expected, requestTimeoutMs: 500 });
  const scan = await session.scan({ refresh: true });
  assert.deepEqual(scan.networks.map(network => network.ssid), ['Gallery']);
  const provision = await session.provision({ ssid: 'Gallery', password: 'secret123' });
  assert.equal(provision.accepted, true);
  await session.status();
  assert.deepEqual(port.requests.map(request => request.command), ['hello', 'scan', 'provision', 'status']);
  assert.equal(port.droppedBytes, 0);
  assert.ok(port.chunks.every(length => length <= 64));
  await session.close();
});
test('verifies exact runtime before sending credentials and pins each request', async () => {
  const port = fakePort(r => response(r, r.command === 'provision' ? { attemptId: r.id, wifi: { handoffGeneration: 2 } } : {}));
  const session = await openUsbWifiSession({ port, expected });
  await session.provision({ ssid: 'Home', password: 'secret123' });
  assert.equal(port.writes[0].command, 'hello');
  assert.equal(port.writes[1].expectedBootId, 'boot-new');
  assert.equal(port.writes[1].expectedBuildNumber, 123);
  assert.equal(port.writes[1].password, 'secret123');
  await session.close();
});
test('verified hello exposes fresh-install Wi-Fi eligibility without trusting later replies', async () => {
  const port = fakePort(r => response(r, { freshInstallEligible: r.command === 'hello' }));
  const session = await openUsbWifiSession({ port, expected });
  assert.equal(session.identity.freshInstallEligible, true);
  await session.scan();
  assert.equal(session.identity.freshInstallEligible, true);
  await session.close();

  const unavailable = await openUsbWifiSession({ port: fakePort(r => response(r)), expected });
  assert.equal(unavailable.identity.freshInstallEligible, false);
  await unavailable.close();
});
test('USB hello exposes only a settled local station address', async () => {
  const station = { stationIp: '192.168.18.70', transition: 'station', transitionPending: false };
  for (const [wifi, address] of [
    [station, station.stationIp],
    [{ ...station, transition: 'handoff-ready' }, ''],
    [{ ...station, transition: 'reconnecting' }, ''],
    [{ ...station, transitionPending: true }, ''],
    [{ ...station, networkBindingsPending: true }, ''],
    [{ ...station, joinFailed: true }, ''],
    [{ ...station, stationIp: '192.168.4.1' }, ''],
  ]) {
    const port = fakePort(request => response(request, { wifi }));
    const session = await openUsbWifiSession({ port, expected });
    assert.equal(session.identity.stationIp, address);
    await session.close();
  }
});

for (const [field, value] of [['cardId', 'lw-wrong'], ['buildId', 'b'.repeat(40)], ['buildNumber', 124], ['firmwareVersion', '1.2.4']]) {
  test(`rejects wrong ${field} before secrets leave Studio`, async () => {
    const port = fakePort(r => response(r, { [field]: value }));
    await assert.rejects(openUsbWifiSession({ port, expected }), { code: 'identity_mismatch' });
    assert.equal(port.writes.length, 1);
  });
}
test('rejects stale boot and stale attempt success', async () => {
  const stale = fakePort(r => response(r));
  await assert.rejects(openUsbWifiSession({ port: stale, expected: { ...expected, previousBootId: 'boot-new' } }), { code: 'stale_boot' });
  const port = fakePort(r => response(r, r.command === 'provision' ? { attemptId: r.id, wifi: { handoffGeneration: 2 } } : { attemptId: 'old-attempt', wifi: { stationIp: '192.168.1.20', handoffGeneration: 1 } }));
  const session = await openUsbWifiSession({ port, expected });
  await session.provision({ ssid: 'Home', password: 'secret123' });
  await assert.rejects(session.status(), { code: 'attempt_mismatch' });
  await session.close();
});
test('join failure reason is conservative and session remains available for retry', async () => {
  let attemptId;
  const port = fakePort(r => {
    if (r.command === 'provision') attemptId = r.id;
    return response(r, { attemptId, wifi: { handoffGeneration: 2, joinFailed: true, failureReason: 'handshake_timeout' } });
  });
  const session = await openUsbWifiSession({ port, expected });
  const result = await session.join({ ssid: 'Home', password: 'secret123' });
  assert.equal(result.state, 'failed');
  assert.doesNotMatch(result.message, /wrong password/i);
  assert.match(usbWifiErrorMessage('ssid_not_found'), /not find/);
  assert.match(usbWifiErrorMessage('authentication_failed'), /authentication/i);
  await session.provision({ ssid: 'Home', password: 'correct123' });
  assert.equal(port.writes.filter(r => r.command === 'provision').length, 2);
  await session.close();
});
test('failed exact attempt retains only safe card-reported stage and driver diagnostics', async () => {
  let attemptId;
  const port = fakePort(request => {
    if (request.command === 'provision') attemptId = request.id;
    return response(request, { attemptId, wifi: { handoffGeneration: 2, joinFailed: true,
      failureReason: 'connection_failed', failureStage: 'ip', driverReason: 0,
      lastError: 'router did not assign an IP address' } });
  });
  const session = await openUsbWifiSession({ port, expected });
  const result = await session.join({ ssid: 'Gallery', password: 'testpass123' });
  assert.equal(result.message, usbWifiErrorMessage('connection_failed'));
  assert.deepEqual(result.diagnostics, {
    stage: 'ip', driverReason: 0, cardNote: 'router did not assign an IP address',
  });
  await session.close();
});
test('join details discard arbitrary serial text and malformed driver fields', async () => {
  let attemptId;
  const port = fakePort(request => {
    if (request.command === 'provision') attemptId = request.id;
    return response(request, { attemptId, wifi: { handoffGeneration: 2, joinFailed: true,
      failureReason: 'connection_failed', failureStage: 'unexpected-stage', driverReason: '202',
      lastError: 'untrusted network text' } });
  });
  const session = await openUsbWifiSession({ port, expected });
  const result = await session.join({ ssid: 'Gallery', password: 'testpass123' });
  assert.deepEqual(result.diagnostics, { stage: '', driverReason: null, cardNote: '' });
  await session.close();
});
test('stalled USB writer is bounded and never sends credentials', async () => {
  let canceled = false;
  const port = { async open() {
    this.readable = new ReadableStream({ cancel() { canceled = true; } });
    this.writable = new WritableStream({ write() { return new Promise(() => {}); } });
  }, async close() {} };
  const started = performance.now();
  await assert.rejects(openUsbWifiSession({ port, expected, requestTimeoutMs: 15 }), { code: 'timeout' });
  assert.ok(performance.now() - started < 1000);
  assert.equal(canceled, true);
});
test('cancelling setup before or during a native open prevents a late hello and releases only that open', async () => {
  const controller = new AbortController();
  const working = fakePort(request => response(request));
  let finish;
  let opens = 0, closes = 0;
  const port = {
    async open() {
      if (++opens === 1) await new Promise(resolve => { finish = resolve; });
      await working.open();
      this.readable = working.readable;
      this.writable = working.writable;
    },
    async close() { closes++; },
  };
  const opening = openUsbWifiSession({ port, expected, signal: controller.signal, openTimeoutMs: 500 });
  controller.abort();
  await assert.rejects(opening, { code: 'disconnected' });
  await assert.rejects(openUsbWifiSession({ port, expected, signal: controller.signal }), { code: 'disconnected' });
  await assert.rejects(openUsbWifiSession({ port, expected }), { code: 'port_releasing' });
  assert.equal(opens, 1);
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(closes, 1);
  assert.deepEqual(working.writes, []);
  const retry = await openUsbWifiSession({ port, expected });
  await retry.close();
  assert.equal(closes, 2);
});

test('cancelling a pending hello stops retries but an established Wi-Fi session belongs to its caller', async () => {
  const controller = new AbortController();
  const port = fakePort(() => { controller.abort(); });
  let closes = 0;
  port.close = async () => { closes++; };
  await assert.rejects(openUsbWifiSession({ port, expected, signal: controller.signal, helloReadyTimeoutMs: 500, requestTimeoutMs: 100 }),
    { code: 'disconnected' });
  assert.equal(port.writes.length, 1);
  assert.equal(closes, 1);
  const next = new AbortController();
  const ready = fakePort(request => response(request));
  const session = await openUsbWifiSession({ port: ready, expected, signal: next.signal });
  next.abort();
  await session.scan();
  assert.deepEqual(ready.writes.map(request => request.command), ['hello', 'scan']);
  await session.close();
});

test('stalled native USB open cannot hold setup past its deadline', async () => {
  const port = { open: () => new Promise(() => {}) };
  const outcome = Promise.race([
    openUsbWifiSession({ port, expected, openTimeoutMs: 40 }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('native open stayed pending')), 250)),
  ]);
  await assert.rejects(outcome, { code: 'disconnected' });
});
test('a native open that completes after its deadline releases the port for retry', async () => {
  let releaseOpen;
  let closes = 0;
  const port = {
    open: () => new Promise(resolve => { releaseOpen = resolve; }),
    close: async () => { closes += 1; },
  };
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'disconnected' });
  releaseOpen();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(closes, 1);
});
test('a late native open cannot close a newer session on the same port', async () => {
  const working = fakePort(request => response(request));
  let finishFirstOpen;
  let opens = 0;
  let closes = 0;
  const port = {
    async open() {
      opens += 1;
      if (opens === 1) return new Promise(resolve => { finishFirstOpen = resolve; });
      await working.open();
      this.readable = working.readable;
      this.writable = working.writable;
    },
    async close() { closes += 1; },
  };
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'disconnected' });
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'port_releasing' });
  assert.equal(opens, 1);
  finishFirstOpen();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(closes, 1);
  const session = await openUsbWifiSession({ port, expected });
  assert.equal(session.identity.cardId, expected.cardId);
  await session.close();
});
test('a late native open with failed close stays unavailable to another session', async () => {
  let finishOpen;
  let opens = 0;
  const port = {
    open: () => { opens += 1; return new Promise(resolve => { finishOpen = resolve; }); },
    close: async () => { throw new Error('native close failed'); },
  };
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'disconnected' });
  finishOpen();
  await new Promise(resolve => setTimeout(resolve, 0));
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'port_unreleased' });
  assert.equal(opens, 1);
});
test('a stalled session close cannot race the next open on the same USB port', async () => {
  const port = fakePort(request => response(request));
  let finishClose;
  let opens = 0;
  const realOpen = port.open;
  port.open = async (...args) => { opens += 1; await realOpen.apply(port, args); };
  const realClose = port.close;
  port.close = () => new Promise(resolve => { finishClose = async () => { await realClose(); resolve(); }; });
  const session = await openUsbWifiSession({ port, expected });
  await session.close();
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'port_releasing' });
  assert.equal(opens, 1);
  await finishClose();
  await new Promise(resolve => setTimeout(resolve, 0));
  const retry = await openUsbWifiSession({ port, expected });
  assert.equal(retry.identity.cardId, expected.cardId);
  port.close = realClose;
  await retry.close();
});
test('a pending ROM release blocks Wi-Fi hello on that same card port', async () => {
  const port = fakePort(request => response(request));
  let finishRomRelease;
  const transport = { device: port, disconnect: () => new Promise(resolve => { finishRomRelease = resolve; }) };
  assert.equal(await releaseEspTransport(transport, { timeoutMs: 20 }), false);
  await assert.rejects(openUsbWifiSession({ port, expected }), { code: 'port_releasing' });
  assert.match(usbWifiErrorMessage('port_releasing'), /close and reopen the Studio tab/i);
  assert.equal(port.writes.length, 0);
  finishRomRelease();
  await new Promise(resolve => setTimeout(resolve, 0));
  const session = await openUsbWifiSession({ port, expected });
  await session.close();
});
test('a pending Wi-Fi open blocks a ROM reset on that same card port', async () => {
  let finishWifiOpen;
  let romStarts = 0;
  const port = {
    open: () => new Promise(resolve => { finishWifiOpen = resolve; }),
    close: async () => {},
  };
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'disconnected' });
  const connectRom = () => connectEspWithResetSequence({
    port, resetModes: ['default_reset'],
    createTransport: () => ({ disconnect: async () => {} }),
    createLoader: () => ({ main: async () => { romStarts += 1; return 'ESP32-S3'; } }),
  });
  await assert.rejects(connectRom(), /still finishing/i);
  assert.equal(romStarts, 0);
  finishWifiOpen();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal((await connectRom()).chip, 'ESP32-S3');
});
test('a late rejected Wi-Fi open releases the shared port guard', async () => {
  let rejectWifiOpen;
  const port = { open: () => new Promise((_, reject) => { rejectWifiOpen = reject; }) };
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 20 }), { code: 'disconnected' });
  rejectWifiOpen(new Error('native open failed'));
  await new Promise(resolve => setTimeout(resolve, 0));
  const connection = await connectEspWithResetSequence({
    port, resetModes: ['default_reset'],
    createTransport: () => ({ disconnect: async () => {} }),
    createLoader: () => ({ main: async () => 'ESP32-S3' }),
  });
  assert.equal(connection.chip, 'ESP32-S3');
});
test('a timed-out credential request sends no remaining chunks or automatic retry', async () => {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let controller;
  let hello = '';
  let helloDone = false;
  const afterHello = [];
  const port = { async open() {
    this.readable = new ReadableStream({ start(c) { controller = c; } });
    this.writable = new WritableStream({ write(bytes) {
      const copy = Uint8Array.from(bytes);
      if (!helloDone) {
        hello += decoder.decode(copy);
        if (hello.includes('\n')) {
          const request = JSON.parse(hello);
          helloDone = true;
          controller.enqueue(encoder.encode(JSON.stringify(response(request)) + '\n'));
        }
        return;
      }
      afterHello.push(copy);
      if (afterHello.length === 1) return new Promise(resolve => setTimeout(resolve, 100));
    } });
  }, async close() {} };
  const session = await openUsbWifiSession({ port, expected, requestTimeoutMs: 50 });
  await assert.rejects(session.provision({ ssid: 'Gallery', password: 'secret123' }), { code: 'timeout' });
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(afterHello.length, 1);
  assert.doesNotMatch(decoder.decode(afterHello[0]), /secret123/);
});
test('retries only hello while the exact card application is still booting', async () => {
  let hellos = 0;
  const port = fakePort(request => {
    hellos += 1;
    return hellos === 1 ? null : response(request);
  });
  const session = await openUsbWifiSession({ port, expected, openTimeoutMs: 200, requestTimeoutMs: 50, helloReadyTimeoutMs: 200 });
  assert.equal(session.identity.cardId, expected.cardId);
  assert.deepEqual(port.writes.map(request => request.command), ['hello', 'hello']);
  assert.equal(session.helloAttempts, 2);
  await session.close();
});

const espUsb = () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 });
const installTarget = { ...expected, requireEmpty: true, previousBootId: 'boot-old' };
const joinedWifi = { stationIp: '192.168.18.22', transport: 'station', transition: 'handoff-ready',
  transitionPending: true, apActive: true, handoffGeneration: 3 };

test('post-install native close preserves the joined boot through Wi-Fi verification without another write', async () => {
  const port = fakePort(request => response(request, request.command === 'hello'
    ? { hasProject: false } : { attemptId: request.id, wifi: joinedWifi }));
  port.getInfo = espUsb;
  const events = [];
  let rts = true, dtr = true, bootId = 'boot-new';
  // Windows can apply DTR first on a combined call, or on an unprepared close.
  port.setSignals = async signals => {
    events.push(signals);
    if (signals.dataTerminalReady === false) {
      if (rts) bootId = 'reset-on-close';
      dtr = false;
    }
    if (signals.requestToSend === false) {
      await new Promise(resolve => setImmediate(resolve));
      rts = false;
    }
  };
  port.close = async () => {
    events.push('close');
    if (rts || dtr) bootId = 'reset-on-close';
  };
  const session = await openUsbWifiSession({ port, expected: installTarget, afterInstall: true });
  const joined = await session.join({ ssid: 'Gallery', openNetwork: true });
  await session.close();
  const proof = { ...joined.identity, handoffGeneration: joined.handoffGeneration };
  const status = { ...expected, bootId, wifi: joinedWifi };
  assert.deepEqual(inspectUsbStation(proof, joined.stationIp, status, false),
    { ack: { bootId: 'boot-new', handoffGeneration: 3 } });
  assert.deepEqual(events, [{ requestToSend: false }, { dataTerminalReady: false }, 'close']);
  assert.deepEqual(port.writes.map(r => r.command), ['hello', 'provision']);
  assert.match(inspectUsbStation(proof, joined.stationIp, { ...status, bootId: 'real-restart' }, false).problem, /restarted/);
});

test('post-install native release is limited to a verified station and the same current cable', async () => {
  for (const scenario of ['station', 'ordinary', 'unknown', 'other pid', 'CH340', 'unconfigured', 'stale boot', 'wrong card']) {
    const events = [];
    const port = fakePort(request => response(request, {
      hasProject: false, wifi: scenario === 'unconfigured' ? {} : { ...joinedWifi, transition: 'station', transitionPending: false },
      ...(scenario === 'stale boot' ? { bootId: 'boot-old' } : {}),
      ...(scenario === 'wrong card' ? { cardId: 'lw-000000000000' } : {}),
    }));
    if (scenario !== 'unknown') port.getInfo = espUsb;
    if (scenario === 'other pid') port.getInfo = () => ({ usbVendorId: 0x303a, usbProductId: 1 });
    if (scenario === 'CH340') port.getInfo = () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    port.setSignals = async value => events.push(value);
    port.close = async () => events.push('close');
    const opening = openUsbWifiSession({ port, expected: installTarget, afterInstall: scenario !== 'ordinary' });
    if (scenario === 'stale boot' || scenario === 'wrong card') {
      await assert.rejects(opening, { code: scenario === 'stale boot' ? 'stale_boot' : 'identity_mismatch' });
    } else {
      const session = await opening;
      const uartOpen = scenario === 'CH340' ? [{ requestToSend: false }, { dataTerminalReady: false }] : [];
      assert.deepEqual(events.splice(0), uartOpen, scenario);
      await session.close();
    }
    assert.deepEqual(events, scenario === 'station'
      ? [{ requestToSend: false }, { dataTerminalReady: false }, 'close'] : ['close'], scenario);
    assert.deepEqual(port.writes.map(r => r.command), ['hello'], scenario);
  }
});

test('post-install native line errors close once and failed closes keep the port blocked', async () => {
  for (const scenario of ['RTS', 'DTR', 'abort', 'detached', 'close']) {
    const events = [];
    const controller = new AbortController();
    const port = fakePort(request => response(request, { hasProject: false, wifi: joinedWifi }));
    port.getInfo = espUsb;
    port.setSignals = async value => {
      const line = value.requestToSend === false ? 'RTS' : 'DTR';
      events.push(line);
      if (line === scenario) throw new Error('line rejected');
      if (scenario === 'abort') controller.abort();
      if (scenario === 'detached') port.connected = false;
    };
    port.close = async () => {
      events.push('close');
      if (scenario === 'close') throw new Error('close failed');
    };
    const session = await openUsbWifiSession({ port, expected: installTarget, afterInstall: true, signal: controller.signal });
    await session.close();
    await session.close();
    assert.deepEqual(events, ['DTR', 'close'].includes(scenario) ? ['RTS', 'DTR', 'close'] : ['RTS', 'close'], scenario);
    assert.equal(serialPortCleanupState(port), scenario === 'close' ? 'failed' : '', scenario);
    if (scenario === 'close') await assert.rejects(openUsbWifiSession({ port, expected: installTarget, afterInstall: true }),
      { code: 'port_unreleased' });
    assert.deepEqual(port.writes.map(r => r.command), ['hello'], scenario);
  }
});

function disconnectingPort() {
  let opens = 0;
  return {
    getInfo: espUsb, connected: true,
    async open() {
      opens++;
      this.readable = new ReadableStream({ start(controller) { controller.close(); } });
      this.writable = new WritableStream();
    },
    async close() { this.connected = false; this.readable = null; this.writable = null; },
    get opens() { return opens; },
  };
}

test('post-install USB cancellation while releasing a UART stops before the next line and the hello', async () => {
  const controller = new AbortController();
  const events = [];
  const port = Object.assign(fakePort(r => response(r)), {
    getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
    async setSignals(lines) { events.push(lines); controller.abort(); },
    async close() { events.push('close'); },
  });
  await assert.rejects(openUsbWifiSession({ port, expected, afterInstall: true, signal: controller.signal }), { code: 'disconnected' });
  assert.deepEqual(events, [{ requestToSend: false }, 'close']);
  assert.deepEqual(port.writes, []);
});

for (const name of ['NotFoundError', 'NetworkError']) test(`post-install USB recovers a stale native ${name} through the single returning grant`, async t => {
  const tick = serialClock(t, 3000);
  let opens = 0, grants = 0, prompts = 0;
  const old = { connected: true, getInfo: espUsb, async open() { opens++; throw new DOMException('Failed to open serial port.', name); } };
  const replacement = Object.assign(fakePort(r => response(r, { hasProject: false })), { getInfo: espUsb, connected: true });
  const serial = { async getPorts() { grants++; return [replacement]; }, requestPort() { prompts++; } };
  let session;
  try {
    session = await tick(openUsbWifiSession({
      port: old, expected: { ...expected, previousBootId: 'boot-old', requireEmpty: true },
      serial, afterInstall: true, helloReadyTimeoutMs: 12_000,
    }).catch(error => ({ error: error.code })));
    assert.deepEqual({ opens, grants, prompts, error: session.error }, { opens: 1, grants: 1, prompts: 0, error: undefined });
    assert.ok(performance.now() < 12000);
    assert.equal(session.identity.cardId, expected.cardId);
    assert.equal(session.identity.bootId, 'boot-new');
    assert.equal(session.reconnectedPort, replacement);
    assert.deepEqual(replacement.writes.map(r => r.command), ['hello']);
  } finally { await session?.close?.(); }
});

test('post-install USB NetworkError retains a busy original through its initial deadline without repeated lookups', async t => {
  const tick = serialClock(t, 3000);
  for (const lookup of ['same', 'unavailable', 'hung', 'no-api', 'ordinary']) {
    const started = performance.now();
    const old = Object.assign(fakePort(r => response(r)), { connected: true, getInfo: espUsb });
    const open = old.open.bind(old);
    let grants = 0;
    old.open = async () => {
      if (performance.now() - started < 9000) throw new DOMException('Temporarily busy', 'NetworkError');
      await open();
    };
    const serial = { async getPorts() {
      grants++;
      if (lookup === 'unavailable') throw new Error('Device list unavailable');
      if (lookup === 'hung') return new Promise(() => {});
      return [old];
    } };
    const session = await tick(openUsbWifiSession({ port: old, expected, serial: lookup === 'no-api' ? {} : serial,
      afterInstall: lookup !== 'ordinary', helloReadyTimeoutMs: 12_000 }));
    try {
      assert.equal(grants, ['no-api', 'ordinary'].includes(lookup) ? 0 : 1, lookup);
      assert.equal(session.reconnectedPort, undefined, lookup);
      assert.ok(performance.now() - started <= 12_000, lookup);
      assert.deepEqual(old.writes.map(r => r.command), ['hello'], lookup);
    } finally { await session.close(); }
  }
});

test('post-install USB NetworkError must prove the old handle is gone and the new one is usable and exact', async t => {
  const tick = serialClock(t, 3000);
  for (const scenario of ['ambiguous', 'active-old', 'active-new', 'denied', 'wrong', 'stale', 'build', 'adapter', 'abort']) {
    const controller = new AbortController();
    let opens = 0, grants = 0;
    const old = { connected: true, getInfo: espUsb, async open() {
      opens++;
      throw new DOMException('Fehler', 'NetworkError');
    } };
    const reply = { wrong: { cardId: 'lw-111111111111' }, stale: { bootId: 'boot-old' }, build: { buildId: 'b'.repeat(40) } }[scenario];
    const replacement = Object.assign(fakePort(r => response(r, reply)), {
      getInfo: scenario === 'adapter' ? () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) : espUsb,
    });
    const serial = { async getPorts() {
      grants++;
      if (scenario === 'denied') throw new DOMException('Denied', 'SecurityError');
      if (scenario === 'active-old') old.readable = {};
      if (scenario === 'active-new') replacement.writable = {};
      if (scenario === 'abort') controller.abort();
      return scenario === 'ambiguous' ? [old, replacement] : [replacement];
    } };
    const code = { wrong: 'identity_mismatch', stale: 'stale_boot', build: 'identity_mismatch', denied: 'port_denied' }[scenario] || 'disconnected';
    await assert.rejects(tick(openUsbWifiSession({ port: old, expected: { ...expected, previousBootId: 'boot-old' },
      signal: controller.signal, serial, afterInstall: true, openTimeoutMs: 1200, helloReadyTimeoutMs: 1200 })), { code }, scenario);
    assert.equal(grants, 1, scenario);
    assert.equal(opens, 1, scenario);
    assert.deepEqual(replacement.writes.map(r => r.command), reply ? ['hello'] : [], scenario);
  }
});

test('post-install USB NotFoundError recovery cannot reopen a missing handle or bypass a refusal', async t => {
  const tick = serialClock(t, 3000);
  for (const scenario of ['same', 'busy', 'pending', 'denied', 'ordinary', 'transient', 'ambiguous', 'cancel', 'wrong', 'stale']) {
    const abort = new AbortController();
    let opens = 0, grants = 0, signals = 0;
    const old = { connected: true, getInfo: espUsb, async open() {
      opens++;
      if (scenario === 'pending') return new Promise(() => {});
      throw new DOMException('Rejected', scenario === 'denied' ? 'NotAllowedError'
        : scenario === 'transient' ? 'UnknownError' : 'NotFoundError');
    } };
    const reply = scenario === 'wrong' ? { cardId: 'lw-111111111111' } : scenario === 'stale' ? { bootId: 'boot-old' } : {};
    const replacement = Object.assign(fakePort(r => response(r, reply)), {
      getInfo: espUsb, setSignals: async () => { signals++; },
    });
    const serial = { async getPorts() {
      grants++;
      if (scenario === 'busy') old.readable = {};
      if (scenario === 'cancel') abort.abort();
      return scenario === 'same' ? [old] : scenario === 'ambiguous' ? [old, replacement] : [replacement];
    } };
    const code = { denied: 'port_denied', wrong: 'identity_mismatch', stale: 'stale_boot' }[scenario] || 'disconnected';
    const started = performance.now();
    await assert.rejects(tick(openUsbWifiSession({
      port: old, expected: { ...expected, previousBootId: 'boot-old' }, signal: abort.signal,
      serial, afterInstall: scenario !== 'ordinary', openTimeoutMs: 1200, helloReadyTimeoutMs: 1200,
    })), { code }, scenario);
    assert.ok(performance.now() - started <= 1200, scenario);
    assert.equal(grants, ['pending', 'denied', 'ordinary', 'transient'].includes(scenario) ? 0 : 1, scenario);
    if (scenario !== 'ordinary' && scenario !== 'transient') assert.equal(opens, 1, scenario);
    if (scenario === 'pending') assert.equal(serialPortCleanupState(old), 'pending');
    assert.equal(signals, 0, scenario);
    assert.deepEqual(replacement.writes.map(r => r.command), ['wrong', 'stale'].includes(scenario) ? ['hello'] : [], scenario);
  }
});

test('post-install USB waits for the returning native grant and reads only the signed target hello', async t => {
  const tick = serialClock(t, 3000);
  const old = Object.assign(disconnectingPort(), { connected: false });
  const replacement = Object.assign(fakePort(request => response(request, { hasProject: false })), { getInfo: espUsb, connected: true });
  const lookups = [];
  let prompts = 0;
  const serial = {
    async getPorts() {
      lookups.push(performance.now());
      if (performance.now() < 1500) return lookups.length === 1 ? [] : [old];
      return [old, replacement];
    },
    requestPort() { prompts++; },
  };
  const session = await tick(openUsbWifiSession({
    port: old, expected: { ...expected, previousBootId: 'boot-old', requireEmpty: true },
    serial, afterInstall: true, helloReadyTimeoutMs: 12_000,
  }));
  try {
    assert.equal(session.reconnectedPort, replacement);
    assert.equal(session.identity.cardId, expected.cardId);
    assert.equal(session.identity.bootId, 'boot-new');
    assert.equal(old.opens, 0);
    assert.equal(prompts, 0);
    assert.ok(lookups[0] <= 500 && lookups.at(-1) >= 1500 && lookups.at(-1) <= 2000);
    assert.deepEqual(replacement.writes.map(r => r.command), ['hello']);
  } finally { await session.close(); }
});

test('post-install USB never falls back to a stale connected handle on an ambiguous grant list', async t => {
  const tick = serialClock(t, 3000);
  const old = disconnectingPort();
  old.close = async function () { this.readable = null; this.writable = null; };
  const replacement = Object.assign(fakePort(r => response(r)), { getInfo: espUsb });
  let reads = 0;
  const serial = { async getPorts() { reads++; return [old, replacement]; } };
  await assert.rejects(tick(openUsbWifiSession({ port: old, expected, serial, afterInstall: true })), { code: 'disconnected' });
  assert.equal(old.opens, 1, 'the failed original was not selected again');
  assert.equal(reads, 1);
  assert.deepEqual(replacement.writes, []);
});

test('post-install USB only waits on an empty list and stops on cancellation or port cleanup', async t => {
  const tick = serialClock(t, 3000);
  for (const scenario of ['unknown', 'refused', 'old-cleanup', 'new-cleanup', 'cancel', 'hung', 'late']) {
    const old = Object.assign(disconnectingPort(), { connected: false });
    const replacement = Object.assign(fakePort(r => response(r)), { getInfo: espUsb });
    const abort = new AbortController();
    const start = performance.now();
    const reads = [];
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const serial = { async getPorts() {
      reads.push(performance.now() - start);
      switch (scenario) {
        case 'unknown': return [replacement, { connected: true, getInfo() { throw new Error('unknown'); } }];
        case 'refused': throw new Error('refused');
        case 'old-cleanup': quarantineSerialPort(old, pending); return [replacement];
        case 'new-cleanup': quarantineSerialPort(replacement, pending); return [replacement];
        case 'cancel': setTimeout(() => abort.abort(), 50); return [];
        case 'hung': return pending;
        case 'late': return performance.now() - start >= 1200 ? [replacement] : [];
      }
    } };
    try {
      const session = openUsbWifiSession({ port: old, expected, serial, afterInstall: true,
        signal: abort.signal, openTimeoutMs: 1200, helloReadyTimeoutMs: 1200 });
      await assert.rejects(tick(session), { code: 'disconnected' }, scenario);
      const elapsed = performance.now() - start;
      if (scenario === 'late') {
        assert.equal(elapsed, 1200);
        assert.ok(reads.length > 1 && reads.every(at => at < 1200));
      } else {
        assert.equal(reads.length, 1, scenario);
        assert.ok(elapsed <= (scenario === 'hung' ? 1200 : 600), scenario);
      }
      assert.equal(old.opens, 0);
    } finally { finish([replacement]); }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(replacement.readable, undefined, scenario);
    assert.deepEqual(replacement.writes, [], scenario);
  }
});

test('post-install USB shares one elapsed budget with the returning handle and its hello', async t => {
  const tick = serialClock(t, 3000);
  const old = Object.assign(disconnectingPort(), { connected: false });
  const replacement = Object.assign(fakePort(() => null), { getInfo: espUsb });
  const serial = { getPorts: async () => [replacement] };
  await assert.rejects(tick(openUsbWifiSession({ port: old, expected, serial, afterInstall: true,
    openTimeoutMs: 1200, requestTimeoutMs: 300, helloReadyTimeoutMs: 1200 })), { code: 'timeout' });
  assert.equal(performance.now(), 1200);
  assert.ok(replacement.writes.length > 0 && replacement.writes.every(request => request.command === 'hello'));
});

test('after installation a dropped USB handle can recover the exact new boot by hello only', async () => {
  const old = disconnectingPort();
  const replacement = Object.assign(fakePort(request => response(request)), { getInfo: espUsb, connected: true });
  const serial = { getPorts: async () => [replacement], requestPort: () => assert.fail('unexpected chooser') };
  const session = await openUsbWifiSession({
    port: old, expected: { ...expected, previousBootId: 'boot-old' }, serial, afterInstall: true,
    openTimeoutMs: 300, requestTimeoutMs: 120, helloReadyTimeoutMs: 300,
  });
  assert.equal(session.identity.bootId, 'boot-new');
  assert.equal(old.opens, 1);
  assert.deepEqual(replacement.writes.map(request => request.command), ['hello']);
  await session.close();
});

test('a stale Windows handle can still claim connected after the new grant replaced it', async () => {
  const old = disconnectingPort();
  old.close = async function () { this.readable = null; this.writable = null; };
  const replacement = Object.assign(fakePort(request => response(request)), { getInfo: espUsb, connected: true });
  const serial = { getPorts: async () => [replacement], requestPort: () => assert.fail('unexpected chooser') };
  const session = await openUsbWifiSession({
    port: old, expected: { ...expected, previousBootId: 'boot-old' }, serial, afterInstall: true,
    openTimeoutMs: 300, requestTimeoutMs: 150, helloReadyTimeoutMs: 300,
  });
  assert.equal(session.reconnectedPort, replacement);
  assert.equal(old.opens, 1);
  assert.deepEqual(replacement.writes.map(r => r.command), ['hello']);
  await session.close();
});

test('a factory reset can recover a missing provision reply by exact status, never sending credentials again', async t => {
  const requestTimeoutMs = 250;
  const onSerialClock = serialClock(t, requestTimeoutMs);
  for (const variation of ['confirmed', 'different-join', 'wrong-boot', 'unanswered']) {
    let attemptId;
    const port = fakePort(request => {
      if (request.command === 'hello') return response(request, { hasProject: false });
      if (request.command === 'provision') { attemptId = request.id; return null; }
      if (variation === 'unanswered') return null;
      return response(request, {
        attemptId: variation === 'different-join' ? 'unrelated' : attemptId,
        bootId: variation === 'wrong-boot' ? 'boot-other' : 'boot-new',
        wifi: { stationIp: '192.168.42.73', transition: 'handoff-ready', handoffGeneration: 7 },
      });
    });
    const session = await onSerialClock(openUsbWifiSession({ port, expected: { ...expected, requireEmpty: true }, requestTimeoutMs }));
    try {
      const result = onSerialClock(session.join({ ssid: 'Test', password: 'sample-only' }, { checkLostProvision: true }));
      if (variation === 'confirmed') {
        assert.equal((await result).handoffGeneration, 7);
      } else {
        await assert.rejects(result, { code: { 'different-join': 'attempt_mismatch', 'wrong-boot': 'identity_mismatch', unanswered: 'timeout' }[variation] });
      }
      assert.deepEqual(port.writes.map(r => r.command), ['hello', 'provision', 'status']);
    } finally { await session.close(); }
  }
});

test('post-install USB never tries another adapter on ambiguity, identity mismatch, stale boot or cancellation', async () => {
  for (const scenario of ['two', 'wrong', 'old', 'different-adapter', 'cancelled']) {
    const controller = new AbortController();
    const old = disconnectingPort();
    const replacement = Object.assign(fakePort(request => response(request,
      scenario === 'wrong' ? { cardId: 'lw-111111111111' } : scenario === 'old' ? { bootId: 'boot-old' } : {})), {
      getInfo: scenario === 'different-adapter' ? () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) : espUsb,
    });
    const serial = { getPorts: async () => {
      if (scenario === 'cancelled') controller.abort();
      return scenario === 'two' ? [old, replacement, disconnectingPort()] : [replacement];
    } };
    const expectedCode = scenario === 'old' ? 'stale_boot' : scenario === 'wrong' ? 'identity_mismatch' : 'disconnected';
    await assert.rejects(openUsbWifiSession({
      port: old, expected: { ...expected, previousBootId: 'boot-old' }, serial, afterInstall: true,
      signal: controller.signal, openTimeoutMs: 300, requestTimeoutMs: 120, helloReadyTimeoutMs: 300,
    }), { code: expectedCode });
    assert.deepEqual(replacement.writes.map(request => request.command), ['wrong', 'old'].includes(scenario) ? ['hello'] : []);
  }
});
test('a non-answering card stays unverified after bounded hello retries', async () => {
  const port = fakePort(() => null);
  const started = performance.now();
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 180, requestTimeoutMs: 50,
    helloReadyTimeoutMs: 180 }), { code: 'timeout' });
  assert.ok(performance.now() - started < 600);
  assert.ok(port.writes.length >= 2 && port.writes.length <= 5);
  assert.ok(port.writes.every(request => request.command === 'hello'));
});
test('a wrong hello identity fails immediately even while boot retries are allowed', async () => {
  const port = fakePort(request => response(request, { cardId: 'lw-wrong' }));
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 150, requestTimeoutMs: 60,
    helloReadyTimeoutMs: 150 }), { code: 'identity_mismatch' });
  assert.deepEqual(port.writes.map(request => request.command), ['hello']);
});
test('rejects passwords that the card cannot save without truncation', async () => {
  const port = fakePort(r => response(r));
  const session = await openUsbWifiSession({ port, expected });
  await assert.rejects(session.provision({ ssid: 'Home', password: 'a'.repeat(64) }), { code: 'invalid_credentials' });
  assert.equal(port.writes.length, 1);
  await session.close();
});
test('an exact USB refusal exposes only a known busy reason and never echoes serial data', async () => {
  const reasons = new Map([
    ['controller-held', /Release control/], ['controller-busy', /operation/],
    ['project-upload', /project save/], ['firmware-update', /card software/],
    ['wiring-check', /wiring/], ['wiring-candidate', /wiring/], ['media-upload', /media/],
    ['discovery', /discovery/], ['live-stream', /preview/], ['restarting', /restart/], ['wifi-joining', /Wi-Fi/],
  ]);
  let detail;
  const port = fakePort(request => response(request, request.command === 'hello' ? {} : {
    ok: false, error: 'busy', busyReason: detail, message: 'private answer', controllerId: 'private owner',
  }));
  const session = await openUsbWifiSession({ port, expected });
  try {
    for (const reason of [...reasons.keys(), 'private reason', '__proto__', ['project-upload'], { name: 'private' }, null, undefined]) {
      detail = reason;
      await assert.rejects(session.scan(), error => {
        assert.equal(error.code, 'busy');
        assert.equal(error.busyReason, reasons.has(reason) ? reason : undefined);
        assert.match(error.message, reasons.get(reason) || /card is busy/i);
        assert.doesNotMatch(error.message + JSON.stringify(error), /private/);
        return true;
      });
    }
    for (const reason of ['project-upload', 'private reason']) {
      detail = reason;
      await assert.rejects(session.join({ ssid: 'Room', password: 'private pass' }, { checkLostProvision: true }), error => {
        assert.equal(error.code, 'busy');
        assert.match(error.message, reasons.get(reason) || /card is busy/i);
        assert.doesNotMatch(error.message + JSON.stringify(error), /private/);
        return true;
      });
    }
    assert.deepEqual(port.writes.filter(row => row.command !== 'scan').map(row => row.command), ['hello', 'provision', 'provision']);
  } finally { await session.close(); }
});
test('recovers a lost provision reply after USB reconnect without sending credentials again', async () => {
  let attemptId = '';
  let savedIntent = null;
  let opens = 0;
  const port = fakePort(r => {
    if (r.command === 'provision') { attemptId = r.id; return null; }
    return response(r, {
      freshInstallEligible: !attemptId,
      attemptId,
      wifi: { handoffGeneration: attemptId ? 2 : 1, transition: attemptId ? 'station' : 'setup-ap', stationIp: attemptId ? '192.168.18.70' : '' },
    });
  });
  const originalOpen = port.open.bind(port);
  port.open = async (...args) => { opens += 1; await originalOpen(...args); };
  const first = await openUsbWifiSession({ port, expected, requestTimeoutMs: 200 });
  await assert.rejects(first.join({ ssid: 'Gallery', password: 'secret123' }, {
    onAttempt: intent => { savedIntent = { ...intent, generation: null }; },
  }), { code: 'timeout' });
  assert.equal(opens, 1);
  const resumed = await openUsbWifiSession({ port, expected });
  await assert.rejects(resumed.resumeAttempt({ ...savedIntent, bootId: 'another-boot' }, { timeoutMs: 0 }), { code: 'attempt_mismatch' });
  assert.equal(port.writes.filter(r => r.command === 'status').length, 0);
  const joined = await resumed.resumeAttempt(savedIntent, { timeoutMs: 0 });
  assert.deepEqual(joined, { state: 'station', stationIp: '192.168.18.70', identity: resumed.identity, handoffGeneration: 2 });
  assert.equal(port.writes.filter(r => r.command === 'provision').length, 1);
  await resumed.close();
});
for (const stationIp of ['127.0.0.2', '192.168.001.20', '8.8.8.8', '192.168.4.1']) {
  test(`does not accept ${stationIp} as joined station evidence`, async () => {
    const port = fakePort(r => response(r, { attemptId: r.id, wifi: { stationIp, handoffGeneration: 1 } }));
    const session = await openUsbWifiSession({ port, expected });
    assert.equal((await session.join({ ssid: 'Home', password: 'secret123' }, { timeoutMs: 0 })).state, 'pending');
    await session.close();
  });
}
