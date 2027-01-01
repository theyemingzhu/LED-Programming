// Bind a room press to distinct physical cards. The room never changes
// Studio's single-card selection, pairing, or project. It only asks an idle
// member for control after every candidate has answered the read-only check.
import {
  canControlCard, cardControlBinding, controllerForCommand, controllerLink, controllerRows, deferPatternHandoff, getCardController,
  knownController, noteControllerScreen, observeCardController, releaseCardControl, requestCardControl, watchGroupRejoinRoute,
} from './cardController.js';
import { currentCardSwitch } from './cardSwitch.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { supportsExactCardWrites } from './cardExactWrites.js';

const linkFor = (piece, readiness) => ({
  card: { id: piece.cardId }, host: piece.host, validatedBootId: piece.bootId, transport: 'direct', readiness,
});

// The controller registry remembers discovery order across the entire
// window. Here follow the pieces on this wall, once per physical card.
export function orderedPlaceControllers(pieces, rows) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const listed = [];
  for (const piece of pieces) {
    const row = byId.get(piece.cardId);
    if (!piece.reachable || !row) continue;
    byId.delete(piece.cardId);
    listed.push({ piece, row, duplicate: pieces.some(other => other !== piece && other.cardId === piece.cardId) });
  }
  return listed;
}

export function roomMismatch(piece, status) {
  if (status?.cardId !== piece.cardId) return 'wrong-card';
  if (status.bootId !== piece.bootId) return 'card-restarted';
  if (wifiJoinPending(status.wifi)) return 'wifi-pending';
  if (piece.exact !== supportsExactCardWrites(status)
    || Boolean(piece.capabilities?.controllerLease) !== Boolean(status.capabilities?.controllerLease)
    || cardControlBinding(linkFor(piece, piece)) !== cardControlBinding(linkFor(piece, status))) return 'preview-changed';
  return '';
}

// A refused press did not change playback, but another controller may
// already have done so. Never adopt a new look from a refusal.
function stillReportsLook(piece, status) {
  const id = piece.currentLookId;
  if (!id || status.streaming || status.blackout || status.safeMode || status.commandReady === false || status.outputReady === false
    || ['artnet', 'e131', 'external'].includes(status.lwOutput?.sourceClass || status.outputSourceClass)) return false;
  if (piece.reportsStreaming || piece.capabilities?.studioStreamPriority || piece.firmwareBuild >= 3500) {
    return status.streaming === false && status.currentLookId === id && status.currentPatternId === id;
  }
  return (status.currentLookId || status.currentPatternId) === id && (!status.currentPatternId || status.currentPatternId === id);
}

// A status-only check can omit a fact previously read from /zones. A
// different selection makes that earlier label uncertain, not its opposite.
function refusedPlayback(piece, status) {
  const changed = !!piece.currentLookId && [status.currentLookId, status.currentPatternId]
    .some(id => typeof id === 'string' && id.trim() && id !== piece.currentLookId);
  const uncertain = (value, previous) => typeof value === 'boolean' ? !value : changed || previous === true;
  const streamUnconfirmed = !!piece.stream && uncertain(status.streaming, piece.streamUnconfirmed);
  const blackoutUnconfirmed = !!piece.blackout && uncertain(status.blackout, piece.blackoutUnconfirmed);
  if (!streamUnconfirmed && !blackoutUnconfirmed && stillReportsLook(piece, status)) return {};
  return { lookConflict: true, streamUnconfirmed, blackoutUnconfirmed };
}

// A discovery may predate a takeover or a release. Prefer the current
// controller for this exact installation without asking for control.
export function placeMemberAvailable(piece, rows = controllerRows()) {
  const owner = getCardController(piece.cardId);
  const row = rows.find(item => item.id === piece.cardId);
  if (!piece.reachable || owner.busy || row?.busy || (row?.label && !row.owned)) return false;
  const link = linkFor(piece, piece);
  if (owner.state === 'owned') return canControlCard(link);
  if (owner.state !== 'free') return false;
  const known = controllerLink(piece.cardId);
  return known ? cardControlBinding(known) === cardControlBinding(link)
    : !piece.controller?.busy && !piece.controller?.active;
}

