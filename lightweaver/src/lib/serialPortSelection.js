import { blockSerialPort, isCh340Port, quarantineSerialPort, serialPortCleanupState } from './flashConnection.js';
export { isCh340Port };

// A delayed Windows USB device list can take two seconds. Leave room for
// that result while keeping the ordinary chooser tied to the original click.
const GRANT_LOOKUP_TIMEOUT_MS = 2500;

export const USB_PERMISSION_MESSAGE = 'Studio needs permission to open this USB card. Check the browser permission and try again.';

// COM here is the marking on a dual-socket board, independent of the
// computer's serial device name. Single-socket boards still work as before.
export const USB_SOCKET_HINT = 'If the card has sockets marked USB and COM, plug the data cable into COM only.';

export function usbPermissionDenied(error) {
  return error?.name === 'SecurityError' || error?.name === 'NotAllowedError';
}

// Distinguish an open failure from a dismissed chooser (NotFoundError)
// and from an open, silent board that needs the bootloader inspection.
export function usbOpenFailure(port, cause) {
  const unavailable = cause?.name === 'NotFoundError' || port.connected === false;
  const message = unavailable
    ? 'This USB card is no longer available. Check its cable and try again.'
    : usbPermissionDenied(cause)
      ? USB_PERMISSION_MESSAGE
      : 'Studio could not open this USB card. Close any other serial connection and try again.';
  return Object.assign(new Error(message, { cause }), { code: 'usb-open-failed', unavailable });
}

// A Windows CH340 can briefly reject an open just after the previous
// handle closed. Retry only this native open, before any command, on
// the same idle device and within the caller's performance.now() deadline.
export async function openEspSerial(port, open, { signal, deadline = Infinity } = {}) {
  try {
    return await open();
  } catch (error) {
    const pause = 200;
    const available = () => !signal?.aborted && !serialPortCleanupState(port)
      && port.connected !== false && !port.readable && !port.writable;
    if (error?.name !== 'NetworkError' || !isCh340Port(port) || !available()
      || performance.now() + pause >= deadline) throw error;
    await new Promise(resolve => setTimeout(resolve, pause));
    if (!available() || performance.now() >= deadline) throw error;
    return open();
  }
}

// On a USB-UART bridge both control lines can be on after an open, and they are
// wired to the card's reset and BOOT pins. Windows drivers then hold a healthy
// card down, so it plays nothing and says nothing. RTS goes first: DTR first
// would pull reset for a moment. Never throws; a driver without it is left alone.
export async function releaseUartLines(port, stillCurrent = () => true) {
  if (!isCh340Port(port) || typeof port.setSignals !== 'function') return;
  const budget = 300;
  const deadline = performance.now() + budget;
  let expired = false, timer;
  const release = (async () => {
    if (port.connected === false || !stillCurrent()) return;
    await port.setSignals({ requestToSend: false });
    // The driver cannot cancel RTS. Its reply may arrive after this port
    // has closed and reopened for another check, or before a late timer.
    if (expired || performance.now() >= deadline || port.connected === false || !isCh340Port(port) || !stillCurrent()) return;
    await port.setSignals({ dataTerminalReady: false });
  })().catch(() => {});
  await Promise.race([release, new Promise(resolve => {
    timer = setTimeout(() => { expired = true; resolve(); }, budget);
  })]);
  clearTimeout(timer);
}

export function isNativeEspPort(port) {
  try {
    const info = port.getInfo();
    return info.usbVendorId === 0x303a && info.usbProductId === 0x1001;
  } catch { return false; }
}

// On Windows a combined release or close can drop DTR before RTS and reset
// native USB Serial/JTAG. Only a verified session can opt into this sequence.
export async function closeEspSerial(port, { signal, nativeReleaseCurrent, pendingMessage }) {
  const native = typeof nativeReleaseCurrent === 'function' && isNativeEspPort(port);
  const deadline = performance.now() + 300;
  let expired = false;
  const current = () => !expired && !signal?.aborted && port.connected !== false
    && performance.now() < deadline && isNativeEspPort(port) && nativeReleaseCurrent();
  const closing = Promise.resolve().then(async () => {
    if (native && typeof port.setSignals === 'function') {
      try {
        if (current()) {
          await port.setSignals({ requestToSend: false });
          if (current()) await port.setSignals({ dataTerminalReady: false });
        }
      } catch { /* Do not touch DTR after an RTS failure. Still close. */ }
    }
    return port.close();
  });
  // A native line request cannot be cancelled. Reserve the port through the
  // actual close even when the caller's deadline expires.
  if (native) quarantineSerialPort(port, closing, pendingMessage);
  const outcome = await Promise.race([
    closing.then(() => 'closed', () => 'failed'), new Promise(resolve => setTimeout(() => resolve('pending'), 300)),
  ]);
  expired = outcome === 'pending';
  if (!native && expired) quarantineSerialPort(port, closing, pendingMessage);
  else if (!native && outcome === 'failed') blockSerialPort(port);
  return { native, outcome };
}

// Sustained full-image readback on the Windows CH340 dropped bytes at
// 921600. Use the tested lower line rate from the first connection.
export function espFlashBaudRate(port) {
  return isCh340Port(port) ? 460800 : 921600;
}

function isConnectedUsbPort(port) {
  if (!port || port.connected === false || typeof port.getInfo !== 'function') return false;
  try {
    const info = port.getInfo();
    return Number.isInteger(info?.usbVendorId) && info.usbVendorId > 0
      && Number.isInteger(info?.usbProductId) && info.usbProductId > 0;
  } catch {
    return false;
  }
}

// Enumeration never asks for a grant. A USB printer, a second board or an
// unrecognized adapter leaves the choice to a person in an explicit action.
export async function singleGrantedEspPort(serial = globalThis.navigator?.serial, { signal } = {}) {
  if (signal?.aborted) return null;
  if (typeof serial?.getPorts === 'function') {
    let timer, cancel;
    try {
      const authorized = await Promise.race([
        serial.getPorts(),
        new Promise(resolve => {
          cancel = () => resolve([]);
          timer = setTimeout(cancel, GRANT_LOOKUP_TIMEOUT_MS);
          signal?.addEventListener('abort', cancel, { once: true });
        }),
      ]);
      if (signal?.aborted) return null;
      const eligible = Array.isArray(authorized) ? authorized.filter(isConnectedUsbPort) : [];
      if (eligible.length === 1) {
        const [port] = eligible;
        const { usbVendorId, usbProductId } = port.getInfo();
        if (isCh340Port(port) || (usbVendorId === 0x303a && usbProductId === 0x1001)) return port;
      }
    } catch { /* The normal chooser still owns permission requests. */ }
    finally {
      clearTimeout(timer);
      if (cancel) signal?.removeEventListener('abort', cancel);
    }
  }
  return null;
}

export async function selectEspSerialPort({ suppliedPort = null, serial = globalThis.navigator?.serial, signal } = {}) {
  signal?.throwIfAborted();
  if (suppliedPort) return suppliedPort;
  const granted = await singleGrantedEspPort(serial, { signal });
  // A cancelled lookup also returns null. Only an active user gesture may
  // fall through to the chooser when no single grant is available.
  signal?.throwIfAborted();
  if (granted) return granted;
  // The browser owns an already visible chooser. Discard a late answer
  // before the caller can open the device after the screen was closed.
  const selected = await serial.requestPort();
  signal?.throwIfAborted();
  return selected;
}
