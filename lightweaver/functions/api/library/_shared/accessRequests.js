import {
  hashSessionToken, readSessionCookie, SESSION_COOKIE_NAME,
  serializeSessionCookie, serializeSessionCookieRemoval,
} from './accountAuth.js';

const COOKIE = '__Host-lightweaver_access_proof';
const PROOF_SECONDS = 600;
const PENDING_MS = 14 * 86400_000;
export const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const UNCLAIMED = `NOT EXISTS (
  SELECT 1 FROM account_sign_in_emails AS e
  WHERE e.email = r.email OR e.google_subject = r.google_subject OR e.mandala_subject = r.mandala_subject
)`;
// The outer router checks the identity. Recheck the exact session and Owner in
// the statement that decides the request, even after a concurrent revocation.
export const CURRENT_OWNER = `EXISTS (
  SELECT 1 FROM account_sessions s JOIN accounts a ON a.id = s.account_id
  WHERE s.token_hash = ? AND s.account_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
    AND s.account_generation = a.session_generation AND a.role = 'owner' AND a.status = 'active'
    AND ((s.passwordless_email IS NULL AND a.must_change_password = 0) OR EXISTS (
      SELECT 1 FROM account_sign_in_emails e WHERE e.account_id = a.id AND e.email = s.passwordless_email
    ))
)`;

