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
export const USB_OTHER_WINDOW_MESSAGE = 'Another Studio window or tab is using this cable. Close that window, then try again.';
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
      if (port.readable || port.writable) await Promise.race([Promise.resolve().then(() => port.close()).catch(() => {}), sleep(1_000)]);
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
  const windows = new Map();
  channel.onmessage = ({ data }) => { if (data?.id === id && data.from) windows.set(data.from, data.state); };
  try {
    channel.postMessage({ ask: true, id });
    await sleep(heardMs);
    const until = Date.now() + waitMs;
    while ([...windows.values()].includes('holding') && Date.now() < until) await sleep(100);
    if (!windows.size) return 'none';
    return [...windows.values()].every(state => state === 'freed') ? 'freed' : 'busy';
  } finally { channel.close(); }
}

/** The other side of that question. Answers only while this window holds a cable. */
export function answerForCable({ channel = openChannel(), serial = globalThis.navigator?.serial, waitMs = FREE_WAIT_MS - 1_000 } = {}) {
  if (!channel || typeof serial?.getPorts !== 'function') return () => {};
  const from = globalThis.crypto.randomUUID();
  channel.onmessage = async ({ data }) => {
    if (!data?.ask) return;
    const say = state => channel.postMessage({ id: data.id, from, state });
    const held = (await Promise.resolve(serial.getPorts()).catch(() => [])).filter(port => !usbPortIsFree(port));
    if (!held.length) return;
    say('holding');
    const freed = await Promise.all(held.map(port => freeUsbPort(port, { waitMs })));
    say(freed.every(Boolean) ? 'freed' : 'busy');
  };
  return () => channel.close();
}
