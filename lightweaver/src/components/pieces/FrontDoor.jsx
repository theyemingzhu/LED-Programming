// What a stranger sees at the bare address. One lit piece runs behind the whole
// page: scrolling takes it from the cut drawing, to its lights, to its colours,
// to the wall. The page ends in the two ways in: the sign-in the Studio already
// has, for someone who has a piece, and the Studio itself, for someone who makes.
import { useCallback, useEffect, useRef, useState } from 'react';

import { PasswordlessSignIn } from '../projects/PasswordlessSignIn.jsx';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';
import { LIGHT_COUNT, PIECE_LOOKS, RINGS, startLitPiece } from '../front/litPiece.js';
import { OwnerHelpLine } from './OwnerHelpLine.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import { OWNER_HELP_CONTACT } from '../../lib/ownerHelp.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './open-your-lights.css';
import '../front/front-door.css';
import './welcome-actions.css';

const prefersStill = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

function Swatch({ look }) {
  const [a, b, c] = look.colors.map(rgb => `rgb(${rgb.join(' ')})`);
  return <i aria-hidden="true" style={{ background: `linear-gradient(100deg, ${c}, ${a}, ${b})` }} />;
}

export default function FrontDoor({ googleOutcome = null, onOpenStudio }) {
  const library = useCloudLibrary();
  const [opening, setOpening] = useState(false);
  const checkingAccount = library.session.status === 'loading' && !library.session.signedOutConfirmed;
  // Only by the page's own link: a signed-in visitor at the bare address goes straight in.
  const signedIn = library.session.status === 'authenticated';
  const sessionFailed = library.session.status === 'error' || library.session.error?.code === 'account_changed';
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);
  const ready = Boolean(methods?.enabled) && (methods.google || methods.email);
  const requestingAccess = googleOutcome === 'not-approved' || googleOutcome === 'worker-pending';

  const page = useRef(null), stage = useRef(null), piece = useRef(null), counter = useRef(null), signIn = useRef(null);
  const [drawn, setDrawn] = useState(true);
  const [held, setHeld] = useState(prefersStill);
  const [ring, setRing] = useState(-1);
  const [looks, setLooks] = useState([0, 0, 0, 0]);
  const [level, setLevel] = useState(100);

  useEffect(() => {
    document.getElementById('front-door-title')?.focus?.({ preventScroll: true });
    // Back from Google with something to read: go straight to it.
    if (googleOutcome) signIn.current?.scrollIntoView({ block: 'start' });
  }, [googleOutcome]);

  // Keep one early click. If an existing account answers, the parent routes
  // the owner directly to their pieces instead of mounting a temporary editor.
  useEffect(() => {
    if (opening && !checkingAccount) onOpenStudio();
  }, [opening, checkingAccount, onOpenStudio]);
  const openStudio = () => (checkingAccount ? setOpening(true) : onOpenStudio());

  useEffect(() => {
    const running = startLitPiece({
      stage: stage.current,
      scroller: page.current,
      sections: () => [...page.current.querySelectorAll('[data-stage]')],
      still: prefersStill(),
      onPlaced: count => { if (counter.current) counter.current.textContent = count; },
      onFailed: () => setDrawn(false),
      onTooSlow: () => setHeld(true),
    });
    piece.current = running;
    if (!running) setDrawn(false);
    return () => { running?.stop(); piece.current = null; };
  }, []);
  useEffect(() => { piece.current?.setHeld(held); }, [held]);
  useEffect(() => { piece.current?.setLooks(looks); }, [looks]);
  useEffect(() => { piece.current?.setLevel(level / 100); }, [level]);

  const goTo = useCallback(target => {
    const node = typeof target === 'string' ? page.current.querySelector(target) : target.current;
    node?.scrollIntoView({ block: 'start', behavior: prefersStill() ? 'auto' : 'smooth' });
    node?.focus?.({ preventScroll: true });
  }, []);
  const chooseRing = next => { setRing(next); piece.current?.showRing(next); };
  const chooseLook = index => setLooks(now => now.map((look, i) => (ring < 0 || ring === i ? index : look)));
  const current = ring < 0 ? (looks.every(look => look === looks[0]) ? looks[0] : -1) : looks[ring];

  return (
    <main ref={page} className={`screen front-door${drawn ? '' : ' is-picture'}`} data-testid="front-door" aria-label="Lightweaver">
      <div className="front-page">
      <div ref={stage} className="front-piece" aria-hidden="true" />
      <header className="front-top">
        <b>Lightweaver</b>
        {!signedIn && <button type="button" className="btn" onClick={() => goTo(signIn)}>Sign in</button>}
      </header>

      <section className="front-stage" data-stage="hero">
        <div className="front-text">
          <h1 id="front-door-title" tabIndex={-1}>Light an artwork from within.</h1>
          <p>Draw the lights into a piece and choose how they move. A small card behind it plays them, with no computer and no internet.</p>
          <div className="front-actions" role="group" aria-label="Get started">
            <button type="button" className="btn primary" data-testid="front-door-studio" disabled={opening} onClick={openStudio}>
              {opening ? 'Opening Studio…' : 'Open the Studio'}
            </button>
            <button type="button" className="btn" onClick={() => goTo(signIn)}>{signedIn ? 'Control my piece' : 'Sign in to control my piece'}</button>
            <button type="button" className="front-more" onClick={() => goTo('[data-stage="draw"]')}>See how a piece is made</button>
          </div>
        </div>
      </section>

      <section className="front-stage is-long" data-stage="draw" tabIndex={-1}>
        <div className="front-text">
          <h2>It starts as the drawing you cut from.</h2>
          <p>Open the SVG file and its layers come in just as you drew them.</p>
        </div>
      </section>

      <section className="front-stage is-long" data-stage="place">
        <div className="front-text">
          <h2>Put every light where it really sits.</h2>
          <p>Lay each strip on the drawing, light by light. The Studio counts them and keeps the wiring in order.</p>
          {drawn && <p className="front-count" aria-hidden="true"><b ref={counter}>0</b> of {LIGHT_COUNT} lights placed</p>}
        </div>
      </section>

      <section className="front-stage" data-stage="color" data-testid="front-colours" onClick={event => {
        if (event.target.closest('.front-text')) return;
        const hit = piece.current?.ringAt(event) ?? -1;
        if (hit >= 0) chooseRing(hit);
      }}>
        <div className="front-text">
          <h2>Choose how it moves.</h2>
          <p>Every part can play its own pattern.{drawn && ' Pick a part, or press it on the piece, then give it a pattern.'}</p>
          {drawn && <>
            <div className="front-parts" role="group" aria-label="Part of the piece">
              {['All', ...RINGS].map((name, i) => (
                <button key={name} type="button" className="btn" aria-pressed={ring === i - 1} onClick={() => chooseRing(i - 1)}>{name}</button>
              ))}
            </div>
            <div className="front-looks" role="group" aria-label="Pattern">
              {PIECE_LOOKS.map((look, i) => (
                <button key={look.id} type="button" className="btn" aria-pressed={current === i} onClick={() => chooseLook(i)}>
                  <Swatch look={look} />{look.name}
                </button>
              ))}
            </div>
          </>}
        </div>
      </section>

      <section className="front-stage" data-stage="wall">
        <div className="front-text">
          <h2>Hang it, and let it play.</h2>
          <p>The piece keeps its own show and starts again when the power comes back. Change it from a phone on the same <span className="front-nowrap">Wi-Fi</span>. The card never contacts the internet.</p>
          {drawn && <label className="front-level">
            <span>Brightness</span>
            <input type="range" min="15" max="100" value={level} onChange={event => setLevel(Number(event.target.value))} />
          </label>}
        </div>
      </section>

      <div className="front-ways">
        <section ref={signIn} tabIndex={-1} className="open-lights-card" aria-labelledby="front-piece-title">
          <h2 id="front-piece-title">{requestingAccess ? 'Studio access' : 'You have a piece'}</h2>
          {!requestingAccess && <>
            <p>Turn its lights on, choose a look and set how bright it is.</p>
            {!signedIn && <p className="open-lights-account">Sign in to save online or control your artwork.</p>}
          </>}
          {signedIn ? (
            <button type="button" className="btn primary" onClick={openStudio}>Continue, you are signed in</button>
          ) : checkingAccount ? (
            <p className="open-lights-loading" role="status">Checking sign-in…</p>
          ) : sessionFailed ? (
            <div className="open-lights-retry">
              <p role="alert">Could not check your sign-in. You can still work locally.</p>
              <button type="button" className="btn" onClick={() => { if (!ready) retryMethods(); void library.retrySession(); }}>Check sign-in again</button>
            </div>
          ) : ready ? (
            <PasswordlessSignIn variant="welcome" methods={methods} googleOutcome={googleOutcome} onSignedIn={library.retrySession} />
          ) : methodsError || (methods && !ready) ? (
            <div className="open-lights-retry">
              <p role="alert">Sign-in isn’t available right now.</p>
              <button type="button" className="btn" onClick={() => { retryMethods(); void library.retrySession(); }}>Try again</button>
            </div>
          ) : (
            <p className="open-lights-loading" role="status">Checking sign-in…</p>
          )}
        </section>
        <section className="open-lights-card front-maker" aria-labelledby="front-maker-title">
          <h2 id="front-maker-title">You make things</h2>
          <p>The Studio opens in this browser, with nothing to install. Connect a card or design without signing in.</p>
          <button type="button" className="btn" disabled={opening} onClick={openStudio}>Look around the Studio</button>
          <p className="open-lights-account">Want to light a piece of your own?</p>
          <p>Write and say what you are making: <a href={`mailto:${OWNER_HELP_CONTACT}?subject=${encodeURIComponent('Lighting my own piece')}`}>{OWNER_HELP_CONTACT}</a></p>
        </section>
        <footer className="front-foot">
          <b>Lightweaver</b>
          <OwnerHelpLine />
          <PrivacyHelpLink />
        </footer>
      </div>
      </div>

      {drawn && <button type="button" className="btn front-still" aria-pressed={held} onClick={() => setHeld(now => !now)}>{held ? 'Let it move' : 'Hold still'}</button>}
    </main>
  );
}
