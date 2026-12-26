import { PLUG_NOTE_MAX } from '../../../../src/lib/darkPiece.js';
import { cleanResume } from './dailyCheck.js';
import { LibraryValidationError } from './validation.js';

// Places, artworks and who may see them. This file only checks request bodies
// and shapes rows for the answer. Who may do what is decided in the stores.

const RECORD_ID = /^[A-Za-z\d][A-Za-z\d._:-]{0,63}$/;
const CARD_ID = /^lw-[a-f\d]{12}$/;
export const REGISTRY_CODE = /^AR-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const FIRMWARE_VERSION = /^[A-Za-z\d][A-Za-z\d._+-]{0,31}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const ARTWORK_FIELDS = ['name', 'placeId', 'projectId', 'cardId', 'position', 'registryCode', 'cardHostname', 'cardAddress', 'plugNote'];
const REPORT_FIELDS = ['installedRevision', 'firmwareVersion', 'buildNumber', 'hostname', 'address', 'resume'];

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

// Where the piece is plugged in, for the owner to read when it goes dark. Empty clears it.
function plugNote(value) {
  if (value === null) return null;
  if (typeof value !== 'string') fail('The plug note must be text.');
  const text = value.trim();
  if (text.length > PLUG_NOTE_MAX || CONTROL.test(text)) fail(`The plug note takes at most ${PLUG_NOTE_MAX} characters.`);
  return text || null;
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
    ...(body.plugNote === undefined ? {} : { plugNote: plugNote(body.plugNote) }),
    ...whereSeen(body, body.cardId === undefined || body.cardId === null),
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
  if (body.plugNote !== undefined) changes.plugNote = plugNote(body.plugNote);
  Object.assign(changes, whereSeen(body, body.cardId === null));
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

const DNS_LABEL = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
const HOST_SENTENCE = 'The card hostname must be one name ending in .local.';
const ADDRESS_SENTENCE = 'The card address must be a private IPv4 address.';

// Where the card was seen on its own network: a .local name only.
function cardHostname(value) {
  if (typeof value !== 'string') fail(HOST_SENTENCE);
  const host = value.toLowerCase();
  if (!host.endsWith('.local') || host.length > 69 || CONTROL.test(host)
    || !DNS_LABEL.test(host.slice(0, -'.local'.length))) fail(HOST_SENTENCE);
  return host;
}

// A private IPv4 address only: 10/8, 172.16/12, 192.168/16 or 169.254/16.
function cardAddress(value) {
  if (typeof value !== 'string') fail(ADDRESS_SENTENCE);
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) fail(ADDRESS_SENTENCE);
  const octets = match.slice(1).map(part => {
    if (part.length > 1 && part.startsWith('0')) fail(ADDRESS_SENTENCE);
    return Number(part);
  });
  if (octets.some(octet => octet > 255)) fail(ADDRESS_SENTENCE);
  const [a, b, , d] = octets;
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  if (!isPrivate || d === 0 || d === 255) fail(ADDRESS_SENTENCE);
  return octets.join('.');
}

// Where the owner's browser found the card on its own network, sent with a card
// attach. The same validators as a report: a .local name or a private address.
// Without a card there is nothing to remember it for.
function whereSeen(body, noCard) {
  const seen = {};
  if (body.cardHostname !== undefined && body.cardHostname !== null) seen.cardHostname = cardHostname(body.cardHostname);
  if (body.cardAddress !== undefined && body.cardAddress !== null) seen.cardAddress = cardAddress(body.cardAddress);
  if (noCard && Object.keys(seen).length) fail('Say which card was seen where.');
  return seen;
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
  if (body.hostname !== undefined && body.hostname !== null) report.hostname = cardHostname(body.hostname);
  if (body.address !== undefined && body.address !== null) report.address = cardAddress(body.address);
  if (body.resume !== undefined && body.resume !== null) {
    report.resume = cleanResume(body.resume);
    if (!report.resume) fail('The look, brightness and state are not valid.');
  }
  return report;
}

