// The daily check: a piece asks once a day whether something is new for it, and
// this file decides the answer. Pure on purpose: the clock, the rows and the
// published card software all come in as arguments, and nothing here reads or
// writes. The rows are kept by dailyCheckService.js.
// Contract: docs/card-daily-check.md, section 3.
//
// A piece, as this file knows it (see pieceFromRow):
//   { id, name, position, cardId, publishedRevision, installedRevision,
//     projectId, ownerSetVersion, on, state, build, software }
import { cardRewire } from '../../../../src/lib/cardRewireRule.js';
import { LibraryValidationError } from './validation.js';

export const CHECK_BODY_MAX = 32 * 1024;
export const BUILD_BODY_MAX = 256 * 1024;
export const BUILD_CONFIG_MAX = 65536;
const FILES_MAX = 88 * 1024;
const EVIDENCE_MAX = 24 * 1024;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// The card holds nextInS to the same limits.
export const NEXT_MIN_S = 300;
export const NEXT_MAX_S = 90000;
export const NIGHT_MINUTE = 3 * 60 + 30;
const SPREAD_MINUTES = 40;
// While linked pieces wait for each other.
export const REASK_S = 600;
const WAIT_MAX_MS = 2 * HOUR;
export const SWITCH_AHEAD_MS = 15 * MINUTE;
const SWITCH_NOW_S = 5;
// A piece this late for its own ask is not going to hear the moment in time.
const LATE_MS = 10 * MINUTE;
const TRIES = 2;
const REST_MS = 6 * HOUR;
const ASKS_PER_HOUR = 20;

// ---- small readers. A card's report is not trusted: only these come out.

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
const text = (value, max) => (typeof value === 'string' ? value.replace(CONTROL, ' ').trim().slice(0, max) : '');
const whole = (value, min = 0) => (Number.isSafeInteger(value) && value >= min ? value : null);
const HEX64 = /^[0-9a-f]{64}$/;
const OFFER_ID = /^[a-z0-9-]{1,40}$/;
const RESULTS = ['installed', 'refused', 'failed', 'returned'];
const FAILED = ['refused', 'failed', 'returned'];

function fail(message, code = 'invalid_request', status = 400) {
  throw new LibraryValidationError(code, message, status);
}

/** { look, brightness, state } as a card reports it, or null when it does not fit. */
export function cleanResume(value) {
  if (!isRecord(value)) return null;
  const look = text(value.look, 65);
  const { brightness, state } = value;
  if (look.length > 64 || typeof brightness !== 'number' || !(brightness >= 0 && brightness <= 1)) return null;
  if (!['playing', 'paused', 'off'].includes(state)) return null;
  return { look, brightness: Math.round(brightness * 1000) / 1000, state };
}

const OUTPUTS_MAX = 16;
const SEGMENTS_MAX = 64;
function cleanOutputs(value) {
  return (Array.isArray(value) ? value : []).slice(0, OUTPUTS_MAX).filter(isRecord).map(output => ({
    id: text(output.id, 64),
    pin: whole(output.pin ?? output.gpio) ?? 0,
    pixels: whole(output.pixels ?? output.count) ?? 0,
    segments: (Array.isArray(output.segments) ? output.segments : []).slice(0, SEGMENTS_MAX).filter(isRecord).map(segment => ({
      id: text(segment.id, 64), count: whole(segment.count) ?? 0, direction: segment.direction === 'reverse' ? 'reverse' : 'forward',
    })),
  }));
}

/** "18:400|16:200": which pins hold how many lights. Two pieces of paper that must agree before anything is sent. */
export function wiringOf(outputs) {
  return cleanOutputs(outputs).map(output => `${output.pin}:${output.pixels}`).join('|');
}

// What something would be wrong with the piece, in one word, from what it says itself.
function troubleOf(info, status) {
  if (info.safeMode === true || status.safeMode === true) return 'safe-mode';
  if (info.outputReady === false || status.outputReady === false) return 'lights';
  const crash = isRecord(status.lastCrash) ? status.lastCrash : info.lastCrash;
  const kept = isRecord(status.crash) ? status.crash : info.crash;
  return isRecord(crash) && crash.reason === 'brownout' && isRecord(kept) && Number(kept.bootsSince) <= 2 ? 'power' : '';
}

