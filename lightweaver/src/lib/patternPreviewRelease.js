import { readCardStatusEnvelope } from './cardPushClient.js';
import { pushLivePreviewToCard, readCardZonesFromCard } from './cardLiveControl.js';
import { snapshotLooks } from './patternLabPreviewSession.js';

// Patterns tries a look on the lights with an ordinary live control, which the
// card keeps playing until something else changes it. Leaving the screen is
// the owner saying "that was a try-out", so the card goes back to the look it
// was playing before the first try. The look is read while the screen is idle
// and put back with the same controls the try-out used; nothing is saved.

// The same card, running the same project, as when the look was read. A save
// or an install bumps the revision: the card's own look is then the new one
// and the old reading must not be put back over it.
const SAME_CARD_FIELDS = ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint'];

const sameCard = (a, b) => SAME_CARD_FIELDS.every(field => a?.[field] === b?.[field]);

/** Read the card's own look: its status and every zone's look. Null when the
 *  card is streaming (that is not its own look) or cannot be read. */
export async function captureCardOwnLook({ host, transport, readStatus = readCardStatusEnvelope, readZones = readCardZonesFromCard } = {}) {
  try {
    const status = await readStatus({ host, transport, timeoutMs: 1800 });
    if (!status || status.streaming === true || status.playlist?.playing === true) return null;
    const zones = await readZones({ host, expectedCardId: status.cardId });
    if (!Array.isArray(zones?.zones) || !zones.zones.length) return null;
    return { status, zones };
  } catch {
    return null;
  }
}

/** Put the captured look back. Resolves { released, reason }; never throws. */
export async function releasePatternPreview(captured, {
  host, transport, preferBridge = false,
  readStatus = readCardStatusEnvelope, pushLook = pushLivePreviewToCard,
} = {}) {
  if (!captured) return { released: false, reason: 'nothing-captured' };
  try {
    const now = await readStatus({ host, transport, timeoutMs: 1800 });
    if (!sameCard(captured.status, now)) return { released: false, reason: 'card-changed' };
    if (now.streaming === true) return { released: false, reason: 'streaming-elsewhere' };
    const looks = snapshotLooks(captured.zones);
    if (!looks.length) return { released: false, reason: 'no-zones' };
    for (const look of looks) {
      await pushLook(look, { host, preferBridge, timeoutMs: 2200, latestOnly: false });
    }
    return { released: true };
  } catch (error) {
    return { released: false, reason: 'failed', error };
  }
}
