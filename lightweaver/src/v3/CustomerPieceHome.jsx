// What someone who lives with a piece sees on its Card screen. The maker's Card
// Home is a setup workspace (find the card, count the lights, start a layout);
// none of its doors lead anywhere for a customer, whose URL may name only the
// list and this screen. So they get what Your pieces promises: the piece's
// state, play and brightness, the version it holds, a check for a new one, and
// the way back to the list. No store of its own: the connection comes from the
// shared card link, the piece from the account's artworks list.
import { BackChevron } from '../components/ui/BackChevron.jsx';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { pairDiscoveredCard } from '../lib/cardPairing.js';
import { pieceVersionLine } from '../lib/customerHome.js';
import { customerCheckLine } from '../lib/dailyCheckWords.js';
import { pieceAnsweredLately } from '../lib/pieceReach.js';
import { yourPiecesHash } from '../lib/pieceLinks.js';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useReadOnlyArtwork } from '../state/useReadOnlyArtwork.js';
import { CardProjectLinkRow } from './CardProjectLinkRow.jsx';
import { CheckForNewVersion } from './CheckForNewVersion.jsx';
import { GuidePointer } from '../components/pieces/GuidePointer.jsx';
import { OwnerGuide } from '../components/pieces/OwnerGuide.jsx';

export function CustomerPieceHome({ onOpenCardControl = null }) {
  const library = useOptionalCloudLibrary();
  const open = useReadOnlyArtwork();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connected = isCardLinkConnected(cardLink);
  const artwork = open && Array.isArray(library?.artworks) ? library.artworks.find(item => item.id === open.artworkId) : null;
  // The Looks screen may have reached the piece without the card link.
  const answered = !connected && pieceAnsweredLately(artwork?.id);
  const name = artwork?.name || 'Your piece';
  const [walk, setWalk] = useState(false);
  // A new browser finds the card and waits for a person to say it is the right
  // one. For an owner it is: it is the card of the piece they opened. Once per
  // card, so a refusal is not asked again and again.
  const paired = useRef('');
  const foundId = cardLink?.reason === 'found-unpaired' ? String(cardLink.discoveredCard?.id || '') : '';
  const theirs = Boolean(foundId) && foundId === artwork?.cardId;
  useEffect(() => {
    if (!theirs || paired.current === foundId) return;
    paired.current = foundId;
    void pairDiscoveredCard(getCardLinkState());
  }, [theirs, foundId]);
  return (
    <div className="screen card-workspace-screen" data-testid="customer-piece-home">
      <div className="card-workspace">
        <main className="card-workspace-body lw-setup-body">
          <header className="card-workspace-header is-customer">
            <a className="lw-back" data-testid="customer-back-to-pieces" href={yourPiecesHash({ artworkId: open?.artworkId })}><BackChevron />Back to Your pieces</a>
            <h1 tabIndex={-1} data-testid="card-workspace-heading" data-home="true">{name}</h1>
          </header>
          <section className="lw-mod lw-mod-status customer-piece-card" aria-label="Your piece">
            <div className="lw-mod-head">
              <span className={`lw-led${connected || answered ? ' is-live' : ''}`} aria-hidden="true" />
              <span className="t">{connected ? 'Connected' : answered ? 'On this Wi-Fi' : 'Not connected'}</span>
            </div>
            <div className="lw-status-body">
              <p data-testid="customer-piece-version">{artwork ? pieceVersionLine(artwork) : (open?.revision != null ? `Version ${open.revision}` : '')}</p>
              {customerCheckLine(artwork?.dailyCheck) && <p data-testid="customer-piece-daily">{customerCheckLine(artwork.dailyCheck)}</p>}
              {connected ? (
                <button type="button" className="btn" data-testid="customer-play-controls" disabled={!onOpenCardControl} onClick={() => onOpenCardControl?.()}>
                  Looks and brightness
                </button>
              ) : answered ? (
                <a className="btn" data-testid="customer-open-looks" href="#screen=piece">Looks and brightness</a>
              ) : (
                <>
                  <p data-testid="customer-not-connected">It connects by itself when it has power and this device is on its Wi-Fi.</p>
                  <button type="button" className="btn" data-testid="customer-new-wifi" onClick={() => setWalk(true)}>New Wi-Fi</button>
                </>
              )}
            </div>
            <CardProjectLinkRow versionsOnly />
            <CheckForNewVersion />
          </section>
        </main>
      </div>
      {/* The guide's pointer, when the guide sent the person here to check for a new version. */}
      <GuidePointer steps={['check']} />
      {walk && <OwnerGuide view="wifi" cardId={artwork?.cardId || ''} onClose={() => setWalk(false)}
        finish={{ label: `Find ${name}`, run: () => { window.location.hash = '#screen=piece'; } }} />}
    </div>
  );
}
