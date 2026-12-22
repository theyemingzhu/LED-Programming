import assert from 'node:assert/strict';
import test from 'node:test';
import { espFlashBaudRate, isCh340Port, selectEspSerialPort, singleGrantedEspPort } from './serialPortSelection.js';

const usb = (id, connected = true) => ({ id, connected,
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }) });
const bluetooth = { id: 'bluetooth', connected: true,
  getInfo: () => ({ bluetoothServiceClassId: '1101' }) };

test('use the tested CH340 rate without slowing native USB or guessing from a name', () => {
  const ch340 = { getInfo: () => ({usbVendorId: 0x1a86, usbProductId: 0x7523}) };
  assert.equal(isCh340Port(ch340), true);
  assert.equal(espFlashBaudRate(ch340), 460800);
  assert.equal(espFlashBaudRate(usb('native')), 921600);
  assert.equal(espFlashBaudRate({ getInfo: () => ({usbVendorId: 0x1a86, usbProductId: 0x55d4}) }), 921600);
  assert.equal(isCh340Port({getInfo() {throw Error('unplugged');}}), false);
});

test('an explicit port takes priority without enumerating or prompting', async () => {
  const selected = usb('selected');
  let enumerations = 0;
  let prompts = 0;
  assert.equal(await selectEspSerialPort({ suppliedPort: selected, serial: {
    getPorts: async () => { enumerations++; return []; },
    requestPort: async () => { prompts++; return usb('prompted'); },
  } }), selected);
  assert.equal(enumerations, 0);
  assert.equal(prompts, 0);
});

test('one connected, previously authorized USB port is reused', async () => {
  const remembered = usb('remembered');
  let prompts = 0;
  assert.equal(await selectEspSerialPort({ serial: {
    getPorts: async () => [bluetooth, usb('disconnected', false), remembered],
    requestPort: async () => { prompts++; return usb('prompted'); },
  } }), remembered);
  assert.equal(prompts, 0);
});

test('zero, multiple, and unidentified USB ports retain the normal chooser', async () => {
  for (const authorized of [[], [usb('one'), usb('two')], [bluetooth],
    [{ getInfo: () => ({ usbVendorId: 0x5555, usbProductId: 0x4444 }) }],
    [{ id: 'unknown', connected: true }]]) {
    const chosen = usb('prompted');
    let prompts = 0;
    assert.equal(await selectEspSerialPort({ serial: {
      getPorts: async () => authorized,
      requestPort: async () => { prompts++; return chosen; },
    } }), chosen);
    assert.equal(prompts, 1);
  }
});

test('a passive lookup never prompts, guesses between adapters, or uses an unknown USB device', async () => {
  const uart = { getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) };
  const unrelated = { getInfo: () => ({ usbVendorId: 0x1234, usbProductId: 0x0101 }) };
  for (const grants of [[], [uart], [uart, usb('native')], [unrelated], [uart, unrelated]]) {
    const selected = await singleGrantedEspPort({
      getPorts: async () => grants,
      requestPort: () => assert.fail('background chooser'),
    });
    assert.equal(selected, grants.length === 1 && grants[0] === uart ? uart : null);
  }
});

test('a slow list of approved adapters still reuses the one connected card', async () => {
  const remembered = usb('remembered');
  let prompts = 0;
  const serial = {
    getPorts: async () => {
      await new Promise(resolve => setTimeout(resolve, 650));
      return [remembered];
    },
    requestPort: async () => { prompts++; return usb('prompted'); },
  };
  const [passive, explicit] = await Promise.all([singleGrantedEspPort(serial), selectEspSerialPort({ serial })]);
  assert.equal(prompts, 0);
  assert.equal(passive, remembered);
  assert.equal(explicit, remembered);
});

test('cancelling a stalled port list returns immediately and ignores the late grant', async () => {
  const controller = new AbortController();
  let release;
  const late = new Promise(resolve => { release = resolve; });
  const result = singleGrantedEspPort({ getPorts: () => late }, { signal: controller.signal });
  controller.abort();
  release([usb('late')]);
  assert.equal(await result, null);
});

test('closing an explicit lookup during enumeration never launches the chooser', async () => {
  const controller = new AbortController();
  let release, prompts = 0;
  const result = selectEspSerialPort({ signal: controller.signal, serial: {
    getPorts: () => new Promise(resolve => { release = resolve; }),
    requestPort: async () => { prompts++; return usb('unexpected'); },
  } });
  controller.abort();
  release([]);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(prompts, 0);
});

test('a port granted after cancellation never reaches the caller', async () => {
  const controller = new AbortController();
  let choose;
  const chooser = new Promise(resolve => { choose = resolve; });
  const result = selectEspSerialPort({ signal: controller.signal, serial: {
    requestPort: async () => {
      controller.abort();
      return chooser;
    },
  } });
  choose(usb('late'));
  await assert.rejects(result, { name: 'AbortError' });
});

test('failed or stalled enumeration falls back to the normal chooser', async () => {
  const chosen = usb('prompted');
  for (const getPorts of [
    async () => { throw new Error('enumeration unavailable'); },
    async () => new Promise(() => {}),
  ]) {
    let prompts = 0;
    assert.equal(await selectEspSerialPort({ serial: {
      getPorts,
      requestPort: async () => { prompts++; return chosen; },
    } }), chosen);
    assert.equal(prompts, 1);
  }
});
