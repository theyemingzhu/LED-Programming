import { hasPendingUsbFirmwareRecovery, readFirmwareUpdateSession } from './cardFirmwareUpdater.js';
import { localNetworkPermission } from './localNetworkPermission.js';
import { cardIdentityForgotAfter, readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, isCardLinkUserDisconnected } from './cardLink.js';
import { singleGrantedEspPort, usbPermissionDenied, USB_PERMISSION_MESSAGE } from './serialPortSelection.js';
import { serialPortCleanupState } from './flashConnection.js';
import { helloUsbCard } from './usbCardHello.js';
import { connectHelloCardOverWifi, usbHelloNextStep } from './usbCardHelloFollowUp.js';
import { freeUsbPort } from './usbPortHold.js';
import { lanProbesHeld } from './usbInspection.js';
import { holdUsbWifiChange } from './usbWifiChangeEntry.js';

const NETWORK_BLOCKED = 'Allow local network access in site settings next to the address, then try again.';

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

// Only the untouched starter has this shortcut. A read-only hello identifies
// the cable. The picker then checks the LAN id and boot before it can pair.
// A silent or unknown device never triggers a bootloader reset or an install.
export async function findFirstCardOverUsb({
  choose = false, chooseAnother = false, onProblem, onSelectedPort, signal, serial = globalThis.navigator?.serial, state = getCardLinkState,
  readPair = readPersistedCardIdentity, forgot = cardIdentityForgotAfter, held = lanProbesHeld,
  readUpdate = readFirmwareUpdateSession, hello = helloUsbCard,
  connect = connectHelloCardOverWifi, handoff = holdUsbWifiChange, onNetworkQuestion,
} = {}) {
  const started = Date.now();
  const route = globalThis.window?.location?.href;
  const generation = state()?.disconnectGeneration;
  const eligible = () => {
    const link = state();
    return !signal?.aborted && globalThis.window?.location?.href === route
      && !held() && !readUpdate() && !readPair()?.id && !forgot(started)
      && !link?.handoffCorrelation && !link?.expectedCard?.id && !link?.card?.id
      && !isCardLinkUserDisconnected(link) && link?.disconnectGeneration === generation;
  };
  const explain = (message, choosePort = false, showOptions = false) => {
    if (!eligible()) return 'cancelled';
    onProblem?.({ message, choosePort, showOptions, ...(showOptions ? { canInspect: eligible } : {}) });
    return 'options';
  };
  try {
    if (!serial || !eligible()) return 'options';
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
    if (!port) return 'options';
    onSelectedPort?.(port);
    // Studio's own check at start may still hold it. That one gives way.
    if (!await freeUsbPort(port, { signal, waitMs: 3_000 })) return explain('This USB port is in use by this page. Reload the page, or choose another port.', true);
    if (!eligible()) return 'cancelled';
    const reply = await hello({ port, replyTimeoutMs: 1600, requireOpen: true, signal });
    if (!eligible()) return 'cancelled';
    if (!reply?.cardId || !reply.bootId) {
      if (serialPortCleanupState(port)) return explain('The previous USB connection is still closing. Wait a moment or choose another port.', true);
      return explain('No reply over USB. New cards can be silent. Inspection may restart the card without erasing it.', true, true);
    }
    if (usbHelloNextStep(reply) === 'usb-wifi-setup' && handoff({ hello: reply, port })) return 'wifi';
    if (reply.wifi?.transition !== 'station') return 'options';
    const permission = await firstNetworkPermission();
    const current = () => eligible() && permission.state !== 'denied' && !hasPendingUsbFirmwareRecovery(reply.cardId);
    if (permission.state === 'denied') return explain(NETWORK_BLOCKED);
    if (!current()) return 'cancelled';
    if (permission.state !== 'granted') onNetworkQuestion?.();
    const result = await connect(reply, { signal, firstUse: { current, permission } });
    if (result?.ok) return 'connected';
    if (permission.state === 'denied') return explain(NETWORK_BLOCKED);
    if (!current()) return 'cancelled';
    if (result?.reason === 'network-prompt-timeout') {
      return explain('Still waiting for local network access. Choose Allow in your browser, then try again.');
    }
    if (result?.message) return explain(result.message, result.reason === 'wrong-card');
    return !eligible() || result?.reason === 'cancelled' ? 'cancelled' : 'options';
  } catch (error) {
    if (signal?.aborted || error?.name === 'NotFoundError') return 'cancelled';
    if (usbPermissionDenied(error)) return explain(USB_PERMISSION_MESSAGE, true);
    if (error?.code === 'usb-open-failed') return explain(error.message, true);
    return 'options';
  }
}
