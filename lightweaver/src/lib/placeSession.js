// A place session: one page talking to several cards at once, directly over
// the local network, so one person can change every piece of a place together.
//
// What this is not: it is not the shared card link. Studio's own connection
// stays one card (cardLink.js, cardTransport.js). This module holds no state
// between calls, opens no socket and does no periodic polling. A person pressed
// Look again or a control; each press is one round of requests.
//
// The card never contacts the internet and neither does this module: every
// host it speaks to is a local name or a private address (isLocalCardHost).
//
// Reads, per piece, in parallel:  GET /api/status, /api/patterns, /api/zones
// Writes, per piece:              POST /api/control with exactly one of
//   { patternId, syncZones: true }   a look
//   { brightness }                   brightness, clamped to the card's ceiling
//   { playlist: 'play' | 'pause' }   transport
//   { clockMs }                      the shared animation clock (a card that
//                                    says capabilities.sharedClock), sent by
//                                    placeClock.js only on a person's press
//
// Every write is bound to the card it was read from. A card that advertises
// exact writes (capabilities.exactWrites.version 1) gets the exact route with
// X-Lightweaver-Card-Id and X-Lightweaver-Boot-Id (cardExactWrites.js), so the
// card itself refuses a write meant for another card or an earlier boot. An
// older card cannot check, so the id and boot are read again immediately before
// the write and the write is not sent if either moved. fetchCardMutation is not
// used: it binds to the single paired card of the shared link, which is the
// thing this module must not touch.
import { cardHostToUrl, isLocalCardHost, normalizeCardHost } from './cardConnection.js';
import { cardNameFromId } from './cardDiscoveryHints.js';
import { cardOutputSample } from './cardStatusSamples.js';
import { reportsEmptyCardName } from './cardNameRules.js';
import { exactCardWriteRequest, supportsExactCardWrites } from './cardExactWrites.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { studioWindowId } from './studioStreamIdentity.js';
import { getCardController, withControllerHeaders } from './cardController.js';
import { currentPlaceSummary, reservePlaceControls, roomMismatch, roomReadback, withPlaceDispatch } from './placeController.js';
import { noteCardAction } from './cardActionTrail.js';
import { actionTarget } from './editorTrail.js';
import { availableLivePatterns, checkLivePatterns, livePatternCandidate, sameLiveProject } from './placeLivePatterns.js';

export const PLACE_TIMEOUT_MS = 4000;
const RELOAD_STREAM_MS = 6000 + 150; // HTTP stream lease plus one card loop and scheduling margin.
export const PLACE_ACTIONS = Object.freeze(['look', 'brightness', 'playlist', 'clock']);
export const MAX_CLOCK_MS = 4294967295;
export const PLAYLIST_VERBS = Object.freeze(['play', 'pause']);

const NOT_REACHED_SENTENCE = 'This browser could not reach the pieces directly. Open this on the same Wi-Fi as the pieces, in Chrome or Edge.';
export { NOT_REACHED_SENTENCE };

// Chrome asks a person once whether a site may reach things on their own
// network. Until they answer, a request to a piece simply waits, so the usual
// short wait would give up while the question is still on screen.
export const PLACE_ASK_TIMEOUT_MS = 20000;
export const BROWSER_ASK_SENTENCE = 'Your browser may ask whether this site can reach devices on your network. Choose Allow so your pieces can be found.';
export const BROWSER_REFUSED_SENTENCE = 'This browser is set to keep this site from reaching devices on your network. Allow it in the site settings next to the address, then look again.';

export { localNetworkAnswer } from './localNetworkPermission.js';

const text = value => String(value ?? '').trim();
const nameKey = value => text(value).toLowerCase();
const unit = value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : null;
};

// The artworks of one place that have a card, in the order of the place.
export function placeArtworks(artworks, placeId) {
  return (Array.isArray(artworks) ? artworks : [])
    .filter(artwork => artwork?.placeId === placeId && text(artwork.cardId))
    .sort((a, b) => (a.position - b.position) || text(a.name).localeCompare(text(b.name)));
}

// Hosts to try for one artwork, best first, local ones only.
//   connected: { cardId, host } of the card Studio is connected to, or null
//   found: { [cardId]: host | [host] } what a search of this Wi-Fi found while
//     this panel has been open; tried first, because it is the freshest word
//   cards: the account's known cards { cardId, hostname, address }
//   Then the artwork's own remembered cardHostname and cardAddress.
export function candidateHosts(artwork, { cards = [], connected = null, found = null } = {}) {
  const cardId = text(artwork?.cardId);
  const hosts = [];
  const add = value => {
    const raw = text(value);
    if (!raw) return;
    const host = normalizeCardHost(raw);
    if (isLocalCardHost(host) && !hosts.includes(host)) hosts.push(host);
  };
  const fresh = found && typeof found === 'object' ? found[cardId] : null;
  for (const host of Array.isArray(fresh) ? fresh : [fresh]) add(host);
  if (connected && text(connected.cardId) === cardId) add(connected.host);
  const known = (Array.isArray(cards) ? cards : []).find(card => text(card?.cardId) === cardId);
  if (known) {
    add(known.hostname);
    add(known.address);
  }
  // Where the library last saw this artwork's card on its own network. Lets a
  // browser whose account never met the card still find it.
  add(artwork?.cardHostname);
  add(artwork?.cardAddress);
  // Only an account card, never a bare artwork link, supplies an ID hint.
  if (known && !known.hostname) add(cardNameFromId(known.cardId));
  return hosts;
}

