import { useSyncExternalStore } from 'react';
import { cardIdAtHand, getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { projectAccountLabel } from '../../lib/projectAccountLabel.js';
import { studioRoleLabel } from '../../lib/studioAccess.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { requestSignIn } from '../projects/SignInDialog.jsx';

export function connectedCardOf(cardLink) {
  if (!isCardLinkConnected(cardLink)) return null;
  const id = String(cardLink?.card?.id || cardLink?.readiness?.cardId || '');
  const named = cardLink?.readiness?.cardNameSupported === true ? String(cardLink.readiness.cardName || '').trim() : '';
  return { id, label: cardDisplayName(id, undefined, { cardName: named }) || String(cardLink?.card?.hostname || cardLink?.host || 'Card') };
}

export function useOnline() {
  return useSyncExternalStore(
    listener => {
      window.addEventListener('online', listener);
      window.addEventListener('offline', listener);
      return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
      };
    },
    () => navigator.onLine !== false,
    () => true,
  );
}

// The quiet corner, like "Connected" in a design app: who is signed in,
// whether the network is there, and which card is on the line.
export function HomeStatus({ onOpenCards, showSignIn = true, compactName = false }) {
  const library = useCloudLibrary();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const online = useOnline();
  const blankId = cardIdAtHand(cardLink);
  const card = connectedCardOf(cardLink) || (blankId ? { id: blankId, label: `${blankId}, nothing on it yet` } : null);
  const { session } = library;
  const signedIn = session.status === 'authenticated';
  const role = studioRoleLabel(session);
  const libraryUnavailable = signedIn && session.projectListUnavailable;
  const syncLabel = signedIn && !libraryUnavailable && library.activeRemoteProject ? library.syncState?.label : '';
  const networkLabel = signedIn
    ? (!online ? 'Offline' : libraryUnavailable ? 'Library unavailable' : 'Online')
    : (online ? 'Browser online' : 'Browser offline');

  return (
    <div className="home-status" data-testid="home-status">
      <p className="home-status-line" data-kind="account">
        {signedIn ? (
          <>
            <span className="home-status-dot is-on" aria-hidden="true" />
            <span className="home-status-text">{(compactName && session.displayName) || projectAccountLabel(session) || 'Signed in'}{role ? ` · ${role}` : ''}</span>
          </>
        ) : library.sessionCheckFailed || session.status === 'loading' ? (
          <>
            <span className={`home-status-dot${library.sessionCheckFailed ? ' is-warning' : ''}`} aria-hidden="true" />
            {showSignIn && library.sessionCheckFailed ? (
              <button type="button" className="home-status-link" onClick={() => void library.retrySession()}>Check sign-in again</button>
            ) : (
              <span className="home-status-text">{library.sessionCheckFailed ? 'Sign-in unverified' : 'Checking sign-in…'}</span>
            )}
          </>
        ) : (
          <>
            <span className="home-status-dot" aria-hidden="true" />
            <span className="home-status-text">Not signed in</span>
            {showSignIn && <button type="button" className="home-status-link" onClick={() => requestSignIn('projects')}>Sign in</button>}
          </>
        )}
      </p>
      <p className="home-status-line" data-kind="network">
        <span className={`home-status-dot${online && !libraryUnavailable ? ' is-on' : ''}`} aria-hidden="true" />
        <span className="home-status-text">{networkLabel}{syncLabel ? ` · ${syncLabel}` : ''}</span>
      </p>
      <p className="home-status-line" data-kind="card">
        <span className={`home-status-dot${card ? ' is-on' : ''}`} aria-hidden="true" />
        <button type="button" className="home-status-link is-plain" onClick={onOpenCards}>
          {card ? card.label : 'No card connected'}
        </button>
      </p>
    </div>
  );
}
