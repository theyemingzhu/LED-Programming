import { wifiJoinPending } from './wifiJoinPending.js';

// A verified card can answer while one of its runtime checks still says
// no. That is different from a write that lost its acknowledgement.
export function runtimeRecoveryExplanation({ link, lifecycle } = {}) {
  const status = link?.readiness;
  if (lifecycle?.state !== 'attention-required' || !lifecycle.exactCard || lifecycle.commandReady
    || (lifecycle.reason && lifecycle.reason !== 'runtime-not-ready')
    || !['connected-direct', 'connected-bridge'].includes(link?.state)
    || ['failed', 'pending', 'recovering'].includes(link.activity)
    || !link.card?.id || status?.cardId !== link.card.id
    || !link.validatedBootId || status.bootId !== link.validatedBootId) return '';
  if (status.safeMode) return 'The card is in safe mode. Its saved project may still be on it.';
  if (status.configValid === false) return 'The card reports that its setup is invalid.';
  if (status.outputReady === false) return 'The card’s light outputs are not ready.';
  if (status.knownGoodProject === false) return 'The card has not confirmed a working project.';
  if (wifiJoinPending(status.wifi)) return 'The card is still joining Wi-Fi.';
  const phase = status.runtimePhase === 'recovering' ? 'The card is recovering. ' : '';
  if (status.playbackReady === false) return phase + 'Playback is not ready.';
  if (status.playbackReady !== true) return phase + 'The card has not reported whether playback is ready.';
  if (status.commandReady === false) return phase + 'Playback is available. The card is not ready for new settings.';
  if (status.provisionalSetup) return 'The card is running its temporary light test.';
  if (status.runtimePhase !== 'ready') return phase.trim() || 'The card has not confirmed it is ready.';
  return '';
}
