// What a stranger sees at the bare address: one centred card saying what this
// is, the one sign-in the Studio already has, and a clear way into the Studio.
import { useEffect } from 'react';

import { PasswordlessSignIn } from '../projects/PasswordlessSignIn.jsx';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';
import { OwnerHelpLine } from './OwnerHelpLine.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './open-your-lights.css';

export function FrontDoorLoading() {
  return (
    <main className="screen open-lights" data-testid="front-door-loading" aria-label="Lightweaver">
      <p className="open-lights-loading" role="status">Lightweaver…</p>
    </main>
  );
}

export default function FrontDoor({ googleOutcome = null, onOpenStudio }) {
  const library = useCloudLibrary();
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);
  const ready = Boolean(methods?.enabled) && (methods.google || methods.email);
  useEffect(() => { document.getElementById('front-door-title')?.focus?.(); }, []);
  return (
    <main className="screen open-lights" data-testid="front-door" aria-label="Lightweaver">
      <section className="open-lights-card">
        <h1 id="front-door-title" tabIndex={-1}>Lightweaver</h1>
        <p>Start designing without signing in. Sign in later to save online.</p>
        <button type="button" className="btn primary" data-testid="front-door-studio" onClick={onOpenStudio}>
          Open the Studio
        </button>
        <p>Sign in to open your saved projects or control your artwork.</p>
        {ready ? (
          <PasswordlessSignIn methods={methods} googleOutcome={googleOutcome} onSignedIn={library.retrySession} />
        ) : methodsError || (methods && !ready) ? (
          <div className="open-lights-retry">
            <p role="alert">Sign-in isn’t available right now.</p>
            <button type="button" className="btn" onClick={() => { retryMethods(); void library.retrySession(); }}>Try again</button>
          </div>
        ) : (
          <p className="open-lights-loading" role="status">Checking sign-in…</p>
        )}
        <OwnerHelpLine />
        <PrivacyHelpLink />
      </section>
    </main>
  );
}
