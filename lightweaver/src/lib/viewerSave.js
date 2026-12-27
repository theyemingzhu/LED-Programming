import { cardControlBinding } from './cardController.js';
import { cardHoldsDesign } from './keepOnPiece.js';
import { cardChangedSinceSeen } from './patternGate.js';

// The starter can preview a look even on a matching card. Its sample
// strips must never qualify for a quiet save or the top bar's shortcut.
export function patternStorageTarget({ layoutHasLights, installation, readiness, cardId, projectId }) {
  return layoutHasLights === true && cardHoldsDesign({ installation, readiness, cardId, projectId })
    && !cardChangedSinceSeen(installation, readiness);
}

// Viewing grants no light control. On a ready, idle installation the user
// can still press Save. The press goes through the normal ownership checks.
export function canOfferViewerSave({ control, link, paired, cards, projectId, installation }) {
  const idle = control?.state === 'free' && !control.label;
  const ownSave = control?.state === 'owned' && control.reason === 'save';
  if ((!idle && !ownSave) || control.busy || !cardControlBinding(link)) return false;
  const id = link.card?.id;
  const status = link.readiness;
  if (!id || paired?.id !== id || link.expectedCard?.id !== id
    || link.expectedCard.pickerSelectionId !== paired.pickerSelectionId
    || link.validatedBootId !== status.bootId || link.missedPings || link.cardBlank
    || link.activity === 'pending' || link.activity === 'recovering' || !status.commandReady
    || status.wiringProbation?.active || status.wifi?.networkBindingsPending || status.provisionalSetup) return false;
  if (cards && (!cards.connected || cards.switchingCard || cards.liveId !== id || (cards.edited && cards.edited.id !== id))) return false;
  return Boolean(projectId && projectId === status.projectId && installation?.verified === true && installation.cardId === id
    && Number.isSafeInteger(status.projectRevision) && installation.projectRevision === status.projectRevision
    && typeof status.projectFingerprint === 'string' && installation.projectFingerprint
    && installation.projectFingerprint === status.projectFingerprint.trim().toLowerCase());
}
