import { LibraryValidationError } from './validation.js';

// Places, artworks and who may see them. This file only checks request bodies
// and shapes rows for the answer. Who may do what is decided in the stores.

const RECORD_ID = /^[A-Za-z\d][A-Za-z\d._:-]{0,63}$/;
const CARD_ID = /^lw-[a-f\d]{12}$/;
export const REGISTRY_CODE = /^AR-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const FIRMWARE_VERSION = /^[A-Za-z\d][A-Za-z\d._+-]{0,31}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const ARTWORK_FIELDS = ['name', 'placeId', 'projectId', 'cardId', 'position', 'registryCode'];
const REPORT_FIELDS = ['installedRevision', 'firmwareVersion', 'buildNumber'];

function fail(message) {
  throw new LibraryValidationError('invalid_request', message);
}

function requireObject(body, label) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(`${label} is required.`);
}

function refuseUnknown(body, allowed, label) {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) fail(`The ${label} has a field that is not supported.`);
  }
}

function name(value, label) {
  if (typeof value !== 'string') fail(`The ${label} name must be text.`);
  const text = value.trim();
  if (!text || text.length > 80 || CONTROL.test(text)) fail(`The ${label} name must be 1 to 80 characters.`);
  return text;
}

function recordId(value, label) {
  if (typeof value !== 'string' || !RECORD_ID.test(value)) fail(`A valid ${label} id is required.`);
  return value;
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) fail(`The ${label} must be a positive whole number.`);
  return value;
}

function position(value) {
  if (!Number.isInteger(value) || value < 0 || value > 999) fail('The position must be a whole number from 0 to 999.');
  return value;
}

function cardId(value) {
  if (typeof value !== 'string' || !CARD_ID.test(value)) fail('A valid card id is required.');
  return value;
}

function registryCode(value) {
  if (typeof value !== 'string' || !REGISTRY_CODE.test(value)) {
    fail('The plate code must look like AR-7K2M9QXP.');
  }
  return value;
}

export function validatePlaceBody(body) {
  requireObject(body, 'A place');
  refuseUnknown(body, ['name'], 'place');
  return { name: name(body.name, 'place') };
}

export function validateArtworkCreate(body) {
  requireObject(body, 'An artwork');
  refuseUnknown(body, ARTWORK_FIELDS, 'artwork');
  return {
    name: name(body.name, 'artwork'),
    placeId: recordId(body.placeId, 'place'),
    projectId: recordId(body.projectId, 'project'),
    cardId: body.cardId === undefined || body.cardId === null ? null : cardId(body.cardId),
    position: body.position === undefined ? 0 : position(body.position),
    registryCode: body.registryCode === undefined || body.registryCode === null ? null : registryCode(body.registryCode),
  };
}

// Only the fields that were sent come back. cardId null clears the card.
export function validateArtworkChanges(body) {
  requireObject(body, 'An artwork change');
  refuseUnknown(body, ARTWORK_FIELDS, 'artwork');
  const changes = {};
  if (body.name !== undefined) changes.name = name(body.name, 'artwork');
  if (body.placeId !== undefined) changes.placeId = recordId(body.placeId, 'place');
  if (body.projectId !== undefined) changes.projectId = recordId(body.projectId, 'project');
  if (body.cardId !== undefined) changes.cardId = body.cardId === null ? null : cardId(body.cardId);
  if (body.position !== undefined) changes.position = position(body.position);
  if (body.registryCode !== undefined) changes.registryCode = body.registryCode === null ? null : registryCode(body.registryCode);
  if (!Object.keys(changes).length) fail('Say what to change on the artwork.');
  return changes;
}

const LIGHT_COLOR = /^#[0-9a-f]{6}$/;

