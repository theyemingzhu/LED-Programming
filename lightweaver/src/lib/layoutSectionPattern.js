import { cardConnectionOptionsFor } from './cardConnection.js';
import { cardControlBinding, getCardController } from './cardController.js';
import { getCardLinkState } from './cardLink.js';
import { decideLiveControlProjectAuthority, pushLivePreviewToCard } from './cardLiveControl.js';
import { getActiveCardTransportAuthority } from './cardTransport.js';
import { claimEditor, editorMaySend } from './editorControl.js';

// Only called by the gallery's explicit choice, including reselecting the
// same pattern. A change to the draft is neither required nor permission.
export async function playLayoutSectionPattern({ link, projectId, target, patternId, revision, current }, {
  getLink = getCardLinkState, claim = claimEditor, maySend = editorMaySend, authorityFor = getActiveCardTransportAuthority,
} = {}) {
  const project = decideLiveControlProjectAuthority({
    connected: true, studioProject: { projectId }, cardStatus: link.readiness,
  });
  if (!project.ok) throw new Error(project.message);
  const cardId = link.card?.id;
  const binding = cardControlBinding(link);
  const authority = authorityFor(link.host);
  const sameTarget = () => {
    const live = getLink();
    return Boolean(binding && current() && cardControlBinding(live) === binding
      && live.host === link.host && live.transport === link.transport
      && live.operationGeneration === link.operationGeneration && live.disconnectGeneration === link.disconnectGeneration
      && live.expectedCard?.pickerSelectionId === link.expectedCard?.pickerSelectionId
      && authorityFor(link.host) === authority && (!authority || (!authority.revoked
        && authority.cardId === cardId && authority.bootId === link.readiness.bootId)));
  };
  const stale = () => Object.assign(new Error('The card or section changed. Try the pattern again.'), { reason: 'superseded' });
  if (!sameTarget()) throw stale();
  const generation = await claim(cardId, projectId, 'layout');
  if (!sameTarget()) throw stale();
  if (generation === null) throw new Error(getCardController(cardId).message || 'Take control of this card to play the pattern.');
  const valid = () => sameTarget() && maySend(cardId, projectId, 'layout', generation);
  if (!valid()) throw stale();
  const look = { ...target.look, patternId, zone: target.zoneId || target.id, syncZones: false };
  const options = {
    ...cardConnectionOptionsFor(link),
    authority, pinTransport: true, autoDiscover: false, previewStillCurrent: valid,
    expectedCardId: cardId, expectedBootId: link.readiness.bootId,
    expectedZoneRanges: target.ranges || [],
    revision,
    timeoutMs: 2200,
  };
  const result = await pushLivePreviewToCard(look, options);
  if (!valid()) throw stale();
  return result;
}
