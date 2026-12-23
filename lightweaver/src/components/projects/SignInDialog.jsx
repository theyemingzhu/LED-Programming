import { useEffect, useRef, useState } from 'react';
import { handleMenuKey } from '../../lib/menuNav.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { AccountAccessPanel } from './AccountAccessPanel.jsx';
import { SavedStudioAccounts } from './SavedStudioAccounts.jsx';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';
import { PasswordlessSignIn } from './PasswordlessSignIn.jsx';
import { useStudioSignInMethods } from './useStudioSignInMethods.js';
import './sign-in-dialog.css';

// Any surface asks the shell to open the centred sign-in window with this
// event (the same pattern as the Projects panel). `detail.from` says where it
// started, so a Google return lands back there.
export const OPEN_SIGN_IN_EVENT = 'lightweaver-open-sign-in';

export function requestSignIn(from = 'studio') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_SIGN_IN_EVENT, { detail: { from } }));
}

// Threads of light woven across dark walnut: the product in one picture.
// Drawn, not a photo, so it stays crisp and costs nothing to load.
function SignInArt() {
  const threads = [
    { d: 'M-20 70 C 60 40, 110 120, 180 90 S 290 40, 340 80', c: 'var(--sign-in-ember)', w: 3, delay: '0s' },
    { d: 'M-20 130 C 50 170, 120 90, 190 140 S 280 190, 340 150', c: 'var(--sign-in-leaf)', w: 2.4, delay: '-1.6s' },
    { d: 'M-20 200 C 70 170, 130 250, 200 210 S 300 170, 340 220', c: 'var(--sign-in-ember)', w: 2.6, delay: '-3.1s' },
    { d: 'M-20 270 C 40 300, 120 230, 180 280 S 290 320, 340 280', c: 'var(--sign-in-moss)', w: 2, delay: '-0.8s' },
    { d: 'M-20 340 C 60 310, 140 380, 210 340 S 300 300, 340 350', c: 'var(--sign-in-ember)', w: 2.2, delay: '-2.4s' },
  ];
  const warp = [40, 100, 160, 220, 280];
  return (
    <svg className="sign-in-art-svg" viewBox="0 0 320 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sign-in-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--sign-in-wood-hi)' }} />
          <stop offset="1" style={{ stopColor: 'var(--sign-in-wood-lo)' }} />
        </linearGradient>
        <radialGradient id="sign-in-glow" cx="0.5" cy="0.42" r="0.6">
          <stop offset="0" style={{ stopColor: 'var(--sign-in-glow)' }} />
          <stop offset="1" style={{ stopColor: 'var(--sign-in-glow-none)' }} />
        </radialGradient>
        <filter id="sign-in-bloom" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.2" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <rect width="320" height="420" fill="url(#sign-in-wood)" />
      {/* Grain: faint long curves, like the cut face of walnut. */}
      <g className="sign-in-grain">
        {[30, 75, 125, 180, 240, 300, 360, 400].map(y => (
          <path key={y} d={`M-10 ${y} C 80 ${y - 14}, 200 ${y + 16}, 330 ${y - 6}`} />
        ))}
      </g>
      <rect width="320" height="420" fill="url(#sign-in-glow)" />
      {/* Warp: the posts the light is woven through, cut from the wood. */}
      <g className="sign-in-warp">
        {warp.map(x => <line key={x} x1={x} y1="24" x2={x} y2="396" />)}
      </g>
      <g filter="url(#sign-in-bloom)">
        {threads.map(thread => (
          <path key={thread.d} className="sign-in-thread" d={thread.d} stroke={thread.c}
            strokeWidth={thread.w} style={{ animationDelay: thread.delay }} />
        ))}
        {/* LEDs where the threads cross the posts. */}
        {warp.flatMap((x, column) => [70, 140, 210, 280, 350].map((y, row) => (
          <circle key={`${x}-${y}`} className="sign-in-led" cx={x} cy={y + ((column + row) % 2 ? 8 : -8)} r="2.4"
            style={{ animationDelay: `${-((column * 5 + row) % 7) * 0.45}s` }} />
        )))}
      </g>
    </svg>
  );
}

function BrandMark() {
  return (
    <svg className="sign-in-brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" style={{ fill: 'var(--sign-in-mark)' }} />
      <path d="M7.5 23 13 9h3.2L10.7 23zm8.3 0 4.4-9.6h2.9L18.7 23z" style={{ fill: 'var(--sign-in-mark-ink)' }} />
    </svg>
  );
}

// The one place to sign in: centred over the Studio, art on one side, the
// ways in on the other. It closes itself the moment the account is signed
// in, and the session then renews on use, so this is a once-per-computer
// window, not a gate.
export function SignInDialog({ open, onClose, onSignedIn, googleOutcome = null, from = 'studio' }) {
  if (!open) return null;
  return <SignInDialogBody {...{ onClose, onSignedIn, googleOutcome, from }} />;
}

function SignInDialogBody({ onClose, onSignedIn, googleOutcome, from }) {
  const library = useCloudLibrary();
  const dialogRef = useRef(null);
  const focusRef = useRef(null);
  const authenticated = library.session.status === 'authenticated';
  const startedSignedOut = useRef(!authenticated && from !== 'personal');
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);

  useEffect(() => {
    if (!authenticated || !startedSignedOut.current) return;
    startedSignedOut.current = false;
    onSignedIn?.(library.session);
    onClose();
  }, [authenticated, library.session, onClose, onSignedIn]);

  const passwordless = methods?.enabled && !authenticated && !library.sessionCheckFailed
    && library.session.error?.code !== 'account_changed' && library.session.status !== 'loading'
    && library.session.status !== 'access-required' && (methods.google || methods.email);

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={focusRef} onClose={onClose}>
      <div className="cloud-library-backdrop sign-in-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}>
        <section ref={dialogRef} className="sign-in-window" role="dialog" aria-modal="true"
          aria-labelledby="sign-in-window-title" aria-describedby="sign-in-window-lede" data-testid="sign-in-dialog">
          <div className="sign-in-art">
            <SignInArt />
            <div className="sign-in-art-caption">
              <BrandMark />
              <span>Lightweaver <em>Studio</em></span>
            </div>
          </div>
          <div className="sign-in-side">
            <header className="sign-in-head">
              <h2 id="sign-in-window-title" ref={focusRef} tabIndex={-1}>
                {authenticated ? 'Your account' : library.sessionCheckFailed ? 'Account' : 'Sign in'}
              </h2>
              <p id="sign-in-window-lede">
                {authenticated
                  ? 'You stay signed in on this computer.'
                  : 'Your projects, looks and pieces follow you to any computer.'}
              </p>
            </header>
            <div className="sign-in-body">
              {passwordless ? (
                <>
                  <SavedStudioAccounts methods={methods} />
                  <PasswordlessSignIn methods={methods} googleOutcome={googleOutcome} variant="dialog" origin={from}
                    onSignedIn={library.retrySession} />
                </>
              ) : authenticated ? (
                <AccountAccessPanel {...{ googleOutcome, methods, methodsError, retryMethods }} part="personal" />
              ) : (
                <AccountAccessPanel {...{ googleOutcome, methods, methodsError, retryMethods }} />
              )}
            </div>
            <footer className="sign-in-foot">
              {!authenticated && !library.sessionCheckFailed && (
                <p className="sign-in-stay">
                  <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7" /><rect x="3" y="7" width="10" height="7" rx="1.6" /></svg>
                  Sign in once. This computer stays signed in while you use it.
                </p>
              )}
              <button type="button" className="sign-in-later" onClick={onClose}>
                {authenticated ? 'Done' : 'Not now'}
              </button>
            </footer>
          </div>
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}

