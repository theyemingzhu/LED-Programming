import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { NOTHING_SENT_SENTENCE, nothingSentError } from '../../lib/artworkSend.js';
import { groupPieces, pieceVersionLine } from '../../lib/customerHome.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { IconChevron, IconTogether } from '../card/CardIcons.jsx';
import { createStudioRouteStore } from '../../lib/studioRoute.js';
import { pieceOpenPlayerUrl, pieceRecordUrl, readPiecesHash } from '../../lib/pieceLinks.js';
import { PlacePanel } from './PlacePanel.jsx';
import { OwnerGuide } from '../pieces/OwnerGuide.jsx';
import { GuidePointer } from '../pieces/GuidePointer.jsx';
import { OwnerHelpLine } from '../pieces/OwnerHelpLine.jsx';
import { directProbingBlocked } from '../../lib/cardPicker.js';
import { guidePointer } from '../../lib/guidePointer.js';
import { firstPieceWithCard, ownerGuideSeenKey } from '../../lib/ownerGuide.js';
import { PrivacyHelpLink } from '../pieces/PrivacyHelpLink.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './pieces-phone.css';

// The same condition the Projects dialog uses: two or more pieces of a place
// that have a card.
const TEST_SERVER = import.meta.env?.VITE_LW_TEST_SERVER === '1';
// Tests run on http, where the real check never fires; they set the same flag the piece remote reads.
const probingBlocked = () => (TEST_SERVER && typeof globalThis.__lwProbingBlocked === 'boolean' ? globalThis.__lwProbingBlocked : directProbingBlocked());

const canTogether = inPlace => inPlace.filter(artwork => artwork.cardId).length >= 2;

