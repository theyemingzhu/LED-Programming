import { describePowerDraw, formatSupplyRange } from '../../lib/powerRecommendation.js';

// Presentation only. Saving rechecks the active transport independently.
export function projectCopyTarget(link, authority) {
  const id = link?.card?.id;
  const boot = link?.validatedBootId || link?.readiness?.bootId;
  return id && boot && !authority?.revoked && authority?.cardId === id && authority.bootId === boot ? id : '';
}

export function cardToolBackLabel(route, fromRoute) {
  if (fromRoute?.supportTool === 'guide' && route.section === 'settings') return 'Back to install guide';
  if (fromRoute?.supportTool === 'recovery') return 'Back to Recovery';
  return fromRoute?.section === 'support' || (!fromRoute && route.supportTool) ? 'Back to Support' : 'Back to Card';
}

export function powerReadings(range) {
  return { draw: range ? describePowerDraw(range) : 'Needs LED count', supply: formatSupplyRange(range) };
}

export function pinSelectionState(target, portsKnown) {
  if (!target) return { showPins: false, heading: 'Connect your card to test its pins.', status: 'Pin map · Waiting for a card' };
  return { showPins: true, heading: 'Pick the LED pin.', status: portsKnown ? '' : 'Checking the available pins.' };
}
