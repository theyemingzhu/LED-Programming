import { isCh340Port, serialPortCleanupState } from './flashConnection.js';
export { isCh340Port };

// A delayed Windows USB device list can take two seconds. Leave room for
// that result while keeping the ordinary chooser tied to the original click.
const GRANT_LOOKUP_TIMEOUT_MS = 2500;

// A Windows CH340 can briefly reject an open just after the previous
// handle closed. Retry only this native open, before any command, on
// the same idle device and within the original caller's deadline.
export async function openEspSerial(port, open, { signal, deadline = Infinity } = {}) {
  try {
    return await open();
  } catch (error) {
    const pause = 200;
    const available = () => !signal?.aborted && !serialPortCleanupState(port)
      && port.connected !== false && !port.readable && !port.writable;
    if (error?.name !== 'NetworkError' || !isCh340Port(port) || !available()
      || Date.now() + pause >= deadline) throw error;
    await new Promise(resolve => setTimeout(resolve, pause));
    if (!available() || Date.now() >= deadline) throw error;
    return open();
  }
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

export async function selectEspSerialPort({ suppliedPort = null, serial = globalThis.navigator?.serial } = {}) {
  if (suppliedPort) return suppliedPort;
  return await singleGrantedEspPort(serial) || serial.requestPort();
}
