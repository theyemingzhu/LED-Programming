// What the connected card's menu knows: its firmware, the layout it plays and
// how that relates to the open one, and whether something needs the owner.
// Layout wording and actions come from useCardProjectLink; firmware state from
// the shell. Nothing here derives either a second time.
import { useCallback } from 'react';
import { cardLinkReasonText, isCardLinkConnected } from '../lib/cardLink.js';
import { cardSummaryAutoOpened, deriveCardSummary, markCardSummaryAutoOpened } from '../lib/cardSummary.js';
import { useCardProjectLink } from './useCardProjectLink.js';
import { useCardHomeName } from './useCardHomeName.js';

export function useLiveCardMenu({ link: cardLink, firmwareStatus, open, summary: {
  tooOld = false, onCardScreen = false, suppressAutoOpen = false, updateDismissed = false, onStartUpdate, onLater,
} = {} }) {
  const { link, run, cardId: linkedId } = useCardProjectLink();
  const homeName = useCardHomeName(cardLink);
  const cardId = linkedId || (tooOld ? String(cardLink?.expectedCard?.id || '') : '');
  const bootId = cardLink?.readiness?.bootId || cardLink?.validatedBootId || '';
  const summary = deriveCardSummary({
    cardId,
    firmwareVersion: cardLink?.card?.firmwareVersion || cardLink?.readiness?.firmwareVersion || '',
    buildId: cardLink?.card?.buildId || '',
    firmwareStatus,
    cardName: homeName.ownName,
    tooOld,
    tooOldText: tooOld ? cardLinkReasonText(cardLink?.reason === 'firmware-too-old' ? 'firmware-too-old' : 'identity-missing') : '',
    link,
    updateDismissed,
    onCardScreen,
    alreadyAutoOpened: cardSummaryAutoOpened(cardId, bootId),
  });
  const visible = Boolean(cardId) && (isCardLinkConnected(cardLink) || tooOld);
  // A narrow window has no spare room: the menu would cover Card Home's buttons.
  const roomToOpen = typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(min-width: 1024px)').matches;
  const markAutoOpened = useCallback(() => markCardSummaryAutoOpened(cardId, bootId), [cardId, bootId]);
  return {
    cardLink, summary, run, onStartUpdate, onLater,
    needsYou: visible && summary.dot,
    shouldAutoOpen: visible && summary.autoOpen && roomToOpen && !suppressAutoOpen && !open,
    mayStay: onCardScreen && !suppressAutoOpen,
    markAutoOpened,
  };
}
