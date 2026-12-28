import { TRANSIENT_RETRY_WINDOW_MS } from './patternGate.js';
import { activateCardTransport, CARD_TRANSPORTS, getActiveCardTransportAuthority } from './cardTransport.js';

// A tap made *during* a save restart has never been sent. Keep it only
// for the visible editor and the short recovery window for that save.
// A normal disconnect, a lost write reply or a bridge acquisition never
// creates a plan. Live status and independent save verification must agree.
export function previewAfterSave(pick, state) {
  return evaluatePendingPreview(pick, state, false);
}

// A tap made just before a silent interval might already have reached
// the card. Only offer a read on the same project and a fresh live link.
// This path never substitutes for independent verification of a save.
export function capturePreviewCheck(link, paired, host, editor) {
  const live = link?.readiness;
  if (!editor?.active || editor.cardBlackedOut || editor.comp || link?.state !== 'connected-direct'
    || !host || host !== link.host || !live?.bootId || live.bootId !== link.validatedBootId
    || !live.cardId || live.cardId !== link.card?.id || live.cardId !== paired?.id
    || !live.projectId || live.projectId !== editor.projectId || !live.projectFingerprint
    || !Number.isSafeInteger(live.projectRevision) || !live.buildId || !live.firmwareVersion) return null;
  return {
    host, cardId: live.cardId, picker: paired.pickerSelectionId || '', disconnect: link.disconnectGeneration,
    bootId: live.bootId, buildId: live.buildId, firmwareVersion: live.firmwareVersion,
    generation: editor.generation, projectId: live.projectId, projectRevision: live.projectRevision,
    projectFingerprint: live.projectFingerprint, previousReading: live,
  };
}

export function previewAfterInterruption(pick, state) {
  return evaluatePendingPreview(pick, state, true);
}

export function trustedRestoreTile({ trusted, whole, savedLook, origin, layersMode, saveRestarting, prior, projectId }) {
  if (!trusted || !whole || layersMode || saveRestarting || (prior && prior.projectId !== projectId)) return false;
  if (!savedLook) return true;
  // Card reconstruction also creates a saved-look row for a built-in
  // pattern. Only the plain look that this very card was playing qualifies.
  const id = prior?.currentPatternId;
  return Boolean(id && origin?.kind === 'card-partial' && prior.cardId && prior.cardId === origin.cardId
    && savedLook.id === `card-${id}` && savedLook.defaultLook?.patternId === id
    && !savedLook.projectOnly && !savedLook.patternLabRecipe && !savedLook.nativeRecipe
    && Object.values(savedLook.sectionLooks || {}).every(look => look?.patternId === id));
}

// This pick has never been sent. While Studio verifies the stored pairing,
// the old host can be stale. Only the same selection on a verified, live
// direct link can play it. Never open a second route to settle a pending tap.
export function previewAfterRestore(pick, state) {
  const deliberate = pick.restoring && pick.trustedTile;
  if (deliberate && pick.epoch !== state.epoch) return 'ignore';
  const action = evaluateRestore(pick, state, false);
  if (!deliberate || action !== 'preview') return action;
  const live = state.link.readiness;
  if (!availableForTile(state) || live.knownGoodProject !== true || live.provisionalSetup
    || live.productionJobId || !live.projectId || live.wiringProbation?.active) return 'cancel';
  // Never put the tap into a starter draft. First let the existing automatic
  // pickup open the project that this exact card and boot have reported.
  if (pick.starter) {
    return state.untouched && live.projectId !== state.projectId && /^[a-f0-9]{16,64}$/i.test(live.projectFingerprint)
      ? 'pickup' : 'cancel';
  }
  // This was a user choice made while disconnected, not a failed delivery.
  const { plan } = pick;
  return live.projectId === plan.projectId
    && (plan.projectRevision == null || live.projectRevision === plan.projectRevision)
    && (!plan.projectFingerprint || live.projectFingerprint === plan.projectFingerprint) ? 'claim' : 'cancel';
}

