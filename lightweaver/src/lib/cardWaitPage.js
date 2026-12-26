// The dark page a card window shows until its card answers. A window sent
// straight to a card that is not there shows the browser's own white "This site
// can't be reached" page. Studio asks first, and moves the window only after a yes.
import { cardHostToUrl, isLocalCardHost } from './cardConnection.js';
import { localNetworkPermission } from './localNetworkPermission.js';

export const CARD_WAIT_PAGE = '/card-wait.html';
const ASK_AGAIN_MS = 1_000;
const SAY_MORE_AFTER_MS = 12_000;

let permission = null;
if (typeof window !== 'undefined') void localNetworkPermission().then(status => { permission = status; });

// Only where this page may really ask. Without the permission a "no" would mean
// nothing, and an open question would sit behind the new window. A Studio served
// by the card itself is http, and has its card already.
export function canAskCardFirst(win = globalThis.window) {
  return win?.location?.protocol === 'https:' && permission?.state === 'granted';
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

const waiting = new WeakMap();
const isClosed = target => { try { return target.closed === true; } catch { return false; } };

export function isWaitingForCard(target) {
  return Boolean(target && waiting.has(target));
}

export function stopWaitingForCard(target) {
  waiting.get(target)?.abort.abort();
  waiting.delete(target);
}

function sayMore(target) {
  try {
    const { document } = target;
    document.getElementById('title').textContent = 'No answer yet.';
    document.getElementById('more').textContent = 'Check that the piece has power and is on this Wi-Fi. Studio keeps looking.';
  } catch { /* The window shows something else now. */ }
}

/** Send a card window to `url` once `host` answers. The newest address wins. */
export function sendCardWindow(target, host, url, { ask = canAskCardFirst(), answers = cardPageAnswers, pauseMs = ASK_AGAIN_MS } = {}) {
  const pending = waiting.get(target);
  // The same place asked for again keeps the question that is already out.
  if (ask && pending?.host === host) { pending.url = url; return; }
  stopWaitingForCard(target);
  if (!ask) { target.location.href = url; return; }
  const work = { host, url, abort: new AbortController() };
  waiting.set(target, work);
  const more = setTimeout(() => sayMore(target), SAY_MORE_AFTER_MS);
  void (async () => {
    const { signal } = work.abort;
    while (!signal.aborted && !isClosed(target)) {
      if (await answers(host, { signal })) {
        if (signal.aborted || isClosed(target)) break;
        waiting.delete(target);
        try { target.location.href = work.url; } catch { /* It was closed just now. */ }
        break;
      }
      if (!signal.aborted) await new Promise(resolve => setTimeout(resolve, pauseMs));
    }
    clearTimeout(more);
    if (waiting.get(target) === work) waiting.delete(target);
  })();
}

/** Click handler for a plain link to a card: the same wait, in a new tab. */
export function openCardLinkWhenReady(event, href, win = globalThis.window) {
  if (!canAskCardFirst(win)) return;
  const url = new URL(href);
  if (!isLocalCardHost(url.hostname)) return;
  const target = win.open(CARD_WAIT_PAGE, '_blank');
  if (!target) return;
  event?.preventDefault();
  try { target.opener = null; } catch { /* The card page gets no hold on Studio. */ }
  sendCardWindow(target, url.host, url.href);
}