// The top bar's account control: a person outline when signed out, the
// account's initial in a small ring when signed in.
export function AccountButton({ onOpen, onPreferences = null }) {
  const library = useCloudLibrary();
  const session = library.session;
  const signedIn = session.status === 'authenticated';
  const name = session.displayName || session.email || session.username || '';
  const initial = name.trim().charAt(0).toUpperCase();
  const label = signedIn ? `Account: ${name || 'signed in'}` : library.sessionCheckFailed ? 'Could not check your sign-in' : 'Sign in';
  // Signed in, the initial opens a small menu; signed out, the button goes straight to signing in.
  const hasMenu = signedIn && Boolean(onPreferences);
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const typed = useRef({});
  const close = (refocus = true) => { setOpen(false); if (refocus) buttonRef.current?.focus(); };
  useEffect(() => { if (!hasMenu) setOpen(false); }, [hasMenu]);
  useEffect(() => {
    if (!open) return undefined;
    rootRef.current?.querySelector('[role="menuitem"]')?.focus();
    const away = event => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const onMenuKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'Tab') { close(false); return; }
    handleMenuKey(event, event.currentTarget, typed.current);
  };
  const choose = run => { close(); run?.(); };
  return (
    <div className="top-account-wrap" ref={rootRef}>
      <button ref={buttonRef} type="button" className={`link-btn top-action top-account${signedIn ? ' is-signed-in' : ''}`}
        aria-label="Account" aria-description={label} title={label} data-testid="topbar-account"
        aria-haspopup={hasMenu ? 'menu' : undefined} aria-expanded={hasMenu ? open : undefined}
        onClick={() => { if (hasMenu) setOpen(value => !value); else onOpen?.(); }}>
        {library.sessionCheckFailed ? (
          <span className="top-action-icon top-account-mark is-warning" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" /></svg>
          </span>
        ) : signedIn ? (
          <span className="top-action-icon top-account-mark" aria-hidden="true">
            {initial ? <span className="top-account-initial">{initial}</span> : <svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.6" /><path d="M5 20c.9-3.6 3.7-5.6 7-5.6s6.1 2 7 5.6" /></svg>}
          </span>
        ) : <span className="top-account-words" aria-hidden="true">Sign in</span>}
      </button>
      {open && (
        <div className="top-account-menu" role="menu" aria-label="Account" data-testid="account-menu" onKeyDown={onMenuKey}>
          {name && <span className="top-account-name" role="presentation">{name}</span>}
          <button type="button" role="menuitem" tabIndex={-1} data-testid="account-menu-account" onClick={() => choose(onOpen)}>Account</button>
          <button type="button" role="menuitem" tabIndex={-1} data-testid="account-menu-preferences" onClick={() => choose(onPreferences)}>Preferences</button>
        </div>
      )}
    </div>
  );
}
