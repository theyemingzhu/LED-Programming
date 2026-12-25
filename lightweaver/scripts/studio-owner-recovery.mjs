// The way back in when no owner can sign in to Studio.
//
// Prints the database statements that make one email address an owner. It never
// connects to anything. A person pastes the statements into the D1 console of
// the project database (Cloudflare dashboard), then signs in to Studio with
// that address. docs/recovery.md
//
//   node scripts/studio-owner-recovery.mjs --email you@example.com --name "Your Name"
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeSignInEmail } from '../functions/api/library/_shared/accountStore.js';

const text = value => `'${value.replaceAll("'", "''")}'`;

export function ownerRecoverySql({ email: rawEmail, name = 'Owner', id = randomUUID(), now = new Date().toISOString() }) {
  const email = normalizeSignInEmail(rawEmail);
  const displayName = String(name).trim();
  if (!email) throw new Error('Give a valid email address: --email you@example.com');
  if (!displayName || [...displayName].length > 80 || /[\u0000-\u001f;]/.test(displayName)) {
    throw new Error('Give a name of 1 to 80 characters, without a semicolon: --name "Your Name"');
  }
  const username = `owner-${id.slice(0, 13)}`;
  const known = `(SELECT account_id FROM account_sign_in_emails WHERE email = ${text(email)})`;
  return [
    // An address that already has an account keeps it and becomes an active owner.
    `UPDATE accounts SET role = 'owner', studio_admin = 0, status = 'active', staff_list_email = NULL, session_generation = session_generation + 1, updated_at = ${text(now)} WHERE id = ${known}`,
    `INSERT INTO accounts (id, username, normalized_username, display_name, role, status, password_hash, must_change_password, created_at, updated_at) SELECT ${text(id)}, ${text(username)}, ${text(username)}, ${text(displayName)}, 'owner', 'active', 'passwordless', 0, ${text(now)}, ${text(now)} WHERE NOT EXISTS ${known}`,
    `INSERT INTO account_sign_in_emails (email, account_id) SELECT ${text(email)}, ${text(id)} WHERE NOT EXISTS ${known}`,
  ].map(statement => `${statement};`);
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  const option = name => {
    const index = process.argv.indexOf(`--${name}`);
    return index > 0 ? process.argv[index + 1] : undefined;
  };
  try {
    console.log(ownerRecoverySql({ email: option('email'), name: option('name') }).join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
