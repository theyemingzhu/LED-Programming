import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { AccountAccessPanel } from '../projects/AccountAccessPanel.jsx';
import './home-pages.css';

// People and access: who may open this library, and as what. Owners only.
export function HomePeoplePage({ googleOutcome, methods, methodsError, retryMethods }) {
  const library = useCloudLibrary();
  const owner = library.session.status === 'authenticated' && library.session.role === 'owner';
  if (!owner) {
    return (
      <section className="home-page" data-testid="home-people-page">
        <p>Only an owner can manage people and access.</p>
      </section>
    );
  }
  return (
    <section className="home-page home-account" data-testid="home-people-page">
      <p>Add people, give them a role, and remove access when it is no longer needed.</p>
      <AccountAccessPanel googleOutcome={googleOutcome} methods={methods} methodsError={methodsError}
        retryMethods={retryMethods} part="admin" />
    </section>
  );
}
