import test from 'node:test';
import assert from 'node:assert/strict';
import { openUsbWifiSession, usbWifiErrorMessage, usbWifiInputIssue } from './usbWifiProvisioning.js';
import { connectEspWithResetSequence, releaseEspTransport } from './flashConnection.js';
const expected = { cardId: 'lw-123456789abc', firmwareVersion: '1.2.3', buildId: 'a'.repeat(40), buildNumber: 123 };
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
  const started = Date.now();
  await assert.rejects(openUsbWifiSession({ port, expected, requestTimeoutMs: 15 }), { code: 'timeout' });
  assert.ok(Date.now() - started < 1000);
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
test('a non-answering card stays unverified after bounded hello retries', async () => {
  const port = fakePort(() => null);
  const started = Date.now();
  await assert.rejects(openUsbWifiSession({ port, expected, openTimeoutMs: 180, requestTimeoutMs: 50,
    helloReadyTimeoutMs: 180 }), { code: 'timeout' });
  assert.ok(Date.now() - started < 600);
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
  assert.deepEqual(joined, { state: 'station', stationIp: '192.168.18.70', identity: resumed.identity });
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
