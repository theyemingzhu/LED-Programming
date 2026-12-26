import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { NOTHING_SENT_SENTENCE, nothingSentError } from '../../lib/artworkSend.js';
import { groupPieces, pieceVersionLine } from '../../lib/customerHome.js';
import { customerCheckLine } from '../../lib/dailyCheckWords.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { IconChevron, IconTogether } from '../card/CardIcons.jsx';
import { createStudioRouteStore, ownerGuideHash, ownerHash } from '../../lib/studioRoute.js';
import { pieceOpenPlayerUrl, pieceRecordUrl, readPiecesHash } from '../../lib/pieceLinks.js';
import { PiecePicture } from '../pieces/PieceProgress.jsx';
import { PlacePanel } from './PlacePanel.jsx';
import { usePlaceLinks } from './usePlaceLinks.js';
import { togetherLine } from '../../lib/placeSet.js';
import { OwnerGuide } from '../pieces/OwnerGuide.jsx';
import { GuidePointer } from '../pieces/GuidePointer.jsx';
import { OwnerHelpLine } from '../pieces/OwnerHelpLine.jsx';
import { readGuestPiece } from '../../lib/guestPiece.js';
import { guidePointer } from '../../lib/guidePointer.js';
import { GUIDE_WELCOME, firstPieceWithCard, landingPiece, markGuideSeen, readGuideSeen, welcomeButton } from '../../lib/ownerGuide.js';
import { GuideArt } from '../pieces/guideArt.jsx';
import GuestPiece from '../pieces/GuestPiece.jsx';
import OwnerSignIn from '../pieces/OwnerSignIn.jsx';
import { probingBlocked } from '../pieces/pieceBrowser.js';
import { PrivacyHelpLink } from '../pieces/PrivacyHelpLink.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './pieces-phone.css';

// The same condition the Projects dialog uses: two or more pieces of a place
// that have a card.
const canTogether = inPlace => inPlace.filter(artwork => artwork.cardId).length >= 2;

// A piece opened by itself (the link names it, or it is the only one) is opened
// once per page load. Module scope on purpose: opening the piece unmounts this
// screen, and coming back to the list must show the list, not open it again.
let landingSpent = false;

// Keep the original invitation while checking the account. A network
// failure is not a reason to route to a new, unrelated Studio project.
export default function YourPieces() {
  const { session, retrySession, activeProjects } = useCloudLibrary();
  const routeStore = useMemo(() => createStudioRouteStore(window), []);
  const hash = useSyncExternalStore(routeStore.subscribe, routeStore.read, () => '');
  // The printed card and the private link say where the piece is: its lights come before any sign-in.
  const guest = readGuestPiece(hash);
  if (session.status === 'loading') return (
    <main className="screen open-lights" data-testid="your-pieces-loading" aria-busy="true">
      <p className="open-lights-loading" role="status">Checking sign-in…</p>
    </main>
  );
  if (session.status === 'error' || session.error?.code === 'account_changed') return (
    <main className="screen open-lights" data-testid="pieces-session-problem">
      <section className="open-lights-card">
        <h1>Your pieces</h1>
        <p role="alert">Could not check your sign-in. Check your connection and try again.</p>
        <button type="button" className="btn primary" onClick={() => void retrySession()}>Try again</button>
        <PrivacyHelpLink />
      </section>
    </main>
  );
  if (session.status === 'unauthenticated') return guest && !guest.signIn ? <GuestPiece key={guest.cardId} guest={guest} /> : <OwnerSignIn />;
  // An account that works in Studio follows the same link to see what an owner sees.
  if (guest && (session.role !== 'customer' || activeProjects?.length > 0)) return <GuestPiece key={guest.cardId} guest={guest} as="maker" />;
  return <PiecesList />;
}

