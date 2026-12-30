import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ensureLiveStreamPermission, getLightsDirector } from '../../../lib/lightsDirector.js';
import { cardSwitchPending, subscribeCardSwitch } from '../../../lib/cardSwitch.js';
import { getCardLinkState, subscribeCardLink } from '../../../lib/cardLink.js';
import { supportsExactCardWrites } from '../../../lib/cardExactWrites.js';
import { selectedTestTarget, testGrantLoss, testGrantMatches, testTarget } from '../../../lib/lightTestSession.js';
import { beginControllerTest, canControlCard, getCardController, noteControllerScreen } from '../../../lib/cardController.js';
import { editorLeads, hasEditorInput, useCheckingLights, useEditorController } from '../../../lib/editorControl.js';
import { checkingFirstLights } from '../../../lib/firstInstallState.js';
import { beginToolPlayback } from './layoutToolPress.js';

export { ensureLiveStreamPermission };

// One card shows one stream. Whoever owns it ('placed' look, 'wiring' marker or
// 'arrange', the artwork as it is)
// is held here, so ticking one control stands the other down.
let owner = null;
const listeners = new Set();
export function claimLiveStream(who) {
  if (owner === who) return;
  owner = who;
  listeners.forEach(listener => listener());
}
export function releaseLiveStream(who) {
  if (owner !== who) return;
  owner = null;
  listeners.forEach(listener => listener());
}
export function useLiveStreamOwner() {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener); },
    () => owner,
    () => null,
  );
}

export const LIVE_FPS = 18;

let hookCount = 0;
const subscribeToLights = listener => getLightsDirector().subscribe(listener);
const subscribeVisibility = listener => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};
const visible = () => !document.hidden;
const foreground = () => getLightsDirector().getFrontScreen();

// Only changes at a delivery boundary. A frame count or a changing stall
// duration would make the whole card bar render on every tick.
export function useLiveStreamFollowing(cardId) {
  const checking = useCheckingLights(cardId);
  const control = useEditorController(cardId);
  const following = useSyncExternalStore(subscribeToLights, () => getLightsDirector().isFollowing(cardId), () => false);
  return !checking && !control.busy && control.state === 'owned' && following;
}

