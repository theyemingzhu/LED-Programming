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

const firstDocuments = new WeakSet();

// An older worker may still control the newly loaded Studio. It serves the
// Studio index for unknown pages offline. Until the exact controller confirms
// its cached page, keep the first document without delaying the gesture.
let waitingPageWorker = null;
function checkWaitingPage() {
  try {
    const workers = window.navigator.serviceWorker;
    const current = workers?.controller;
    if (!current) return;
    const { port1, port2 } = new MessageChannel();
    const close = setTimeout(() => port1.close(), 2500);
    port1.onmessage = event => {
      clearTimeout(close);
      port1.close();
      if (event.data === CARD_WAIT_PAGE && workers.controller === current) waitingPageWorker = current;
    };
    current.postMessage({ type: 'CHECK_CARD_WAIT_PAGE' }, [port2]);
  } catch { /* Storage or the worker may be unavailable. */ }
}
if (typeof window !== 'undefined') checkWaitingPage();

function hasOfflineWorker(win) {
  try { return !!waitingPageWorker && waitingPageWorker === win.navigator?.serviceWorker?.controller; }
  catch { return false; }
}

function paintWaitingPage(doc) {
  doc.title = 'Lightweaver';
  const viewport = doc.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  doc.head.append(viewport);
  doc.documentElement.style.colorScheme = 'dark';
  const style = doc.createElement('style');
  style.textContent = typeof __LIGHTWEAVER_CARD_WAIT_CSS__ === 'string'
    ? __LIGHTWEAVER_CARD_WAIT_CSS__ : 'body{background:Canvas;color:CanvasText;font-family:system-ui}';
  doc.head.append(style);
  const ring = doc.createElement('div');
  ring.setAttribute('aria-hidden', 'true');
  ring.className = 'ring';
  const title = doc.createElement('p');
  title.id = 'title';
  title.setAttribute('role', 'status');
  title.textContent = 'Looking for your card…';
  const more = doc.createElement('p');
  more.id = 'more';
  more.textContent = 'Its page opens here as soon as it answers.';
  doc.body.append(ring, title, more);
}

function emptyFirstDocument(target, win, started) {
  try {
    if (target.opener !== win || target.location.href !== 'about:blank'
      || !Number.isFinite(started) || !(target.performance.timeOrigin >= started)
      || ![0, 1].includes(target.history.length)) return null;
    const doc = target.document;
    return doc.title === '' && doc.head?.childNodes.length === 0 && doc.body?.childNodes.length === 0 ? doc : null;
  } catch { return null; }
}

const localWaitingUrls = new WeakMap();

// An explicit open can reuse the previous card's tab. Do not expose its
// controls or edit that document while waiting for a different card.
// Build a script-free page from the same fixed text, without a network load.
function replacePreviousPage(win, target) {
  const doc = win.document.implementation.createHTMLDocument('');
  paintWaitingPage(doc);
  const page = new Blob(['<!doctype html>', doc.documentElement.outerHTML], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(page);
  try {
    target.location.replace(url);
    localWaitingUrls.set(target, url);
  } finally {
    // Revoking after navigation leaves the loaded document usable. Also
    // release the URL if the tab closes or its question is superseded.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

// A fresh window has an empty first document until even a cached navigation
// commits. Paint it in the opening gesture. Never edit an existing named tab.
export function openCardWindow(win, url, ...args) {
  const started = win.performance?.timeOrigin + win.performance?.now?.();
  // Setup Wi-Fi can have no internet. Before the worker controls Studio,
  // navigating to the online waiting page would replace our first document
  // with a browser error. Keep it until sendCardWindow gets a reply.
  const localPage = hasOfflineWorker(win);
  const waitHere = url === CARD_WAIT_PAGE && !localPage;
  const target = win.open(waitHere ? '' : url, ...args);
  if (!target || target === win || target === win.top) return target;
  const doc = emptyFirstDocument(target, win, started);
  if (!doc) {
    // A reservation with no URL is never permission to replace an old tab.
    if (waitHere) {
      try { replacePreviousPage(win, target); }
      catch { win.focus?.(); return null; }
    }
    return target;
  }
  try {
    paintWaitingPage(doc);
    firstDocuments.add(doc);
    if (!url && localPage && canAskCardFirst(win)) target.location.replace(CARD_WAIT_PAGE);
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
    if (!firstDocuments.has(document) && localWaitingUrls.get(target) !== target.location.href
      && ![CARD_WAIT_PAGE, '/card-wait'].includes(target.location.pathname)) return;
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
