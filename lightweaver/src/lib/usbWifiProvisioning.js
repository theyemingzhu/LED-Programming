import { normalizeWifiHandoffHost } from './cardWifiHandoff.js';
import { quarantineSerialPort, serialPortCleanupState } from './flashConnection.js';
import { USB_PERMISSION_MESSAGE, closeEspSerial, releaseUartLines, singleGrantedEspPort, usbPermissionDenied } from './serialPortSelection.js';

export const USB_WIFI_PROTOCOL = 'lightweaver-usb-wifi';

// The firmware checks a nonzero uint32 together with this boot before it
// releases the setup network. Never borrow either value from a LAN reply.
const validGeneration = value => Number.isInteger(value) && value > 0 && value <= 0xffffffff;

// Shared by Find, new cards and installing a piece. One address can answer
// for several cards or several joins, even without a restart.
export function inspectUsbStation(expected, host, status, ackSent, reread = false) {
  const wifi = status.wifi || {};
  const pending = wifi.transitionPending === true;
  const restarted = expected.bootId && status.bootId !== expected.bootId;
  if (!expected.cardId || status.cardId !== expected.cardId) return { problem: 'Another card answered at the new address.' };
  if (!expected.buildId || status.buildId !== expected.buildId
    || (expected.firmwareVersion && status.firmwareVersion !== expected.firmwareVersion)
    || (expected.buildNumber != null && status.buildNumber !== expected.buildNumber)
    || ((pending || restarted) && (!expected.firmwareVersion || !Number.isSafeInteger(expected.buildNumber)))) {
    return { problem: 'The card answered with different card software. Check the USB card.' };
  }
  const setup = value => value === 'setup-ap' || value === 'recovery-ap';
  if (wifi.transport === 'ap' || setup(wifi.transition) || setup(wifi.phase)) {
    return { problem: 'The card is on its setup network. Check that it has joined the same Wi-Fi as this computer.' };
  }
  if (!host || normalizeWifiHandoffHost(host) !== host || (wifi.stationIp && wifi.stationIp !== host)
    || (wifi.ip && wifi.ip !== host)) {
    return { problem: 'The card reported a different Wi-Fi address.' };
  }
  // A restart invalidates the USB attempt. Only an explicit recheck can read
  // the same card on an independently proven, fully settled station. It can
  // never acknowledge a transition from the new boot.
  if ((pending && !expected.bootId) || (restarted && (!reread || ackSent || pending || status.app !== 'Lightweaver'
    || typeof status.bootId !== 'string' || !status.bootId.trim() || wifi.transport !== 'station'
    || wifi.ip !== host || wifi.stationIp !== host || wifi.handoffGeneration !== 0
    || wifi.apActive !== false || wifi.networkBindingsPending !== false))) {
    return { problem: 'The card may have restarted since it joined Wi-Fi.' };
  }
  // A settled station may clear its join number. A pending transition must
  // carry the precise positive generation correlated with the USB attempt.
  if ((pending || (expected.handoffGeneration != null && wifi.handoffGeneration != null && wifi.handoffGeneration !== 0))
    && (!validGeneration(expected.handoffGeneration) || wifi.handoffGeneration !== expected.handoffGeneration)) {
    return { problem: 'The Wi-Fi connection changed. Wait for the current join to finish.' };
  }
  if (!status.bootId || wifi.networkBindingsPending || wifi.joinFailed) return {};
  // Older replies omit transport and phase. They must still report the
  // station address, transition and explicit end of the transition.
  if ((wifi.transport !== undefined && wifi.transport !== 'station') || wifi.stationIp !== host
    || (wifi.phase !== undefined && wifi.phase !== 'connected' && wifi.phase !== wifi.transition)) {
    return { problem: 'The card has not confirmed it is on Wi-Fi yet.' };
  }
  if (pending) {
    if (ackSent || !['handoff-ready', 'handoff-abandoned'].includes(wifi.transition)) return {};
    return { ack: { bootId: expected.bootId, handoffGeneration: expected.handoffGeneration } };
  }
  if (wifi.transitionPending !== false || wifi.transition !== 'station' || wifi.apActive) return {};
  return { ready: true };
}

