import {
  ACCOUNT_HEADER,
  SAVED_ACCOUNT_LIMIT,
  accountChanged,
  addSession,
  browserSessionTokens,
  hasSessionSelection,
  obsoleteSessionCookies,
  readSessionCookie,
  rememberedSelection,
  renewSessionCookies,
  savedSessionCookie,
  savedSessionTokens,
  selectSession,
  serializeSessionCookie,
  serializeSessionCookieRemoval,
} from '../library/_shared/accountAuth.js';
import { createD1AccountStore } from '../library/_shared/accountStore.js';
import { cancelOAuth, handleStudioPasswordless, studioPasswordlessEnabled } from '../library/_shared/passwordlessAuth.js';

const NO_STORE_HEADERS = {
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
};
const MAX_ACCOUNT_BODY_BYTES = 8 * 1024;
const MAX_USERNAME_LENGTH = 64;
const MAX_PASSWORD_LENGTH = 256;

function jsonResponse(value, status = 200, cookies = []) {
  const headers = new Headers(NO_STORE_HEADERS);
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(value), { status, headers });
}

function errorResponse(status, code, message) {
  return jsonResponse({ error: { code, message } }, status);
}

function publicSession(identity) {
  return {
    username: identity.username,
    displayName: identity.displayName,
    role: identity.role,
    ...(identity.role === 'worker' && identity.studioAdmin === true ? { studioAdmin: true } : {}),
    mustChangePassword: identity.mustChangePassword,
  };
}

function parsePath(request) {
  const pathname = new URL(request.url).pathname;
  const prefix = '/api/account';
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  try {
    return pathname.slice(prefix.length).split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
}

function requireSameOrigin(request) {
  return request.headers.get('origin') === new URL(request.url).origin;
}

function payloadTooLargeError() {
  return Object.assign(new Error('The JSON payload is too large.'), {
    code: 'payload_too_large',
    status: 413,
  });
}

async function readBoundedBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let total = 0;
  let fullyRead = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        fullyRead = true;
        break;
      }
      if (value.byteLength > MAX_ACCOUNT_BODY_BYTES - total) {
        throw payloadTooLargeError();
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    if (!fullyRead) {
      try {
        await reader.cancel();
      } catch {
        // Preserve the original read or size error.
      }
    }
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readJson(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) {
    throw Object.assign(new Error('A JSON request body is required.'), {
      code: 'invalid_request',
      status: 415,
    });
  }
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_ACCOUNT_BODY_BYTES) {
    throw payloadTooLargeError();
  }
  const bytes = await readBoundedBody(request);
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw Object.assign(new Error('The request body must be a JSON object.'), {
      code: 'invalid_request',
      status: 400,
    });
  }
}

function codePointLength(value) {
  return typeof value === 'string' ? [...value].length : -1;
}

function requireLoginCredentials(body) {
  const usernameLength = codePointLength(body.username);
  const passwordLength = codePointLength(body.password);
  if (usernameLength < 3
    || usernameLength > MAX_USERNAME_LENGTH
    || passwordLength < 1
    || passwordLength > MAX_PASSWORD_LENGTH) {
    throw Object.assign(new Error('Username and password must be within the supported lengths.'), {
      code: 'invalid_request',
      status: 400,
    });
  }
}

function requireNewPassword(body) {
  const passwordLength = codePointLength(body.password);
  if (passwordLength < 12 || passwordLength > MAX_PASSWORD_LENGTH) {
    throw Object.assign(new Error('Password must be 12–256 characters.'), {
      code: 'invalid_password',
      status: 400,
    });
  }
}

function changedAccount() {
  return errorResponse(409, 'account_changed', 'The signed-in account changed. Check your account and try again.');
}

function unavailableAccount() {
  return errorResponse(401, 'account_unavailable', 'Sign in again to use that account.');
}

function sameOriginRead(request) {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  return request.headers.has('origin') ? requireSameOrigin(request) : site === 'same-origin';
}

