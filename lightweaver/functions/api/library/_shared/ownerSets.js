import { normalizeOwnerSet, normalizeResume } from '../../../../src/lib/ownerSetShape.js';
import { LibraryValidationError } from './validation.js';

// The owner set of a piece (docs/owner-looks.md). It is checked with the same
// function the screens use. The set has no field for strips, wiring or layout,
// so nothing saved here can reach the maker's project.

export const OWNER_SET_BODY_MAX = 49152;

export function validateOwnerSetBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !body.set || typeof body.set !== 'object' || Array.isArray(body.set)) {
    throw new LibraryValidationError('invalid_request', 'The looks could not be read.');
  }
  if (!Number.isSafeInteger(body.baseVersion) || body.baseVersion < 0) {
    throw new LibraryValidationError('invalid_request', 'Say which version these looks were changed from.');
  }
  // The rest of a set is cleaned field by field. This one is played by itself later, so it is right or refused.
  if (body.set.resume !== undefined && body.set.resume !== null && !normalizeResume(body.set.resume)) {
    throw new LibraryValidationError('invalid_request', 'What the piece was playing could not be read.');
  }
  return { set: normalizeOwnerSet(body.set), baseVersion: body.baseVersion };
}

export function publicOwnerSet(row) {
  let set = null;
  try { set = JSON.parse(row?.owner_set || 'null'); } catch { /* unreadable reads as nothing changed */ }
  return { set: normalizeOwnerSet(set), version: Number(row?.version) || 0, updatedAt: row?.updated_at || null };
}
