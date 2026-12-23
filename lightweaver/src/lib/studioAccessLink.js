import { ONLINE_STUDIO_URL } from './runtimeMode.js';

const RETURN = 'lw_studio_admin_return_v1';
const ROUTE = '/?studio-access=1';
const MAX_RETURN_MS = 10 * 60_000;

export function validStudioAccessToken(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);
}

export function studioAccessUrl(token) {
  if (!validStudioAccessToken(token)) throw new TypeError('Invalid link.');
  // A web server, link preview and provider should never receive this key
  // in a URL. Redemption also requires a fresh verified Google identity.
  return new URL(`${ROUTE}#key=${token}`, ONLINE_STUDIO_URL).href;
}

// This page has no project to save. Keep the key only for the round trip
// the recipient starts, isolated from project shares and normal sign-in.
export function startStudioAccessSignIn(token, win = window) {
  if (!validStudioAccessToken(token)) return false;
  try {
    const pending = JSON.stringify({ token, when: Date.now() });
    win.sessionStorage.setItem(RETURN, pending);
    if (win.sessionStorage.getItem(RETURN) !== pending) {
      win.sessionStorage.removeItem(RETURN);
      return false;
    }
    win.location.assign('/api/account/google/start?access=1');
    return true;
  } catch {
    try { win.sessionStorage.removeItem(RETURN); } catch { /* Private browsing. */ }
    return false;
  }
}

// Called once, before any project, saved address, or account route is read.
export function readStudioAccessVisit(win = window) {
  const url = new URL(win.location.href);
  const returning = url.searchParams.get('lwSignIn');
  const access = url.pathname === '/' && url.searchParams.get('studio-access') === '1';
  let saved = null;
  try {
    if (access && returning) saved = win.sessionStorage.getItem(RETURN);
    win.sessionStorage.removeItem(RETURN);
  } catch { /* Opening the original link still works without storage. */ }
  if (!access) return null;
  // Strip even malformed keys. Never read a bearer credential from a query.
  try { win.history.replaceState(null, '', ROUTE); }
  catch { return { token: '' }; }
  if (!returning) {
    const key = /^#key=([A-Za-z0-9_-]{43})$/.exec(url.hash)?.[1];
    return { token: key || '' };
  }
  if (url.hash || !['success', 'worker-pending', 'not-approved', 'error'].includes(returning)) return { token: '' };
  try {
    const { token, when } = JSON.parse(saved);
    const age = Date.now() - when;
    if (validStudioAccessToken(token) && Number.isFinite(when) && age >= 0 && age <= MAX_RETURN_MS) {
      return { token, outcome: returning };
    }
  } catch { /* No valid request in this tab. */ }
  return { token: '' };
}
