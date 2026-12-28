import { getCardLinkState, subscribeCardLink } from './cardLink.js';
import { isCardTransportConnected } from './cardConnectionFlow.js';

// A temporary trial has no playback authority. Show the question's GPIO only
// while its original verified candidate still matches the current answer.
let asking = null;
const listeners = new Set();

export function subscribePinTest(listener) {
  listeners.add(listener);
  const unsubscribe = subscribeCardLink(listener);
  return () => { listeners.delete(listener); unsubscribe(); };
}

export function showPinTest({ cardId, outputId, targetPin }, check) {
  if (typeof check !== 'function') return;
  const current = { check, pin: { cardId, outputId, pin: Number(targetPin) } };
  asking = current;
  listeners.forEach(listener => listener());
  return () => {
    if (asking !== current) return;
    asking = null;
    listeners.forEach(listener => listener());
  };
}

export function visiblePinTest(projectId, link = getCardLinkState()) {
  if (!asking || !projectId || !isCardTransportConnected(link) || link.missedPings
    || link.handoffCorrelation || link.requiresStableRevalidation) return null;
  const { check, pin } = asking;
  const status = link.readiness;
  if (!pin.cardId || link.card?.id !== pin.cardId || link.expectedCard?.id !== pin.cardId
    || status?.cardId !== pin.cardId || status.projectId !== projectId
    || !link.validatedBootId || link.validatedBootId !== status.bootId) return null;
  try { check(status); } catch { return null; }
  return pin;
}