async function readJson(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      targetAddressSpace: 'local',
    });
    if (!response?.ok) throw Object.assign(new Error(`HTTP ${response?.status || 0}`), { reason: 'http' });
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw Object.assign(new Error('timeout'), { reason: 'timeout' });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Turn the three reads into the facts the panel and the writes need.
export function pieceFromReads(artwork, host, status, patterns, zones) {
  if (wifiJoinPending(status?.wifi)) return notFound(artwork, 'wifi-pending');
  const looks = (Array.isArray(patterns?.patterns) ? patterns.patterns : [])
    .map(entry => ({
      id: text(entry?.id),
      name: text(entry?.label) || text(entry?.id),
      // The patterns this look draws, one per zone, for showing it. Kept apart from id.
      patternIds: (Array.isArray(entry?.zones) ? entry.zones : []).map(zone => text(zone?.patternId)).filter(Boolean),
    }))
    .filter(entry => entry.id);
  const zone = (Array.isArray(zones?.zones) ? zones.zones : []).find(item => unit(item?.brightness) !== null);
  // Parts of one piece can be set to different brightnesses. A place write sets
  // them all to one value, so anything that must put a brightness back exactly
  // (the glow) leaves such a piece alone.
  const levels = (Array.isArray(zones?.zones) ? zones.zones : []).map(item => unit(item?.brightness)).filter(value => value !== null);
  const mixedBrightness = levels.some(value => Math.abs(value - levels[0]) > 0.001);
  const ceiling = unit(status?.led?.brightnessLimit);
  const build = Number(status?.buildNumber);
  // A stream covers the selected look. Its label can outlive the frames.
  const studio = status?.frameSource === 'studio' ? status.studioStream !== false
    : !status?.frameSource && status?.studioStream === true;
  const lookIds = [status?.currentLookId, status?.currentPatternId, patterns?.currentId].map(text).filter(Boolean);
  const outputSample = status?.cardId === artwork.cardId && text(status?.bootId) && cardOutputSample(status);
  return {
    artworkId: artwork.id,
    ...(outputSample && { outputSample }),
    name: text(artwork.name),
    ...(typeof status?.cardName === 'string' && status.cardName.trim()
      && { cardName: status.cardName.trim(), cardNameSupported: status.cardNameSupported === true }),
    ...(reportsEmptyCardName(status, text(artwork.cardId), text(status?.bootId))
      && { cardNameSupported: true, cardNameCleared: true }),
    cardId: text(artwork.cardId),
    host,
    reachable: true,
    exact: supportsExactCardWrites(status),
    sharedClock: Number(status?.capabilities?.sharedClock) >= 1,
    bootId: text(status?.bootId),
    // 'brownout' when the card's last crash was a loss of power under load.
    // What this card can play and hold, for the owner's own looks (lib/ownerSet.js).
    capabilities: status?.capabilities && typeof status.capabilities === 'object' ? status.capabilities : {},
    ...(status?.controller && { controller: status.controller }),
    lookLimit: Number(status?.limits?.looks) || 32,
    lastCrashReason: text(status?.lastCrash?.reason),
    firmwareBuild: Number.isSafeInteger(build) && build > 0 ? build : null,
    // Reading a version for this card's chip is independent of the inventory
    // required to offer a live pattern to a whole group.
    ...(status?.cardId === artwork.cardId && text(status?.bootId) && text(status?.firmwareVersion)
      && { displayFirmwareVersion: text(status.firmwareVersion) }),
    ...((status?.safeMode || status?.provisionalSetup || status?.wiringProbation?.active)
      && { firmwareReviewBlocked: true }),
    ...(status?.cardId === artwork.cardId && livePatternCandidate(status, patterns, zones)
      && { firmwareVersion: status.firmwareVersion }),
    buildId: text(status?.buildId),
    projectId: text(status?.projectId) || text(status?.piece?.id),
    projectRevision: status?.projectRevision ?? null,
    projectFingerprint: text(status?.projectFingerprint),
    projectHead: text(status?.projectHead),
    projectName: text(status?.projectName) || text(status?.piece?.name),
    looks,
    currentLookId: lookIds[0] || '',
    ...(new Set(lookIds).size > 1 && { lookConflict: true }),
    ...(typeof status?.streaming === 'boolean' && { reportsStreaming: true }),
    ...(status?.streaming === true && { stream: studio ? 'Studio stream' : 'Live stream' }),
    brightness: zone ? unit(zone.brightness) : null,
    mixedBrightness,
    ceiling,
    playing: status?.playlist?.playing === true,
    // The card's Off switch, apart from brightness.
    blackout: zones?.blackout === true || (zones?.zones?.length > 0 && zones.zones.every(item => item?.blackout === true)),
    // What a piece that follows the day is doing now (lib/dayLight.js), on a card that can.
    day: status?.day && typeof status.day === 'object' ? status.day : null,
    // The card's own playlist block, so the piece view can say what is playing and for how long.
    playlist: status?.playlist && typeof status.playlist === 'object' ? status.playlist : null,
  };
}

function notFound(artwork, reason) {
  return {
    artworkId: artwork.id, name: text(artwork.name), cardId: text(artwork.cardId),
    host: '', reachable: false, reason, exact: false, sharedClock: false, bootId: '', firmwareBuild: null,
    looks: [], currentLookId: '', brightness: null, ceiling: null, playing: false, blackout: false,
  };
}

