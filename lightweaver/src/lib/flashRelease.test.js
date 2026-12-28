import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { serialPortCleanupState } from './flashConnection.js';
import { flashFirmwareAndRelease } from './flashWorkflow.js';

// The pinned browser package uses extensionless relative imports. Resolve
// just those inside the package, for the duration of its first import.
async function loadSerialLibrary() {
  const root = new URL('.', import.meta.resolve('esptool-js')).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(root) && /^\.{1,2}\/[\w/-]+$/.test(specifier)) {
        return next(specifier + '.js', context);
      }
      return next(specifier, context);
    },
  });
  try { return await import('esptool-js'); }
  finally { hook.deregister(); }
}

const { ESPLoader, Transport } = await loadSerialLibrary();
const { disconnectESP, flashFirmware } = await import('./flash.js');

// Run Studio's actual write and release helpers with the real library's
// reset, signal and reply handling. No physical serial port is opened.
function factory(type, { firstSignal, dropLastReply = false } = {}) {
  const events = [];
  const closed = Promise.withResolvers();
  const port = {
    getInfo: () => type === 'CH340'
      ? { usbVendorId: 0x1a86, usbProductId: 0x7523 }
      : { usbVendorId: 0x303a, usbProductId: 0x1001 },
    async setSignals(signals) {
      events.push(signals);
      const wait = firstSignal;
      firstSignal = null;
      await wait;
    },
    async close() { events.push('close'); closed.resolve(); },
  };
  const transport = new Transport(port);
  const loader = new ESPLoader({ transport, baudrate: 115200, terminal: { clean() {}, writeLine() {}, write() {} } });
  loader.chip = { CHIP_NAME: 'ESP32-S3' };
  loader.writeFlash = async options => {
    assert.equal(options.eraseAll, true);
    assert.equal(options.fileArray[0].address, 0);
    assert.equal(typeof options.calculateMD5Hash, 'function');
    events.push('write');
    options.reportProgress(0, 4, 4);
  };
  let registers = 0;
  transport.write = async packet => {
    events.push(packet[1]);
    if (++registers === 4 && dropLastReply) return;
    // SLIP delimiters, eight-byte reply header, two zero status bytes.
    transport.buffer = Uint8Array.of(0xc0, 1, packet[1], 2, 0, 0, 0, 0, 0, 0, 0, 0xc0);
  };
  const run = ({ beforeWrite, resetTimeoutMs } = {}) => flashFirmwareAndRelease({
    loader, transport, file: new Blob([Uint8Array.of(0xe9, 0, 0, 0)]), address: 0, eraseAll: true,
    flashFirmware: (...args) => flashFirmware(...args, () => { events.push('check'); beforeWrite?.(); }),
    onProgress: progress => events.push(progress), disconnectESP, resetTimeoutMs,
  });
  return { run, port, events, closed: closed.promise, writeReg: loader.ESP_WRITE_REG };
}

const dtrOff = { dataTerminalReady: false };
const rtsOff = { requestToSend: false };
for (const type of ['native', 'CH340']) {
  test('factory write leaves the S3 restart to one watchdog sequence on ' + type, async () => {
    const { events, run, writeReg } = factory(type);
    await run();
    // Transport.setRTS on Windows also reapplies the current DTR setting.
    const release = type === 'native' ? [dtrOff] : [rtsOff, dtrOff, dtrOff];
    assert.deepEqual(events, ['check', 'write', 1, ...release, writeReg, writeReg, writeReg, writeReg, 'close']);
  });
}

test('a paused first CH340 signal is bounded and only its eventual owner may close the port', { timeout: 4000 }, async () => {
  const hold = Promise.withResolvers();
  const { run, port, events, closed, writeReg } = factory('CH340', { firstSignal: hold.promise });
  try {
    await assert.rejects(run({ resetTimeoutMs: 50 }), /USB release could not be confirmed/);
    assert.equal(serialPortCleanupState(port), 'pending');
    assert.deepEqual(events, ['check', 'write', 1, rtsOff]);
  } finally { hold.resolve(); }
  await closed;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(serialPortCleanupState(port), '');
  assert.deepEqual(events, ['check', 'write', 1, rtsOff, dtrOff, dtrOff, writeReg, writeReg, writeReg, writeReg, 'close']);
});

test('a final identity refusal releases USB without a factory write or restart', async () => {
  const { run, events } = factory('native');
  await assert.rejects(run({ beforeWrite() { throw new Error('wrong card'); } }), /wrong card/);
  assert.deepEqual(events, ['check', 'close']);
});

test('a lost reply after arming the watchdog releases once without another write or proof of boot', async () => {
  const { run, events, writeReg } = factory('native', { dropLastReply: true });
  const result = await run();
  assert.equal(result, undefined);
  assert.deepEqual(events, ['check', 'write', 1, dtrOff, writeReg, writeReg, writeReg, writeReg, 'close']);
});
