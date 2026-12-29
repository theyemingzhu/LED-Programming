// One bounded summary per card, in this tab only. The caller passes existing
// observations. No reads, control decisions or persistence take place here.
export function createCardStatusSamples() {
  const counted = new WeakSet();
  let boot, first, last, losing = false;
  const values = { count: 0, spanMs: 0, longestMs: 0, missed: 0, bootChanges: 0, reconnects: 0 };

  function record(status, now) {
    if (counted.has(status)) return;
    counted.add(status);
    first ??= now;
    const at = Math.max(last ?? now, now);
    values.longestMs = Math.max(values.longestMs, at - (last ?? at));
    values.spanMs = at - first;
    values.count++;
    last = at;
    if (boot && boot !== status.bootId) values.bootChanges++;
    boot = status.bootId;
  }

  function missed(piece) {
    if (counted.has(piece)) return false;
    counted.add(piece);
    values.missed++;
    return true;
  }

  // A room lookup can succeed while the active link still says reconnecting.
  // Count the transition once. Only the link itself ends that episode.
  function connection(link) {
    if (!boot || link.validatedBootId !== boot || link.handoffCorrelation
      || (link.expectedCard?.id && link.expectedCard.id !== link.card.id)) return false;
    if (link.state === 'connected-direct' || link.state === 'connected-bridge') losing = false;
    if (losing || link.reason !== 'card-stopped-answering'
      || (link.state !== 'reconnecting' && link.state !== 'reconnecting-bridge')) return false;
    losing = true;
    values.reconnects++;
    return true;
  }

  return { record, missed, connection, summary: () => values.count ? { ...values } : undefined };
}
