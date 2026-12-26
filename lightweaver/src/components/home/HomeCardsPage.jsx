import { useMemo, useSyncExternalStore } from 'react';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import {
  cardLinkStatusText, getCardLinkState, isCardLinkConnected, subscribeCardLink,
} from '../../lib/cardLink.js';
import './home-pages.css';

function connectedCard(link) {
  if (!isCardLinkConnected(link)) return null;
  const card = link?.card || {};
  const id = String(card.id || link?.readiness?.cardId || '');
  return { id, name: cardDisplayName(id, undefined, { cardName: card.cardName || '' }) || card.name || 'Lightweaver card' };
}

// Cards: the one connected now, and the cards this account's pieces use.
export function HomeCardsPage({ onOpenCardHome, onFindCards }) {
  const library = useCloudLibrary();
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const current = connectedCard(link);
  const signedIn = library.session.status === 'authenticated';
  const artworks = library.artworks || [];
  const accountCards = library.cards || [];
  const known = useMemo(() => {
    const seen = new Map();
    for (const artwork of artworks) {
      const id = String(artwork.cardId || '');
      if (!id || seen.has(id)) continue;
      const card = accountCards.find(item => item.cardId === id);
      seen.set(id, { id, name: card?.name || '', piece: artwork.name || '' });
    }
    return [...seen.values()];
  }, [artworks, accountCards]);

  return (
    <section className="home-page" data-testid="home-cards-page">
      <div className="home-section" data-testid="home-connected-card">
        <h3>Connected card</h3>
        {current ? (
          <div className="home-card-row">
            <div>
              <div className="home-card-name">{current.name}</div>
              <div className="home-card-meta">
                {cardLinkStatusText(link)}
              </div>
            </div>
            <button type="button" className="btn primary" onClick={() => onOpenCardHome?.()}>Open Card Home</button>
          </div>
        ) : (
          <div className="home-card-row">
            <p>No card connected.</p>
            <button type="button" className="btn" onClick={() => onOpenCardHome?.()}>Open Card Home</button>
          </div>
        )}
      </div>

      <div className="home-section" data-testid="home-known-cards">
        <h3>Cards on your pieces</h3>
        {!signedIn && <p className="home-page-note">Sign in to see the cards on your pieces.</p>}
        {signedIn && !known.length && <p className="home-page-note">No cards are on your pieces yet.</p>}
        {known.length > 0 && (
          <ul className="home-card-list">
            {known.map(card => (
              <li key={card.id} data-testid="home-known-card">
                <span className="home-card-name" title={card.id}>{cardDisplayName(card.id, undefined, { accountName: card.name })}</span>
                <span className="home-card-meta">{card.piece}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="home-card-actions">
          <button type="button" className="btn" onClick={() => onFindCards?.()}>Find cards on this Wi-Fi</button>
        </div>
      </div>
    </section>
  );
}