// The optional summary of the light the card plays first, sent with a version
// so the art site can show it: a plain name and up to six colours
// (none when the look has no palette of its own, such as a recording).
export function validateLight(light) {
  if (!light || typeof light !== 'object' || Array.isArray(light)) fail('The light must have a name and colours.');
  refuseUnknown(light, ['name', 'colors'], 'light');
  if (typeof light.name !== 'string') fail('The light name must be text.');
  const lightName = light.name.trim();
  if (!lightName || lightName.length > 80 || CONTROL.test(lightName)) fail('The light name must be 1 to 80 characters.');
  if (!Array.isArray(light.colors) || light.colors.length > 6) {
    fail('The light takes at most 6 colours.');
  }
  const colors = light.colors.map(color => (typeof color === 'string' ? color.toLowerCase() : ''));
  if (!colors.every(color => LIGHT_COLOR.test(color))) fail('Each light colour must look like #rrggbb.');
  return { name: lightName, colors };
}

export function validatePublishBody(body) {
  requireObject(body, 'A version');
  refuseUnknown(body, ['revision', 'light'], 'version');
  const parsed = { revision: positiveInteger(body.revision, 'version number') };
  if (body.light !== undefined && body.light !== null) parsed.light = validateLight(body.light);
  return parsed;
}

// Every field is optional. A report with none of them still counts as "seen".
export function validateArtworkReport(body) {
  requireObject(body, 'A report');
  refuseUnknown(body, REPORT_FIELDS, 'report');
  const report = {};
  if (body.installedRevision !== undefined && body.installedRevision !== null) {
    report.installedRevision = positiveInteger(body.installedRevision, 'installed version');
  }
  if (body.firmwareVersion !== undefined && body.firmwareVersion !== null) {
    if (typeof body.firmwareVersion !== 'string' || !FIRMWARE_VERSION.test(body.firmwareVersion)) {
      fail('The firmware version is not valid.');
    }
    report.firmwareVersion = body.firmwareVersion;
  }
  if (body.buildNumber !== undefined && body.buildNumber !== null) {
    report.buildNumber = positiveInteger(body.buildNumber, 'build number');
  }
  return report;
}

// Exactly one of placeId or artworkId.
export function validateArtworkGrantBody(body) {
  requireObject(body, 'A grant');
  refuseUnknown(body, ['placeId', 'artworkId'], 'grant');
  const hasPlace = body.placeId !== undefined;
  const hasArtwork = body.artworkId !== undefined;
  if (hasPlace === hasArtwork) fail('Name either a place or an artwork.');
  return hasPlace
    ? { placeId: recordId(body.placeId, 'place'), artworkId: null }
    : { placeId: null, artworkId: recordId(body.artworkId, 'artwork') };
}

export function validateRecordId(value, label) {
  return recordId(value, label);
}

export function publicPlaceFromRow(row) {
  return { id: row.id, name: row.name };
}

// A customer never receives who published a version.
export function publicArtworkFromRow(row, { redactAudit = false } = {}) {
  const artwork = {
    id: row.id,
    name: row.name,
    placeId: row.place_id,
    position: row.position ?? 0,
    projectId: row.project_id,
    projectTitle: row.project_title ?? null,
    cardId: row.card_id ?? null,
    registryCode: row.registry_code ?? null,
    publishedRevision: row.published_revision ?? null,
    publishedAt: row.published_at ?? null,
    installedRevision: row.installed_revision ?? null,
    installedAt: row.installed_at ?? null,
    firmwareVersion: row.firmware_version ?? null,
    buildNumber: row.build_number ?? null,
    seenAt: row.seen_at ?? null,
    latestRevision: row.latest_revision ?? null,
  };
  if (!redactAudit) artwork.publishedBy = row.published_by ?? null;
  return artwork;
}

export function publicArtworkGrantFromRow(row) {
  return {
    id: row.id,
    placeId: row.place_id ?? null,
    artworkId: row.artwork_id ?? null,
    createdAt: row.created_at,
  };
}

// Artworks in a place read left to right: position, then name.
export function compareArtworks(left, right) {
  if (left.placeId !== right.placeId) return left.placeId < right.placeId ? -1 : 1;
  if (left.position !== right.position) return left.position - right.position;
  return compareByName(left, right);
}

export function compareByName(left, right) {
  const a = left.name.toLowerCase();
  const b = right.name.toLowerCase();
  if (a !== b) return a < b ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
