// Cards on a USB cable, for "Find my card". A cable gives a card power and lets
// it say who it is, but Studio controls a card over Wi-Fi. So a card found here
// is offered one thing: put it on the Wi-Fi. Only the Wi-Fi details are sent.
// Nothing here restarts, installs, erases or writes a project.
import { helloUsbCard, usbHelloProblem, USB_OPEN_TIMEOUT } from './usbCardHello.js';
import { usbOpenFailure, usbPermissionDenied, USB_PERMISSION_MESSAGE } from './serialPortSelection.js';
import { inspectUsbStation, openUsbWifiSession, retryUsbWifiScan, usbWifiErrorMessage } from './usbWifiProvisioning.js';
import { usableCardStationIp } from './cardPostFlashNetwork.js';
import { acknowledgeJoinedCard, readJoinedCardStatus } from './joinedCard.js';
import { getActiveUsbInspection } from './usbInspection.js';
import { captureConnectedUsb, connectedUsbIdentity } from './connectedUsbCard.js';
import { hasPendingUsbFirmwareRecovery } from './cardFirmwareUpdater.js';
import { hasStudioHardwareOperation } from './studioHardwareOperation.js';
import {
  USB_OTHER_PROGRAM_MESSAGE, USB_OTHER_WINDOW_MESSAGE, USB_STUCK_MESSAGE, askOtherWindowsForCable, freeUsbPort, usbPortIsFree,
} from './usbPortHold.js';

export const USB_CARD_PORTS = [
  { usbVendorId: 0x303a, usbProductId: 0x1001 },
  { usbVendorId: 0x1a86, usbProductId: 0x7523 },
];
const LIST_WAIT_MS = 2_500;
// Opening the cable can restart a card, and it answers again after some seconds.
const PRESSED_READ_MS = 8_000;
const BUSY_WAIT_MS = 4_000;
const SCAN_WAIT_MS = 20_000;
const REACH_WAIT_MS = 45_000;
const REACH_EVERY_MS = 1_500;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const CANCELLED = { ok: false, cancelled: true };
export const USB_NO_REPLY = 'The card on the USB cable did not answer.';
const USB_BUSY = 'The USB cable is in use. Wait for the current task to finish, then try again.';
const USB_LIST_PROBLEM = 'Studio could not check the list of USB cables. Try choosing the cable again.';

function isCardDevice(port) {
  if (!port || port.connected === false) return false;
  try {
    const info = port.getInfo();
    return USB_CARD_PORTS.some(known => known.usbVendorId === info.usbVendorId && known.usbProductId === info.usbProductId);
  } catch { return false; }
}

/** What a card said over the cable, as a row beside the cards found on Wi-Fi. */
export function usbCardRow(hello, port) {
  return {
    id: hello.cardId, name: '', label: '', cardName: hello.cardName || '', host: '',
    projectId: hello.projectId || '', projectTitle: hello.projectName || '',
    // A card that does not say whether it holds a piece is never called empty.
    noProject: hello.hasProject === false || (hello.hasProject == null && hello.freshInstallEligible === true),
    exactWrites: true, incompatible: false,
    usb: { port, hello, onWifi: Boolean(usableCardStationIp(hello.wifi?.stationIp)),
      canJoin: hello.usbWifiChange === true || hello.freshInstallEligible === true },
  };
}

// Never display the native exception, which can contain local device details.
function openProblem(port, error) {
  const problem = usbHelloProblem(error?.code);
  if (problem) return problem;
  if (error?.timedOut) return USB_OPEN_TIMEOUT;
  return usbOpenFailure(port, error?.cause || error).message;
}

async function askPort(port, { signal, hello = helloUsbCard }) {
  if (!usbPortIsFree(port)) return { problem: USB_BUSY };
  try {
    const reply = await hello({ port, signal, requireOpen: true });
    return reply?.cardId ? { row: usbCardRow(reply, port) } : { silent: true };
  } catch (error) { return { problem: openProblem(port, error) }; }
}

