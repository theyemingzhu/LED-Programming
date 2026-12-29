import { usableCardStationIp } from './cardPostFlashNetwork.js';
import { canSwitchPickerCard, selectPickerCard } from './cardPicker.js';
import { readCardEditIntent } from './cardEditIntent.js';
import { helloUsbCard } from './usbCardHello.js';
import { cardIdentityForgotAfter, readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, isCardLinkUserDisconnected } from './cardLink.js';

export const HELLO_WRONG_CARD_MESSAGE = 'A different card answered at that address.';
export const HELLO_WIFI_PENDING_MESSAGE = 'This card is still joining Wi-Fi. Wait a moment, then check again.';

// Remember the choice at the user's click, before a native chooser or USB
// handshake. A later Disconnect or selection supersedes even the same ID.
export function captureUsbSelection() {
  const started = Date.now();
  const paired = readPersistedCardIdentity();
  const link = getCardLinkState();
  const disconnected = isCardLinkUserDisconnected(link);
  return {
    paired, disconnected, state: link.state, operationGeneration: link.operationGeneration,
    current() {
      const saved = readPersistedCardIdentity();
      const now = getCardLinkState();
      return saved?.id === paired?.id && saved?.pickerSelectionId === paired?.pickerSelectionId
        && now.disconnectGeneration === link.disconnectGeneration
        && isCardLinkUserDisconnected(now) === disconnected && !cardIdentityForgotAfter(started);
    },
  };
}

// The only generation change a startup USB choice can survive is the
// original direct Wi-Fi lookup finishing without a connection.
export function currentStartupUsbSearch({ selection, route }) {
  const now = getCardLinkState();
  const searching = now.state === 'connecting' && now.transport === 'direct';
  if ((!searching && now.state !== 'disconnected') || now.card?.id || now.handoffCorrelation
    || !selection.current() || globalThis.window?.location?.href !== route) return false;
  const searchEnded = selection.state === 'connecting' && now.state === 'disconnected' && now.transport === 'direct'
    && now.operationGeneration === selection.operationGeneration + 1;
  return searchEnded || now.operationGeneration === selection.operationGeneration;
}

// A refreshed offer is pinned to this generation through both fresh reads.
export function startupUsbCardChoice({ selection, port, hello, route }) {
  if (getCardLinkState().state !== 'disconnected' || !currentStartupUsbSearch({ selection, route })) return null;
  const choice = otherUsbCardChoice({ selection: captureUsbSelection(), port, hello });
  return choice?.canSwitch ? choice : null;
}

// Receipt of a different card never authorizes a switch. Keep the observed
// cable and the original choice in memory only while this offer is on screen.
export function otherUsbCardChoice({ selection, port, hello }) {
  const previousId = selection.paired?.id;
  const id = hello?.cardId;
  if (!previousId || !id || previousId === id || !selection.current()) return null;
  const address = usableCardStationIp(hello.wifi?.stationIp);
  const location = globalThis.window?.location;
  const route = location?.href;
  const task = new URLSearchParams(location?.hash?.slice(1));
  const current = () => {
    const link = getCardLinkState();
    return selection.current() && location?.href === route
      && !readCardEditIntent(location?.search) && !['task', 'next', 'intent'].some(key => task.has(key))
      && !link.card?.id && (link.state === 'disconnected' || (selection.state === 'connecting'
        && link.state === 'connecting' && link.transport !== 'bridge'))
      && link.operationGeneration === selection.operationGeneration
      && canSwitchPickerCard(previousId, id);
  };
  const verifiedStation = Boolean(port && address && typeof hello.bootId === 'string' && hello.bootId.trim()
    && hello.wifi?.transition === 'station');
  return { previousId, id, hello, port, address, current, canSwitch: verifiedStation && current() };
}