// While `running`, this control holds a claim on the lights: `getFrame(secondsSinceStart)`
// returns hex colours in the card's physical order, read fresh every tick, so
// a change shows at once. One session is shared by every control in this
// window (see lightsDirector.js), so switching from one to another changes the
// frame source without stopping the stream. Releasing the last claim
// releases the stream, and the card's own playback resumes by itself. Returns this control's status (or null). After the claim is released the status
// keeps saying 'stopping' until the director has really let go of the lights,
// then 'restored' (or the error), until the next run. If another claim keeps
// the session alive it says 'handed-over': the card's own look is not back.
//
// `level` ('screen', the default, or 'test') says how firmly this claim holds
// the lights: a test (the wiring marker, a pin count) beats a screen claim. It
// is read fresh, so changing it never re-claims.
//
// `screen` names the Studio screen the control lives on (these controls are all
// in Layout). The claim drives only while that screen is in front (see
// lightsDirector.setFrontScreen), and parks while the owner is elsewhere.
export function useLiveFrameStream({ running: requested, getFrame, host, cardId, projectId, bootId = '', editorFollow = false, level = 'screen', screen = 'layout', source = '', fps = LIVE_FPS, immediateStop = false, testActive = requested, onTestLost, toolPress }) {
  const switching = useSyncExternalStore(subscribeCardSwitch, cardSwitchPending, cardSwitchPending);
  const inFront = useSyncExternalStore(subscribeToLights, foreground, () => null) === screen;
  const shown = useSyncExternalStore(subscribeVisibility, visible, () => false);
  const control = useEditorController(cardId);
  const checking = useCheckingLights(cardId);
  const link = getCardLinkState();
  const boot = bootId || link.readiness?.bootId;
  const eligible = requested && !checking && !switching && inFront && shown && cardId && link.card?.id === cardId && boot
    && boot === link.readiness?.bootId && (!editorFollow || link.readiness?.projectId === projectId);
  const test = level === 'test';
  const tool = toolPress !== undefined;
  const scoped = test || tool;
  const armed = scoped && testActive;
  const target = armed ? testTarget(cardId, boot, projectId, screen) : '';
  const selected = useSyncExternalStore(subscribeCardLink, () => armed ? selectedTestTarget(getCardLinkState(), screen) : '', () => '');
  const [testGrant, setTestGrant] = useState(null);
  const lost = useRef(onTestLost);
  lost.current = onTestLost;
  // Only the start of a press obtains a grant. Changes in eligibility, boot
  // or selection can suspend or retire that press, never repeat it.
  useEffect(() => {
    if (!armed) { setTestGrant(null); return undefined; }
    if (!eligible || !target || target !== selectedTestTarget(getCardLinkState(), screen)
      || !(tool ? toolPress?.(target) : hasEditorInput(cardId, projectId, screen))) {
      if (tool && requested) lost.current?.('lost');
      return undefined;
    }
    let cancelled = false;
    const grant = test ? beginControllerTest(getCardLinkState(), source || 'Test lights')
      : beginToolPlayback(getCardLinkState(), source);
    void grant.then(result => {
      if (cancelled) return;
      if (!result.ok) { lost.current?.('lost'); return; }
      setTestGrant({ ...result, cardId, target, generation: getCardController(cardId).generation });
    });
    return () => {
      cancelled = true;
      void grant.then(async result => {
        await getLightsDirector().whenSettled();
        result.end?.();
      });
    };
  }, [armed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!armed || !testGrant) return;
    const reason = testGrantLoss(testGrant, selected, getCardController(testGrant.cardId))
      || ((!shown || !inFront || switching || checking) ? 'lost' : '');
    if (!reason) return;
    setTestGrant(null);
    lost.current?.(reason);
    void getLightsDirector().whenSettled().then(() => testGrant.end?.());
  }, [armed, testGrant, selected, control, shown, inFront, switching, checking]);
  const permitted = canControlCard(link) && (scoped ? testGrantMatches(testGrant, target, selected, control) : editorLeads(control) && !control.busy);
  const running = Boolean(eligible && permitted);
  const id = useRef(null);
  if (id.current === null) id.current = `live-stream-${hookCount += 1}`;
  const selection = useRef({ host, cardId, projectId });
  selection.current = { host, cardId, projectId };
  const latest = useRef(getFrame);
  latest.current = getFrame;
  const levelRef = useRef(level);
  levelRef.current = level;
  const handle = useRef(null);
  const sourceRef = useRef(source);
  useLayoutEffect(() => {
    sourceRef.current = source;
    handle.current?.setSource(source);
  }, [source]);
  // Warming a permission can displace a different computer. A viewer
  // must make no request for the lights until an explicit edit or test.
  useEffect(() => { handle.current?.setLevel(level); }, [level]);
  useEffect(() => {
    if (!running) return undefined;
    // A background poll can find the same card at its setup address. A
    // fresh test must use the route verified for this press, not the poll
    // winner. Snapshot it once so later polls cannot redirect the stream.
    const current = getCardLinkState();
    const directTest = test && current.state === 'connected-direct' && supportsExactCardWrites(current.readiness);
    if (directTest && (!current.host || !canControlCard(current)
      || !testGrantMatches(testGrant, target, selectedTestTarget(current, screen), getCardController(cardId)))) return undefined;
    const claim = getLightsDirector().claim({
      id: id.current,
      livePreview: true,
      editorFollow,
      bootId: boot,
      controllerGeneration: control.generation,
      validate: () => {
        const now = getCardLinkState();
        return !cardSwitchPending() && !document.hidden && !checkingFirstLights(cardId) && now.card?.id === cardId
          && now.readiness?.bootId === boot && (!editorFollow || now.readiness?.projectId === projectId)
          && getCardController(cardId).generation === control.generation && canControlCard(now)
          && (scoped ? testGrantMatches(testGrant, target, selectedTestTarget(now, screen), getCardController(cardId))
            : editorLeads(getCardController(cardId)) && !getCardController(cardId).busy);
      },
      level: levelRef.current,
      source: sourceRef.current,
      screen,
      getFrame: seconds => latest.current(seconds),
      host: directTest ? current.host : selection.current.host,
      cardId: selection.current.cardId,
      projectId: selection.current.projectId,
    });
    handle.current = claim;
    return () => {
      if (handle.current === claim) handle.current = null;
      claim.release({ immediate: immediateStop || test });
    };
    // Discovery may find the same card at another address. Keep the session
    // on its starting address while the paired card and project stay the same.
  }, [running, cardId, projectId, boot, screen, control.generation, editorFollow, immediateStop, test, scoped, target, testGrant]);
  // Declared after the claim effect so it cleans up after the release on unmount.
  useEffect(() => () => getLightsDirector().forget(id.current), []);
  const live = useSyncExternalStore(
    subscribeToLights,
    () => {
      const status = getLightsDirector().statusFor(id.current, { awaitingTest: test && armed && eligible && !testGrant });
      // A new run never inherits the last run's ending.
      return running && status?.released ? null : status;
    },
    () => null,
  );
  const delivering = running && live?.state === 'live' && live?.delivered;
  useEffect(() => {
    if (!delivering || !getLightsDirector().isFollowing(cardId)) return;
    const current = getCardLinkState();
    const proof = getLightsDirector().frameEvidence(cardId);
    if (proof?.source === source && proof.bootId === boot && proof.projectId === projectId
      && current.card?.id === cardId && getCardController(cardId).generation === control.generation) {
      noteControllerScreen(current, test ? 'Test lights' : screen === 'pattern' ? 'Patterns' : 'Layout', { source });
    }
  }, [delivering, cardId, boot, projectId, control.generation, screen, source, test]);
  const testSession = useMemo(() => testGrant && ({ target: testGrant.target, generation: testGrant.generation }), [testGrant]);
  return useMemo(() => running && testSession && test && live ? { ...live, testSession } : live, [running, testSession, test, live]);
}