/** Every card on a cable this browser was already allowed to use. Never asks. */
export async function readUsbCards({
  serial = globalThis.navigator?.serial, signal, hello, onPorts = () => {}, onProblem = () => {}, busyWaitMs = BUSY_WAIT_MS,
} = {}) {
  if (signal?.aborted || typeof serial?.getPorts !== 'function' || getActiveUsbInspection()) return [];
  let ports, timer;
  try {
    ports = await Promise.race([
      serial.getPorts(), new Promise(resolve => { timer = setTimeout(() => resolve(null), LIST_WAIT_MS); }),
    ]);
    if (!signal?.aborted && !Array.isArray(ports)) onProblem(USB_LIST_PROBLEM);
  } catch (error) {
    if (!signal?.aborted) onProblem(usbPermissionDenied(error) ? USB_PERMISSION_MESSAGE : USB_LIST_PROBLEM);
    return [];
  } finally { clearTimeout(timer); }
  if (signal?.aborted || !Array.isArray(ports)) return [];
  const cables = ports.filter(isCardDevice);
  onPorts(cables.length);
  // Studio's own check at start may still hold the port for a moment.
  const until = Date.now() + busyWaitMs;
  while (!signal?.aborted && Date.now() < until && !cables.every(usbPortIsFree)) await sleep(150);
  if (signal?.aborted) return [];
  const results = await Promise.all(cables.map(port => askPort(port, { signal, hello })));
  if (signal?.aborted) return [];
  const problem = results.find(result => result.problem)?.problem;
  if (problem) onProblem(problem);
  return results.flatMap(result => result.row ? [result.row] : []);
}

// An unprepared native close can reset a running card on Windows. Only
// release the lines for the exact paired connection present at the press.
// closeEspSerial rechecks this guard between the two driver calls.
function pairedRelease(port, check) {
  const { link, selection, currentLink } = check || {};
  const paired = selection?.paired;
  const selected = state => state?.expectedCard?.id === paired.id
    && state.expectedCard.pickerSelectionId === paired.pickerSelectionId;
  if (!paired?.id || !selected(link) || link.operationGeneration !== selection.operationGeneration) return;
  return hello => {
    const proof = captureConnectedUsb(link, { port, hello });
    if (!proof || !selection.current() || getActiveUsbInspection() || hasStudioHardwareOperation()
      || hasPendingUsbFirmwareRecovery(paired.id)) return false;
    const live = currentLink();
    return selected(live) && Boolean(connectedUsbIdentity(live, proof));
  };
}

/** The browser's own list of USB devices. Must be called straight from a press. */
export async function chooseUsbCard({
  serial = globalThis.navigator?.serial, signal, hello = helloUsbCard, free = freeUsbPort, askOthers = askOtherWindowsForCable, pairedCheck, onSelected,
} = {}) {
  if (signal?.aborted) return CANCELLED;
  if (typeof serial?.requestPort !== 'function') return { ok: false, message: 'USB needs Chrome or Edge on a computer.' };
  if (getActiveUsbInspection()) return { ok: false, message: 'Another USB task is using this card. Finish that first.' };
  let port;
  try { port = await serial.requestPort({ filters: USB_CARD_PORTS }); } catch (error) {
    return { ok: false, message: error?.name === 'NotFoundError'
      ? 'The browser did not return a USB port. Try again. If the list was empty, check that the cable carries data.'
      : 'The browser did not open its USB list. Try again.' };
  }
  if (signal?.aborted) return CANCELLED;
  if (!isCardDevice(port)) return { ok: false, message: 'That USB device is no longer there. Check its cable, then try again.' };
  onSelected?.();
  if (!await free(port, { signal })) {
    return getActiveUsbInspection() ? { ok: false, message: 'Another USB task is using this card. Finish that first.' } : { ok: false, reload: true, message: USB_STUCK_MESSAGE };
  }
  // A port that will not open is told apart from a card that says nothing.
  const nativeReleaseCurrent = pairedRelease(port, pairedCheck);
  const read = () => hello({ port, signal, requireOpen: true, timeoutMs: PRESSED_READ_MS, nativeReleaseCurrent })
    .then(reply => ({ reply }), error => ({ error }));
  if (signal?.aborted) return CANCELLED;
  let { reply, error } = await read();
  if (signal?.aborted) return CANCELLED;
  const mayBeHeld = failure => failure?.code === 'usb-open-failed' && !failure.timedOut
    && !failure.unavailable && !usbPermissionDenied(failure.cause);
  if (mayBeHeld(error)) {
    const others = await askOthers();
    if (signal?.aborted) return CANCELLED;
    if (others === 'busy') return { ok: false, openFailed: true, message: USB_OTHER_WINDOW_MESSAGE };
    if (others === 'freed') ({ reply, error } = await read());
    if (signal?.aborted) return CANCELLED;
    if (mayBeHeld(error)) return { ok: false, openFailed: true, message: USB_OTHER_PROGRAM_MESSAGE };
  }
  if (error) return { ok: false, openFailed: true, message: openProblem(port, error) };
  const card = reply?.cardId ? usbCardRow(reply, port) : null;
  return card ? { ok: true, card } : { ok: false, silent: true, message: USB_NO_REPLY };
}

