// The one place the way in asks for an email: someone made a look and pressed
// Keep this look before they were signed in. The picture is the look itself.
// The steps and rules are those of the sign-in card (useOwnerSignIn.js). The
// look waits in this browser (lib/guestPiece.js) and PieceRemote keeps it once
// the piece has opened.
//
// `as` says who is looking: '' nobody signed in, 'other' an account that does
// not have this piece, 'maker' someone signed in to Studio, who is shown the
// card and sends nothing.
import { useEffect, useRef } from 'react';

import { GUIDE_CODE, GUIDE_SIGN_IN } from '../../lib/ownerGuide.js';
import { CloudLibraryDialogPortal } from '../projects/ProjectHistoryDialog.jsx';
import GlowTile from './GlowTile.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import { useOwnerSignIn } from './useOwnerSignIn.js';
import './guide.css';

export default function SaveCard({ look, points, as = '', onOtherAccount, onClose }) {
  const sign = useOwnerSignIn({ active: !as });
  const { methods, coding, busy, notice, field } = sign;
  const dialog = useRef(null);
  const ready = Boolean(methods);
  useEffect(() => { field.current?.focus(); }, [coding, ready, field]);
  const line = as === 'other' ? 'This piece isn’t on the account you are signed in to. Use the email it is registered to.'
    : as === 'maker' ? 'Its owner types their email here. You are signed in to Studio, so nothing is sent.'
      : 'Use the email your piece is registered to.';
  return (
    <CloudLibraryDialogPortal dialogRef={dialog} initialFocusRef={field} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialog} className="cloud-library-dialog guide-card" role="dialog" aria-modal="true" aria-labelledby="save-look-title"
          data-testid="save-card" data-state={as || (coding ? 'code' : 'email')}>
          <div className="save-card-picture"><GlowTile look={look.draw} points={points} live margin={0.14} /></div>
          <div className="guide-card-copy">
            <h2 id="save-look-title">{coding ? GUIDE_CODE.headline : `Keep ${look.name}.`}</h2>
            <p>{coding ? <>Sent to <b>{sign.recipient}</b>. {GUIDE_CODE.line}</> : line}</p>
          </div>
          {as ? (
            <div className="guide-card-actions">
              {as === 'other' && <button ref={field} type="button" className="btn primary" data-testid="save-other-account" onClick={onOtherAccount}>Use another email</button>}
              <button ref={as === 'maker' ? field : null} type="button" className={as === 'maker' ? 'btn primary' : 'guide-quiet'} data-testid="save-not-now" onClick={onClose}>{as === 'maker' ? 'Close' : 'Not now'}</button>
            </div>
          ) : sign.methodsError || (ready && !methods.email && !methods.google) ? (
            <div className="guide-card-actions">
              <p className="guide-notice" role="alert">Sign-in is not reachable right now.</p>
              <button ref={field} type="button" className="btn primary" onClick={sign.retryMethods}>Try again</button>
              <button type="button" className="guide-quiet" data-testid="save-not-now" onClick={onClose}>Not now</button>
            </div>
          ) : (
            <form className="guide-card-actions" onSubmit={sign.submit} aria-labelledby="save-look-title" aria-busy={!ready}>
              {(!ready || methods.email) && (coding ? (
                <input key="code" ref={field} className="guide-field" aria-label="Six digit code" inputMode="numeric" autoComplete="one-time-code"
                  pattern="[0-9]{6}" maxLength={6} required disabled={busy} placeholder="000000" data-testid="save-code"
                  value={sign.code} onChange={event => sign.setCode(event.target.value)} />
              ) : (
                <input key="email" ref={field} className="guide-field" type="email" aria-label="Your email" autoComplete="email" inputMode="email"
                  maxLength={254} required disabled={busy || !ready} placeholder="you@example.com" data-testid="save-email"
                  value={sign.email} onChange={event => sign.setEmail(event.target.value)} />
              ))}
              {(!ready || methods.email) && <button type="submit" className="btn primary" disabled={busy || !ready} data-testid="save-primary">{coding ? 'Keep my look' : 'Send my code'}</button>}
              {notice && <p className="guide-notice" role="alert">{notice}</p>}
              {coding ? (
                <>
                  <p className="guide-notice">{GUIDE_CODE.missing}</p>
                  <div className="owner-gate-choices">
                    <button type="button" className="guide-quiet" disabled={busy} onClick={sign.otherEmail}>{GUIDE_CODE.quiet}</button>
                    <button type="button" className="guide-quiet" disabled={busy} data-testid="save-again" onClick={sign.sendAgain}>{GUIDE_CODE.again}</button>
                  </div>
                </>
              ) : (
                <div className="owner-gate-choices">
                  {methods?.google && <button type="button" className={sign.googleOnly ? 'btn primary' : 'guide-quiet'} disabled={busy} data-testid="save-google" onClick={sign.startGoogle}>{GUIDE_SIGN_IN.google}</button>}
                  <button type="button" className="guide-quiet" data-testid="save-not-now" onClick={onClose}>Not now</button>
                </div>
              )}
            </form>
          )}
          <PrivacyHelpLink newTab />
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
