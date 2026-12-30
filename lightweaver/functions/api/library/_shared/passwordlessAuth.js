import { createRemoteJWKSet, jwtVerify } from 'jose';
import { normalizeSignInEmail } from './accountStore.js';
import { accountChanged, readSessionCookie } from './accountAuth.js';
import { createAccessLinks } from './accessLinks.js';
import { accessProof, accessProofCookie, accessRequestOrigin, clearAccessProof, createAccessRequests } from './accessRequests.js';
import { emailSender } from './emailSender.js';
import { hashShareToken, isShareToken } from './projectShares.js';
import {
  googleSubjectsForPerson, keptPlateCodes, personIdForEmail, personIdForGoogle, registryEmailPersonReader,
  registryGoogleSubjectsReader, registryKeeperReader, registryPersonReader,
} from './registryKeepers.js';
import { isStaffListed, registryStaffReader } from './registryStaff.js';

const CODE_TTL_MS = 10 * 60_000;
const RESEND_DELAY_MS = 60_000;
const GOOGLE_TTL_MS = 10 * 60_000;
const MAX_CODE_ATTEMPTS = 5;
const HOUR_MS = 60 * 60_000;
// Per mailbox, from any network address: [window name, most allowed, window length].
const EMAIL_VERIFY_WINDOWS = [['hour', 10, HOUR_MS], ['day', 30, 24 * HOUR_MS]];
const EMAIL_SEND_WINDOWS = [['hour', 6, HOUR_MS], ['day', 20, 24 * HOUR_MS]];
const GOOGLE_STATE_COOKIE = '__Host-lightweaver_oauth';
const GOOGLE_CALLBACK = '/api/account/google/callback';
const MANDALA_PROVIDER = 'https://mandalacodes.com/api/auth/lightweaver/';
const MANDALA_FLOW = 'mandala'; // Direct Google nonces are random 43-character tokens.
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const encoder = new TextEncoder();

export function studioPasswordlessEnabled(env) {
  return env?.STUDIO_PASSWORDLESS_AUTH_ENABLED === 'true';
}

function configuredMethods(env) {
  const enabled = studioPasswordlessEnabled(env);
  const ready = enabled && env.PROJECTS_DB && typeof env.STUDIO_AUTH_CODE_KEY === 'string'
    && env.STUDIO_AUTH_CODE_KEY.length >= 32;
  const provider = env.STUDIO_EMAIL_PROVIDER || 'cloudflare';
  const emailProviderReady = provider === 'resend'
    || (provider === 'cloudflare' && /^[a-f0-9]{32}$/i.test(env.STUDIO_EMAIL_ACCOUNT_ID || ''));
  return {
    enabled,
    google: Boolean(ready && (env.STUDIO_MANDALA_SIGN_IN_ENABLED === 'true'
      || (env.STUDIO_GOOGLE_CLIENT_ID && env.STUDIO_GOOGLE_CLIENT_SECRET))),
    email: Boolean(ready && emailProviderReady
      && env.STUDIO_EMAIL_API_TOKEN && normalizeSignInEmail(env.STUDIO_EMAIL_FROM)),
  };
}

function encodeBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function randomToken() {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function randomCode() {
  // Discard the tail above a multiple of 1,000,000 to keep every code equally likely.
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= 4_294_000_000);
  return String(value[0] % 1_000_000).padStart(6, '0');
}

