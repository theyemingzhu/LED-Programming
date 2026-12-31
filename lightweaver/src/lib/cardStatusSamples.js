const uint32 = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

// The firmware reports its last completed measurement window, not a history.
// Keep only measured fields, including through a second normalization.
export function cardOutputSample(status) {
  const raw = status?.lwOutput;
  if (!status?.bootId || !status.cardId || (raw !== undefined && raw?.contract !== 1)) return;
  const prior = status.outputSample;
  const fps = raw ? raw.measuredFps : prior?.fps;
  const uptimeMs = raw ? status.uptimeMs : prior?.uptimeMs;
  // The firmware initializes FPS to zero before its first one-second window.
  if (!uint32(fps) || fps > 65535 || (uint32(uptimeMs) && uptimeMs < 1000)) return;
  const source = raw ? raw.sourceClass : prior?.source;
  const loopUs = raw ? raw.timing?.loopPassMaxUs : prior?.loopUs;
  const showUs = raw ? raw.timing?.showMaxUs : prior?.showUs;
  return {
    fps,
    ...(uint32(uptimeMs) && { uptimeMs }),
    ...((source === 'local' || source === 'external') && { source }),
    ...(uint32(loopUs) && { loopUs }),
    ...(uint32(showUs) && { showUs }),
  };
}

// One bounded summary per card, in this tab only. The caller passes existing
// observations. No reads, control decisions or persistence take place here.
export function createCardStatusSamples() {
  const counted = new WeakSet();
  const recent = [];
  let boot, first, last, losing = false;
  const values = { count: 0, spanMs: 0, longestMs: 0, missed: 0, bootChanges: 0, reconnects: 0 };

  function record(status, now) {
    if (counted.has(status)) return;
    counted.add(status);
    const sample = cardOutputSample(status);
    // Active and group views can deliver the same reply in different objects.
    if (sample?.uptimeMs != null) {
      const key = [status.bootId, sample.uptimeMs];
      if (recent.some(([id, ms]) => id === key[0] && ms === key[1])) return;
      recent.push(key);
      if (recent.length > 16) recent.shift();
    }
    if (sample || values.output) {
      const { count = 0, zero = 0, maxLoopUs, maxShowUs } = values.output || {};
      const loop = Math.max(maxLoopUs ?? -1, sample?.loopUs ?? -1);
      const show = Math.max(maxShowUs ?? -1, sample?.showUs ?? -1);
      // A missing measurement clears the latest reading, never the history.
      values.output = {
        count: count + (sample ? 1 : 0), zero: zero + (sample?.fps === 0 ? 1 : 0),
        ...(sample && { lastFps: sample.fps }),
        ...(sample?.source && { source: sample.source }),
        ...(sample?.uptimeMs != null && { uptimeMs: sample.uptimeMs }),
        ...(loop >= 0 && { maxLoopUs: loop }),
        ...(show >= 0 && { maxShowUs: show }),
      };
    }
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
    if (!values.count && piece.lookupAttempted) {
      const early = values.beforeFirst ??= { notFound: 0, wrongCard: 0, wifiPending: 0 };
      if (piece.reason === 'wrong-card') early.wrongCard++;
      else if (piece.reason === 'wifi-pending') early.wifiPending++;
      else early.notFound++;
    } else values.missed++;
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

  return { record, missed, connection, summary: () => values.count
    ? { ...values, ...(values.beforeFirst && { beforeFirst: { ...values.beforeFirst } }),
      ...(values.output && { output: { ...values.output } }) } : undefined };
}