/**
 * The body of POST /api/piece/check. Only what is named here is kept, so a
 * network name or address in the report is never stored.
 */
export function readCheckBody(body) {
  if (!isRecord(body) || body.v !== 1) fail('The check is not a version this website understands.');
  if (!isRecord(body.info)) fail('The check must carry what the card holds.');
  const { info } = body;
  const status = isRecord(body.status) ? body.status : {};
  const staged = text(body.staged, 41);
  if (staged && !OFFER_ID.test(staged)) fail('The staged offer is not valid.');
  const last = isRecord(body.last) && OFFER_ID.test(body.last.offer || '') && RESULTS.includes(body.last.result)
    ? { offer: body.last.offer, result: body.last.result, reason: text(body.last.reason, 160) } : null;
  const capabilities = isRecord(info.capabilities) ? info.capabilities : {};
  const evidence = {
    buildId: text(info.buildId, 64),
    capabilities,
    ...(isRecord(info.recipeCapabilities) ? { recipeCapabilities: info.recipeCapabilities } : {}),
    ...(Array.isArray(info.kaleidoscopeMappings) ? { kaleidoscopeMappings: info.kaleidoscopeMappings.slice(0, 32) } : {}),
    limits: isRecord(info.limits) ? info.limits : {},
    outputs: cleanOutputs(info.outputs),
    ledType: text(info.ledType, 32),
    ...(isRecord(info.pixelCapacity) ? { pixelCapacity: info.pixelCapacity } : {}),
    ...(info.knownGoodProject === false ? { knownGoodProject: false } : {}),
    ...(info.provisionalSetup === true ? { provisionalSetup: true } : {}),
    maxMilliamps: whole(info.maxMilliamps, 1) ?? 0,
    maxMilliampsSource: text(info.maxMilliampsSource, 16),
    projectRevision: whole(info.projectRevision) ?? 0,
    piece: { id: text(info.piece?.id, 128) },
  };
  if (JSON.stringify(evidence).length > EVIDENCE_MAX) fail('The check is too large.', 'payload_too_large', 413);
  const fingerprint = text(info.projectFingerprint, 96);
  return {
    cardId: text(body.cardId, 64),
    staged,
    last,
    evidence,
    facts: {
      build: whole(info.buildNumber, 1),
      version: /^[A-Za-z\d][A-Za-z\d._+-]{0,31}$/.test(info.firmwareVersion || '') ? info.firmwareVersion : '',
      documentId: evidence.piece.id,
      fingerprint: HEX64.test(fingerprint) ? fingerprint : '',
      cardRevision: evidence.projectRevision,
      ceiling: evidence.maxMilliampsSource === 'config' ? evidence.maxMilliamps : 0,
      wiring: wiringOf(evidence.outputs),
      selfInstall: Number(capabilities.selfInstall) >= 1,
      trouble: troubleOf(info, status),
    },
    resume: cleanResume(status.resume),
  };
}

/** Names what a version was prepared for. Another card, card software or wiring gives another key. */
export async function evidenceKey(evidence, cryptoImpl = globalThis.crypto) {
  const { firmwareVersion: _version, buildId: _build, ...recipes } = evidence.recipeCapabilities || {};
  const told = JSON.stringify([evidence.capabilities, recipes, evidence.limits, evidence.outputs, evidence.ledType, evidence.piece?.id]);
  const digest = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(told)));
  return [...digest.slice(0, 8)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// ---- a prepared version, from a browser

// Why a version could not be prepared. The sentences are in src/lib/dailyCheckWords.js.
export const BUILD_PROBLEMS = ['wiring-changed', 'recordings', 'different-project', 'card-unsupported', 'storage-full', 'invalid-project'];

const base64Bytes = value => {
  try { return Uint8Array.from(atob(value), char => char.charCodeAt(0)); } catch { return null; }
};
const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
export const sha256Hex = async (bytes, cryptoImpl = globalThis.crypto) => hex(new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes)));