export async function switchToUsbCard(choice, { signal, read = helloUsbCard, select } = {}) {
  const stopped = { ok: false, message: 'The card or connection changed. Check the cable again before switching.' };
  if (signal?.aborted || !choice?.canSwitch || !choice.current()) return stopped;
  let fresh;
  try {
    fresh = await read({ port: choice.port, requireOpen: true, signal });
  } catch {
    return { ok: false, message: 'Studio could not reopen this USB port. Close other connections and try again.' };
  }
  if (signal?.aborted || !fresh || !choice.current() || fresh.wifi?.transition !== 'station'
    || usableCardStationIp(fresh.wifi?.stationIp) !== choice.address
    || ['cardId', 'bootId', 'firmwareVersion', 'buildId', 'buildNumber', 'hasProject', 'projectId', 'projectName', 'projectRevision', 'projectFingerprint']
      .some(key => fresh[key] !== choice.hello[key])) return stopped;
  return connectHelloCardOverWifi(fresh, { select, signal, explicitReconnect: true, controlsChoice: choice });
}

// Plain sentences for the card the USB hello just identified. No em dashes.
export function describeUsbHello(hello, releaseBuildNumber = null) {
  if (!hello?.cardId) return '';
  const stationIp = usableCardStationIp(hello.wifi?.stationIp);
  // The card's own name stands in for the generic "Lightweaver card" when set.
  const who = typeof hello.cardName === 'string' && hello.cardName.trim()
    ? `${hello.cardName.trim()} (${hello.cardId})` : `Lightweaver card ${hello.cardId}`;
  const parts = [`${who}. Firmware ${hello.firmwareVersion}, build ${hello.buildNumber}.`,
    stationIp ? `On Wi-Fi at ${stationIp}.` : 'Not on Wi-Fi yet.'];
  // Only a card that says whether it holds a project is described. An older
  // card sends nothing here, and silence is not "no project".
  if (hello.hasProject === true) {
    const name = typeof hello.projectName === 'string' ? hello.projectName.trim() : '';
    parts.push(name ? `Plays ${name}.` : 'Plays a project.');
  } else if (hello.hasProject === false) {
    parts.push('No project on it yet.');
  }
  if (hello.buildId !== 'dev' && Number.isSafeInteger(releaseBuildNumber) && releaseBuildNumber > hello.buildNumber) {
    parts.push(`Update ready: build ${releaseBuildNumber}.`);
  }
  return parts.join(' ');
}

// What the hello lets Studio do next. Wi-Fi first; USB Wi-Fi setup only for a
// card that reports it is eligible; otherwise point at the card's own network.
// `changeWifi` is the owner asking to change the Wi-Fi of a card that is already
// on it. Wi-Fi can be set or changed over USB on a card that holds a project only
// when the card says so (`usbWifiChange`); an older card keeps today's behaviour.
export function usbHelloNextStep(hello, { changeWifi = false } = {}) {
  if (changeWifi && hello?.usbWifiChange === true) return 'usb-wifi-setup';
  if (usableCardStationIp(hello?.wifi?.stationIp)) return 'connect-wifi';
  if (hello?.freshInstallEligible === true) return 'usb-wifi-setup';
  if (hello?.usbWifiChange === true) return 'usb-wifi-setup';
  return 'join-card-network';
}

// True when the card can change its Wi-Fi over USB while it is already on Wi-Fi:
// what the quiet "Change Wi-Fi over USB" entry offers.
export function canChangeWifiOverUsb(hello) {
  return hello?.usbWifiChange === true && Boolean(usableCardStationIp(hello?.wifi?.stationIp));
}

// A network that could not be reached is a reason to change Wi-Fi. A
// superseded choice, a refused selection or a reboot needs another read.
export function canReuseUsbHello(result) {
  return result?.ok === true || ['no-address', 'direct-unavailable', 'not-reached'].includes(result?.reason);
}

export const CHANGE_WIFI_OVER_USB_LABEL = 'Change Wi-Fi over USB';

// What the Wi-Fi setup screen says once the card is verified. A card that holds
// a project says it stays; a blank card keeps the original sentence.
export function usbWifiSetupMessage(hello) {
  return hello?.freshInstallEligible === true || hello?.usbWifiChange !== true
    ? 'Exact card and firmware verified. Choose a network or enter its name.'
    : 'Choose the Wi-Fi for this card. Your project stays on it.';
}

