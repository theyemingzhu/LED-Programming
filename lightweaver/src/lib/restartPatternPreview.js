import { TRANSIENT_RETRY_WINDOW_MS } from './patternGate.js';
import { activateCardTransport, CARD_TRANSPORTS, getActiveCardTransportAuthority } from './cardTransport.js';

// A tap made *during* a save restart has never been sent. Keep it only
// for the visible editor and the short recovery window for that save.
// A normal disconnect, a lost write reply or a bridge acquisition never
// creates a plan. Live status and independent save verification must agree.
export function previewAfterSave(pick, { link, paired, projectId, generation, active, ready, now = Date.now() }) {
  const { plan, time, verifiedBoot } = pick;
  const elapsed = now - time;
  if (!active || !(elapsed >= 0 && elapsed < TRANSIENT_RETRY_WINDOW_MS)
    || !plan.cardId || !plan.bootId || !plan.projectId || !plan.projectFingerprint
    || !plan.firmwareVersion || !plan.buildId || !plan.host || !plan.savedPattern
    || projectId !== plan.projectId || generation !== plan.generation
    || paired?.id !== plan.cardId || (paired.pickerSelectionId || '') !== plan.picker
    || !link || link.disconnectGeneration !== plan.disconnect || link.handoffCorrelation
    || (link.card?.id && link.card.id !== plan.cardId)
    || (link.expectedCard?.id && link.expectedCard.id !== plan.cardId)
    || (link.discoveredCard?.id && link.discoveredCard.id !== plan.cardId)
    || link.state === 'disconnected' || link.transport === 'bridge'
    || (link.host && link.host !== plan.host) || link.state === 'connected-bridge') return 'cancel';
  const live = link.readiness;
  if (live?.blackout || live?.safeMode || live?.streaming || live?.playlist?.playing
    || live?.frameSource === 'artnet' || live?.lwOutput?.sourceClass === 'external' || live?.outputSourceClass === 'external'
    || live?.currentPatternId === 'blackout' || (live?.cardId && live.cardId !== plan.cardId)) return 'cancel';
  if (!verifiedBoot || link.state !== 'connected-direct' || !live || live.bootId === plan.bootId) return 'wait';
  if (live.bootId !== verifiedBoot || link.validatedBootId !== verifiedBoot
    || live.cardId !== plan.cardId || link.card?.id !== plan.cardId || link.host !== plan.host
    || live.buildId !== plan.buildId || live.firmwareVersion !== plan.firmwareVersion
    || live.projectId !== plan.projectId || live.projectRevision !== plan.projectRevision
    || live.projectFingerprint !== plan.projectFingerprint || live.currentPatternId !== plan.savedPattern) return 'cancel';
  return ready && live.playbackReady === true && live.commandReady === true ? 'preview' : 'wait';
}

// After previewAfterSave confirms a direct connection, bind the command
// to that exact status. A pre-save authority might still name the old boot.
// Never replace a different card's connection or open another address.
export function bindRestartPreview(link, host, {
  current = getActiveCardTransportAuthority, activate = activateCardTransport,
} = {}) {
  if (link?.state !== 'connected-direct' || link.host !== host || !link.card?.id
    || !link.validatedBootId || link.readiness?.bootId !== link.validatedBootId) return null;
  let authority = current();
  if (authority && (authority.host !== host || authority.transport !== CARD_TRANSPORTS.DIRECT
    || authority.cardId !== link.card.id)) return null;
  if (!authority || authority.bootId !== link.validatedBootId || authority.operationGeneration !== link.operationGeneration) {
    authority = activate({ connected: true, host, readiness: link.readiness, card: link.card }, {
      expectedCardId: link.card.id, expectedPersistedCardId: link.card.id, acknowledge: false,
    });
  }
  return authority?.connected && authority.transport === CARD_TRANSPORTS.DIRECT && authority.host === host
    && authority.cardId === link.card.id && authority.bootId === link.validatedBootId
    && authority.operationGeneration === link.operationGeneration ? authority : null;
}
