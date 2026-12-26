// Cards on a USB cable, for "Find my card". A cable gives a card power and lets
// it say who it is, but Studio controls a card over Wi-Fi. So a card found here
// is offered one thing: put it on the Wi-Fi. Only the Wi-Fi details are sent.
// Nothing here restarts, installs, erases or writes a project.
import { helloUsbCard } from './usbCardHello.js';
import { usbPermissionDenied } from './serialPortSelection.js';
import { openUsbWifiSession, usbWifiErrorMessage } from './usbWifiProvisioning.js';
import { usableCardStationIp } from './cardPostFlashNetwork.js';
import { acknowledgeJoinedCard, readJoinedCardStatus } from './joinedCard.js';
import { getActiveUsbInspection } from './usbInspection.js';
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

async function askPort(port, { signal, hello = helloUsbCard }) {
  const reply = await hello({ port, signal }).catch(() => null);
  return reply?.cardId ? usbCardRow(reply, port) : null;
}

/** Every card on a cable this browser was already allowed to use. Never asks. */
export async function readUsbCards({ serial = globalThis.navigator?.serial, signal, hello, onPorts = () => {}, busyWaitMs = BUSY_WAIT_MS } = {}) {
  if (typeof serial?.getPorts !== 'function' || getActiveUsbInspection()) return [];
  const ports = await Promise.race([Promise.resolve(serial.getPorts()).catch(() => []), sleep(LIST_WAIT_MS).then(() => [])]);
  if (signal?.aborted || !Array.isArray(ports)) return [];
  const cables = ports.filter(isCardDevice);
  onPorts(cables.length);
  // Studio's own check at start may still hold the port for a moment.
  const until = Date.now() + busyWaitMs;
  while (!signal?.aborted && Date.now() < until && !cables.every(usbPortIsFree)) await sleep(150);
  const rows = await Promise.all(cables.filter(usbPortIsFree).map(port => askPort(port, { signal, hello })));
  return signal?.aborted ? [] : rows.filter(Boolean);
}

/** The browser's own list of USB devices. Must be called straight from a press. */
export async function chooseUsbCard({
  serial = globalThis.navigator?.serial, signal, hello = helloUsbCard, free = freeUsbPort, askOthers = askOtherWindowsForCable,
} = {}) {
  if (typeof serial?.requestPort !== 'function') return { ok: false, message: 'USB needs Chrome or Edge on a computer.' };
  if (getActiveUsbInspection()) return { ok: false, message: 'Another USB task is using this card. Finish that first.' };
  let port;
  try { port = await serial.requestPort({ filters: USB_CARD_PORTS }); } catch (error) {
    return { ok: false, message: error?.name === 'NotFoundError' ? 'No USB device was picked. If the list was empty, this computer does not see the card. Use a cable that carries data, not only power, then try again.' : 'The browser did not open its USB list. Try again.' };
  }
  if (!isCardDevice(port)) return { ok: false, message: 'That USB device is no longer there. Check its cable, then try again.' };
  if (!await free(port, { signal })) {
    return getActiveUsbInspection() ? { ok: false, message: 'Another USB task is using this card. Finish that first.' } : { ok: false, reload: true, message: USB_STUCK_MESSAGE };
  }
  // A port that will not open is told apart from a card that says nothing.
  const read = () => hello({ port, signal, requireOpen: true, timeoutMs: PRESSED_READ_MS }).then(reply => ({ reply }), error => ({ error }));
  let { reply, error } = await read();
  if (error?.code === 'usb-open-failed' && !error.unavailable && !usbPermissionDenied(error.cause)) {
    const others = await askOthers();
    if (others === 'busy') return { ok: false, message: USB_OTHER_WINDOW_MESSAGE };
    if (others === 'freed') ({ reply, error } = await read());
    if (error?.code === 'usb-open-failed') return { ok: false, message: USB_OTHER_PROGRAM_MESSAGE };
  }
  if (error?.code === 'usb-open-failed') return { ok: false, message: error.message };
  const card = reply?.cardId ? usbCardRow(reply, port) : null;
  return card ? { ok: true, card } : {
    ok: false, silent: true, message: 'The card on the cable did not answer. A new card is silent, and so is an older one on this socket, even while it plays its piece. Press “Set up a new card”: Studio then reads it another way and shows whose card it is before anything is erased.',
  };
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
      const result = await cable.scan({ refresh }).catch(error => { if (error?.code === 'busy') return null; throw error; });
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
  signal, readStatus = readJoinedCardStatus, acknowledge = acknowledgeJoinedCard, wait = sleep, now = Date.now,
} = {}) {
  const until = now() + REACH_WAIT_MS;
  let acknowledged = false;
  let problem = 'The card joined the Wi-Fi, but this computer cannot reach it. Put this computer on the same Wi-Fi, then look again.';
  while (!signal?.aborted) {
    let status = null;
    try { status = await readStatus(host); } catch (error) {
      if (error?.reason === 'network-denied') {
        problem = 'The card joined the Wi-Fi. This browser is not allowed to look on your Wi-Fi. Open this site’s settings, set Local network access to Allow, then look again.';
        break;
      }
    }
    if (status && status.cardId !== hello.cardId) { problem = 'Another card answered at the new address. Look again.'; break; }
    if (status?.bootId && status.buildId === hello.buildId) {
      const wifi = status.wifi || {};
      if (wifi.transitionPending !== true) return { ok: true, host, status };
      if (!acknowledged && ['handoff-ready', 'handoff-abandoned'].includes(wifi.transition) && wifi.handoffGeneration > 0) {
        acknowledged = await acknowledge(host, { bootId: status.bootId, handoffGeneration: wifi.handoffGeneration }) === true;
      }
    }
    if (now() >= until) break;
    await wait(REACH_EVERY_MS);
  }
  return { ok: false, joined: true, message: problem };
}

/** Give the card its Wi-Fi over the cable, then meet it there. */
export async function putUsbCardOnWifi(usb, credentials, {
  signal, session, onJoined = () => {}, readStatus = readJoinedCardStatus, acknowledge = acknowledgeJoinedCard, wait = sleep, now = Date.now,
} = {}) {
  let cable;
  let joined;
  try {
    cable = await open(usb, { signal, session });
    joined = await cable.join(credentials);
  } catch (error) {
    return { ok: false, message: usbWifiErrorMessage(error?.code) };
  } finally { await cable?.close(); }
  if (joined.state === 'pending') return { ok: false, message: 'The card has not joined that Wi-Fi yet. Leave the cable in, wait a moment, then try again.' };
  if (joined.state !== 'station') return { ok: false, message: joined.message };
  onJoined();
  return meetJoinedCard(usb.hello, joined.stationIp, { signal, readStatus, acknowledge, wait, now });
}