function open({ port, hello }, { signal, session = openUsbWifiSession }) {
  const { cardId, firmwareVersion, buildId, buildNumber } = hello;
  return session({ port, signal, helloReadyTimeoutMs: 6_000, expected: { cardId, firmwareVersion, buildId, buildNumber } });
}

/** The networks this card can hear, strongest first, each name once. */
export async function scanFromUsbCard(usb, { signal, session, wait = sleep, now = Date.now } = {}) {
  let cable;
  try {
    cable = await open(usb, { signal, session });
    const until = now() + SCAN_WAIT_MS;
    let refresh = true;
    while (!signal?.aborted) {
      const result = await cable.scan({ refresh }).catch(error => { if (retryUsbWifiScan(error)) return null; throw error; });
      if (result) refresh = false;
      if (result && !result.scanning) {
        const best = new Map();
        for (const network of [...result.networks].sort((a, b) => b.rssi - a.rssi)) {
          if (network.ssid && !best.has(network.ssid)) best.set(network.ssid, network);
        }
        return [...best.values()];
      }
      if (now() >= until) break;
      await wait(700);
    }
    return [];
  } finally { await cable?.close(); }
}

// The card holds a new network open until something on it answers. Studio does
// that only after the card at that address showed the card id and card software
// that the cable reported.
export async function meetJoinedCard(hello, host, {
  signal, reread = false, readStatus = readJoinedCardStatus, acknowledge = acknowledgeJoinedCard, wait = sleep, now = Date.now,
} = {}) {
  const until = now() + REACH_WAIT_MS;
  let ackSent = false;
  let problem = 'The card joined the Wi-Fi, but this computer cannot reach it. Put this computer on the same Wi-Fi, then look again.';
  while (!signal?.aborted) {
    let status = null;
    try { status = await readStatus(host); } catch (error) {
      if (error?.reason === 'network-denied') {
        problem = 'The card joined the Wi-Fi. This browser is not allowed to look on your Wi-Fi. Open this site’s settings, set Local network access to Allow, then look again.';
        break;
      }
    }
    if (signal?.aborted) return CANCELLED;
    if (status) {
      const check = inspectUsbStation(hello, host, status, ackSent, reread);
      if (check.problem) { problem = `${check.problem} Look again.`; break; }
      if (check.ready) return { ok: true, host, status };
      if (check.ack) {
        ackSent = true;
        await acknowledge(host, check.ack);
        if (signal?.aborted) return CANCELLED;
      }
    }
    if (now() >= until) break;
    await wait(REACH_EVERY_MS);
  }
  return signal?.aborted ? CANCELLED : { ok: false, joined: true, message: problem };
}

