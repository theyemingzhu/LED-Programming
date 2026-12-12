import { REGISTRY_CODE } from './artworks.js';

// Reads who keeps which plate from the art registry's own database. This file
// only ever SELECTs. The registry is the one record of who keeps a piece, and
// Lightweaver asks it again on every request instead of copying the answer.
//
// Every failure answers "no plates", so a missing binding or a broken query
// can only ever mean less access, never an error page and never more access.

const MAX_SUBJECTS = 20;
const MAX_CODES = 200;

const KEPT_PLATES_SQL = `
  SELECT public_code FROM keeper_pieces
  WHERE keeper_user_id IN (SELECT value FROM json_each(?))
    AND claimed_at IS NOT NULL
    AND released_at IS NULL
    AND plate_status NOT IN ('void', 'superseded')
    AND public_code IS NOT NULL
  LIMIT ${MAX_CODES}
`;

// Returns an async function (subjects) => plate codes, or null when the
// optional REGISTRY_DB binding is not there.
export function createRegistryKeeperReader(env) {
  const db = env?.REGISTRY_DB;
  if (!db || typeof db.prepare !== 'function') return null;
  return async subjects => {
    const people = [...new Set((Array.isArray(subjects) ? subjects : [])
      .filter(value => typeof value === 'string' && value.trim() && value.length <= 255))]
      .slice(0, MAX_SUBJECTS);
    if (!people.length) return [];
    try {
      const { results } = await db.prepare(KEPT_PLATES_SQL).bind(JSON.stringify(people)).all();
      return cleanCodes((results || []).map(row => row?.public_code));
    } catch {
      return [];
    }
  };
}

export function cleanCodes(codes) {
  if (!Array.isArray(codes)) return [];
  return [...new Set(codes.filter(code => typeof code === 'string' && REGISTRY_CODE.test(code)))]
    .slice(0, MAX_CODES);
}

// The reader to use for this request: one the caller injected (tests), else the
// one the REGISTRY_DB binding gives, else none.
export function registryKeeperReader(env, injected) {
  return typeof injected === 'function' ? injected : createRegistryKeeperReader(env);
}

// Never throws and never returns anything but a list of valid codes.
export async function keptPlateCodes(reader, subjects) {
  if (typeof reader !== 'function' || !Array.isArray(subjects) || !subjects.length) return [];
  try {
    return cleanCodes(await reader(subjects));
  } catch {
    return [];
  }
}