// Use the same byte limits before installing and before sending. Never
// truncate either field to fit the card, even when pasting into the form.
export function usbWifiInputIssue({ ssid, password, openNetwork = false }) {
  const size = new TextEncoder().encode(ssid || '').length;
  if (size < 1 || size > 32 || /[\u0000-\u001f\u007f]/.test(ssid)) return 'ssid';
  if (!openNetwork && !/^[\x20-\x7e]{8,63}$/.test(password || '')) return 'password';
  return '';
}

const PROTOCOL = USB_WIFI_PROTOCOL;
const MESSAGES = Object.freeze({
  ssid_not_found: 'The card could not find that Wi-Fi network. Check the network name, range, and 2.4 GHz availability.',
  authentication_failed: 'The access point rejected authentication. Check the Wi-Fi password and network security settings.',
  handshake_timeout: 'The Wi-Fi handshake timed out. Check signal strength, password, and access point settings; the card cannot determine which caused it.',
  connection_failed: 'The card could not complete the connection. It did not report a specific cause.',
  identity_mismatch: 'USB answered from a different card or firmware build. Reconnect the exact installed card before sending Wi-Fi details.',
  stale_boot: 'The card has not reported a new boot after installation. Restart the card and retry USB setup.',
  attempt_mismatch: 'The card returned a different Wi-Fi attempt. Retry setup on this exact card.',
  fresh_install_only: 'This card already has saved configuration. Use its local setup page to change Wi-Fi.',
  invalid_credentials: 'Enter a network name of up to 32 bytes and a valid Wi-Fi password (8–63 characters), or choose an open network.',
  persistence_failed: 'The card could not save its Wi-Fi candidate. Keep USB connected and retry.',
  busy: 'The card is busy. Wait a moment and retry.',
  unsupported: 'This firmware does not support Wi-Fi setup over USB. Use the card setup page.',
  occupied_card: 'Studio could not verify that this card is empty. Check which card you selected. No Wi-Fi details were sent.',
  timeout: 'The card did not answer over USB in time. Keep the cable connected and retry, or use the card setup page.',
  disconnected: 'USB disconnected. Reconnect the same card and retry, or use the card setup page.',
  port_releasing: 'USB is finishing an earlier card operation. Wait a moment and retry. If it stays busy, close and reopen the Studio tab, then select the exact card again.',
  port_denied: USB_PERMISSION_MESSAGE,
  port_unreleased: 'USB could not release this card. Close and reopen the Studio tab, then select the exact card again.',
});
export const PREVIOUS_WIFI_RESTORED = 'The card went back to its previous Wi-Fi, and your project is unchanged.';
const JOIN_STAGES =new Set(['association', 'ip', 'station', 'link']);
const CARD_NOTES = new Set([
  'router did not assign an IP address',
  'station association timed out',
  'station restart could not be confirmed',
  'station connection lost',
]);
function safeJoinDiagnostics(wifi) {
  return {
    stage: JOIN_STAGES.has(wifi?.failureStage) ? wifi.failureStage : '',
    driverReason: Number.isSafeInteger(wifi?.driverReason) && wifi.driverReason >= 0 && wifi.driverReason <= 65535
      ? wifi.driverReason : null,
    cardNote: CARD_NOTES.has(wifi?.lastError) ? wifi.lastError : '',
  };
}
// Only the firmware's fixed reason tokens can describe a busy operation.
// An older card reports plain busy during a scan, which can still be polled.
const BUSY_MESSAGES = Object.freeze({
  'controller-held': 'Choose Release control in the Studio window controlling this card, then try again.',
  'controller-busy': 'Wait for the current card operation to finish in Studio, then try again.',
  'project-upload': 'Wait for the project save to finish, then try again.',
  'firmware-update': 'Wait for the card software update to finish, then try again.',
  'restarting': 'Wait for the card to restart, then try again.',
  'wifi-joining': 'The card is already changing Wi-Fi. Wait for it to finish, then check again.',
  'wiring-check': 'Finish the wiring check in Studio, then try again.',
  'wiring-candidate': 'Finish the wiring change in Studio, then try again.',
  'media-upload': 'Wait for the media upload to finish, then try again.',
  'discovery': 'Finish wiring discovery in Studio, then try again.',
  'live-stream': 'Stop the live preview or stream on this card, then try again.',
});
function knownBusyReason(reason) {
  return typeof reason === 'string' && Object.hasOwn(BUSY_MESSAGES, reason);
}
export function retryUsbWifiScan(error) {
  return error?.code === 'busy' && !knownBusyReason(error.busyReason);
}
export function usbWifiErrorMessage(code, busyReason) {
  if (code === 'busy' && knownBusyReason(busyReason)) return BUSY_MESSAGES[busyReason];
  return typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? MESSAGES[code]
    : 'USB setup could not complete. Keep the cable connected and retry, or use the card setup page.';
}
function failure(code, busyReason) {
  const error = Object.assign(new Error(usbWifiErrorMessage(code, busyReason)), { code });
  if (code === 'busy' && knownBusyReason(busyReason)) error.busyReason = busyReason;
  return error;
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function requestId() { return globalThis.crypto.randomUUID(); }
// The ESP32-S3's pinned HWCDC core has a 256-byte receive queue. The app
// drains at most 256 bytes per loop and its factory/blank loop waits 10 ms,
// so a whole authenticated JSON frame in one write can lose its tail before
// the parser sees a newline. Small writes spaced across loop ticks keep the
// exact same request and deadline without changing the card protocol.
export const SERIAL_WRITE_CHUNK_BYTES = 64;
export const SERIAL_WRITE_PACE_MS = 20;

// The record is saved before the factory write, so it identifies what to
// check, never what succeeded. A new USB hello must prove that separately.
export function interruptedNewCardTarget(flow, interruptedFlowId) {
  const target = flow?.installTarget;
  if (!interruptedFlowId || flow?.flowId !== interruptedFlowId || flow.source !== 'web-serial'
    || flow.stage !== 'install-safely' || flow.operation !== 'inspect-card'
    || flow.flowType !== 'studio-project' || flow.strategy !== 'clean-recovery'
    || !/^lw-[a-f0-9]{12}$/i.test(target?.id) || !/^[a-f0-9]{40}$/i.test(target?.buildId)
    || typeof target.firmwareVersion !== 'string' || !target.firmwareVersion
    || !Number.isSafeInteger(target.buildNumber) || target.buildNumber < 1) return null;
  return target;
}

// Only an empty list warrants another lookup. Chrome's NetworkError
// alone cannot tell a busy port from one lost in a USB restart.
async function returningGrant(serial, port, signal, deadline, maybeBusy) {
  if (!serial?.getPorts || signal?.aborted || performance.now() >= deadline) return null;
  const limit = new AbortController();
  const stop = signal ? AbortSignal.any([signal, limit.signal]) : limit.signal;
  const timer = setTimeout(() => limit.abort(), deadline - performance.now());
  try {
    let pause = Math.min(maybeBusy ? 400 : 500, (deadline - performance.now()) / 2);
    while (!stop.aborted && !serialPortCleanupState(port)) {
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(wait);
          stop.removeEventListener('abort', done);
          resolve();
        };
        const wait = setTimeout(done, pause);
        stop.addEventListener('abort', done, { once: true });
      });
      if (stop.aborted || performance.now() >= deadline || serialPortCleanupState(port)) return null;
      let lookup = 'unavailable';
      const grant = await singleGrantedEspPort({
        async getPorts() {
          let ports;
          try { ports = await serial.getPorts(); }
          catch (error) {
            if (usbPermissionDenied(error)) lookup = 'denied';
            throw error;
          }
          if (!Array.isArray(ports)) return [];
          const connected = ports.filter(candidate => candidate?.connected !== false);
          lookup = connected.length ? 'listed' : 'empty';
          // Count unknown adapters too, before the ESP filter runs.
          return connected.length === 1 ? connected : [];
        },
      }, { signal: stop });
      if (lookup === 'denied') throw failure('port_denied');
      // Without evidence that the original disappeared, only its
      // ordinary same-port retries may continue. Never guess a new port.
      if (lookup === 'unavailable' && maybeBusy) return port;
      if (lookup !== 'empty') return grant;
      maybeBusy = false;
      pause = 500;
    }
    return null;
  } finally { clearTimeout(timer); }
}

