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
