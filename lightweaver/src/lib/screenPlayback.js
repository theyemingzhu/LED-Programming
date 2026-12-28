import { LIGHTS_LEVEL, lightsDirector } from './lightsDirector.js';
import { cardControlBinding, controllerForCommand, getCardController, noteControllerScreen } from './cardController.js';
import { getCardLinkState, subscribeCardLink } from './cardLink.js';
import { cardSwitchPending } from './cardSwitch.js';
import { checkingFirstLights } from './firstInstallState.js';

// The first legacy frame is a socket write. Acquire before opening that
// socket so Stop can use the same permission as Play, even on older cards.
export async function beginScreenPlayback({ director = lightsDirector, link, projectId, generation, screen, label, mayStart, signal }) {
  const cardId = link?.card?.id;
  const binding = cardControlBinding(link);
  const sameTarget = current => binding && current.transport === link.transport && current.validatedBootId === link.readiness.bootId
    && cardControlBinding(current) === binding && !cardSwitchPending();
  const check = () => {
    const current = getCardLinkState();
    if (!mayStart() || signal?.aborted || director.getFrontScreen() !== screen || !sameTarget(current) || current.host !== link.host
      || !projectId || projectId !== (current.readiness.projectId || current.readiness.piece?.id)) {
      throw Object.assign(new Error('Check the connected card and open its project before starting the preview.'), { reason: 'binding-changed' });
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
  const proof = await controllerForCommand(selected, '/api/stream/start', { screen: label, signal });
  proof.verify(check());
  noteControllerScreen(selected, label);
  function stillOwned(current) {
    if (!sameTarget(current) || checkingFirstLights(cardId) || getCardController(cardId).busy) return false;
    try { proof.verify(current); return true; }
    catch { return false; }
  }
  function currentLink() {
    const current = getCardLinkState();
    if (!stillOwned(current)) return null;
    if (current.host !== selected.host && (current.state !== 'connected-direct' || current.readiness.playbackReady !== true)) return null;
    return current;
  }

  // Pattern Lab can change recipes within one preview. A change of
  // renderer borrows the existing grant, never a fresh decision to play.
  function claimFrames({ id, getFrame, validate = () => true }) {
    let route = currentLink();
    if (!route || !mayStart() || !validate() || director.getFrontScreen() !== screen) {
      throw Object.assign(new Error('The card or project changed. Start the preview again.'), { reason: 'binding-changed' });
    }
    function follow(target) {
      const onRoute = () => {
        const current = getCardLinkState();
        return route === target && current.host === target.host && stillOwned(current);
      };
      return director.claim({
        id,
        level: LIGHTS_LEVEL.screen,
        screen,
        getFrame,
        host: target.host,
        cardId,
        projectId,
        bootId: link.readiness.bootId,
        controllerGeneration: proof.generation,
        validate: () => validate() && onRoute(),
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
      if (next.state === 'disconnected' || (['connected-direct', 'connected-bridge'].includes(next.state) && !stillOwned(next))) {
        route = null;
        return;
      }
      if (route.host === next.host || next.state !== 'connected-direct' || next.transport !== 'direct'
        || !claim.isDriving() || !mayStart() || !validate()
        || next.readiness.playbackReady !== true || !['starting', 'live', 'reconnecting'].includes(director.statusFor(id)?.state)) return;
      route = next;
      claim = follow(next);
    });
    return { release(options) { unsubscribe(); claim.release(options); } };
  }
  return { currentLink, claimFrames };
}
