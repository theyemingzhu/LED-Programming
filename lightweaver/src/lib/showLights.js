import { LIGHTS_LEVEL, lightsDirector } from './lightsDirector.js';
import { cardControlBinding, controllerForCommand, getCardController, noteControllerScreen } from './cardController.js';
import { getCardLinkState } from './cardLink.js';
import { cardSwitchPending } from './cardSwitch.js';
import { checkingFirstLights } from './firstInstallState.js';

export const SHOW_LIGHTS_CLAIM_ID = 'show-live-sound';

// The first legacy frame is a socket write. Acquire before opening that
// socket so Stop can use the same permission as Play, even on older cards.
export async function claimShowLights({ director = lightsDirector, link, projectId, generation, getFrame, mayStart, signal }) {
  const cardId = link?.card?.id;
  const binding = cardControlBinding(link);
  const sameTarget = current => binding && current.host === link.host && current.transport === link.transport
    && cardControlBinding(current) === binding && !cardSwitchPending();
  const check = () => {
    const current = getCardLinkState();
    if (!mayStart() || signal?.aborted || director.getFrontScreen() !== 'show' || !sameTarget(current)
      || !projectId || projectId !== (current.readiness.projectId || current.readiness.piece?.id)) {
      throw Object.assign(new Error('The card or project changed. Check it and press Play again.'), { reason: 'binding-changed' });
    }
    if (checkingFirstLights(cardId) || getCardController(cardId).busy) {
      throw Object.assign(new Error('A save or test is in progress. Let it finish first.'), { reason: 'controller-busy' });
    }
    return current;
  };
  const selected = check();
  const before = getCardController(cardId);
  if (before.generation !== generation) {
    throw Object.assign(new Error('Control changed. Check who has the card before trying again.'), { reason: 'controller-changed' });
  }
  const proof = await controllerForCommand(selected, '/api/stream/start', { screen: 'Live sound', signal });
  proof.verify(check());
  noteControllerScreen(selected, 'Live sound');
  return director.claim({
    id: SHOW_LIGHTS_CLAIM_ID,
    level: LIGHTS_LEVEL.screen,
    screen: 'show',
    getFrame,
    host: link.host,
    cardId,
    projectId,
    bootId: link.readiness.bootId,
    controllerGeneration: proof.generation,
    validate: () => {
      const current = getCardLinkState();
      if (!sameTarget(current) || checkingFirstLights(cardId) || getCardController(cardId).busy) return false;
      try { proof.verify(current); return true; }
      catch { return false; }
    },
  });
}

export async function stopShowLights(claim, director = lightsDirector) {
  claim.release({ immediate: true });
  await director.whenSettled();
  return director.statusFor(SHOW_LIGHTS_CLAIM_ID);
}
