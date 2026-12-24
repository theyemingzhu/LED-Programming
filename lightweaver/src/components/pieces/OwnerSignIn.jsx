// The first screen of an invitation. Someone follows the link to their piece
// (#screen=pieces&plate=...) before they have signed in: this card is what they
// see, in place of the maker's Studio. One drawing, one line, one boxed field,
// one button. It calls the sign-in the rest of Studio already uses
// (lib/studioPasswordlessClient.js); nothing new is asked of the server.
//
// The email code is entered on this page, so the hash, plate included, never
// changes. Google leaves the page: beginStudioGoogleSignIn remembers the hash
// and v3/app.jsx puts it back on return.
import { useEffect, useId, useRef, useState } from 'react';

import { GUIDE_CODE, GUIDE_SIGN_IN } from '../../lib/ownerGuide.js';
import {
  beginStudioGoogleSignIn, requestStudioEmailCode, studioGoogleSignInOutcome, verifyStudioEmailCode,
} from '../../lib/studioPasswordlessClient.js';
import { useProject } from '../../state/ProjectContext.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';
import { GuideArt } from './guideArt.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import './guide.css';

const GOOGLE_NOTICE = 'Google did not finish. Try again, or use a code.';

// The server sends one code a minute and answers the same either way, so a
// press inside that minute must not say that another was sent.
const RESEND_MS = 60_000;

export default function OwnerSignIn() {
  const library = useCloudLibrary();
  const { flushProjectAutosave } = useProject();
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);
  const [email, setEmail] = useState('');
  const [recipient, setRecipient] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(() => (['error', 'not-approved'].includes(studioGoogleSignInOutcome()) ? GOOGLE_NOTICE : ''));
  const sentAt = useRef(0);
  const field = useRef(null);
  const id = useId();
  const coding = Boolean(recipient);

  useEffect(() => { field.current?.focus(); }, [coding, Boolean(methods)]);

  if (!methods && !methodsError) return <main className="screen owner-gate" data-testid="owner-sign-in" data-state="checking" aria-busy="true" />;

  const googleOnly = Boolean(methods?.google && !methods?.email);
  const startGoogle = () => {
    if (!beginStudioGoogleSignIn(flushProjectAutosave, '')) setNotice('This browser could not leave the page. Try a code instead.');
  };

  const send = async (address, { again = false } = {}) => {
    setBusy(true);
    setNotice('');
    try {
      const result = await requestStudioEmailCode(address, '-');
      if (result.ok) { sentAt.current = Date.now(); setRecipient(address); setCode(''); if (again) { setNotice(GUIDE_CODE.sentAgain); field.current?.focus(); } }
      else if (result.reason === 'account-changed') library.savedAccounts.verifyFailed('-');
      else setNotice(result.reason === 'rate-limited' ? 'Wait a moment, then try again.' : 'That did not send. Try again.');
    } catch {
      setNotice('That did not send. Check your connection.');
    } finally { setBusy(false); }
  };

  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!coding) { await send(email.trim()); return; }
    setBusy(true);
    setNotice('');
    try {
      const result = await verifyStudioEmailCode(recipient, code.trim(), '-');
      if (result.ok) await library.retrySession({ expectedUsername: result.username });
      else if (!result.reason || result.reason === 'account-changed') library.savedAccounts.verifyFailed('-');
      else setNotice(result.reason === 'rate-limited' ? 'Too many tries. Wait a moment.' : 'That code did not work. Try again.');
    } catch {
      library.savedAccounts.verifyFailed('-');
    } finally { setBusy(false); }
  };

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
                  <button type="button" className="guide-quiet" disabled={busy} onClick={() => { setRecipient(''); setCode(''); setNotice(''); }}>{GUIDE_CODE.quiet}</button>
                  <button type="button" className="guide-quiet" disabled={busy} data-testid="owner-sign-in-again" onClick={() => {
                    if (Date.now() - sentAt.current < RESEND_MS) setNotice(GUIDE_CODE.tooSoon);
                    else void send(recipient, { again: true });
                  }}>{GUIDE_CODE.again}</button>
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
