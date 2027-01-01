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
