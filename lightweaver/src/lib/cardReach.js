import { canPushDirectlyToCard, cardHostToUrl } from './cardConnection.js';
import { directProbingBlocked } from './cardPicker.js';
import { localNetworkPermission } from './localNetworkPermission.js';

// Can this browser ask a card on the Wi-Fi a question without opening the
// card's own page in a second window?
//   direct   yes (it may still have to ask the person first)
//   denied   the person, or a policy, said no
//   blocked  this browser never allows it (Safari, every iPhone and iPad)
//   unknown  it does not say; trying is the only way to find out
export async function directReach() {
  if (canPushDirectlyToCard()) return { state: 'direct', permission: null };
  if (directProbingBlocked()) return { state: 'blocked', permission: null };
  const permission = await localNetworkPermission();
  if (!permission) return { state: 'unknown', permission: null };
  return { state: permission.state === 'denied' ? 'denied' : 'direct', permission };
}

// Whether anything answers at this address. A window is opened on a card only
// after this says yes, so nobody meets the browser's own "This site can't be
// reached" page. The reply is opaque: it proves a page is there, never which card.
export async function cardPageAnswers(host, { timeoutMs = 2_500, signal, fetchImpl = globalThis.fetch } = {}) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await fetchImpl(`${cardHostToUrl(host)}/api/status`, {
      mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: controller.signal, targetAddressSpace: 'local',
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
