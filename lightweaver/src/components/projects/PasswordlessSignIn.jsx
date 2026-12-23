import { useEffect, useId, useRef, useState } from 'react';
import { useProject } from '../../state/ProjectContext.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { OwnerHelpLine } from '../pieces/OwnerHelpLine.jsx';
import {
  beginStudioGoogleSignIn, readWorkerAccessOffer, requestStudioEmailCode, requestWorkerAccess, verifyStudioEmailCode,
} from '../../lib/studioPasswordlessClient.js';

const GOOGLE_NOTICES = {
  error: 'Google sign-in didn’t complete. Try again or use an email code.',
  'not-approved': 'That Google account isn’t set up for this Studio. If you’ve requested access, wait for Owner approval or choose another Google account.',
};

export function GoogleMark() {
  return (
    <svg className="studio-sign-in-google-mark" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.83.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

// `variant="dialog"` is the centred sign-in window: it brings its own heading,
// and shows the email box beside Google instead of behind a link.
export function PasswordlessSignIn({ methods, googleOutcome, onSignedIn, beforeSignIn, expectedAccount = '-', onPending, saveProjectId, variant = 'inline', origin = 'projects' }) {
  const inDialog = variant === 'dialog';
  const invitingAdmin = variant === 'give-access';
  const welcome = variant === 'welcome';
  const simplified = welcome || variant === 'saved' || variant === 'inline' || variant === 'another';
  const { saveBeforeStudioReload } = useProject();
  const { savedAccounts } = useCloudLibrary();
  const [email, setEmail] = useState('');
  const [recipient, setRecipient] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState(null);
  const [requestResult, setRequestResult] = useState(() => googleOutcome === 'worker-pending'
    ? { ok: true, pending: true } : null);
  const requestMessage = useRef(null);
  const [notice, setNotice] = useState(() => GOOGLE_NOTICES[googleOutcome] || '');
  // A Google outcome is the first thing the owner needs to read on return.
  const googleNotice = notice && notice === GOOGLE_NOTICES[googleOutcome];
  const workerRequest = variant === 'inline' && origin === 'projects' && !saveProjectId
    && (Boolean(googleNotice && offer) || requestResult?.ok);
  const codeField = useRef(null);
  const emailField = useRef(null);
  const active = useRef(false);
  const baseId = useId();

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!busy) return;
    onPending?.(true);
    return () => onPending?.(false);
  }, [busy, onPending]);

  useEffect(() => {
    if (recipient) codeField.current?.focus();
  }, [recipient]);

  useEffect(() => {
    if (invitingAdmin || !googleNotice || googleOutcome !== 'not-approved' || !methods.google) return;
    let current = true;
    readWorkerAccessOffer().then(value => {
      if (current) setOffer(value);
    }).catch(() => {}); // Keep the existing sign-in help if no offer can be verified.
    return () => { current = false; };
  }, [googleNotice, googleOutcome, methods.google, invitingAdmin]);

  useEffect(() => {
    const message = requestMessage.current;
    if (!welcome || !message) return;
    // The welcome artwork above this form changes height with the viewport.
    // Keep the outcome in view until the person moves on.
    const reading = new AbortController();
    const stop = () => reading.abort();
    for (const event of ['pointerdown', 'wheel', 'keydown', 'focusin']) {
      window.addEventListener(event, stop, { signal: reading.signal, passive: true });
    }
    window.addEventListener('resize', () => {
      const bounds = message.getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > window.innerHeight) message.scrollIntoView({ block: 'center' });
    }, { signal: reading.signal });
    return stop;
  }, [requestResult, welcome]);

  async function askForAccess() {
    if (busy || !offer) return;
    setBusy(true);
    const result = await requestWorkerAccess(offer.offerId).catch(() => ({ ok: false }));
    if (!active.current) return;
    setBusy(false);
    setNotice('');
    setOffer(null);
    setRequestResult(result);
  }

  // Keep the current session only after an explicit choice on a trusted
  // browser. Opening the form or requesting an email code changes nothing.
  async function prepare() {
    try {
      await beforeSignIn();
      return active.current;
    } catch (error) {
      setNotice(error.code === 'account_limit' ? 'Sign out of a saved account before adding another.'
        : error.code === 'unsafe_to_switch' ? error.message
          : 'Couldn’t keep this account signed in. Check your connection and try again.');
      return false;
    }
  }

  async function startGoogle() {
    setRequestResult(null);
    setOffer(null);
    if (beforeSignIn) {
      setBusy(true);
      setNotice('');
      const ready = await prepare();
      setBusy(false);
      if (!ready) return;
    }
    if (!beginStudioGoogleSignIn(saveBeforeStudioReload, saveProjectId, { from: origin, add: Boolean(beforeSignIn) })) {
      setNotice('Download a backup of your project before signing in. This browser couldn’t save your draft.');
    }
  }

  async function sendCode(address) {
    setRequestResult(null);
    setOffer(null);
    setBusy(true);
    setNotice('');
    try {
      const result = await requestStudioEmailCode(address, expectedAccount);
      if (result.ok) {
        setRecipient(address);
        setCode('');
      } else if (result.reason === 'account-changed') savedAccounts.verifyFailed(expectedAccount);
      else {
        setNotice(result.reason === 'rate-limited'
          ? 'Wait a moment before requesting another code.'
          : 'Couldn’t send a sign-in code. Try again.');
      }
    } catch {
      setNotice('Couldn’t send a sign-in code. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!recipient) {
      await sendCode(email.trim());
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      if (beforeSignIn && !(await prepare())) return;
      const result = await verifyStudioEmailCode(recipient, code.trim(), expectedAccount);
      if (result.ok && active.current) await onSignedIn({ expectedUsername: result.username });
      else if (result.reason === 'invalid-code') setNotice('That code didn’t work. Try again or request a new code.');
      else if (result.reason === 'rate-limited') setNotice('Too many attempts. Wait a moment and request a new code.');
      else savedAccounts.verifyFailed(expectedAccount);
    } catch {
      // Verification may have used the code and set a cookie already.
      savedAccounts.verifyFailed(expectedAccount);
    } finally {
      setBusy(false);
    }
  }

  function changeEmail() {
    setRecipient('');
    setCode('');
    setNotice('');
    requestAnimationFrame(() => emailField.current?.focus());
  }

  return (
    <section className={inDialog ? 'studio-sign-in studio-sign-in-dialog' : 'cloud-library-guidance studio-sign-in'}
      aria-label={inDialog ? 'Sign-in options' : undefined} aria-labelledby={inDialog ? undefined : `${baseId}-title`}>
      {!inDialog && <strong id={`${baseId}-title`}>{workerRequest ? 'Worker access'
        : invitingAdmin ? 'Sign in as the Owner to create a Studio Admin link'
        : variant === 'another' ? 'Sign in to another account'
        : saveProjectId ? 'Sign in to save online' : 'Sign in to open your projects on any computer'}</strong>}
      {variant === 'another' && <p>Only on a trusted browser. Anyone using this browser profile can switch between your accounts and see local drafts.</p>}
      {googleNotice && !invitingAdmin && offer ? (
        <>
          <p id={`${baseId}-offer`} role="status"><b>{offer.email}</b> isn’t set up for this Studio. Ask an Owner for permission to edit shared projects.</p>
          <button type="button" className="btn primary" aria-describedby={`${baseId}-offer`} aria-live="polite" disabled={busy} onClick={askForAccess}>
            {busy ? 'Sending request…' : 'Request worker access'}
          </button>
        </>
      ) : googleNotice && (
        <>
          <p className="cloud-account-error" role="alert">{invitingAdmin && googleOutcome === 'not-approved'
            ? 'This Google account isn’t a Studio Owner. Choose your Owner account to create a link.'
            : notice}</p>
          {!invitingAdmin && !welcome && googleOutcome === 'not-approved' && <OwnerHelpLine />}
        </>
      )}
      {requestResult && (requestResult.ok
        ? <p ref={requestMessage} role="status">
            {requestResult.pending ? 'Waiting for Owner approval.' : 'Request sent.'}
            {workerRequest && ' You can draw and save in this browser while you wait.'}
            {' '}Once the Owner approves, sign in with Google again.
          </p>
        : <p ref={requestMessage} className="cloud-account-error" role="alert">{requestResult.reason === 'expired'
          ? 'Continue with Google to verify your email again.'
          : requestResult.reason === 'rate-limited' ? 'Too many requests. Try again later or check with the Studio owner.'
            : 'Couldn’t confirm your request. Check with the Studio owner before trying again.'}</p>
      )}
      {methods.google && !recipient && (
        <button type="button" className={welcome || workerRequest ? 'btn studio-sign-in-google' : 'btn primary studio-sign-in-google'} disabled={busy} onClick={startGoogle}>
          <GoogleMark />Continue with Google
        </button>
      )}
      {inDialog && methods.google && methods.email && !recipient && (
        <div className="studio-sign-in-or" aria-hidden="true"><span>or</span></div>
      )}
      {methods.email && (
        <form onSubmit={submit}>
          {recipient ? (
            <>
              <p role="status">Enter the code if you receive one at <b>{recipient}</b>.</p>
              <p>No code? Check spam and ask the Studio owner to confirm this exact address is active. Wait 60 seconds between requests.</p>
              <label htmlFor={`${baseId}-code`}>Sign-in code</label>
              <div className="studio-sign-in-row">
                <input id={`${baseId}-code`} ref={codeField} className="pm-input" inputMode="numeric"
                  autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} disabled={busy}
                  value={code} onChange={event => setCode(event.target.value)} />
                <button type="submit" className="btn primary" disabled={busy}>Verify code</button>
              </div>
              <div className="studio-sign-in-actions">
                <button type="button" className="btn ghost-sm" onClick={changeEmail} disabled={busy}>Change email</button>
                <button type="button" className="btn ghost-sm" onClick={() => sendCode(recipient)} disabled={busy}>Send a new code</button>
              </div>
            </>
          ) : (
            <>
              {invitingAdmin ? <p>Or use your Owner email for a sign-in code.</p>
                : simplified ? <p id={`${baseId}-help`}>Use your approved staff or artwork email.</p>
                : <p>Only approved email addresses can receive codes. Use the address on the staff list or your artwork account, or ask the Studio owner to add you.</p>}
              <label htmlFor={`${baseId}-email`}>Email address</label>
              <div className="studio-sign-in-row">
                <input id={`${baseId}-email`} ref={emailField} className="pm-input" type="email" autoComplete="email"
                  aria-describedby={simplified ? `${baseId}-help` : undefined}
                  required maxLength={254} disabled={busy} value={email} onChange={event => setEmail(event.target.value)} />
                <button type="submit" className={methods.google || welcome ? 'btn' : 'btn primary'} disabled={busy}>Email me a code</button>
              </div>
            </>
          )}
        </form>
      )}
      {notice && !googleNotice && <p className="cloud-account-error" role="alert">{notice}</p>}
      {variant === 'inline' && !recipient && !workerRequest && <p>This computer stays signed in while you use it.</p>}
    </section>
  );
}
