// One row on Card Home for a signed-in owner or worker connected to a card that is on no
// artwork: "This card is not one of your pieces yet." with a button that opens
// the Artworks list on a ready form, and "Not now", remembered for this card in
// this browser. It writes nothing itself and runs nothing on a timer.
import { useState, useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { cardHomeAddOffer, seenWhere } from '../lib/artworkSetup.js';
import { readCardNotNow, requestAddCard, writeCardNotNow } from '../lib/artworkAddRequest.js';
import { requestProjectsPanel } from '../components/home/homeEvents.js';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';

export function AddCardToPlace() {
  const library = useOptionalCloudLibrary();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const cardId = isCardLinkConnected(cardLink) ? String(cardLink?.card?.id || cardLink?.readiness?.cardId || '').toLowerCase() : '';
  // Bumped when "Not now" is pressed, so the row re-reads what the browser holds.
  const [, setDismissals] = useState(0);

  const session = library?.session;
  const signedIn = session?.status === 'authenticated' && !session.mustChangePassword;
  // The list must have been read: until then every card looks like no one's.
  const loaded = library?.artworksLoaded === true;
  if (!loaded || !cardHomeAddOffer({
    role: session?.role, signedIn, connectedCardId: cardId, artworks: library.artworks || [], dismissed: readCardNotNow(cardId),
  })) return null;

  const add = () => {
    const readiness = cardLink?.readiness;
    requestAddCard({
      cardId,
      name: readiness?.cardNameSupported === true ? String(readiness.cardName || '').trim() : '',
      ...seenWhere({ host: cardLink?.host, hostname: cardLink?.card?.hostname, address: cardLink?.card?.address }),
    });
    requestProjectsPanel({ page: 'artworks' });
  };

  return (
    <details className="card-place-options" data-testid="card-add-to-place">
      <summary>Organize this card</summary>
      <div className="lw-card-check">
        <span>This card is not one of your pieces yet.</span>
        <button type="button" className="btn" data-testid="card-add-to-place-button" onClick={add}>Add it to a place</button>
        <button type="button" className="btn btn-ghost" data-testid="card-add-to-place-later"
          onClick={() => { writeCardNotNow(cardId); setDismissals(count => count + 1); }}>Not now</button>
      </div>
    </details>
  );
}