async function manageAccounts(path, request, store, enabled) {
  const list = path === 'saved';
  if (request.method !== (list ? 'GET' : 'POST')) {
    return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.');
  }
  if (!(list ? sameOriginRead(request) : requireSameOrigin(request))) {
    return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.');
  }
  const body = list ? {} : await readJson(request);
  const token = readSessionCookie(request);
  const saved = savedSessionTokens(request);
  const logout = path === 'logout';
  const all = logout && enabled && body.all === true;
  const current = token ? await store.authenticateSession(token, { sessionDetails: true }) : null;
  const identity = current?.identity;
  // A tab opened before switching shipped has one original session cookie
  // and no account header. It must still be able to sign itself out. Once
  // this browser has made a selection or saved a peer, demand the header.
  // A supplied header is always checked, including for a legacy session.
  const requireExpected = !list && (!logout || all || (enabled && (hasSessionSelection(request) || saved.some(Boolean))));
  if (accountChanged(request, identity, requireExpected)) {
    return changedAccount();
  }
  if (!logout && current && !current.passwordless) return unavailableAccount();
  if (path === 'remember') {
    if (body.trusted !== true) return errorResponse(400, 'invalid_request', 'Confirm that you trust this browser.');
    if (!identity) return errorResponse(401, 'unauthenticated', 'Authentication is required.');
    if (current.remainingSeconds < 1) return unavailableAccount();
  }
  if ((path === 'switch' || path === 'forget')
    && (typeof body.username !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,63}$/.test(body.username))) {
    return errorResponse(400, 'invalid_request', 'Choose a saved account.');
  }

  // A saved slot is a copy of a previously authenticated session. It confers
  // no access by itself. Recheck email, generation, staff and expiry every time.
  const slots = await Promise.all(saved.map(async (value, index) => {
    if (!value || !enabled || all) return null;
    const session = value === token ? current : await store.authenticateSession(value, { sessionDetails: true });
    if (!session?.passwordless || session.remainingSeconds < 1) return null;
    return { ...session, token: value, index };
  }));
  const sameUser = slot => slot && slot.identity.accountId === identity?.accountId;
  const others = slots.filter(slot => slot && !sameUser(slot));
  if (list) {
    const accounts = new Map(others.map(slot => [slot.identity.accountId, publicSession(slot.identity)]));
    return jsonResponse({ accounts: [...accounts.values()], limit: SAVED_ACCOUNT_LIMIT });
  }
  if (logout) {
    const changes = enabled || hasSessionSelection(request) ? selectSession(request, null) : [serializeSessionCookieRemoval()];
    const revoke = new Set(all ? browserSessionTokens(request) : []);
    if (token) revoke.add(token);
    saved.forEach((value, index) => {
      if (value && (all || value === token || sameUser(slots[index]))) {
        revoke.add(value);
        changes.push(savedSessionCookie(index, null));
      }
    });
    for (const value of revoke) await store.revokeSession(value);
    return jsonResponse({ loggedOut: true }, 200, [...changes, ...cancelOAuth(request)]);
  }

  const active = current ? { token, remainingSeconds: current.remainingSeconds } : null;
  if (path === 'remember') {
    const index = slots.find(sameUser)?.index ?? slots.indexOf(null);
    if (index < 0) return errorResponse(409, 'account_limit', 'Remove a saved account before adding another.');
    return jsonResponse({ remembered: true }, 200, [
      ...selectSession(request, token, current.remainingSeconds),
      savedSessionCookie(index, active),
      ...cancelOAuth(request),
    ]);
  }
  const matches = others.filter(slot => slot.identity.username === body.username);
  if (!matches.length) return unavailableAccount();
  if (path === 'forget') {
    for (const slot of matches) await store.revokeSession(slot.token);
    return jsonResponse({ removed: true }, 200, [...matches.map(slot => savedSessionCookie(slot.index, null)), ...cancelOAuth(request)]);
  }

  // Swap into the selected slot so even a full list cannot evict a third user.
  const [target, ...duplicates] = matches;
  const changes = selectSession(request, target.token, target.remainingSeconds);
  changes.push(savedSessionCookie(target.index, active));
  for (const slot of [...duplicates, ...slots.filter(sameUser)]) {
    changes.push(savedSessionCookie(slot.index, null));
  }
  return jsonResponse({ session: publicSession(target.identity) }, 200, [...changes, ...cancelOAuth(request)]);
}

