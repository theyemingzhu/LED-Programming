// One cable, one user at a time. Studio opens a USB port for its own short
// checks, and a press by the person comes before those. This is the one place
// that gets a held port back, or says truthfully who has it.
import { clearSerialPortBlock, serialPortCleanupState } from './flashConnection.js';
import { hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { getActiveUsbInspection } from './usbInspection.js';

const CHANNEL = 'lw-usb-cable';
const FREE_WAIT_MS = 8_000;
const IDLE_MS = 2_000;
const HEARD_MS = 400;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export const USB_STUCK_MESSAGE = 'This page still holds the cable from an earlier step. Reload the page to let it go, then press “It is on a USB cable” again.';
export const USB_OTHER_WINDOW_MESSAGE = 'Another Studio window or tab may still be using this cable. Keep it connected and let any installation or USB check finish, then try again.';
export const USB_OTHER_PROGRAM_MESSAGE = 'Studio could not open the cable. Another program may be using it, such as Arduino or a serial monitor. Close it, or unplug the cable and plug it in again. Then try again.';

const quietReads = new WeakMap();

/** A read-only check that anything the person asks for may end early. */
export function holdQuietly(port, release) {
  const releases = quietReads.get(port) || new Set();
  quietReads.set(port, releases.add(release));
  return () => releases.delete(release);
}

export const usbPortIsFree = port => !port.readable && !port.writable && !serialPortCleanupState(port);
const inTask = () => Boolean(getActiveUsbInspection()) || hasStudioHardwareOperation();
const unlocked = port => !port.readable?.locked && !port.writable?.locked;

/**
 * Get this page's own hold on a port released. A quiet check is ended, anything
 * else is waited for. A port that was left open with nobody reading or writing
 * is closed. An install, or any other running card task, is never interrupted.
 */
export async function freeUsbPort(port, { signal, waitMs = FREE_WAIT_MS, idleMs = IDLE_MS } = {}) {
  const until = Date.now() + waitMs;
  let idleSince = 0;
  while (!usbPortIsFree(port)) {
    if (signal?.aborted || inTask()) return false;
    for (const release of [...(quietReads.get(port) || [])]) release();
    const state = serialPortCleanupState(port);
    if (state === 'pending' || !unlocked(port)) idleSince = 0;
    else idleSince ||= Date.now();
    if (idleSince && (state === 'failed' || Date.now() - idleSince >= idleMs)) {
      if (port.readable || port.writable) {
        // An install can start, or a checking window close, in this gap.
        const close = Promise.resolve().then(() => {
          if (!signal?.aborted && !inTask() && unlocked(port)) return port.close();
        }).catch(() => {});
        await Promise.race([close, sleep(1_000)]);
        if (signal?.aborted || inTask()) return false;
      }
      if (!port.readable && !port.writable) clearSerialPortBlock(port);
      if (usbPortIsFree(port)) return true;
      idleSince = 0;
    }
    if (Date.now() >= until) return false;
    await sleep(100);
  }
  return !signal?.aborted;
}

function openChannel() {
  try { return new BroadcastChannel(CHANNEL); } catch { return null; }
}

/**
 * Ask the other Studio windows of this browser about a cable that would not
 * open. Each lets go of a quiet check. Resolves 'busy' when one keeps its cable,
 * 'freed' when one let go, and 'none' when no window had a cable open.
 */
export async function askOtherWindowsForCable({ channel = openChannel(), heardMs = HEARD_MS, waitMs = FREE_WAIT_MS } = {}) {
  if (!channel) return 'none';
  const id = globalThis.crypto.randomUUID();
  const checkUntil = Date.now() + heardMs + waitMs;
  const windows = new Map();
  channel.onmessage = ({ data }) => {
    if (data?.id !== id || !data.from || Date.now() >= checkUntil || windows.get(data.from) === 'busy') return;
    if (data.state === 'none') windows.delete(data.from);
    else windows.set(data.from, data.state);
  };
  try {
    channel.postMessage({ ask: true, id, checkUntil });
    await sleep(heardMs);
    while (Date.now() < checkUntil) {
      const states = [...windows.values()];
      if (states.includes('busy') || !states.some(state => state === 'checking' || state === 'holding')) break;
      await sleep(Math.min(100, checkUntil - Date.now()));
    }
    if (!windows.size) return 'none';
    return [...windows.values()].every(state => state === 'freed') ? 'freed' : 'busy';
  } finally { channel.close(); }
}

/** Tell a new requester we heard it before the browser lists its USB ports. */
export function answerForCable({ channel = openChannel(), serial = globalThis.navigator?.serial, waitMs = FREE_WAIT_MS - 1_000 } = {}) {
  if (!channel || typeof serial?.getPorts !== 'function') return () => {};
  const from = globalThis.crypto.randomUUID();
  let closed = false;
  channel.onmessage = async ({ data }) => {
    if (!data?.ask || !data.id) return;
    // Older requesters treat any reply from a window with no open port
    // as busy. Only opt-in requests understand 'checking' and 'none'.
    const checks = Number.isFinite(data.checkUntil);
    const signal = { get aborted() { return closed || (checks && Date.now() >= data.checkUntil); } };
    const say = state => { if (!signal.aborted) channel.postMessage({ id: data.id, from, state }); };
    if (signal.aborted) return;
    if (checks) say('checking');
    let held;
    try { held = (await serial.getPorts()).filter(port => !usbPortIsFree(port)); }
    catch { if (checks) say('busy'); return; }
    if (signal.aborted) return;
    if (!held.length) { if (checks) say('none'); return; }
    say('holding');
    const freed = await Promise.all(held.map(port => freeUsbPort(port, { waitMs, signal })));
    say(freed.every(Boolean) ? 'freed' : 'busy');
  };
  return () => { closed = true; channel.close(); };
}
