// What someone who lives with a piece sees on its Card screen. The maker's Card
// Home is a setup workspace (find the card, count the lights, start a layout);
// none of its doors lead anywhere for a customer, whose URL may name only the
// list and this screen. So they get what Your pieces promises: the piece's
// state, play and brightness, the version it holds, a check for a new one, and
// the way back to the list. No store of its own: the connection comes from the
// shared card link, the piece from the account's artworks list.
import { BackChevron } from '../components/ui/BackChevron.jsx';
import { useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { pieceVersionLine } from '../lib/customerHome.js';
import { BROWSER_ASK_SENTENCE, NOT_REACHED_SENTENCE } from '../lib/placeSession.js';
import { pieceAnsweredLately } from '../lib/pieceReach.js';
import { yourPiecesHash } from '../lib/pieceLinks.js';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useReadOnlyArtwork } from '../state/useReadOnlyArtwork.js';
import { CardProjectLinkRow } from './CardProjectLinkRow.jsx';
import { CheckForNewVersion } from './CheckForNewVersion.jsx';
import { GuidePointer } from '../components/pieces/GuidePointer.jsx';

export function CustomerPieceHome({ onOpenCardControl = null }) {
  const library = useOptionalCloudLibrary();
  const open = useReadOnlyArtwork();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connected = isCardLinkConnected(cardLink);
  const artwork = open && Array.isArray(library?.artworks) ? library.artworks.find(item => item.id === open.artworkId) : null;
  // The Looks screen may have reached the piece without the card link.
  const answered = !connected && pieceAnsweredLately(artwork?.id);
  const name = artwork?.name || 'Your piece';
  return (
    <div className="screen card-workspace-screen" data-testid="customer-piece-home">
      <div className="card-workspace">
        <main className="card-workspace-body lw-setup-body">
          <header className="card-workspace-header is-home is-customer">
            <h1 tabIndex={-1} data-testid="card-workspace-heading" data-home="true">{name}</h1>
            <a className="lw-back" data-testid="customer-back-to-pieces" href={yourPiecesHash({ artworkId: open?.artworkId })}><BackChevron />Back to Your pieces</a>
          </header>
          <section className="lw-mod lw-mod-status customer-piece-card" aria-label="Your piece">
            <div className="lw-mod-head">
              <span className={`lw-led${connected || answered ? ' is-live' : ''}`} aria-hidden="true" />
              <span className="t">{connected ? 'Connected' : answered ? 'On this Wi-Fi' : 'Not connected'}</span>
            </div>
            <div className="lw-status-body">
              <p data-testid="customer-piece-version">{artwork ? pieceVersionLine(artwork) : (open?.revision != null ? `Version ${open.revision}` : '')}</p>
              {connected ? (
                <button type="button" className="btn" data-testid="customer-play-controls" disabled={!onOpenCardControl} onClick={() => onOpenCardControl?.()}>
                  Looks and brightness
                </button>
              ) : answered ? (
                <a className="btn" data-testid="customer-open-looks" href="#screen=piece">Looks and brightness</a>
              ) : (
                <>
                  <p data-testid="customer-not-connected">Your piece connects by itself once this browser can reach it.</p>
                  <p data-testid="customer-not-connected-hint">{NOT_REACHED_SENTENCE} {BROWSER_ASK_SENTENCE}</p>
                </>
              )}
            </div>
            <CardProjectLinkRow />
            <CheckForNewVersion />
          </section>
        </main>
      </div>
      {/* The guide's pointer, when the guide sent the person here to check for a new version. */}
      <GuidePointer steps={['check']} />
    </div>
  );
}
