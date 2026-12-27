// A test belongs to one deliberate press. A new route to that card is fine,
// but a newly booted card or a different installed project needs a new press.
export function testTarget(cardId, bootId, projectId, screen = 'layout') {
  return cardId && bootId && projectId ? JSON.stringify([cardId, bootId, projectId, screen]) : '';
}

export function selectedTestTarget(link, screen = 'layout') {
  const status = link?.readiness;
  if (!status?.cardId || status.cardId !== link.card?.id || !status.bootId || status.bootId !== link.validatedBootId
    || (link.expectedCard?.id && link.expectedCard.id !== status.cardId)
    || link.requiresStableRevalidation || link.handoffCorrelation) return '';
  if (link.cardBlank === true) return 'blank';
  return testTarget(status.cardId, status.bootId, status.projectId, screen);
}

export function testGrantLoss(grant, selected, control) {
  if (!grant) return '';
  if (selected && selected !== grant.target) return 'changed';
  const permissionLost = grant.playback ? control.busy : !control.busy;
  if (control.state !== 'owned' || permissionLost || control.generation !== grant.generation || !grant.current()) return 'lost';
  return '';
}

export function testGrantMatches(grant, target, selected, control) {
  return Boolean(target && selected === target && grant?.target === target && !testGrantLoss(grant, selected, control));
}

// Keep the save hold separate from the description of test delivery.
export function lightCheckState({ pinTest, checking, control, follow, link, projectId }) {
  if (pinTest || checking) return 'light-test';
  if (control.state !== 'owned' || !control.busy) return '';
  const stalled = follow.stalledTest;
  return follow.who === 'wiring' && follow.state === 'light-test' && stalled && stalled.generation === control.generation
    && projectId === link.readiness?.projectId && stalled.target === selectedTestTarget(link)
    ? 'reconnecting' : 'light-test';
}