export function groupControlSummary(report, reachable, pending) {
  // The look can arrive before its shared clock. Keep the final receipt
  // pending until the whole press has settled on both cards.
  if (report?.summary) return pending ? { ...report.summary, pending } : report.summary;
  const rows = reachable.length ? controllerRows() : [];
  // Choice changes retire the previous receipt. Missing evidence for the
  // new selection is a status check, not a zero-result command.
  return { discovered: reachable.length, accepted: 0, verified: 0, statusOnly: report?.statusOnly ?? true, pending,
    available: reachable.filter(piece => placeMemberAvailable(piece, rows)).length };
}

// Only revise availability for members whose control changed. An earlier
// refusal for a missing look, wrong identity or unreachable card still stands.
export function currentPlaceSummary(summary, controls) {
  if (!controls || !summary) return summary;
  const rows = controllerRows();
  let available = summary.available;
  let historical = false;
  for (const { piece, owner, included } of controls) {
    const now = getCardController(piece.cardId);
    const ready = placeMemberAvailable(piece, rows);
    if (now.state === owner.state && now.generation === owner.generation && now.busy === owner.busy
      && (!included || ready)) continue;
    historical = true;
    available += Number(ready) - Number(included);
  }
  return historical ? { ...summary, available, historical } : summary;
}

// Keep already-owned members in the same press while earlier pieces play.
// A held grant still needs the original proof at each individual dispatch.
export async function withPlaceDispatch(reservation, send) {
  if (!reservation?.controls || reservation.stopped) return send();
  const pending = [];
  try {
    for (const { piece, owner, included } of reservation.controls) {
      if (!included) continue;
      const done = deferPatternHandoff(piece.cardId, owner.generation);
      if (done) pending.push(done);
    }
    return await send();
  } finally {
    for (const done of pending) done();
  }
}