// No HTTP, browser storage, logging, or event bus participates in this channel.
// Only this explicitly selected, freshly verified USB port receives secrets.
// A factory restart may remove the original Web Serial handle. Re-open only
// after that handle has been released. An adapter match never proves identity:
// the second read-only hello must still match the exact signed install target.
async function reconnectInstalledUsb(options, serial) {
  const { port, signal } = options;
  const deadline = performance.now() + Math.min(options.openTimeoutMs, options.helloReadyTimeoutMs || options.openTimeoutMs);
  let adapter;
  try { adapter = port.getInfo?.(); } catch { /* The device may have detached. */ }
  try {
    if (port.connected === false) throw failure('disconnected');
    return await openWifiPort(options, Boolean(adapter && serial?.getPorts));
  } catch (error) {
    if (error?.code !== 'disconnected' || !adapter || signal?.aborted || serialPortCleanupState(port)) throw error;
    const next = await returningGrant(serial, port, signal, deadline, error.maybeBusy);
    if (!next || signal?.aborted || serialPortCleanupState(port) || next.connected === false
      || (error.missingHandle && next === port) || port.readable || port.writable
      || next.readable || next.writable || serialPortCleanupState(next)) throw error;
    let info;
    try { info = next.getInfo(); } catch { throw error; }
    if (info?.usbVendorId !== adapter.usbVendorId || info?.usbProductId !== adapter.usbProductId) throw error;
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw error;
    if (error.maybeBusy && next === port) return openWifiPort({ ...options, openTimeoutMs: remaining });
    const session = await openWifiPort({ ...options, port: next, waitForUartBoot: false,
      openTimeoutMs: Math.min(6_000, remaining) });
    return { ...session, reconnectedPort: next };
  }
}

