import { useMemo, useSyncExternalStore } from 'react';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import {
  cardLinkStatusText, getCardLinkState, isCardLinkConnected, subscribeCardLink,
} from '../../lib/cardLink.js';
import { DeviceChip } from '../card/DeviceChip.jsx';
import './home-pages.css';

function connectedCard(link) {
  if (!isCardLinkConnected(link)) return null;
  const card = link?.card || {};
  const id = String(card.id || link?.readiness?.cardId || '');
  return { id, name: cardDisplayName(id, undefined, { cardName: card.cardName || '' }) || card.name || 'Lightweaver card' };
}

function CardIdentity({ name, id, piece }) {
  return (
    <div className="home-card-identity">
      <DeviceChip title={name} />
      <div>
        <div className="home-card-name">{name}</div>
        {id && id !== name && <div className="home-card-meta" dir="ltr">{id}</div>}
        {piece && <div className="home-card-piece">{piece}</div>}
      </div>
    </div>
  );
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
    <section className="home-page home-devices" data-testid="home-cards-page">
      <div className="home-section" data-testid="home-connected-card" data-connected={Boolean(current)}>
        <h3>Nearby cards</h3>
        <div className="home-card-row">
          {current ? (
            <>
              <CardIdentity {...current} piece={signedIn && current.id ? known.find(card => card.id === current.id)?.piece : null} />
              <span className="home-current-status">{cardLinkStatusText(link)}</span>
            </>
          ) : (
            <div className="home-card-empty">
              <p>No card connected.</p>
              {!signedIn && <span>Use Card Home to connect without signing in.</span>}
            </div>
          )}
          <div className="home-card-actions">
            <button type="button" className={current ? 'btn primary' : 'btn'} onClick={() => onOpenCardHome?.()}>Open Card Home</button>
            <button type="button" className="btn btn-ghost" onClick={() => onFindCards?.()}>
              {signedIn ? 'Find cards on this Wi-Fi' : 'Sign in to find nearby cards'}
            </button>
          </div>
        </div>
      </div>

      <div className="home-section" data-testid="home-known-cards">
        <h3>Saved cards</h3>
        {!signedIn && <p className="home-page-note">Cards linked to your account appear here.</p>}
        {signedIn && !known.length && <p className="home-page-note">Find a card on this Wi-Fi to link it to a piece.</p>}
        {signedIn && known.length > 0 && (
          <ul className="home-card-list">
            {known.map(card => (
              <li key={card.id} data-testid="home-known-card" data-connected={current?.id === card.id}>
                <CardIdentity name={cardDisplayName(card.id, undefined, { accountName: card.name })} id={card.id} piece={card.piece} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
