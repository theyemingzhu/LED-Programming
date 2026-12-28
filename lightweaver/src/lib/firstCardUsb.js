import { hasPendingUsbFirmwareRecovery, readFirmwareUpdateSession } from './cardFirmwareUpdater.js';
import { localNetworkPermission } from './localNetworkPermission.js';
import { cardIdentityForgotAfter, readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, isCardLinkUserDisconnected } from './cardLink.js';
import { singleGrantedEspPort, usbPermissionDenied, USB_PERMISSION_MESSAGE } from './serialPortSelection.js';
import { serialPortCleanupState } from './flashConnection.js';
import { helloUsbCard, isNativeEspPort, usbHelloProblem } from './usbCardHello.js';
import { connectHelloCardOverWifi, HELLO_WIFI_PENDING_MESSAGE, usbHelloNextStep } from './usbCardHelloFollowUp.js';
import { usableCardStationIp } from './cardPostFlashNetwork.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { freeUsbPort, usbPortIsFree } from './usbPortHold.js';
import { readCardEditIntent } from './cardEditIntent.js';
import { lanProbesHeld } from './usbInspection.js';
import { holdUsbWifiChange } from './usbWifiChangeEntry.js';
import { beginUsbAction } from './usbActionTrail.js';
import { captureConnectedUsb } from './connectedUsbCard.js';

const NETWORK_BLOCKED = 'Allow local network access in site settings next to the address, then try again.';
const STATION_KEY = 'lw_first_usb_station_v1';
const STATION_LIFETIME = 5 * 60_000;

// A tab refresh can outlive Chrome's access question. This is only a hint
// for an explicit status read, never a pairing, discovery grant or USB port.
function stationHint({ cardId, bootId, host, at, generation } = {}) {
  if (typeof cardId !== 'string' || !/^lw-[a-f0-9]{12}$/.test(cardId)
    || typeof bootId !== 'string' || !bootId.trim() || bootId.length > 96
    || typeof host !== 'string' || !host || usableCardStationIp(host) !== host
    || host.startsWith('127.') || host.split('.').map(Number).join('.') !== host
    || !Number.isSafeInteger(generation) || !Number.isSafeInteger(at)) return null;
  return { cardId, bootId, host, at, generation };
}

export function readFirstUsbStation({ state = getCardLinkState, forgot = cardIdentityForgotAfter } = {}) {
  try {
    const stored = globalThis.window?.sessionStorage?.getItem(STATION_KEY);
    const hint = stored && stationHint(JSON.parse(stored));
    if (!hint || hint.generation !== state()?.disconnectGeneration || forgot(hint.at)) return null;
    const age = Date.now() - hint.at;
    return age >= 0 && age < STATION_LIFETIME ? hint : null;
  } catch { return null; }
}

function clearStation(hint) {
  try {
    const tab = globalThis.window?.sessionStorage;
    if (!hint || tab?.getItem(STATION_KEY) === JSON.stringify(hint)) tab?.removeItem(STATION_KEY);
  } catch { /* session storage may be disabled */ }
}

// A browser that cannot report permission must not hang Find or be treated
// as a refusal. The actual GET can still prompt in that browser.
async function firstNetworkPermission() {
  let timer;
  try {
    return await Promise.race([
      localNetworkPermission(),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 250); }),
    ]) || { state: 'unknown' };
  } finally { clearTimeout(timer); }
}

function firstFindRoute() {
  const location = globalThis.window?.location;
  const route = new URLSearchParams(location?.hash?.slice(1));
  return ['', 'card', 'welcome'].includes(route.get('screen') || '')
    && ['', 'overview', 'setup'].includes(route.get('section') || '')
    && !['task', 'next', 'intent', 'mode'].some(key => route.has(key)) && !readCardEditIntent(location?.search);
}