export async function reservePlaceControls(pieces, {
  ready = () => true, fetchImpl, read, signal, assignment, current = () => true, allowPartial = false, guardControllers = false, excluded, rejoin,
  checkSource,
} = {}) {
  const checked = new Map();
  const claimed = [];
  const failures = new Map();
  const proofs = new Map();
  const duplicate = new Set();
  const ids = new Set();
  let omitted = 0;
  // A changed assignment stops new requests and further renewals. Let a
  // pending claim return so its exact provisional grant can be released.
  const live = () => !signal?.aborted && !assignment?.aborted && current();
  const failed = (piece, reason, extra = {}) => {
    failures.set(piece.artworkId, { status: 'failed', reason, ...extra });
  };
  for (const piece of pieces) {
    if (piece.cardId && ids.has(piece.cardId)) duplicate.add(piece.cardId);
    ids.add(piece.cardId);
  }
  const check = async piece => {
    const prior = excluded?.get(piece.artworkId);
    if (prior && prior.cardId === piece.cardId) {
      omitted += 1;
      failures.set(piece.artworkId, prior);
      return;
    }
    if (!piece.reachable) {
      failures.set(piece.artworkId, { status: 'not-found', ...(piece.reason && { reason: piece.reason }) });
      return;
    }
    if (duplicate.has(piece.cardId)) return failed(piece, 'duplicate-card');
    const decision = ready(piece);
    if (!decision || decision.status === 'skipped') {
      failures.set(piece.artworkId, decision || { status: 'skipped' });
      return;
    }
    if (!live()) return failed(piece, 'selection-changed');
    const parkedHost = rejoin && controllerLink(piece.cardId)?.host;
    const requestedHost = piece.host;
    const alternate = parkedHost && parkedHost !== requestedHost ? watchGroupRejoinRoute(linkFor(piece, piece)) : null;
    const sameRelease = () => {
      const previous = controllerLink(piece.cardId);
      return pieces.length === 1 && rejoin.id === piece.cardId && previous && previous.host === parkedHost
        && piece.host === requestedHost && (parkedHost === requestedHost || alternate?.())
        && cardControlBinding(previous) === cardControlBinding(linkFor(piece, piece))
        && getCardController(piece.cardId).generation === rejoin.generation;
    };
    if (rejoin && !sameRelease()) return failed(piece, 'controller-changed');
    if (!guardControllers && !knownController(piece.cardId) && !piece.capabilities?.controllerLease) return;
    try {
      const status = await read(piece);
      if (!live()) return failed(piece, 'selection-changed');
      const mismatch = roomMismatch(piece, status);
      if (mismatch) return failed(piece, mismatch);
      const link = linkFor(piece, status);
      if (!cardControlBinding(link)) return failed(piece, 'binding-changed');
      if (rejoin && !sameRelease()) return failed(piece, 'controller-changed');
      const previous = controllerLink(piece.cardId);
      if (previous && canControlCard(previous) && cardControlBinding(previous) !== cardControlBinding(link)) {
        return failed(piece, 'preview-changed');
      }
      observeCardController(link);
      const owner = getCardController(piece.cardId);
      const refused = (reason, details) => failed(piece, reason, { ...details, ...refusedPlayback(piece, status) });
      if (owner.busy || owner.state === 'checking' || currentCardSwitch()?.cardId === piece.cardId) {
        return refused('controller-busy', { label: owner.label });
      }
      if (rejoin && !owner.localOnly && status.controller?.generation !== rejoin.wireGeneration) {
        return refused(owner.state === 'other' ? 'controller-held' : 'controller-changed',
          { label: owner.label, screen: owner.screen });
      }
      const canRejoin = rejoin && owner.rejoinable && owner.state === 'view' && !owner.label;
      if (!canControlCard(link) && owner.state !== 'free' && !canRejoin) {
        return refused(owner.label ? 'controller-held' : 'controller-required', { label: owner.label, screen: owner.screen });
      }
      const blockedSource = checkSource?.(piece, status);
      if (blockedSource) return failed(piece, blockedSource);
      checked.set(piece.cardId, link);
    } catch (error) { failed(piece, error.reason || 'unreachable'); }
  };
  await Promise.all(pieces.map(check));
  const ordered = [...pieces].sort((a, b) => a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0);
  const blocked = () => !live() || (!allowPartial && failures.size !== omitted);
  for (const piece of ordered) {
    if (blocked()) break;
    const link = checked.get(piece.cardId);
    if (!link || failures.has(piece.artworkId)) continue;
    try {
      if (!canControlCard(link)) {
        const grant = await requestCardControl(link, {
          screen: rejoin || pieces.length > 1 ? 'All together' : piece.name, group: true, fetchImpl,
          // Let a late claim return so cancellation can release just that grant.
          ...(rejoin ? { rejoin, editCurrent: live } : { signal }),
        });
        if (!grant.ok) { failed(piece, grant.reason, { label: getCardController(piece.cardId).label }); continue; }
        claimed.push({ link, generation: getCardController(piece.cardId).generation });
        if (!live()) break;
      }
      const proof = await controllerForCommand(link, '/api/control', { signal, fetchImpl });
      proofs.set(piece.cardId, proof);
    } catch (error) { failed(piece, error.reason || 'controller-unconfirmed'); }
  }
  const verifyMember = piece => {
    const proof = proofs.get(piece.cardId);
    if (proof) {
      if (currentCardSwitch()?.cardId === piece.cardId || getCardController(piece.cardId).busy) {
        throw Object.assign(new Error('The card is busy.'), { reason: 'controller-busy' });
      }
      proof.verify(controllerLink(piece.cardId));
      proof.verify(linkFor(piece, piece));
    }
    return proof;
  };
  const verify = piece => {
    if (!live()) throw Object.assign(new Error('The selection changed.'), { reason: 'selection-changed' });
    return verifyMember(piece);
  };
  // A positive receipt may update the original member after selection moves.
  // It never authorizes another send, a clock, a save or editor adoption.
  const lateReceiptAllowed = (piece, body, ack) => {
    if (live() || signal?.aborted || assignment?.aborted || !piece.exact || ack?.cardId !== piece.cardId
      || !verifyMember(piece)) return false;
    return body.patternId ? ack.appliedPatternId === body.patternId
      : typeof body.blackout === 'boolean' && ack.blackout === body.blackout;
  };
  for (const piece of pieces) {
    if (failures.has(piece.artworkId)) continue;
    try { verify(piece); } catch (error) { failed(piece, error.reason); }
  }
  const stopped = blocked() || failures.size === pieces.length;
  if (stopped) {
    await Promise.allSettled(claimed.map(({ link, generation }) => releaseCardControl(link, { generation, provisional: true, keepReleased: !!rejoin })));
  } else if (rejoin) {
    noteControllerScreen(checked.get(rejoin.id), 'All together', { groupSignal: assignment || signal });
  }
  const accepted = (piece, action) => {
    if (!live() || !proofs.has(piece.cardId)) return;
    const current = getCardController(piece.cardId);
    const source = action.kind === 'look' ? action.name
      : action.kind === 'look-id' ? piece.looks.find(look => look.id === action.lookId)?.name
        : action.kind === 'power' ? (action.on ? 'On' : 'Off') : current.source;
    noteControllerScreen(checked.get(piece.cardId), pieces.length > 1 ? 'All together' : piece.name,
      { groupSignal: assignment || signal, source });
  };
  const controllerRefusals = ['controller-held', 'controller-busy', 'controller-required', 'controller-changed'];
  const discovered = pieces.filter(piece => {
    const failure = failures.get(piece.artworkId);
    if (!failure) return piece.reachable;
    failure.cardId = piece.cardId;
    return piece.reachable && (failure.status === 'skipped'
      || controllerRefusals.includes(failure.reason) || failure.reason === 'selection-changed' || failure.reason === 'stream-active');
  }).length;
  const controls = pieces.flatMap(piece => {
    const failure = failures.get(piece.artworkId);
    if (failure && !controllerRefusals.includes(failure.reason)) return [];
    return [{ piece, owner: getCardController(piece.cardId), included: !failure }];
  });
  return { failures, stopped, verify, accepted, live, lateReceiptAllowed, discovered, available: pieces.length - failures.size, controls };
}

