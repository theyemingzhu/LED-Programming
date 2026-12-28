import { normalizeCardHost } from './cardConnection.js';
import { isCardLinkConnected } from './cardConnectionFlow.js';
import { cardControlBinding } from './cardController.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { cardPlaysOwnPattern, getCardPatternById, getCardPatternRuntimeId } from './cardPatternBank.js';
import { getCardLinkState } from './cardLink.js';
import { pushLivePreviewToCard, readBackLivePreview, startInstalledControl } from './cardLiveControl.js';
import { cardSwitchPending } from './cardSwitch.js';
import { isUncertainCardWriteFailure } from './cardTransientFailure.js';
import { getActiveCardTransportAuthority } from './cardTransport.js';
import { withInstalledLook } from './installedLook.js';
import { lifecycleLabel } from './projectLifecycle.js';
import { ALL_SECTIONS_TARGET_ID } from './sectionLookModel.js';

// The guide reads the card's installed looks, independent of the open starter.
// A routine status poll is fine. A different card, boot or project is not.
export function firstRunLookKey(link) {
  const binding = cardControlBinding(link);
  return binding && JSON.stringify([binding, link.host, link.transport, link.operationGeneration,
    supportsExactCardWrites(link.readiness), link.readiness.capabilities?.controllerLease]);
}

// A legacy card can prove it is ready to play without proving enough to
// adopt its project. A tile may select a compiled look in RAM, never open
// that project, send the starter's settings or authorize editing.
export function starterPatternKey({ link, paired, project, projectLifecycle, targetId, control }, patternId) {
  const live = link?.readiness;
  const expected = link?.expectedCard;
  const pattern = getCardPatternById(patternId);
  if (targetId !== ALL_SECTIONS_TARGET_ID || !project?.id || project.layout?.starterPending !== true
    || projectLifecycle?.editedRevision !== 0 || lifecycleLabel(projectLifecycle) !== 'New project'
    || !live || !paired?.id || paired.id !== expected?.id || live.cardId !== paired.id
    || !paired.address || normalizeCardHost(paired.address) !== normalizeCardHost(link.host)
    || (paired.pickerSelectionId || '') !== (expected.pickerSelectionId || '')
    || (paired.firmwareVersion && paired.firmwareVersion !== live.firmwareVersion)
    || (paired.buildId && paired.buildId !== live.buildId)
    || paired.exactWritesRequired || expected.exactWritesRequired || supportsExactCardWrites(live)
    || link.transport !== 'direct' || link.state !== 'connected-direct' || !isCardLinkConnected(link)
    || !link.validatedBootId || link.validatedBootId !== live.bootId
    || !live.projectId?.trim() || live.projectId === project.id || live.projectFingerprint
    || live.provisionalSetup !== false || live.knownGoodProject !== true || live.productionJobId
    || live.playbackReady !== true || live.commandReady !== true || live.safeMode || live.wiringProbation?.active
    || live.streaming || ['artnet', 'e131', 'external'].includes(live.lwOutput?.sourceClass || live.outputSourceClass)
    || live.controller?.busy || control?.busy || !['free', 'owned'].includes(control?.state)
    || !pattern || pattern.id !== patternId || pattern.mode !== 'procedural'
    || !(pattern.nativeBank ? cardPlaysOwnPattern(pattern, live.capabilities) : getCardPatternRuntimeId(pattern) === pattern.id)) return '';
  const key = firstRunLookKey(link);
  return key && JSON.stringify([key, link.disconnectGeneration, paired.pickerSelectionId, project.id, projectLifecycle.generation]);
}

export function playStarterPattern({ link, patternId, current }, dependencies) {
  const patch = { patternId };
  return playInstalledPattern({ link, host: link.host, pattern: getCardPatternById(patternId),
    look: { patternId, syncZones: true }, patch, current }, dependencies);
}

export function playFirstRunLook({ link, host, optimistic, current }, dependencies) {
  const pattern = optimistic.view.patterns.find(item => item.id === optimistic.command.patch.patternId);
  const look = { ...optimistic.view.look, blackout: optimistic.view.blackout, syncZones: true };
  return playInstalledPattern({ link, host, pattern, look, patch: optimistic.command.patch,
    revision: optimistic.command.id, current }, dependencies);
}

async function playInstalledPattern({ link, host, pattern, look, patch, revision, current }, {
  getLink = getCardLinkState, claim = startInstalledControl, handoff = withInstalledLook,
  push = pushLivePreviewToCard, readBack = readBackLivePreview,
} = {}) {
  const key = firstRunLookKey(link);
  const selected = () => Boolean(key && pattern && current() && !globalThis.document?.hidden && !cardSwitchPending()
    && normalizeCardHost(host) === normalizeCardHost(link.host) && firstRunLookKey(getLink()) === key);
  const stale = () => Object.assign(new Error('The selected card changed. Check the card again.'), { reason: 'superseded' });
  if (!selected()) throw stale();
  const proof = await claim(link);
  const check = () => {
    if (!selected()) throw stale();
    proof.check?.();
  };
  check();
  const piece = { host, cardId: link.card.id, bootId: link.readiness.bootId,
    projectId: link.readiness.projectId, exact: supportsExactCardWrites(link.readiness) };
  const authority = getActiveCardTransportAuthority(host);
  if (authority && (authority.cardId !== piece.cardId || authority.bootId !== piece.bootId)) throw stale();
  const options = {
    host, expectedCardId: piece.cardId, expectedBootId: piece.bootId, transport: link.transport,
    preferBridge: link.transport === 'bridge', pinTransport: true, authority,
    previewStillCurrent: () => { check(); return true; },
    latestOnly: false, autoDiscover: false, revision,
    exactCardPatternId: look.patternId, expectedControlPatch: patch, installedControlPatch: true,
  };
  return handoff(piece, async () => {
    check();
    let response;
    try { response = await push(look, options); }
    catch (error) {
      if (error.status || error.requestSent === false || !isUncertainCardWriteFailure(error)) throw error;
      check();
      // A pinned HTTP transport already checks a lost network reply. Never
      // repeat the control command, even if readback cannot settle it.
      if (!authority || !['AbortError', 'TimeoutError', 'TypeError'].includes(error.cause?.name)) {
        response = await readBack(look, { ...options, timeoutMs: 1200 }).catch(() => null);
      }
      if (!response) throw Object.assign(new Error('The card did not confirm playback.'), { reason: 'installed-look-uncertain' });
    }
    check();
    proof.confirm(pattern);
    return response;
  });
}
