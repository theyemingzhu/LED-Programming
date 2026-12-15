import { useMemo, useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from './cardLink.js';
import { connectedCardTableLimitsKey, tableLimitsFromKey } from './cardCapabilityEvidence.js';

// The connected card's table sizes for an editor. Re-renders only when the
// limits or the connected state change, not on every status poll.
export function useCardTableLimits() {
  const key = useSyncExternalStore(subscribeCardLink, () => connectedCardTableLimitsKey(), () => connectedCardTableLimitsKey(null));
  const connected = useSyncExternalStore(subscribeCardLink, () => isCardLinkConnected(getCardLinkState()), () => false);
  return useMemo(() => ({ limits: tableLimitsFromKey(key), connected }), [key, connected]);
}