export function roomReadback(piece, body, status, proof, checkOutput = false) {
  if (roomMismatch(piece, status)) return 'unknown';
  if (piece.capabilities?.controllerLease && (!status.controller?.active || status.controller.busy
    || String(status.controller.generation) !== proof?.headers?.['X-Lightweaver-Controller-Generation'])) return 'unknown';
  if (body.patternId && status.streaming === true) return 'stream-active';
  if (checkOutput && (status.streaming !== false || !status.currentPatternId || !status.currentLookId)) return 'unknown';
  const look = status.currentLookId || status.currentPatternId;
  if (body.patternId && look) {
    if (!piece.exact || !piece.projectId || status.streaming || status.blackout || status.safeMode
      || status.commandReady === false || status.outputReady === false
      || ['artnet', 'e131', 'external'].includes(status.lwOutput?.sourceClass || status.outputSourceClass)
      || (status.currentPatternId && status.currentPatternId !== look)) return 'unknown';
    return look === body.patternId ? 'matches' : 'different';
  }
  if (body.playlist && typeof status.playlist?.playing === 'boolean') {
    return status.playlist.playing === (body.playlist === 'play') ? 'matches' : 'different';
  }
  if (typeof body.blackout === 'boolean' && typeof status.blackout === 'boolean') {
    return body.blackout === status.blackout ? 'matches' : 'different';
  }
  return 'unknown';
}
