// Reading a card right after it joined Wi-Fi over the cable, at the address the
// cable reported, straight from this browser. No other window is opened.
// Only two acts exist here: read the card's status, and tell the card that a
// browser on its new network reached it (the card checks its own start-up id,
// the join number and which network the message came in on).
import { cardHostToUrl } from './cardConnection.js';
import { localNetworkPermission } from './localNetworkPermission.js';

const READ_MS = 4000;
// Chrome asks once whether this site may reach devices on the network. The
// first read waits for that answer instead of giving up on it.
const ASK_MS = 40000;

async function ask(url, init, { timeoutMs, fetchImpl = globalThis.fetch }) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', targetAddressSpace: 'local', ...init, signal: stop.signal,
    });
    return response?.ok ? await response.json() : null;
  } finally { clearTimeout(timer); }
}

export async function readJoinedCardStatus(host, { fetchImpl, permission = localNetworkPermission } = {}) {
  const allowed = await permission();
  if (allowed?.state === 'denied') throw Object.assign(new Error('Local network access is off for this site.'), { reason: 'network-denied' });
  try {
    const status = await ask(`${cardHostToUrl(host)}/api/status`, { method: 'GET' },
      { timeoutMs: allowed?.state === 'prompt' ? ASK_MS : READ_MS, fetchImpl });
    return status?.app === 'Lightweaver' ? status : null;
  } catch (error) {
    if ((await permission())?.state === 'denied') throw Object.assign(error, { reason: 'network-denied' });
    return null;
  }
}

export async function acknowledgeJoinedCard(host, { bootId, handoffGeneration }, { fetchImpl } = {}) {
  try {
    const reply = await ask(`${cardHostToUrl(host)}/api/wifi/handoff-ack`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bootId, handoffGeneration }),
    }, { timeoutMs: READ_MS, fetchImpl });
    return reply?.ok === true;
  } catch { return false; }
}
