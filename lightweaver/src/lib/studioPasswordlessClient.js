import { announceAccountChange } from './studioAccountEvents.js';

const LEGACY_SIGN_IN = Object.freeze({ enabled: false, google: false, email: false });
// A local preview (plain `vite`) has no server, so there is no online library
// to sign in to. The browser test server keeps the older username form, which
// its specs drive with mocked library routes.
const PREVIEW_WITHOUT_LIBRARY = Object.freeze({ enabled: false, google: false, email: false, previewOnly: true });
const GOOGLE_RETURN_KEY = 'lw_studio_google_return_v1';
let methodsInFlight = null;
let recentMethods = null;

async function accountRequest(path, body, expectedAccount) {
  const response = await fetch(`/api/account/${path}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
    headers: {
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(expectedAccount ? { 'x-lightweaver-account': expectedAccount } : {}),
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  return response;
}

export function readStudioPasswordlessMethods() {
  // The public welcome screen and the session fallback can finish in either
  // order. Share the three public flags for one request window only. Never
  // retain the user's session, a code, or an unavailable sign-in result.
  if (recentMethods && Date.now() < recentMethods.until) return Promise.resolve(recentMethods.value);
  methodsInFlight ||= accountRequest('methods').then(async response => {
    const contentType = response.headers.get('content-type') || '';
    if (response.ok && contentType.startsWith('text/html') && import.meta.env?.DEV) {
      return import.meta.env?.VITE_LW_TEST_SERVER === '1' ? LEGACY_SIGN_IN : PREVIEW_WITHOUT_LIBRARY;
    }
    if (response.status === 404) return LEGACY_SIGN_IN;
    if (!response.ok || !contentType.startsWith('application/json')) throw new Error('Sign-in options unavailable.');
    const methods = await response.json();
    if (typeof methods?.enabled !== 'boolean' || typeof methods.google !== 'boolean' || typeof methods.email !== 'boolean') {
      throw new Error('Invalid sign-in options.');
    }
    if (!methods.enabled) return LEGACY_SIGN_IN;
    const value = { enabled: true, google: methods.google, email: methods.email };
    if (value.google || value.email) recentMethods = { value: Object.freeze(value), until: Date.now() + 12_000 };
    return value;
  }).finally(() => { methodsInFlight = null; });
  return methodsInFlight;
}

export async function requestStudioEmailCode(email, expectedAccount) {
  const response = await accountRequest('email/start', { email }, expectedAccount);
  if (response.status === 409) return { ok: false, reason: 'account-changed' };
  if (response.status === 429) return { ok: false, reason: 'rate-limited' };
  if (!response.ok || (await response.json()).accepted !== true) return { ok: false };
  return { ok: true };
}

export async function verifyStudioEmailCode(email, code, expectedAccount) {
  const response = await accountRequest('email/verify', { email, code }, expectedAccount);
  if (response.status === 409) return { ok: false, reason: 'account-changed' };
  if ([400, 401, 403, 410].includes(response.status)) return { ok: false, reason: 'invalid-code' };
  if (response.status === 429) return { ok: false, reason: 'rate-limited' };
  if (!response.ok) return { ok: false };
  const username = (await response.json()).session?.username;
  if (typeof username !== 'string' || !username) return { ok: false };
  announceAccountChange();
  return { ok: true, username };
}

export function beginStudioGoogleSignIn(flushProjectAutosave, saveProjectId, { shareToken = '', from = 'projects', add = false } = {}) {
  if (!flushProjectAutosave()) return false;
  try {
    window.sessionStorage.setItem(GOOGLE_RETURN_KEY, JSON.stringify({
      hash: window.location.hash,
      saveProjectId,
      from: ['projects', 'account', 'personal'].includes(from) ? from : 'studio',
    }));
  } catch {
    // The draft is already safe in the browser. The screen and save choice may reset.
  }
  // A share link lets this Google sign-in start the visitor's own account.
  const query = new URLSearchParams();
  if (/^[A-Za-z0-9_-]{43}$/.test(shareToken)) query.set('share', shareToken);
  if (add) query.set('add', '1');
  window.location.assign(`/api/account/google/start${query.size ? '?' + query : ''}`);
  return true;
}

export function studioGoogleSignInOutcome() {
  const result = new URL(window.location.href).searchParams.get('lwSignIn');
  return ['success', 'error', 'not-approved'].includes(result) ? result : null;
}

function googleReturnState() {
  try {
    const value = window.sessionStorage.getItem(GOOGLE_RETURN_KEY);
    if (value?.startsWith('#')) return { hash: value };
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
}

// The screen a person was on when they left for Google, read without clearing it.
export function studioGoogleSignInReturnHash() {
  const { hash = '' } = googleReturnState();
  return typeof hash === 'string' && hash.startsWith('#screen=') ? hash : '';
}

export function studioGoogleSignInFrom() {
  const { from } = googleReturnState();
  return ['account', 'personal', 'studio'].includes(from) ? from : 'projects';
}

export function studioGoogleSignInSaveProject() {
  return googleReturnState().saveProjectId || '';
}

export function clearStudioGoogleSignInReturn() {
  if (studioGoogleSignInOutcome() === 'success') announceAccountChange();
  const { hash = '' } = googleReturnState();
  try {
    window.sessionStorage.removeItem(GOOGLE_RETURN_KEY);
  } catch {
    // Route restoration is optional when session storage is unavailable.
  }
  const url = new URL(window.location.href);
  url.searchParams.delete('lwSignIn');
  window.history.replaceState(window.history.state, '', url);
  return typeof hash === 'string' && hash.startsWith('#screen=') ? hash : '#screen=layout';
}