function availableForTile({ control, link }) {
  return !control?.busy && ['free', 'owned'].includes(control?.state)
    && !link.readiness?.controller?.busy && !link.requiresStableRevalidation;
}

function evaluateRestore(pick, { link, paired, projectId, generation, active, ready, restoring, now = Date.now() }, darkAtPress) {
  const { plan, time } = pick;
  if (!active || !(now >= time && now - time < TRANSIENT_RETRY_WINDOW_MS)
    || !plan.cardId || paired?.id !== plan.cardId || (paired.pickerSelectionId || '') !== plan.picker
    || projectId !== plan.projectId || generation !== plan.generation
    || !link || link.disconnectGeneration !== plan.disconnect || link.handoffCorrelation
    || link.transport === 'bridge' || link.reason === 'disconnected-by-user'
    || [link.card, link.expectedCard, link.discoveredCard].some(card => card?.id && card.id !== plan.cardId)) return 'cancel';
  // An open tab verifies the new address and then independently confirms
  // the same boot. The first step can finish one render before the second.
  if (restoring || (plan.priorBoot && link.state === 'revalidating'
    && link.host === paired.address && link.validatedBootId === plan.priorBoot)) return 'wait';
  const live = link.readiness;
  if (!ready || link.state !== 'connected-direct' || !link.host || link.host !== paired.address
    || (plan.priorBoot && plan.priorBoot !== live?.bootId)
    || !live?.bootId || live.bootId !== link.validatedBootId || live.cardId !== plan.cardId || link.card?.id !== plan.cardId
    || live.playbackReady !== true || live.commandReady !== true
    || playbackOccupied(live, darkAtPress)) return 'unavailable';
  return 'preview';
}

// A browser with no owner project can open the installed piece automatically.
// A whole-piece tap must not edit the starter while that read is in flight.
// Follow only the one replacement by the project this boot actually reported.
export function previewAfterPickup(pick, state) {
  // Claiming control can publish synchronously before the editor commits
  // removal of this pick. A consumed pick must not cancel its own delivery
  // or a newer selection when that render runs the pickup effect again.
  if (pick.epoch !== state.epoch) return 'ignore';
  const { plan } = pick;
  const live = state.link?.readiness;
  const waiting = state.projectId === plan.starterId && state.generation === plan.generation;
  const expected = waiting
    ? { ...plan, projectId: plan.starterId }
    : { ...plan, generation: plan.generation + 1 };
  if (!live || live.projectId !== plan.projectId || live.projectFingerprint !== plan.projectFingerprint
    || live.projectRevision !== plan.projectRevision || !plan.priorBoot || plan.host !== state.link.host
    || evaluateRestore({ ...pick, plan: expected }, { ...state, restoring: false }, plan.darkAtPress === true) !== 'preview') return 'cancel';
  if (pick.starter) {
    if (!availableForTile(state) || state.edited || live.provisionalSetup || live.productionJobId
      || live.knownGoodProject !== true || live.wiringProbation?.active) return 'cancel';
    if (!waiting) {
      // The editor may render the replacement just before its installation
      // receipt. Never treat the new project id alone as proof of pickup.
      const receipt = state.installation;
      if (!receipt) return 'wait';
      if (!receipt.verified || receipt.cardId !== plan.cardId || receipt.projectRevision !== plan.projectRevision
        || receipt.projectFingerprint !== plan.projectFingerprint) return 'cancel';
    }
  }
  return waiting ? (state.untouched ? 'wait' : 'cancel') : 'preview';
}

function playbackOccupied(live, darkAtPress = false) {
  // Only initial project pickup may carry a tap made on a dark card. A
  // later blackout (or another window starting playback) cancels that tap.
  const changed = darkAtPress ? live?.currentPatternId !== 'blackout' : live?.blackout || live?.currentPatternId === 'blackout';
  return changed || live?.safeMode || live?.streaming || live?.playlist?.playing
    || live?.frameSource === 'artnet' || live?.lwOutput?.sourceClass === 'external' || live?.outputSourceClass === 'external';
}

