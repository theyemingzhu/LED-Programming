export const PRODUCTION_PBKDF2_ITERATIONS = 600_000;
export const SESSION_COOKIE_NAME = '__Host-lightweaver_session';
// A session lasts 90 days and is renewed for another 90 whenever Studio checks
// it (at most once a day), so an owner who opens Studio stays signed in.
// Signing out, a password change or disabling the account still ends it.
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
export const SESSION_RENEW_INTERVAL_SECONDS = 24 * 60 * 60;

const PASSWORD_SCHEME = 'pbkdf2-sha256';
const PASSWORD_VERSION = 'v1';
const MINIMUM_PASSWORD_LENGTH = 12;
const MAXIMUM_PASSWORD_LENGTH = 256;

function cryptoApi(candidate) {
  const value = candidate || globalThis.crypto;
  if (!value?.subtle || typeof value.getRandomValues !== 'function') {
    throw new Error('Web Crypto is required.');
  }
  return value;
}

function randomBytes(length, cryptoProvider) {
  const bytes = new Uint8Array(length);
  cryptoProvider.getRandomValues(bytes);
  return bytes;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function base64UrlToBytes(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/')
      + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function bytesToHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function validatePassword(password) {
  const length = typeof password === 'string' ? [...password].length : -1;
  if (length < MINIMUM_PASSWORD_LENGTH) {
    throw new TypeError('Password must be at least 12 characters.');
  }
  if (length > MAXIMUM_PASSWORD_LENGTH) {
    throw new TypeError('Password must be at most 256 characters.');
  }
  return password;
}

function validateIterations(iterations) {
  if (!Number.isSafeInteger(iterations) || iterations < 1) {
    throw new TypeError('PBKDF2 iterations must be a positive integer.');
  }
  return iterations;
}

async function derivePassword(password, salt, iterations, cryptoProvider) {
  const material = await cryptoProvider.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await cryptoProvider.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt,
    iterations,
  }, material, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password, options = {}) {
  validatePassword(password);
  const iterations = validateIterations(
    options.iterations ?? PRODUCTION_PBKDF2_ITERATIONS,
  );
  const webCrypto = cryptoApi(options.crypto);
  const salt = randomBytes(16, webCrypto);
  const digest = await derivePassword(password, salt, iterations, webCrypto);
  return [
    PASSWORD_SCHEME,
    PASSWORD_VERSION,
    iterations,
    bytesToBase64Url(salt),
    bytesToBase64Url(digest),
  ].join('$');
}

export function createPasswordVerificationPlaceholder(options = {}) {
  const iterations = validateIterations(
    options.iterations ?? PRODUCTION_PBKDF2_ITERATIONS,
  );
  return [
    PASSWORD_SCHEME,
    PASSWORD_VERSION,
    iterations,
    bytesToBase64Url(new Uint8Array(16)),
    bytesToBase64Url(new Uint8Array(32)),
  ].join('$');
}

export async function verifyPassword(password, encoded, options = {}) {
  if (typeof password !== 'string'
    || [...password].length > MAXIMUM_PASSWORD_LENGTH
    || typeof encoded !== 'string') return false;
  const [scheme, version, rawIterations, rawSalt, rawDigest, ...rest] = encoded.split('$');
  const iterations = Number(rawIterations);
  const salt = base64UrlToBytes(rawSalt);
  const expected = base64UrlToBytes(rawDigest);
  if (rest.length
    || scheme !== PASSWORD_SCHEME
    || version !== PASSWORD_VERSION
    || !Number.isSafeInteger(iterations)
    || iterations < 1
    || salt?.byteLength !== 16
    || expected?.byteLength !== 32) {
    return false;
  }

  try {
    const webCrypto = cryptoApi(options.crypto);
    const actual = await derivePassword(password, salt, iterations, webCrypto);
    let difference = 0;
    for (let index = 0; index < expected.byteLength; index += 1) {
      difference |= expected[index] ^ actual[index];
    }
    return difference === 0;
  } catch {
    return false;
  }
}

export async function hashSessionToken(token, options = {}) {
  if (typeof token !== 'string' || !token) throw new TypeError('A session token is required.');
  const webCrypto = cryptoApi(options.crypto);
  const digest = await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return bytesToHex(new Uint8Array(digest));
}

export async function createSessionCredential(options = {}) {
  const webCrypto = cryptoApi(options.crypto);
  const token = bytesToBase64Url(randomBytes(32, webCrypto));
  return {
    token,
    digest: await hashSessionToken(token, { crypto: webCrypto }),
  };
}

export function serializeSessionCookie(token, options = {}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new TypeError('A valid session token is required.');
  }
  const maxAge = options.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS;
  if (!Number.isSafeInteger(maxAge) || maxAge < 1) {
    throw new TypeError('Session cookie Max-Age must be a positive integer.');
  }
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

export function serializeSessionCookieRemoval() {
  return `${SESSION_COOKIE_NAME}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;
}

const CHOICE = '__Host-lightweaver_choice';
const ACTIVE = '__Host-lightweaver_active_';
const ADDED = '__Host-lightweaver_added_';
const GUARD_SECONDS = 2 * SESSION_MAX_AGE_SECONDS;
const SLOT = '__Host-lightweaver_saved_';
export const SAVED_ACCOUNT_LIMIT = 3;
export const ACCOUNT_HEADER = 'X-Lightweaver-Account';

function cookies(source) {
  const raw = typeof source === 'string'
    ? source
    : source instanceof Headers
      ? source.get('cookie')
      : source?.headers?.get?.('cookie');
  const result = new Map();
  for (const part of (raw || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    result.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return result;
}

function credential(value) {
  return /^[A-Za-z0-9_-]{43}$/.test(value || '') ? value : null;
}

function cookie(name, value, seconds) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
}

function activeName(choice) {
  return /^[a-f0-9]{32}$/.test(choice || '') ? ACTIVE + choice : null;
}

function selectedName(jar) {
  const choice = jar.get(CHOICE);
  if (!activeName(choice)) return null;
  return activeName(jar.get(ADDED + choice) ?? choice);
}

export function readSessionCookie(source) {
  const jar = cookies(source);
  if (jar.has(CHOICE)) return credential(jar.get(selectedName(jar)));
  const token = credential(jar.get(SESSION_COOKIE_NAME));
  // A missing guard must not turn a conflicting delayed response into a login.
  return scopedNames(jar).every(name => jar.get(name) === token) ? token : null;
}

function scopedNames(jar, prefix = ACTIVE) {
  return [...jar.keys()].filter(name => name.startsWith(prefix) && activeName(name.slice(prefix.length)));
}

export function hasSessionSelection(request) {
  const jar = cookies(request);
  return jar.has(CHOICE) || scopedNames(jar).length > 0;
}

// Reserve a non-authorizing slot for a signed-out invitation recipient. An
// eventual accept writes only beneath this slot, never over a later login.
export function guestSelectionCookie(choice) {
  if (!activeName(choice)) throw new TypeError('Invalid invitation selection.');
  return cookie(CHOICE, choice, GUARD_SECONDS);
}

export function guestSelection(request) {
  const jar = cookies(request);
  const choice = jar.get(CHOICE);
  return activeName(choice) && !jar.has(ADDED + choice) && !readSessionCookie(request) ? choice : null;
}

export function obsoleteSessionCookies(request) {
  // A Google callback may receive no Strict cookies. The first same-origin
  // session check then retires the previous selection. Never reuse a name.
  const jar = cookies(request);
  const keep = selectedName(jar);
  return [
    ...scopedNames(jar).filter(name => name !== keep),
    ...scopedNames(jar, ADDED).filter(name => name !== ADDED + jar.get(CHOICE)),
  ].map(name => cookie(name, '', 0));
}

export function savedSessionTokens(request) {
  const jar = cookies(request);
  return Array.from({ length: SAVED_ACCOUNT_LIMIT }, (_, index) => credential(jar.get(SLOT + index)));
}

export function browserSessionTokens(request) {
  const jar = cookies(request);
  return [SESSION_COOKIE_NAME, ...scopedNames(jar)]
    .map(name => credential(jar.get(name))).filter(Boolean);
}

export function savedSessionCookie(index, session) {
  return cookie(SLOT + index, session?.token || '', session?.remainingSeconds || 0);
}

// A fresh selection from POST remember binds this Add to its originating
// account. A later switch, another Add or a logout makes the binding obsolete.
export function rememberedSelection(request) {
  const jar = cookies(request);
  const choice = jar.get(CHOICE);
  const token = readSessionCookie(request);
  return token && activeName(choice) && !jar.has(ADDED + choice) && savedSessionTokens(request).includes(token)
    ? choice : null;
}

// A successful Add may only choose a session within the original selection.
// Never overwrite the global selection or compatibility cookie here. A late
// response after a switch can only write names Studio no longer reads.
export function addSession(parent, token, seconds = SESSION_MAX_AGE_SECONDS) {
  if (!activeName(parent) || !credential(token)) throw new TypeError('Invalid account selection.');
  const child = crypto.randomUUID().replaceAll('-', '');
  return [
    cookie(ADDED + parent, child, GUARD_SECONDS),
    cookie(ACTIVE + child, token, seconds),
    cookie(ACTIVE + parent, '', 0),
  ];
}

export function accountChanged(request, identity, required = false) {
  const expected = request.headers.get(ACCOUNT_HEADER);
  return expected === null ? required : expected !== (identity?.username || '-');
}

// While a recent sign-in or switch can race an earlier request, the selected
// cookie alone is authoritative. A delayed renewal can only write its old
// slot. The usual cookie keeps long-running sessions rolling after the guard
// expires. The guard is a random name, never a credential or an account id.
export function selectSession(request, token, seconds = SESSION_MAX_AGE_SECONDS) {
  const choice = token ? crypto.randomUUID().replaceAll('-', '') : 'off';
  const changes = [
    token ? serializeSessionCookie(token, { maxAgeSeconds: seconds }) : serializeSessionCookieRemoval(),
    cookie(CHOICE, choice, GUARD_SECONDS),
  ];
  if (token) changes.push(cookie(ACTIVE + choice, token, seconds));
  const jar = cookies(request);
  for (const name of [...scopedNames(jar), ...scopedNames(jar, ADDED)]) changes.push(cookie(name, '', 0));
  return changes;
}

export function renewSessionCookies(request, token, seconds = SESSION_MAX_AGE_SECONDS) {
  const selected = selectedName(cookies(request));
  const changes = [serializeSessionCookie(token, { maxAgeSeconds: seconds })];
  if (selected) changes.push(cookie(selected, token, seconds));
  return changes;
}
