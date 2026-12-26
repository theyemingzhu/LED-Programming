// The daily check over a store. dailyCheck.js decides; this file reads the rows,
// takes in the report, writes what was decided and shapes the answers. Both
// stores (D1 and memory) give it the same few reads and writes as `io`, so the
// rules exist once.
// Contract: docs/card-daily-check.md, section 3.
import {
  askAllowed, configFor, customerCheckView, dailyCheckView, decide, evidenceKey, holdsWhatWasSent, linkedFromPayload,
  needsBuild, onlyLooksDiffer, pieceFromRow, projectOfferId, rewires, sha256Hex, takeReport,
} from './dailyCheck.js';

const MANIFEST_URL = '/firmware/release-manifest.json';

/** The one signed release on the website, as { build, version, buildId }, or null. */
export async function publishedRelease(env, request) {
  try {
    const response = await env.ASSETS.fetch(new URL(MANIFEST_URL, request.url));
    const { buildNumber, firmwareVersion, buildId } = await response.json();
    return Number.isSafeInteger(buildNumber) && buildNumber > 0 && typeof firmwareVersion === 'string' && typeof buildId === 'string'
      ? { build: buildNumber, version: firmwareVersion, buildId } : null;
  } catch {
    return null;
  }
}

/**
 * io:
 *   nowMs(), fail(code, message, status)
 *   rowsOfPlace({ tokenHash } | { id })  every artwork of that place, or []
 *   readBuild(id), readEvidence(id)
 *   saveCheck({ id, tokenHash, state, evidence, seen }), saveRound({ placeId, before, payload }) -> boolean
 *   saveBuild({ id, projectId, build, identity }), saveToken({ id, cardId, tokenHash, actor, idempotencyKey })
 *   clearToken({ id, actor, idempotencyKey }), saveSoftware({ id, software, actor, idempotencyKey })
 */