// Only the first deliberate Find on native USB can reconcile a restart.
// Opening a USB-UART bridge can itself reset the board. Never choose a
// replacement port or interrupt an inspection that took over the cable.
function nativeRestartCheck({ port, serial, original, hello, signal, trail, onConfirmed }) {
  if (!port || !firstFindRoute()) return null;
  const available = () => {
    try {
      return isNativeEspPort(port) && port.connected !== false && usbPortIsFree(port);
    } catch { return false; }
  };
  const granted = async () => available() && await singleGrantedEspPort(serial, { signal }) === port && available();
  return {
    original, granted,
    async confirm(bootId, current) {
      trail.note('startup', { cardId: original.cardId, bootId });
      if (!await granted()) return 'restart-port-changed';
      if (!current()) return false;
      const matches = fresh => fresh.bootId === bootId && fresh.wifi?.transition === 'station'
        && !wifiJoinPending(fresh.wifi) && fresh.wifi.stationIp === original.wifi.stationIp
        && ['cardId', 'buildId', 'buildNumber', 'firmwareVersion', 'hasProject', 'projectId', 'projectName',
          'projectRevision', 'projectFingerprint'].every(key => fresh[key] === original[key]);
      const fresh = await hello({
        port, signal, replyTimeoutMs: 1600, requireOpen: true, singleRequest: true,
        nativeReleaseCurrent: identity => current() && matches(identity),
      });
      if (!current()) return false;
      if (fresh) trail.note('return', fresh, 'usb');
      if (!available()) return 'restart-port-changed';
      if (!fresh) return 'restart-usb-silent';
      if (!matches(fresh)) return 'restart-usb-mismatch';
      onConfirmed(fresh);
      trail.note('verify', fresh, 'wifi');
      return true;
    },
  };
}