// The body of POST /api/piece/report, from the phone player. The player says
// which version the piece now holds as `revision`.
export function validatePieceReport(body) {
  requireObject(body, 'A report');
  refuseUnknown(body, ['revision', 'firmwareVersion', 'buildNumber', 'hostname', 'address'], 'report');
  if (body.revision === undefined || body.revision === null) fail('The version number is required.');
  return validateArtworkReport({
    installedRevision: body.revision,
    firmwareVersion: body.firmwareVersion,
    buildNumber: body.buildNumber,
    hostname: body.hostname,
    address: body.address,
  });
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

function resumeFromRow(value) {
  try { return value ? cleanResume(JSON.parse(value)) : null; } catch { return null; }
}

// A customer never receives who published a version.
export function publicArtworkFromRow(row, { redactAudit = false, dailyCheck } = {}) {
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
    cardHostname: row.card_hostname ?? null,
    cardAddress: row.card_address ?? null,
    plugNote: row.plug_note ?? null,
    latestRevision: row.latest_revision ?? null,
    // The look, brightness and state a person last left it in, as its card said.
    resume: resumeFromRow(row.resume),
    ...(dailyCheck ? { dailyCheck } : {}),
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

// ---- Scenes of a place ----------------------------------------------------
// A scene is a named snapshot of a place: per piece, which look it plays, how
// bright it is and whether it plays. The server stores it and checks its shape.
// It never talks to a card. Recall happens in a browser near the pieces.

export const SCENES_PER_PLACE = 24;
export const SCENE_PIECES_MAX = 32;
export const SCENE_PAYLOAD_MAX_BYTES = 8 * 1024;
const SCENE_PAYLOAD_FIELDS = ['version', 'pieces', 'playing'];
const SCENE_PIECE_FIELDS = ['artworkId', 'lookId', 'lookName', 'brightness'];

function sceneText(value, label, max) {
  if (typeof value !== 'string') fail(`The ${label} must be text.`);
  const text = value.trim();
  if (!text || text.length > max || CONTROL.test(text)) fail(`The ${label} must be 1 to ${max} characters.`);
  return text;
}

function sceneName(value) {
  if (typeof value !== 'string') fail('The mood name must be text.');
  const text = value.trim();
  if (!text || text.length > 60 || CONTROL.test(text)) fail('The mood name must be 1 to 60 characters.');
  return text;
}

function nullable(value) {
  return value === undefined || value === null;
}

function scenePiece(piece) {
  if (!piece || typeof piece !== 'object' || Array.isArray(piece)) fail('Each piece in a mood must be an object.');
  refuseUnknown(piece, SCENE_PIECE_FIELDS, 'mood piece');
  let brightness = null;
  if (!nullable(piece.brightness)) {
    if (typeof piece.brightness !== 'number' || !Number.isFinite(piece.brightness) || piece.brightness < 0 || piece.brightness > 1) {
      fail('Brightness in a mood must be a number from 0 to 1.');
    }
    brightness = piece.brightness;
  }
  return {
    artworkId: recordId(piece.artworkId, 'artwork'),
    lookId: nullable(piece.lookId) ? null : sceneText(piece.lookId, 'look id', 64),
    lookName: nullable(piece.lookName) ? null : sceneText(piece.lookName, 'look name', 80),
    brightness,
  };
}

export function validateScenePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('A mood needs its pieces.');
  refuseUnknown(payload, SCENE_PAYLOAD_FIELDS, 'mood');
  if (payload.version !== 1) fail('This mood is not a version this library understands.');
  if (!Array.isArray(payload.pieces) || payload.pieces.length < 1 || payload.pieces.length > SCENE_PIECES_MAX) {
    fail(`A mood needs 1 to ${SCENE_PIECES_MAX} pieces.`);
  }
  const pieces = payload.pieces.map(scenePiece);
  if (new Set(pieces.map(piece => piece.artworkId)).size !== pieces.length) fail('A piece can be in a mood only once.');
  if (!nullable(payload.playing) && typeof payload.playing !== 'boolean') fail('Playing in a mood must be true, false or empty.');
  const clean = { version: 1, pieces, playing: nullable(payload.playing) ? null : payload.playing };
  if (new TextEncoder().encode(JSON.stringify(clean)).length > SCENE_PAYLOAD_MAX_BYTES) fail('This mood is too large.');
  return clean;
}

export function validateSceneCreate(body) {
  requireObject(body, 'A mood');
  refuseUnknown(body, ['name', 'payload'], 'mood');
  return { name: sceneName(body.name), payload: validateScenePayload(body.payload) };
}

export function validateSceneChanges(body) {
  requireObject(body, 'A mood change');
  refuseUnknown(body, ['name', 'payload'], 'mood');
  const changes = {};
  if (body.name !== undefined) changes.name = sceneName(body.name);
  if (body.payload !== undefined) changes.payload = validateScenePayload(body.payload);
  if (!Object.keys(changes).length) fail('Say what to change on the mood.');
  return changes;
}

export function sceneNameKey(value) {
  return String(value).trim().toLowerCase();
}

export function publicSceneFromRow(row) {
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  return {
    id: row.id,
    placeId: row.place_id,
    name: row.name,
    payload,
    updatedAt: row.updated_at,
  };
}

// A customer receives only the pieces they can see. A scene with none left is not listed.
export function sceneForViewer(scene, visibleArtworkIds) {
  const pieces = scene.payload.pieces.filter(piece => visibleArtworkIds.has(piece.artworkId));
  return pieces.length ? { ...scene, payload: { ...scene.payload, pieces } } : null;
}

// ---- Which pieces of a place play together --------------------------------
// One list per place, left to right. No list means every piece with a card is
// linked, in the order of `position`. Contract: docs/place-set.md.

export const LINKED_PIECES_MAX = 12;

// The longest payload the table takes (migration 0022).
export const PLACE_LINK_MAX = 2048;
const PLAYING_LOOK_MAX = 80;

function playingEntry(value) {
  requireObject(value, 'What a piece was playing');
  refuseUnknown(value, ['look', 'brightness'], 'piece that was playing');
  if (typeof value.brightness !== 'number' || !(value.brightness >= 0 && value.brightness <= 1)) fail('Brightness must be a number from 0 to 1.');
  return { look: sceneText(value.look, 'look name', PLAYING_LOOK_MAX), brightness: Math.floor(value.brightness * 1000 + 1e-6) / 1000 };
}

function validatePlaying(playing) {
  if (playing === null) return null;
  requireObject(playing, 'What the pieces were playing');
  refuseUnknown(playing, ['all', 'own'], 'list of what was playing');
  requireObject(playing.own, 'The looks of single pieces');
  const own = Object.entries(playing.own);
  if (own.length > LINKED_PIECES_MAX) fail(`At most ${LINKED_PIECES_MAX} pieces can play together.`);
  return {
    all: nullable(playing.all) ? null : playingEntry(playing.all),
    own: Object.fromEntries(own.map(([id, entry]) => [recordId(id, 'artwork'), playingEntry(entry)])),
  };
}

// A save changes one of the two: { linked } or { playing }, never both. So
// remembering what the pieces play cannot reorder or unlink them.
export function validatePlaceLinkBody(body) {
  requireObject(body, 'The list of linked pieces');
  if (body.playing !== undefined && body.linked === undefined) {
    refuseUnknown(body, ['playing'], 'list of what was playing');
    return { playing: validatePlaying(body.playing) };
  }
  refuseUnknown(body, ['linked'], 'list of linked pieces');
  if (!Array.isArray(body.linked)) fail('The linked pieces must be a list.');
  if (body.linked.length > LINKED_PIECES_MAX) fail(`At most ${LINKED_PIECES_MAX} pieces can play together.`);
  const linked = body.linked.map(id => recordId(id, 'artwork'));
  if (new Set(linked).size !== linked.length) fail('A piece can be in the list only once.');
  return { linked };
}

// { linked, playing } as stored. No list means every piece is linked; a place can
// remember what it played before anyone made a list.
function storedLink(payload) {
  if (!payload) return { linked: null, playing: null };
  const { linked, playing } = JSON.parse(payload);
  return { linked: Array.isArray(linked) ? linked : playing === undefined ? [] : null, playing: playing || null };
}
const linkedIds = payload => storedLink(payload).linked;

// The payload after a save of `linked` or of `playing`; the other part stays.
// Looks of pieces that are not linked any more are dropped first. If the rest is
// still too long, single looks go from the end: those pieces then follow the others.
export function nextPlaceLinkPayload({ change, payload, inPlace, visible }) {
  const stored = storedLink(payload);
  const linked = change.linked !== undefined ? change.linked : stored.linked;
  let playing = stored.playing;
  if (change.playing !== undefined) {
    // What someone cannot see stays as it is.
    const hidden = Object.entries(stored.playing?.own || {}).filter(([id]) => inPlace.has(id) && !visible.has(id));
    playing = change.playing && { all: change.playing.all, own: { ...Object.fromEntries(hidden), ...change.playing.own } };
  }
  const own = Object.entries(playing?.own || {}).filter(([id]) => inPlace.has(id) && (!linked || linked.includes(id)));
  const write = () => JSON.stringify({ ...(linked ? { linked } : {}), ...(playing ? { playing: { all: playing.all, own: Object.fromEntries(own) } } : linked ? {} : { playing: null }) });
  while (own.length && write().length > PLACE_LINK_MAX) own.pop();
  return write();
}

// Whether this person may save `linked` over the stored list. inPlace and
// visible are Sets of artwork ids. A customer must see every piece they name and
// every piece already in the list, so nobody reorders or unlinks what they
// cannot see. Ids of pieces that have left the place count for nothing.
// Answers null, or the code to refuse with.
export function placeLinkRefusal({ linked, payload, inPlace, visible, isMaker }) {
  if (isMaker) return linked.every(id => inPlace.has(id)) ? null : 'link_piece_unknown';
  const stored = (linkedIds(payload) || []).filter(id => inPlace.has(id));
  return [...linked, ...stored].every(id => inPlace.has(id) && visible.has(id)) ? null : 'not_found';
}

// What a person receives: only the pieces they can see, null when there is no
// list, and whether a save of theirs would be accepted.
export function publicPlaceLink({ payload, inPlace, visible, isMaker }) {
  const { linked: stored, playing } = storedLink(payload);
  const seen = id => inPlace.has(id) && visible.has(id);
  return {
    linked: stored && stored.filter(seen),
    ...(playing ? { playing: { all: playing.all, own: Object.fromEntries(Object.entries(playing.own).filter(([id]) => seen(id))) } } : {}),
    canChange: !placeLinkRefusal({ linked: [], payload, inPlace, visible, isMaker }),
  };
}
