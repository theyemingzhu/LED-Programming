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

// Which shared person does a Google identity belong to? The registry's sign-in
// database (Better Auth) stores each Google sign-in as an account row whose
// accountId is the Google subject. Google's subject is the same across every
// OAuth app of one person, so no pairwise id is needed. SELECT only; any
// failure answers null, which only ever means "no person found".
const PERSON_BY_GOOGLE_SQL = `
  SELECT userId FROM account WHERE providerId = 'google' AND accountId = ? LIMIT 1
`;

// Returns an async function (googleSubject) => person id or null, or null when
// the optional REGISTRY_DB binding is not there.
export function createRegistryPersonReader(env) {
  const db = env?.REGISTRY_DB;
  if (!db || typeof db.prepare !== 'function') return null;
  return async googleSubject => {
    if (typeof googleSubject !== 'string' || !googleSubject.trim() || googleSubject.length > 255) return null;
    try {
      const row = await db.prepare(PERSON_BY_GOOGLE_SQL).bind(googleSubject).first();
      return cleanPersonId(row?.userId);
    } catch {
      return null;
    }
  };
}

export function cleanPersonId(value) {
  return typeof value === 'string' && value.trim() && value.length <= 255 ? value : null;
}

export function registryPersonReader(env, injected) {
  return typeof injected === 'function' ? injected : createRegistryPersonReader(env);
}

// Never throws and never returns anything but a valid person id or null.
export async function personIdForGoogle(reader, googleSubject) {
  if (typeof reader !== 'function') return null;
  try {
    return cleanPersonId(await reader(googleSubject));
  } catch {
    return null;
  }
}

// Which shared person owns a mailbox? Only an email the registry's own sign-in
// has verified counts, so a code sent to that mailbox proves the same thing the
// art site's own email sign-in proves. SELECT only; any failure answers null.
const PERSON_BY_EMAIL_SQL = `
  SELECT id FROM user WHERE lower(email) = ? AND emailVerified = 1 LIMIT 1
`;

// Returns an async function (email) => person id or null, or null when the
// optional REGISTRY_DB binding is not there.
export function createRegistryEmailPersonReader(env) {
  const db = env?.REGISTRY_DB;
  if (!db || typeof db.prepare !== 'function') return null;
  return async email => {
    if (typeof email !== 'string' || !email.trim() || email.length > 254) return null;
    try {
      const row = await db.prepare(PERSON_BY_EMAIL_SQL).bind(email.toLowerCase()).first();
      return cleanPersonId(row?.id);
    } catch {
      return null;
    }
  };
}

export function registryEmailPersonReader(env, injected) {
  return typeof injected === 'function' ? injected : createRegistryEmailPersonReader(env);
}

// Never throws and never returns anything but a valid person id or null.
export async function personIdForEmail(reader, email) {
  if (typeof reader !== 'function') return null;
  try {
    return cleanPersonId(await reader(email));
  } catch {
    return null;
  }
}