// A missing provision/status reply is not a refusal. Only read the selected
// card's known addresses. A new boot can independently prove settled Wi-Fi,
// but cannot authorize an ACK for a handoff we didn't see over the cable.
export async function recoverUsbJoin(identity, ssid, {
  signal, knownHosts = [], acceptedGeneration, readStatus = readJoinedCardStatus, acknowledge = acknowledgeJoinedCard, wait = sleep, now = Date.now,
} = {}) {
  const hosts = new Set(knownHosts.map(usableCardStationIp).filter(Boolean));
  const label = /^lw-[a-f0-9]{12}$/i.test(identity?.cardId) ? `lightweaver-${identity.cardId.slice(-4)}.local` : '';
  const until = now() + 24_000;
  let ackSent = false;
  if (label) hosts.add(label);
  for (let n = 0; n < 16 && hosts.size && ssid && identity?.bootId && now() < until; n++) {
    if (signal?.aborted) return CANCELLED;
    let denied = false;
    const replies = await Promise.all([...hosts].map(async host => {
      try { return { host, status: await readStatus(host) }; }
      catch (error) { if (error?.reason === 'network-denied') denied = true; return null; }
    }));
    if (signal?.aborted) return CANCELLED;
    if (denied) break;
    for (const reply of replies) {
      const status = reply?.status;
      if (status?.app !== 'Lightweaver' || status.cardId !== identity.cardId || !status.bootId
        || status.firmwareVersion !== identity.firmwareVersion || status.buildNumber !== identity.buildNumber
        || status.buildId !== identity.buildId) continue;
      const wifi = status.wifi || {};
      const address = usableCardStationIp(wifi.stationIp);
      if (!address || wifi.ip !== address || wifi.ssid !== ssid || wifi.previousRestored
        || wifi.transport !== 'station' || wifi.networkBindingsPending !== false) continue;
      // The card retains the accepted generation even after closing its
      // setup network. Only the matching USB provision can prove that join.
      if (wifi.handoffGeneration !== 0 && (!acceptedGeneration
        || status.bootId !== identity.bootId || wifi.handoffGeneration !== acceptedGeneration)) continue;
      const check = inspectUsbStation({ ...identity, handoffGeneration: acceptedGeneration }, address, status, ackSent, true);
      if (!check.ready && !check.ack) continue;
      if (reply.host === label) { hosts.add(address); continue; }
      if (reply.host !== address) continue;
      if (check.ready && wifi.proven !== false && wifi.apActive === false) return { ok: true, status, host: address };
      if (check.ack && !signal?.aborted) {
        ackSent = true;
        await acknowledge(address, check.ack);
        if (signal?.aborted) return CANCELLED;
      }
    }
    if (now() < until) await wait(REACH_EVERY_MS);
  }
  return signal?.aborted ? CANCELLED : { ok: false, unverified: true,
    message: 'Studio lost the USB reply and could not confirm this card on Wi-Fi. Leave it powered and look again before sending Wi-Fi details again.' };
}

/** Give the card its Wi-Fi over the cable, then meet it there. */
export async function putUsbCardOnWifi(usb, credentials, {
  signal, session, onJoined = () => {}, onChecking = () => {}, knownHosts = [],
  readStatus = readJoinedCardStatus, acknowledge = acknowledgeJoinedCard, wait = sleep, now = Date.now,
} = {}) {
  let cable;
  let joined;
  let attempt;
  try {
    if (signal?.aborted) return CANCELLED;
    cable = await open(usb, { signal, session });
    if (signal?.aborted) return CANCELLED;
    joined = await cable.join(credentials, { onAttempt: value => { attempt = value; } });
  } catch (error) {
    if (signal?.aborted) return CANCELLED;
    if (!attempt?.bootId || attempt.bootId !== cable?.identity?.bootId || !['timeout', 'disconnected'].includes(error?.code)) {
      return { ok: false, reason: error?.code, message: usbWifiErrorMessage(error?.code, error?.busyReason) };
    }
  } finally { await cable?.close(); }
  if (signal?.aborted) return CANCELLED;
  if (!joined) {
    onChecking();
    return recoverUsbJoin(cable.identity, credentials.ssid, {
      signal, readStatus, wait, now, knownHosts: [usb.hello.wifi?.stationIp, ...knownHosts],
    });
  }
  if (joined.state === 'pending') return { ok: false, message: 'The card has not joined that Wi-Fi yet. Leave the cable in, wait a moment, then try again.' };
  if (joined.state !== 'station') return { ok: false, message: joined.message };
  onJoined();
  // Opening the cable may have restarted the card after discovery.
  const expected = { ...usb.hello, bootId: joined.identity?.bootId, handoffGeneration: joined.handoffGeneration };
  return meetJoinedCard(expected, joined.stationIp, { signal, readStatus, acknowledge, wait, now });
}
