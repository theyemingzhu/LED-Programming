// A piece carries on where it left off, whatever card it is on. The library keeps
// what the piece was last told to play (`resume` in its owner set). After a project
// was written to a card, the remembered look, brightness and on or off are sent
// with the ordinary control calls. Contract: docs/owner-looks.md.
import { normalizeOwnerSet, normalizeResume } from './ownerSetShape.js';
import { cardHostToUrl } from './cardConnection.js';
import { findPiece, sendToOne } from './placeSession.js';

const SAME = 0.02;
const listOf = value => (Array.isArray(value) ? value : []);
const isUnit = value => typeof value === 'number' && value >= 0 && value <= 1;
// Rounded down, so what is put back is never brighter than what was there.
export const keepBrightness = value => Math.floor(value * 1000 + 1e-6) / 1000;
const hasLook = (piece, id) => listOf(piece?.looks).some(look => look.id === id);

/**
 * What this piece plays now, as the record to keep, or null when it did not say.
 * A piece that is off does not name its look: `lookId` is the one it had.
 */
export function resumeOf(piece, { lookId = '', now = Date.now() } = {}) {
  if (!piece?.reachable || !isUnit(piece.brightness)) return null;
  const look = [piece.currentLookId, lookId].find(id => hasLook(piece, id));
  return look ? normalizeResume({
    look, brightness: keepBrightness(piece.brightness), on: piece.blackout !== true,
    mode: piece.playing ? 'playlist' : 'look', updatedAt: new Date(now).toISOString(),
  }) : null;
}

/** The brightness to send: what was remembered, or less when the card's own limit is lower. */
export function resumeBrightness(record, piece) {
  return isUnit(piece.ceiling) ? Math.min(record.brightness, piece.ceiling) : record.brightness;
}

/**
 * What to send, in order. `keepOn`: a person is about to check the lights, so a
 * piece that was off is not turned off now. `skipLook`: its look plays already.
 */
export function resumePlan(record, piece, { keepOn = false, skipLook = false } = {}) {
  const missing = !hasLook(piece, record.look);
  const actions = [];
  if (!missing && !skipLook && (piece.currentLookId !== record.look || piece.blackout)) actions.push({ kind: 'look-id', lookId: record.look });
  // Always after the look: a card gives a look its own brightness when it starts.
  actions.push({ kind: 'brightness', value: resumeBrightness(record, piece) });
  if (record.mode === 'playlist' && record.on && !skipLook) actions.push({ kind: 'playlist', verb: 'play' });
  if (!record.on && !keepOn) actions.push({ kind: 'power', on: false });
  return { actions, missing, keptOn: !record.on && keepOn };
}

/** Send it. Answers null when the piece did not take it, so nobody is told it did. */
export async function sendResume(piece, record, { send = sendToOne, options = {}, startPlaylist = null, ...how } = {}) {
  const plan = resumePlan(record, piece, how);
  for (const action of plan.actions) {
    if (action.kind === 'playlist' && startPlaylist && await startPlaylist(piece).catch(() => false)) continue;
    const sent = await send(piece, action, options);
    // A card with no playlist of its own keeps the look it was on.
    if (sent.status !== 'changed' && action.kind !== 'playlist') return null;
  }
  const start = { look: hasLook(piece, piece.currentLookId) ? piece.currentLookId : '', brightness: piece.brightness };
  return {
    ...plan, piece, start, record, brightness: resumeBrightness(record, piece),
    lookName: listOf(piece.looks).find(look => look.id === record.look)?.name || '',
  };
}

export function resumeSentence(name, { missing, keptOn, record, brightness, lookName }) {
  const level = `${Math.round(brightness * 100)}%`;
  if (missing) return `The look ${name} played before is not on it any more, so it plays its first look, ${level}`;
  const line = `${name} picked up where it left off: ${record.mode === 'playlist' && record.on ? 'its playlist' : lookName}, ${level}`;
  if (keptOn) return `${line}. It was off before, and stays on so you can check the lights.`;
  return record.on ? line : `${line}. Its lights are off, as they were.`;
}