async function sha256(value) {
  return encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

function oauthCookie(value, maxAge) {
  return `${GOOGLE_STATE_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function cancelOAuth(request) {
  const present = (request.headers.get('cookie') || '').split(';')
    .some(part => part.trim().startsWith(GOOGLE_STATE_COOKIE + '='));
  const cookies = present ? [oauthCookie('', 0)] : [];
  if (accessProof(request)) cookies.push(clearAccessProof());
  return cookies;
}

function oauthBinding(request, state) {
  const key = `${GOOGLE_STATE_COOKIE}=`;
  const cookies = (request.headers.get('cookie') || '').split(';')
    .map(part => part.trim()).filter(part => part.startsWith(key));
  if (cookies.length !== 1) return null;
  const value = cookies[0].slice(key.length);
  if (value === state) return { value, selection: null };
  if (value === `${state}.access`) return { value, access: true, selection: null };
  const [nonce, selection, extra] = value.split('.');
  return nonce === state && extra === undefined && /^[a-f0-9]{32}$/.test(selection)
    ? { value, selection } : null;
}

function redirect(location, ...cookies) {
  const headers = new Headers({
    location,
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

function studioReturn(success, cookies = [], outcome = success ? 'success' : 'error', access = false) {
  return redirect(`/?lwSignIn=${outcome}${access ? '&studio-access=1' : ''}`,
    oauthCookie('', 0), ...cookies);
}

function assertHttps(url) {
  if (url.protocol !== 'https:') throw new Error('HTTPS is required for Studio OAuth.');
}

async function signInMethods(env) {
  const methods = configuredMethods(env);
  if (!methods.google && !methods.email) return methods;
  // A transient read error would otherwise hide every sign-in option on first
  // load. Repeat only this read, never a login, code delivery or account write.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const owner = await env.PROJECTS_DB.prepare(`
        SELECT 1 AS found FROM account_sign_in_emails AS e JOIN accounts AS a ON a.id = e.account_id
        WHERE a.role = 'owner' AND a.status = 'active' LIMIT 1
      `).first();
      if (owner) return methods;
      break;
    } catch {
      // A missing migration or repeated database failure must still fail closed.
    }
  }
  return { enabled: methods.enabled, google: false, email: false };
}

function sendCode(env, email, code, fetchImpl) {
  return emailSender(env, fetchImpl)({
    to: email,
    // The code comes first: a phone shows it without the email being opened.
    subject: `${code} is your Lightweaver code`,
    text: `Your Lightweaver code is ${code}. It expires in 10 minutes. If you did not request this code, ignore this email.`,
  });
}

// "j…@gmail.com": enough for the person to know which one, and no more.
const hintEmail = email => `${email[0]}…${email.slice(email.lastIndexOf('@'))}`;

// For someone whose piece already opens with another email here. It carries no
// code and opens nothing.
function sendOtherEmail(env, email, other, fetchImpl) {
  return emailSender(env, fetchImpl)({
    to: email,
    subject: 'Your piece opens with your other email',
    text: `Your piece is already open to you with ${hintEmail(other.email)}. Go back to the page, press Use another email${other.google_subject ? ', then press Use Google or type that email' : ' and type that one'}. If you did not ask for this, ignore this email.`,
  });
}

async function verifyGoogleIdentity({ requestUrl, env, flow, code, googleJwks, fetchImpl, now }) {
  const exchanged = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8_000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.STUDIO_GOOGLE_CLIENT_ID,
      client_secret: env.STUDIO_GOOGLE_CLIENT_SECRET,
      redirect_uri: new URL(GOOGLE_CALLBACK, requestUrl).href,
      grant_type: 'authorization_code',
      code_verifier: flow.code_verifier,
    }),
  });
  if (!exchanged.ok) throw new Error('Google sign-in failed.');
  const { id_token: token } = await exchanged.json();
  const { payload } = await jwtVerify(token, googleJwks || googleKeys, {
    algorithms: ['RS256'],
    issuer: GOOGLE_ISSUERS,
    audience: env.STUDIO_GOOGLE_CLIENT_ID,
    requiredClaims: ['exp', 'iat', 'sub', 'nonce', 'email', 'email_verified'],
    // Google can issue the ID token while the exchange is in flight.
    // Check both issuance and expiry after receiving the response.
    currentDate: new Date(now()),
    maxTokenAge: '10m',
  });
  const email = normalizeSignInEmail(payload.email);
  // A verified non-Google mailbox can change hands. Require the separate email
  // code for addresses outside Gmail and managed Google Workspace.
  const managedDomain = typeof payload.hd === 'string' && /^[a-z0-9][a-z0-9.-]+$/i.test(payload.hd);
  if (payload.nonce !== flow.nonce || payload.email_verified !== true || !email
    || typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255
    || (!email.endsWith('@gmail.com') && !managedDomain)
    || ((payload.azp !== undefined || Array.isArray(payload.aud) && payload.aud.length > 1)
      && payload.azp !== env.STUDIO_GOOGLE_CLIENT_ID)) {
    throw new Error('Google could not verify this sign-in.');
  }
  return { email, subject: payload.sub };
}

function createPasswordlessAuth(env, options) {
  const db = env.PROJECTS_DB;
  const now = options.now || Date.now;
  const fetchImpl = options.providerFetch || globalThis.fetch;
  let key;
  async function keyedDigest(value) {
    key ||= crypto.subtle.importKey('raw', encoder.encode(env.STUDIO_AUTH_CODE_KEY), {
      name: 'HMAC', hash: 'SHA-256',
    }, false, ['sign']);
    return encodeBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', await key, encoder.encode(value))));
  }

  function limit(request, action, maxCount, width) {
    const ip = request.headers.get('cf-connecting-ip') || 'unidentified-client';
    return limitKey(['rate', action, ip], maxCount, width);
  }

  // The limits above are per network address. A six-digit code is only safe if
  // one mailbox cannot be guessed at from many addresses, or by asking for a
  // fresh code (and five fresh tries) every minute. These count per mailbox,
  // whoever is asking. All of one action's windows must have room, and a full
  // one does not spend the others. A full window answers exactly as a wrong
  // code or an unknown email does.
  async function limitEmail(action, email, windows) {
    for (const [name, maxCount, width] of windows) {
      if (!await limitKey(['rate', action, name, email], maxCount, width)) return false;
    }
    return true;
  }

  async function limitKey(parts, maxCount, width) {
    const id = await keyedDigest(JSON.stringify(parts));
    const current = now();
    // Trim a fixed-size batch so sporadic login requests cannot grow the table indefinitely.
    await db.prepare(`
      DELETE FROM account_sign_in_rate_limits WHERE bucket_key IN (
        SELECT bucket_key FROM account_sign_in_rate_limits WHERE resets_at <= ? LIMIT 64
      )
    `).bind(current).run();
    const allowed = await db.prepare(`
      INSERT INTO account_sign_in_rate_limits (bucket_key, count, resets_at) VALUES (?, 1, ?)
      ON CONFLICT(bucket_key) DO UPDATE SET
        count = CASE WHEN resets_at <= ? THEN 1 ELSE count + 1 END,
        resets_at = CASE WHEN resets_at <= ? THEN excluded.resets_at ELSE resets_at END
      WHERE resets_at <= ? OR count < ?
      RETURNING count
    `).bind(id, current + width, current, current, current, maxCount).first();
    return Boolean(allowed);
  }

  async function requestEmailCode(request, email, waitUntil) {
    if (!await limit(request, 'email-send', 15, 10 * 60_000)) return;
    if (!await limitEmail('email-send-address', email, EMAIL_SEND_WINDOWS)) return;
    const other = await prepareEmailAccount(request, email);
    if (other) {
      // Once a minute, like a code. The page answers as it does for everyone.
      if (!await limitKey(['rate', 'email-other-address', email], 1, RESEND_DELAY_MS)) return;
      const delivery = sendOtherEmail(env, email, other, fetchImpl).catch(() => {});
      if (waitUntil) waitUntil(delivery);
      else await delivery;
      return;
    }
    const code = randomCode();
    const emailHash = await keyedDigest(JSON.stringify(['email', email]));
    const codeHash = await keyedDigest(JSON.stringify(['code', email, code]));
    const current = now();
    await db.prepare(`
      DELETE FROM account_email_challenges WHERE email_hash IN (
        SELECT email_hash FROM account_email_challenges WHERE expires_at <= ? LIMIT 64
      )
    `).bind(current).run();
    const challenge = await db.prepare(`
      INSERT INTO account_email_challenges (
        email_hash, account_id, account_generation, code_hash, expires_at, next_send_at, attempts, consumed
      )
      SELECT ?, a.id, a.session_generation, ?, ?, ?, 0, 0
      FROM account_sign_in_emails AS e JOIN accounts AS a ON a.id = e.account_id
      WHERE e.email = ? AND a.status = 'active'
      ON CONFLICT(email_hash) DO UPDATE SET
        account_id = excluded.account_id, account_generation = excluded.account_generation,
        code_hash = excluded.code_hash, expires_at = excluded.expires_at,
        next_send_at = excluded.next_send_at, attempts = 0, consumed = 0
      WHERE next_send_at <= ?
      RETURNING account_id
    `).bind(emailHash, codeHash, current + CODE_TTL_MS, current + RESEND_DELAY_MS, email, current).first();
    if (challenge) {
      // The public response stays identical for unknown accounts, throttled requests,
      // and provider errors. No provider response or private data goes into the logs.
      const delivery = sendCode(env, email, code, fetchImpl).catch(() => {});
      if (waitUntil) waitUntil(delivery);
      else await delivery;
    }
  }

  // Prepare listed staff and artwork holders for email sign-in. A mailbox the art registry has
  // itself verified, whose person keeps a plate that an artwork here carries,
  // gets a customer account when a code is asked for. The account is made
  // before the code is proven, but nothing opens it except the code sent to
  // that mailbox, and at most one can exist per registered holder. The registry
  // is read, never copied: access still follows it on every request.
  // Returns the sign-in this person already has here under another email, when
  // there is one, so they can be told instead of waiting for a code.
  async function prepareEmailAccount(request, email) {
    try {
      const known = await db.prepare('SELECT 1 AS found FROM account_sign_in_emails WHERE email = ?').bind(email).first();
      if (known) return;
      // An approved staff mailbox may start with email, just like a registry
      // holder. Only the emailed code can open a session. Never bind an
      // unverified Google identity or fall through to the customer path.
      if (await isStaffListed(registryStaffReader(env, options.staffList), email)) {
        await createEligibleAccount(request, {
          email, googleSubject: null, action: 'staff-account',
          allowedSql: '1 = 1', allowedValues: () => [],
          role: 'worker', staffListEmail: email,
        });
        return;
      }
      const person = await personIdForEmail(registryEmailPersonReader(env, options.registryEmailPeople), email);
      if (!person) return;
      const codes = await keptPlateCodes(registryKeeperReader(env, options.registryKeepers), [person]);
      if (!codes.length) return;
      // One person, one account. The person may already hold an account here
      // under another email, through a Google sign-in whose row has no person
      // on it yet. The registry says which Google subjects are this person's;
      // when it cannot say, nothing is made.
      const googleSubjects = await googleSubjectsForPerson(
        registryGoogleSubjectsReader(env, options.registryGoogleSubjects), person);
      if (!googleSubjects) return;
      const alreadyHere = await linkPersonToGoogleAccount(person, googleSubjects);
      const other = await db.prepare(`
        SELECT e.email, e.google_subject FROM account_sign_in_emails AS e JOIN accounts AS a ON a.id = e.account_id
        WHERE e.mandala_subject = ? AND a.role = 'customer' AND a.status = 'active'
      `).bind(person).first();
      if (other) return other;
      if (alreadyHere) return;
      if (!await limit(request, 'keeper-email-account', 10, 10 * 60_000)) return;
      const id = crypto.randomUUID();
      const createdAt = new Date(now()).toISOString();
      const handle = email.split('@')[0].replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 42);
      const username = `${handle || 'studio-account'}-${id.slice(0, 13)}`;
      const displayName = (email.split('@')[0] || 'Lightweaver visitor').slice(0, 80);
      await db.batch([
        db.prepare(`
          INSERT INTO accounts (id, username, normalized_username, display_name, role, status,
            password_hash, must_change_password, created_at, updated_at)
          SELECT ?, ?, ?, ?, 'customer', 'active', 'passwordless', 0, ?, ?
          WHERE EXISTS (SELECT 1 FROM artworks WHERE registry_code IN (SELECT value FROM json_each(?)))
            AND NOT EXISTS (SELECT 1 FROM account_sign_in_emails WHERE email = ? OR mandala_subject = ?
              OR google_subject IN (SELECT value FROM json_each(?)))
        `).bind(id, username, username, displayName, createdAt, createdAt, JSON.stringify(codes), email, person,
          JSON.stringify(googleSubjects)),
        db.prepare(`
          INSERT INTO account_sign_in_emails (email, account_id, mandala_subject)
          SELECT ?, id, ? FROM accounts WHERE id = ?
        `).bind(email, person, id),
      ]);
    } catch {
      // Nothing is created; the request answers exactly as it does for an unknown email.
    }
  }

  // True when an account here already signs in with one of this person's
  // Google subjects, so no second account may be made. The person is written
  // onto that account's sign-in row only where nothing is stored yet, only when
  // exactly one account matches, and only when no row anywhere names the
  // person already. A value already stored is never replaced.
  async function linkPersonToGoogleAccount(person, googleSubjects) {
    if (!googleSubjects.length) return false;
    const subjects = JSON.stringify(googleSubjects);
    const { results } = await db.prepare(`
      SELECT account_id FROM account_sign_in_emails
      WHERE google_subject IN (SELECT value FROM json_each(?))
    `).bind(subjects).all();
    const accounts = new Set((results || []).map(row => row.account_id));
    if (!accounts.size) return false;
    if (accounts.size === 1) {
      const [accountId] = accounts;
      await db.prepare(`
        UPDATE account_sign_in_emails SET mandala_subject = ?
        WHERE email = (
          SELECT email FROM account_sign_in_emails
          WHERE account_id = ? AND google_subject IN (SELECT value FROM json_each(?)) AND mandala_subject IS NULL
          ORDER BY email LIMIT 1
        )
          AND NOT EXISTS (SELECT 1 FROM account_sign_in_emails WHERE mandala_subject = ?)
          AND NOT EXISTS (SELECT 1 FROM account_sign_in_emails WHERE account_id = ? AND mandala_subject IS NOT NULL)
      `).bind(person, accountId, subjects, person, accountId).run();
    }
    return true;
  }

  async function consumeEmailCode(request, email, code) {
    if (!await limit(request, 'email-verify', 30, 10 * 60_000)) return null;
    if (!await limitEmail('email-verify-address', email, EMAIL_VERIFY_WINDOWS)) return null;
    const emailHash = await keyedDigest(JSON.stringify(['email', email]));
    const codeHash = await keyedDigest(JSON.stringify(['code', email, code]));
    const accepted = await db.prepare(`
      UPDATE account_email_challenges SET
        attempts = attempts + 1,
        consumed = CASE WHEN code_hash = ? THEN 1 ELSE 0 END
      WHERE email_hash = ? AND expires_at > ? AND attempts < ? AND consumed = 0
        AND EXISTS (
          SELECT 1 FROM account_sign_in_emails AS e JOIN accounts AS a ON a.id = e.account_id
          WHERE e.email = ? AND a.id = account_email_challenges.account_id
            AND a.session_generation = account_email_challenges.account_generation AND a.status = 'active'
        )
      RETURNING account_id, account_generation, consumed
    `).bind(codeHash, emailHash, now(), MAX_CODE_ATTEMPTS, email).first();
    if (accepted?.consumed !== 1) return null;
    // Membership may have changed while the code was in transit.
    const account = await db.prepare('SELECT staff_list_email FROM accounts WHERE id = ?')
      .bind(accepted.account_id).first();
    if (!account || (account.staff_list_email
      && !await isStaffListed(registryStaffReader(env, options.staffList), account.staff_list_email))) return null;
    return accepted;
  }

  async function validShare(shareHash, current) {
    return Boolean(await db.prepare(`
      SELECT 1 AS found FROM project_shares AS s
      JOIN projects AS p ON p.id = s.project_id AND p.deleted_at IS NULL AND p.draft_of_project_id IS NULL
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
    `).bind(shareHash, new Date(current).toISOString()).first());
  }

  // A sign-in that begins from a share link may create a customer account for a
  // verified Google email, and only while that link is valid. The link itself
  // never leaves the page: only its hash is kept, tied to this attempt's state.
  async function rememberShare(requestUrl, state, current) {
    const token = requestUrl.searchParams.get('share');
    if (!isShareToken(token)) return;
    try {
      const shareHash = await hashShareToken(token);
      if (!await validShare(shareHash, current)) return;
      await db.prepare(`
        INSERT INTO project_share_sign_ins (state_hash, share_token_hash, expires_at) VALUES (?, ?, ?)
      `).bind(await sha256(state), shareHash, current + GOOGLE_TTL_MS).run();
    } catch {
      // Without the share tables, sign-in still works for approved accounts.
    }
  }

  async function takeShare(state, current) {
    try {
      await db.prepare('DELETE FROM project_share_sign_ins WHERE expires_at <= ?').bind(current).run();
      const row = await db.prepare(`
        DELETE FROM project_share_sign_ins WHERE state_hash = ? AND expires_at > ?
        RETURNING share_token_hash
      `).bind(await sha256(state), current).first();
      return row?.share_token_hash || null;
    } catch {
      return null;
    }
  }

  // A direct Google sign-in does not pass through mandalacodes.com, so the
  // shared person is not handed over. Ask the registry's sign-in database which
  // person owns this Google subject. Read only; null when it is missing, silent
  // or does not know the subject.
  function personForGoogle(googleSubject) {
    return personIdForGoogle(registryPersonReader(env, options.registryPeople), googleSubject);
  }

  // After a direct Google sign-in to an existing account: remember the shared
  // person on the sign-in row when it is empty, so plate keepers get their
  // access. A value already stored is never replaced. Best effort, never
  // throws, and never stops the sign-in.
  async function rememberPerson(email, googleSubject) {
    try {
      const row = await db.prepare(
        'SELECT mandala_subject FROM account_sign_in_emails WHERE email = ? AND google_subject = ?',
      ).bind(email, googleSubject).first();
      if (!row || row.mandala_subject) return;
      const person = await personForGoogle(googleSubject);
      if (!person) return;
      await db.prepare(`
        UPDATE account_sign_in_emails SET mandala_subject = ?
        WHERE email = ? AND google_subject = ? AND mandala_subject IS NULL
          AND NOT EXISTS (SELECT 1 FROM account_sign_in_emails WHERE mandala_subject = ?)
      `).bind(person, email, googleSubject, person).run();
    } catch {
      // The person link is an extra; the sign-in itself is already verified.
    }
  }

  // Creates a new account for a verified Google identity or a listed staff mailbox.
  // Every condition is checked inside the insert, so a concurrent callback, an
  // existing email, an existing Google identity, or a link revoked a moment ago
  // creates nothing.
  async function createShareCustomer(request, { email, googleSubject, mandalaSubject = null, shareHash }) {
    if (!shareHash) return null;
    return createEligibleAccount(request, {
      email,
      googleSubject,
      mandalaSubject,
      action: 'share-account',
      allowedSql: `EXISTS (
              SELECT 1 FROM project_shares AS s
              JOIN projects AS p ON p.id = s.project_id AND p.deleted_at IS NULL AND p.draft_of_project_id IS NULL
              WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
            )`,
      allowedValues: createdAt => [shareHash, createdAt],
    });
  }

  // A person the art registry says keeps a plate that some artwork here carries
  // gets a customer account, so their first sign-in needs no hand-made account.
  // The registry is asked first; nothing is created when it is missing or silent.
  async function createKeeperCustomer(request, { email, googleSubject, mandalaSubject }) {
    if (!googleSubject || !mandalaSubject) return null;
    const codes = await keptPlateCodes(registryKeeperReader(env, options.registryKeepers), [mandalaSubject]);
    if (!codes.length) return null;
    try {
      const carried = await db.prepare(
        'SELECT 1 AS found FROM artworks WHERE registry_code IN (SELECT value FROM json_each(?)) LIMIT 1',
      ).bind(JSON.stringify(codes)).first();
      if (!carried) return null;
    } catch {
      return null;
    }
    return createEligibleAccount(request, {
      email,
      googleSubject,
      mandalaSubject,
      action: 'keeper-account',
      allowedSql: 'EXISTS (SELECT 1 FROM artworks WHERE registry_code IN (SELECT value FROM json_each(?)))',
      allowedValues: () => [JSON.stringify(codes)],
    });
  }

  // A verified Google identity that the art site's staff list names, and that
  // has no account here, gets a worker account marked as coming from the list.
  // Both list roles ('admin' and 'worker') become the Lightweaver role worker;
  // an owner is only ever made by hand. The list is read, never copied: the mark
  // makes every later request ask the list again (see authenticateSession).
  async function createStaffWorker(request, { email, googleSubject, mandalaSubject = null }) {
    if (!googleSubject) return null;
    if (!await isStaffListed(registryStaffReader(env, options.staffList), email)) return null;
    return createEligibleAccount(request, {
      email,
      googleSubject,
      mandalaSubject,
      action: 'staff-account',
      allowedSql: '1 = 1',
      allowedValues: () => [],
      role: 'worker',
      staffListEmail: email,
    });
  }

  // Creates a new account for a verified Google identity or a listed staff mailbox.
  // Every condition is checked inside the insert, so a concurrent callback, an
  // existing email, an existing Google identity, or a reason that lapsed a
  // moment ago creates nothing.
  async function createEligibleAccount(request, {
    email, googleSubject, mandalaSubject = null, action, allowedSql, allowedValues, role = 'customer', staffListEmail = null,
  }) {
    const current = now();
    if (!googleSubject && !(role === 'worker' && staffListEmail === email)) return null;
    if (!await limit(request, action, 10, 10 * 60_000)) return null;
    const id = crypto.randomUUID();
    const createdAt = new Date(current).toISOString();
    const handle = email.split('@')[0].replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 42);
    const username = `${handle || 'studio-account'}-${id.slice(0, 13)}`;
    const displayName = (email.split('@')[0] || 'Lightweaver visitor').slice(0, 80);
    try {
      await db.batch([
        db.prepare(`
          INSERT INTO accounts (id, username, normalized_username, display_name, role, status,
            password_hash, must_change_password, created_at, updated_at${staffListEmail ? ', staff_list_email' : ''})
          SELECT ?, ?, ?, ?, ?, 'active', 'passwordless', 0, ?, ?${staffListEmail ? ', ?' : ''}
          WHERE ${allowedSql}
            AND NOT EXISTS (SELECT 1 FROM account_sign_in_emails WHERE email = ? OR google_subject = ?)
        `).bind(id, username, username, displayName, role, createdAt, createdAt,
          ...(staffListEmail ? [staffListEmail] : []),
          ...allowedValues(createdAt), email, googleSubject),
        mandalaSubject
          ? db.prepare(`
            INSERT INTO account_sign_in_emails (email, account_id, google_subject, mandala_subject)
            SELECT ?, id, ?, ? FROM accounts WHERE id = ?
          `).bind(email, googleSubject, mandalaSubject, id)
          : db.prepare(`
            INSERT INTO account_sign_in_emails (email, account_id, google_subject)
            SELECT ?, id, ? FROM accounts WHERE id = ?
          `).bind(email, googleSubject, id),
      ]);
    } catch {
      // A concurrent callback created the same account. The sign-in below reads it.
      return null;
    }
    if (!googleSubject) return null; // Email sign-in uses the mailbox challenge, never a Google result.
    const created = await db.prepare(`
      SELECT a.id AS account_id, a.session_generation AS account_generation
      FROM account_sign_in_emails AS e JOIN accounts AS a ON a.id = e.account_id
      WHERE e.email = ? AND e.google_subject = ? AND a.status = 'active'
    `).bind(email, googleSubject).first();
    return created ? { ...created, email, googleSubject, mandalaSubject } : null;
  }

  // Issue the inert browser marker before leaving Studio. The callback can
  // reconstruct it from its verified OAuth binding without receiving Strict
  // cookies. A delayed response cannot restore a marker lost on switch/logout.
  const applicationMarker = binding => keyedDigest(JSON.stringify(['worker-offer', binding]));

  async function startGoogle(request, requestUrl, selection) {
    assertHttps(requestUrl);
    const access = requestUrl.searchParams.get('access') === '1';
    if ((access && (selection || requestUrl.searchParams.has('share')))
      || !await limit(request, 'google', 20, 10 * 60_000)) return studioReturn(false, [], 'error', access);
    const state = randomToken();
    // Strict auth cookies may be absent on the callback. Bind the browser's
    // non-authorizing selection name to this challenge only, never its URL.
    const binding = access ? `${state}.access` : selection ? `${state}.${selection}` : state;
    const useMandala = env.STUDIO_MANDALA_SIGN_IN_ENABLED === 'true';
    const nonce = useMandala ? MANDALA_FLOW : randomToken();
    const verifier = randomToken();
    const current = now();
    await db.batch([
      db.prepare(`
        DELETE FROM account_google_challenges WHERE state_hash IN (
          SELECT state_hash FROM account_google_challenges WHERE expires_at <= ? LIMIT 64
        )
      `).bind(current),
      db.prepare(`
        INSERT INTO account_google_challenges (state_hash, code_verifier, nonce, expires_at)
        VALUES (?, ?, ?, ?)
      `).bind(await sha256(binding), verifier, nonce, current + GOOGLE_TTL_MS),
    ]);
    await rememberShare(requestUrl, state, current);
    const marker = await applicationMarker(binding);
    const cookies = [oauthCookie(binding, GOOGLE_TTL_MS / 1000), accessProofCookie(marker)];
    if (access) cookies.push(...await createAccessLinks(env, options).begin(request, marker));
    if (useMandala) {
      const authorize = new URL('authorize', MANDALA_PROVIDER);
      // prompt=select_account: mandalacodes.com remembers the last Google
      // account, so without it a second sign-in skips Google's chooser and a
      // wrong account can't be switched. Same choice as the direct path below.
      authorize.search = new URLSearchParams({ state, code_challenge: await sha256(verifier), prompt: 'select_account' });
      return redirect(authorize.href, ...cookies);
    }
    const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorize.search = new URLSearchParams({
      client_id: env.STUDIO_GOOGLE_CLIENT_ID,
      redirect_uri: new URL(GOOGLE_CALLBACK, requestUrl).href,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: await sha256(verifier),
      prompt: 'select_account',
    });
    return redirect(authorize.href, ...cookies);
  }

  // The direct Google twin of the mandala path: the registered keeper of a
  // plate gets their customer account, with the person found through the
  // registry instead of handed over by mandalacodes.com.
  async function createDirectKeeperCustomer(request, { email, googleSubject }) {
    try {
      const mandalaSubject = await personForGoogle(googleSubject);
      return await createKeeperCustomer(request, { email, googleSubject, mandalaSubject });
    } catch {
      return null;
    }
  }

  async function finishMandalaLogin(request, code, verifier, shareHash) {
    const exchanged = await fetchImpl(new URL('exchange', MANDALA_PROVIDER).href, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier }),
    });
    if (!exchanged.ok) return null;
    const identity = await exchanged.json();
    const email = normalizeSignInEmail(identity.email);
    const subject = identity.subject;
    const googleSubject = identity.google_subject;
    const validSubject = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 255;
    if (identity.email_verified !== true || !email || !validSubject(subject)
      || (googleSubject !== null && !validSubject(googleSubject))) return null;
    // Reuse the approved Studio account and bind its stable identity on first
    // sign-in. The provider cannot assign a role or create an account.
    const [linked, login] = await db.batch([
      db.prepare(`
        UPDATE account_sign_in_emails SET mandala_subject = ?, google_subject = COALESCE(google_subject, ?)
        WHERE email = ? AND (mandala_subject IS NULL OR mandala_subject = ?)
          AND (google_subject IS NULL OR google_subject = ?)
          AND EXISTS (SELECT 1 FROM accounts WHERE id = account_id AND status = 'active')
        RETURNING account_id
      `).bind(subject, googleSubject, email, subject, googleSubject),
      db.prepare(`
        SELECT a.id AS account_id, a.session_generation AS account_generation
        FROM account_sign_in_emails AS e JOIN accounts AS a ON a.id = e.account_id
        WHERE e.email = ? AND e.mandala_subject = ? AND a.status = 'active'
      `).bind(email, subject),
    ]);
    // A verified identity with no approved Studio account is a wrong account,
    // not a failed sign-in, so the owner is told to pick another account.
    if (linked.results.length && login.results.length) return { ...login.results[0], email, googleSubject, mandalaSubject: subject };
    // Only a Google-verified identity may start an account from a share link,
    // or because the art registry says they keep a plate an artwork here carries.
    return (shareHash && googleSubject
      && await createShareCustomer(request, { email, googleSubject, mandalaSubject: subject, shareHash }))
      || await createStaffWorker(request, { email, googleSubject, mandalaSubject: subject })
      || await createKeeperCustomer(request, { email, googleSubject, mandalaSubject: subject })
      || { notApproved: true, email, googleSubject, mandalaSubject: subject };
  }

  async function finishGoogle(request, requestUrl, viaMandala, binding) {
    assertHttps(requestUrl);
    const state = requestUrl.searchParams.get('state');
    const code = requestUrl.searchParams.get('code');
    if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !binding
      || !code || code.length > 4096 || requestUrl.searchParams.has('error')) return null;
    const flow = await db.prepare(`
      DELETE FROM account_google_challenges WHERE state_hash = ? AND expires_at > ?
        AND (nonce = ?) = ?
      RETURNING code_verifier, nonce
    `).bind(await sha256(binding.value), now(), MANDALA_FLOW, viaMandala ? 1 : 0).first();
    if (!flow) return null;
    const shareHash = await takeShare(state, now());
    if (viaMandala) return finishMandalaLogin(request, code, flow.code_verifier, shareHash);
    const { email, subject } = await verifyGoogleIdentity({
      requestUrl, env, flow, code, fetchImpl, googleJwks: options.googleJwks, now,
    });
    const [link, login] = await db.batch([
      db.prepare(`
        UPDATE account_sign_in_emails SET google_subject = ?
        WHERE email = ? AND (google_subject IS NULL OR google_subject = ?)
          AND EXISTS (SELECT 1 FROM accounts WHERE id = account_id AND status = 'active')
          AND NOT EXISTS (SELECT 1 FROM account_sign_in_emails WHERE google_subject = ? AND email <> ?)
        RETURNING account_id
      `).bind(subject, email, subject, subject, email),
      db.prepare(`
        SELECT a.id AS account_id, a.session_generation AS account_generation FROM account_sign_in_emails AS e
          JOIN accounts AS a ON a.id = e.account_id
        WHERE e.email = ? AND e.google_subject = ? AND a.status = 'active'
      `).bind(email, subject),
    ]);
    if (link.results.length && login.results.length) {
      await rememberPerson(email, subject);
      return { ...login.results[0], email, googleSubject: subject };
    }
    return (shareHash
      && await createShareCustomer(request, { email, googleSubject: subject, shareHash }))
      || await createStaffWorker(request, { email, googleSubject: subject })
      || await createDirectKeeperCustomer(request, { email, googleSubject: subject })
      || { notApproved: true, email, googleSubject: subject, mandalaSubject: null };
  }

  async function allowApplication(request, email) {
    return await limit(request, 'worker-request', 10, 10 * 60_000)
      && await limitEmail('worker-request-address', email, [['day', 3, 24 * HOUR_MS]]);
  }

  const allowClaim = request => limit(request, 'access-link-claim', 20, 10 * 60_000);
  return { requestEmailCode, consumeEmailCode, startGoogle, finishGoogle, allowApplication, applicationMarker, allowClaim };
}

const PASSWORDLESS_PATHS = new Set(['methods', 'google/start', 'google/callback', 'mandala/callback', 'email/start', 'email/verify']);
const RESET_PROOF_POST = new Set(['login', 'email/start', 'email/verify', 'logout', 'switch', 'remember', 'forget', 'password']);
const RESET_PROOF_GET = new Set(['google/start', 'google/callback', 'mandala/callback']);

async function requestAccess({ request, env }, options, readJson, jsonResponse, errorResponse) {
  if (!['GET', 'POST'].includes(request.method)) {
    return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.');
  }
  if (!accessRequestOrigin(request)) {
    return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.');
  }
  if (request.method === 'POST' && Object.keys(await readJson(request)).length) {
    return errorResponse(400, 'invalid_request', 'No account details are accepted.');
  }
  const token = accessProof(request);
  const access = token && (await signInMethods(env)).google && createAccessRequests(env, options);
  const offer = access && await access.offer(token).catch(() => null);
  if (request.method === 'GET') {
    return jsonResponse(offer ? { canRequest: true, email: offer.email, offerId: offer.id } : { canRequest: false });
  }
  const unavailable = () => errorResponse(409, 'access_request_unavailable', 'Sign in again to request access.');
  if (!offer || offer.id !== request.headers.get('X-Lightweaver-Offer')) return unavailable();
  if (!await createPasswordlessAuth(env, options).allowApplication(request, offer.email)) {
    return errorResponse(429, 'rate_limited', 'Please wait before requesting access again.');
  }
  if (!await access.submit(token, offer.id)) return unavailable();
  return jsonResponse({ requested: true }, 200, [clearAccessProof()]);
}

async function accessLink({ context, options, readJson, jsonResponse, errorResponse, openSession, accountStore }, accept) {
  const { request, env } = context;
  if (request.method !== 'POST') return errorResponse(405, 'method_not_allowed', 'Use a same-origin POST.');
  if (!accessRequestOrigin(request)) return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.');
  const body = await readJson(request);
  if (Object.keys(body).length !== (accept ? 2 : 1) || typeof body.token !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/.test(body.token) || (accept && typeof body.offerId !== 'string')) {
    return errorResponse(400, 'invalid_request', 'Check the invitation.');
  }
  const links = createAccessLinks(env, options);
  if (!links || !accountStore) {
    return errorResponse(503, 'sign_in_unavailable', 'Google sign-in is unavailable.');
  }
  const unavailable = () => errorResponse(409, 'access_link_unavailable', 'This link is no longer available.');
  const changed = () => errorResponse(409, 'account_changed', 'Check the account and verify again.');
  const candidate = await links.inspect(request, body.token);
  if (!candidate) return unavailable();
  if (!(await signInMethods(env)).google) return errorResponse(503, 'sign_in_unavailable', 'Google sign-in is unavailable.');
  const token = readSessionCookie(request);
  // authenticateSession re-reads the live staff registry for staff accounts.
  const current = token && await accountStore.authenticateSession(token, { sessionDetails: true });
  if ((token && !current) || accountChanged(request, current?.identity, true)) return changed();
  if (current && (!current.passwordless || current.identity.role !== 'worker' || current.identity.studioAdmin)) {
    candidate.reason = 'not_eligible';
  }
  if (!accept) {
    return candidate.reason ? jsonResponse({ available: true, recipient: null, reason: candidate.reason })
      : jsonResponse({ available: true, recipient: { email: candidate.proof.email, offerId: candidate.proof.id } });
  }
  if (candidate.reason === 'not_eligible') {
    return errorResponse(403, 'ineligible_account', 'This account cannot accept a Studio Admin link.');
  }
  if (candidate.reason || candidate.proof.id !== body.offerId) return changed();
  if (!await createPasswordlessAuth(env, options).allowClaim(request)) {
    return errorResponse(429, 'rate_limited', 'Please try again later.');
  }
  const granted = await links.accept(candidate);
  if (!granted) return unavailable();
  // The permission is already durable. A session failure must never invite
  // another submission or grant access without native session verification.
  try {
    const { cookies, session } = await openSession(granted, granted.email, candidate.choice, Boolean(token));
    if (session.role === 'worker' && session.studioAdmin === true) {
      return jsonResponse({ accepted: true, session }, 200, cookies);
    }
  } catch {
    // The new Admin can sign in again through the usual provider.
  }
  return jsonResponse({ accepted: true, session: null }, 200, [clearAccessProof()]);
}

export async function handleStudioPasswordless(args) {
  const { context, options, segments, readJson, jsonResponse, errorResponse, openSession, addSelection } = args;
  const path = segments.join('/');
  const { request, env } = context;
  if (path === 'access-link' || path === 'access-link/accept') return accessLink(args, path === 'access-link/accept');
  // Cross-site navigation can omit Strict session cookies. Only the Studio
  // itself may initiate the access flow that reserves a signed-out selection.
  if (path === 'google/start' && new URL(request.url).searchParams.get('access') === '1'
    && !accessRequestOrigin(request)) return errorResponse(403, 'invalid_origin', 'Start from Studio.');
  if (path === 'request-access') return requestAccess(context, options, readJson, jsonResponse, errorResponse);
  // Strict cookies can be absent at a provider callback. Revoke at the start
  // too, including when the chooser is later dismissed or sign-in fails.
  if ((request.method === 'GET' && RESET_PROOF_GET.has(path))
    || (request.method === 'POST' && RESET_PROOF_POST.has(path) && accessRequestOrigin(request))) {
    const token = accessProof(request);
    if (token) {
      // Account changes clear/replace the cookie too. A staged migration must
      // never prevent a sign-out or a new provider selection.
      await createAccessRequests(env, options)?.revoke(token).catch(() => {});
      if (!path.endsWith('/callback')) await createAccessLinks(env, options)?.revoke(token).catch(() => {});
    }
  }
  if (!PASSWORDLESS_PATHS.has(path)) return null;
  const requestUrl = new URL(request.url);
  const requiredMethod = path.startsWith('email/') ? 'POST' : 'GET';
  if (request.method !== requiredMethod) {
    return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.');
  }
  const methods = await signInMethods(env);
  if (path === 'methods') return jsonResponse(methods);
  const viaMandala = path === 'mandala/callback';
  if (viaMandala || path.startsWith('google/')) {
    const starting = path === 'google/start';
    const binding = starting ? null : oauthBinding(request, requestUrl.searchParams.get('state'));
    const access = starting ? requestUrl.searchParams.get('access') === '1' : binding?.access === true;
    const finish = (success, cookies, outcome) => studioReturn(success, cookies, outcome, access);
    if (!methods.google || (viaMandala && env.STUDIO_MANDALA_SIGN_IN_ENABLED !== 'true')) return finish(false);
    try {
      const auth = createPasswordlessAuth(env, options);
      if (starting) {
        const adding = requestUrl.searchParams.get('add') === '1';
        const selection = adding && await addSelection();
        if (adding && !selection) return finish(false);
        return await auth.startGoogle(request, requestUrl, selection);
      }
      const links = access && createAccessLinks(env, options);
      const accessMarker = links && await auth.applicationMarker(binding.value);
      const flow = links && await links.flow(accessMarker);
      if (access && !flow) return finish(false);
      const result = await auth.finishGoogle(request, requestUrl, viaMandala, binding);
      if (!result) {
        if (flow) await links.revoke(accessMarker);
        return finish(false);
      }
      if (result.notApproved) {
        // Do not make existing sign-in depend on a newly staged queue migration.
        const marker = accessMarker || await auth.applicationMarker(binding.value);
        const pending = await createAccessRequests(env, options).issue(result, marker).catch(() => false);
        if (flow) await links.verify(flow, result);
        return finish(false, [], pending ? 'worker-pending' : 'not-approved');
      }
      // A signed-in applicant is verifying the current account. Never choose
      // a different account on their behalf, even if this callback is late.
      if (flow?.session_hash) {
        await links.verify(flow, result);
        return finish(true);
      }
      const { cookies, token } = await openSession(result, result.email, flow?.guest_choice || binding.selection);
      if (flow) await links.verify(flow, result, token);
      return finish(true, cookies);
    } catch {
      return finish(false);
    }
  }
  if (request.headers.get('origin') !== requestUrl.origin) {
    return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.');
  }
  // Even if a pending provider exchange has not written a proof yet, starting
  // or failing another sign-in must retire its browser marker.
  const endOffer = response => {
    if (accessProof(request)) response.headers.append('set-cookie', clearAccessProof());
    return response;
  };
  if (!methods.email) return endOffer(errorResponse(503, 'sign_in_unavailable', 'Email sign-in is unavailable.'));
  const body = await readJson(request);
  const email = normalizeSignInEmail(body.email);
  if (!email) return endOffer(errorResponse(400, 'invalid_email', 'Enter a valid email address.'));
  const auth = createPasswordlessAuth(env, options);
  if (path === 'email/start') {
    // The answer must not wait on anything that depends on the email. An email
    // with no account here reads the art registry first, so awaiting the work
    // would make a known email answer measurably faster than an unknown one.
    // Where the platform can finish work after the answer, all of it runs there.
    const waitUntil = context.waitUntil?.bind(context);
    if (waitUntil) waitUntil(auth.requestEmailCode(request, email).catch(() => {}));
    else await auth.requestEmailCode(request, email);
    return endOffer(jsonResponse({ accepted: true }, 202));
  }
  if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) {
    return endOffer(errorResponse(400, 'invalid_code', 'Enter the six-digit code.'));
  }
  const result = await auth.consumeEmailCode(request, email, body.code);
  if (!result) return endOffer(errorResponse(401, 'invalid_code', 'This code is invalid or has expired.'));
  const { cookies, session } = await openSession(result, email);
  return jsonResponse({ session }, 200, cookies);
}