function evaluatePendingPreview(pick, { link, paired, projectId, generation, active, ready, now = Date.now() }, checkFirst) {
  const { plan, time, verifiedBoot } = pick;
  const elapsed = now - time;
  if (!active || !(elapsed >= 0 && elapsed < TRANSIENT_RETRY_WINDOW_MS)
    || !plan.cardId || !plan.bootId || !plan.projectId || !plan.projectFingerprint
    || !plan.firmwareVersion || !plan.buildId || !plan.host
    || (checkFirst ? !plan.previousReading : !plan.savedPattern)
    || projectId !== plan.projectId || generation !== plan.generation
    || paired?.id !== plan.cardId || (paired.pickerSelectionId || '') !== plan.picker
    || !link || link.disconnectGeneration !== plan.disconnect || link.handoffCorrelation
    || (link.card?.id && link.card.id !== plan.cardId)
    || (link.expectedCard?.id && link.expectedCard.id !== plan.cardId)
    || (link.discoveredCard?.id && link.discoveredCard.id !== plan.cardId)
    || link.state === 'disconnected' || link.transport === 'bridge'
    || (!checkFirst && link.host && link.host !== plan.host) || link.state === 'connected-bridge') return 'cancel';
  const live = link.readiness;
  if (playbackOccupied(live) || (live?.cardId && live.cardId !== plan.cardId)) return 'cancel';
  if (link.state !== 'connected-direct' || !live) return 'wait';
  if (checkFirst ? live === plan.previousReading : !verifiedBoot || live.bootId === plan.bootId) return 'wait';
  if (!live.bootId || link.validatedBootId !== live.bootId
    || (!checkFirst && (live.bootId !== verifiedBoot || live.currentPatternId !== plan.savedPattern))
    || live.cardId !== plan.cardId || link.card?.id !== plan.cardId || !link.host
    || live.buildId !== plan.buildId || live.firmwareVersion !== plan.firmwareVersion
    || live.projectId !== plan.projectId || live.projectRevision !== plan.projectRevision
    || live.projectFingerprint !== plan.projectFingerprint) return 'cancel';
  // After a silence Studio can reach the same card at its other address
  // (lightweaver.local, then its number). A changed address is not another
  // card when the fresh reading names the same card, project and start-up.
  // If the card also restarted, ask for the tap again instead of guessing.
  if (link.host !== plan.host && live.bootId !== plan.bootId) return 'unavailable';
  if (!ready || live.playbackReady !== true || live.commandReady !== true) return 'wait';
  return checkFirst ? 'check' : 'preview';
}

// After previewAfterSave confirms a direct connection, bind the command
// to that exact status. A pre-save authority might still name the old boot.
// Never replace a different card's connection or open another address.
// previousHost is the address the tap was first sent to: once the link has
// moved, the same card's authority there is spent and may be replaced.
export function bindRestartPreview(link, host, {
  previousHost = '',
  current = getActiveCardTransportAuthority, activate = activateCardTransport,
} = {}) {
  if (link?.state !== 'connected-direct' || link.host !== host || !link.card?.id
    || !link.validatedBootId || link.readiness?.bootId !== link.validatedBootId) return null;
  let authority = current();
  if (authority && ((authority.host !== host && authority.host !== previousHost) || authority.transport !== CARD_TRANSPORTS.DIRECT
    || authority.cardId !== link.card.id)) return null;
  if (!authority || authority.host !== host || authority.bootId !== link.validatedBootId || authority.operationGeneration !== link.operationGeneration) {
    authority = activate({ connected: true, host, readiness: link.readiness, card: link.card }, {
      expectedCardId: link.card.id, expectedPersistedCardId: link.card.id, acknowledge: false,
    });
  }
  return authority?.connected && authority.transport === CARD_TRANSPORTS.DIRECT && authority.host === host
    && authority.cardId === link.card.id && authority.bootId === link.validatedBootId
    && authority.operationGeneration === link.operationGeneration ? authority : null;
}
