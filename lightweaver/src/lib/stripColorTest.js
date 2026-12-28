import { beginControllerTest, cardControlBinding, getCardController, noteControllerScreen } from './cardController.js';
import { getCardLinkState } from './cardLink.js';
import { cardSwitchPending } from './cardSwitch.js';
import { checkingFirstLights } from './firstInstallState.js';
import { getLightsDirector } from './lightsDirector.js';
import { colorOrderAnswers, solveColorOrder } from './usbLedColorOrder.js';
import * as liveOrder from './wireColorCheck.js';
import { wiringGuardFor } from './cardWiringMatch.js';
import { compFrameReader } from './layoutLiveFrame.js';
import { withTwinSegments } from './stripTwins.js';

const changed = 'The card or color test changed. Start the check again.';
const missed = 'Studio could not confirm the test color. Check the connection and start again.';

// The full test colors the card's actual pixel count. Only draw locations
// when every source LED maps exactly once. Twin dots consume no addresses.
export function stripColorPath(segments, twins, compiled, outputs, pixelCount) {
  if (!pixelCount || compiled?.pixels?.length !== pixelCount || compiled.pixels.some(p => p.inactive)
    || wiringGuardFor('physical', outputs, compiled.outputs).state !== 'match'
    || !compFrameReader(segments, compiled)) return '';
  const dots = [];
  for (const line of withTwinSegments(segments, twins)) {
    for (const { x, y } of line.pixels) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return '';
      dots.push('M' + x + ' ' + y + 'h.001');
    }
  }
  return dots.join(' ');
}

// One deliberate test owns one temporary claim. A page visit, an old reply
// or a return to the same card cannot start or continue that claim.
export function createStripColorTest({
  link, screen, projectId, current, preflight, onState, onConfirmed, onPicture, order = liveOrder,
}, {
  director = getLightsDirector(), getLink = getCardLinkState, getControl = getCardController,
  begin = beginControllerTest, note = noteControllerScreen,
} = {}) {
  const id = Symbol('shift-colors');
  const cardId = link?.card?.id;
  const bootId = link?.validatedBootId;
  const binding = cardControlBinding(link);
  let grant, generation, claim, check, unsubscribe, timer;
  let phase = 'idle', channel, frame, source, sentAt, solved, prior;
  const observations = {};
  const show = (next, fields) => {
    phase = next;
    onState({ phase, ...fields });
  };
  const selected = () => {
    const now = getLink();
    const status = now.readiness;
    return phase !== 'closed' && current() && binding && bootId && projectId && !cardSwitchPending()
      && !globalThis.document?.hidden && !checkingFirstLights(cardId) && director.getFrontScreen() === screen
      && binding === cardControlBinding(now) && now.validatedBootId === bootId && now.host === link.host
      && now.operationGeneration === link.operationGeneration && now.transport === link.transport && !now.missedPings
      && status.projectId === projectId && !status.safeMode && !status.blackout && !status.lwOutput?.blackout
      && status.currentPatternId !== 'blackout' && !status.wiringProbation?.active;
  };
  const held = () => {
    const control = getControl(cardId);
    return selected() && grant?.current() && control.state === 'owned' && control.busy && control.generation === generation;
  };
  const accepted = () => {
    const status = director.statusFor(id);
    const receipt = director.frameEvidence(cardId);
    return claim.isDriving() && status?.state === 'live' && status.delivered && director.isFollowing(cardId)
      && receipt && receipt !== prior && receipt.level === 'test' && receipt.screen === screen && receipt.source === source
      && receipt.cardId === cardId && receipt.bootId === bootId && receipt.projectId === projectId
      && receipt.ackAt >= sentAt && Date.now() - receipt.ackAt < 6000;
  };
  // Before the first frame only the new grant can authorize a baseline
  // read. Every later read or correction also needs this channel's receipt.
  const stillCurrent = () => held() && (!claim || accepted());
  const requireCurrent = () => { if (!stillCurrent()) throw new Error(changed); };
  function stop() {
    if (phase === 'closed') return;
    phase = 'closed';
    clearInterval(timer);
    unsubscribe?.();
    onPicture?.(null);
    claim?.release({ immediate: true });
    director.forget(id);
    if (grant?.ok) void director.whenSettled().then(grant.end);
  }
  function fail(error) {
    if (phase === 'closed') return;
    stop();
    onState({ phase: 'error', message: error?.message || changed });
  }
  function inspect() {
    if (phase === 'closed') return;
    if (!held() || !claim.isDriving()) return fail(new Error(changed));
    if (!accepted()) {
      if (phase !== 'sending' || Date.now() - sentAt > 8000) fail(new Error(missed));
      return;
    }
    if (phase !== 'sending') return;
    onPicture?.({ hex: frame[0], pixelCount: frame.length });
    show('question', { channel, answers: colorOrderAnswers(check.order, observations, channel) });
    note(getLink(), 'Test lights', { source });
  }
  function light(next) {
    channel = next;
    frame = Array(check.pixelCount).fill(next === 'R' ? '400000' : '004000');
    source = next === 'R' ? 'Shift colors · Red' : 'Shift colors · Green';
    prior = director.frameEvidence(cardId);
    sentAt = Date.now();
    onPicture?.({});
    show('sending');
    if (claim) claim.setSource(source);
    else {
      claim = director.claim({
        id, level: 'test', livePreview: true, screen, source, cardId, projectId, bootId,
        host: link.host, controllerGeneration: generation, validate: held, getFrame: () => frame,
      });
      unsubscribe = director.subscribe(inspect);
      // No status change fires when the connection goes completely quiet.
      timer = setInterval(inspect, 300);
    }
    inspect();
  }
  async function start() {
    if (phase !== 'idle') return;
    show('starting');
    try {
      const available = () => {
        if (!selected()) throw new Error(changed);
        const control = getControl(cardId);
        if (control.busy || !['owned', 'free'].includes(control.state)) {
          throw new Error('Finish any active test or save and take control of this card first.');
        }
        return control.generation;
      };
      const before = available();
      if (preflight) {
        await preflight();
        if (before !== available()) throw new Error(changed);
      }
      grant = await begin(link, 'Test lights');
      if (phase === 'closed') { grant.end?.(); return; }
      if (!grant.ok) throw new Error(grant.message || changed);
      generation = getControl(cardId).generation;
      requireCurrent();
      check = await order.readColorOrder({ cardId, projectId, stillCurrent });
      requireCurrent();
      if (check.pixelCount > 65535) throw new Error('Check the number of lights on this card first.');
      light('R');
    } catch (error) { fail(error); }
  }
  async function answer(seen) {
    if (phase !== 'question' || !colorOrderAnswers(check.order, observations, channel).includes(seen)) return;
    show('checking');
    try {
      requireCurrent();
      await order.verifyColorOrder(check);
      requireCurrent();
      observations[channel] = seen;
      if (channel === 'R') return light('G');
      solved = solveColorOrder(check.order, observations);
      if (!solved) throw new Error(changed);
      show('confirm', { solved, order: check.order });
    } catch (error) { fail(error); }
  }
  async function apply() {
    if (phase !== 'confirm') return;
    show('applying');
    try {
      requireCurrent();
      const verified = solved === check.order
        ? await order.verifyColorOrder(check)
        : await order.correctColorOrder(check, solved);
      requireCurrent();
      if (verified.order !== solved) throw new Error(changed);
      onConfirmed(solved);
      stop();
      onState({ phase: 'done' });
    } catch (error) { fail(error); }
  }
  return { start, answer, apply, stop };
}