/** The first look at its own brightness again, on a person's press. */
export async function sendStart({ piece, start }, { send = sendToOne, options = {} } = {}) {
  if (start.look) await send(piece, { kind: 'look-id', lookId: start.look }, options);
  if (isUnit(start.brightness)) await send(piece, { kind: 'brightness', value: start.brightness }, options);
}

// ---- opening a piece

/**
 * A card that started again after the last press, and sits on its first look, was
 * written or replaced where Studio could not put things back. `startedAt` is null
 * when the card did not say. A piece that was off is left alone: whoever opens its
 * page is there to see it.
 */
export function startedFresh(record, piece, startedAt) {
  if (!record?.on || !piece?.reachable || piece.blackout || piece.playing || piece.day?.on || !Number.isFinite(startedAt)) return false;
  if (startedAt <= Date.parse(record.updatedAt) + 1000 || !hasLook(piece, record.look)) return false;
  if (piece.currentLookId !== piece.looks[0]?.id) return false;
  return piece.currentLookId !== record.look || record.mode === 'playlist'
    || (isUnit(piece.brightness) && Math.abs(piece.brightness - resumeBrightness(record, piece)) > SAME);
}

/** When this card started, by this device's clock, or null. One read. */
export async function readStartedAt(piece, { fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  try {
    const response = await fetchImpl(`${cardHostToUrl(piece.host)}/api/status`, { cache: 'no-store', credentials: 'omit', targetAddressSpace: 'local', signal: AbortSignal.timeout(4000) });
    const status = await response.json();
    return status?.bootId === piece.bootId && Number.isFinite(status?.uptimeMs) ? now() - status.uptimeMs : null;
  } catch { return null; }
}

// ---- the library

/**
 * Keep (or with null, forget) what a piece plays, from a screen that does not hold
 * its owner set. Never throws: the lights have changed already, whatever this answers.
 */
export async function saveResume({ readOwnerSet, saveOwnerSet }, artworkId, resume) {
  try {
    for (let tries = 0; tries < 2; tries += 1) {
      const read = await readOwnerSet(artworkId);
      if (!read?.ok) return false;
      const { resume: before, ...set } = normalizeOwnerSet(read.value.set);
      if (!resume && !before) return true;
      const saved = await saveOwnerSet(artworkId, resume ? { ...set, resume } : set, read.value.version);
      if (saved?.ok) return true;
      if (saved?.error?.code !== 'set_changed') return false;
    }
  } catch { /* the next press saves again */ }
  return false;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * After a project was written to the card of `artwork`: wait until the card
 * answers, then put back what the piece was playing. Null when there is nothing
 * remembered or the card did not take it. `current()` false stops it; `busy()`
 * holds it back for now.
 */
export async function resumeAfterWrite({ library, artwork, options = {}, keepOn = false, current = () => true, busy = () => false, tries = 20, wait = pause, find = findPiece, send = sendToOne, startPlaylist = null }) {
  const read = await library.readOwnerSet?.(artwork.id).catch(() => null);
  const set = read?.ok ? normalizeOwnerSet(read.value.set) : null;
  const record = set?.resume;
  if (!record) return null;
  for (let count = 0; count < tries && current(); count += 1) {
    if (count) await wait(1500);
    if (busy()) continue;
    const piece = await find(artwork, options);
    if (!current()) return null;
    if (piece.reason === 'wrong-card') return null;
    if (!piece.reachable || !piece.looks.length) continue;
    const done = await sendResume(piece, record, { send, options, keepOn, startPlaylist: startPlaylist && (now => startPlaylist(now, set)) });
    if (done) return { ...done, artworkId: artwork.id, sentence: resumeSentence(artwork.name, done) };
  }
  return null;
}
