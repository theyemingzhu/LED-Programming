// Only the queried host counts, never another address named in a reply.
// The newest verified host is first. A failed selection of an old row can
// retire that row's route only, even if another card now answers there.
export function checkedPickerRoutes(previous, host, cardId = '', failedCardId = '') {
  if (!host) return previous;
  const routes = new Map(previous);
  for (const [id, hosts] of previous) {
    if ((failedCardId && id !== failedCardId) || !hosts.includes(host)) continue;
    const rest = hosts.filter(value => value !== host);
    if (rest.length) routes.set(id, rest);
    else routes.delete(id);
  }
  if (cardId) routes.set(cardId, [host, ...(routes.get(cardId) || [])]);
  return routes;
}

// A remembered address, even for a known card, cannot interrupt a search.
export function wifiChoiceFor(card, routes) {
  const check = card.checked;
  return check?.binding && card.exactWrites && !card.wifiPending && !card.incompatible
    && check.id === card.id && check.host === card.host && check.host === routes.get(card.id)?.[0] ? check : null;
}

// Replace exactly the search that produced this row. Set the new owner
// before aborting the old one, including for synchronous abort handlers.
export function startPickerRequest(request, label, choice) {
  const before = request.current;
  if (before && (before.label !== 'search' || before.signal !== choice?.scan
    || before.signal.aborted || choice.id !== label)) return null;
  const controller = new AbortController();
  const task = { label, signal: controller.signal, abort: () => controller.abort() };
  request.current = task;
  before?.abort();
  return task;
}
