import { cardIdFromEspMac } from './cardCommissioningFlow.js';
import { isCardLinkConnected, isCardTransportConnected } from './cardConnectionFlow.js';
import { cardNameFromStatus, normalizeCardNameInput } from './cardNameRules.js';

// Refuse a connected card even if it is empty, or the evidence is no
// longer strong enough to name the current USB connection.
export function protectsConnectedCard(link, id) {
  return Boolean(id && isCardTransportConnected(link) && (link.card?.id === id || link.readiness?.cardId === id));
}

// Keep this evidence in the current inspection only. A granted serial port
// or a remembered card alone says nothing about what is plugged in now.
export function captureConnectedUsb(link, { port, hello, hardware } = {}) {
  const id = hello?.cardId || hardware?.cardId;
  if (!port || !/^lw-[0-9a-f]{12}$/.test(id)
    || (hello && (!hello.bootId || hello.bootId !== link?.validatedBootId))
    || (hardware && (hardware.cardId !== id || cardIdFromEspMac(hardware.mac) !== id))) return null;
  const proof = {
    id, port, name: normalizeCardNameInput(hello?.cardName).name, bootId: link?.validatedBootId,
    host: link?.host, operation: link?.operationGeneration, disconnect: link?.disconnectGeneration,
  };
  return connectedUsbIdentity(link, proof) ? proof : null;
}

export function connectedUsbIdentity(link, proof) {
  if (!proof?.port || proof.port.connected === false || !isCardLinkConnected(link)
    || link.card?.id !== proof.id || link.readiness?.cardId !== proof.id
    || (link.expectedCard?.id && link.expectedCard.id !== proof.id)
    || !proof.bootId || link.readiness.bootId !== proof.bootId || link.validatedBootId !== proof.bootId
    || link.host !== proof.host || link.operationGeneration !== proof.operation || link.disconnectGeneration !== proof.disconnect
    || link.requiresStableRevalidation || link.handoffCorrelation || link.missedPings) return null;
  return { id: proof.id, name: normalizeCardNameInput(cardNameFromStatus(link.readiness)).name || proof.name };
}