// Only the untouched starter has this shortcut. A read-only hello identifies
// the cable. The picker then checks the LAN id and boot before it can pair.
// A silent or unknown device never triggers a bootloader reset or an install.
export async function findFirstCardOverUsb({
  choose = false, chooseAnother = false, retryStation, onProblem, onSelectedPort, signal, serial = globalThis.navigator?.serial, state = getCardLinkState,
  readPair = readPersistedCardIdentity, forgot = cardIdentityForgotAfter, held = lanProbesHeld,
  readUpdate = readFirmwareUpdateSession, hello = helloUsbCard,
  connect = connectHelloCardOverWifi, handoff = holdUsbWifiChange, onNetworkQuestion, onVerifiedCable,
} = {}) {
  const started = Date.now();
  const trail = beginUsbAction('usb', 'card', undefined, retryStation ? 'wifi' : 'usb');
  const route = globalThis.window?.location?.href;
  const { disconnectGeneration: generation, operationGeneration } = state() || {};
  const eligible = () => {
    const link = state();
    return !signal?.aborted && globalThis.window?.location?.href === route
      && !held() && !readUpdate() && !readPair()?.id && !forgot(started)
      && !link?.handoffCorrelation && !link?.expectedCard?.id && !link?.card?.id
      && !isCardLinkUserDisconnected(link) && link?.disconnectGeneration === generation;
  };
  const explain = (message, choosePort = false, showOptions = false, code) => {
    if (!eligible()) return 'cancelled';
    trail.problem(code);
    onProblem?.({ message, choosePort, showOptions, ...(showOptions ? { canInspect: eligible } : {}) });
    return 'options';
  };
  let station;
  let keepStation = false;
  const sameStation = () => !station || JSON.stringify(readFirstUsbStation({ state, forgot })) === JSON.stringify(station);
  const checkWifi = async (reply, port) => {
    trail.note('wifi', reply, 'wifi');
    if (wifiJoinPending(reply.wifi)) {
      keepStation = true;
      return explain(HELLO_WIFI_PENDING_MESSAGE, false, false, 'wifi-pending');
    }
    const permission = await firstNetworkPermission();
    const current = () => eligible() && sameStation() && !hasPendingUsbFirmwareRecovery(reply.cardId);
    const blocked = () => {
      keepStation = true;
      return explain(NETWORK_BLOCKED, false, false, 'network-denied');
    };
    if (!current()) return 'cancelled';
    if (permission.state === 'denied') return blocked();
    if (permission.state !== 'granted') onNetworkQuestion?.();
    let cableAnswer = reply;
    const result = await connect(reply, { signal, firstUse: {
      current: () => current() && permission.state !== 'denied', permission,
      // Only a fresh cable reply can describe the installed copy. A saved
      // station hint has no project evidence and must never supply any.
      installed: port && reply.hasProject === true ? reply : null,
      restart: choose && port && state()?.operationGeneration === operationGeneration
        ? nativeRestartCheck({ port, serial, original: reply, hello, signal, trail, onConfirmed: fresh => { cableAnswer = fresh; } }) : null,
    } });
    if (result?.ok) {
      // A station hint alone is never a cable observation. After a restart,
      // only the second USB answer can match the verified live connection.
      if (port && onVerifiedCable && !signal?.aborted) {
        const proof = captureConnectedUsb(state(), { port, hello: cableAnswer });
        if (proof) onVerifiedCable(proof);
      }
      trail.note('project', result.authority?.readiness, 'wifi');
      trail.finish('ok');
      return 'connected';
    }
    if (!current()) return 'cancelled';
    if (permission.state === 'denied') return blocked();
    keepStation = ['network-prompt-timeout', 'direct-unavailable', 'not-reached', 'wifi-pending'].includes(result?.reason);
    if (result?.reason === 'network-prompt-timeout') {
      return explain('Still waiting for local network access. Choose Allow in your browser, then try again.', false, false, result.reason);
    }
    if (result?.message) return explain(result.message, ['wrong-card', 'restart-port-changed'].includes(result.reason), false, result.reason);
    trail.problem(result?.reason);
    return result?.reason === 'cancelled' ? 'cancelled' : 'options';
  };
  try {
    if (!eligible()) {
      if (!retryStation && !signal?.aborted) trail.finish('blocked', 'unavailable');
      return retryStation ? 'cancelled' : 'options';
    }
    if (retryStation) {
      // A check after Allow must never reopen a cable, even if the hint
      // expired or another card was selected while the button was visible.
      station = stationHint(retryStation);
      if (!station || !sameStation()) return explain('The USB check has changed or expired. Check the cable again.');
      return await checkWifi({ cardId: station.cardId, bootId: station.bootId, wifi: { stationIp: station.host } });
    }
    clearStation();
    trail.note('port');
    if (!serial) { trail.problem('no-port'); return 'options'; }
    // A previously approved port can be busy or unplugged. Only a new
    // explicit click may bypass that grant and request a different port.
    let port = choose && chooseAnother ? null : await singleGrantedEspPort(serial, { signal });
    if (!eligible()) return 'cancelled';
    if (!port && choose && serial.requestPort) {
      // Only the guide's explicit USB button can ask for permission.
      port = await serial.requestPort({ filters: [
        { usbVendorId: 0x303a, usbProductId: 0x1001 },
        { usbVendorId: 0x1a86, usbProductId: 0x7523 },
      ] });
    }
    if (!eligible()) return 'cancelled';
    if (!port) { trail.problem('no-port'); return 'options'; }
    onSelectedPort?.(port);
    // Studio's own check at start may still hold it. That one gives way.
    if (!await freeUsbPort(port, { signal, waitMs: 3_000 })) return explain('This USB port is in use by this page. Reload the page, or choose another port.', true, false, 'card-busy');
    if (!eligible()) return 'cancelled';
    const reply = await hello({
      port, replyTimeoutMs: 1600, requireOpen: true, signal,
      nativeReleaseCurrent: choose && firstFindRoute()
        ? identity => eligible() && state()?.operationGeneration === operationGeneration && !hasPendingUsbFirmwareRecovery(identity.cardId)
        : undefined,
    });
    if (!eligible()) return 'cancelled';
    if (!reply?.cardId || !reply.bootId) {
      if (serialPortCleanupState(port)) return explain('The previous USB connection is still closing. Wait a moment or choose another port.', true, false, 'card-busy');
      return explain('No reply over USB. New cards can be silent. Inspection may restart the card without erasing it.', true, true, 'no-reply');
    }
    trail.note('identity', reply);
    if (!wifiJoinPending(reply.wifi)) {
      if (usbHelloNextStep(reply) === 'usb-wifi-setup' && handoff({ hello: reply, port })) {
        trail.finish('ok', 'opened');
        return 'wifi';
      }
      if (reply.wifi?.transition !== 'station') { trail.problem('not-reached'); return 'options'; }
    }
    const hint = stationHint({ cardId: reply.cardId, bootId: reply.bootId, host: reply.wifi?.stationIp, at: Date.now(), generation });
    if (hint) {
      try {
        globalThis.window?.sessionStorage?.setItem(STATION_KEY, JSON.stringify(hint));
        if (readFirstUsbStation({ state, forgot })) station = hint;
      } catch { /* still try this read without retaining an address */ }
    }
    return await checkWifi(reply, port);
  } catch (error) {
    if (signal?.aborted || error?.name === 'NotFoundError') return 'cancelled';
    const problem = usbHelloProblem(error?.code);
    if (problem) return explain(problem, true, false, error.code);
    if (usbPermissionDenied(error)) return explain(USB_PERMISSION_MESSAGE, true, false, 'denied');
    if (error?.code === 'usb-open-failed') return explain(error.message, true, false, error.code);
    trail.problem('unexpected');
    return 'options';
  } finally {
    // The recorder accepts only the first outcome for this exact action.
    trail.finish('cancelled');
    if (station && !keepStation) clearStation(station);
  }
}
