import { useEffect, useState } from 'react';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { PasswordlessSignIn } from './PasswordlessSignIn.jsx';
import './saved-studio-accounts.css';

const roles = { owner: 'Owner', worker: 'Worker', customer: 'Art Owner' };

function failure(error) {
  if (error?.code === 'unsafe_to_switch') return error.message;
  if (error?.code === 'account_unavailable' && error.status === 401) return 'That sign-in expired. Sign in again to use that account.';
  if (error?.code === 'account_limit') return 'Sign out of a saved account before adding another.';
  return 'Couldn’t confirm the change. Check the accounts on this browser before trying again.';
}

// Render only when the person intentionally opens Account or the sign-in
// dialog. Startup and the project picker never need the list of other people.
export function SavedStudioAccounts({ methods, googleOutcome, onPending, origin = 'account' }) {
  const { session, savedAccounts, logout } = useCloudLibrary();
  const signedIn = session.status === 'authenticated';
  const [list, setList] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [adding, setAdding] = useState(Boolean(signedIn && googleOutcome && googleOutcome !== 'success'));
  const [returnMessage, setReturnMessage] = useState(googleOutcome);
  const [changing, setChanging] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const busy = changing || authorizing;
  useEffect(() => {
    if (!busy) return;
    onPending?.(true);
    return () => onPending?.(false);
  }, [busy, onPending]);
  const [notice, setNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const canAdd = Boolean(methods?.google || methods?.email);
  const available = Boolean(savedAccounts && methods?.enabled
    && (signedIn ? session.username : session.status === 'unauthenticated') && session.error?.code !== 'account_changed');
  const read = savedAccounts?.list;
  useEffect(() => {
    if (!available) return;
    let current = true;
    setLoadFailed(false);
    read().then(value => {
      if (current) setList(value);
    }).catch(error => {
      if (!current) return;
      setList(null);
      // An older server can still handle ordinary sign-in.
      setLoadFailed(error.status !== 404 && error.status !== 405);
    });
    return () => { current = false; };
  }, [available, read, refresh, session.username]);

  async function change(action) {
    setChanging(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice(failure(error));
    } finally {
      setChanging(false);
      setRefresh(value => value + 1);
    }
  }

  if (!available) return null;
  if (loadFailed) return (
    <div className="saved-accounts-actions">
      <span role="status">Couldn’t check saved accounts.</span>
      <button className="btn ghost-sm" type="button" onClick={() => setRefresh(value => value + 1)}>Try again</button>
    </div>
  );
  if (!list || (!signedIn && !list.accounts.length && !notice)) return null;
  const { accounts, limit } = list;
  const full = accounts.length >= limit;
  const showSignIn = signedIn && canAdd && !full && adding;
  return (
    <section className="saved-accounts" aria-label="Accounts on this browser" aria-busy={busy}
      data-adding={showSignIn || undefined}>
      {!showSignIn && accounts.length > 0 && (
        <>
          <strong>Switch account</strong>
          {accounts.map(account => {
            const name = account.displayName;
            const ambiguous = name === session.displayName || accounts.some(item => item.username !== account.username && item.displayName === name);
            const label = ambiguous ? name + ' @' + account.username : name;
            return (
              <div className="saved-account" key={account.username}>
                <button className="saved-account-switch" type="button" disabled={busy} aria-label={'Switch to ' + label}
                  onClick={() => change(() => savedAccounts.activate(account.username))}>
                  <span className="saved-account-name">
                    <strong>{name}</strong>
                    <span>{roles[account.role]}{ambiguous && ' · @' + account.username}</span>
                  </span>
                  <span className="saved-account-action" aria-hidden="true">Switch</span>
                </button>
                <button className="btn ghost-sm" type="button" disabled={busy} aria-label={'Remove ' + label + ' from this browser'}
                  onClick={() => {
                    if (window.confirm('Sign out of ' + label + ' on this browser? Their account and projects will stay online.')) {
                      void change(() => savedAccounts.forget(account.username));
                    }
                  }}>Remove</button>
              </div>
            );
          })}
        </>
      )}
      {notice && <p role="alert" className="cloud-account-error">{notice}</p>}
      <div className="saved-accounts-actions">
        {signedIn && canAdd && !full && (
          <button type="button" className="btn" disabled={busy} aria-expanded={adding} onClick={() => {
            setReturnMessage(null);
            setAdding(value => !value);
          }}>
            {adding ? 'Cancel' : 'Use another account'}
          </button>
        )}
        {signedIn && canAdd && full && <span>Remove a saved sign-in to add another.</span>}
        {!showSignIn && accounts.length > 0 && (
          <button type="button" className="btn ghost-sm" disabled={busy} onClick={() => {
            if (!window.confirm('Sign out of every Lightweaver account on this browser? Local drafts will stay here.')) return;
            void change(async () => {
              const result = await logout({ all: true });
              if (!result.ok) throw result.error;
            });
          }}>End all sessions here</button>
        )}
      </div>
      {showSignIn && (
        <PasswordlessSignIn methods={methods} variant="another" origin={origin} googleOutcome={returnMessage} onPending={setAuthorizing}
          beforeSignIn={savedAccounts.remember} expectedAccount={session.username} onSignedIn={savedAccounts.afterSignIn} />
      )}
    </section>
  );
}
