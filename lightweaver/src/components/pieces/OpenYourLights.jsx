// What a signed-out owner sees at the door link (#screen=pieces&plate=AR-...).
// One card, the one sign-in the Studio already has, and a quiet way out for
// makers. The hash is never touched here: it is what carries the person to
// Your pieces once they are signed in.
import { useEffect } from 'react';

import { PasswordlessSignIn } from '../projects/PasswordlessSignIn.jsx';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';
import { OwnerHelpLine } from './OwnerHelpLine.jsx';
import { PrivacyHelpLink } from './PrivacyHelpLink.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './open-your-lights.css';

export function OpenYourLightsLoading() {
  return (
    <main className="screen open-lights" data-testid="open-lights-loading" aria-label="Open your lights">
      <p className="open-lights-loading" role="status">Opening your lights…</p>
    </main>
  );
}

export default function OpenYourLights({ googleOutcome = null, onOpenStudio }) {
  const library = useCloudLibrary();
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);
  const ready = Boolean(methods?.enabled) && (methods.google || methods.email);
  useEffect(() => { document.getElementById('open-lights-title')?.focus?.(); }, []);
  return (
    <main className="screen open-lights" data-testid="open-lights" aria-label="Open your lights">
      <section className="open-lights-card">
        <h1 id="open-lights-title" tabIndex={-1}>Open your lights</h1>
        <p>Sign in with the account your piece is registered to.</p>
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
        <button type="button" className="open-lights-maker" data-testid="open-lights-maker" onClick={onOpenStudio}>
          I make pieces: open the Studio
        </button>
        <PrivacyHelpLink />
      </section>
    </main>
  );
}
