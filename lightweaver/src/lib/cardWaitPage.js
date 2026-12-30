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

// A fresh window has an empty first document until even a cached navigation
// commits. Paint it in the opening gesture. Never edit an existing named tab.
export function openCardWindow(win, url, ...args) {
  const started = win.performance?.timeOrigin + win.performance?.now?.();
  const target = win.open(url, ...args);
  if (!target || target === win) return target;
  try {
    if (target.opener !== win || target.location.href !== 'about:blank'
      || !Number.isFinite(started) || !(target.performance.timeOrigin >= started)
      || ![0, 1].includes(target.history.length)) return target;
    const doc = target.document;
    if (doc.title !== '' || doc.head?.childNodes.length !== 0 || doc.body?.childNodes.length !== 0) return target;
    doc.documentElement.style.cssText = 'background:#0f0d0a;color-scheme:dark';
    doc.body.style.cssText = 'margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:14px;padding:24px;box-sizing:border-box;background:#0f0d0a;color:#efe6d6;font:500 17px/1.45 system-ui,sans-serif;text-align:center';
    doc.title = 'Lightweaver';
    const ring = doc.createElement('div');
    ring.setAttribute('aria-hidden', 'true');
    ring.style.cssText = 'width:34px;height:34px;border-radius:50%;border:2px solid #3a332a;border-top-color:#9cb983';
    const title = doc.createElement('p');
    title.style.cssText = 'margin:0;max-width:32ch';
    title.id = 'title';
    title.setAttribute('role', 'status');
    title.textContent = 'Looking for your card…';
    const more = doc.createElement('p');
    more.id = 'more';
    more.textContent = 'Its page opens here as soon as it answers.';
    more.style.cssText = 'margin:0;color:#b5a996;font-size:15px;font-weight:400;max-width:32ch';
    doc.body.append(ring, title, more);
    if (!url && canAskCardFirst(win)) target.location.replace(CARD_WAIT_PAGE);
    if (!target.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      ring.animate([{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }], { duration: 1600, iterations: Infinity });
    }
  } catch { /* A cross-origin card page may already be open. */ }
  return target;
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
  const target = openCardWindow(win, CARD_WAIT_PAGE, '_blank');
  if (!target) return;
  event?.preventDefault();
  try { target.opener = null; } catch { /* The card page gets no hold on Studio. */ }
  sendCardWindow(target, url.host, url.href);
}