// The piece's own lights beside its name. Until they are read, and if they
// cannot be, the same dark wood stands in, so the row never changes size.
function RowPicture({ artwork, read }) {
  const [summary, setSummary] = useState(null);
  useEffect(() => {
    let current = true;
    void read?.(artwork).then(value => { if (current) setSummary(value); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artwork.id, artwork.publishedRevision]);
  return <PiecePicture summary={summary} />;
}

// The home of someone who lives with a piece: the pieces they can open, and
// nothing else. Opening one is the existing read-only artwork flow.
function PiecesList() {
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
  const guest = readGuestPiece(hash);
  const isNamed = artwork => Boolean((named.artworkId && artwork.id === named.artworkId)
    || (!named.artworkId && named.plate && artwork.registryCode === named.plate)
    || (guest && artwork.cardId === guest.cardId));
  const namedId = artworks.find(isNamed)?.id || '';
  useEffect(() => {
    if (!namedId) return;
    document.querySelector(`[data-piece-id="${CSS.escape(namedId)}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [namedId, library.artworksLoaded]);
  const groups = groupPieces(places, artworks);
  const links = usePlaceLinks(library, groups.filter(group => canTogether(group.artworks)).map(group => group.place.id), together);
  // Said once the list is known, so the number never changes under the reader.
  const linkedLine = (place, inPlace) => (canTogether(inPlace) && links.linkOf(place.id)
    ? togetherLine(inPlace.filter(artwork => artwork.cardId), links.linkOf(place.id)) : '');
  // The link names a plate this account does not have.
  const notYours = library.artworksLoaded && Boolean(named.plate) && !named.artworkId && !artworks.some(isNamed);
  const who = session.email || session.displayName || session.username || '';

  // `guide` is which guide card is up over the list: '', 'menu', 'computer' or 'wifi'.
  // The welcome is not one of them: it sits at the top of the list, never over it.
  const [guide, setGuide] = useState('');
  const [wifiPiece, setWifiPiece] = useState(null);
  const [welcomeGone, setWelcomeGone] = useState(false);
  const unseen = !readGuideSeen(session);
  const showWelcome = unseen && !welcomeGone && groups.length > 0;
  const markSeen = () => markGuideSeen(session);
  const closeGuide = () => { setGuide(''); setWifiPiece(null); };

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
  // With one piece the Wi-Fi steps can name its network, and end by opening it.
  const withCard = ordered.filter(artwork => artwork.cardId);
  const only = wifiPiece || (withCard.length === 1 ? withCard[0] : null);

  // Light first: a link that names a piece, or an account with one piece that has a card,
  // goes straight to that piece's player. No list and no welcome card first.
  const landing = library.artworksLoaded && !landingSpent && (!guest || artworks.some(isNamed))
    ? landingPiece({ named: artworks.find(isNamed) || null, pieces: ordered, unseen })
    : null;
  const [landingBusy, setLandingBusy] = useState(false);
  useEffect(() => {
    if (!landing || landingSpent) return;
    landingSpent = true;
    setLandingBusy(true);
    void open(landing).finally(() => setLandingBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landing?.id]);
  const arriving = Boolean(landing) || landingBusy;
  const choose = (choice, piece) => {
    const first = piece || firstPieceWithCard(ordered);
    if (choice === 'wifi') { setWifiPiece(piece); setGuide('wifi'); return; }
    if (choice === 'updates' && blocked) { setGuide('computer'); return; }
    setGuide('');
    if (choice === 'together') { guidePointer.start('together'); return; }
    if (!first) return;
    if (choice === 'updates') void open(first, { pointer: 'check', hash: '#screen=card&section=overview' });
    else if (choice === 'make' || choice === 'playlists') void open(first, { hash: ownerGuideHash(choice, choice) });
    else if (['add', 'original', 'dark', 'part'].includes(choice)) void open(first, { hash: ownerGuideHash(choice) });
    // Opening the piece is looking for it: its screen says what to do when it does not answer.
    else if (choice === 'find') void open(first, { hash: ownerHash() });
    else void open(first, { pointer: 'look' });
  };
  // The welcome's one button: the first piece, where its player offers the lights.
  const openFirst = () => {
    const first = firstPieceWithCard(ordered);
    if (!first) { markSeen(); setWelcomeGone(true); return; }
    void open(first);
  };
  // The link says where a piece is and this account does not have it: its lights still play.
  if (guest && library.artworksLoaded && !artworks.some(isNamed)) return <GuestPiece key={guest.cardId} guest={guest} as="other" />;
  const dismissWelcome = () => { markSeen(); setWelcomeGone(true); };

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
        {arriving ? <p className="your-pieces-arriving" role="status" data-testid="your-pieces-arriving">Opening your piece</p> : null}
        {arriving ? null : showWelcome && (
          <section className="guide-card guide-inline" data-testid="owner-guide" data-guide-view="welcome" aria-labelledby="your-pieces-welcome">
            <div className="guide-card-art"><GuideArt id={GUIDE_WELCOME.art} /></div>
            <div className="guide-card-copy">
              <h2 id="your-pieces-welcome">{GUIDE_WELCOME.headline}</h2>
              <p>{GUIDE_WELCOME.line}</p>
            </div>
            <div className="guide-card-actions">
              <button type="button" className="btn primary" data-testid="owner-guide-primary" onClick={openFirst}>{welcomeButton(firstPieceWithCard(ordered))}</button>
              <button type="button" className="guide-quiet" data-testid="owner-guide-not-now" onClick={dismissWelcome}>{GUIDE_WELCOME.quiet}</button>
            </div>
          </section>
        )}
        {arriving ? null : groups.length === 0 && !library.artworksLoaded ? (
          library.artworksFailed ? (
            <section className="owner-card" data-testid="your-pieces-load-failed">
              <p role="alert">Couldn’t load your pieces.</p>
              <button type="button" className="btn" onClick={() => void library.refreshArtworks()}>Try again</button>
              <OwnerHelpLine />
            </section>
          ) : null
        ) : groups.length === 0 ? notYours ? null : (
          <>
            <p className="your-pieces-empty" data-testid="your-pieces-empty">
              Your piece will appear here once it is linked to your account.
            </p>
            <section className="owner-card" data-testid="your-pieces-other-email">
              <p>Is it registered to another email?</p>
              <button type="button" className="btn" onClick={() => void library.logout()}>Use another email</button>
              <OwnerHelpLine />
            </section>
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
            {linkedLine(place, inPlace) && <p className="your-pieces-linked" data-testid="your-pieces-linked">{linkedLine(place, inPlace)}</p>}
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
                    <RowPicture artwork={artwork} read={library.readArtworkPicture} />
                    <span className="your-pieces-name">
                      <strong>{artwork.name}</strong>
                      <span>{pieceVersionLine(artwork)}</span>
                      {customerCheckLine(artwork.dailyCheck) && <span data-testid="your-piece-daily">{customerCheckLine(artwork.dailyCheck)}</span>}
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
        {notYours && (
          <section className="owner-card" data-testid="your-pieces-plate-not-yours">
            <p>This piece isn’t on this account. Sign in with the email your piece is registered to.</p>
            <button type="button" className="btn primary" onClick={() => void library.logout()}>Use another email</button>
            <OwnerHelpLine />
          </section>
        )}
        {together && (() => {
          const place = places.find(item => item.id === together);
          const inPlace = groups.find(group => group.place.id === together)?.artworks.filter(artwork => artwork.cardId) || [];
          return place && links.linkOf(place.id) ? (
            <PlacePanel place={place} artworks={inPlace} link={links.linkOf(place.id)} memory={links.memoryOf(place.id)} onSaveLink={linked => links.save(place.id, linked)} cards={library.cards || []}
              connected={connectedCardId ? { cardId: connectedCardId, host: cardLink?.host || '' } : null}
              scenes={library.listPlaceScenes ? { list: library.listPlaceScenes } : null}
              onRemember={library.reportArtwork || null}
              readProject={library.readArtworkProject || null}
              onClose={() => setTogether(null)} />
          ) : null;
        })()}
        {notice && <p className="cloud-library-notice" role="alert">{notice}</p>}
        {guide && <OwnerGuide view={guide} pieces={ordered} blocked={blocked} readPicture={library.readArtworkPicture} cardId={only?.cardId || ''}
          finish={only && { label: blocked ? `Open ${only.name}` : `Find ${only.name}`, run: () => { closeGuide(); void open(only); } }} onClose={closeGuide} onChoose={choose} />}
        <GuidePointer steps={['together']} />
      </div>
    </main>
  );
}
