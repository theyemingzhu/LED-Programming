// "Checks once a day" on Card Home, for the piece whose card is connected.
import { useSyncExternalStore } from 'react';
import { DailyCheck } from '../components/pieces/DailyCheck.jsx';
import { cardIdAtHand, getCardLinkState, subscribeCardLink } from '../lib/cardLink.js';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';

export function CardDailyCheck({ release }) {
  const library = useOptionalCloudLibrary();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const cardId = cardIdAtHand(cardLink).toLowerCase();
  const signedIn = library?.session?.status === 'authenticated' && !library.session.mustChangePassword;
  const artwork = signedIn && cardId ? library.artworks?.find(item => item.cardId === cardId) : null;
  return artwork?.dailyCheck ? <div className="lw-card-check"><DailyCheck library={library} artwork={artwork} release={release} /></div> : null;
}
