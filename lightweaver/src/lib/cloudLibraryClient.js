import { isLibraryBackup } from './libraryBackup.js';
import { migrateProject } from './projectModel.js';
import { prepareOnlineProjectMedia, restoreOnlineProjectMedia } from './onlineProjectMedia.js';
import { validWorkerAccessEmail, validWorkerAccessId } from './studioPasswordlessClient.js';
import { validStudioAccessToken } from './studioAccessLink.js';

const ERROR_STATES = new Map([
  [401, 'sign-in'],
  [403, 'permission'],
  [409, 'conflict'],
]);

export class CloudLibraryError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'CloudLibraryError';
    this.code = code;
    this.details = { ...details };
    Object.assign(this, details);
    this.state = details.state || ERROR_STATES.get(details.status) || 'error';
  }
}

function requestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `lw-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function apiUrl(baseUrl, path, searchParams) {
  const base = String(baseUrl || '/api/library').replace(/\/+$/, '');
  const suffix = path ? `/${String(path).replace(/^\/+/, '')}` : '';
  const query = searchParams ? new URLSearchParams(searchParams).toString() : '';
  return `${base}${suffix}${query ? `?${query}` : ''}`;
}

async function errorFromResponse(response, { artworkWrite = false } = {}) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const remote = payload?.error;
  const isArtworkSizeLimit = artworkWrite && response.status === 413 && remote?.code === 'payload_too_large';
  return new CloudLibraryError(
    typeof remote?.code === 'string' ? remote.code : 'request_failed',
    isArtworkSizeLimit
      ? 'This artwork bundle is too large to save online. Download a backup from Projects to keep the whole project.'
      : typeof remote?.message === 'string' ? remote.message : `Library request failed (${response.status}).`,
    {
      status: response.status,
      requestId: typeof remote?.requestId === 'string' ? remote.requestId : null,
    },
  );
}

function jsonContentType(response) {
  return (response.headers.get('content-type') || '').toLowerCase().startsWith('application/json');
}

function isAccessRedirect(response) {
  if (response?.type === 'opaqueredirect') return true;
  if (!response || response.status < 300 || response.status >= 400) return false;
  const location = response.headers?.get?.('location') || '';
  try {
    const target = new URL(location, 'https://lightweaver.invalid');
    return target.hostname.endsWith('.cloudflareaccess.com')
      && target.pathname.startsWith('/cdn-cgi/access/');
  } catch {
    return false;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isProjectMetadata(value) {
  return isRecord(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && typeof value.title === 'string'
    && Boolean(value.title.trim())
    && typeof value.archived === 'boolean'
    && Number.isInteger(value.revision)
    && value.revision >= 1;
}

function validAdminFlag(value) {
  return value.studioAdmin === undefined || value.studioAdmin === false
    || (value.studioAdmin === true && value.role === 'worker');
}

function isSession(value) {
  if (!isRecord(value) || !validAdminFlag(value)) return false;
  if (typeof value.email === 'string' && Boolean(value.email)) {
    return value.role === 'owner' || value.role === 'worker';
  }
  return typeof value.username === 'string'
    && Boolean(value.username)
    && typeof value.displayName === 'string'
    && Boolean(value.displayName.trim())
    && (value.role === 'owner' || value.role === 'worker' || value.role === 'customer')
    && typeof value.mustChangePassword === 'boolean';
}

function isNativeSession(value) {
  return isSession(value) && typeof value.username === 'string';
}

function isAccount(value) {
  return isRecord(value)
    && validAdminFlag(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && typeof value.username === 'string'
    && Boolean(value.username)
    && typeof value.displayName === 'string'
    && Boolean(value.displayName.trim())
    && (value.role === 'owner' || value.role === 'worker' || value.role === 'customer')
    && (value.status === 'active' || value.status === 'disabled')
    && typeof value.mustChangePassword === 'boolean'
    && typeof value.createdAt === 'string'
    && Boolean(value.createdAt)
    && typeof value.updatedAt === 'string'
    && Boolean(value.updatedAt);
}

function isAccessRequest(value) {
  return isRecord(value) && validWorkerAccessId(value.id) && validWorkerAccessEmail(value.email)
    && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt));
}

function isAccessLink(value) {
  return isRecord(value) && validWorkerAccessId(value.id)
    && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt))
    && typeof value.expiresAt === 'string' && Date.parse(value.expiresAt) > Date.parse(value.createdAt)
    && (value.claimedAt == null || (typeof value.claimedAt === 'string'
      && Number.isFinite(Date.parse(value.claimedAt)) && validWorkerAccessEmail(value.email)));
}

function isDraftMetadata(value) {
  return isProjectMetadata(value)
    && (value.customerDisplayName === undefined || (typeof value.customerDisplayName === 'string'
      && value.customerDisplayName.trim().length > 0 && [...value.customerDisplayName].length <= 80))
    && typeof value.draftOfProjectId === 'string'
    && Boolean(value.draftOfProjectId)
    && typeof value.draftOwnerAccountId === 'string'
    && Boolean(value.draftOwnerAccountId)
    && typeof value.officialTitle === 'string'
    && Boolean(value.officialTitle.trim());
}

function isAssignment(value) {
  return isRecord(value)
    && typeof value.customerId === 'string'
    && Boolean(value.customerId)
    && typeof value.projectId === 'string'
    && Boolean(value.projectId)
    && typeof value.draftProjectId === 'string'
    && Boolean(value.draftProjectId)
    && typeof value.assignedAt === 'string'
    && Boolean(value.assignedAt)
    && isDraftMetadata(value.project)
    && value.project.id === value.draftProjectId
    && value.project.draftOfProjectId === value.projectId
    && value.project.draftOwnerAccountId === value.customerId;
}

function isShare(value) {
  return isRecord(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && typeof value.expiresAt === 'string'
    && (value.status === 'active' || value.status === 'revoked' || value.status === 'expired');
}

function isRevision(value) {
  return isRecord(value)
    && Number.isInteger(value.revision)
    && value.revision >= 1;
}

function isAsset(value) {
  return isRecord(value)
    && typeof value.kind === 'string'
    && Boolean(value.kind)
    && Number.isInteger(value.revision)
    && value.revision >= 1
    && value.value !== null
    && typeof value.value === 'object';
}

function isPortableProjectDocument(value) {
  if (!isRecord(value)) return false;
  try {
    return migrateProject(structuredClone(value)) !== null;
  } catch {
    return false;
  }
}

function invalidResponse(status, cause) {
  return new CloudLibraryError('invalid_response', 'The project library returned an invalid response.', {
    status,
    cause,
  });
}

function resultField(payload, field, predicate, status) {
  const value = isRecord(payload) ? payload[field] : undefined;
  if (!predicate(value)) throw invalidResponse(status);
  return value;
}

async function projectMediaOperation(operation, document) {
  try {
    return await operation(document);
  } catch (cause) {
    throw new CloudLibraryError(
      'project_media_unavailable',
      cause?.message || 'The artwork recordings could not be recovered.',
      { cause },
    );
  }
}

const ACCOUNT_CARD_ID = /^lw-[a-f\d]{12}$/;
const REGISTRY_CODE = /^AR-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const ACCOUNT_CARD_TEXT = ['name', 'hostname', 'address', 'firmwareVersion', 'projectId', 'projectTitle'];

function isAccountCard(value) {
  return isRecord(value)
    && typeof value.cardId === 'string'
    && ACCOUNT_CARD_ID.test(value.cardId)
    && typeof value.lastSeenAt === 'string'
    && ACCOUNT_CARD_TEXT.every(key => value[key] === null || typeof value[key] === 'string')
    && (value.buildNumber === null || Number.isSafeInteger(value.buildNumber));
}

const ARTWORK_RECORD_ID = /^[A-Za-z\d][A-Za-z\d._:-]{0,63}$/;

function isPlace(value) {
  return isRecord(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && typeof value.name === 'string'
    && Boolean(value.name.trim());
}

function nullableText(value) {
  return value === null || typeof value === 'string';
}

function nullableCount(value) {
  return value === null || (Number.isSafeInteger(value) && value >= 1);
}

export function isArtwork(value) {
  return isRecord(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && typeof value.name === 'string'
    && typeof value.placeId === 'string'
    && Boolean(value.placeId)
    && Number.isSafeInteger(value.position)
    && typeof value.projectId === 'string'
    && Boolean(value.projectId)
    && nullableText(value.projectTitle)
    && (value.cardId === null || (typeof value.cardId === 'string' && ACCOUNT_CARD_ID.test(value.cardId)))
    && (value.registryCode === undefined || value.registryCode === null || (typeof value.registryCode === 'string' && REGISTRY_CODE.test(value.registryCode)))
    && nullableCount(value.publishedRevision)
    && nullableText(value.publishedAt)
    && nullableCount(value.installedRevision)
    && nullableText(value.installedAt)
    && nullableText(value.firmwareVersion)
    && nullableCount(value.buildNumber)
    && nullableText(value.seenAt)
    && nullableCount(value.latestRevision);
}

function isOwnCheck(value) {
  return isRecord(value) && typeof value.id === 'string' && Boolean(value.id) && typeof value.label === 'string';
}

function isArtworkGrant(value) {
  return isRecord(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && (value.placeId === null || typeof value.placeId === 'string')
    && (value.artworkId === null || typeof value.artworkId === 'string')
    && (value.placeId === null) !== (value.artworkId === null)
    && typeof value.createdAt === 'string';
}

function isArtworkLink(value) {
  return value === null || (isRecord(value) && typeof value.createdAt === 'string' && Boolean(value.createdAt));
}

function artworkPath(id, suffix = '') {
  if (typeof id !== 'string' || !ARTWORK_RECORD_ID.test(id)) throw new TypeError('An id is required.');
  return `artworks/${encodeURIComponent(id)}${suffix}`;
}

function placePath(id) {
  if (typeof id !== 'string' || !ARTWORK_RECORD_ID.test(id)) throw new TypeError('A place id is required.');
  return `places/${encodeURIComponent(id)}`;
}

function isScenePiece(value) {
  return isRecord(value)
    && typeof value.artworkId === 'string'
    && Boolean(value.artworkId)
    && nullableText(value.lookId)
    && nullableText(value.lookName)
    && (value.brightness === null || (typeof value.brightness === 'number' && value.brightness >= 0 && value.brightness <= 1));
}

export function isPlaceScene(value) {
  return isRecord(value)
    && typeof value.id === 'string'
    && Boolean(value.id)
    && typeof value.placeId === 'string'
    && typeof value.name === 'string'
    && Boolean(value.name.trim())
    && isRecord(value.payload)
    && value.payload.version === 1
    && Array.isArray(value.payload.pieces)
    && value.payload.pieces.every(isScenePiece)
    && (value.payload.playing === null || typeof value.payload.playing === 'boolean');
}

function placeLink({ payload, status }) {
  const linked = payload?.linked;
  if (!isRecord(payload) || typeof payload.canChange !== 'boolean'
    || !(linked === null || (Array.isArray(linked) && linked.every(id => typeof id === 'string' && id)))) throw invalidResponse(status);
  // What the linked pieces were last told to play. Something odd there must not hide the list.
  const { playing } = payload;
  return { linked, canChange: payload.canChange, ...(isRecord(playing) && isRecord(playing.own) ? { playing } : {}) };
}

function scenesPath(placeId, sceneId) {
  const base = `${placePath(placeId)}/scenes`;
  if (sceneId === undefined) return base;
  if (typeof sceneId !== 'string' || !ARTWORK_RECORD_ID.test(sceneId)) throw new TypeError('A scene id is required.');
  return `${base}/${encodeURIComponent(sceneId)}`;
}

export function createCloudLibraryClient({
  fetchImpl = fetch,
  baseUrl = '/api/library',
  currentUsername = () => '',
  currentAuthEpoch = () => 0,
  onAccountChanged,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  function requireCurrentProjectWrite(isCurrent) {
    if (isCurrent && !isCurrent()) {
      throw new CloudLibraryError('project_write_superseded', 'The active project or session changed before saving.');
    }
  }

  async function send(path, {
    method = 'GET',
    body,
    searchParams,
    mutationRequestId,
    responseType = 'json',
    requestBaseUrl = baseUrl,
    artworkWrite = false,
    startupSession = false,
    signal,
  } = {}) {
    const headers = { accept: 'application/json' };
    // Cookies follow the browser. An older tab must still be speaking for
    // the account on its own screen. A session check discovers who is active.
    const accountRequest = requestBaseUrl === '/api/account';
    const username = currentUsername();
    const authEpoch = currentAuthEpoch();
    if (accountRequest ? !['session', 'login'].includes(path) : username) {
      headers['x-lightweaver-account'] = username || '-';
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      headers['x-lightweaver-request'] = mutationRequestId || requestId();
    }

    // A stalled account read must not lock startup or the Owner form.
    // A timed-out change is uncertain. Its caller verifies who is active or
    // asks for a fresh directory read before another change, without retries.
    const accountRead = method === 'GET' && (accountRequest || path === 'session'
      || path === 'accounts' || path.startsWith('accounts/') || path === 'access-requests' || path === 'access-links');
    const accountChange = method === 'POST' && (accountRequest
      ? ['remember', 'forget', 'switch', 'logout', 'access-link', 'access-link/accept'].includes(path)
      : path === 'accounts' || /^accounts\/[^/]+\/(role|status)$/.test(path) || path.startsWith('access-requests/')
        || path === 'access-links' || path.startsWith('access-links/'));
    // These reads are awaited during sign-in. Keep project transfers and
    // saves independent of the deadline for listing what is available.
    const startupRead = method === 'GET' && (path === 'projects' || path.startsWith('assets/'));
    const timeoutMs = accountRead ? 6_000 : (accountChange || startupRead) ? 12_000 : 0;
    let response;
    try {
      const url = apiUrl(requestBaseUrl, path, searchParams);
      const init = {
        method,
        ...(signal ? { signal } : timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'manual',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      };
      const started = Date.now();
      response = await fetchImpl(url, init);
      // The first session lookup can hit a brief gateway outage. Share the
      // existing deadline and never replay sign-in, a switch or any write.
      if (startupSession && accountRequest && method === 'GET' && path === 'session' && Date.now() - started < timeoutMs / 2
        && [502, 503, 504].includes(response.status) && !response.headers.has('retry-after')) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (currentAuthEpoch() === authEpoch && !init.signal.aborted && globalThis.navigator?.onLine !== false) {
          response = await fetchImpl(url, init);
        }
      }
    } catch (cause) {
      throw new CloudLibraryError('network_error', 'The project library could not be reached.', {
        state: 'offline',
        cause,
      });
    }

    if (isAccessRedirect(response)) {
      throw new CloudLibraryError('access_required', 'Continue through the secure library sign-in.', {
        status: 401,
        state: 'access',
      });
    }

    if (path === 'session' && response.status === 204) {
      throw new CloudLibraryError('unauthenticated', 'Sign in to use the online project library.', {
        status: 401,
        state: 'sign-in',
      });
    }

    if (!response.ok) {
      const error = await errorFromResponse(response, { artworkWrite });
      // The server may reject a read from just before this tab changed
      // sessions. Reject the request but never cancel the newer transition.
      if (!signal?.aborted && error.code === 'account_changed' && currentAuthEpoch() === authEpoch) onAccountChanged?.(username);
      throw error;
    }
    if (!jsonContentType(response)) {
      throw invalidResponse(response.status);
    }
    let text;
    let payload;
    try {
      text = await response.text();
      payload = JSON.parse(text);
    } catch (cause) {
      throw invalidResponse(response.status, cause);
    }
    if (responseType === 'backup') {
      if (!isLibraryBackup(payload)) throw invalidResponse(response.status);
      return new Blob([text], { type: 'application/json' });
    }
    return { payload, status: response.status };
  }

  // While changing cards the old controls must stay locked until this GET
  // settles. Bound the request and body, never a save or local media restore.
  async function readProjectResponse(id, cardSwitch) {
    const path = `projects/${encodeURIComponent(id)}`;
    if (!cardSwitch) return send(path);
    const controller = new AbortController();
    let timer;
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new CloudLibraryError('card_project_read_timeout', 'Opening the saved project timed out.'));
          controller.abort();
        }, 20_000);
      });
      return await Promise.race([send(path, { signal: controller.signal }), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  const client = {
    async login({ username, password }) {
      const result = await send('login', {
        method: 'POST',
        body: { username, password },
        requestBaseUrl: '/api/account',
      });
      return resultField(result.payload, 'session', isNativeSession, result.status);
    },

    async getAccountSession({ startup = false } = {}) {
      const result = await send('session', { requestBaseUrl: '/api/account', startupSession: startup });
      return resultField(result.payload, 'session', isNativeSession, result.status);
    },

    async inspectAccessLink(token) {
      if (!validStudioAccessToken(token)) throw new TypeError('Invalid link.');
      const { payload, status } = await send('access-link', {
        method: 'POST', requestBaseUrl: '/api/account', body: { token },
      });
      if (payload?.available !== true) throw invalidResponse(status);
      if (payload.recipient === null && ['verify_google', 'account_changed', 'not_eligible'].includes(payload.reason)) {
        return { reason: payload.reason };
      }
      const { email, offerId } = payload.recipient || {};
      if (!validWorkerAccessEmail(email) || !validWorkerAccessId(offerId)) throw invalidResponse(status);
      return { email, offerId };
    },

    async acceptAccessLink(token, offerId) {
      if (!validStudioAccessToken(token) || !validWorkerAccessId(offerId)) throw new TypeError('Invalid link.');
      const { payload, status } = await send('access-link/accept', {
        method: 'POST', requestBaseUrl: '/api/account', body: { token, offerId },
      });
      if (payload?.accepted !== true) throw invalidResponse(status);
      return resultField(payload, 'session', value => value === null || (isNativeSession(value)
        && value.role === 'worker' && value.studioAdmin === true && !value.mustChangePassword), status);
    },

    async changePassword(password) {
      const result = await send('password', {
        method: 'POST',
        body: { password },
        requestBaseUrl: '/api/account',
      });
      return resultField(result.payload, 'session', isNativeSession, result.status);
    },

    async listSavedAccounts() {
      const { payload, status } = await send('saved', { requestBaseUrl: '/api/account' });
      if (!Number.isInteger(payload?.limit) || payload.limit < 1 || !Array.isArray(payload.accounts)
        || payload.accounts.length > payload.limit || !payload.accounts.every(isNativeSession)) throw invalidResponse(status);
      return { accounts: payload.accounts, limit: payload.limit };
    },

    async rememberAccount() {
      const { payload, status } = await send('remember', {
        requestBaseUrl: '/api/account', method: 'POST', body: { trusted: true },
      });
      if (payload?.remembered !== true) throw invalidResponse(status);
    },

    async switchAccount(username) {
      const { payload, status } = await send('switch', {
        requestBaseUrl: '/api/account', method: 'POST', body: { username },
      });
      return resultField(payload, 'session', value => isNativeSession(value) && value.username === username, status);
    },

    async forgetSavedAccount(username) {
      const { payload, status } = await send('forget', {
        requestBaseUrl: '/api/account', method: 'POST', body: { username },
      });
      if (payload?.removed !== true) throw invalidResponse(status);
    },

    async logout({ all = false } = {}) {
      const result = await send('logout', {
        method: 'POST',
        body: all ? { all: true } : {},
        requestBaseUrl: '/api/account',
      });
      if (!isRecord(result.payload) || result.payload.loggedOut !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    async getSession() {
      const result = await send('session');
      return resultField(result.payload, 'session', isSession, result.status);
    },

    async bootstrapOwner(input) {
      const result = await send('accounts/bootstrap', { method: 'POST', body: input });
      return resultField(result.payload, 'account', isAccount, result.status);
    },

    async listAccounts() {
      const result = await send('accounts');
      return resultField(result.payload, 'accounts', value => (
        Array.isArray(value) && value.every(isAccount)
      ), result.status);
    },

    async listAccessRequests() {
      const { payload, status } = await send('access-requests');
      return resultField(payload, 'requests', value => Array.isArray(value) && value.every(isAccessRequest)
        && new Set(value.map(item => item.id)).size === value.length, status);
    },

    async listAccessLinks() {
      const { payload, status } = await send('access-links');
      return resultField(payload, 'links', value => Array.isArray(value) && value.every(isAccessLink)
        && new Set(value.map(item => item.id)).size === value.length, status);
    },

    async createAccessLink() {
      const { payload, status } = await send('access-links', { method: 'POST', body: {} });
      const link = resultField(payload, 'link', value => isAccessLink(value) && !value.claimedAt, status);
      const token = resultField(payload, 'token', validStudioAccessToken, status);
      return { link, token };
    },

    async cancelAccessLink(id) {
      if (!validWorkerAccessId(id)) throw new TypeError('Invalid link.');
      const { payload, status } = await send(`access-links/${id}/cancel`, { method: 'POST', body: {} });
      return resultField(payload, 'cancelled', value => value === true, status);
    },

    async decideAccessRequest(id, decision) {
      if (!validWorkerAccessId(id) || !['approve', 'decline'].includes(decision)) throw new TypeError('Invalid worker access decision.');
      const { payload, status } = await send(`access-requests/${id}/${decision}`, { method: 'POST', body: {} });
      return resultField(payload, decision === 'approve' ? 'approved' : 'declined', value => value === true, status);
    },

    async createAccount(input) {
      const result = await send('accounts', { method: 'POST', body: input });
      return resultField(result.payload, 'account', isAccount, result.status);
    },

    async resetAccountPassword(id, temporaryPassword) {
      const result = await send(`accounts/${encodeURIComponent(id)}/reset`, {
        method: 'POST',
        body: { temporaryPassword },
      });
      return resultField(result.payload, 'account', isAccount, result.status);
    },

    async setAccountStatus(id, status) {
      const result = await send(`accounts/${encodeURIComponent(id)}/status`, {
        method: 'POST',
        body: { status },
      });
      return resultField(result.payload, 'account', isAccount, result.status);
    },

    async setAccountRole(id, role) {
      const result = await send(`accounts/${encodeURIComponent(id)}/role`, {
        method: 'POST',
        body: { role },
      });
      return resultField(result.payload, 'account', isAccount, result.status);
    },

    async listAssignments(accountId) {
      const result = await send(`accounts/${encodeURIComponent(accountId)}/assignments`);
      return resultField(result.payload, 'assignments', value => (
        Array.isArray(value) && value.every(isAssignment)
      ), result.status);
    },

    async assignProject(accountId, projectId) {
      const result = await send(`accounts/${encodeURIComponent(accountId)}/assignments`, {
        method: 'POST',
        body: { projectId },
      });
      return resultField(result.payload, 'assignment', isAssignment, result.status);
    },

    async unassignProject(accountId, projectId) {
      const result = await send(`accounts/${encodeURIComponent(accountId)}/assignments/${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
        body: {},
      });
      if (!isRecord(result.payload) || result.payload.unassigned !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    async listCards() {
      const result = await send('cards');
      return resultField(result.payload, 'cards', value => (
        Array.isArray(value) && value.every(isAccountCard)
      ), result.status);
    },

    async saveCard(cardId, card) {
      if (!ACCOUNT_CARD_ID.test(cardId || '')) throw new TypeError('A card id is required.');
      const result = await send(`cards/${encodeURIComponent(cardId)}`, { method: 'PUT', body: card });
      return resultField(result.payload, 'card', isAccountCard, result.status);
    },

    async forgetCard(cardId) {
      if (!ACCOUNT_CARD_ID.test(cardId || '')) throw new TypeError('A card id is required.');
      const result = await send(`cards/${encodeURIComponent(cardId)}`, { method: 'DELETE' });
      if (!isRecord(result.payload) || result.payload.forgotten !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    async listArtworks() {
      const result = await send('artworks');
      return {
        places: resultField(result.payload, 'places', value => Array.isArray(value) && value.every(isPlace), result.status)
          .map(({ id, name }) => ({ id, name })),
        artworks: resultField(result.payload, 'artworks', value => Array.isArray(value) && value.every(isArtwork), result.status),
      };
    },

    // Plates the registry has made, matched on code or title. An empty list is
    // an ordinary answer: the field still takes a typed code.
    async searchPlates(query = '') {
      const result = await send('registry/plates', { searchParams: { q: String(query).slice(0, 40) } });
      const plates = resultField(result.payload, 'plates', value => Array.isArray(value), result.status);
      return plates.filter(plate => plate && typeof plate.code === 'string')
        .map(plate => ({ code: plate.code, title: String(plate.title || ''), edition: String(plate.edition || '') }));
    },

    async createPlace({ name }, { requestId: mutationRequestId } = {}) {
      const result = await send('places', { method: 'POST', body: { name }, mutationRequestId });
      return resultField(result.payload, 'place', isPlace, result.status);
    },

    async renamePlace(id, { name }, { requestId: mutationRequestId } = {}) {
      const result = await send(placePath(id), { method: 'PUT', body: { name }, mutationRequestId });
      return resultField(result.payload, 'place', isPlace, result.status);
    },

    async deletePlace(id, { requestId: mutationRequestId } = {}) {
      const result = await send(placePath(id), { method: 'DELETE', body: {}, mutationRequestId });
      if (!isRecord(result.payload) || result.payload.deleted !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    // Fields: name, placeId, projectId, cardId (null for none), position (0 to 999),
    // registryCode (the plate code, null for none).
    async createArtwork(artwork, { requestId: mutationRequestId } = {}) {
      const result = await send('artworks', { method: 'POST', body: artwork, mutationRequestId });
      return resultField(result.payload, 'artwork', isArtwork, result.status);
    },

    async updateArtwork(id, changes, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id), { method: 'PUT', body: changes, mutationRequestId });
      return resultField(result.payload, 'artwork', isArtwork, result.status);
    },

    async deleteArtwork(id, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id), { method: 'DELETE', body: {}, mutationRequestId });
      if (!isRecord(result.payload) || result.payload.deleted !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    async publishArtwork(id, { revision, light }, { requestId: mutationRequestId } = {}) {
      const body = light ? { revision, light } : { revision };
      const result = await send(artworkPath(id, '/publish'), { method: 'POST', body, mutationRequestId });
      return resultField(result.payload, 'artwork', isArtwork, result.status);
    },

    // The project exactly as it was at the published version.
    async readPublishedArtwork(id) {
      const result = await send(artworkPath(id, '/published'));
      const artwork = resultField(result.payload, 'artwork', isArtwork, result.status);
      const project = resultField(result.payload, 'project', isPortableProjectDocument, result.status);
      const document = await projectMediaOperation(restoreOnlineProjectMedia, project);
      return { artwork, project: document };
    },

    // Every field is optional: installedRevision, firmwareVersion, buildNumber.
    async reportArtwork(id, report = {}, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/report'), { method: 'POST', body: report, mutationRequestId });
      return resultField(result.payload, 'artwork', isArtwork, result.status);
    },

    // The daily check: what a browser needs to prepare a version, the prepared
    // version, the switch, and the card software an owner chose. The token goes
    // to the card at once and is kept nowhere. docs/card-daily-check.md
    async readDailyCheck(id) {
      const { payload, status } = await send(artworkPath(id, '/daily-check'));
      if (!isRecord(payload) || typeof payload.on !== 'boolean') throw invalidResponse(status);
      return payload;
    },

    async saveDailyBuild(id, build, { requestId: mutationRequestId } = {}) {
      return (await send(artworkPath(id, '/daily-check/build'), { method: 'PUT', body: build, mutationRequestId })).payload;
    },

    async turnOnDailyCheck(id, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/daily-check'), { method: 'POST', body: {}, mutationRequestId });
      return {
        artwork: resultField(result.payload, 'artwork', isArtwork, result.status),
        token: resultField(result.payload, 'token', value => typeof value === 'string' && Boolean(value), result.status),
      };
    },

    async turnOffDailyCheck(id, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/daily-check'), { method: 'DELETE', body: {}, mutationRequestId });
      return resultField(result.payload, 'artwork', isArtwork, result.status);
    },

    async sendCardSoftware(id, build, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/daily-check/software'), { method: 'PUT', body: { build }, mutationRequestId });
      return resultField(result.payload, 'artwork', isArtwork, result.status);
    },

    // Build, test and hand over checks: { own: [{ id, label }], results: { [artworkId]:
    // { [checkId]: { done, detail, updatedAt } } }, claimed: [artworkId] }.
    async listPieceChecks() {
      const result = await send('piece-checks');
      return {
        own: resultField(result.payload, 'own', value => Array.isArray(value) && value.every(isOwnCheck), result.status),
        results: resultField(result.payload, 'results', isRecord, result.status),
        claimed: resultField(result.payload, 'claimed', Array.isArray, result.status),
      };
    },

    async addOwnCheck(label, { requestId: mutationRequestId } = {}) {
      const result = await send('piece-checks', { method: 'POST', body: { label }, mutationRequestId });
      return resultField(result.payload, 'check', isOwnCheck, result.status);
    },

    async removeOwnCheck(id, { requestId: mutationRequestId } = {}) {
      const result = await send(`piece-checks/${encodeURIComponent(id)}`, { method: 'DELETE', body: {}, mutationRequestId });
      if (!isRecord(result.payload) || result.payload.deleted !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    async recordCheck(artworkId, checkId, { done, detail = {} }, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(artworkId, `/checks/${encodeURIComponent(checkId)}`), { method: 'PUT', body: { done, detail }, mutationRequestId });
      return resultField(result.payload, 'result', value => isRecord(value) && typeof value.done === 'boolean', result.status);
    },

    // The looks and playlists the people who live with a piece chose:
    // { set, version, updatedAt }, version 0 when nothing was changed yet. A save
    // on an older version is refused with 'set_changed'. docs/owner-looks.md
    async readOwnerSet(id) {
      const { payload, status } = await send(artworkPath(id, '/owner-set'));
      if (!isRecord(payload) || !Number.isSafeInteger(payload.version)) throw invalidResponse(status);
      return payload;
    },

    async saveOwnerSet(id, set, baseVersion, { requestId: mutationRequestId } = {}) {
      const { payload, status } = await send(artworkPath(id, '/owner-set'), { method: 'PUT', body: { set, baseVersion }, mutationRequestId });
      if (!isRecord(payload) || !Number.isSafeInteger(payload.version)) throw invalidResponse(status);
      return payload;
    },

    // A piece that went dark: this person's open report ({ report, hasEmail }),
    // sending one, and saying it came back on. docs/dark-piece.md
    async readHelp(id) {
      const { payload, status } = await send(artworkPath(id, '/help'));
      if (!isRecord(payload) || !(payload.report === null || isRecord(payload.report))) throw invalidResponse(status);
      return { report: payload.report, hasEmail: payload.hasEmail === true };
    },

    async sendHelp(id, report, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/help'), { method: 'POST', body: report, mutationRequestId });
      return resultField(result.payload, 'report', isRecord, result.status);
    },

    async backOn(id, { requestId: mutationRequestId } = {}) {
      await send(artworkPath(id, '/help'), { method: 'DELETE', body: {}, mutationRequestId });
      return true;
    },

    // The maker's side: every open report, and the two answers to one.
    async listReports() {
      const result = await send('reports');
      return resultField(result.payload, 'reports', value => Array.isArray(value) && value.every(isRecord), result.status);
    },

    async answerReport(id, answer, { requestId: mutationRequestId } = {}) {
      const result = await send(`reports/${encodeURIComponent(id)}/${answer === 'seen' ? 'seen' : 'back-on'}`, { method: 'POST', body: {}, mutationRequestId });
      return resultField(result.payload, 'report', isRecord, result.status);
    },

    // The private link for the phone player. The answer is { createdAt } or null.
    // Only making one returns the token, and only once: { link, token }.
    async readArtworkLink(id) {
      const result = await send(artworkPath(id, '/link'));
      return resultField(result.payload, 'link', isArtworkLink, result.status);
    },

    async makeArtworkLink(id, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/link'), { method: 'POST', body: {}, mutationRequestId });
      const link = resultField(result.payload, 'link', isArtworkLink, result.status);
      const token = resultField(result.payload, 'token', value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value), result.status);
      if (link === null) throw invalidResponse(result.status);
      return { link, token };
    },

    async turnOffArtworkLink(id, { requestId: mutationRequestId } = {}) {
      const result = await send(artworkPath(id, '/link'), { method: 'DELETE', body: {}, mutationRequestId });
      return resultField(result.payload, 'link', isArtworkLink, result.status);
    },

    async listArtworkAccess(accountId) {
      const result = await send(`accounts/${encodeURIComponent(accountId)}/artwork-access`);
      return resultField(result.payload, 'grants', value => Array.isArray(value) && value.every(isArtworkGrant), result.status);
    },

    // Give exactly one of placeId or artworkId.
    async addArtworkAccess(accountId, { placeId, artworkId }, { requestId: mutationRequestId } = {}) {
      const body = placeId ? { placeId } : { artworkId };
      const result = await send(`accounts/${encodeURIComponent(accountId)}/artwork-access`, {
        method: 'POST', body, mutationRequestId,
      });
      return resultField(result.payload, 'grant', isArtworkGrant, result.status);
    },

    async removeArtworkAccess(accountId, grantId, { requestId: mutationRequestId } = {}) {
      const result = await send(
        `accounts/${encodeURIComponent(accountId)}/artwork-access/${encodeURIComponent(grantId)}`,
        { method: 'DELETE', body: {}, mutationRequestId },
      );
      if (!isRecord(result.payload) || result.payload.deleted !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    // Scenes of a place. A scene is { name, payload } with payload
    // { version: 1, pieces: [{ artworkId, lookId, lookName, brightness }], playing }.
    async listPlaceScenes(placeId) {
      const result = await send(scenesPath(placeId));
      return resultField(result.payload, 'scenes', value => Array.isArray(value) && value.every(isPlaceScene), result.status);
    },

    async createPlaceScene(placeId, { name, payload }, { requestId: mutationRequestId } = {}) {
      const result = await send(scenesPath(placeId), { method: 'POST', body: { name, payload }, mutationRequestId });
      return resultField(result.payload, 'scene', isPlaceScene, result.status);
    },

    // Send name, payload, or both.
    async updatePlaceScene(placeId, sceneId, changes, { requestId: mutationRequestId } = {}) {
      const body = {};
      if (changes?.name !== undefined) body.name = changes.name;
      if (changes?.payload !== undefined) body.payload = changes.payload;
      const result = await send(scenesPath(placeId, sceneId), { method: 'PUT', body, mutationRequestId });
      return resultField(result.payload, 'scene', isPlaceScene, result.status);
    },

    async deletePlaceScene(placeId, sceneId, { requestId: mutationRequestId } = {}) {
      const result = await send(scenesPath(placeId, sceneId), { method: 'DELETE', body: {}, mutationRequestId });
      if (!isRecord(result.payload) || result.payload.deleted !== true) throw invalidResponse(result.status);
      return result.payload;
    },

    // Which pieces of a place play together, left to right:
    // { linked: [artwork id] | null, canChange }. null means nobody has chosen.
    async readPlaceLink(placeId) {
      const result = await send(`${placePath(placeId)}/link`);
      return placeLink(result);
    },

    // What the linked pieces play now: { all, own } or null. Never changes the list.
    async savePlacePlaying(placeId, playing, { requestId: mutationRequestId } = {}) {
      return placeLink(await send(`${placePath(placeId)}/link`, { method: 'PUT', body: { playing }, mutationRequestId }));
    },

    async savePlaceLink(placeId, linked, { requestId: mutationRequestId } = {}) {
      const result = await send(`${placePath(placeId)}/link`, { method: 'PUT', body: { linked }, mutationRequestId });
      return placeLink(result);
    },

    async listProjects({ state = 'active' } = {}) {
      const result = await send('projects', { searchParams: { state } });
      return resultField(result.payload, 'projects', value => (
        Array.isArray(value) && value.every(isProjectMetadata)
      ), result.status);
    },

    async createProject({ title, project }, { requestId: mutationRequestId, isCurrent } = {}) {
      const bundled = await projectMediaOperation(prepareOnlineProjectMedia, project);
      requireCurrentProjectWrite(isCurrent);
      const result = await send('projects', {
        method: 'POST',
        body: { title, project: bundled },
        mutationRequestId, artworkWrite: true,
      });
      return resultField(result.payload, 'project', isProjectMetadata, result.status);
    },

    async readProject(id, { cardSwitch = false } = {}) {
      const result = await readProjectResponse(id, cardSwitch);
      const project = resultField(result.payload, 'project', value => (
        isProjectMetadata(value) && isPortableProjectDocument(value.document)
      ), result.status);
      let missingLegacyRecording = false;
      const document = await projectMediaOperation(
        value => restoreOnlineProjectMedia(value, { onMissingLegacyMedia: () => { missingLegacyRecording = true; } }),
        project.document,
      );
      return {
        ...project,
        document,
        ...(missingLegacyRecording && {
          missingRecordingNotice: 'Recording missing. You can edit this project. Import the original backup or record the sequence again before saving online, downloading a backup, or installing.',
        }),
      };
    },

    async updateProject(id, { baseRevision, title, project }, { requestId: mutationRequestId, isCurrent } = {}) {
      const body = { baseRevision, project: await projectMediaOperation(prepareOnlineProjectMedia, project) };
      requireCurrentProjectWrite(isCurrent);
      if (title !== undefined) body.title = title;
      const result = await send(`projects/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body,
        mutationRequestId, artworkWrite: true,
      });
      return resultField(result.payload, 'project', isProjectMetadata, result.status);
    },

    async duplicateProject(id, { title } = {}, { requestId: mutationRequestId } = {}) {
      const body = title === undefined ? {} : { title };
      const result = await send(`projects/${encodeURIComponent(id)}/duplicate`, {
        method: 'POST',
        body,
        mutationRequestId,
      });
      return resultField(result.payload, 'project', isProjectMetadata, result.status);
    },

    async setArchived(id, archived, { baseRevision }, { requestId: mutationRequestId } = {}) {
      const result = await send(`projects/${encodeURIComponent(id)}/${archived ? 'archive' : 'unarchive'}`, {
        method: 'POST',
        body: { baseRevision },
        mutationRequestId,
      });
      return resultField(result.payload, 'project', isProjectMetadata, result.status);
    },

    async archiveProject(id, input, options) {
      return client.setArchived(id, true, input, options);
    },

    async unarchiveProject(id, input, options) {
      return client.setArchived(id, false, input, options);
    },

    async deleteProject(id, { baseRevision, confirmation }, { requestId: mutationRequestId } = {}) {
      const result = await send(`projects/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        body: { baseRevision, confirmation },
        mutationRequestId,
      });
      if (!isRecord(result.payload) || result.payload.deleted !== true) {
        throw invalidResponse(result.status);
      }
      return result.payload;
    },

    async createProjectShare(id) {
      const result = await send(`projects/${encodeURIComponent(id)}/share`, { method: 'POST', body: {} });
      const share = resultField(result.payload, 'share', isShare, result.status);
      const url = resultField(result.payload, 'url', value => typeof value === 'string' && /^https?:\/\//.test(value), result.status);
      return { share, url };
    },

    async listProjectShares(id) {
      const result = await send(`projects/${encodeURIComponent(id)}/shares`);
      return resultField(result.payload, 'shares', value => Array.isArray(value) && value.every(isShare), result.status);
    },

    async revokeProjectShare(id, shareId) {
      const result = await send(`projects/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`, {
        method: 'DELETE',
        body: {},
      });
      return resultField(result.payload, 'share', isShare, result.status);
    },

    async redeemShare(token) {
      const result = await send(`shares/${encodeURIComponent(token)}/redeem`, { method: 'POST', body: {} });
      const project = resultField(result.payload, 'project', isProjectMetadata, result.status);
      return { project, created: result.status === 201 };
    },

    async listRevisions(id) {
      const result = await send(`projects/${encodeURIComponent(id)}/revisions`);
      return resultField(result.payload, 'revisions', value => (
        Array.isArray(value) && value.every(isRevision)
      ), result.status);
    },

    async listProjectDrafts(officialId) {
      const result = await send(`projects/${encodeURIComponent(officialId)}/drafts`);
      return resultField(result.payload, 'drafts', value => (
        Array.isArray(value) && value.every(isDraftMetadata)
      ), result.status);
    },

    async promoteDraft(draftId, { officialBaseRevision, draftBaseRevision }, { requestId: mutationRequestId } = {}) {
      const result = await send(`projects/${encodeURIComponent(draftId)}/promote`, {
        method: 'POST',
        body: { officialBaseRevision, draftBaseRevision },
        mutationRequestId,
      });
      return resultField(result.payload, 'project', isProjectMetadata, result.status);
    },

    async restoreRevision(id, revision, { baseRevision }, { requestId: mutationRequestId } = {}) {
      const result = await send(`projects/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revision)}/restore`, {
        method: 'POST',
        body: { baseRevision },
        mutationRequestId,
      });
      return resultField(result.payload, 'project', isProjectMetadata, result.status);
    },

    async readAsset(kind) {
      const result = await send(`assets/${encodeURIComponent(kind)}`);
      return resultField(result.payload, 'asset', value => (
        isAsset(value) && value.kind === kind
      ), result.status);
    },

    async writeAsset(kind, { baseRevision, value }, { requestId: mutationRequestId } = {}) {
      const result = await send(`assets/${encodeURIComponent(kind)}`, {
        method: 'PUT',
        body: { baseRevision, value },
        mutationRequestId,
      });
      return resultField(result.payload, 'asset', asset => (
        isAsset(asset) && asset.kind === kind
      ), result.status);
    },

    downloadBackup() {
      return send('backup', { responseType: 'backup' });
    },

    async restoreBackup(backup, { requestId: mutationRequestId } = {}) {
      const result = await send('restore', {
        method: 'POST',
        body: backup,
        mutationRequestId,
      });
      return resultField(result.payload, 'summary', value => (
        isRecord(value)
        && Number.isInteger(value.projectsCreated)
        && value.projectsCreated >= 0
        && Number.isInteger(value.assetsCreated)
        && value.assetsCreated >= 0
      ), result.status);
    },
  };

  async function restoreStep(step, body) {
    const result = await send(`restore/${step}`, { method: 'POST', body });
    if (!isRecord(result.payload)) throw invalidResponse(result.status);
    return result.payload;
  }
  async function restoreCount(step, body) {
    const result = await restoreStep(step, body);
    if (!['added', 'present', 'failed'].every(key => Number.isSafeInteger(result[key]))) throw invalidResponse(200);
    return result;
  }

  // The full backup in small steps. src/lib/fullBackup.js puts them together.
  Object.assign(client, {
    async backupPlan() {
      const { payload, status } = await send('backup/plan');
      if (!isRecord(payload) || !Array.isArray(payload.tables)) throw invalidResponse(status);
      return payload;
    },
    async backupRows(table, after) {
      const { payload, status } = await send('backup/rows', { searchParams: { table, after } });
      if (!isRecord(payload) || !Array.isArray(payload.rows)) throw invalidResponse(status);
      return payload;
    },
    async backupBodies(after) {
      const { payload, status } = await send('backup/bodies', { searchParams: { after } });
      if (!isRecord(payload) || !Array.isArray(payload.bodies) || !Array.isArray(payload.missing)) throw invalidResponse(status);
      return payload;
    },
    async existingProjects(ids) {
      const { ids: found } = await restoreStep('existing', { ids });
      if (!Array.isArray(found)) throw invalidResponse(200);
      return found;
    },
    restoreBodies: items => restoreStep('bodies', { items }),
    restoreProject: input => restoreCount('project', input),
    restoreAccounts: input => restoreCount('accounts', input),
    restoreRows: (table, rows) => restoreCount('rows', { table, rows }),
    restoreAsset: (kind, value) => restoreCount('asset', { kind, value }),

    // Deleted projects, kept for 30 days.
    async listDeletedProjects() {
      const { payload, status } = await send('deleted');
      return resultField(payload, 'projects', value => Array.isArray(value) && value.every(item => (
        isRecord(item) && typeof item.id === 'string' && typeof item.title === 'string' && Number.isFinite(Date.parse(item.goneAt))
      )), status);
    },
    async putBackDeletedProject(id) {
      const { payload, status } = await send(`deleted/${encodeURIComponent(id)}/restore`, { method: 'POST', body: {} });
      if (payload?.restored !== true) throw invalidResponse(status);
      return payload;
    },
    async eraseDeletedProject(id) {
      const { payload, status } = await send(`deleted/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} });
      if (payload?.erased !== true) throw invalidResponse(status);
      return payload;
    },
  });

  client.session = client.getSession;
  client.exportBackup = client.downloadBackup;
  client.importBackup = client.restoreBackup;
  return client;
}
