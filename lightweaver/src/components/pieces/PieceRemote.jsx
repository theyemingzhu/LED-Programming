// The remote of a piece, for the person who lives with it: the piece drawn in
// its own shape and lit with the look that is playing, a grid of looks to
// choose from, and brightness and play/pause within a thumb's reach. Designed
// for a phone; works the same on a desktop.
//
// It talks to the card directly over the local network (lib/placeSession.js),
// the same way "All together" does. The page reads the piece when it opens, after
// each change, on the refresh button and when the tab becomes visible again.
// Nothing runs on a timer. Contract: docs/artwork-refresh.md, section 2.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { directProbingBlocked } from '../../lib/cardPicker.js';
import {
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, candidateHosts, findPiece, localNetworkAnswer, nothingFoundSentence, sendToOne,
} from '../../lib/placeSession.js';
import { brightnessPercent, lookTiles, pieceShape, remoteStatusLine, sliderToBrightness } from '../../lib/pieceLooks.js';
import { IconPause, IconPlay, IconRefresh } from '../card/CardIcons.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useProject } from '../../state/ProjectContext.jsx';
import { useReadOnlyArtwork } from '../../state/useReadOnlyArtwork.js';
import { guidePointer } from '../../lib/guidePointer.js';
import { GuidePointer } from './GuidePointer.jsx';
import { nowLineFromStatus } from '../../client/playingModel.js';
import PatternShapeTile from '../../v3/PatternShapeTile.jsx';
import { adaptPattern } from '../../v3/v3-data.js';
import './piece-remote.css';

// The stage draws the shape with this look when the piece cannot say which one
// is playing; it is shown dimmed, so it only reads as the shape.
const SHAPE_ONLY_LOOK = 'ember';
const FALLBACK_HOST = 'lightweaver.local';

function Glyph({ children }) {
  return (
    <svg className="piece-glyph" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>
  );
}
const Back = () => <Glyph><path d="M12.5 4.5L7 10l5.5 5.5" /></Glyph>;
const Gear = () => <Glyph><circle cx="10" cy="10" r="2.6" /><path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M15.1 4.9l-1.4 1.4M6.3 13.7l-1.4 1.4" /></Glyph>;

// Tests run on http, where the real check never fires; they set the flag.
const TEST_SERVER = import.meta.env?.VITE_LW_TEST_SERVER === '1';
const probingBlocked = () => (TEST_SERVER && typeof globalThis.__lwProbingBlocked === 'boolean' ? globalThis.__lwProbingBlocked : directProbingBlocked());

const paletteOf = id => adaptPattern(id).pal;

