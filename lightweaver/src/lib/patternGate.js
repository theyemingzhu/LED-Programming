// Save follows the editor, even if Connect moved the live controls. Only
// name both destinations while the selected card and its boot still match.
export function splitPatternCardNotice(cards, link, projectId) {
  const edited = cards?.edited;
  const status = link?.readiness;
  if (!cards?.connected || cards.switchingCard || !projectId || edited?.projectId !== projectId
    || !edited.displayName || !cards.liveId || cards.liveId === edited.id || cards.liveId !== link?.card?.id
    || status?.cardId !== cards.liveId || !status.bootId || status.bootId !== link.validatedBootId
    || !status.projectId || status.projectId === projectId) return '';
  const live = cards.tabs.find(tab => tab.id === cards.liveId);
  if (!live?.displayName || live.projectId !== status.projectId || live.wifiPending || live.empty) return '';
  return `Connected to ${live.displayName}. Save still goes to ${edited.displayName}. Choose the ${live.displayName} tab to open its project.`;
}

// For a change observed by the link watcher only. A deliberate disconnect
// (including a failed card switch) cancels pending work without reporting a
// tap the owner never made. Real command refusals bypass this watcher.
export function passivePatternAccessLoss({ previousAccess, access, transitionalBridgeCheck, explicitReadinessLoss, switchingCard, userDisconnected, saving }) {
  if (previousAccess !== 'ready' || access === 'ready' || (transitionalBridgeCheck && !explicitReadinessLoss)) return '';
  if (switchingCard || userDisconnected) return 'invalidate';
  // Firmware publishes the new config with playback paused before Studio
  // gets the reboot reply. Retire old previews, but leave this exact
  // transition to the save's independent restart verification.
  const live = saving?.link?.readiness;
  if (access === 'recovery' && live?.runtimePhase === 'recovering'
    && ['connected-direct', 'connected-bridge'].includes(saving.link.state) && !saving.link.handoffCorrelation
    && saving.link.expectedCard?.id === live.cardId && live.knownGoodProject === true && !live.provisionalSetup
    && live.outputReady === true && live.commandReady === false && live.playbackReady === false
    && live.ok !== false && !live.errorCode && !live.safeMode && live.configValid !== false
    && !live.wifi?.transitionPending && !live.wiringProbation?.active && !live.hasCandidate
    && awaitingPatternSave(saving.save, saving)
    && live.projectRevision === saving.save.receipt.projectRevision
    && live.projectFingerprint === saving.save.receipt.projectFingerprint) {
    return 'invalidate';
  }
  return 'warn';
}

// A status poll and this window's verified installation can arrive in
// either order. This only identifies the original selection, never a grant.
export function samePatternSaveTarget(initial, before, link) {
  const live = link?.readiness;
  return Boolean(initial?.host && before?.cardId && before.bootId && before.projectId && live
    && link.card?.id === before.cardId && link.validatedBootId === before.bootId
    && initial.card?.id === before.cardId && initial.validatedBootId === before.bootId
    && ['host', 'transport', 'operationGeneration', 'disconnectGeneration', 'bridgeLifecycle']
      .every(key => initial[key] === link[key])
    && initial.expectedCard?.pickerSelectionId === link.expectedCard?.pickerSelectionId
    && ['cardId', 'bootId', 'firmwareVersion', 'buildId', 'projectId']
      .every(key => before[key] && before[key] === live[key]));
}

// Defer only the passive warning for the interval between the two proofs.
// A different edit (including a section draft with no revision bump) or
// any unexpected reading must still be reported.
export function awaitingPatternSave(save, { link, projectId, lifecycle, drafts }) {
  if (!save || !samePatternSaveTarget(save.link, save.before, link)) return false;
  const { receipt, before } = save;
  if (receipt.cardId !== before.cardId || receipt.projectId !== projectId || projectId !== before.projectId
    || receipt.generation !== lifecycle.generation || receipt.projectRevision !== lifecycle.editedRevision) return false;
  const matches = (a, b) => Boolean(a?.projectFingerprint) && a.projectFingerprint === b.projectFingerprint
    && a.projectRevision === b.projectRevision;
  if (matches(before, receipt)) return false;
  const installed = lifecycle.installedRevision === lifecycle.editedRevision
    && lifecycle.installation?.verified && lifecycle.installation.cardId === receipt.cardId
    && matches(lifecycle.installation, receipt);
  if (installed) return !Object.keys(drafts).length && matches(link.readiness, before);
  return drafts === save.drafts && matches(link.readiness, receipt);
}

// Whether a Patterns "not sent" refusal may step down by itself.
//
// Only a 'recovery' refusal raised while the card was NOT ready clears, and
// only once access reads 'ready' again (the card came back after a drop). A
// refusal raised while access already read 'ready' was about something else
// (stale authority, a bridge that is not fresh) and stays until the owner acts.
export function shouldClearRecoveryGate({ access, gate, raisedWhileUnready }) {
  // 'restarting' is the same refusal raised while a save restarts the card on purpose (D4).
  return access === 'ready' && (gate === 'recovery' || gate === 'restarting') && raisedWhileUnready === true;
}

// Failures that say nothing about the card itself: it was slow, restarting,
// or still starting up. Once the card answers again they are no longer
// true, so Patterns resends the owner's last tap instead of leaving the
// message and its Retry button on screen over a healthy card.
// A 409 "busy with another change" is NOT here: it usually means another
// browser changed the card, and resending would override that newer choice.
const TRANSIENT_PREVIEW_FAILURES = new Set(['timeout', 'card-restarted', 'not-ready']);

// A resend is the owner's tap arriving late. After this long it is no longer
// what they meant now (they, or another browser, may have moved on), so the
// message and its Retry button stay instead.
export const TRANSIENT_RETRY_WINDOW_MS = 30_000;

export function isTransientPreviewFailure(failure) {
  return TRANSIENT_PREVIEW_FAILURES.has(failure?.code);
}

// `failedReading` is the card reading current when the tap failed; a retry is
// owed only once a NEWER reading shows the card ready, only once, and only
// within TRANSIENT_RETRY_WINDOW_MS of the failure.
export function shouldRetryAfterTransientFailure({ access, failure, failedReading, reading, alreadyRetried, failedAt, now }) {
  if (alreadyRetried || access !== 'ready' || !isTransientPreviewFailure(failure)) return false;
  if (!Number.isFinite(failedAt) || !Number.isFinite(now) || now - failedAt > TRANSIENT_RETRY_WINDOW_MS) return false;
  return Boolean(reading) && reading !== failedReading;
}

// Whether the card's project moved since this window last saw it. The record
// is this window's own installation binding (from its last save or pick-up);
// the evidence is a fresh read taken just before a save. A different
// well-formed fingerprint means another window saved in between, and saving
// now would overwrite that work without anyone knowing.
export function cardChangedSinceSeen(record, evidence) {
  const seen = String(record?.projectFingerprint || '').toLowerCase();
  const now = String(evidence?.projectFingerprint || '').toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(seen) || !/^[a-f0-9]{16,64}$/.test(now)) return false;
  if (record?.cardId && evidence?.cardId && record.cardId !== evidence.cardId) return false;
  return seen !== now;
}
