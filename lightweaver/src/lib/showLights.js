import { LIGHTS_LEVEL, lightsDirector } from './lightsDirector.js';
import { cardControlBinding, controllerForCommand, getCardController, noteControllerScreen } from './cardController.js';
import { getCardLinkState, subscribeCardLink } from './cardLink.js';
import { cardSwitchPending } from './cardSwitch.js';
import { checkingFirstLights } from './firstInstallState.js';

export const SHOW_LIGHTS_CLAIM_ID = 'show-live-sound';

// The first legacy frame is a socket write. Acquire before opening that
// socket so Stop can use the same permission as Play, even on older cards.
export async function claimShowLights({ director = lightsDirector, link, projectId, generation, getFrame, mayStart, signal }) {
  const cardId = link?.card?.id;
  const binding = cardControlBinding(link);
  const sameTarget = current => binding && current.transport === link.transport
    && cardControlBinding(current) === binding && !cardSwitchPending();
  const check = () => {
    const current = getCardLinkState();
    if (!mayStart() || signal?.aborted || director.getFrontScreen() !== 'show' || !sameTarget(current) || current.host !== link.host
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
  function stillOwned(current) {
    if (!sameTarget(current) || checkingFirstLights(cardId) || getCardController(cardId).busy) return false;
    try { proof.verify(current); return true; }
    catch { return false; }
  }
  let route = selected;
  function follow(target) {
    const onRoute = () => {
      const current = getCardLinkState();
      return route === target && current.host === target.host && stillOwned(current);
    };
    return director.claim({
      id: SHOW_LIGHTS_CLAIM_ID,
      level: LIGHTS_LEVEL.screen,
      screen: 'show',
      getFrame,
      host: target.host,
      cardId,
      projectId,
      bootId: link.readiness.bootId,
      controllerGeneration: proof.generation,
      validate: onRoute,
      canRelease: onRoute,
    });
  }
  let claim = follow(route);
  // A direct card may answer on its IP before its name recovers. Only
  // follow a fresh verified route with the original Play permission.
  const unsubscribe = subscribeCardLink(() => {
    const next = getCardLinkState();
    if (!route) return;
    // A later out-of-order reply must not revive a permission whose
    // original card, boot, project or controller has already changed.
    if (next.state === 'disconnected' || (['connected-direct', 'connected-bridge'].includes(next.state)
      && (!stillOwned(next) || next.validatedBootId !== link.readiness.bootId))) {
      route = null;
      return;
    }
    if (route.host === next.host || next.state !== 'connected-direct' || next.transport !== 'direct'
      || !claim.isDriving() || !mayStart()
      || next.readiness.playbackReady !== true || !['starting', 'live', 'reconnecting'].includes(director.statusFor(SHOW_LIGHTS_CLAIM_ID)?.state)) return;
    route = next;
    claim = follow(next);
  });
  return { release(options) { unsubscribe(); claim.release(options); } };
}

export async function stopShowLights(claim, director = lightsDirector) {
  claim.release({ immediate: true });
  await director.whenSettled();
  return director.statusFor(SHOW_LIGHTS_CLAIM_ID);
}
