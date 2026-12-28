import { captureToolPress } from '../components/layout/hooks/layoutToolPress.js';
import { cardControlBinding, getCardController, knownController } from '../lib/cardController.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { getCardLinkState } from '../lib/cardLink.js';
import { wiringGuardFor } from '../lib/cardWiringMatch.js';
import { editorIsCurrent } from '../lib/editorControl.js';
import { selectedTestTarget } from '../lib/lightTestSession.js';
import { sanitizeProjectId } from '../lib/projectIdentity.js';

// Replaying a draft is an audition, not an edit. Pin the request to the
// installation and route shown at the click, even across a delayed grant.
export function compReplayKey(link, projectId, outputs, scope) {
  const status = link?.readiness;
  const binding = cardControlBinding(link);
  if (!scope || !binding || !projectId || status.projectId !== projectId || !status.commandReady
    || link.expectedCard?.id !== status.cardId || link.validatedBootId !== status.bootId || link.cardBlank
    || link.missedPings || link.activity === 'pending' || link.activity === 'recovering'
    || status.provisionalSetup || status.wiringProbation?.active || status.hasCandidate
    || status.wifi?.networkBindingsPending || wiringGuardFor('physical', status.outputs, outputs).state !== 'match') return '';
  // The physical guard accepts equal-sized strips with different names.
  // A repeated tile must not use a known different run as proof of a match.
  for (const output of status.outputs) {
    const local = outputs.find(item => item.pin === (output.pin ?? output.gpio));
    if (output.segments?.some((run, index) => run.id
      && sanitizeProjectId(run.id) !== sanitizeProjectId(local?.segments?.[index]?.id || ''))) return '';
  }
  return JSON.stringify([scope, binding, link.host, link.transport, link.operationGeneration,
    link.disconnectGeneration, link.expectedCard.pickerSelectionId]);
}

function readCurrent(cardId, projectId) {
  const link = getCardLinkState();
  if (!knownController(cardId) || !editorIsCurrent(cardId, projectId, 'pattern', link)) return null;
  return { link, paired: readPersistedCardIdentity(), control: getCardController(cardId) };
}

export function captureCompPress(event, { link, projectId, outputs, scope, control }, read = readCurrent) {
  if (event?.type !== 'click') return null;
  const key = compReplayKey(link, projectId, outputs, scope);
  if (!key || control.state !== 'free' || control.busy || control.label) return null;
  const cardId = link.card.id;
  return captureToolPress(event, cardId, projectId, () => {
    const now = read(cardId, projectId);
    if (!now || now.control.state !== 'free' || now.control.label || now.control.generation !== control.generation
      || now.paired?.id !== cardId || now.paired.pickerSelectionId !== link.expectedCard.pickerSelectionId
      || compReplayKey(now.link, projectId, outputs, scope) !== key) return null;
    return { ...now.control, binding: key, target: selectedTestTarget(now.link, 'pattern') };
  });
}
