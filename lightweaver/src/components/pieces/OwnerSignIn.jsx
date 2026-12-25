// The first screen of an invitation. Someone follows the link to their piece
// (#screen=pieces&plate=...) before they have signed in: this card is what they
// see, in place of the maker's Studio. One drawing, one line, one boxed field,
// one button. The sign-in itself is useOwnerSignIn.js; nothing new is asked of the
// server.
import { useEffect, useId } from 'react';

import { GUIDE_CODE, GUIDE_SIGN_IN } from '../../lib/ownerGuide.js';
import { GuideArt } from './guideArt.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import { useOwnerSignIn } from './useOwnerSignIn.js';
import './guide.css';

export default function OwnerSignIn() {
  const {
    methods, methodsError, retryMethods, googleOnly, email, setEmail, recipient, code, setCode, coding, busy, notice, field,
    submit, sendAgain, otherEmail, startGoogle,
  } = useOwnerSignIn();
  const id = useId();

  useEffect(() => { field.current?.focus(); }, [coding, Boolean(methods)]);

  if (!methods && !methodsError) return <main className="screen owner-gate" data-testid="owner-sign-in" data-state="checking" aria-busy="true" />;

  const card = coding ? GUIDE_CODE : GUIDE_SIGN_IN;
  return (
    <main className="screen owner-gate" data-testid="owner-sign-in" data-state={coding ? 'code' : 'email'} aria-label="Sign in to your piece">
      <section className="guide-card owner-gate-card">
        <div className="guide-card-art"><GuideArt id={card.art} /></div>
        <div className="guide-card-copy">
          <h1 id={`${id}-title`}>{card.headline}</h1>
          <p>{coding ? <>Sent to <b>{recipient}</b>. {card.line}</> : card.line}</p>
        </div>
        {methodsError || (!methods.email && !methods.google) ? (
          <div className="guide-card-actions">
            <p className="guide-notice" role="alert">Sign-in is not reachable right now.</p>
            <button type="button" className="btn primary" onClick={retryMethods}>Try again</button>
          </div>
        ) : (
          <form className="guide-card-actions" onSubmit={submit} aria-labelledby={`${id}-title`}>
            {methods.email && (coding ? (
              <input ref={field} className="guide-field" aria-label="Six digit code" inputMode="numeric" autoComplete="one-time-code"
                pattern="[0-9]{6}" maxLength={6} required disabled={busy} placeholder="000000" data-testid="owner-sign-in-code"
                value={code} onChange={event => setCode(event.target.value)} />
            ) : (
              <input ref={field} className="guide-field" type="email" aria-label="Your email" autoComplete="email" inputMode="email"
                maxLength={254} required disabled={busy} placeholder="you@example.com" data-testid="owner-sign-in-email"
                value={email} onChange={event => setEmail(event.target.value)} />
            ))}
            {methods.email && (
              <button type="submit" className="btn primary" disabled={busy} data-testid="owner-sign-in-primary">{card.button}</button>
            )}
            {notice && <p className="guide-notice" role="alert">{notice}</p>}
            {coding ? (
              <div className="owner-gate-missing" data-testid="owner-sign-in-missing">
                <p className="guide-notice">{GUIDE_CODE.missing}</p>
                <div className="owner-gate-choices">
                  <button type="button" className="guide-quiet" disabled={busy} onClick={otherEmail}>{GUIDE_CODE.quiet}</button>
                  <button type="button" className="guide-quiet" disabled={busy} data-testid="owner-sign-in-again" onClick={sendAgain}>{GUIDE_CODE.again}</button>
                </div>
              </div>
            ) : methods.google && (
              <button type="button" className={googleOnly ? 'btn primary' : 'guide-quiet'} disabled={busy} data-testid="owner-sign-in-google"
                onClick={startGoogle}>{GUIDE_SIGN_IN.google}</button>
            )}
          </form>
        )}
        <PrivacyHelpLink newTab />
      </section>
    </main>
  );
}
