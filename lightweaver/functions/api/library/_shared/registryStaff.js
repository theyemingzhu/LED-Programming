// Reads the art site's staff list. SELECT only, one table, and every failure
// answers "not listed", so a missing binding, a missing table or an outage can
// only ever mean less access, never an error page and never more access.
//
// The list is the one record of who is staff. Lightweaver marks the account it
// made for a listed person and asks this list again on every request instead of
// copying the answer (THINKING.md, 2026-12-12 and 2026-12-15).

const STAFF_SQL = `
  SELECT role FROM staff_members WHERE email = ? AND removed_at IS NULL LIMIT 1
`;

const LISTED_ROLES = new Set(['admin', 'worker']);

function cleanEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email && email.length <= 254 ? email : null;
}

// Returns an async function (email) => 'admin' | 'worker' | null, or null when
// the optional REGISTRY_DB binding is not there.
export function createRegistryStaffReader(env) {
  const db = env?.REGISTRY_DB;
  if (!db || typeof db.prepare !== 'function') return null;
  return async email => {
    const address = cleanEmail(email);
    if (!address) return null;
    try {
      const row = await db.prepare(STAFF_SQL).bind(address).first();
      return LISTED_ROLES.has(row?.role) ? row.role : null;
    } catch {
      return null;
    }
  };
}

// The reader to use: one the caller injected (tests), else the one the
// REGISTRY_DB binding gives, else none.
export function registryStaffReader(env, injected) {
  return typeof injected === 'function' ? injected : createRegistryStaffReader(env);
}

// Never throws. True only while the reader says this email is on the list.
export async function isStaffListed(reader, email) {
  if (typeof reader !== 'function') return false;
  try {
    return LISTED_ROLES.has(await reader(cleanEmail(email)));
  } catch {
    return false;
  }
}