export function createDailyChecks(io) {
  const notFound = () => io.fail('not_found', 'The requested library record was not found.', 404);

  async function placeOf(by) {
    const rows = await io.rowsOfPlace(by);
    const row = rows.find(item => (by.tokenHash ? item.token_hash === by.tokenHash : item.id === by.id));
    if (!row) notFound();
    return { row, piece: pieceFromRow(row), pieces: rows.map(pieceFromRow), linked: linkedFromPayload(row.linked_payload) };
  }

  async function pieceByToken(tokenHash) {
    const found = /^[0-9a-f]{64}$/.test(tokenHash || '') ? await placeOf({ tokenHash }) : notFound();
    // Turned off, or the artwork has another card since.
    if (!found.piece.on) notFound();
    return found;
  }

  /** One ask of a card. Answers { limited, body }. */
  async function checkIn({ tokenHash, check, timeZone, readPublished }) {
    let { row, piece, pieces, linked } = await pieceByToken(tokenHash);
    if (check.cardId !== piece.cardId) notFound();
    const nowMs = io.nowMs();
    if (!askAllowed(piece.state, check, nowMs)) {
      return { limited: true, body: { v: 1, nextInS: 300, offer: null, switchInS: null } };
    }
    piece.state = takeReport({ state: piece.state, check, piece, key: await evidenceKey(check.evidence), timeZone, nowMs });
    const published = pieces.some(item => item.software) ? await readPublished() : null;
    let decided;
    // Two pieces may ask in the same second. The moment one of them set stands.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const round = row.round_payload ? JSON.parse(row.round_payload) : null;
      decided = decide({ piece, pieces, linked, round, published, placeId: row.place_id, nowMs });
      if (!decided.round || await io.saveRound({ placeId: row.place_id, before: row.round_payload ?? null, payload: JSON.stringify(decided.round) })) break;
      const again = await placeOf({ id: piece.id });
      row = again.row;
      pieces = again.pieces;
      if (attempt === 2) decided = { ...decided, answer: { nextInS: 600, switchInS: null }, state: { ...decided.state, switchAt: null, nextAt: nowMs + 600000 } };
    }
    const holds = holdsWhatWasSent({ ...piece, state: decided.state }, nowMs);
    const offer = decided.offer && await fullOffer(decided.offer, piece);
    await io.saveCheck({
      id: piece.id, tokenHash, state: decided.state, evidence: check.evidence,
      seen: {
        firmwareVersion: check.facts.version || undefined,
        buildNumber: check.facts.build || undefined,
        resume: check.resume || undefined,
        installedRevision: holds && piece.build?.revision === piece.publishedRevision && piece.installedRevision !== piece.build.revision ? piece.build.revision : undefined,
      },
    });
    return { limited: false, body: { v: 1, nextInS: decided.answer.nextInS, offer, switchInS: decided.answer.switchInS } };
  }

  async function configBytes(piece) {
    const build = await io.readBuild(piece.id);
    // Prepared again since the row was read: the card asks again and gets the new one.
    if (!build?.config || build.fingerprint !== piece.build.fingerprint) notFound();
    return { build, bytes: new TextEncoder().encode(configFor(build, piece.state)) };
  }

  async function fullOffer({ id, kind, software }, piece) {
    if (kind === 'software') return { id, kind, software: { build: software.build, version: software.version, manifestUrl: MANIFEST_URL } };
    const { build, bytes } = await configBytes(piece);
    const base = `/api/piece/offer/${id}`;
    return {
      id, kind,
      config: { url: `${base}/config`, bytes: bytes.length, sha256: await sha256Hex(bytes) },
      files: JSON.parse(build.files || '[]').map(file => ({
        url: `${base}/file/${file.sha256}`, file: file.file, bytes: file.bytes, sha256: file.sha256, kind: file.kind,
      })),
    };
  }

  /** The bytes of what was offered to this card at its last ask, and of nothing else. */
  async function readOffer({ tokenHash, offerId, sha256 }) {
    const { piece } = await pieceByToken(tokenHash);
    if (piece.state.offered !== offerId || !piece.build?.fingerprint || projectOfferId(piece) !== offerId) notFound();
    const { build, bytes } = await configBytes(piece);
    if (!sha256) return { type: 'application/json', bytes };
    const file = JSON.parse(build.files || '[]').find(item => item.sha256 === sha256);
    if (!file) notFound();
    return { type: 'application/octet-stream', bytes: Uint8Array.from(atob(file.data), char => char.charCodeAt(0)) };
  }

  /** What a browser needs to prepare a version for this piece. */
  async function readDailyCheck({ id }) {
    const { piece } = await placeOf({ id });
    return {
      on: piece.on, needsBuild: needsBuild(piece), cardId: piece.cardId,
      revision: piece.publishedRevision, ownerSetVersion: piece.ownerSetVersion, evidenceKey: piece.state.evidenceKey || null,
      evidence: piece.on ? await io.readEvidence(id) : null,
    };
  }

  async function saveDailyBuild({ id, build, identity }) {
    const { piece } = await placeOf({ id });
    if (!piece.on || build.revision !== piece.publishedRevision || build.ownerSetVersion !== piece.ownerSetVersion
      || build.evidenceKey !== piece.state.evidenceKey) {
      io.fail('build_stale', 'This piece changed while the version was being prepared.', 409);
    }
    if (identity.role === 'customer') {
      const before = piece.build?.projectId === piece.projectId && piece.build.revision === build.revision ? await io.readBuild(id) : null;
      if (build.problem || !onlyLooksDiffer(before, build)) io.fail('forbidden', 'This library operation is not allowed.', 403);
    }
    const evidence = await io.readEvidence(id);
    const made = !build.problem && rewires(evidence, build.config)
      ? { ...build, problem: 'wiring-changed', config: null, files: null } : build;
    await io.saveBuild({ id, projectId: piece.projectId, build: made, identity });
    return { saved: true };
  }

  async function turnOnDailyCheck({ id, tokenHash, actor, idempotencyKey }) {
    const { piece } = await placeOf({ id });
    if (!piece.cardId) io.fail('no_card', 'This piece has no card yet.', 409);
    await io.saveToken({ id, cardId: piece.cardId, tokenHash, actor, idempotencyKey });
  }

  const turnOffDailyCheck = args => io.clearToken(args);

  async function chooseDailySoftware({ id, build, readPublished, actor, idempotencyKey }) {
    const { piece } = await placeOf({ id });
    let software = null;
    if (build !== null) {
      software = await readPublished();
      if (!software || software.build !== build) io.fail('software_changed', 'Another card software was released. Look at the piece again.', 409);
      if (!piece.on || !piece.state.selfInstall) io.fail('software_by_hand', 'This piece cannot install card software by itself.', 409);
    }
    await io.saveSoftware({ id, software, actor, idempotencyKey });
  }

  /**
   * The check of each row, by artwork id. Unless `complete`, `rows` may be fewer
   * than the pieces of a place; the others are read when an answer depends on them.
   */
  async function views(rows, { isCustomer, complete = false }) {
    const everything = new Map();
    if (complete) for (const row of rows) everything.set(row.place_id, [...(everything.get(row.place_id) || []), pieceFromRow(row)]);
    const found = {};
    for (const row of rows) {
      const piece = pieceFromRow(row);
      if (piece.on && !everything.has(row.place_id)) everything.set(row.place_id, (await io.rowsOfPlace({ id: row.id })).map(pieceFromRow));
      const pieces = everything.get(row.place_id) || [piece];
      found[row.id] = (isCustomer ? customerCheckView : dailyCheckView)(piece, pieces, linkedFromPayload(row.linked_payload), io.nowMs());
    }
    return found;
  }

  return { checkIn, readOffer, readDailyCheck, saveDailyBuild, turnOnDailyCheck, turnOffDailyCheck, chooseDailySoftware, views };
}