export async function openUsbWifiSession({ port, expected, openTimeoutMs = 12_000, requestTimeoutMs = 3_000,
  helloReadyTimeoutMs = 0, waitForUartBoot = false, signal, afterInstall = false, serial = globalThis.navigator?.serial } = {}) {
  if (!port?.open || !expected?.cardId || !expected?.buildId || !expected?.firmwareVersion
    || !Number.isSafeInteger(expected?.buildNumber)) throw failure('identity_mismatch');
  const options = { port, expected, openTimeoutMs, requestTimeoutMs, helloReadyTimeoutMs, waitForUartBoot, signal, afterInstall };
  return afterInstall ? reconnectInstalledUsb(options, serial) : openWifiPort(options);
}

async function openWifiPort({ port, expected, openTimeoutMs, requestTimeoutMs, helloReadyTimeoutMs, waitForUartBoot, signal, afterInstall },
  checkGrantOnNetworkError = false) {
  if (!port?.open) throw failure('identity_mismatch');
  // These are elapsed budgets for this session. A system clock adjustment
  // cannot consume a fresh USB restart or extend its retries.
  const startedAt = performance.now();
  const deadline = startedAt + openTimeoutMs;
  // Recovery may open the USB port before the restarted application's serial
  // handler reaches its main loop. Share the existing open budget with hello.
  const helloDeadline = helloReadyTimeoutMs > 0 ? startedAt + Math.min(openTimeoutMs, helloReadyTimeoutMs) : 0;
  while (true) {
    if (signal?.aborted || (afterInstall && port.connected === false)) throw failure('disconnected');
    const remainingMs = deadline - performance.now();
    if (remainingMs <= 0) throw failure('disconnected');
    const held = serialPortCleanupState(port);
    if (held) throw failure(held === 'failed' ? 'port_unreleased' : 'port_releasing');
    // Native serial open can stay pending after a USB re-enumeration. Bound the
    // promise itself, not just retries after a rejected open.
    const opening = (async () => port.open({ baudRate: 115200 }))();
    let timer, cancelOpen;
    const outcome = await Promise.race([
      opening.then(() => 'opened', error => {
        if (usbPermissionDenied(error)) return 'denied';
        if (checkGrantOnNetworkError && error?.name === 'NetworkError') return 'check-grant';
        // Windows can report connected on a handle lost in the restart.
        // Only a definite disappearance gives way to a new grant.
        return afterInstall && error?.name === 'NotFoundError' ? 'missing' : 'retry';
      }),
      new Promise(resolve => {
        cancelOpen = () => resolve('cancelled');
        timer = setTimeout(() => resolve('timed-out'), remainingMs);
        if (signal?.aborted) cancelOpen();
        else signal?.addEventListener('abort', cancelOpen, { once: true });
      }),
    ]);
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancelOpen);
    if (outcome === 'timed-out' || signal?.aborted) {
      // Native open cannot be cancelled. Block reuse until a late handle
      // closes, including when the person has already left the installer.
      quarantineSerialPort(port, opening.then(() => port.close?.(), () => undefined),
        'USB serial port is still finishing an earlier open. Retry after it clears.');
      throw failure('disconnected');
    }
    if (outcome === 'opened') { await releaseUartLines(port, () => !signal?.aborted); break; }
    if (outcome === 'denied') throw failure('port_denied');
    if (outcome === 'check-grant') throw Object.assign(failure('disconnected'), { maybeBusy: true });
    if (outcome === 'missing') throw Object.assign(failure('disconnected'), { missingHandle: true });
    await delay(Math.min(400, Math.max(0, deadline - performance.now())));
  }
  let reader, writer, closed = false, pending = null, buffer = '', identity = null, attempt = null;
  let stationReported = false;
  let helloAttempts = 0;
  // A USB-UART bridge can be opened while its ESP is still resetting. Only
  // after a known reset, listen for the one-shot parser-ready line first.
  // Older firmware and a port opened late still get a bounded hello probe.
  let signalReady;
  const bootReady = waitForUartBoot && helloDeadline
    ? new Promise(resolve => { signalReady = resolve; }) : null;
  const rejectPending = code => { if (pending) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(failure(code)); } };
  const close = async () => {
    if (closed) return;
    closed = true;
    rejectPending('disconnected');
    // Do not wait forever for a driver with stalled writes to release USB.
    try { await Promise.race([reader?.cancel(), delay(300)]); } catch { /* detached */ }
    try { void writer?.abort().catch(() => {}); } catch { /* detached */ }
    try { reader?.releaseLock(); } catch { /* detached */ }
    try { writer?.releaseLock(); } catch { /* detached */ }
    // Keep the verified post-install boot alive for the independent LAN
    // check. Opening a cable or sending credentials alone is not a join.
    await closeEspSerial(port, {
      signal, pendingMessage: 'USB serial port is still closing a previous Wi-Fi session. Retry after it clears.',
      nativeReleaseCurrent: afterInstall && stationReported && identity
        ? () => identity.cardId === expected.cardId && identity.bootId !== expected.previousBootId : undefined,
    });
  };
  const validate = reply => {
    if (reply.cardId !== expected.cardId || reply.firmwareVersion !== expected.firmwareVersion
      || reply.buildId !== expected.buildId || reply.buildNumber !== expected.buildNumber
      || typeof reply.bootId !== 'string' || !reply.bootId || reply.bootId.length > 96
      || (identity && reply.bootId !== identity.bootId)) throw failure('identity_mismatch');
    if (expected.previousBootId && reply.bootId === expected.previousBootId) throw failure('stale_boot');
    if (reply.usbWifiProvisioning !== true) throw failure('unsupported');
    if (!reply.ok) throw failure(typeof reply.error === 'string' && Object.hasOwn(MESSAGES, reply.error)
      ? reply.error : 'unsupported', reply.busyReason);
    if (!identity && expected.requireEmpty && (reply.hasProject !== false || reply.projectId)) throw failure('occupied_card');
    return reply;
  };
  try {
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    const decoder = new TextDecoder();
    void (async () => {
      try {
        while (!closed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > 32_768) { buffer = ''; rejectPending('disconnected'); continue; }
          let end;
          while ((end = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
            if (signalReady && line.trim() === 'LW_USB_WIFI_READY_1') {
              signalReady(true);
              continue;
            }
            let reply;
            try { reply = JSON.parse(line); } catch { continue; }
            if (!reply || typeof reply !== 'object' || !pending || reply.protocol !== PROTOCOL || reply.version !== 1
              || reply.id !== pending.id || reply.command !== pending.command) continue;
            const p = pending; pending = null; clearTimeout(p.timer); p.resolve(reply);
          }
        }
      } catch { /* Do not expose arbitrary serial data or exceptions. */ }
      signalReady?.(false);
      rejectPending('disconnected');
    })();
  } catch { await close(); throw failure('disconnected'); }
  const request = async (command, payload = {}, { beforeSend, timeoutMs = requestTimeoutMs, keepOpenOnTimeout = false } = {}) => {
    if (closed) throw failure('disconnected');
    if (pending) throw failure('busy');
    stationReported = false;
    const id = requestId();
    if (beforeSend) await beforeSend({ id, bootId: identity?.bootId || '' });
    if (closed) throw failure('disconnected');
    if (pending) throw failure('busy');
    const message = { protocol: PROTOCOL, version: 1, id, command, ...(identity ? {
      expectedCardId: identity.cardId, expectedBootId: identity.bootId,
      expectedFirmwareVersion: identity.firmwareVersion, expectedBuildId: identity.buildId,
      expectedBuildNumber: identity.buildNumber,
    } : {}), ...payload };
    const response = new Promise((resolve, reject) => {
      pending = { id, command, resolve, reject, timer: setTimeout(() => rejectPending('timeout'), timeoutMs) };
    });
    const frame = new TextEncoder().encode(JSON.stringify(message) + '\n');
    let sent = false;
    // Always attach the response rejection before awaiting writes, so a cable
    // removal during a write cannot leak an unhandled rejection or its input.
    try {
      // A hung writer must not hold the UI beyond the response deadline.
      // Stop before each remaining chunk if this request timed out, was
      // replaced, or its port was disconnected. Never retry a credential frame.
      void (async () => {
        try {
          for (let offset = 0; offset < frame.length; offset += SERIAL_WRITE_CHUNK_BYTES) {
            if (closed || pending?.id !== id) return;
            await writer.write(frame.subarray(offset, offset + SERIAL_WRITE_CHUNK_BYTES));
            if (offset + SERIAL_WRITE_CHUNK_BYTES < frame.length) await delay(SERIAL_WRITE_PACE_MS);
          }
          sent = true;
        } catch {
          if (pending?.id === id) rejectPending('disconnected');
        } finally {
          frame.fill(0);
        }
      })();
      const reply = await response;
      return { reply: validate(reply), id };
    } catch (error) {
      if (keepOpenOnTimeout && error?.code === 'timeout' && sent) {
        if (command === 'status') error.recheckStatus = true;
        if (command === 'provision') error.checkAttemptId = id;
      }
      if (['disconnected', 'identity_mismatch', 'stale_boot'].includes(error?.code)
        || (error?.code === 'timeout' && (!keepOpenOnTimeout || (command !== 'hello' && !sent)))) await close();
      throw error;
    } finally {
      frame.fill(0);
      if (Object.hasOwn(message, 'password')) message.password = '';
    }
  };
  // The optional signal belongs only to the initial connection. After
  // verification the caller owns the session and its writes independently.
  let cancelling;
  const cancelHello = () => {
    signalReady?.(false);
    cancelling = close();
  };
  signal?.addEventListener('abort', cancelHello, { once: true });
  try {
    if (signal?.aborted) throw failure('disconnected');
    let reply;
    if (bootReady) {
      const waitMs = Math.max(0, Math.min(5_000, helloDeadline - performance.now() - requestTimeoutMs));
      let timer;
      const ready = await Promise.race([bootReady,
        new Promise(resolve => { timer = setTimeout(() => resolve(null), waitMs); }),
      ]).finally(() => { clearTimeout(timer); signalReady = null; });
      if (ready === false) throw failure('disconnected');
    }
    while (true) {
      const budget = helloDeadline || (afterInstall ? deadline : 0);
      const remainingMs = budget - performance.now();
      if (budget && remainingMs <= 0) throw failure('timeout');
      try {
        helloAttempts++;
        ({ reply } = await request('hello', {}, {
          timeoutMs: budget ? Math.min(requestTimeoutMs, remainingMs) : requestTimeoutMs,
          keepOpenOnTimeout: Boolean(helloDeadline),
        }));
        break;
      } catch (error) {
        if (error?.code !== 'timeout' || !helloDeadline || performance.now() >= helloDeadline) throw error;
      }
    }
    if (signal?.aborted) throw failure('disconnected');
    const wifi = reply.wifi;
    const localAddress = wifi?.networkBindingsPending !== true && wifi?.joinFailed !== true
      ? normalizeWifiHandoffHost(wifi?.stationIp) : '';
    const stationIp = wifi?.transition === 'station' && wifi.transitionPending === false ? localAddress : '';
    // This address can open the card page. The LAN handoff still requires its
    // own exact status and acknowledgement before Studio can control the card.
    const handoffStationIp = wifi?.transition === 'handoff-ready' && wifi.transitionPending === true
      && wifi.apActive === true && validGeneration(wifi.handoffGeneration)
      ? localAddress : '';
    identity = Object.freeze({ cardId: reply.cardId, bootId: reply.bootId, firmwareVersion: reply.firmwareVersion,
      buildId: reply.buildId, buildNumber: reply.buildNumber,
      freshInstallEligible: reply.freshInstallEligible === true,
      // Firmware 1.2.21+: Wi-Fi can be changed over this cable on a card that
      // holds a project, keeping the project and falling back to the previous
      // network if the new one does not join.
      usbWifiChange: reply.usbWifiChange === true,
      stationIp, handoffStationIp, ...(handoffStationIp ? { handoffGeneration: wifi.handoffGeneration } : {}) });
    stationReported = Boolean(stationIp || handoffStationIp);
  } catch (error) { await (cancelling || close()); throw error; }
  finally { signal?.removeEventListener('abort', cancelHello); }
  const correlate = reply => {
    if (!attempt || reply.attemptId !== attempt.id || reply.wifi?.handoffGeneration !== attempt.generation) throw failure('attempt_mismatch');
    return reply;
  };
  const provision = async ({ ssid, password, openNetwork = false }, { onAttempt, checkLostProvision = false } = {}) => {
    if (usbWifiInputIssue({ ssid, password, openNetwork })) throw failure('invalid_credentials');
    const { reply, id } = await request('provision', { ssid, password: openNetwork ? '' : password, clearPassword: openNetwork }, {
      beforeSend: onAttempt, keepOpenOnTimeout: checkLostProvision,
    }).catch(async error => {
      // The whole credential frame left the browser. Read only the status
      // of that attempt on this open cable, never repeat the write.
      if (!error?.checkAttemptId || closed) throw error;
      const result = await request('status');
      return { id: error.checkAttemptId, reply: result.reply };
    });
    if (reply.attemptId !== id || !validGeneration(reply.wifi?.handoffGeneration)) throw failure('attempt_mismatch');
    attempt = { id, generation: reply.wifi.handoffGeneration };
    return reply;
  };
  const status = async (keepOpenOnTimeout = false) => correlate((await request('status', {}, { keepOpenOnTimeout })).reply);
  const awaitAttempt = async ({ timeoutMs = 40_000, pollMs = 600, onProgress } = {}, initialReply = null) => {
    const end = performance.now() + timeoutMs;
    let rechecked = false;
    const readProgress = async () => {
      // The station switch can cost one complete serial reply. Re-read only
      // that status with a new request ID, never the credential frame.
      try { return await status(!rechecked); }
      catch (error) {
        if (!error?.recheckStatus || closed) throw error;
        if (performance.now() >= end) { await close(); throw error; }
        rechecked = true;
        return status();
      }
    };
    let reply = initialReply || await readProgress();
    while (!closed) {
      const ip = normalizeWifiHandoffHost(reply.wifi?.stationIp);
      if (ip && ['handoff-ready', 'station'].includes(reply.wifi?.transition) && !reply.wifi?.joinFailed) {
        stationReported = true;
        return { state: 'station', stationIp: ip, identity, handoffGeneration: reply.wifi.handoffGeneration };
      }
      if (reply.wifi?.joinFailed === true) {
        // A card that can change Wi-Fi puts its previous network back a moment
        // after the failure; ask once more so the owner hears that it did.
        if (identity.usbWifiChange === true && reply.wifi.previousRestored !== true) {
          await delay(1200);
          if (!closed) reply = await status();
        }
        return {
          state: 'failed',
          message: usbWifiErrorMessage(reply.wifi?.failureReason || 'connection_failed')
            + (reply.wifi?.previousRestored === true ? ` ${PREVIOUS_WIFI_RESTORED}` : ''),
          previousRestored: reply.wifi?.previousRestored === true,
          diagnostics: safeJoinDiagnostics(reply.wifi),
        };
      }
      if (performance.now() >= end) return { state: 'pending', message: 'The card has not finished joining. USB remains available; check the current attempt again, or use the card setup page.' };
      onProgress?.();
      await delay(pollMs);
      reply = await readProgress();
    }
    throw failure('disconnected');
  };
  return {
    identity, close, provision, status, helloAttempts,
    async resumeAttempt(saved, options = {}) {
      if (!saved || typeof saved.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(saved.id)
        || saved.bootId !== identity.bootId
        || (saved.generation != null && !validGeneration(saved.generation))) throw failure('attempt_mismatch');
      const reply = (await request('status')).reply;
      if (reply.attemptId !== saved.id || !validGeneration(reply.wifi?.handoffGeneration)
        || (saved.generation != null && reply.wifi.handoffGeneration !== saved.generation)) throw failure('attempt_mismatch');
      attempt = { id: saved.id, generation: reply.wifi.handoffGeneration };
      return await awaitAttempt(options, reply);
    },
    awaitAttempt,
    async scan({ refresh = false } = {}) {
      const { reply } = await request('scan', { refresh });
      return { scanning: reply.scanning === true, networks: (Array.isArray(reply.networks) ? reply.networks : []).slice(0, 32).filter(n => typeof n.ssid === 'string' && n.ssid.length <= 32).map(n => ({ ssid: n.ssid, secure: n.secure !== false, rssi: Number(n.rssi) || 0 })) };
    },
    async join(credentials, options = {}) {
      const reply = await provision(credentials, options);
      try { return await awaitAttempt(options, reply); }
      catch (error) {
        if (['timeout', 'disconnected'].includes(error?.code)) error.handoffGeneration = reply.wifi.handoffGeneration;
        throw error;
      }
    },
  };
}