// The home of someone who lives with a piece: the pieces they can open, and
// nothing else. Opening one is the existing read-only artwork flow.
export default function YourPieces() {
  const library = useCloudLibrary();
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  // The place whose "All together" panel is open, if any.
  const [together, setTogether] = useState(null);
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connectedCardId = isCardLinkConnected(cardLink) ? String(cardLink?.card?.id || cardLink?.readiness?.cardId || '') : '';
  const { session, places, artworks } = library;
  // The URL hash is the only record of which row is named.
  const routeStore = useMemo(() => createStudioRouteStore(window), []);
  const hash = useSyncExternalStore(routeStore.subscribe, routeStore.read, () => '');
  const named = readPiecesHash(hash);
  const isNamed = artwork => Boolean((named.artworkId && artwork.id === named.artworkId)
    || (!named.artworkId && named.plate && artwork.registryCode === named.plate));
  const namedId = artworks.find(isNamed)?.id || '';
  useEffect(() => {
    if (!namedId) return;
    document.querySelector(`[data-piece-id="${CSS.escape(namedId)}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [namedId, library.artworksLoaded]);
  const groups = groupPieces(places, artworks);
  const who = session.email || session.displayName || session.username || '';

  // The welcome card opens by itself the first time this account lands here with a
  // piece, once per browser. It waits for a quiet screen: never while a piece
  // is being opened or a place panel is up. Closing it, any way, marks it seen.
  // The browser keeps only a hash of the account name, never the email.
  // `guide` is which guide card is up: '', 'welcome', 'menu', 'computer' or 'wifi'.
  const [guide, setGuide] = useState('');
  const seenKey = ownerGuideSeenKey(session);
  useEffect(() => {
    if (!seenKey || guide || together || busy || !library.artworksLoaded || groups.length === 0) return;
    let seen = true; // storage that cannot be read is treated as seen: never nag
    try { seen = window.localStorage.getItem(seenKey) === '1'; } catch { /* keep seen */ }
    if (!seen) setGuide('welcome');
  }, [seenKey, guide, together, busy, library.artworksLoaded, groups.length]);
  const markSeen = () => {
    if (!seenKey) return;
    try { window.localStorage.setItem(seenKey, '1'); } catch { /* the guide just opens again next time */ }
  };
  const closeGuide = () => {
    if (guide === 'welcome') markSeen();
    setGuide('');
  };

  // Open a piece the way a tap on its row does. A pointer sequence, if one is named,
  // starts only once the piece has opened, and `hash` is where the person lands.
  const open = async (artwork, { pointer = '', hash = '#screen=piece' } = {}) => {
    setNotice('');
    setBusy(artwork.id);
    library.selectArtwork(artwork.id);
    const opened = await library.openArtworkReadOnly(artwork);
    setBusy('');
    if (opened?.ok) {
      if (pointer) guidePointer.start(pointer);
      window.location.hash = hash;
    } else if (nothingSentError(opened?.error)) {
      setNotice(NOTHING_SENT_SENTENCE);
    } else if (!['cancelled', 'superseded', 'stale-session'].includes(opened?.reason)) {
      setNotice(opened?.error?.message || 'This piece could not be opened. Try again.');
    }
  };

  const ordered = groups.flatMap(group => group.artworks);
  const blocked = probingBlocked();
  const choose = choice => {
    const first = firstPieceWithCard(ordered);
    if (choice === 'wifi') { setGuide('wifi'); return; }
    if (choice === 'updates' && blocked) { setGuide('computer'); return; }
    if (guide === 'welcome') markSeen();
    setGuide('');
    if (choice === 'together') { guidePointer.start('together'); return; }
    if (!first) return;
    if (choice === 'updates') void open(first, { pointer: 'check', hash: '#screen=card&section=overview' });
    else void open(first, { pointer: 'look' });
  };

  return (
    <main className="screen your-pieces" data-testid="your-pieces" aria-label="Your pieces">
      <div className="your-pieces-body">
        <header className="your-pieces-head">
          <h1>Your pieces</h1>
          <span className="your-pieces-who">
            {who && <span title={who}>{who}</span>}
            <button type="button" className="btn ghost-sm" data-testid="your-pieces-guide" onClick={() => setGuide('menu')}>Guide</button>
            <button type="button" className="btn ghost-sm" onClick={() => void library.logout()}>Sign out</button>
            <PrivacyHelpLink newTab />
          </span>
        </header>
        {groups.length === 0 && !library.artworksLoaded ? (
          library.artworksFailed ? (
            <section className="owner-card" data-testid="your-pieces-load-failed">
              <p role="alert">Couldn’t load your pieces.</p>
              <button type="button" className="btn" onClick={() => void library.refreshArtworks()}>Try again</button>
              <OwnerHelpLine />
            </section>
          ) : null
        ) : groups.length === 0 ? (
          <>
            <p className="your-pieces-empty" data-testid="your-pieces-empty">
              Your piece will appear here once it is linked to your account.
            </p>
            <OwnerHelpLine />
          </>
        ) : groups.map(({ place, artworks: inPlace }) => (
          <section className="your-pieces-place" key={place.id} data-testid="your-pieces-place">
            {(groups.length > 1 || canTogether(inPlace)) && (
              <div className="your-pieces-place-head">
                <h2>{place.name}</h2>
                {canTogether(inPlace) && (
                  <button type="button" className="btn ghost-sm your-pieces-together" data-testid="your-pieces-together"
                    onClick={() => setTogether(place.id)}>
                    <IconTogether size={14} /> All together
                  </button>
                )}
              </div>
            )}
            {inPlace.map(artwork => {
              const playerUrl = pieceOpenPlayerUrl(artwork);
              const recordUrl = pieceRecordUrl(artwork.registryCode);
              const current = isNamed(artwork);
              return (
                <div className={`your-pieces-row${current ? ' is-named' : ''}`} key={artwork.id} data-testid="your-pieces-row"
                  data-piece-id={artwork.id} aria-current={current ? 'true' : undefined}
                  data-named={current ? 'true' : undefined}>
                  <button type="button" className="your-pieces-open" aria-label={`Open ${artwork.name}`}
                    data-testid={`your-pieces-open-${artwork.id}`}
                    disabled={busy === artwork.id} onClick={() => void open(artwork)}>
                    <span className="your-pieces-name">
                      <strong>{artwork.name}</strong>
                      <span>{pieceVersionLine(artwork)}</span>
                    </span>
                    <IconChevron size={16} />
                  </button>
                  {(playerUrl || recordUrl) && (
                    <div className="your-pieces-links">
                      {playerUrl && (
                        <a className="btn ghost-sm your-pieces-player" data-testid="your-pieces-player" href={playerUrl}
                          aria-label={`Open player for ${artwork.name}`}>Open player</a>
                      )}
                      {recordUrl && (
                        <a className="your-pieces-record" data-testid="your-pieces-record" href={recordUrl}
                          target="_blank" rel="noopener noreferrer">Public record</a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        ))}
        {library.artworksLoaded && named.plate && !named.artworkId && !artworks.some(isNamed) && (
          <section className="owner-card" data-testid="your-pieces-plate-not-yours">
            <p>This piece isn’t on this account. Sign in with the account your piece is registered to.</p>
            <button type="button" className="btn" onClick={() => void library.logout()}>Sign out</button>
            <OwnerHelpLine />
          </section>
        )}
        {together && (() => {
          const place = places.find(item => item.id === together);
          const inPlace = groups.find(group => group.place.id === together)?.artworks.filter(artwork => artwork.cardId) || [];
          return place ? (
            <PlacePanel place={place} artworks={inPlace} cards={library.cards || []}
              connected={connectedCardId ? { cardId: connectedCardId, host: cardLink?.host || '' } : null}
              scenes={library.listPlaceScenes ? { list: library.listPlaceScenes } : null}
              onRemember={library.reportArtwork || null}
              onClose={() => setTogether(null)} />
          ) : null;
        })()}
        {notice && <p className="cloud-library-notice" role="alert">{notice}</p>}
        {guide && <OwnerGuide view={guide} pieces={ordered} blocked={blocked} onClose={closeGuide}
          onChoose={choice => choose(choice === 'open-first' ? 'look' : choice)} />}
        <GuidePointer steps={['together']} />
      </div>
    </main>
  );
}