// Reordering a wall does not replace its cards. A new assignment, even
// one that reuses another piece's address, needs a fresh identity check.
export function placeMembershipKey(artworks) {
  return JSON.stringify(artworks.map(({ id, cardId }) => [id, text(cardId)])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function currentPlacePieces(artworks, read) {
  return artworks.map(artwork => {
    const piece = read.find(item => item.artworkId === artwork.id && item.cardId === text(artwork.cardId));
    if (!piece) return notFound(artwork, 'assignment-changed');
    return piece.name === text(artwork.name) ? piece : { ...piece, name: text(artwork.name) };
  });
}

// The same choice made a second time does not authorize an old subset offer.
export function placeFeedback(choice, feedback, outcome) {
  const message = feedback?.choice === choice ? feedback : null;
  const report = outcome?.choice === choice ? outcome : null;
  const summary = currentPlaceSummary(report?.summary, report?.controls);
  const changed = summary?.historical && message?.controls === report.controls;
  return {
    report: summary?.historical ? { ...report, summary, retry: null } : report,
    ...(message?.pendingLook && { pendingLook: message.pendingLook }),
    sentence: changed ? 'Control changed. Check who has control before playing again.' : message?.text || '',
    spread: changed ? null : message?.spread ?? null,
  };
}

// Read one card at one host. It is accepted only when the id it reports is the
// artwork's own card id.
async function readPieceAt(artwork, host, { fetchImpl, timeoutMs }, statusOnly = false) {
  const base = cardHostToUrl(host);
  const [status, patterns, zones] = await Promise.all([
    readJson(fetchImpl, `${base}/api/status`, { redirect: 'error' }, timeoutMs),
    statusOnly ? null : readJson(fetchImpl, `${base}/api/patterns`, { redirect: 'error' }, timeoutMs).catch(() => null),
    statusOnly ? null : readJson(fetchImpl, `${base}/api/zones`, { redirect: 'error' }, timeoutMs).catch(() => null),
  ]);
  if (text(status?.cardId) !== text(artwork.cardId)) {
    throw Object.assign(new Error('another card'), { reason: 'wrong-card' });
  }
  return { piece: pieceFromReads(artwork, host, status, patterns, zones), status, patterns, zones };
}

// The first host that answers as the right card. Hosts are asked together, so
// a stale address never delays a good name.
function firstPiece(attempts) {
  return new Promise(resolve => {
    let left = attempts.length;
    let reason = 'not-found';
    if (!left) { resolve(null); return; }
    // A pending response identifies the right card but is not a usable route.
    // Prefer any ready address, then the matching pending card over a stale IP.
    const unavailable = result => {
      if (result?.reason === 'wifi-pending') reason = 'wifi-pending';
      else if (result?.reason === 'wrong-card' && reason === 'not-found') reason = 'wrong-card';
      if (--left === 0) resolve({ failed: reason });
    };
    for (const attempt of attempts) {
      attempt.then(read => read.piece.reachable ? resolve(read) : unavailable(read.piece), unavailable);
    }
  });
}

// A missing route has no lookup to count. Several addresses tried together
// still produce just one result for the intended card.
function unavailablePiece(artwork, answer) {
  const piece = notFound(artwork, answer?.failed || 'not-found');
  if (answer?.failed) piece.lookupAttempted = true;
  return { piece };
}

export async function readArtwork(artwork, { cards = [], connected = null, found = null, fetchImpl = globalThis.fetch, timeoutMs = PLACE_TIMEOUT_MS } = {}) {
  const hosts = candidateHosts(artwork, { cards, connected, found });
  const answer = await firstPiece(hosts.map(host => readPieceAt(artwork, host, { fetchImpl, timeoutMs })));
  if (answer && !answer.failed) return answer;
  return unavailablePiece(artwork, answer);
}

export async function findPiece(artwork, options) {
  return (await readArtwork(artwork, options)).piece;
}

// Inactive tabs need the current look's label, but never control the zones.
// Ask only for identity and status until one route actually answers as the
// intended card. Keep the optional label within the existing poll budget.
export async function readCardTab(artwork, { found, fetchImpl = globalThis.fetch, timeoutMs = PLACE_TIMEOUT_MS } = {}) {
  const until = performance.now() + timeoutMs;
  const hosts = candidateHosts(artwork, { found });
  // Only a fetch that never supplied a response counts. A refusal, an
  // unreadable body or a different card can also leave no usable route.
  let unanswered = 0;
  const fetchStatus = async (url, init) => {
    try { return await fetchImpl(url, init); }
    catch (error) {
      if (error?.name === 'TypeError' || (init.signal.aborted && error === init.signal.reason)) unanswered++;
      throw error;
    }
  };
  const answer = await firstPiece(hosts.map(host => readPieceAt(artwork, host, { fetchImpl: fetchStatus, timeoutMs }, true)));
  if (!answer || answer.failed) {
    const result = unavailablePiece(artwork, answer);
    if (unanswered && unanswered === hosts.length) result.noStatusReply = true;
    return result;
  }
  const { piece, status } = answer;
  const remaining = until - performance.now();
  if (remaining <= 0 || !piece.projectId || !piece.bootId) return answer;
  const patterns = await readJson(fetchImpl, `${cardHostToUrl(piece.host)}/api/patterns`, { redirect: 'error' }, remaining)
    .catch(() => null);
  return { piece: pieceFromReads(artwork, piece.host, status, patterns), status, patterns };
}

// The card's last crash records, or null. Asked only when its last crash was a
// loss of power, so an ordinary visit costs nothing.
export async function readCrashLog(piece, { fetchImpl = globalThis.fetch, timeoutMs = PLACE_TIMEOUT_MS } = {}) {
  try { return await readJson(fetchImpl, `${cardHostToUrl(piece.host)}/api/crash-log`, {}, timeoutMs); } catch { return null; }
}

// Keep the ordinary three reads for single cards and shared installed looks.
// Only a complete group without a shared look needs an independent count.
export async function checkPlaceInventory(pieces, { linked, fetchImpl = globalThis.fetch, timeoutMs = PLACE_TIMEOUT_MS } = {}) {
  const group = linked ? pieces.filter(piece => linked.includes(piece.artworkId)) : pieces;
  if ((linked && group.length !== linked.length) || lookChoices(group).some(choice => choice.onAll)) return pieces;
  const liveGroup = await checkLivePatterns(group, piece =>
    readJson(fetchImpl, cardHostToUrl(piece.host) + '/api/firmware-info', { redirect: 'error' }, timeoutMs));
  return liveGroup ? pieces.map(piece => group.includes(piece) ? { ...piece, liveGroup } : piece) : pieces;
}

// Reload can close the previous editor before it stops its HTTP stream.
// Its six-second lease can outlive the page. Wait only for the
// remainder on the first scan. An anonymous stream never proves ownership.
async function checkReloadStream(artworks, pieces, reads, options) {
  const { initialDiscovery, connected, linked, editorFollowing, fetchImpl = globalThis.fetch } = options;
  const group = linked ? pieces.filter(piece => linked.includes(piece.artworkId)) : pieces;
  const index = pieces.findIndex(piece => piece.cardId === connected.cardId);
  const piece = pieces[index];
  if (!piece?.exact || !piece.bootId || !piece.projectId || !group.includes(piece) || group.length < 2
    || group.some(other => !other.reachable || (other !== piece && other.stream))) return;
  const { status, patterns, zones } = reads[index];
  if (status.streaming !== true || status.frameSource !== 'studio' || status.studioStream === false
    || (status.streamWindow && status.streamWindow !== studioWindowId())
    || status.controller?.busy || status.controller?.active) return;
  const navigation = globalThis.performance?.getEntriesByType?.('navigation')?.[0];
  if ((navigation?.type ?? globalThis.navigation?.activation?.navigationType) !== 'reload') return;
  const age = navigation ? performance.now() : globalThis.document?.timeline?.currentTime;
  if (!Number.isFinite(age) || age < 0 || age >= RELOAD_STREAM_MS) return;
  const signal = AbortSignal.any([options.signal, options.assignment].filter(Boolean));
  const current = () => {
    const owner = getCardController(piece.cardId);
    return !signal.aborted && !globalThis.document?.hidden && initialDiscovery()
      && options.current?.() !== false && editorFollowing?.(piece.cardId) === false
      && owner.state === 'free' && !owner.busy;
  };
  if (!current()) return;
  await new Promise(resolve => {
    const timer = setTimeout(done, RELOAD_STREAM_MS - age);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
  if (!current()) return;
  // No stop, claim or command. The later user press still independently
  // verifies every target and the active source before reserving the room.
  const fresh = await readJson(fetchImpl, cardHostToUrl(piece.host) + '/api/status',
    { redirect: 'error', signal }, Math.min(options.timeoutMs ?? PLACE_TIMEOUT_MS, PLACE_TIMEOUT_MS)).catch(() => null);
  if (current() && !roomMismatch(piece, fresh) && fresh.streaming === false && fresh.frameSource === 'internal'
    && !fresh.studioStream && !fresh.controller?.active && !fresh.controller?.busy) {
    pieces[index] = pieceFromReads(artworks[index], piece.host, fresh, patterns, zones);
  }
}

export async function findPlace(artworks, options = {}) {
  const reads = await Promise.all(artworks.map(artwork => readArtwork(artwork, options)));
  const pieces = reads.map(read => read.piece);
  if (options.initialDiscovery && options.connected?.cardId) await checkReloadStream(artworks, pieces, reads, options);
  return checkPlaceInventory(pieces, options);
}

// ---- looks matched by name ----

// The names a place can switch to together. Names on every reachable piece come
// first, then names on only some, each with the pieces that lack it.
export function lookChoices(pieces) {
  const reachable = pieces.filter(piece => piece.reachable);
  const order = [];
  const byKey = new Map();
  for (const piece of reachable) {
    for (const look of piece.looks) {
      const key = nameKey(look.name);
      if (!key) continue;
      if (!byKey.has(key)) { byKey.set(key, { key, name: look.name, have: new Set() }); order.push(key); }
      byKey.get(key).have.add(piece.artworkId);
    }
  }
  const choices = order.map(key => {
    const entry = byKey.get(key);
    const missing = reachable.filter(piece => !entry.have.has(piece.artworkId)).map(piece => piece.name);
    return { key, name: entry.name, onAll: missing.length === 0, missing };
  });
  const common = choices.filter(choice => choice.onAll);
  return [...(common.length ? common : availableLivePatterns(pieces)), ...choices.filter(choice => !choice.onAll)];
}

export function lookChoiceLabel(choice) {
  if (choice.onAll) return choice.name;
  return `${choice.name} (not on ${joinNames(choice.missing)})`;
}

// This piece's own id for a look name, or null when it has no such look.
export function lookIdFor(piece, name) {
  const key = nameKey(name);
  const look = piece.looks.find(entry => nameKey(entry.name) === key);
  return look ? look.id : null;
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---- writes ----

// The one control body for one piece, or null when this piece is skipped.
//   action: { kind: 'look', name } | { kind: 'brightness', value } | { kind: 'playlist', verb } | { kind: 'power', on }
// Brightness never goes above the ceiling the piece reports.
export function controlBody(piece, action) {
  if (action?.kind === 'look') {
    if (action.livePatternId) {
      return piece.liveGroup?.choices.includes(action) ? { patternId: action.livePatternId, syncZones: true } : null;
    }
    const id = lookIdFor(piece, action.name);
    return id ? { patternId: id, syncZones: true } : null;
  }
  if (action?.kind === 'look-id') {
    return piece.looks.some(look => look.id === action.lookId) ? { patternId: action.lookId, syncZones: true } : null;
  }
  if (action?.kind === 'brightness') {
    const wanted = unit(action.value);
    if (wanted === null) return null;
    return { brightness: piece.ceiling === null ? wanted : Math.min(wanted, piece.ceiling) };
  }
  // Off and On again, the same switch the phone player uses. Brightness is left as it was.
  if (action?.kind === 'power') {
    return typeof action.on === 'boolean' ? { blackout: !action.on } : null;
  }
  if (action?.kind === 'playlist') {
    return PLAYLIST_VERBS.includes(action.verb) ? { playlist: action.verb } : null;
  }
  if ((action?.kind || action?.type) === 'clock') {
    // Whole number 0..4294967295, and only for a piece whose card says it can.
    const value = action.clockMs;
    if (!piece.sharedClock || !Number.isInteger(value) || value < 0 || value > MAX_CLOCK_MS) return null;
    return { clockMs: value };
  }
  return null;
}

// The write request for one piece, bound to the card it was read from.
export function boundControlRequest(piece, body) {
  const url = `${cardHostToUrl(piece.host)}/api/control`;
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'omit',
  };
  const request = exactCardWriteRequest(url, init, { cardId: piece.cardId, bootId: piece.bootId });
  return { url: request.url, init: { ...request.init, targetAddressSpace: 'local' } };
}

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uint32 = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_CLOCK_MS;
const sameOutputs = (ids, actual) => Array.isArray(actual) && ids.length === actual.length
  && ids.every((id, index) => id === actual[index]);
const clockReady = status => status?.app === 'Lightweaver' && status.ok === true && status.knownGoodProject === true
  && status.commandReady === true && status.outputReady === true && status.playbackReady === true
  && status.capabilities?.lookWithClock === 1 && status.capabilities.sharedClock === 1
  && !status.safeMode && !status.provisionalSetup && status.streaming === false && !status.playlist?.playing;

// The reservation already checked card, boot, project binding and controller.
// Only this press's fresh status can say which installed IDs can take a
// clock in their first frame. A mixed group keeps the two original rounds.
function clockedLook(piece, status, { action, plan }) {
  const body = controlBody(piece, action);
  const entry = plan.find(item => item.artworkId === piece.artworkId);
  const ids = status.lookWithClockIds;
  const outputs = Array.isArray(status.outputs) && status.outputs.map(output => output?.id);
  if (action.kind !== 'look' || action.livePatternId || !body?.patternId || !uint32(entry?.clockMs)
    || !piece.sharedClock || !piece.exact || piece.capabilities?.lookWithClock !== 1
    || piece.looks.filter(look => nameKey(look.name) === nameKey(action.name) || look.id === body.patternId).length !== 1
    || !clockReady(status)
    || !piece.projectId || !hash(piece.projectFingerprint) || !hash(piece.projectHead)
    || !Array.isArray(ids) || !ids.includes(body.patternId) || new Set(ids).size !== ids.length
    || !outputs?.length || outputs.some(id => typeof id !== 'string' || !id) || new Set(outputs).size !== outputs.length) return null;
  const command = { ...body, clockMs: entry.clockMs, projectFingerprint: piece.projectFingerprint, expectedHead: piece.projectHead };
  // Build the immutable target and body here. A controller proof is always
  // supplied and rechecked separately, immediately before dispatch.
  const { host, artworkId, cardId } = piece;
  return { outputs, body: command, request: boundControlRequest(piece, command),
    current: () => piece.cardId === cardId && piece.host === host && piece.artworkId === artworkId
      && piece.exact && piece.sharedClock && piece.capabilities?.lookWithClock === 1
      && controlBody(piece, action)?.patternId === command.patternId };
}

// A write may have landed even if the reply was cut off. Never retry it here,
// guess that it worked, or let a reply from another card confirm this one.
export async function checkControlReply(response, piece, body, liveChoice, clock) {
  const reject = reason => { throw Object.assign(new Error(reason), { reason }); };
  let ack;
  try { ack = await response.json(); } catch { reject('unconfirmed'); }
  const refusal = ack?.reason || ack?.error;
  if (['wrong-card', 'card-restarted', 'controller-held', 'controller-changed', 'controller-busy', 'binding-changed'].includes(refusal)) reject(refusal);
  if (!response.ok || ack?.ok !== true) reject('unconfirmed');
  // Older cards reply with just { ok: true }. Check every echo they do send.
  if (ack.cardId !== undefined && ack.cardId !== piece.cardId) reject('wrong-card');
  if (ack.bootId !== undefined && piece.bootId && ack.bootId !== piece.bootId) reject('card-restarted');
  // Build 3500 and cards that can combine a look with a clock also echo
  // standalone clocks. Status can verify a look, never a missing clock.
  if (body.clockMs !== undefined && !body.patternId && piece.exact && piece.sharedClock
    && (piece.firmwareBuild >= 3500 || piece.capabilities?.lookWithClock === 1)
    && (response.status !== 200 || response.redirected || refusal || ack.cardId !== piece.cardId
      || ack.bootId !== piece.bootId || ack.clockMs !== body.clockMs || !uint32(ack.stateRevision))) reject('clock-unconfirmed');
  if (ack.streamKept === true || ack.affectedOutputCount === 0) reject('unconfirmed');
  if (body.patternId) {
    // appliedPatternId confirms the selection, even under an external stream.
    if (piece.exact && (ack.cardId !== piece.cardId || ack.appliedPatternId !== body.patternId)) reject('unconfirmed');
    if (liveChoice && (liveChoice.livePatternId !== body.patternId || !Number.isSafeInteger(ack.affectedOutputCount)
      || ack.affectedOutputCount < 1 || ack.confirmedLook?.patternId !== body.patternId
      || ack.confirmedLook.zone !== '' || ack.confirmedLook.syncZones !== true)) reject('unconfirmed');
    const ids = [ack.patternId, ack.appliedPatternId, ack.confirmedLook?.patternId];
    if (ids.some(id => id !== undefined && id !== body.patternId) || ack.blackout === true) reject('unconfirmed');
    if (clock && (response.status !== 200 || response.redirected || refusal || ack.bootId !== piece.bootId
      || ack.outputCalibrationActive !== false
      || ack.patternId !== body.patternId || ack.clockMs !== body.clockMs || !uint32(ack.appliedAtUptimeMs)
      || !uint32(ack.stateRevision) || !ack.stateRevision || ack.blackout !== false
      || ack.projectFingerprint !== body.projectFingerprint || ack.projectHead !== body.expectedHead
      || ack.affectedOutputScope !== 'all-active-outputs' || ack.affectedOutputCount !== clock.outputs.length
      || !sameOutputs(clock.outputs, ack.affectedOutputs) || ack.confirmedLook?.patternId !== body.patternId
      || ack.confirmedLook.zone !== '' || ack.confirmedLook.syncZones !== true)) reject('unconfirmed');
  }
  for (const key of ['clockMs', 'blackout']) {
    if (body[key] !== undefined && ack[key] !== undefined && ack[key] !== body[key]) reject('unconfirmed');
  }
  return ack;
}

// Prioritize the press and its safety checks over passive discovery and previews.
const readForControl = (fetchImpl, piece, timeoutMs) => readJson(fetchImpl,
  cardHostToUrl(piece.host) + '/api/status', { redirect: 'error', priority: 'high' }, timeoutMs);

async function postControl(piece, body, { fetchImpl, timeoutMs, reservation, sent, onLateReceipt, clock }) {
  let request;
  if (clock || piece.exact) {
    request = clock?.request || boundControlRequest(piece, body);
  } else {
    // A card that cannot check for itself: read who it is right now, and send
    // only if it is still the same card on the same boot.
    const now = await readJson(fetchImpl, `${cardHostToUrl(piece.host)}/api/status`, { priority: 'high' }, timeoutMs);
    if (text(now?.cardId) !== piece.cardId) throw Object.assign(new Error('another card'), { reason: 'wrong-card' });
    if (piece.bootId && text(now?.bootId) !== piece.bootId) throw Object.assign(new Error('restarted'), { reason: 'card-restarted' });
    if (wifiJoinPending(now?.wifi)) throw Object.assign(new Error('joining Wi-Fi'), { reason: 'wifi-pending' });
    request = {
      url: `${cardHostToUrl(piece.host)}/api/control`,
      init: {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        cache: 'no-store', credentials: 'omit', redirect: 'error', targetAddressSpace: 'local',
      },
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let end;
  try {
    const proof = reservation.verify(piece);
    if (clock && (!proof || !clock.current())) throw Object.assign(new Error('The selection changed.'), { reason: 'selection-changed' });
    const init = withControllerHeaders(request.init, proof);
    end = proof?.holdCommand?.({ groupClock: body.clockMs !== undefined && !body.patternId });
    sent();
    const response = await fetchImpl(request.url, { ...init, priority: 'high', signal: controller.signal });
    const ack = await checkControlReply(response, piece, body, reservation.liveChoice, clock);
    if (!onLateReceipt || !reservation.lateReceiptAllowed?.(piece, body, ack)) reservation.verify(piece);
    return { ack, proof };
  } catch (error) {
    if (controller.signal.aborted) throw Object.assign(new Error('timeout'), { reason: 'timeout' });
    throw error;
  } finally {
    end?.();
    clearTimeout(timer);
  }
}

export async function reservePlace(pieces, options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = PLACE_TIMEOUT_MS, liveChoice } = options;
  const proposal = options.linkedLook;
  const clocks = proposal && pieces.length > 1 && proposal.plan.length === pieces.length && !liveChoice
    && options.guardControllers && !options.allowPartial && !options.excluded && !options.rejoin ? new Map() : null;
  const reservation = await reservePlaceControls(pieces, {
    ...options,
    ...(liveChoice && {
      guardControllers: true, allowPartial: false, excluded: null,
      ready: piece => availableLivePatterns(pieces).includes(liveChoice) && (!options.ready || options.ready(piece)),
    }),
    checkSource: (piece, status) => {
      if (!liveChoice && !options.selectingLook?.(piece)) return;
      if (status.streaming === true) {
        // The ordinary editor handoff still has to release this exact piece.
        // Never send a look underneath another window, Art-Net or WLED.
        if (status.frameSource === 'studio' && status.studioStream !== false
          && (!status.streamWindow || status.streamWindow === studioWindowId())
          && options.withLook && options.editorFollowing?.(piece.cardId)) return;
        return 'stream-active';
      }
      // A missing field cannot establish that a previously reported stream ended.
      if ((liveChoice || piece.reportsStreaming) && status.streaming !== false) return 'unconfirmed';
      if (clocks && !options.editorFollowing?.(piece.cardId)) {
        const target = clockedLook(piece, status, proposal);
        if (target) clocks.set(piece, target);
      }
    },
    read: async piece => {
      const status = await readForControl(fetchImpl, piece, timeoutMs);
      if (liveChoice && !sameLiveProject(piece, status, liveChoice)) {
        throw Object.assign(new Error('Check the group again.'), { reason: 'preview-changed' });
      }
      return status;
    },
  });
  if (clocks?.size === pieces.length && !reservation.stopped && !reservation.failures.size) {
    const members = pieces.slice();
    let unused = true;
    reservation.takeClocks = (list, action) => {
      const same = unused && action === proposal.action && list.length === members.length;
      unused = false;
      try {
        return same && list.every((piece, i) => piece === members[i] && clocks.get(piece).current() && reservation.verify(piece)) && clocks;
      } catch { return false; }
    };
  }
  return liveChoice ? { ...reservation, liveChoice } : reservation;
}

// The default is all or none before dispatch. Once sent, each acknowledgement
// belongs only to its own piece and a lost reply is never retried.
// Answers { results, spreadMs } where results has one entry per piece, in order:
//   { artworkId, name, status: 'changed' | 'skipped' | 'failed' | 'not-found', reason? }
// and spreadMs is the time between the first and last write leaving this page.
export async function sendToAll(pieces, action, {
  fetchImpl = globalThis.fetch,
  timeoutMs = PLACE_TIMEOUT_MS,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  prepareLook = null, actionId = null,
  withLook = null, editorFollowing,
  allowPartial = false, guardControllers = false, signal, assignment, current, reservation: held, excluded, onLateReceipt,
} = {}) {
  const reservation = held || await reservePlace(pieces, {
    ready: piece => Boolean(controlBody(piece, action)), timeoutMs, fetchImpl, allowPartial, guardControllers, signal, assignment, current, excluded,
    liveChoice: action?.livePatternId ? action : null, withLook, editorFollowing,
    selectingLook: piece => Boolean(controlBody(piece, action)?.patternId),
  });
  const sentAt = [];
  const clocks = reservation.takeClocks?.(pieces, action);
  const accepted = new Set();
  const verified = new Set();
  const dispatch = () => Promise.allSettled(pieces.map(async piece => {
    const refusal = reservation.failures.get(piece.artworkId);
    if (refusal) return refusal;
    if (reservation.stopped) return { status: 'ready' };
    if (clocks === false) return { status: 'failed', reason: 'selection-changed' };
    if (action?.livePatternId && reservation.liveChoice !== action) return { status: 'skipped' };
    if (!clocks) reservation.verify(piece);
    const clock = clocks?.get(piece);
    const body = clock?.body || controlBody(piece, action);
    if (!body) return { status: 'skipped' };
    const mark = (step, code) => {
      if (!actionId) return;
      const details = { ...actionTarget(piece), transport: 'direct', patternId: body.patternId, code };
      // Keep the original target. Start the other requests in this round
      // before serializing diagnostics, still ahead of any reply handling.
      if (step === 'sent') queueMicrotask(() => noteCardAction(actionId, step, details));
      else noteCardAction(actionId, step, details);
    };
    // Only exact writes bind the boot and require the card to report the
    // applied pattern. Notify the open editor as each card confirms its own
    // command, even if another piece is still waiting or failed.
    let confirm;
    if (piece.exact && body.patternId && prepareLook) {
      try { confirm = prepareLook(piece, body.patternId); } catch { /* An observer cannot block the press. */ }
    }
    let sent = false;
    let uncertain;
    let receipt;
    // Firmware 3500 reports the installed look's own ID in both fields,
    // even when its zones use distinct patterns. Older replies may lack
    // the stream contract entirely and retain their original checks.
    const checkOutput = Boolean(piece.exact && body.patternId && (clock || action?.livePatternId
      || piece.reportsStreaming || piece.capabilities?.studioStreamPriority || piece.firmwareBuild >= 3500));
    const checkPlayback = async () => {
      try {
        const fresh = await readForControl(fetchImpl, piece, timeoutMs);
        const proof = receipt?.proof || reservation.verify(piece);
        if (action?.livePatternId && !sameLiveProject(piece, fresh, action)) return 'unknown';
        const readback = roomReadback(piece, body, fresh, proof, checkOutput);
        if (clock && readback === 'matches' && (!clockReady(fresh) || !clock.current()
          || !Array.isArray(fresh.outputs) || !sameOutputs(clock.outputs, fresh.outputs.map(output => output?.id)))) return 'unknown';
        return readback;
      } catch { return 'unknown'; }
    };
    const write = async () => {
      try {
        receipt = await postControl(piece, body, { fetchImpl, timeoutMs, reservation, onLateReceipt, clock,
          sent: () => { sent = true; sentAt.push(now()); mark('sent'); } });
      } catch (error) {
        if (!sent || !reservation.live() || !['unconfirmed', 'timeout', undefined].includes(error.reason)) throw error;
        const readback = await checkPlayback();
        uncertain = { status: 'failed', reason: readback === 'stream-active' ? readback : error.reason || 'failed', readback };
        mark(!clock && readback === 'matches' ? 'verified' : 'checking',
          readback === 'matches' ? 'readback-match' : readback === 'different' ? 'readback-conflict' : 'unconfirmed');
        // Returning to the editor must not restart a preview over a new stream.
        if (readback === 'stream-active') throw Object.assign(new Error(readback), { reason: 'installed-look-uncertain' });
        if (readback !== 'matches') throw error;
        if (body.patternId) uncertain.reportedLookId = body.patternId;
        if (clock) uncertain.reason = 'clock-unconfirmed';
      }
    };
    try {
      if (piece.exact && body.patternId && withLook) await withLook(piece, write);
      else await write();
    } catch (error) {
      if (uncertain) return uncertain;
      throw error;
    }
    // The underlying look may have changed underneath a new stream. Confirm
    // output before publishing even to a piece the user just switched away from.
    const readback = !uncertain && checkOutput ? await checkPlayback() : null;
    if (receipt && onLateReceipt && (!checkOutput || readback === 'matches')
      && reservation.lateReceiptAllowed?.(piece, body, receipt.ack)) onLateReceipt(piece);
    reservation.verify(piece);
    if (uncertain) {
      // The editor must stay paused if the card now plays the intended
      // pattern, even though this is not an acknowledged command.
      if (!clock) verified.add(piece.cardId);
      return uncertain;
    }
    accepted.add(piece.cardId);
    mark('reply', 'command-accepted');
    if (checkOutput && readback !== 'matches') {
      mark('checking', readback === 'different' ? 'readback-conflict' : 'unconfirmed');
      return { status: 'failed', reason: readback === 'stream-active' ? readback : 'unconfirmed', readback };
    }
    reservation.accepted?.(piece, action);
    if (piece.exact && body.patternId) verified.add(piece.cardId);
    try { confirm?.(); } catch { /* The card already confirmed the change. */ }
    return { status: 'changed' };
  }));
  // Ripple and scene runs already hold the whole room across individual sends.
  const settled = await (pieces.length > 1 ? withPlaceDispatch(reservation, dispatch) : dispatch());
  const results = settled.map((entry, index) => {
    const base = { artworkId: pieces[index].artworkId, name: pieces[index].name };
    if (actionId && (entry.status === 'rejected' || (entry.value.status !== 'changed' && !entry.value.readback))) {
      noteCardAction(actionId, 'checking', { ...actionTarget(pieces[index]), code: entry.status === 'rejected' ? 'unconfirmed' : 'not-ready' });
    }
    if (entry.status === 'fulfilled') return { ...base, ...entry.value };
    return { ...base, status: 'failed', reason: entry.reason?.reason || 'failed' };
  });
  const spreadMs = sentAt.length > 1 ? Math.max(...sentAt) - Math.min(...sentAt) : 0;
  const summary = { discovered: reservation.discovered,
    available: held ? pieces.filter(piece => !reservation.failures.has(piece.artworkId)).length : reservation.available,
    accepted: accepted.size, verified: verified.size };
  return { results, spreadMs, summary, stopped: reservation.stopped, reservation, ...(clocks && { combinedClock: true }) };
}

// Send to a single piece, with the same binding and clamp.
export async function sendToOne(piece, action, options = {}) {
  const { results } = await sendToAll([piece], action, options);
  return results[0];
}

// ---- words ----

export function findingSentence(count) {
  return `Looking for ${count} ${count === 1 ? 'piece' : 'pieces'} on this network`;
}

// A piece can be unavailable for the next press even though it answered.
export function pieceCheckHint(reason) {
  if (reason === 'assignment-changed') return 'card changed, Look again';
  if (reason === 'scene-removed') return 'no longer here';
  if (reason === 'scene-unlinked') return 'not linked';
  if (reason === 'card-restarted') return 'restarted, Look again';
  if (reason === 'wrong-card') return 'a different card answered, Look again';
  if (reason === 'binding-changed') return 'the installed project changed, Look again';
  if (reason === 'wifi-pending') return 'still joining Wi-Fi';
  if (reason === 'lights-busy') return 'stop the other lights tool, then Look again';
  if (reason === 'stream-active') return 'live stream active, Look again';
  if (reason === 'preview-stop') return 'check the preview, then Look again';
  if (reason === 'preview-changed') return 'check the card and project, then Look again';
  return '';
}

export function controlFailureSentence(result) {
  const { name, reason } = result;
  if (reason === 'assignment-changed') return `The card for ${name} changed. Look again.`;
  if (reason === 'scene-removed') return 'One saved piece is no longer here.';
  if (reason === 'scene-unlinked') return `${name} is not linked to the group.`;
  if (reason === 'controller-held') return `${result.label || 'Another window'} controls ${name}${result.screen ? ' · ' + result.screen : ''}.`;
  if (reason === 'controller-busy') return `${name} is busy with a save or test.`;
  if (reason === 'controller-required') return `Take control of ${name} first.`;
  if (['timeout', 'unreachable', 'http'].includes(reason)) return `${name} did not answer. Look again.`;
  if (reason === 'binding-changed') return `The card or project for ${name} changed. Look again.`;
  if (reason === 'controller-changed' || reason === 'selection-changed') return `Control of ${name} changed. Look again.`;
  if (reason === 'duplicate-card') return `${name} shares a card with another piece. Check the links.`;
  if (reason === 'clock-unconfirmed') return `${name} reports the look, but its timing was not confirmed.`;
  if (result.readback === 'matches') return `${name} now reports the requested change, but its reply was lost.`;
  if (reason === 'wifi-pending') return `${name} is still joining Wi-Fi.`;
  if (reason === 'unconfirmed') return `${name} did not confirm the change.`;
  if (reason === 'lights-busy') return `Stop the light test or other lights tool on ${name} first.`;
  if (reason === 'stream-active') return `A live stream is driving ${name}. Stop it at its source, then Look again.`;
  if (reason === 'preview-stop') return `Could not stop the preview on ${name}. Check the connection and try again.`;
  if (reason === 'preview-changed') return `The card or project for ${name} changed. Look again before sending another change.`;
  if (reason === 'wrong-card') return `A different card answered for ${name}. Look again before sending another change.`;
  if (reason === 'card-restarted') return `${name} restarted. Look again before sending another change.`;
  return `${name} did not answer.`;
}

// One sentence after a send, for example "Changed on 2 of 3. Rings was not found on this network."
export function sendSentence(results) {
  const total = results.length;
  const changed = results.filter(result => result.status === 'changed').length;
  const names = status => results.filter(result => result.status === status && !pieceCheckHint(result.reason)).map(result => result.name);
  const ready = names('ready');
  const parts = ready.length ? [`${joinNames(ready)} ready. No change sent.`] : [`Changed on ${changed} of ${total}.`];
  const missing = names('not-found');
  if (missing.length) parts.push(`${joinNames(missing)} ${missing.length === 1 ? 'was' : 'were'} not found on this network.`);
  const skipped = results.filter(result => result.status === 'skipped' && !result.lookName).map(result => result.name);
  if (skipped.length) parts.push(`${joinNames(skipped)} ${skipped.length === 1 ? 'does' : 'do'} not have that look.`);
  for (const result of results) if (result.status === 'skipped' && result.lookName) {
    parts.push(`${result.name} does not have the look ${result.lookName}.`);
  }
  for (const result of results) if (result.status === 'failed' || pieceCheckHint(result.reason)) parts.push(controlFailureSentence(result));
  return parts.join(' ');
}

// What to say when nothing was found at all. On an https page the browser may
// have refused the local requests, which this module cannot tell apart from
// pieces that are simply not there, so the sentence names what to try.
export function nothingFoundSentence({ secure = false, answer = 'unknown' } = {}) {
  if (secure && answer === 'denied') return BROWSER_REFUSED_SENTENCE;
  return secure ? NOT_REACHED_SENTENCE : 'No pieces were found on this network.';
}

// ---- scenes ----
// A scene is a named snapshot of a place:
//   { version: 1, pieces: [{ artworkId, lookId, lookName, brightness }], playing }
// null leaves that part of a piece alone. Taking one reads nothing new: it uses
// the pieces the panel already holds. Recalling one is a round of ordinary
// writes, sent because a person pressed the scene.

const isNumber = value => typeof value === 'number' && Number.isFinite(value);

// The scene a panel's pieces make right now. Only pieces that were reached.
// playing is true or false only when every reached piece agrees.
export function sceneFromPieces(pieces) {
  const reached = (Array.isArray(pieces) ? pieces : []).filter(piece => piece.reachable);
  const plays = reached.map(piece => piece.playing === true);
  const playing = !reached.length ? null : plays.every(Boolean) ? true : plays.some(Boolean) ? null : false;
  return {
    version: 1,
    pieces: reached.map(piece => {
      const look = piece.looks.find(entry => entry.id === piece.currentLookId);
      return {
        artworkId: piece.artworkId,
        lookId: text(piece.currentLookId) || null,
        lookName: look ? look.name : null,
        brightness: isNumber(piece.brightness) ? unit(piece.brightness) : null,
      };
    }),
    playing,
  };
}

// Count the pieces that were in the saved mood, even when today's group is
// smaller. An unlinked or removed piece has no command route here.
export function sceneMembers(scene, pieces, linked) {
  const ids = new Set((scene?.pieces || []).map(item => item.artworkId));
  const list = [];
  for (const piece of pieces) {
    if (!ids.delete(piece.artworkId)) continue;
    list.push(!linked || linked.includes(piece.artworkId) ? piece
      : notFound({ id: piece.artworkId, name: piece.name, cardId: piece.cardId }, 'scene-unlinked'));
  }
  for (const id of ids) list.push(notFound({ id, name: 'One saved piece' }, 'scene-removed'));
  return list;
}

// For each piece of the panel that the scene names: the writes to send, in
// order (look, brightness, play or pause), and what cannot be done.
//   plans:    [{ piece, actions }] for pieces that were reached
//   problems: [{ artworkId, name, kind: 'not-reached' | 'no-look', lookName? }]
// A look is matched by name first, then by id. Brightness is clamped by
// controlBody, as everywhere else.
export function sceneActions(scene, pieces) {
  const plans = [];
  const problems = [];
  const byId = new Map((Array.isArray(pieces) ? pieces : []).map(piece => [piece.artworkId, piece]));
  for (const entry of Array.isArray(scene?.pieces) ? scene.pieces : []) {
    const piece = byId.get(entry.artworkId);
    if (!piece) continue;
    if (!piece.reachable) {
      problems.push({ artworkId: piece.artworkId, name: piece.name, kind: 'not-reached' });
      continue;
    }
    const actions = [];
    const wantsLook = text(entry.lookName) || text(entry.lookId);
    if (wantsLook) {
      const id = (text(entry.lookName) && lookIdFor(piece, entry.lookName))
        || (text(entry.lookId) && piece.looks.some(look => look.id === text(entry.lookId)) ? text(entry.lookId) : null);
      if (id) actions.push({ kind: 'look-id', lookId: id });
      else problems.push({ artworkId: piece.artworkId, name: piece.name, kind: 'no-look', lookName: text(entry.lookName) || text(entry.lookId) });
    }
    if (isNumber(entry.brightness)) actions.push({ kind: 'brightness', value: entry.brightness });
    if (typeof scene.playing === 'boolean') actions.push({ kind: 'playlist', verb: scene.playing ? 'play' : 'pause' });
    plans.push({ piece, actions });
  }
  return { plans, problems };
}

// Send a scene. Pieces run in parallel; each piece's own writes run in order and
// stop at its first failure. Answers one result per piece the scene names:
//   { artworkId, name, status: 'changed' | 'partial' | 'skipped' | 'failed' | 'not-found', lookName?, actions }
// changed: everything asked was done. partial: done, except the look the piece
// does not have. skipped: nothing to do on this piece.
export async function recallScene(scene, pieces, options = {}) {
  const { plans, problems } = sceneActions(scene, pieces);
  const dispatch = () => Promise.all(plans.map(async ({ piece, actions }) => {
    const base = { artworkId: piece.artworkId, name: piece.name, actions: [] };
    const refusal = options.reservation?.failures.get(piece.artworkId);
    if (refusal) return { ...base, ...refusal };
    if (options.reservation?.stopped) return { ...base, status: 'ready' };
    const missing = problems.find(problem => problem.artworkId === piece.artworkId && problem.kind === 'no-look');
    for (const action of actions) {
      const result = await sendToOne(piece, action, options);
      if (result.status !== 'changed') return { ...base, ...result, ...(missing ? { lookName: missing.lookName } : {}) };
      base.actions.push(action);
    }
    if (missing) return { ...base, status: base.actions.length ? 'partial' : 'skipped', lookName: missing.lookName };
    return { ...base, status: actions.length ? 'changed' : 'skipped' };
  }));
  const sent = await (pieces.length > 1 ? withPlaceDispatch(options.reservation, dispatch) : dispatch());
  const byId = new Map(sent.map(result => [result.artworkId, result]));
  const unreached = new Map(problems.filter(problem => problem.kind === 'not-reached').map(problem => [problem.artworkId, problem]));
  // One result per piece the scene names, in the scene's order.
  return (Array.isArray(scene?.pieces) ? scene.pieces : [])
    .map(entry => byId.get(entry.artworkId) || (unreached.has(entry.artworkId)
      ? { artworkId: entry.artworkId, name: unreached.get(entry.artworkId).name, status: 'not-found', actions: [],
        ...options.reservation?.failures.get(entry.artworkId) }
      : null))
    .filter(Boolean);
}

// One plain sentence, for example "Evening is on all 3 pieces." or
// "Evening is on 2 of 3 pieces. Tree was not reached. Lotus does not have the look Ember."
export function sceneSentence(results, sceneName) {
  const label = text(sceneName) || 'The mood';
  const total = results.length;
  if (!total) return `${label} has no pieces here.`;
  const on = results.filter(result => result.status === 'changed').length;
  const plural = total === 1 ? 'piece' : 'pieces';
  const parts = [on === total ? `${label} is on ${total === 1 ? 'the' : `all ${total}`} ${plural}.` : `${label} is on ${on} of ${total} ${plural}.`];
  const specific = result => pieceCheckHint(result.reason) || result.reason?.startsWith('controller-') || result.readback === 'matches';
  const unreached = results.filter(result => !specific(result) && (result.status === 'not-found' || result.status === 'failed')).map(result => result.name);
  if (unreached.length) parts.push(`${joinNames(unreached)} ${unreached.length === 1 ? 'was' : 'were'} not reached.`);
  for (const result of results) {
    if (specific(result)) parts.push(controlFailureSentence(result));
    if (result.lookName && (result.status === 'partial' || result.status === 'skipped')) parts.push(`${result.name} does not have the look ${result.lookName}.`);
  }
  return parts.join(' ');
}
