import { readCardStatusEnvelope } from './cardPushClient.js';
import {
  buildLivePreviewControlPayload,
  postPreviewRestoreControl,
  readCardZonesFromCard,
  zoneConfirmsLivePreviewIntent,
} from './cardLiveControl.js';
import {
  localOutput,
  restoreCapturedPlayback,
  samePlayback,
  samePreviewContext,
  samePreviewSelection,
} from './patternLabPreviewSession.js';

// While Patterns is idle, capture the actual card state. Installed looks can
// contain a different renderer per zone and user adjustments to that look.
export async function captureCardOwnLook({ host, transport, readStatus = readCardStatusEnvelope, readZones = readCardZonesFromCard } = {}) {
  try {
    const status = await readStatus({ host, transport, timeoutMs: 1800 });
    if (!status?.cardId || !status.bootId || !localOutput(status) || status.playlist?.playing) return null;
    const zones = await readZones({ host, transport, expectedCardId: status.cardId });
    if (!Array.isArray(zones?.zones) || !zones.zones.length) return null;
    const after = await readStatus({ host, transport, timeoutMs: 1800 });
    if (!samePreviewContext(status, after) || !samePreviewSelection(status, after) || !localOutput(after)) return null;
    return { status: after, zones };
  } catch {
    return null;
  }
}

function stillTrying(intent, current) {
  const payload = buildLivePreviewControlPayload(intent);
  const named = current.status.currentLookId || current.status.currentPatternId;
  if (named && named !== payload.patternId) return false;
  const targets = intent.zone ? current.zones.filter(zone => zone.id === intent.zone) : current.zones;
  return targets.length > 0 && targets.every(zone => zoneConfirmsLivePreviewIntent(payload, zone));
}

/** Restore only our own preview. Never save, restart, or overwrite a new session. */
export async function releasePatternPreview(captured, {
  host, transport, preferBridge = false, intent, isCurrent = () => true,
  readStatus = readCardStatusEnvelope, readZones = readCardZonesFromCard, postControl = postPreviewRestoreControl,
} = {}) {
  if (!captured || !intent) return { released: false, reason: 'nothing-captured' };
  const before = { ...captured.zones, status: captured.status };
  const expectedCardId = before.status.cardId;
  const statusNow = async () => {
    const status = await readStatus({ host, transport, timeoutMs: 1800 });
    if (!isCurrent() || !samePreviewContext(before.status, status) || !localOutput(status) || status.playlist?.playing) {
      throw Object.assign(new Error('Card playback changed.'), { reason: 'superseded' });
    }
    return status;
  };
  const capture = async () => {
    const status = await statusNow();
    const zones = await readZones({ host, transport, expectedCardId });
    if (!zones?.zones?.length || !isCurrent()) throw new Error('Card zones unavailable.');
    return { ...zones, status };
  };
  const command = async (payload, _isCurrent, expectedPlayback) => {
    const status = await statusNow();
    if (!samePreviewSelection(expectedPlayback, status)) {
      throw Object.assign(new Error('Another look is playing.'), { reason: 'superseded' });
    }
    return postControl(payload, {
      host, transport, preferBridge, expectedCardId, timeoutMs: 2200, previewArbitration: { isCurrent },
    });
  };
  try {
    const current = await capture();
    if (samePlayback(before, current)) return { released: true };
    if (!stillTrying(intent, current)) return { released: false, reason: 'superseded' };
    await restoreCapturedPlayback({
      before, current, isCurrent, nativeApplied: true, command, capture, readReleasedOutput: capture,
    });
    return { released: true };
  } catch (error) {
    return { released: false, reason: error?.reason || 'failed', error };
  }
}
