import {
  createSessionCredential, guestSelection, guestSelectionCookie, hashSessionToken, readSessionCookie,
} from './accountAuth.js';
import { accessProof, CURRENT_OWNER, REQUEST_ID, UNCLAIMED } from './accessRequests.js';
import { isStaffListed, registryStaffReader } from './registryStaff.js';

const DAY = 86_400_000;
const MAX_ACTIVE = 10;
const ISO = ms => new Date(ms).toISOString();
const ISSUER = `EXISTS (
  SELECT 1 FROM accounts issuer WHERE issuer.id = l.issuer_id
    AND issuer.role = 'owner' AND issuer.status = 'active'
    AND issuer.session_generation = l.issuer_generation
    AND (l.issuer_email IS NULL OR EXISTS (
      SELECT 1 FROM account_sign_in_emails e WHERE e.account_id = issuer.id AND e.email = l.issuer_email
    ))
)`;
const LIVE = `l.token_hash = ? AND l.expires_at > ? AND ${ISSUER}`;

// Re-evaluate the exact provider identity and either the exact unclaimed
// request or the exact live passwordless session at the point of use.
const ELIGIBLE = `p.google_subject IS NOT NULL AND (
  (p.session_hash IS NULL AND p.guest_choice = ? AND p.account_id IS NULL AND EXISTS (
    SELECT 1 FROM studio_access_requests r
    WHERE r.id = p.request_id AND r.expires_at > ? AND r.email = p.email
      AND r.google_subject = p.google_subject AND r.mandala_subject IS p.mandala_subject
      AND (r.proof_hash = p.proof_hash OR r.requested_at IS NOT NULL) AND ${UNCLAIMED}
  )) OR
  (p.session_hash = ? AND EXISTS (
    SELECT 1 FROM account_sessions s
    JOIN accounts a ON a.id = s.account_id
    JOIN account_sign_in_emails e ON e.account_id = a.id
    WHERE a.id = p.account_id AND a.role = 'worker' AND a.studio_admin = 0 AND a.status = 'active'
      AND a.session_generation = p.account_generation AND s.account_generation = a.session_generation
      AND s.token_hash = p.session_hash AND s.revoked_at IS NULL AND s.expires_at > ?
      AND s.passwordless_email = p.email AND e.email = p.email AND e.google_subject = p.google_subject
      AND e.mandala_subject IS p.mandala_subject
  ))
)`;
const sessionHash = async request => {
  const token = readSessionCookie(request);
  return token ? hashSessionToken(token) : null;
};
const publicLink = row => ({
  id: row.id, createdAt: ISO(row.created_at), expiresAt: ISO(row.expires_at),
  ...(row.claimed_at === null ? {} : { claimedAt: ISO(row.claimed_at), email: row.claimed_email }),
});