export function accessProof(request) {
  const matches = (request.headers.get('cookie') || '').split(';')
    .map(part => part.trim()).filter(part => part.startsWith(COOKIE + '='));
  const token = matches.length === 1 && matches[0].slice(COOKIE.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function clearAccessProof() {
  return serializeSessionCookieRemoval().replace(SESSION_COOKIE_NAME, COOKIE);
}

export function accessProofCookie(token) {
  return serializeSessionCookie(token, { maxAgeSeconds: PROOF_SECONDS }).replace(SESSION_COOKIE_NAME, COOKIE);
}

export function accessRequestOrigin(request) {
  const url = new URL(request.url);
  const site = request.headers.get('sec-fetch-site');
  if (url.protocol !== 'https:' || (site && site !== 'same-origin')) return false;
  if (request.headers.has('origin')) return request.headers.get('origin') === url.origin;
  return request.method === 'GET' && site === 'same-origin';
}

// A verified provider result can offer an application. It never authorizes
// a session. Only an explicit, separate Owner decision admits a new Worker.
export function createAccessRequests(env, options = {}) {
  const db = env?.PROJECTS_DB;
  if (!db || env.STUDIO_PASSWORDLESS_AUTH_ENABLED !== 'true') return null;
  const now = options.now || Date.now;
  const prune = current => db.prepare('DELETE FROM studio_access_requests WHERE expires_at <= ?').bind(current);

  async function issue({ email, googleSubject, mandalaSubject }, token) {
    const current = now();
    const digest = await hashSessionToken(token);
    // A fresh verification supersedes an unsubmitted proof. Never replace a
    // pending request, and invalidate it if the verified binding has changed.
    const [, , , status] = await db.batch([
      prune(current),
      db.prepare(`
        DELETE FROM studio_access_requests
        WHERE (email = ? OR google_subject = ? OR mandala_subject = ?)
          AND (requested_at IS NULL OR email <> ? OR google_subject IS NOT ? OR mandala_subject IS NOT ?)
      `).bind(email, googleSubject, mandalaSubject, email, googleSubject, mandalaSubject),
      db.prepare(`
        INSERT OR IGNORE INTO studio_access_requests
          (id, email, google_subject, mandala_subject, proof_hash, expires_at)
        SELECT ?, r.email, r.google_subject, r.mandala_subject, ?, ?
        FROM (SELECT ? AS email, ? AS google_subject, ? AS mandala_subject) AS r
        WHERE ${UNCLAIMED} AND (SELECT COUNT(*) FROM studio_access_requests) < 256
      `).bind(crypto.randomUUID(), digest, current + PROOF_SECONDS * 1000, email, googleSubject, mandalaSubject),
      db.prepare(`
        SELECT 1 AS pending FROM studio_access_requests r
        WHERE r.email = ? AND r.google_subject IS ? AND r.mandala_subject IS ?
          AND r.requested_at IS NOT NULL AND r.expires_at > ? AND ${UNCLAIMED}
      `).bind(email, googleSubject, mandalaSubject, current),
    ]);
    return status.results.length > 0;
  }

  async function revoke(token) {
    await db.prepare('DELETE FROM studio_access_requests WHERE proof_hash = ? AND requested_at IS NULL')
      .bind(await hashSessionToken(token)).run();
  }

  async function offer(token) {
    if (!token) return null;
    return db.prepare(`
      SELECT id, email FROM studio_access_requests r
      WHERE proof_hash = ? AND requested_at IS NULL AND expires_at > ? AND ${UNCLAIMED}
    `).bind(await hashSessionToken(token), now()).first();
  }

  async function submit(token, offerId) {
    const current = now();
    // Rotate the public ID so an offer seen in a tab is never a review ID.
    return db.prepare(`
      UPDATE studio_access_requests AS r
      SET id = ?, proof_hash = NULL, requested_at = ?, expires_at = ?
      WHERE id = ? AND proof_hash = ? AND requested_at IS NULL AND expires_at > ? AND ${UNCLAIMED}
      RETURNING id
    `).bind(crypto.randomUUID(), current, current + PENDING_MS, offerId, await hashSessionToken(token), current).first();
  }

  async function review(request, identity, id, action) {
    const token = readSessionCookie(request);
    if (!token) return null;
    const current = now();
    const date = new Date(current).toISOString();
    const owner = [await hashSessionToken(token), identity.accountId, date];
    if (!id) {
      const [, pending] = await db.batch([
        prune(current),
        db.prepare(`
          SELECT id, email, requested_at FROM studio_access_requests r
          WHERE requested_at IS NOT NULL AND expires_at > ? AND ${UNCLAIMED} AND ${CURRENT_OWNER}
          ORDER BY requested_at, id
        `).bind(current, ...owner),
      ]);
      return { requests: pending.results.map(row => ({
        id: row.id, email: row.email, createdAt: new Date(row.requested_at).toISOString(),
      })) };
    }
    if (!REQUEST_ID.test(id)) return null;
    if (action === 'decline') {
      const row = await db.prepare(`
        DELETE FROM studio_access_requests WHERE id = ? AND requested_at IS NOT NULL
          AND expires_at > ? AND ${CURRENT_OWNER} RETURNING id
      `).bind(id, current, ...owner).first();
      return row ? { declined: true } : null;
    }
    if (action !== 'approve') return null;
    // A D1 batch runs as one transaction. The second and third statements
    // depend on this new account ID. They cannot edit an existing account.
    const accountId = crypto.randomUUID();
    const username = 'worker-' + accountId.slice(0, 13);
    const [, , removed] = await db.batch([
      db.prepare(`
        INSERT INTO accounts (id, username, normalized_username, display_name, role, status,
          password_hash, must_change_password, created_at, updated_at)
        SELECT ?, ?, ?, substr(r.email, 1, min(80, instr(r.email, '@') - 1)),
          'worker', 'active', 'passwordless', 0, ?, ?
        FROM studio_access_requests r
        WHERE r.id = ? AND r.requested_at IS NOT NULL AND r.expires_at > ?
          AND ${UNCLAIMED} AND ${CURRENT_OWNER}
      `).bind(accountId, username, username, date, date, id, current, ...owner),
      db.prepare(`
        INSERT INTO account_sign_in_emails (email, account_id, google_subject, mandala_subject)
        SELECT email, ?, google_subject, mandala_subject FROM studio_access_requests
        WHERE id = ? AND EXISTS (SELECT 1 FROM accounts WHERE id = ?)
      `).bind(accountId, id, accountId),
      db.prepare(`
        DELETE FROM studio_access_requests WHERE id = ?
          AND EXISTS (SELECT 1 FROM account_sign_in_emails WHERE account_id = ?)
        RETURNING id
      `).bind(id, accountId),
    ]);
    return removed.results.length ? { approved: true } : null;
  }

  return { issue, revoke, offer, submit, review };
}
