// What a stranger sees at the bare address: one centred card saying what this
// is, the one sign-in the Studio already has, and a clear way into the Studio.
import { useEffect, useState } from 'react';

import { PasswordlessSignIn } from '../projects/PasswordlessSignIn.jsx';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';
import { OwnerHelpLine } from './OwnerHelpLine.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './open-your-lights.css';

export default function FrontDoor({ googleOutcome = null, onOpenStudio }) {
  const library = useCloudLibrary();
  const [opening, setOpening] = useState(false);
  const checkingAccount = library.session.status === 'loading' && !library.session.signedOutConfirmed;
  const sessionFailed = library.session.status === 'error' || library.session.error?.code === 'account_changed';
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);
  const ready = Boolean(methods?.enabled) && (methods.google || methods.email);
  useEffect(() => { document.getElementById('front-door-title')?.focus?.(); }, []);
  // Keep one early click. If an existing account answers, the parent routes
  // the owner directly to their pieces instead of mounting a temporary editor.
  useEffect(() => {
    if (opening && !checkingAccount) onOpenStudio();
  }, [opening, checkingAccount, onOpenStudio]);
  return (
    <main className="screen open-lights" data-testid="front-door" aria-label="Lightweaver">
      <section className="open-lights-card">
        <h1 id="front-door-title" tabIndex={-1}>Lightweaver</h1>
        <p>Connect a card or design without signing in.</p>
        <button type="button" className="btn primary" data-testid="front-door-studio" disabled={opening}
          onClick={() => checkingAccount ? setOpening(true) : onOpenStudio()}>
          {opening ? 'Opening Studio…' : 'Open the Studio'}
        </button>
        <p className="open-lights-account">Sign in to save online or control your artwork.</p>
        {checkingAccount ? (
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
        <div className="open-lights-help">
          <OwnerHelpLine />
          <PrivacyHelpLink />
        </div>
      </section>
    </main>
  );
}
