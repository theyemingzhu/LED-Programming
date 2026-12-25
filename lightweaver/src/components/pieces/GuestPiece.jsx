// A piece, before anyone has signed in. The printed card and the private link
// open this (#screen=pieces&host=...&cardId=...): put it on the Wi-Fi, turn on
// the lights, choose a look, make one. An email is asked for once, when someone
// keeps a look they made (SaveCard.jsx); from then on the piece opens in its
// own remote (PieceRemote.jsx) with that look waiting there.
//
// Everything shown comes from the address and from the piece itself, over the
// local network. The website is asked nothing about a piece until someone signs
// in, so the page cannot know the piece's own shape: a plain ring stands in for
// it. Same rules as the remote: a read on opening, after a press and when the
// tab is shown again; nothing on a timer. docs/owner-looks.md, "Before signing in".
//
// `as`: '' nobody signed in, 'other' an account without this piece, 'maker'
// someone signed in to Studio who followed the link to see what an owner sees.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  clearWaitingLook, guestHelpHash, guestPlayerUrl, keepWaitingLook, noteVisit, readVisit, readWaitingLook,
} from '../../lib/guestPiece.js';
import { cardHostToUrl } from '../../lib/cardConnection.js';
import { drawMake, drawPattern } from '../../lib/ownerDraw.js';
import { GUIDE_FIND, GUIDE_FIRST_LIGHT, GUIDE_SAME_WIFI, guideNewHome } from '../../lib/ownerGuide.js';
import { pieceSentence } from '../../lib/ownerPiece.js';
import { EMPTY_OWNER_SET } from '../../lib/ownerSet.js';
import { tileShapePoints } from '../../lib/patternTileShape.js';
import { keepLastHeld, readLastHeld } from '../../lib/pieceLastHeld.js';
import { brightnessPercent, lookTiles, remoteStatusLine, sliderToBrightness } from '../../lib/pieceLooks.js';
import { openPieceWindow } from '../../lib/pieceWindow.js';
import {
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, findPiece, localNetworkAnswer, nothingFoundSentence, sendToOne,
} from '../../lib/placeSession.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { IconPower } from '../card/CardIcons.jsx';
import GlowTile from './GlowTile.jsx';
import { GuideArt } from './guideArt.jsx';
import { NotFoundYet } from './NotFoundYet.jsx';
import OwnerAway from './OwnerAway.jsx';
import { OwnerGuide } from './OwnerGuide.jsx';
import { LooksGrid } from './OwnerLooks.jsx';
import OwnerMake from './OwnerMake.jsx';
import { pageIsSecure, probingBlocked } from './pieceBrowser.js';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import SaveCard from './SaveCard.jsx';
import './piece-remote.css';
import './owner-looks.css';
import './guest-piece.css';

const TABS = [['', 'Looks'], ['make', 'Make']];
const RING = Array.from({ length: 96 }, (_, i) => ({ x: Math.cos(i / 96 * 2 * Math.PI), y: Math.sin(i / 96 * 2 * Math.PI) }));
const PLAIN = { stage: tileShapePoints(RING), tile: tileShapePoints(RING, { max: 64 }) };
const SHAPE_ONLY_LOOK = 'ember';
// The name every card answers to unless it was given another. A printed address
// is the maker's; in a new home the piece has a new one.
const FALLBACK_HOST = 'lightweaver.local';
const LOOKS_AFTER_WIFI = 3;
const BETWEEN_LOOKS_MS = 2500;
const NO_PROJECT = {};
const noTrying = () => {};