/** The body of PUT /artworks/:id/daily-check/build. */
export async function readBuildBody(body) {
  const allowed = ['revision', 'ownerSetVersion', 'evidenceKey', 'problem', 'config', 'files'];
  if (!isRecord(body) || Object.keys(body).some(key => !allowed.includes(key))) fail('The prepared version is not supported.');
  const made = {
    revision: whole(body.revision, 1), ownerSetVersion: whole(body.ownerSetVersion), evidenceKey: text(body.evidenceKey, 32),
  };
  if (made.revision === null || made.ownerSetVersion === null || !/^[0-9a-f]{16}$/.test(made.evidenceKey)) fail('Say what this version was prepared from.');
  if (body.problem !== undefined) {
    if (!BUILD_PROBLEMS.includes(body.problem)) fail('That reason is not known.');
    return { ...made, problem: body.problem, documentId: null, fingerprint: null, wiring: null, config: null, files: null };
  }
  const { config } = body;
  const fits = isRecord(config) && isRecord(config.led) && Array.isArray(config.led.outputs) && config.led.outputs.length > 0
    && typeof config.piece?.id === 'string' && HEX64.test(config.projectFingerprint || '');
  if (!fits) fail('The prepared version could not be read.');
  const configText = JSON.stringify(config);
  if (new TextEncoder().encode(configText).length > BUILD_CONFIG_MAX) fail('The prepared version is too large.', 'payload_too_large', 413);
  const files = Array.isArray(body.files) ? body.files : [];
  if (files.length > 1) fail('At most one table goes with a version.');
  const kept = [];
  for (const file of files) {
    const bytes = isRecord(file) && typeof file.data === 'string' && file.data.length <= FILES_MAX ? base64Bytes(file.data) : null;
    if (!bytes || file.kind !== 'positions' || !HEX64.test(file.sha256 || '') || file.file !== `/positions/${file.sha256}.lwpos`
      || await sha256Hex(bytes) !== file.sha256) fail('The table could not be read.');
    kept.push({ kind: 'positions', file: file.file, sha256: file.sha256, bytes: bytes.length, data: file.data });
  }
  if (config.shapeMap?.sha && config.shapeMap.sha !== kept[0]?.sha256) fail('The table for this version is missing.');
  return {
    ...made, problem: null, documentId: config.piece.id.slice(0, 128), fingerprint: config.projectFingerprint,
    wiring: wiringOf(config.led.outputs), config: configText, files: JSON.stringify(kept),
  };
}

// The parts of a card config that only say what plays.
const LOOKS_ONLY = [
  'projectRevision', 'projectFingerprint', 'looks', 'patterns', 'startupPatternId', 'recipes', 'reactions', 'palettes', 'flows',
  'shapeMap', 'playlist', 'timeline', 'zoneSets', 'syncZones',
];

/** Whether another prepared version changes only looks. Someone who lives with a piece may prepare no more than that. */
export function onlyLooksDiffer(before, after) {
  if (!before?.config || !after.config) return false;
  const fixed = [before, after].map(build => {
    const config = JSON.parse(build.config);
    for (const key of LOOKS_ONLY) delete config[key];
    if (config.controls?.encoder) delete config.controls.encoder.patternCycleIds;
    config.zones = (config.zones || []).map(zone => ({ id: zone.id, ranges: zone.ranges }));
    return Object.entries(config).map(([key, value]) => `${key}:${JSON.stringify(value)}`).sort().join();
  });
  return fixed[0] === fixed[1];
}

/** The text of the config as this card gets it: one revision on, and the power limit it already holds. */
export function configFor(build, { cardRevision, ceiling }) {
  const config = JSON.parse(build.config);
  config.projectRevision = cardRevision + 1;
  if (ceiling) config.led.maxMilliamps = ceiling;
  return JSON.stringify(config);
}

// ---- when to ask next

function minuteOfDay(at, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const read = type => Number(parts.find(part => part.type === type)?.value);
  return read('hour') * 60 + read('minute') + read('second') / 60;
}

export function knownTimeZone(value) {
  if (typeof value !== 'string' || !value || value.length > 64) return '';
  try { minuteOfDay(0, value); return value; } catch { return ''; }
}