// Connect over Wi-Fi to the address the card reported over USB. The Wi-Fi
// reply must carry the same card id: selectPickerCard probes the address with
// the USB card id as the expected id and pairs nothing on a mismatch.
export async function connectHelloCardOverWifi(hello, { select = selectPickerCard, explicitReconnect = false, controlsChoice, signal, firstUse } = {}) {
  const host = usableCardStationIp(hello?.wifi?.stationIp);
  if (!host || !hello?.cardId) return { ok: false, reason: 'no-address', message: '' };
  if (typeof hello.bootId !== 'string' || !hello.bootId.trim()) {
    return { ok: false, reason: 'identity-missing', message: 'Studio could not verify this USB card. Check the cable again.' };
  }
  // Post-install callers also pass address hints here. Only a fresh cable
  // inspection carries the firmware and the station transition.
  const inspectedUsb = !firstUse && !controlsChoice && hello.wifi.transition === 'station'
    && hello.firmwareVersion && Number.isSafeInteger(hello.buildNumber) ? hello : null;
  const result = await select({ id: hello.cardId, host }, {
    connect: true, expectedBootId: hello.bootId, explicitReconnect, controlsChoice, signal, firstUse, inspectedUsb,
  });
  if (result?.ok && result.connected) return { ok: true, host, card: result.card, authority: result.authority };
  if (result?.reason === 'wrong-card') {
    return { ok: false, reason: 'wrong-card', host, message: HELLO_WRONG_CARD_MESSAGE };
  }
  if (result?.reason === 'cancelled') return { ok: false, reason: 'cancelled', host, message: '' };
  if (result?.reason === 'boot-changed') {
    return { ok: false, reason: 'boot-changed', message: 'The card restarted while connecting. Check the cable again.' };
  }
  // These failures happen after reaching a device or before a probe is safe.
  // Retrying the IP directly would sidestep the reason selection was refused.
  const invalidReply = 'A device answered, but Studio could not verify its card details. Check the cable again.';
  const problems = {
    'identity-missing': invalidReply,
    'restart-unverified': 'Studio could not verify the same card and project after the restart. Check the cable again.',
    'restart-port-changed': 'Studio could not verify the same USB port after the restart. Check the cable again.',
    'restart-usb-silent': 'No reply over USB after the restart. Wait for the card to start, then check the cable again.',
    'restart-usb-mismatch': 'Studio could not verify the same card and project over USB after the restart. Check the cable again.',
    'restart-wifi-lost': 'The card stopped answering over Wi-Fi after the USB check. Wait for it to reconnect, then check the cable again.',
    'restart-wifi-mismatch': 'Studio could not verify the same card and project over Wi-Fi after the USB check. Check the cable again.',
    'restarted-again': 'The card restarted again after the USB check. Wait for it to finish starting, then check the cable again.',
    'invalid-status': invalidReply,
    'status-http': 'A device answered with an HTTP error. Studio could not check the card. Try again later.',
    'network-denied': 'Allow local network access in site settings next to the address, then try again.',
    'network-prompt-timeout': 'Still waiting for local network access. Choose Allow in your browser, then try again.',
    'wifi-pending': HELLO_WIFI_PENDING_MESSAGE,
    'storage-unavailable': 'Studio could not save the card in this browser. Check site storage and try again.',
    'card-busy': 'Finish the current card operation or setup before connecting.',
    'usb-inspection': 'Finish checking the card over USB before connecting.',
    'disconnected-by-user': 'The card is disconnected. Choose the card again to reconnect.',
    'connection-superseded': 'The selected card changed. Check the connection again.',
    'controls-changed': 'The card or installed project changed. Check the cable again before switching.',
    'controls-not-ready': 'Studio could not verify that this card is ready. Check the connection again.',
    'exact-writes-unavailable': 'This card needs a firmware update before Studio can verify controls.',
    'firmware-incompatible': 'Check the firmware over USB before connecting this card.',
  };
  if (Object.hasOwn(problems, result?.reason)) {
    return { ok: false, reason: result.reason, message: problems[result.reason] };
  }
  if (inspectedUsb && result?.reason === 'direct-unavailable') {
    return { ok: false, reason: result.reason, host,
      message: `No Wi-Fi reply yet. In Studio, press + then Connect a new card. Enter ${host}, choose Check address and confirm the full card ID.` };
  }
  return { ok: false, reason: result?.reason || 'not-reached', host,
    message: `Studio could not reach the card at ${host} yet. Check that this device is on the same Wi-Fi.` };
}