export default function GuestPiece({ guest, as = '', secure = pageIsSecure(), permissions = globalThis.navigator?.permissions, blocked = probingBlocked() }) {
  const library = useCloudLibrary();
  const { cardId, host } = guest;
  const name = guest.name || 'Your piece';
  const artwork = useMemo(() => ({ id: cardId, name, cardId }), [cardId, name]);

  const [piece, setPiece] = useState(null);
  const [finding, setFinding] = useState(!blocked);
  const [sending, setSending] = useState(false);
  const [sentence, setSentence] = useState('');
  const [prePrompt, setPrePrompt] = useState(false);
  const [denied, setDenied] = useState(false);
  const [lit, setLit] = useState(() => readVisit(cardId).lit);
  const [onWifi, setOnWifi] = useState('');
  const [looking, setLooking] = useState(false);
  const [wifi, setWifi] = useState(false);
  const [tab, setTab] = useState('');
  const [making, setMaking] = useState(null);
  const [slider, setSlider] = useState(null);
  // A look waiting for its owner to sign in; also after Google brought them back here.
  const [waiting, setWaiting] = useState(() => readWaitingLook(cardId));
  // Through the piece's own page (an iPhone, Safari): what it held, and the look one press would play.
  const [held, setHeld] = useState(() => (blocked ? readLastHeld(`card:${cardId}`) : null));
  const [chosen, setChosen] = useState('');
  const [step, setStep] = useState('');
  const [note, setNote] = useState('');
  const typed = useRef('');
  const allowed = useRef(false);
  const generation = useRef(0);
  const live = useRef(true);
  const sliderRef = useRef(null);
  const edited = useRef(null);

  const hosts = () => [typed.current, readVisit(cardId).host, host, FALLBACK_HOST].filter((item, index, all) => item && all.indexOf(item) === index);

  const find = useCallback(async ({ quiet = false } = {}) => {
    if (blocked) return null;
    const mine = ++generation.current;
    const stale = () => !live.current || mine !== generation.current;
    if (!quiet) { setFinding(true); setSentence(''); }
    const answer = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (stale()) return null;
    const asks = answer === 'prompt';
    setPrePrompt(asks && !allowed.current);
    setDenied(answer === 'denied');
    if (answer === 'denied' || (asks && !allowed.current)) { setPiece(null); setFinding(false); return null; }
    if (asks && !quiet) setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPiece(artwork, { found: { [cardId]: hosts() }, ...(asks ? { timeoutMs: PLACE_ASK_TIMEOUT_MS } : {}) });
    if (stale()) return null;
    setPiece(found);
    setFinding(false);
    if (found.reachable) {
      noteVisit(cardId, { host: found.host });
      setSlider(brightnessPercent(found));
      setSentence('');
    } else setSentence(nothingFoundSentence({ secure, answer: asks ? await localNetworkAnswer(permissions) : answer }));
    return found;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artwork, cardId, host, secure, permissions, blocked]);

  useEffect(() => {
    live.current = true;
    void find();
    const onVisible = () => { if (document.visibilityState === 'visible') void find({ quiet: true }); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live.current = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [find]);

  const reachable = Boolean(piece?.reachable);
  const send = async action => {
    if (sending || !reachable) return false;
    setSending(true);
    const result = await sendToOne(piece, action);
    if (!live.current) return false;
    setSending(false);
    if (result.status !== 'changed') { setSentence('Your piece did not answer. Try again.'); return false; }
    setSentence('');
    setPiece(current => (!current ? current
      : action.kind === 'look-id' ? { ...current, currentLookId: action.lookId, blackout: false }
        : action.kind === 'power' ? { ...current, blackout: !action.on } : current));
    void find({ quiet: true });
    return true;
  };
  const sendRef = useRef(send);
  sendRef.current = send;
  // Brightness is sent on release, not while dragging.
  useEffect(() => {
    const element = sliderRef.current;
    if (!element) return undefined;
    const onChange = () => { void sendRef.current({ kind: 'brightness', value: sliderToBrightness(element.value) }); };
    element.addEventListener('change', onChange);
    return () => element.removeEventListener('change', onChange);
  }, [reachable, lit]);

  const markLit = () => { noteVisit(cardId, { lit: true }); setLit(true); };
  const tiles = useMemo(() => lookTiles(blocked ? { looks: held?.looks || [], currentLookId: chosen || held?.looks[0]?.id || '' } : piece)
    .map(tile => ({ ...tile, draw: drawPattern(tile.drawId, (piece || held)?.capabilities) })), [blocked, held, chosen, piece]);
  const selected = tiles.find(tile => tile.selected) || null;
  const stage = (tab === 'make' ? making : null) || selected || tiles[0] || null;
  const off = reachable && piece.blackout === true;

  // One press through the piece's own page, opened by the press itself. lib/pieceWindow.js
  const sendAway = async look => {
    if (step) return;
    const page = openPieceWindow(hosts());
    setStep('Opening your piece'); setNote('');
    let said = '';
    try {
      const { host: at, fetch: fetchImpl } = await page.ready;
      if (live.current) setStep('Checking your piece');
      const found = await findPiece(artwork, { found: { [cardId]: at }, fetchImpl, timeoutMs: 7000 });
      if (!found.reachable) throw new Error(found.reason === 'wrong-card' ? 'A different card answered. Your piece has not been changed.' : 'no answer');
      const play = found.looks.find(item => item.id === look?.id) || found.looks[0];
      // The page checks the card before the write itself; it does not carry the exact route.
      if (!play || (await sendToOne({ ...found, exact: false }, { kind: 'look-id', lookId: play.id }, { fetchImpl, timeoutMs: 7000 })).status !== 'changed') throw new Error('no answer');
      const now = { looks: found.looks, capabilities: found.capabilities };
      keepLastHeld(`card:${cardId}`, now);
      noteVisit(cardId, { host: at, lit: true });
      if (live.current) { setHeld(now); setChosen(play.id); setLit(true); }
      said = `${play.name} is playing on ${name}.`;
    } catch (cause) { said = pieceSentence(cause); }
    page.close();
    if (live.current) { setStep(''); setNote(said); }
  };

  const missing = !blocked && !finding && !looking && !reachable && !prePrompt && !denied;
  const newHome = !lit && !onWifi && (missing || blocked);
  const notYet = missing && !newHome;
  const ready = reachable || (blocked && !newHome);
  const intro = ready && !(blocked ? held && lit : lit);
  const open = ready && !intro;
  const canPlay = blocked || tiles.length > 0;

  // The steps, done: look for the piece, a few times, then say where it stands.
  const findAfterWifi = async () => {
    setWifi(false); setOnWifi('walked');
    if (blocked) return;
    setLooking(true);
    for (let tries = 1; tries <= LOOKS_AFTER_WIFI && live.current; tries += 1) {
      const found = await find();
      if (!found || found.reachable || tries === LOOKS_AFTER_WIFI) break;
      await new Promise(resolve => { setTimeout(resolve, BETWEEN_LOOKS_MS); });
    }
    if (live.current) setLooking(false);
  };
  // It answered while the steps were open: the steps are done.
  useEffect(() => { if (reachable) setWifi(false); }, [reachable]);

  // OwnerMake hands over an edit of the owner's set, then the id it kept. Nobody
  // is signed in, so there is no set: the look itself waits for one.
  const change = edit => { edited.current = edit(EMPTY_OWNER_SET); return edited.current; };
  const keep = id => {
    const made = edited.current?.added.find(item => item.id === id);
    if (!made) return;
    const look = { make: made.make, name: made.name, host: reachable ? piece.host : readVisit(cardId).host };
    if (as !== 'maker') keepWaitingLook(cardId, look);
    setWaiting(look);
  };
  const notNow = () => { clearWaitingLook(cardId); setWaiting(null); };

  const home = guideNewHome(name);
  const at = piece?.host || readVisit(cardId).host || host;
  const helpHref = guest.plate ? guestHelpHash({ ...guest, host: at, name }) : '';
  const onDark = helpHref ? () => { window.location.hash = helpHref; } : null;
  const status = remoteStatusLine({ finding: finding || looking, piece, sentence });
  return (
    <main className="screen piece-remote" data-testid="guest-piece" data-as={as || undefined} aria-label={name} data-found={reachable ? 'yes' : 'no'}>
      <header className="piece-remote-head">
        <h1>{name}</h1>
        {as === 'maker' && <a className="guide-quiet" data-testid="guest-studio" href="#screen=card&section=overview">Back to Studio</a>}
      </header>

      <section className="piece-remote-stage" data-testid="piece-stage" aria-label={open ? `${name}, as it looks now` : name}>
        <GlowTile look={stage?.draw || drawPattern(SHAPE_ONLY_LOOK)} points={PLAIN.stage} live={open && Boolean(stage) && !(off && stage === selected)}
          dim={!open || !stage || (off && stage === selected)} margin={0.14} className="piece-stage-glow" />
        {(finding || looking || open) && (
          <div className="piece-stage-words">
            {open && stage && (
              <p className="piece-stage-name" data-testid="piece-stage-name">
                <strong>{stage.name}</strong>{!off && (stage === selected && !blocked ? <span className="owner-live">Playing</span> : <span>Preview</span>)}
              </p>
            )}
            {!blocked && <p className="piece-remote-status" role="status" data-testid="piece-status"><span>{off ? `${status} · Lights off` : status}</span></p>}
          </div>
        )}
      </section>

      {prePrompt && (
        <section className="guide-card guide-inline piece-card" data-testid="piece-find">
          <div className="guide-card-art"><GuideArt id={GUIDE_FIND.art} /></div>
          <div className="guide-card-copy"><h2>{GUIDE_FIND.headline}</h2><p>{GUIDE_FIND.line}</p></div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-find-primary" onClick={() => { allowed.current = true; void find(); }}>{GUIDE_FIND.button}</button>
          </div>
        </section>
      )}

      {denied && (
        <section className="guide-card guide-inline piece-card" role="status" data-testid="piece-denied">
          <div className="guide-card-art"><GuideArt id={GUIDE_SAME_WIFI.art} /></div>
          <div className="guide-card-copy"><h2>{GUIDE_SAME_WIFI.headline}</h2><p>{GUIDE_SAME_WIFI.lineDenied}</p></div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-try-again" onClick={() => { allowed.current = true; void find(); }}>{GUIDE_SAME_WIFI.button}</button>
          </div>
        </section>
      )}

      {newHome && (
        <section className="guide-card guide-inline piece-card" role="status" data-testid="piece-new-home">
          <div className="guide-card-art"><GuideArt id={home.art} /></div>
          <div className="guide-card-copy"><h2>{home.headline}</h2><p>{home.line}</p></div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-new-home-steps" onClick={() => setWifi(true)}>{home.button}</button>
            <button type="button" className="btn" data-testid="piece-on-wifi" onClick={() => { setOnWifi('yes'); if (!blocked) void find(); }}>{home.quiet}</button>
          </div>
        </section>
      )}

      {notYet && (
        <NotFoundYet tried={typed.current} checking={finding} onLook={() => void findAfterWifi()} onSteps={() => setWifi(true)}
          onAddress={address => { typed.current = address; void find(); }} onDark={onDark} />
      )}

      {intro && (
        <section className="piece-first-light" data-testid="piece-first-light-card">
          <button type="button" className="btn primary piece-hero" data-testid="piece-first-light" disabled={sending || Boolean(step) || !canPlay}
            onClick={async () => { if (blocked) void sendAway(null); else if (await send({ kind: 'look-id', lookId: tiles[0].id })) markLit(); }}>{GUIDE_FIRST_LIGHT.button}</button>
          {blocked && <p className="guest-note" role="status" data-testid="guest-note">{step || note || `${name}'s page opens for a moment, then you are back here.`}</p>}
        </section>
      )}

      {open && (
        <>
          <nav className="owner-tabs" aria-label={name}>
            {TABS.map(([id, label]) => (
              <button key={label} type="button" data-testid={`owner-tab-${id || 'looks'}`} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>
            ))}
          </nav>
          {tab === '' && (
            <LooksGrid tiles={tiles} points={PLAIN.tile} disabled={sending || Boolean(step)} off={off}
              onChoose={tile => {
                if (blocked) { setNote(''); setChosen(tile.id); return; }
                if (!tile.selected || off) void send({ kind: 'look-id', lookId: tile.id });
              }} />
          )}
          {tab === 'make' && (
            <OwnerMake project={NO_PROJECT} set={EMPTY_OWNER_SET} change={change} points={PLAIN.tile} piece={blocked ? held : piece} itemId="" name={name}
              onStage={setMaking} onTrying={noTrying} onKept={keep} busy={sending} away />
          )}
          {tab === '' && (
            <div className="piece-help">
              <a className="guide-quiet" data-testid="guest-player" href={guestPlayerUrl({ ...guest, host: at })}>More controls</a>
              {!blocked && onDark && <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={onDark}>Is it dark?</button>}
            </div>
          )}
          {blocked && (
            <OwnerAway name={name} step={step} note={note} look={selected} sends={tab === ''} looks={tab === ''} pageHref={`${cardHostToUrl(at)}/`}
              onNewWifi={() => setWifi(true)} onDark={onDark} onSend={look => void sendAway(look)} />
          )}
          {!blocked && (
            <div className="owner-foot">
              <div className="piece-remote-dock" role="group" aria-label="Brightness and power">
                <input ref={sliderRef} type="range" className="lw piece-brightness" min="0" max="100" step="1" data-testid="piece-brightness" aria-label="Brightness"
                  disabled={sending || slider === null} value={slider ?? 0} style={{ '--fill': `${slider ?? 0}%` }} onChange={event => setSlider(Number(event.target.value))} />
                <output className="piece-brightness-value" aria-hidden="true">{slider === null ? '' : `${slider}%`}</output>
                <button type="button" className="piece-icon piece-playpause" data-testid="piece-power" aria-label={off ? 'Turn lights on' : 'Turn lights off'}
                  title={off ? 'Turn lights on' : 'Turn lights off'} aria-pressed={off} disabled={sending} onClick={() => void send({ kind: 'power', on: off })}><IconPower size={20} /></button>
              </div>
            </div>
          )}
        </>
      )}

      {!open && <footer className="guest-foot"><PrivacyHelpLink newTab /></footer>}
      {wifi && <OwnerGuide view="wifi" cardId={cardId} finish={{ label: blocked ? 'Done' : `Find ${name}`, run: () => void findAfterWifi() }} onClose={() => setWifi(false)} />}
      {waiting && (
        <SaveCard look={{ name: waiting.name, draw: drawMake(waiting.make) }} points={PLAIN.stage} as={as} onOtherAccount={() => void library.logout()} onClose={notNow} />
      )}
    </main>
  );
}