// A stable number from 0 to `size` for a name, so the same piece asks at the same minute every night.
function spreadOf(name, size) {
  let hash = 2166136261;
  for (const char of String(name)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash % size;
}

/**
 * Seconds until this piece's next night ask: about 03:30 where it hangs, spread
 * over 40 minutes. Pieces of one place ask within ten minutes of each other, so
 * linked pieces do not wait long. A piece that asked in the hour before its
 * minute has asked for tonight.
 */
export function secondsToNight({ nowMs, timeZone, pieceId, placeId }) {
  const zone = knownTimeZone(timeZone) || 'UTC';
  const wanted = NIGHT_MINUTE + spreadOf(placeId || pieceId, SPREAD_MINUTES - 10) + spreadOf(pieceId, 10);
  const ahead = at => (((wanted - minuteOfDay(at, zone)) % 1440) + 1440) % 1440;
  let at = nowMs + ahead(nowMs) * MINUTE;
  if (at - nowMs < HOUR) at += DAY;
  // The night the clocks change is an hour longer or shorter.
  const off = ahead(at);
  at += (off > 720 ? off - 1440 : off) * MINUTE;
  return Math.min(NEXT_MAX_S, Math.max(NEXT_MIN_S, Math.round((at - nowMs) / SECOND)));
}

// ---- what waits for a piece

const FAILURE_KEY = /^p\d+-/;
// The same content under another card revision is still the same content.
const failureKey = offerId => String(offerId).replace(FAILURE_KEY, 'p-');

/** p<revision on the card after it>-<content>-<power limit>. */
export function projectOfferId(piece) {
  return `p${(piece.state.cardRevision || 0) + 1}-${piece.build.fingerprint.slice(0, 20)}-${(piece.state.ceiling || 0).toString(36)}`;
}
export const softwareOfferId = software => `s${software.build}-${text(software.buildId, 64).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}`;

function withFailures(piece, offerId, nowMs, ready) {
  const failure = piece.state.failures?.[failureKey(offerId)];
  if (failure?.count >= TRIES) return { status: 'gave-up', offerId };
  if (failure && nowMs - failure.at < REST_MS) return { status: 'resting', offerId };
  return { status: ready, offerId };
}

/** Is the prepared version still the one that should be on the piece? */
export function buildIsCurrent(piece) {
  const { build } = piece;
  return Boolean(build) && build.projectId === piece.projectId && build.revision === piece.publishedRevision && build.ownerSetVersion === piece.ownerSetVersion;
}

/**
 * The looks that wait for this piece: { status, offerId? }
 *   none        nothing was sent
 *   holds       it already has them
 *   unprepared  a browser still has to prepare them
 *   problem     they cannot go by themselves (problem says why)
 *   ready / resting / gave-up
 */
export function projectWaiting(piece, nowMs) {
  const { state, build } = piece;
  if (!piece.publishedRevision) return { status: 'none' };
  if (!piece.on) {
    // It cannot be reached. A browser's report is all there is to go by.
    return { status: piece.installedRevision === piece.publishedRevision ? 'holds' : 'off' };
  }
  if (!state.askedAt || !buildIsCurrent(piece)) return { status: 'unprepared' };
  if (build.problem) return { status: 'problem', problem: build.problem };
  if (state.fingerprint === build.fingerprint && state.documentId === build.documentId) return { status: 'holds' };
  // It took this once and reports something else under the same content.
  if (state.took && state.took.wanted === build.fingerprint && state.took.reports === state.fingerprint) return { status: 'holds' };
  if (state.documentId !== build.documentId) return { status: 'problem', problem: 'different-project' };
  if (state.wiring !== build.wiring) return { status: 'problem', problem: 'wiring-changed' };
  return withFailures(piece, projectOfferId(piece), nowMs, 'ready');
}

/**
 * The card software that waits. `published` is the signed release on the
 * website: only that one exists, so a wish for an older number waits as it is.
 */
export function softwareWaiting(piece, published, nowMs) {
  const { software, state } = piece;
  if (!software || !piece.on || !state.askedAt || (state.build || 0) >= software.build) return { status: 'none' };
  if (!state.selfInstall) return { status: 'cannot' };
  // Only a check knows the published release; what it found is kept for the screens.
  if (published ? published.build !== software.build : state.softwareReplaced === software.build) return { status: 'replaced' };
  return withFailures(piece, softwareOfferId(software), nowMs, 'ready');
}

/** The pieces that change together with this one, itself included. A piece on its own is a list of one. */
export function linkedWith(piece, pieces, linked) {
  const withCard = pieces.filter(item => item.cardId);
  const group = linked ? linked.map(id => withCard.find(item => item.id === id)).filter(Boolean)
    : [...withCard].sort((a, b) => a.position - b.position);
  return group.length > 1 && group.some(item => item.id === piece.id) ? group : [piece];
}

/** What this group is busy with: card software first, then looks. */
export function groupWork(group, published, nowMs) {
  const software = group.map(piece => ({ piece, ...softwareWaiting(piece, published, nowMs) }));
  if (software.some(item => item.status === 'ready' || item.status === 'resting')) {
    return { kind: 'software', ready: software.filter(item => item.status === 'ready'), held: software.filter(item => item.status === 'resting') };
  }
  const looks = group.map(piece => ({ piece, ...projectWaiting(piece, nowMs) }));
  return {
    kind: 'project',
    ready: looks.filter(item => item.status === 'ready'),
    held: looks.filter(item => !['ready', 'none', 'holds'].includes(item.status)),
  };
}

export const holdsWhatWasSent = (piece, nowMs) => piece.on && projectWaiting(piece, nowMs).status === 'holds';

const askAt = piece => piece.state.nextAt || 0;
const hasStaged = item => item.piece.state.staged === item.offerId;
// It has the files and asks again before a moment set now.
const hearsInTime = (item, nowMs) => hasStaged(item) && askAt(item.piece) >= nowMs - LATE_MS && askAt(item.piece) <= nowMs + SWITCH_AHEAD_MS;

// ---- taking in a report

function noteResult(state, check, piece, nowMs) {
  const { last } = check;
  if (!last) return state;
  const known = state.last && state.last.offer === last.offer && state.last.result === last.result && state.last.reason === last.reason;
  // The card repeats its last result until there is another. It counts again
  // only when that offer was made again and the card is not holding it.
  const again = known && state.offered === last.offer && check.staged !== last.offer && FAILED.includes(last.result);
  if (known && !again) return state;
  const next = { ...state, last: { ...last, at: nowMs, kind: last.offer.startsWith('s') ? 'software' : 'project', revision: state.offeredRevision ?? null }, switchAt: null };
  if (FAILED.includes(last.result)) {
    const key = failureKey(last.offer);
    // A refusal is a decision, and so is a project the card had to take back: the
    // card never tries those again. Anything else may have been a bad night.
    const final = last.result === 'refused' || (last.result === 'returned' && next.last.kind === 'project');
    const failures = { ...state.failures, [key]: { count: final ? TRIES : (state.failures?.[key]?.count || 0) + 1, at: nowMs } };
    next.failures = Object.fromEntries(Object.entries(failures).sort((a, b) => b[1].at - a[1].at).slice(0, 4));
  } else if (next.last.kind === 'project' && piece.build?.fingerprint?.startsWith(failureKey(last.offer).split('-')[1])) {
    next.took = { wanted: piece.build.fingerprint, reports: check.facts.fingerprint };
  }
  return next;
}

/** May this ask be answered? One a minute, unless it brings news, and never more than twenty in an hour. */
export function askAllowed(state, check, nowMs) {
  const recent = (state.recent || []).filter(at => nowMs - at < HOUR);
  if (recent.length >= ASKS_PER_HOUR) return false;
  if (!state.askedAt || nowMs - state.askedAt >= MINUTE) return true;
  return check.staged !== (state.staged || '') || Boolean(check.last && (check.last.offer !== state.last?.offer || check.last.result !== state.last?.result));
}

/** The state of a piece once its report is taken in, before anything is decided. */
export function takeReport({ state, check, piece, key, timeZone, nowMs }) {
  const heard = noteResult(state, check, piece, nowMs);
  return {
    ...heard, ...check.facts,
    evidenceKey: key,
    timeZone: knownTimeZone(timeZone) || heard.timeZone || '',
    askedAt: nowMs,
    recent: [...(state.recent || []).filter(at => nowMs - at < HOUR), nowMs],
    staged: check.staged,
  };
}

/**
 * The answer to one ask. `piece` already holds the report (takeReport), and is
 * in `pieces`, the pieces of its place. Answers
 *   { answer: { nextInS, switchInS }, offer: null | { id, kind, software? }, state, round }
 * where `round` is null when the place's round stays as it is.
 */
export function decide({ piece, pieces, linked, round, published, placeId, nowMs }) {
  const all = pieces.map(item => (item.id === piece.id ? piece : item));
  const group = linkedWith(piece, all, linked);
  const { kind, ready, held } = groupWork(group, published, nowMs);
  const mine = ready.find(item => item.piece.id === piece.id);
  const night = secondsToNight({ nowMs, timeZone: piece.state.timeZone, pieceId: piece.id, placeId });
  const finish = ({ nextInS = night, switchInS = null, offer = null, round: nextRound = null, waitSince = null }) => ({
    answer: { nextInS, switchInS },
    offer,
    round: nextRound,
    state: {
      ...piece.state, waitSince,
      softwareReplaced: softwareWaiting(piece, published, nowMs).status === 'replaced' ? piece.software.build : null,
      nextAt: nowMs + nextInS * SECOND,
      switchAt: switchInS === null ? null : nowMs + switchInS * SECOND,
      offered: offer?.id || '',
      offeredRevision: offer?.kind === 'project' ? piece.build.revision : null,
    },
  });
  if (!mine) return finish({});
  const offer = { id: mine.offerId, kind, ...(kind === 'software' ? { software: piece.software } : {}) };
  // It downloads now and asks again by itself when it has everything.
  if (!hasStaged(mine)) return finish({ offer, nextInS: REASK_S, waitSince: piece.state.waitSince ?? null });

  const change = switchInS => ({ offer, switchInS, nextInS: Math.min(NEXT_MAX_S, switchInS + 900) });
  // The moment was already set: keep it, and a piece that missed it changes now.
  if (round?.switchAt && round.members?.[piece.id] === mine.offerId) {
    return finish(change(Math.max(SWITCH_NOW_S, Math.round((round.switchAt - nowMs) / SECOND))));
  }
  const others = ready.filter(item => item !== mine);
  const missing = others.filter(item => !hearsInTime(item, nowMs));
  if (!missing.length && !held.length) {
    if (!others.length) return finish(change(SWITCH_NOW_S));
    const members = Object.fromEntries(ready.map(item => [item.piece.id, item.offerId]));
    return finish({ ...change(SWITCH_AHEAD_MS / SECOND), round: { switchAt: nowMs + SWITCH_AHEAD_MS, members } });
  }
  // All or wait. Ask again soon only while another piece is about to ask too.
  const since = nowMs - (piece.state.waitSince || 0) < 12 * HOUR ? piece.state.waitSince : nowMs;
  const left = WAIT_MAX_MS - (nowMs - since);
  const soon = left > 0 && !held.length && missing.every(item => askAt(item.piece) >= nowMs - 3 * LATE_MS && askAt(item.piece) <= nowMs + left);
  return finish({ offer, nextInS: soon ? REASK_S : night, waitSince: since });
}

// ---- what people see

/** A row of the store as a piece. `text` columns are JSON. */
export function pieceFromRow(row) {
  const read = value => { try { return value ? JSON.parse(value) : null; } catch { return null; } };
  return {
    id: row.id, name: row.name, position: row.position ?? 0, placeId: row.place_id, cardId: row.card_id ?? null,
    projectId: row.project_id,
    publishedRevision: row.published_revision ?? null,
    installedRevision: row.installed_revision ?? null,
    ownerSetVersion: row.owner_set_version ?? 0,
    on: Boolean(row.token_hash) && Boolean(row.card_id) && row.token_card_id === row.card_id,
    turnedOnAt: row.turned_on_at ?? null,
    state: read(row.daily_state) || {},
    software: read(row.software),
    build: row.build_revision ? {
      projectId: row.build_project_id, revision: row.build_revision, ownerSetVersion: row.build_owner_set_version,
      evidenceKey: row.build_evidence_key, documentId: row.build_document_id ?? null, fingerprint: row.build_fingerprint ?? null,
      wiring: row.build_wiring ?? null, problem: row.build_problem ?? null,
    } : null,
  };
}

export function linkedFromPayload(payload) {
  if (!payload) return null;
  try { const { linked } = JSON.parse(payload); return Array.isArray(linked) ? linked : null; } catch { return null; }
}

const iso = ms => (ms ? new Date(ms).toISOString() : null);

/** Must a browser prepare what is sent? Also when the card learned something since. */
export function needsBuild(piece) {
  return piece.on && Boolean(piece.publishedRevision) && Boolean(piece.state.evidenceKey)
    && (!buildIsCurrent(piece) || piece.build.evidenceKey !== piece.state.evidenceKey);
}

/** The check of one artwork, for the maker. */
export function dailyCheckView(piece, pieces, linked, nowMs) {
  const { state } = piece;
  if (!piece.on) return piece.software ? { on: false, software: piece.software.build } : { on: false };
  const group = linkedWith(piece, pieces, linked);
  const work = groupWork(group, null, nowMs);
  const mine = work.ready.find(item => item.piece.id === piece.id);
  const looks = projectWaiting(piece, nowMs);
  const software = softwareWaiting(piece, null, nowMs);
  const others = [...work.ready, ...work.held].filter(item => item.piece.id !== piece.id);
  const silent = item => item.status === 'ready' && askAt(item.piece) < nowMs - HOUR;
  const inTheWay = mine ? others.filter(item => item.status !== 'ready' || silent(item)).map(item => ({
    id: item.piece.id, name: item.piece.name, why: item.status === 'ready' ? 'silent' : item.status, askedAt: iso(item.piece.state.askedAt),
  })) : [];
  return {
    on: true,
    turnedOnAt: piece.turnedOnAt,
    askedAt: iso(state.askedAt),
    nextAt: iso(state.nextAt),
    build: state.build ?? null,
    version: state.version || null,
    canSelfInstall: state.selfInstall === true,
    // What this piece waits for, and with how many pieces it changes.
    waiting: mine ? {
      kind: work.kind, staged: hasStaged(mine), switchAt: iso(state.switchAt), pieces: work.ready.length + work.held.length,
      ...(work.kind === 'software' ? { build: piece.software.build } : { revision: piece.build.revision, ownLooks: piece.installedRevision === piece.build.revision }),
    } : null,
    inTheWay,
    looks: looks.status,
    ...(looks.problem ? { problem: looks.problem } : {}),
    software: piece.software?.build ?? null,
    softwareStatus: software.status,
    last: state.last ? { result: state.last.result, kind: state.last.kind, revision: state.last.revision ?? null, reason: state.last.reason, at: iso(state.last.at) } : null,
    trouble: state.trouble || null,
    needsBuild: needsBuild(piece),
    prepare: prepareKey(piece),
  };
}

// Changes when there is something new to prepare, so a browser tries each once.
const prepareKey = piece => `${piece.ownerSetVersion}.${piece.state.evidenceKey || ''}`;

/** The same for someone who lives with the piece: nothing about other pieces, cards or numbers. */
export function customerCheckView(piece, pieces, linked, nowMs) {
  if (!piece.on) return { on: false };
  const view = dailyCheckView(piece, pieces, linked, nowMs);
  const arriving = view.waiting?.kind === 'project' && !view.inTheWay.length && nowMs - (piece.state.askedAt || 0) < 2 * DAY;
  return {
    on: true,
    line: arriving ? 'tonight' : view.looks === 'holds' ? 'up-to-date' : null,
    // Only looks may be prepared here, on top of a version the maker's browser prepared.
    needsBuild: view.needsBuild && piece.build?.revision === piece.publishedRevision && !piece.build.problem,
    prepare: prepareKey(piece),
  };
}

/** { build } of PUT /artworks/:id/daily-check/software: a build number, or null to stop. */
export function validateSoftwareBody(body) {
  if (!isRecord(body) || Object.keys(body).some(key => key !== 'build') || (body.build !== null && whole(body.build, 1) === null)) {
    fail('Say which card software to send.');
  }
  return body.build;
}

/** Would the card only stage this for a light check? The browser asks too; the card has the last word. */
export function rewires(evidence, configText) {
  return cardRewire(evidence, { config: JSON.parse(configText) }, evidence.capabilities).staged;
}
