import { cardControlBinding, cardControllerHeaders, canControlCard, getCardController } from './cardController.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState } from './cardLink.js';
import { pushLiveHardwareToCard } from './cardLiveControl.js';
import { readCardStatusEnvelope } from './cardPushClient.js';
import { cardSwitchPending } from './cardSwitch.js';
import { normalizeUsbLedColorOrder } from './usbLedColorOrder.js';

const changed = () => new Error('The card or color test changed. Start the check again.');
const unconfirmed = () => new Error('Studio could not confirm the color order on the card. Start the check again.');

function currentSession(id) {
  const link = getCardLinkState();
  const control = getCardController(id);
  if (cardSwitchPending() || globalThis.document?.hidden || link.card?.id !== id
    || control.state !== 'owned' || !control.busy || !canControlCard(link)) throw changed();
  const wireGeneration = control.localOnly ? null : Number(cardControllerHeaders(link)['X-Lightweaver-Controller-Generation']);
  return { link, paired: readPersistedCardIdentity(), generation: control.generation, wireGeneration, owned: true };
}

// Reuse only the grant that is already showing this test. A new session on
// the same address, or even on the same card, cannot inherit either answer.
export async function readColorOrder({ cardId, projectId, stillCurrent }, {
  session = currentSession, read = readCardStatusEnvelope, write = pushLiveHardwareToCard,
} = {}) {
  const capture = () => {
    if (!stillCurrent()) throw changed();
    const { link, paired, generation, wireGeneration, owned } = session(cardId);
    const binding = cardControlBinding(link);
    if (!owned || !binding || !projectId || link.readiness?.projectId !== projectId || link.card?.id !== cardId
      || !link.validatedBootId || link.missedPings || link.expectedCard?.id !== cardId || paired?.id !== cardId
      || (link.expectedCard.pickerSelectionId || '') !== (paired.pickerSelectionId || '')) throw changed();
    const key = JSON.stringify([binding, generation, wireGeneration, paired.pickerSelectionId, link.host,
      link.transport, link.bridgeLifecycle, link.operationGeneration, link.disconnectGeneration]);
    return { key, binding, link, wireGeneration };
  };
  const target = capture();
  const { host, transport } = target.link;
  const options = { host, transport, expectedCardId: cardId, autoDiscover: false, timeoutMs: 4500 };
  const current = () => {
    try { return target.key === capture().key; } catch { return false; }
  };
  const inspect = status => {
    if (!current() || status?.app !== 'Lightweaver' || status.ok === false
      || cardControlBinding({ ...target.link, readiness: status }) !== target.binding
      || status.runtimePhase !== 'ready' || status.knownGoodProject !== true || status.commandReady !== true
      || status.outputReady !== true || status.outputDriverReady === false || status.safeMode
      || status.wiringProbation?.active || status.provisionalSetup || status.blackout
      || status.currentPatternId === 'blackout' || status.lwOutput?.blackout) throw changed();
    const controlled = target.wireGeneration !== null;
    if (controlled !== !!status.capabilities?.controllerLease
      || (controlled && (status.controller?.generation !== target.wireGeneration
        || status.controller.active !== true || status.controller.busy !== true))) throw changed();
    const order = normalizeUsbLedColorOrder(status.led?.colorOrder, '');
    if (!order) throw new Error('The card did not report a supported color order. Check the card again.');
    const pixelCount = status.led?.pixels;
    if (!Number.isSafeInteger(pixelCount) || pixelCount < 1) throw changed();
    return { order, pixelCount };
  };
  const readFresh = async () => {
    if (!current()) throw changed();
    const status = await read(options).catch(() => { throw unconfirmed(); });
    return inspect(status);
  };
  const apply = async (order, expected) => {
    if (!current()) throw changed();
    return write({ colorOrder: order }, { ...options, previewStillCurrent: current,
      verifyHardwareTarget: status => requireSameOrder(expected, inspect(status)) });
  };
  return Object.freeze({ ...await readFresh(), cardId, bootId: target.link.validatedBootId, apply, readFresh });
}

function requireSameOrder(expected, actual) {
  if (actual.order !== expected.order || actual.pixelCount !== expected.pixelCount) {
    throw new Error('The card’s color order or light count changed. Start the check again.');
  }
}

export async function verifyColorOrder(check) {
  requireSameOrder(check, await check.readFresh());
  return check;
}

export async function correctColorOrder(check, order) {
  if (!order || normalizeUsbLedColorOrder(order, '') !== order) throw unconfirmed();
  await verifyColorOrder(check);
  if (order === check.order) return check;
  try {
    const reply = await check.apply(order, check);
    if (reply?.ok !== true || reply.cardId !== check.cardId || (reply.bootId !== undefined && reply.bootId !== check.bootId)
      || !Number.isSafeInteger(reply.stateRevision) || reply.stateRevision < 0
      || (reply.colorOrder !== undefined && reply.colorOrder !== order)) throw unconfirmed();
    // Earlier cards may omit colorOrder in the acknowledgement. Never
    // substitute the requested value for a fresh answer from that same boot.
    return await verifyColorOrder(Object.freeze({ ...check, order }));
  } catch { throw unconfirmed(); }
}