async function handleAccountRequest(context, accountStore, options) {
  const { request } = context;
  const segments = parsePath(request);
  if (!segments) return errorResponse(404, 'not_found', 'The requested account route was not found.');
  if (request.method === 'POST' && accountStore && requireSameOrigin(request) && request.headers.has(ACCOUNT_HEADER)
    && ['login', 'email/start', 'email/verify'].includes(segments.join('/'))) {
    const token = readSessionCookie(request);
    if (accountChanged(request, token && await accountStore.authenticateSession(token))) return changedAccount();
  }
  const passwordless = await handleStudioPasswordless({
    context, options, segments, readJson, jsonResponse, errorResponse, accountStore,
    async addSelection() {
      const selection = rememberedSelection(request);
      if (!selection) return null;
      const session = await accountStore.authenticateSession(readSessionCookie(request), { sessionDetails: true });
      return session?.passwordless ? selection : null;
    },
    async openSession(challenge, email, googleSelection, replaceCurrent = false) {
      const session = await accountStore.createSession(challenge.account_id, {
        expectedGeneration: challenge.account_generation,
        passwordlessEmail: email,
      });
      const identity = await accountStore.authenticateSession(session.token);
      if (!identity) throw new Error('The new sign-in session could not be read.');
      const selection = googleSelection || (request.method === 'POST' && request.headers.has(ACCOUNT_HEADER)
        ? rememberedSelection(request) : null);
      const cookies = replaceCurrent
        ? renewSessionCookies(request, session.token, accountStore.sessionTtlSeconds)
        : selection ? addSession(selection, session.token, accountStore.sessionTtlSeconds)
          : selectSession(request, session.token, accountStore.sessionTtlSeconds);
      if (request.method === 'POST') cookies.push(...cancelOAuth(request));
      // Only the public session is ever returned to the client.
      return { cookies, session: publicSession(identity), token: session.token };
    },
  });
  if (passwordless) return passwordless;
  if (!accountStore) return errorResponse(503, 'account_unavailable', 'Account access is unavailable.');
  const enabled = studioPasswordlessEnabled(context.env);
  if (segments.length === 1 && (segments[0] === 'logout'
    || (enabled && ['saved', 'remember', 'switch', 'forget'].includes(segments[0])))) {
    return manageAccounts(segments[0], request, accountStore, enabled);
  }

  if (segments.length === 1 && segments[0] === 'login') {
    if (request.method !== 'POST') {
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.');
    }
    if (!requireSameOrigin(request)) {
      return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.');
    }
    const body = await readJson(request);
    requireLoginCredentials(body);
    const verified = await accountStore.verifyLogin({
      username: body.username,
      password: body.password,
    });
    const session = await accountStore.createSession(verified.identity.accountId, {
      expectedGeneration: verified.observedGeneration,
    });
    const cookies = enabled || hasSessionSelection(request)
      ? selectSession(request, session.token, accountStore.sessionTtlSeconds)
      : [serializeSessionCookie(session.token)];
    return jsonResponse({ session: publicSession(verified.identity) }, 200, [...cookies, ...cancelOAuth(request)]);
  }

  if (segments.length === 1 && segments[0] === 'session') {
    if (request.method !== 'GET') {
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.');
    }
    const token = readSessionCookie(request);
    const identity = token ? await accountStore.authenticateSession(token) : null;
    if (!identity) return errorResponse(401, 'unauthenticated', 'Authentication is required.');
    // Checking the session keeps it alive: renewal is what lets an owner stay
    // signed in for as long as they keep using Studio.
    let renewal = null;
    try {
      renewal = typeof accountStore.renewSession === 'function' ? await accountStore.renewSession(token) : null;
    } catch {
      renewal = null;
    }
    const changes = obsoleteSessionCookies(request);
    if (renewal?.renewed) changes.push(...renewSessionCookies(request, token, accountStore.sessionTtlSeconds));
    return jsonResponse({ session: publicSession(identity) }, 200, changes);
  }

  if (segments.length === 1 && segments[0] === 'password') {
    if (request.method !== 'POST') {
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.');
    }
    if (!requireSameOrigin(request)) {
      return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.');
    }
    const body = await readJson(request);
    requireNewPassword(body);
    const token = readSessionCookie(request);
    const authenticated = token
      ? await accountStore.authenticateSession(token, { includeGeneration: true })
      : null;
    if (!authenticated) return errorResponse(401, 'unauthenticated', 'Authentication is required.');
    if (accountChanged(request, authenticated.identity, enabled && savedSessionTokens(request).some(Boolean))) {
      return changedAccount();
    }

    const changed = await accountStore.changePassword({
      accountId: authenticated.identity.accountId,
      newPassword: body.password,
      expectedGeneration: authenticated.observedGeneration,
    });
    const replacement = await accountStore.createSession(changed.account.id, {
      expectedGeneration: changed.observedGeneration,
    });
    const cookies = enabled || hasSessionSelection(request)
      ? selectSession(request, replacement.token, accountStore.sessionTtlSeconds)
      : [serializeSessionCookie(replacement.token)];
    return jsonResponse({ session: publicSession(changed.account) }, 200, [...cookies, ...cancelOAuth(request)]);
  }

  return errorResponse(404, 'not_found', 'The requested account route was not found.');
}

export async function handleAccountPagesRequest(context, options = {}) {
  const accountStore = options.accountStore || createD1AccountStore(context.env);
  try {
    return await handleAccountRequest(context, accountStore, options);
  } catch (error) {
    if (error?.code === 'invalid_credentials') {
      return errorResponse(401, 'invalid_credentials', 'Invalid username or password.');
    }
    if (error?.code && Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      return errorResponse(error.status, error.code, error.message);
    }
    return errorResponse(500, 'internal_error', 'The account request could not be completed.');
  }
}

export function onRequest(context) {
  return handleAccountPagesRequest(context);
}
