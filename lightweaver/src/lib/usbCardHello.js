import { blockSerialPort, quarantineSerialPort, serialPortCleanupState } from './flashConnection.js';
import { noteSetupNetwork } from './cardIdentity.js';
import { openEspSerial, releaseUartLines, usbOpenFailure } from './serialPortSelection.js';
import {
  SERIAL_WRITE_CHUNK_BYTES, SERIAL_WRITE_PACE_MS, USB_WIFI_PROTOCOL,
} from './usbWifiProvisioning.js';
import { holdQuietly } from './usbPortHold.js';

const CARD_ID = /^lw-[a-f\d]{12}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][\w.+-]*)?$/;
const RESEND_MS = 900;
export const USB_OPEN_TIMEOUT = 'The USB port did not open in time. Wait for it to finish opening, then check the cable again.';
const UNVERIFIED = 'usb-hello-unverified';
const INTERRUPTED = 'usb-read-interrupted';

// The same safe wording at each entry point. Neither native driver errors
// nor data read from an unverified device belong in these messages.
export function usbHelloProblem(code) {
  if (code === UNVERIFIED) return 'The card replied over USB, but Studio could not verify it. Check the cable and try again.';
  if (code === INTERRUPTED) return 'The USB check was interrupted. Check the cable connection and try again.';
  return '';
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function isNativeEspPort(port) {
  try {
    const info = port.getInfo();
    return info.usbVendorId === 0x303a && info.usbProductId === 0x1001;
  } catch { return false; }
}

function newId() { return globalThis.crypto.randomUUID(); }

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

// What the card says it plays and what it is called. Every field is additive:
// a card on older firmware sends none of them, and absent means unknown, never
// "no project". hasProject stays null until the card says so.
function readCardSummary(reply) {
  return {
    projectId: text(reply.projectId, 64),
    projectName: text(reply.projectName, 48),
    projectRevision: Number.isSafeInteger(reply.projectRevision) && reply.projectRevision >= 0 ? reply.projectRevision : null,
    projectFingerprint: text(reply.projectFingerprint, 96),
    hasProject: typeof reply.hasProject === 'boolean' ? reply.hasProject : null,
    cardName: text(reply.cardName, 32),
    // Wi-Fi can be changed over this cable on a card that already holds a
    // project. Only an explicit true from the card turns it on.
    usbWifiChange: reply.usbWifiChange === true,
  };
}

function readIdentity(reply) {
  if (reply.version !== 1 || reply.ok !== true) return null;
  if (typeof reply.cardId !== 'string' || !CARD_ID.test(reply.cardId)) return null;
  if (typeof reply.bootId !== 'string' || !reply.bootId || reply.bootId.length > 96) return null;
  if (typeof reply.firmwareVersion !== 'string' || !SEMVER.test(reply.firmwareVersion)) return null;
  if (!Number.isSafeInteger(reply.buildNumber)) return null;
  noteSetupNetwork(reply.cardId, reply.setupNetwork);
  const wifi = reply.wifi && typeof reply.wifi === 'object' ? reply.wifi : {};
  return Object.freeze({
    ...readCardSummary(reply),
    cardId: reply.cardId,
    bootId: reply.bootId,
    firmwareVersion: reply.firmwareVersion,
    buildId: typeof reply.buildId === 'string' ? reply.buildId.slice(0, 64) : '',
    buildNumber: reply.buildNumber,
    freshInstallEligible: reply.freshInstallEligible === true,
    wifi: Object.freeze({
      stationIp: typeof wifi.stationIp === 'string' ? wifi.stationIp.slice(0, 45) : '',
      transition: typeof wifi.transition === 'string' ? wifi.transition.slice(0, 32) : '',
      ...(typeof wifi.transitionPending === 'boolean' ? { transitionPending: wifi.transitionPending } : {}),
      apActive: wifi.apActive === true,
    }),
  });
}

/**
 * Ask the running Lightweaver firmware who it is over USB, with no expected
 * identity. Sends only the `hello` command (never credentials). Resolves a
 * frozen identity, or null when nothing valid answers in time: a blank board
 * or one in the bootloader stays silent, and the caller falls back to the
 * slower flash-read inspection. With requireOpen, distinguish genuine silence
 * from a failed open, an interrupted check or an unverifiable reply.
 */
export async function helloUsbCard({
  port, timeoutMs = 2500, replyTimeoutMs = timeoutMs, signal, requireOpen = false, singleRequest = false, nativeReleaseCurrent,
} = {}) {
  if (signal?.aborted) return null;
  if (!port?.open || serialPortCleanupState(port)) {
    if (requireOpen) throw usbOpenFailure(port || {});
    return null;
  }
  // The native open, CH340 retry and hello share one elapsed-time budget.
  const openDeadline = performance.now() + timeoutMs;
  let reader, writer, closed = false, done = false, cancelled = false;
  const ids = new Set();
  let problem = '', answer = null, sent = false;
  let settle;
  const result = new Promise(resolve => { settle = resolve; });
  const finish = value => { if (!done) { done = true; settle(value); } };
  const cancel = () => { cancelled = true; problem = ''; finish(null); };
  const interrupted = () => {
    if (closed || done) return;
    problem = INTERRUPTED;
    finish(null);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  const letGo = holdQuietly(port, cancel);

  const close = async () => {
    if (closed) return;
    closed = true;
    try { await Promise.race([reader?.cancel(), delay(300)]); } catch { /* detached */ }
    try { void writer?.abort().catch(() => {}); } catch { /* detached */ }
    try { reader?.releaseLock(); } catch { /* detached */ }
    try { writer?.releaseLock(); } catch { /* detached */ }
    const native = answer && typeof nativeReleaseCurrent === 'function' && isNativeEspPort(port);
    const deadline = performance.now() + 300;
    let expired = false;
    const current = () => !expired && !cancelled && !signal?.aborted && port.connected !== false
      && performance.now() < deadline && isNativeEspPort(port) && nativeReleaseCurrent(answer);
    const closing = Promise.resolve().then(async () => {
      // Windows can drop DTR first on close or a combined request, resetting
      // USB Serial/JTAG. Only a verified first Find may release these lines.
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
    // A native line request cannot be cancelled. Keep exclusive ownership
    // through the actual close, even if the caller's 300 ms budget expires.
    const pendingMessage = 'USB serial port is still closing after a card check. Retry after it clears.';
    if (native) quarantineSerialPort(port, closing, pendingMessage);
    const outcome = await Promise.race([
      closing.then(() => 'closed', () => 'failed'), delay(300).then(() => 'pending'),
    ]);
    if (native) {
      expired = outcome === 'pending';
      if (outcome !== 'closed' || cancelled || signal?.aborted || port.connected === false) answer = null;
    } else if (outcome === 'pending') quarantineSerialPort(port, closing, pendingMessage);
    else if (outcome === 'failed') blockSerialPort(port);
  };

  let opened = false;
  try {
    // Native serial open can stay pending; bound the promise itself.
    const opening = openEspSerial(port, () => port.open({ baudRate: 115200 }), { signal, deadline: openDeadline });
    let timer;
    const outcome = await Promise.race([
      opening.then(() => 'opened', error => ({ error })),
      // Before a reader exists only cancellation can settle the result.
      // A native open cannot be aborted, so its late handle must stay reserved.
      result.then(() => 'cancelled'),
      new Promise(resolve => { timer = setTimeout(() => resolve('timed-out'), Math.max(0, openDeadline - performance.now())); }),
    ]);
    clearTimeout(timer);
    if (outcome === 'timed-out' || outcome === 'cancelled') {
      quarantineSerialPort(port, opening.then(() => port.close?.(), () => undefined),
        'USB serial port is still finishing an earlier open. Retry after it clears.');
      closed = true;
      if (requireOpen && outcome === 'timed-out' && !signal?.aborted) {
        throw Object.assign(new Error(USB_OPEN_TIMEOUT), { code: 'usb-open-failed', timedOut: true });
      }
      return null;
    }
    if (outcome !== 'opened') {
      closed = true;
      if (requireOpen) throw usbOpenFailure(port, outcome.error);
      return null;
    }
    opened = true;
    await releaseUartLines(port);
    if (signal?.aborted || done) return null;
    // A Windows driver can need two seconds to open the port. Keep the
    // overall cap and start the short silence check only once it is open.
    const deadline = Math.min(openDeadline, performance.now() + replyTimeoutMs);
    if (performance.now() >= deadline) throw new Error('USB check timed out before the first hello');
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    const decoder = new TextDecoder();
    let buffer = '';
    void (async () => {
      try {
        while (!closed) {
          const { value, done: eof } = await reader.read();
          if (eof) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > 32_768) buffer = buffer.slice(-4096);
          let end;
          while ((end = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
            let reply;
            try { reply = JSON.parse(line); } catch { continue; }
            if (reply?.protocol !== USB_WIFI_PROTOCOL || reply.command !== 'hello' || !ids.has(reply.id)) continue;
            const identity = readIdentity(reply);
            if (identity) { finish(identity); return; }
            // A matching reply arrived. Give any later valid hello the rest
            // of the normal response window, without reopening the port.
            if (!done) problem = UNVERIFIED;
          }
        }
      } catch { /* arbitrary serial data is never surfaced */ }
      interrupted();
    })();

    const send = async () => {
      const id = newId();
      ids.add(id);
      const frame = new TextEncoder().encode(JSON.stringify({
        protocol: USB_WIFI_PROTOCOL, version: 1, id, command: 'hello',
      }) + '\n');
      try {
        for (let offset = 0; offset < frame.length; offset += SERIAL_WRITE_CHUNK_BYTES) {
          if (closed || done || performance.now() >= deadline) return;
          await writer.write(frame.subarray(offset, offset + SERIAL_WRITE_CHUNK_BYTES));
          if (offset + SERIAL_WRITE_CHUNK_BYTES < frame.length) await delay(SERIAL_WRITE_PACE_MS);
        }
        sent = true;
      } catch { interrupted(); }
    };
    // The paired address check has less than a second. Leave room for
    // a second, read-only hello if its first reply was lost. Never reopen
    // the port, reset the card, or extend the deadline to send a retry.
    const retryDelay = Math.min(RESEND_MS, Math.max(350, (deadline - performance.now()) / 2));
    void (async () => {
      while (!done && !closed && performance.now() < deadline) {
        await send();
        if (singleRequest) return;
        await delay(retryDelay);
      }
    })();
    let timeoutTimer;
    const timeout = new Promise(resolve => { timeoutTimer = setTimeout(() => resolve(null), Math.max(0, deadline - performance.now())); });
    try { answer = await Promise.race([result, timeout]); } finally { clearTimeout(timeoutTimer); }
    if (!answer && !done && !sent && !problem) problem = INTERRUPTED;
  } catch (error) {
    if (!opened && requireOpen && error?.code === 'usb-open-failed') throw error;
    if (opened && !done) problem = INTERRUPTED;
  } finally {
    signal?.removeEventListener('abort', cancel);
    done = true;
    if (opened) await close();
    letGo();
  }
  if (!answer && requireOpen && problem && !signal?.aborted) {
    throw Object.assign(new Error(usbHelloProblem(problem)), { code: problem });
  }
  return answer;
}