export default function PieceRemote({ secure = window.location.protocol === 'https:', permissions = globalThis.navigator?.permissions, blocked = probingBlocked() }) {
  const library = useCloudLibrary();
  const readOnly = useReadOnlyArtwork();
  const { strips } = useProject();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connected = isCardLinkConnected(cardLink)
    ? { cardId: String(cardLink?.card?.id || cardLink?.readiness?.cardId || ''), host: cardLink?.host || '' }
    : null;
  const artwork = (library.artworks || []).find(item => item.id === readOnly?.artworkId) || null;

  const [piece, setPiece] = useState(null);
  const [finding, setFinding] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentence, setSentence] = useState('');
  const [slider, setSlider] = useState(null);
  const sliderRef = useRef(null);
  const generation = useRef(0);
  const live = useRef(true);
  const lastLooks = useRef([]);
  const optionsRef = useRef(null);
  optionsRef.current = { cards: library.cards || [], connected: connected?.cardId ? connected : null };
  const artworkRef = useRef(artwork);
  artworkRef.current = artwork;

  // Read the piece. `quiet` keeps the grid as it is while the answer is on its way.
  const find = useCallback(async ({ quiet = false } = {}) => {
    const current = artworkRef.current;
    if (!current) return;
    const mine = ++generation.current;
    // An iPhone browser cannot reach a card from an https page: no search, no wait.
    if (blocked) { setPiece(null); setFinding(false); setSentence(''); return; }
    if (!quiet) { setFinding(true); setSentence(''); }
    const asked = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (!live.current || mine !== generation.current) return;
    if (asked === 'prompt' && !quiet) setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPiece(current, asked === 'prompt'
      ? { timeoutMs: PLACE_ASK_TIMEOUT_MS, ...optionsRef.current }
      : optionsRef.current);
    if (!live.current || mine !== generation.current) return;
    setPiece(found);
    setFinding(false);
    if (found.reachable) {
      lastLooks.current = found.looks;
      setSlider(brightnessPercent(found));
      setSentence('');
    } else {
      setSentence(nothingFoundSentence({ secure, answer: asked === 'prompt' ? await localNetworkAnswer(permissions) : asked }));
    }
  }, [secure, permissions, blocked]);

  // When the piece is known, and again only on a press or when the tab is shown.
  useEffect(() => {
    live.current = true;
    if (artwork?.id) void find();
    const onVisible = () => { if (document.visibilityState === 'visible' && artworkRef.current) void find({ quiet: true }); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live.current = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [artwork?.id, find]);

  const reachable = Boolean(piece?.reachable);
  useEffect(() => { if (blocked) guidePointer.end(['look', 'brightness']); }, [blocked]);
  const send = async action => {
    if (sending || !piece?.reachable) return;
    setSending(true);
    const result = await sendToOne(piece, action, optionsRef.current);
    if (!live.current) return;
    setSending(false);
    if (result.status !== 'changed') {
      setSentence('Your piece did not answer. Try again.');
      return;
    }
    setSentence('');
    setPiece(current => {
      if (!current) return current;
      if (action.kind === 'look-id') return { ...current, currentLookId: action.lookId };
      if (action.kind === 'brightness') return { ...current, brightness: current.ceiling === null ? action.value : Math.min(action.value, current.ceiling) };
      if (action.kind === 'playlist') return { ...current, playing: action.verb === 'play' };
      return current;
    });
    void find({ quiet: true });
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  // Brightness is sent on release (the browser's change event), not while dragging.
  useEffect(() => {
    const element = sliderRef.current;
    if (!element) return undefined;
    const onChange = () => { void sendRef.current({ kind: 'brightness', value: sliderToBrightness(element.value) }); };
    element.addEventListener('change', onChange);
    return () => element.removeEventListener('change', onChange);
  }, [reachable]);

  const shape = useMemo(() => pieceShape(strips), [strips]);
  const tiles = useMemo(() => lookTiles(reachable ? piece : { looks: lastLooks.current, currentLookId: '' }), [piece, reachable]);
  const selected = tiles.find(tile => tile.selected) || null;
  const status = remoteStatusLine({ finding, piece, sentence });
  // One line: the playing Moment and its time left, or the Moment being stayed on. Time left appears when the
  // piece reading carries the card's playlist block (`piece.playlist`); without it the name alone is shown.
  const nowText = reachable ? nowLineFromStatus(
    piece.playlist || (piece.playing ? { configured: true, playing: true, patternId: piece.currentLookId } : null),
    id => tiles.find(tile => tile.id === id)?.name || '',
  ) : '';
  const stageId = selected?.drawId || tiles[0]?.drawId || '';
  const ownPage = useMemo(() => {
    const host = candidateHosts(artwork, optionsRef.current)[0] || FALLBACK_HOST;
    return { href: `http://${host}/`, known: host !== FALLBACK_HOST };
  }, [artwork, library.cards]);
  const missing = !finding && !reachable;
  const heading = blocked ? `On this phone, open ${artwork?.name || 'your piece'} from its own page.` : `${artwork?.name || 'Your piece'} is not on this Wi-Fi`;

  if (!artwork) {
    return (
      <main className="screen piece-remote" data-testid="piece-remote" aria-label="Your piece">
        <header className="piece-remote-head">
          <a className="piece-icon" href="#screen=pieces" aria-label="Back to your pieces" title="Your pieces"><Back /></a>
          <h1>Your piece</h1>
        </header>
        <p className="piece-remote-empty" data-testid="piece-status">Choose a piece from Your pieces first.</p>
      </main>
    );
  }

  const percentNow = slider === null ? 0 : slider;
  return (
    <main className="screen piece-remote" data-testid="piece-remote" aria-label={artwork.name} data-found={reachable ? 'yes' : 'no'}>
      <header className="piece-remote-head">
        <a className="piece-icon" href="#screen=pieces" aria-label="Back to your pieces" title="Your pieces"><Back /></a>
        <h1>{artwork.name}</h1>
        <button type="button" className="piece-icon" aria-label="Look again" title="Look again"
          disabled={finding || sending} onClick={() => void find()}><IconRefresh size={18} /></button>
        <a className="piece-icon" href="#screen=card&section=overview" data-testid="piece-settings"
          aria-label="Settings and updates" title="Settings and updates"><Gear /></a>
      </header>

      <section className="piece-remote-stage" data-testid="piece-stage" aria-label={`${artwork.name}, as it looks now`}>
        {shape.points.length > 0 ? (
          <span className="piece-stage-shape" data-dim={missing ? 'yes' : 'no'}>
            <PatternShapeTile patternId={stageId || SHAPE_ONLY_LOOK} palette={paletteOf(stageId || SHAPE_ONLY_LOOK)}
              points={shape.points} geometryHash={shape.hash} live={reachable} />
          </span>
        ) : <span className="piece-stage-empty" aria-hidden="true" />}
        {!missing && (
          <p className="piece-remote-status" role="status" data-testid="piece-status">
            <span>{status}</span>
            {nowText && <span data-testid="piece-now">{` · ${nowText}`}</span>}
          </p>
        )}
      </section>

      {missing && (
        <section className="piece-remote-missing" role="status" data-testid="piece-status" data-blocked={blocked ? 'yes' : 'no'}>
          <h2>{heading}</h2>
          <p>{blocked ? (ownPage.known ? 'Its own page lets you change the looks from this phone.' : 'Join the piece\'s Wi-Fi first.') : (sentence || status)}</p>
          <div className="piece-missing-actions">
            {blocked ? (
              <a className="piece-cta" data-primary="yes" data-testid="piece-open-card" href={ownPage.href}
                target="_blank" rel="noopener">{`Open ${artwork.name}`}</a>
            ) : (
              <>
                <button type="button" className="piece-cta" data-primary="yes" onClick={() => void find()}>Try again</button>
                <a className="piece-cta" data-testid="piece-open-card" href={ownPage.href}
                  target="_blank" rel="noopener">{`Open ${artwork.name}`}</a>
              </>
            )}
          </div>
          {!ownPage.known && !blocked && <p className="piece-missing-hint">Join the piece's Wi-Fi first.</p>}
        </section>
      )}

      {tiles.length > 0 && (
      <ul className="piece-look-grid" data-testid="piece-look-grid" aria-label="Looks">
        {tiles.map(tile => (
          <li key={tile.id}>
            <button type="button" className="piece-look" data-testid={`piece-look-${tile.id}`}
              aria-pressed={tile.selected} disabled={!reachable || sending}
              onClick={() => { if (!tile.selected) void send({ kind: 'look-id', lookId: tile.id }); }}>
              {shape.points.length > 0 && (
                <PatternShapeTile patternId={tile.drawId} palette={paletteOf(tile.drawId)} points={shape.points}
                  geometryHash={shape.hash} live={tile.selected && reachable} />
              )}
              <span className="piece-look-name">{tile.name}</span>
            </button>
          </li>
        ))}
      </ul>
      )}

      {reachable && (
      <div className="piece-remote-dock" role="group" aria-label="Brightness and playing">
        <input ref={sliderRef} type="range" className="lw piece-brightness" min="0" max="100" step="1"
          data-testid="piece-brightness" aria-label="Brightness" disabled={!reachable || sending || slider === null}
          value={percentNow} style={{ '--fill': `${percentNow}%` }} onChange={event => setSlider(Number(event.target.value))} />
        <output className="piece-brightness-value" aria-hidden="true">{slider === null ? '' : `${percentNow}%`}</output>
        <button type="button" className="piece-icon piece-playpause" data-testid="piece-playpause"
          aria-label={piece?.playing ? 'Stay' : 'Carry on'} title={piece?.playing ? 'Stay' : 'Carry on'}
          disabled={!reachable || sending}
          onClick={() => void send({ kind: 'playlist', verb: piece?.playing ? 'pause' : 'play' })}>
          {piece?.playing ? <IconPause size={20} /> : <IconPlay size={20} />}
        </button>
      </div>
      )}
      {/* The guide's pointer: on the looks, then on brightness. This browser cannot reach a piece: that page has its one button already. */}
      <GuidePointer steps={['look', 'brightness']} enabled={reachable && !blocked} />
    </main>
  );
}
