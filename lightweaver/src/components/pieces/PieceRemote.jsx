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
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, candidateHosts, findPiece, localNetworkAnswer, nothingFoundSentence, readCrashLog, sendToOne,
} from '../../lib/placeSession.js';
import { brownoutCount, dismissWeakPower, weakPowerDismissed, weakPowerMark } from '../../lib/darkPiece.js';
import { brightnessPercent, lookTiles, pieceShape, remoteStatusLine, sliderToBrightness } from '../../lib/pieceLooks.js';
import { IconPause, IconPlay, IconPower, IconRefresh } from '../card/CardIcons.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useProject } from '../../state/ProjectContext.jsx';
import { useReadOnlyArtwork } from '../../state/useReadOnlyArtwork.js';
import { notePieceReach } from '../../lib/pieceReach.js';
import { guidePointer } from '../../lib/guidePointer.js';
import {
  GUIDE_FIND, GUIDE_FIRST_LIGHT, GUIDE_MORE, GUIDE_SAME_WIFI, markGuideSeen, readGuideSeen,
} from '../../lib/ownerGuide.js';
import DarkHelp from './DarkHelp.jsx';
import { GuidePointer } from './GuidePointer.jsx';
import { GuideArt } from './guideArt.jsx';
import { OwnerGuide } from './OwnerGuide.jsx';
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

// Tests run on http; they say the page is secure so the browser's permission question is reachable.
const pageIsSecure = () => (TEST_SERVER && typeof globalThis.__lwSecure === 'boolean' ? globalThis.__lwSecure : window.location.protocol === 'https:');

