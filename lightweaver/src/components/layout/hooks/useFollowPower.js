import { useEffect, useState, useSyncExternalStore } from 'react';
import { getCardLinkState, subscribeCardLink } from '../../../lib/cardLink.js';
import {
  freshJourneyEvidence, getCardJourneyEvidence, hasFreshCardJourneyBlackout,
  refreshCardJourneyBlackout, subscribeCardJourneyEvidence,
} from '../../../lib/cardJourneyEvidence.js';

// The physical switch can leave the pattern id untouched. A change to or from
// zero calls for a zones check. Zero alone is also a valid dimmer setting.
function outputSignal(status) {
  if (status?.blackout === true || status?.currentPatternId === 'blackout') return 'off';
  const bytes = [status?.lwOutput?.requestedBrightnessByte, status?.lwOutput?.brightnessByte].filter(Number.isFinite);
  return !bytes.length ? 'legacy' : bytes.includes(0) ? 'zero' : 'lit';
}

export function followPowerKey(link) {
  const status = link?.readiness;
  if (!status?.cardId || !link.host || link.card?.id !== status.cardId
    || (link.expectedCard?.id && link.expectedCard.id !== status.cardId)
    || (link.validatedBootId && link.validatedBootId !== status.bootId)
    || !['connected-direct', 'connected-bridge'].includes(link.state)) return '';
  return JSON.stringify([status.cardId, status.bootId, link.host, link.transport, status.projectId, outputSignal(status)]);
}

export async function checkFollowPower(link, projectId) {
  const key = followPowerKey(link);
  if (!key) return null;
  // A successful zones read publishes a new frozen list. Status-only reads
  // preserve its identity. Never spend yesterday's "on" after a missed read.
  const before = getCardJourneyEvidence().zones;
  await refreshCardJourneyBlackout({ cardLink: link, openProjectId: projectId, reason: 'follow-power' });
  return { key, before };
}

export function followPowerHold(link, checked, evidence = getCardJourneyEvidence()) {
  const key = followPowerKey(link);
  if (!key) return 'checking-lights';
  const fresh = freshJourneyEvidence(evidence, link);
  if (fresh.blackout || outputSignal(link.readiness) === 'off') return 'lights-off';
  if (checked?.key !== key) return 'checking-lights';
  if (hasFreshCardJourneyBlackout(link, fresh) && fresh.zones !== checked.before) return '';
  return outputSignal(link.readiness) === 'legacy' ? '' : 'checking-lights';
}

// Only the automatic stream waits. Wiring's explicit light checks keep their
// own claim. Arrange and Wiring share this hook across a change of panel.
export function useFollowPower(status, projectId, enabled) {
  const current = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const evidence = useSyncExternalStore(subscribeCardJourneyEvidence, getCardJourneyEvidence, getCardJourneyEvidence);
  const link = { ...current, readiness: status };
  const key = enabled ? followPowerKey(link) : '';
  const [checked, setChecked] = useState(null);
  useEffect(() => {
    setChecked(null);
    if (!key) return;
    let cancelled = false;
    let timer;
    const read = async () => {
      const result = await checkFollowPower(link, projectId);
      if (cancelled) return;
      setChecked(result);
      if (followPowerHold(link, result) === 'checking-lights') timer = setTimeout(read, 5000);
    };
    void read();
    return () => { cancelled = true; clearTimeout(timer); };
    // Only recheck on entry or a change of card, boot, route, project or output.
  }, [key, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  return enabled ? followPowerHold(link, checked, evidence) : '';
}
