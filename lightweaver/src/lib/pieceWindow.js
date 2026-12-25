// The piece's own page, opened for a moment to carry a press to the piece.
//
// iPhone, iPad and Safari refuse every request from this https page to a card on
// the local network. They do let it open the card's own page in a new tab, and
// that page passes messages to the card it came from (studioBridgeScript in
// LightweaverWeb.cpp). So a press opens the piece's page, the work is done
// through it, and it closes again, which brings the person back here.
//
// Kept apart from Studio's shared bridge (cardBridge.js), which follows one
// paired card and holds its window open. docs/owner-looks.md, "On an iPhone".
import { ClientLoadError } from '../client/clientProjectLoad.js';
import { connectClient } from '../client/clientTransport.js';
import { CARD_BRIDGE_APP, STUDIO_BRIDGE_APP, buildCardBridgeLaunchUrl, ignoreCardBridgeWindow } from './cardBridge.js';
import { cardHostToUrl, isLocalCardHost } from './cardConnection.js';

const TYPES = {
  'GET /api/status': 'status', 'GET /api/patterns': 'patterns', 'GET /api/zones': 'zones',
  'GET /api/firmware-info': 'firmware-info', 'POST /api/control': 'control', 'POST /api/config': 'config',
};
// Saving a project can take the card a while; everything else is short.
const ANSWER_MS = 6000;
const SAVE_MS = 20000;
const READY_MS = 9000;
const LOOK_MS = 400;

export const PAGE_STOPPED = 'Your browser stopped the piece\'s page from opening. Allow pop-ups for this site, then try again.';
export const PAGE_CLOSED = 'The piece\'s page was closed before it was done. Press again and let it close by itself.';
export const PAGE_SILENT = 'Your piece did not answer. Check it has power and this phone is on the same Wi-Fi, then try again.';
export const PAGE_HOME_SCREEN = 'Your piece could not be reached from the Home Screen app. Open this site in Safari, then try again.';

/**
 * Call inside the press itself, or the browser refuses to open the page.
 * Answers { ready, close }. `ready` resolves to the way to talk to the piece:
 *   host      the address that answered
 *   fetch     for placeSession.js (findPiece, sendToOne)
 *   connect   for ownerPiece.js (putLooks, playPlaylist, heldPlaylist)
 * `hosts` are tried one after another in the same tab.
 */
export function openPieceWindow(hosts, { win = globalThis.window, readyMs = READY_MS } = {}) {
  const places = hosts.filter(isLocalCardHost);
  const tab = places.length ? win.open(buildCardBridgeLaunchUrl(places[0]), '_blank') : null;
  if (!tab) return { ready: Promise.reject(new ClientLoadError('page-stopped', PAGE_STOPPED)), close() {} };
  ignoreCardBridgeWindow(tab);

  const waiting = new Map();
  let host = '';
  let at = 0;
  let count = 0;
  let over = null;
  let readyTimer = 0;
  let settle;
  const ready = new Promise((resolve, reject) => { settle = { resolve, reject }; });

  const post = message => tab.postMessage({ app: STUDIO_BRIDGE_APP, ...message }, cardHostToUrl(host));
  const end = cause => {
    if (over) return;
    over = cause;
    clearTimeout(readyTimer);
    clearInterval(looking);
    win.removeEventListener('message', onMessage);
    settle.reject(cause);
    for (const { reject, timer } of waiting.values()) { clearTimeout(timer); reject(cause); }
    waiting.clear();
  };
  const onMessage = event => {
    const data = event.data;
    if (event.source !== tab || data?.app !== CARD_BRIDGE_APP) return;
    if (data.type === 'ready') {
      if (host || event.origin !== cardHostToUrl(places[at])) return;
      host = places[at];
      clearTimeout(readyTimer);
      settle.resolve({ host, fetch: fetchPiece, connect });
      return;
    }
    const asked = waiting.get(data.id);
    if (!asked || event.origin !== cardHostToUrl(host)) return;
    waiting.delete(data.id);
    clearTimeout(asked.timer);
    if (data.ok === false) asked.reject(Object.assign(new Error(data.error || 'The card refused.'), { reason: data.reason }));
    else asked.resolve(data.response);
  };
  const request = (path, { method = 'GET', body } = {}) => {
    if (over) return Promise.reject(over);
    const list = path === '/api/client-playlist';
    const type = list ? 'client-playlist' : TYPES[`${method} ${path}`];
    if (!type) return Promise.reject(new Error('The piece\'s page does not carry that.'));
    const id = `piece-${count += 1}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiting.delete(id); reject(Object.assign(new Error('timeout'), { reason: 'timeout' })); }, type === 'config' ? SAVE_MS : ANSWER_MS);
      waiting.set(id, { resolve, reject, timer });
      post({ id, type, payload: list ? { method, ...(body ? { body } : {}) } : body || {} });
    });
  };
  const fetchPiece = async (url, init = {}) => {
    const to = new URL(url);
    if (to.origin !== cardHostToUrl(host)) throw new Error('another address');
    const answer = await request(to.pathname, { method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    return { ok: true, status: 200, json: async () => answer };
  };
  const connect = (_host, { expectedCardId }) => connectClient(host, { expectedCardId, authority: { connected: true, request } });

  const tryNext = () => {
    if (at + 1 >= places.length) {
      end(new ClientLoadError('no-answer', win.navigator?.standalone ? PAGE_HOME_SCREEN : PAGE_SILENT));
      return;
    }
    at += 1;
    tab.location.href = buildCardBridgeLaunchUrl(places[at]);
    readyTimer = setTimeout(tryNext, readyMs);
  };
  const looking = setInterval(() => { if (tab.closed) end(new ClientLoadError('page-closed', PAGE_CLOSED)); }, LOOK_MS);
  win.addEventListener('message', onMessage);
  readyTimer = setTimeout(tryNext, readyMs);

  return {
    ready,
    // The page closes itself when told; closing it from here as well covers a page that never loaded.
    close() {
      if (host && !tab.closed) { try { post({ id: 'piece-end', type: 'release-bridge', payload: { reason: 'disconnected' } }); } catch { /* It is gone. */ } }
      end(new ClientLoadError('page-closed', PAGE_CLOSED));
      try { tab.close(); } catch { /* The person can close it. */ }
    },
  };
}
