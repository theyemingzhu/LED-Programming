import { readFirmwareUpdateSession } from './cardFirmwareUpdater.js';
import { cardIdentityForgotAfter, readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, isCardLinkUserDisconnected } from './cardLink.js';
import { singleGrantedEspPort } from './serialPortSelection.js';
import { helloUsbCard } from './usbCardHello.js';
import { connectHelloCardOverWifi, usbHelloNextStep } from './usbCardHelloFollowUp.js';
import { lanProbesHeld } from './usbInspection.js';
import { holdUsbWifiChange } from './usbWifiChangeEntry.js';

// Only the untouched starter has this shortcut. A read-only hello identifies
// the cable. The picker then checks the LAN id and boot before it can pair.
// A silent or unknown device never triggers a bootloader reset or an install.
export async function findFirstCardOverUsb({
  choose = false, signal, serial = globalThis.navigator?.serial, state = getCardLinkState,
  readPair = readPersistedCardIdentity, forgot = cardIdentityForgotAfter, held = lanProbesHeld,
  readUpdate = readFirmwareUpdateSession, hello = helloUsbCard,
  connect = connectHelloCardOverWifi, handoff = holdUsbWifiChange,
} = {}) {
  const started = Date.now();
  const generation = state()?.disconnectGeneration;
  const eligible = () => {
    const link = state();
    return !signal?.aborted && !held() && !readUpdate() && !readPair()?.id && !forgot(started)
      && !link?.handoffCorrelation && !link?.expectedCard?.id && !link?.card?.id
      && !isCardLinkUserDisconnected(link) && link?.disconnectGeneration === generation;
  };
  try {
    if (!serial || !eligible()) return 'options';
    let port = await singleGrantedEspPort(serial, { signal });
    if (!eligible()) return 'cancelled';
    if (!port && choose && serial.requestPort) {
      // Only the guide's explicit USB button can ask for permission.
      port = await serial.requestPort({ filters: [
        { usbVendorId: 0x303a, usbProductId: 0x1001 },
        { usbVendorId: 0x1a86, usbProductId: 0x7523 },
      ] });
    }
    if (!eligible()) return 'cancelled';
    if (!port || port.readable || port.writable) return 'options';
    const reply = await hello({ port, replyTimeoutMs: 1600, signal });
    if (!eligible()) return 'cancelled';
    if (!reply?.cardId || !reply.bootId) return 'options';
    if (usbHelloNextStep(reply) === 'usb-wifi-setup' && handoff({ hello: reply, port })) return 'wifi';
    if (reply.wifi?.transition !== 'station') return 'options';
    const result = await connect(reply, { signal });
    if (result?.ok) return 'connected';
    return !eligible() || result?.reason === 'cancelled' ? 'cancelled' : 'options';
  } catch (error) {
    return signal?.aborted || error?.name === 'NotFoundError' ? 'cancelled' : 'options';
  }
}
