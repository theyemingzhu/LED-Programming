import { lightsDirector } from './lightsDirector.js';
import { beginScreenPlayback } from './screenPlayback.js';

export const SHOW_LIGHTS_CLAIM_ID = 'show-live-sound';

export function showLightDelivery(status) {
  // A slow socket can recover before the director has to open a new
  // session. A live claim alone says nothing about frame delivery.
  if (status?.state === 'live' && status.delivered === true) return 'streaming';
  if (status?.state === 'reconnecting' || (status?.state === 'live' && status.stalledMs > 0)) return 'waiting';
  return 'idle';
}

export async function claimShowLights({ getFrame, ...options }) {
  const preview = await beginScreenPlayback({ ...options, screen: 'show', label: 'Live sound' });
  return preview.claimFrames({ id: SHOW_LIGHTS_CLAIM_ID, getFrame });
}

export async function stopShowLights(claim, director = lightsDirector) {
  claim.release({ immediate: true });
  await director.whenSettled();
  return director.statusFor(SHOW_LIGHTS_CLAIM_ID);
}