export function createAccessLinks(env, options = {}) {
  const db = env?.PROJECTS_DB;
  if (!db || env.STUDIO_PASSWORDLESS_AUTH_ENABLED !== 'true') return null;
  const now = options.now || Date.now;
  const owner = async (request, identity, current) => [await sessionHash(request), identity.accountId, ISO(current)];
  const prune = current => db.prepare(`
    DELETE FROM studio_access_links AS l WHERE
      (claimed_at IS NULL AND (expires_at <= ? OR NOT ${ISSUER}))
      OR claimed_at <= ? OR id IN (
        SELECT id FROM studio_access_links WHERE claimed_at IS NOT NULL
        ORDER BY claimed_at DESC, rowid DESC LIMIT -1 OFFSET 10
      )
  `).bind(current, current - 7 * DAY);

  async function list(request, identity) {
    const current = now();
    const [, rows] = await db.batch([
      prune(current),
      db.prepare(`
        SELECT id, created_at, expires_at, claimed_at, claimed_email
        FROM studio_access_links WHERE ${CURRENT_OWNER}
        ORDER BY claimed_at IS NOT NULL, claimed_at DESC, created_at DESC, rowid DESC
      `).bind(...await owner(request, identity, current)),
    ]);
    return { links: rows.results.map(publicLink) };
  }

  async function issue(request, identity) {
    const current = now();
    const { token, digest } = await createSessionCredential();
    const actor = await owner(request, identity, current);
    const [, checked, insert] = await db.batch([
      prune(current),
      db.prepare(`SELECT 1 WHERE ${CURRENT_OWNER}`).bind(...actor),
      db.prepare(`
        INSERT INTO studio_access_links (id, token_hash, issuer_id, issuer_generation, issuer_email, created_at, expires_at)
        SELECT ?, ?, id, session_generation, (SELECT passwordless_email FROM account_sessions WHERE token_hash = ?),
          ?, ? FROM accounts WHERE id = ? AND ${CURRENT_OWNER}
          AND (SELECT COUNT(*) FROM studio_access_links WHERE claimed_at IS NULL) < ?
        RETURNING id, created_at, expires_at, claimed_at
      `).bind(crypto.randomUUID(), digest, actor[0], current, current + DAY, identity.accountId, ...actor, MAX_ACTIVE),
    ]);
    if (!checked.results.length) return { changed: true };
    return insert.results.length ? { link: publicLink(insert.results[0]), token } : null;
  }

  async function cancel(request, identity, id) {
    if (!REQUEST_ID.test(id)) return null;
    const current = now();
    return db.prepare(`
      DELETE FROM studio_access_links WHERE id = ? AND claimed_at IS NULL AND expires_at > ?
        AND ${CURRENT_OWNER} RETURNING id
    `).bind(id, current, ...await owner(request, identity, current)).first();
  }

  // The sole input at provider start is the request for an access flow.
  // No invitation goes to the provider or into an OAuth return URL.
  async function begin(request, marker) {
    const current = now();
    const active = await sessionHash(request);
    const choice = active ? null : crypto.randomUUID().replaceAll('-', '');
    const [, added] = await db.batch([
      db.prepare('DELETE FROM studio_access_link_proofs WHERE expires_at <= ?').bind(current),
      db.prepare(`
        INSERT INTO studio_access_link_proofs (id, proof_hash, expires_at, guest_choice, session_hash)
        SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM studio_access_link_proofs) < 256
        RETURNING id
      `).bind(crypto.randomUUID(), await hashSessionToken(marker), current + 600_000, choice, active),
    ]);
    if (!added.results.length) throw new Error('Cannot start another invitation.');
    return choice ? [guestSelectionCookie(choice)] : [];
  }

  async function flow(marker) {
    return db.prepare(`
      SELECT id, guest_choice, session_hash FROM studio_access_link_proofs
      WHERE proof_hash = ? AND expires_at > ? AND email IS NULL
    `).bind(await hashSessionToken(marker), now()).first();
  }

  async function revoke(marker) {
    await db.prepare('DELETE FROM studio_access_link_proofs WHERE proof_hash = ?')
      .bind(await hashSessionToken(marker)).run();
  }

  async function verify(proof, result, newSession) {
    const { email, googleSubject, mandalaSubject = null, account_id = null, account_generation = null } = result;
    const tokenHash = newSession ? await hashSessionToken(newSession) : proof.session_hash;
    await db.prepare(`
      UPDATE studio_access_link_proofs SET email = ?, google_subject = ?,
        mandala_subject = COALESCE(?, (SELECT mandala_subject FROM account_sign_in_emails WHERE account_id = ?)),
        session_hash = ?, account_id = ?, account_generation = ?, request_id = (
          SELECT r.id FROM studio_access_requests r WHERE r.email = ?
            AND r.google_subject = ? AND r.mandala_subject IS ? AND ${UNCLAIMED}
        )
      WHERE id = ? AND email IS NULL AND expires_at > ?
    `).bind(email, googleSubject || null, mandalaSubject, account_id, tokenHash, account_id, account_generation,
      email, googleSubject || null, mandalaSubject, proof.id, now()).run();
  }

  async function inspect(request, token) {
    const current = now();
    const digest = await hashSessionToken(token);
    const link = await db.prepare(`
      SELECT a.staff_list_email FROM studio_access_links l JOIN accounts a ON a.id = l.issuer_id WHERE ${LIVE}
    `)
      .bind(digest, current).first();
    if (!link) return null;
    const issuerStaff = link.staff_list_email;
    if (issuerStaff && !await isStaffListed(registryStaffReader(env, options.staffList), issuerStaff)) return null;
    const marker = accessProof(request);
    if (!marker) return { reason: 'verify_google' };
    const active = await sessionHash(request);
    const choice = guestSelection(request);
    const proof = await db.prepare(`
      SELECT p.*, ${ELIGIBLE} AS eligible FROM studio_access_link_proofs p
      WHERE p.proof_hash = ? AND p.expires_at > ?
    `).bind(choice, current, active, ISO(current), await hashSessionToken(marker), current).first();
    if (!proof?.email) return { reason: 'verify_google' };
    if (proof.session_hash !== active || (!active && proof.guest_choice !== choice)) return { reason: 'account_changed' };
    if (!proof.eligible) return { reason: 'not_eligible' };
    return { digest, proof, active, choice, issuerStaff };
  }

  async function accept({ digest, proof, active, choice, issuerStaff }) {
    const current = now();
    const date = ISO(current);
    const claimId = crypto.randomUUID();
    const id = proof.account_id || crypto.randomUUID();
    const username = 'worker-' + id.slice(0, 13);
    // All mutations run in one D1 transaction. A unique claim ID, never the
    // public link ID or a timestamp, gates every subsequent statement. The
    // loser of a simultaneous claim, cancellation or revocation changes nothing.
    const won = 'EXISTS (SELECT 1 FROM studio_access_links WHERE claim_id = ?)';
    const [result] = await db.batch([
      db.prepare(`
        UPDATE studio_access_links AS l SET token_hash = NULL, claim_id = ?, claimed_at = ?, claimed_email = ?
        WHERE ${LIVE}
        AND EXISTS (SELECT 1 FROM accounts WHERE id = l.issuer_id AND staff_list_email IS ?)
        AND EXISTS (
          SELECT 1 FROM studio_access_link_proofs p
          WHERE p.id = ? AND p.proof_hash = ? AND p.expires_at > ? AND ${ELIGIBLE}
        ) RETURNING id
      `).bind(claimId, current, proof.email, digest, current, issuerStaff, proof.id, proof.proof_hash, current,
        choice, current, active, date),
      ...(proof.account_id ? [
        db.prepare(`
          UPDATE accounts SET studio_admin = 1, session_generation = session_generation + 1, updated_at = ?
          WHERE id = ? AND ${won}
        `).bind(date, id, claimId),
        db.prepare(`
          UPDATE account_sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL AND ${won}
        `).bind(date, id, claimId),
      ] : [
        db.prepare(`
          INSERT INTO accounts (id, username, normalized_username, display_name, role, status,
            password_hash, must_change_password, studio_admin, created_at, updated_at)
          SELECT ?, ?, ?, ?, 'worker', 'active', 'passwordless', 0, 1, ?, ? WHERE ${won}
        `).bind(id, username, username, proof.email.split('@')[0], date, date, claimId),
        db.prepare(`
          INSERT INTO account_sign_in_emails (email, account_id, google_subject, mandala_subject)
          SELECT ?, ?, ?, ? WHERE ${won}
        `).bind(proof.email, id, proof.google_subject, proof.mandala_subject, claimId),
        db.prepare(`DELETE FROM studio_access_requests WHERE id = ? AND ${won}`).bind(proof.request_id, claimId),
      ]),
      db.prepare(`DELETE FROM studio_access_link_proofs WHERE id = ? AND ${won}`).bind(proof.id, claimId),
    ]);
    if (!result.results.length) return null;
    return { account_id: id, account_generation: proof.account_id ? proof.account_generation + 1 : 0, email: proof.email };
  }

  return { list, issue, cancel, begin, flow, revoke, verify, inspect, accept };
}