export default function PieceRemote({ secure = pageIsSecure(), permissions = globalThis.navigator?.permissions, blocked = probingBlocked() }) {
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
  // The browser's own question about reaching devices on the network has not been
  // asked yet: one drawn card first, then the real request.
  const [prePrompt, setPrePrompt] = useState(false);
  const [denied, setDenied] = useState(false);
  const allowedRef = useRef(false);
  // The first light of a first visit, and the guide cards opened from the player.
  const [firstLight, setFirstLight] = useState(() => (readGuideSeen(library.session) ? 'done' : 'intro'));
  const [guideView, setGuideView] = useState('');
  // The path for a dark piece (DarkHelp.jsx). `help` is set once a person has
  // taken a step on it, so an answer from the card in between does not close it.
  const [help, setHelp] = useState('');
  const [helpInfo, setHelpInfo] = useState(null);
  const [weak, setWeak] = useState(null);
  // Lights this person just turned off here are not a surprise to explain.
  const [offHere, setOffHere] = useState(false);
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
    if (!current) return null;
    const mine = ++generation.current;
    // An iPhone browser cannot reach a card from an https page: no search, no wait.
    if (blocked) { setPiece(null); setFinding(false); setSentence(''); return null; }
    if (!quiet) { setFinding(true); setSentence(''); }
    const asked = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (!live.current || mine !== generation.current) return null;
    if (asked === 'prompt' && !allowedRef.current) {
      setPrePrompt(true); setDenied(false); setPiece(null); setFinding(false); setSentence('');
      return null;
    }
    setPrePrompt(false);
    if (asked === 'denied') {
      // The browser will refuse every request: do not wait for it.
      setDenied(true); setPiece(null); setFinding(false); setSentence('');
      return null;
    }
    setDenied(false);
    if (asked === 'prompt' && !quiet) setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPiece(current, asked === 'prompt'
      ? { timeoutMs: PLACE_ASK_TIMEOUT_MS, ...optionsRef.current }
      : optionsRef.current);
    if (!live.current || mine !== generation.current) return null;
    setPiece(found);
    notePieceReach(current.id, Boolean(found?.reachable));
    setFinding(false);
    if (found.reachable) {
      lastLooks.current = found.looks;
      setSlider(brightnessPercent(found));
      setSentence('');
    } else {
      setSentence(nothingFoundSentence({ secure, answer: asked === 'prompt' ? await localNetworkAnswer(permissions) : asked }));
    }
    return found;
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
    if (sending || !piece?.reachable) return false;
    setSending(true);
    const result = await sendToOne(piece, action, optionsRef.current);
    if (!live.current) return false;
    setSending(false);
    if (result.status !== 'changed') {
      setSentence('Your piece did not answer. Try again.');
      return false;
    }
    setSentence('');
    if (action.kind === 'power') setOffHere(!action.on);
    setPiece(current => {
      if (!current) return current;
      // Choosing a look turns the card's lights on.
      if (action.kind === 'look-id') return { ...current, currentLookId: action.lookId, blackout: false };
      if (action.kind === 'power') return { ...current, blackout: !action.on };
      if (action.kind === 'brightness') return { ...current, brightness: current.ceiling === null ? action.value : Math.min(action.value, current.ceiling) };
      if (action.kind === 'playlist') return { ...current, playing: action.verb === 'play' };
      return current;
    });
    void find({ quiet: true });
    return true;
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
  const off = reachable && piece.blackout === true;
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
  const missing = !finding && !reachable && !prePrompt;
  const heading = blocked ? `On this phone, open ${artwork?.name || 'your piece'} from its own page.` : `${artwork?.name || 'Your piece'} is not on this Wi-Fi`;

  // ---- a dark piece ----
  // The piece did not answer, or its lights were found turned off, or its card
  // says it keeps losing power: the path starts by itself. Each is one state of
  // what was just read, so nothing has to be put away when the piece answers.
  const silent = missing && !blocked && !denied;
  const helpStart = help || (silent ? 'lit' : off && !offHere ? 'off' : weak && reachable ? 'weak' : '');
  const helping = Boolean(helpStart);
  useEffect(() => {
    if (!helping || helpInfo || !artwork?.id) return;
    library.readHelp(artwork.id).then(result => {
      if (live.current && result.ok) setHelpInfo(result.value);
    });
    // The piece decides a read. The library object changes with every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [helping, artwork?.id]);
  useEffect(() => {
    if (!piece?.reachable || piece.lastCrashReason !== 'brownout') return;
    readCrashLog(piece).then(log => {
      const mark = weakPowerMark(log, piece.cardId);
      if (live.current && mark && !weakPowerDismissed(mark)) setWeak({ mark, brownouts: brownoutCount(log) });
    });
    // Once per start of the card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [piece?.bootId, piece?.lastCrashReason]);
  const notNow = () => { dismissWeakPower(weak?.mark); setWeak(null); setHelp(''); };
  const closeHelp = useCallback(() => setHelp(''), []);
  const sendHelp = async report => {
    const result = await library.sendHelp(artwork.id, report);
    if (result.ok) {
      setHelpInfo(current => ({ hasEmail: true, ...current, report: result.value }));
      if (weak) dismissWeakPower(weak.mark);
    }
    return result;
  };
  const cameBack = async () => {
    const result = await library.backOn(artwork.id);
    if (result.ok) setHelpInfo(current => ({ ...current, report: null }));
    void find({ quiet: true });
    return result.ok;
  };

  // The first light: play the piece's first look at once, never touching brightness.
  // Once it is playing, the guide counts as seen and a small card offers the rest.
  const firstLook = tiles[0] || null;
  const turnOnLights = async () => {
    if (!firstLook) return;
    if (await send({ kind: 'look-id', lookId: firstLook.id })) {
      markGuideSeen(library.session);
      setFirstLight('played');
    }
  };
  const chooseTile = choice => {
    setGuideView('');
    if (choice === 'wifi') { setGuideView('wifi'); return; }
    if (choice === 'updates' && blocked) { setGuideView('computer'); return; }
    if (choice === 'look') { guidePointer.start('look'); return; }
    if (choice === 'updates') { guidePointer.start('check'); window.location.hash = '#screen=card&section=overview'; return; }
    if (choice === 'together') { guidePointer.start('together'); window.location.hash = '#screen=pieces'; }
  };
  const guideChoices = [...(library.artworks || [])].filter(item => item?.cardId);
  const intro = !helping && reachable && firstLight === 'intro' && Boolean(firstLook);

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

      {!helping && <section className="piece-remote-stage" data-testid="piece-stage" aria-label={`${artwork.name}, as it looks now`}>
        {shape.points.length > 0 ? (
          <span className="piece-stage-shape" data-dim={missing || off ? 'yes' : 'no'}>
            <PatternShapeTile patternId={stageId || SHAPE_ONLY_LOOK} palette={paletteOf(stageId || SHAPE_ONLY_LOOK)}
              points={shape.points} geometryHash={shape.hash} live={reachable && !off} />
          </span>
        ) : <span className="piece-stage-empty" aria-hidden="true" />}
        {!missing && !prePrompt && (
          <p className="piece-remote-status" role="status" data-testid="piece-status">
            <span>{off ? `${status} · Lights off` : status}</span>
            {nowText && <span data-testid="piece-now">{` · ${nowText}`}</span>}
          </p>
        )}
      </section>}

      {helping && (
        <DarkHelp key={helpStart} name={artwork.name} plug={artwork.plugNote || ''} shape={shape}
          answered={blocked || denied || prePrompt ? null : finding && !piece ? null : reachable} checking={finding} start={helpStart}
          report={helpInfo?.report || null} asksEmail={helpInfo ? !helpInfo.hasEmail : false} brownouts={weak?.brownouts || 0}
          lookLabel={blocked ? `Open ${artwork.name}` : 'Choose a look'} onEngage={() => setHelp(current => current || helpStart)}
          onFind={find} onNewWifi={() => setGuideView('wifi')} onTurnOn={() => send({ kind: 'power', on: true })}
          onChooseLook={() => { if (blocked) window.open(ownPage.href, '_blank', 'noopener'); else if (!reachable) void find(); closeHelp(); }}
          onSend={sendHelp} onBackOn={cameBack} onNotNow={notNow} onClose={closeHelp}
          onDone={() => { if (reachable) closeHelp(); else window.location.hash = '#screen=pieces'; }} />
      )}

      {prePrompt && (
        <section className="guide-card guide-inline piece-card" data-testid="piece-find" data-state="find">
          <div className="guide-card-art"><GuideArt id={GUIDE_FIND.art} /></div>
          <div className="guide-card-copy">
            <h2>{GUIDE_FIND.headline}</h2>
            <p>{GUIDE_FIND.line}</p>
          </div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-find-primary"
              onClick={() => { allowedRef.current = true; void find(); }}>{GUIDE_FIND.button}</button>
          </div>
        </section>
      )}

      {missing && blocked && !helping && (
        <section className="piece-remote-missing" role="status" data-testid="piece-status" data-blocked="yes">
          <h2>{heading}</h2>
          <p>{ownPage.known ? 'Its own page lets you change the looks from this phone.' : 'Join the piece\'s Wi-Fi first.'}</p>
          <div className="piece-missing-actions">
            <a className="piece-cta" data-primary="yes" data-testid="piece-open-card" href={ownPage.href}
              target="_blank" rel="noopener">{`Open ${artwork.name}`}</a>
            <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={() => setHelp('restart')}>Is it dark?</button>
          </div>
        </section>
      )}

      {denied && missing && !blocked && !helping && (
        <section className="guide-card guide-inline piece-card" role="status" data-testid="piece-status" data-blocked="no"
          data-state="denied">
          <div className="guide-card-art"><GuideArt id={GUIDE_SAME_WIFI.art} /></div>
          <div className="guide-card-copy">
            <h2>{GUIDE_SAME_WIFI.headline}</h2>
            <p>{GUIDE_SAME_WIFI.lineDenied}</p>
          </div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-try-again" onClick={() => { allowedRef.current = true; void find(); }}>{GUIDE_SAME_WIFI.button}</button>
            <button type="button" className="guide-quiet" data-testid="piece-new-wifi" onClick={() => setGuideView('wifi')}>{GUIDE_SAME_WIFI.quiet}</button>
            <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={() => setHelp('restart')}>Is it dark?</button>
          </div>
        </section>
      )}

      {intro && (
        <section className="piece-first-light" data-testid="piece-first-light-card">
          <button type="button" className="btn primary piece-hero" data-testid="piece-first-light" disabled={sending}
            onClick={() => void turnOnLights()}>{GUIDE_FIRST_LIGHT.button}</button>
        </section>
      )}

      {tiles.length > 0 && !intro && (!helping || helpStart === 'off' && !help) && (
      <ul className="piece-look-grid" data-testid="piece-look-grid" aria-label="Looks">
        {tiles.map(tile => (
          <li key={tile.id}>
            <button type="button" className="piece-look" data-testid={`piece-look-${tile.id}`}
              aria-pressed={tile.selected} disabled={!reachable || sending}
              onClick={() => { if (!tile.selected || off) void send({ kind: 'look-id', lookId: tile.id }); }}>
              {shape.points.length > 0 && (
                <PatternShapeTile patternId={tile.drawId} palette={paletteOf(tile.drawId)} points={shape.points}
                  geometryHash={shape.hash} live={tile.selected && reachable && !off} />
              )}
              <span className="piece-look-name">{tile.name}</span>
            </button>
          </li>
        ))}
      </ul>
      )}

      {reachable && !intro && !helping && !off && (
        <button type="button" className="guide-quiet piece-is-dark" data-testid="piece-is-dark" onClick={() => setHelp('restart')}>Is it dark?</button>
      )}

      {reachable && !intro && (!helping || helpStart === 'off' && !help) && (
      <div className="piece-remote-dock" role="group" aria-label="Brightness, power and playing">
        <input ref={sliderRef} type="range" className="lw piece-brightness" min="0" max="100" step="1"
          data-testid="piece-brightness" aria-label="Brightness" disabled={!reachable || sending || slider === null}
          value={percentNow} style={{ '--fill': `${percentNow}%` }} onChange={event => setSlider(Number(event.target.value))} />
        <output className="piece-brightness-value" aria-hidden="true">{slider === null ? '' : `${percentNow}%`}</output>
        <button type="button" className="piece-icon piece-playpause" data-testid="piece-power"
          aria-label={off ? 'Turn lights on' : 'Turn lights off'} title={off ? 'Turn lights on' : 'Turn lights off'}
          aria-pressed={off} disabled={sending} onClick={() => void send({ kind: 'power', on: off })}>
          <IconPower size={20} />
        </button>
        <button type="button" className="piece-icon piece-playpause" data-testid="piece-playpause"
          aria-label={piece?.playing ? 'Stay' : 'Carry on'} title={piece?.playing ? 'Stay' : 'Carry on'}
          disabled={!reachable || sending}
          onClick={() => void send({ kind: 'playlist', verb: piece?.playing ? 'pause' : 'play' })}>
          {piece?.playing ? <IconPause size={20} /> : <IconPlay size={20} />}
        </button>
      </div>
      )}
      {firstLight === 'played' && !helping && (
        <section className="piece-more" data-testid="piece-more">
          <button type="button" className="btn" data-testid="piece-more-button" onClick={() => setGuideView('menu')}>{GUIDE_MORE.button}</button>
          <button type="button" className="guide-quiet" data-testid="piece-more-close" onClick={() => setFirstLight('done')}>Not now</button>
        </section>
      )}
      {guideView && <OwnerGuide view={guideView} pieces={guideChoices} blocked={blocked} onClose={() => setGuideView('')} onChoose={chooseTile} />}
      {/* The guide's pointer: on the looks, then on brightness. This browser cannot reach a piece: that page has its one button already. */}
      <GuidePointer steps={['look', 'brightness']} enabled={reachable && !blocked} />
    </main>
  );
}
