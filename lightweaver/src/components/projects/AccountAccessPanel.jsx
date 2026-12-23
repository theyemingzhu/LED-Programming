import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { accountRole, studioRoleLabel } from '../../lib/studioAccess.js';
import { assignmentOptions, onlineProjectLabels } from '../../lib/onlineProjectLabels.js';
import { withHomePage } from '../../lib/homeRoute.js';
import { ONLINE_STUDIO_URL } from '../../lib/runtimeMode.js';
import { PasswordlessSignIn } from './PasswordlessSignIn.jsx';
import { SavedStudioAccounts } from './SavedStudioAccounts.jsx';
import { StudioAccessLinks } from './StudioAccessLinks.jsx';

function messageFor(error, fallback) {
  if (error?.code === 'last_owner_required') return 'At least one active owner is required.';
  return error?.message || fallback;
}

function PasswordChange({ library, onCancel, onDone }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setNotice('');
    const length = [...password].length;
    if (length < 12 || length > 256) {
      setNotice('Password must be 12–256 characters.');
      return;
    }
    if (password !== confirmation) {
      setNotice('Passwords do not match.');
      return;
    }
    setBusy(true);
    const result = await library.changePassword(password);
    setBusy(false);
    if (!result.ok) setNotice(messageFor(result.error, 'Password could not be changed.'));
    else {
      setPassword('');
      setConfirmation('');
      onDone?.();
    }
  };

  return (
    <form className="cloud-account-form cloud-library-guidance" onSubmit={submit}>
      <strong>Choose a new password</strong>
      <p>Replace your temporary password before opening the online library.</p>
      <label htmlFor="cloud-new-password">New password</label>
      <input id="cloud-new-password" className="pm-input" type="password" autoComplete="new-password" minLength={12} maxLength={256} value={password} onChange={event => setPassword(event.target.value)} />
      <label htmlFor="cloud-confirm-password">Confirm new password</label>
      <input id="cloud-confirm-password" className="pm-input" type="password" autoComplete="new-password" minLength={12} maxLength={256} value={confirmation} onChange={event => setConfirmation(event.target.value)} />
      <div className="set-actions">
        {onCancel && <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>}
        <button type="submit" className="btn primary" disabled={busy}>Change password</button>
      </div>
      {notice && <p className="cloud-account-error" role="alert">{notice}</p>}
    </form>
  );
}

// The places and single artworks one customer may see. Same shape as the
// project assignments beside it: what is allowed, a remove button, one select to add.
function ArtworkAccess({ library, account }) {
  const [grants, setGrants] = useState([]);
  const [pick, setPick] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const accountId = account.id;

  const load = async () => {
    const result = await library.listArtworkAccess(accountId);
    if (result.ok) setGrants(result.value);
  };
  useEffect(() => { void load(); }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const placeName = id => library.places.find(place => place.id === id)?.name || 'A place';
  const artworkName = id => library.artworks.find(artwork => artwork.id === id)?.name || 'An artwork';
  const labelOf = grant => (grant.placeId ? `${placeName(grant.placeId)} (place)` : artworkName(grant.artworkId));
  const heldPlaces = new Set(grants.map(grant => grant.placeId).filter(Boolean));
  const heldArtworks = new Set(grants.map(grant => grant.artworkId).filter(Boolean));
  const freePlaces = library.places.filter(place => !heldPlaces.has(place.id));
  const freeArtworks = library.artworks.filter(artwork => !heldArtworks.has(artwork.id));
  if (!grants.length && !freePlaces.length && !freeArtworks.length) return null;

  const change = async action => {
    setBusy(true);
    setNotice('');
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setNotice(messageFor(result.error, 'The access could not be changed.'));
      return;
    }
    await load();
  };

  const add = () => {
    const [kind, id] = pick.split(':');
    if (!id) return;
    setPick('');
    void change(() => library.addArtworkAccess(accountId, kind === 'place' ? { placeId: id } : { artworkId: id }));
  };

  return (
    <div className="cloud-assignments cloud-artwork-access" data-testid="artwork-access">
      <strong>Artwork access</strong>
      {grants.map(grant => (
        <span key={grant.id}>{labelOf(grant)}
          <button type="button" className="btn ghost-sm" disabled={busy}
            aria-label={`Remove access to ${labelOf(grant)} for ${account.username || account.displayName}`}
            onClick={() => change(() => library.removeArtworkAccess(accountId, grant.id))}>Remove</button>
        </span>
      ))}
      {account.status === 'active' && (freePlaces.length > 0 || freeArtworks.length > 0) && (
        <div className="cloud-assignment-create">
          <select className="pm-input" aria-label={`Artwork access for ${account.username || account.displayName}`} value={pick} onChange={event => setPick(event.target.value)}>
            <option value="">Add access…</option>
            {freePlaces.length > 0 && <optgroup label="Places">{freePlaces.map(place => <option key={place.id} value={`place:${place.id}`}>{place.name}</option>)}</optgroup>}
            {freeArtworks.length > 0 && <optgroup label="Artworks">{freeArtworks.map(artwork => <option key={artwork.id} value={`artwork:${artwork.id}`}>{artwork.name}</option>)}</optgroup>}
          </select>
          <button type="button" className="btn ghost-sm" disabled={!pick || busy} onClick={add}>Add</button>
        </div>
      )}
      {notice && <p className="cloud-library-notice" role="alert">{notice}</p>}
    </div>
  );
}

const EMPTY_ACCOUNT = { username: '', email: '', displayName: '', role: 'worker', temporaryPassword: '' };

// Only the verified email has access. Never share this browser's current URL,
// which may include another project's route or a private sign-in callback.
const WORKER_SIGN_IN = new URL(withHomePage('#screen=layout', 'online'), ONLINE_STUDIO_URL).href;

function WorkerSignInLink({ email }) {
  const [result, setResult] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(WORKER_SIGN_IN);
      setResult('copied');
    } catch {
      setResult('manual');
    }
  };
  return (
    <span className="studio-worker-link">
      <span>
        <strong>{email} · Worker · active</strong>
        <span>{result === 'copied' ? 'Link copied. ' : ''}Send them the link to sign in with this email.</span>
      </span>
      {result === 'manual' ? (
        <label>Copy this sign-in link
          <input className="pm-input" readOnly value={WORKER_SIGN_IN} onFocus={event => event.target.select()} />
        </label>
      ) : (
        <button type="button" className="btn" onClick={copy}>Copy sign-in link</button>
      )}
    </span>
  );
}

const ROLE_HELP = {
  worker: 'Workers can edit shared library projects.',
  customer: 'Art Owners see only their assigned projects and permitted artworks.',
  admin: 'Studio Admin manages all Studio projects, draft reviews, artwork setup and operations. Only Owners can manage accounts, grant access or ownership, or change credentials.',
  owner: 'Owners have full access to all Studio work, accounts and permissions.',
};

function accountName(account) {
  return account.email || `@${account.username}`;
}

function confirmAccess(name, role) {
  if (role === 'admin') return window.confirm(`Give ${name} Studio Admin access?\n\n${ROLE_HELP.admin}`);
  if (role !== 'owner') return true;
  return window.confirm(`Give ${name} full Owner access?\n\nOwners can manage all Studio accounts and projects. Check the address before continuing.`);
}

function OwnerAccounts({ library, passwordless = false, expanded = false }) {
  const roleHelpId = useId();
  const [visit, setVisit] = useState(passwordless ? 0 : 1);
  const [filter, setFilter] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [requests, setRequests] = useState(null);
  const [requestsFailed, setRequestsFailed] = useState(false);
  const [assignments, setAssignments] = useState({});
  const [form, setForm] = useState(EMPTY_ACCOUNT);
  const [resetPasswords, setResetPasswords] = useState({});
  const [assignmentProjects, setAssignmentProjects] = useState({});
  const projectLabels = useMemo(() => onlineProjectLabels([
    ...library.activeProjects, ...(library.archivedProjects || []),
    // An assignment names an official project. Its draft has a different ID and version.
    ...Object.values(assignments).flatMap(rows => (rows || []).map(row => ({
      id: row.projectId, title: row.project.officialTitle,
    }))),
  ]), [library.activeProjects, library.archivedProjects, assignments]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('read');
  const [pendingCheck, setPendingCheck] = useState(null);
  const [readFailed, setReadFailed] = useState(false);
  const readNumber = useRef(0);
  const locked = Boolean(busy || pendingCheck || readFailed);
  const addingWorker = passwordless && form.role === 'worker';

  const unconfirmedDecision = (check, refreshed = false) => {
    setPendingCheck(refreshed ? null : check);
    setNotice(`Studio could not confirm the decision for ${check.email}. ${refreshed
      ? 'Check the current accounts and requests before making another change.'
      : 'Refresh accounts before trying again.'}`);
  };

  const load = async (expected = null, success = '', rechecking = false) => {
    const read = ++readNumber.current;
    // Ordinary account management can proceed even if requests are slow.
    setRequests(null);
    const pending = library.listAccessRequests().then(response => {
      if (read === readNumber.current) {
        setRequests(response.ok ? response.value : []);
        setRequestsFailed(!response.ok);
      }
      return response;
    });
    const result = await library.listAccounts();
    if (read !== readNumber.current) return;
    setReadFailed(!result.ok);
    if (result.ok) {
      setAccounts(result.value);
      // Assignment details do not hold up confirmation of an account change.
      void Promise.all(result.value.map(async account => {
        const assigned = await library.listAssignments(account.id);
        return [account.id, assigned.ok ? assigned.value : null];
      })).then(entries => {
        if (read === readNumber.current) setAssignments(Object.fromEntries(entries));
      });
    }
    if (expected?.decision) {
      const list = await pending;
      if (read !== readNumber.current) return;
      const current = list.ok && result.ok;
      const declined = expected.decision === 'decline';
      const verified = expected.acknowledged && current && !list.value.some(item => item.id === expected.id)
        && (declined || result.value.some(row => typeof row.email === 'string' && row.email.toLowerCase() === expected.email.toLowerCase()
          && accountRole(row) === 'worker' && row.status === 'active'));
      if (verified) {
        setPendingCheck(null);
        setNotice(declined ? `Declined ${expected.email}.` : <WorkerSignInLink email={expected.email} />);
      } else {
        unconfirmedDecision(expected, rechecking && current);
      }
    } else if (expected) {
      const row = result.ok && result.value.find(item => item.id === expected.id);
      if (!row || accountRole(row) !== expected.role || row.status !== expected.status
        || accountName(row).toLowerCase() !== accountName(expected).toLowerCase()) {
        const freshList = rechecking && result.ok;
        setPendingCheck(freshList ? null : expected);
        setNotice(`Studio could not verify the change for ${accountName(expected)}. ${freshList
          ? 'Check the current list before making another change.'
          : 'Refresh accounts before trying again.'}`);
      } else {
        setPendingCheck(null);
        setNotice(expected.invite && row.email
          ? <WorkerSignInLink email={row.email} />
          : `${accountName(row)} · ${studioRoleLabel(row)} · ${row.status}`);
      }
    } else {
      setNotice(result.ok ? success : messageFor(result.error, 'Accounts could not be loaded.'));
    }
    setBusy('');
  };

  useEffect(() => {
    if (!visit) return;
    void load();
    return () => { readNumber.current += 1; };
  }, [visit]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (request, decision) => {
    if (locked || requestsFailed) return;
    const read = ++readNumber.current;
    setBusy(decision);
    setNotice('');
    const result = await library.decideAccessRequest(request.id, decision);
    if (read !== readNumber.current) return;
    setFilter('');
    const check = { ...request, decision, acknowledged: result.ok };
    if (result.reason === 'stale-session') {
      // A rejected switch can leave this Owner mounted with an obsolete reply.
      unconfirmedDecision(check);
      setBusy('');
      return;
    }
    await load(check);
  };

  const run = async (key, action, success, check) => {
    if (locked) return false;
    setBusy(key);
    setNotice('');
    const result = await action();
    if (!result.ok) {
      if (result.error?.code === 'email_taken') {
        setFilter('');
        await load(null, 'That email already has an account. Check its role in All accounts.');
      } else if (result.reason === 'stale-session' || ['network_error', 'invalid_response'].includes(result.error?.code)
        || result.error?.status >= 500) {
        setReadFailed(true);
        setFilter('');
        setBusy('');
        setNotice('Studio could not confirm the change. Refresh accounts before trying again.');
      } else {
        setNotice(messageFor(result.error, 'The account action could not be completed.'));
        setBusy('');
      }
      return false;
    }
    await load(check?.(result.value), success);
    return true;
  };

  const create = async event => {
    event.preventDefault();
    if (locked) return;
    const { username, displayName, role, temporaryPassword } = form;
    const email = form.email.trim();
    if (!confirmAccess(email || `@${username}`, role)) return;
    // Match the default name used when an Owner approves a worker request.
    const name = addingWorker && !displayName.trim() ? email.split('@')[0].slice(0, 80) : displayName;
    const input = passwordless ? { email, displayName: name, role } : { username, displayName, role, temporaryPassword };
    const succeeded = await run('create', () => library.createAccount(input),
      `Created @${username}.`, passwordless || role === 'admin' ? account => ({ id: account.id, username, email, role, status: 'active', invite: addingWorker }) : null);
    if (succeeded) {
      setForm({ ...EMPTY_ACCOUNT, role: role === 'customer' ? role : 'worker' });
      if (filter && filter !== role) setFilter('');
    }
  };

  const changeRole = async (account, role) => {
    if (locked || role === accountRole(account) || !confirmAccess(accountName(account), role)) return;
    const succeeded = await run(`role-${account.id}`, () => library.setAccountRole(account.id, role),
      '', () => ({ ...account, role }));
    if (succeeded && filter && filter !== role) setFilter('');
  };

  const changeStatus = account => {
    const status = account.status === 'active' ? 'disabled' : 'active';
    if (status === 'active' && !confirmAccess(accountName(account), accountRole(account))) return;
    void run(`status-${account.id}`, () => library.setAccountStatus(account.id, status),
      '', () => ({ ...account, role: accountRole(account), status }));
  };

  const reset = async account => {
    const password = resetPasswords[account.id] || '';
    const succeeded = await run(`reset-${account.id}`, () => library.resetAccountPassword(account.id, password), `Reset @${account.username}’s password.`);
    if (succeeded) setResetPasswords(current => ({ ...current, [account.id]: '' }));
  };

  const assign = async account => {
    if (locked || !assignments[account.id] || account.role !== 'customer' || account.status !== 'active') return;
    const { selectedId } = assignmentOptions(library.activeProjects, assignments[account.id], assignmentProjects[account.id]);
    if (!selectedId) return;
    const succeeded = await run(`assign-${account.id}`, () => library.assignProject(account.id, selectedId),
      `Assigned a draft of “${projectLabels.get(selectedId)}” to @${account.username}.`);
    if (succeeded) setAssignmentProjects(current => ({ ...current, [account.id]: '' }));
  };

  const needsRefresh = Boolean(pendingCheck || readFailed || requestsFailed);
  const refresh = !busy && requests && (
    <button type="button" className={needsRefresh ? 'btn' : 'btn ghost-sm studio-account-refresh'}
      aria-label="Refresh accounts and worker requests"
      onClick={() => { setBusy('read'); void load(pendingCheck, '', true); }}>
      {needsRefresh ? 'Refresh accounts' : 'Refresh'}
    </button>
  );
  const feedback = (
    <>
      {notice && <p className="cloud-library-notice" role="status">{notice}</p>}
      {requestsFailed && !pendingCheck && <p role="alert">Worker requests couldn’t be loaded.</p>}
      {needsRefresh && refresh}
    </>
  );

  return (
    // Managing who can sign in is occasional owner work, so it stays folded
    // under the library instead of filling the panel every time it opens.
    <details className="cloud-account-admin" open={!passwordless}
      onToggle={event => {
        if (!event.currentTarget.open || (visit && locked)) return;
        setBusy('read');
        setVisit(current => current + 1);
      }}>
      <summary>
        <h4 id="cloud-account-admin-title">Manage accounts</h4>
        <span className="cloud-account-admin-count">{accounts.length ? `${accounts.length} account${accounts.length === 1 ? '' : 's'}` : ''}</span>
      </summary>
      {requests?.length > 0 && (
        <div className="studio-worker-requests">
          <strong>Worker requests</strong>
          <p>Check the email before approving. Workers can edit every shared project.</p>
          {requests.map(request => (
            <div className="studio-worker-request" role="group" aria-label={request.email} key={request.id}>
              <strong>{request.email}</strong>
              <button type="button" className="btn" disabled={locked} onClick={() => decide(request, 'approve')}>Approve as Worker</button>
              <button type="button" className="btn ghost-sm" disabled={locked} onClick={() => decide(request, 'decline')}>Decline</button>
            </div>
          ))}
        </div>
      )}
      {!expanded && !needsRefresh && refresh}
      {expanded && (
        <>
          <div className="home-account-filters" role="group" aria-label="Filter accounts">
            {[['', 'All accounts'], ['worker', 'Workers'], ['customer', 'Art Owners']].map(([role, label]) => (
              <button key={role} type="button" className="btn" aria-pressed={filter === role} disabled={Boolean(busy)}
                onClick={() => {
                  setFilter(role);
                  if (role) setForm(current => ({ ...current, role }));
                }}>{label}</button>
            ))}
            {!needsRefresh && refresh}
          </div>
          <h3>{addingWorker ? 'Preapprove a worker' : 'Create account'}</h3>
        </>
      )}
      <p id={roleHelpId} aria-live="polite">{addingWorker
        ? 'Use their exact sign-in email. They can edit every shared project as soon as they sign in.'
        : ROLE_HELP[form.role] + (passwordless && expanded ? ' Use the exact email they’ll sign in with.' : '')}</p>
      <form className={`cloud-account-create${passwordless ? ' is-passwordless' : ''}`} onSubmit={create}>
        <div className="cloud-field">
          <span aria-hidden="true">{passwordless ? 'Email address' : 'Username'}</span>
          {passwordless
          ? <input className="pm-input" aria-label="New account email" type="email" disabled={busy === 'create'} required maxLength={254}
            value={form.email} onChange={event => setForm(current => ({ ...current, email: event.target.value }))} />
          : <input className="pm-input" aria-label="New account username" required minLength={3} maxLength={64}
            value={form.username} onChange={event => setForm(current => ({ ...current, username: event.target.value }))} />}
        </div>
        <div className="cloud-field">
          <span aria-hidden="true">{addingWorker ? 'Name (optional)' : 'Display name'}</span>
          <input className="pm-input" aria-label="New account display name" disabled={busy === 'create'} required={!addingWorker} maxLength={80} value={form.displayName} onChange={event => setForm(current => ({ ...current, displayName: event.target.value }))} />
        </div>
        <div className="cloud-field">
          <span aria-hidden="true">Role</span>
          <select className="pm-input" aria-label="New account role" aria-describedby={roleHelpId} disabled={busy === 'create'} value={form.role} onChange={event => setForm(current => ({ ...current, role: event.target.value }))}>
            <option value="worker">Worker</option>
            <option value="customer">Art Owner</option>
            <option value="admin">Studio Admin</option>
            {passwordless && <option value="owner">Owner</option>}
          </select>
        </div>
        {!passwordless && <div className="cloud-field">
          <span aria-hidden="true">Temporary password</span>
          <input className="pm-input" aria-label="Temporary password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={form.temporaryPassword} onChange={event => setForm(current => ({ ...current, temporaryPassword: event.target.value }))} />
        </div>}
        <button type="submit" className="btn primary" disabled={locked}>{passwordless ? 'Add account' : 'Create account'}</button>
      </form>
      {feedback}
      <div className="cloud-account-table-wrap">
        <table className="cloud-account-table">
          <thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Access</th></tr></thead>
          <tbody>{accounts.filter(account => !filter || accountRole(account) === filter).map(account => {
            const isSelf = account.username === library.session.username;
            const accountAssignments = assignments[account.id] || [];
            const { available, selectedId } = assignmentOptions(library.activeProjects, accountAssignments, assignmentProjects[account.id]);
            return (
              <tr key={account.id} data-testid="account-row">
                <td><strong>{account.displayName}</strong><span>{passwordless && account.email ? account.email : `@${account.username}`}</span>{account.fromStaffList && <span className="cloud-account-staff-note">From the staff list</span>}</td>
                <td>
                  <select className="pm-input" aria-label={`Role for ${account.username}`} disabled={isSelf || locked} value={accountRole(account)} onChange={event => changeRole(account, event.target.value)}>
                    <option value="owner">Owner</option><option value="admin">Studio Admin</option><option value="worker">Worker</option><option value="customer">Art Owner</option>
                  </select>
                </td>
                <td><span className={`cloud-account-status is-${account.status}`}>{account.status}</span></td>
                <td>
                  <div className="cloud-account-actions">
                    {!passwordless && (isSelf ? <span>Use Change Password for your own account.</span> : <>
                      <input className="pm-input" aria-label={`Reset password for ${account.username}`} type="password" autoComplete="new-password" minLength={12} maxLength={256} placeholder="New temporary password" value={resetPasswords[account.id] || ''} onChange={event => setResetPasswords(current => ({ ...current, [account.id]: event.target.value }))} />
                      <button type="button" className="btn ghost-sm" disabled={(resetPasswords[account.id] || '').length < 12 || busy === `reset-${account.id}`} onClick={() => reset(account)}>Reset password</button>
                    </>)}
                    <button type="button" className="btn ghost-sm" disabled={isSelf || locked} onClick={() => changeStatus(account)}>{account.status === 'active' ? 'Disable' : 'Enable'}</button>
                    {account.fromStaffList && <p className="cloud-account-staff-note" data-testid="staff-list-removal-note">To remove this person, take them off the staff list. Disabling here only pauses this sign-in.</p>}
                    {(account.role === 'customer' || accountAssignments.length > 0) && (
                      <div className="cloud-assignments">
                        {accountAssignments.map(({ projectId }) => {
                          const label = projectLabels.get(projectId);
                          return <span key={projectId}>{label}
                            <button type="button" className="btn ghost-sm" disabled={locked}
                              aria-label={`Unassign ${label} from ${account.username}`}
                              onClick={() => run(`unassign-${account.id}-${projectId}`, () => library.unassignProject(account.id, projectId), `Unassigned ${label}.`)}>Unassign</button>
                          </span>;
                        })}
                        {assignments[account.id] === null && <span role="status">Refresh accounts to check project assignments.</span>}
                        {account.role === 'customer' && account.status === 'active' && assignments[account.id] && available.length > 0 && (
                          <div className="cloud-assignment-create">
                            <select className="pm-input" aria-label={`Project for ${account.username}`} disabled={locked} value={selectedId}
                              onChange={event => setAssignmentProjects(current => ({ ...current, [account.id]: event.target.value }))}>
                              <option value="">Assign project…</option>
                              {available.map(project => <option value={project.id} key={project.id}>{projectLabels.get(project.id)}</option>)}
                            </select>
                            <button type="button" className="btn ghost-sm" disabled={locked || !selectedId} onClick={() => assign(account)}>Assign</button>
                          </div>
                        )}
                      </div>
                    )}
                    {account.role === 'customer' && <ArtworkAccess library={library} account={account} />}
                  </div>
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </details>
  );
}

export function AccountAccessPanel({ googleOutcome, methods, methodsError, retryMethods, saveProjectId, part = 'all', invitingAdmin = false }) {
  const library = useCloudLibrary();
  const [login, setLogin] = useState({ username: '', password: '' });
  const [bootstrap, setBootstrap] = useState({ username: '', displayName: '', temporaryPassword: '' });
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [accountPending, setAccountPending] = useState(false);
  const authenticated = library.session.status === 'authenticated';
  const sessionBoundary = `${library.session.status}:${library.session.username || library.session.email || ''}:${accountRole(library.session) || ''}:${library.session.mustChangePassword ? 'forced' : 'ready'}`;
  const nativeOwner = authenticated && library.session.role === 'owner' && Boolean(library.session.username) && !library.session.mustChangePassword;
  const roleLabel = studioRoleLabel(library.session);

  useEffect(() => {
    setLogin({ username: '', password: '' });
    setBootstrap({ username: '', displayName: '', temporaryPassword: '' });
    setNotice('');
    setBusy(false);
    setChangingPassword(false);
  }, [sessionBoundary]);

  const signIn = async event => {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    const result = await library.login(login);
    setBusy(false);
    if (!result.ok) setNotice(result.error?.code === 'invalid_credentials' ? 'Invalid username or password.' : 'Sign in could not be completed.');
    else setLogin({ username: '', password: '' });
  };

  const createOwner = async event => {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    const result = await library.bootstrapOwner(bootstrap);
    setBusy(false);
    if (!result.ok) setNotice(messageFor(result.error, 'Owner account could not be created.'));
    else setBootstrap({ username: '', displayName: '', temporaryPassword: '' });
  };

  if (library.session.error?.code === 'account_changed') return (
    <section className="cloud-library-guidance">
      <strong>{library.session.error.reason === 'sign-in' ? 'Couldn’t confirm sign in'
        : library.session.error.reason === 'sign-out' ? 'Couldn’t confirm sign out'
        : library.session.error.reason === 'switch' ? 'Couldn’t confirm the switch' : 'Account changed'}</strong>
      <p>Online saving is paused. Your project is still open in this browser.</p>
      <button className="btn primary" type="button" onClick={library.retrySession}>Check current account</button>
    </section>
  );

  if (library.sessionCheckFailed && !methods?.previewOnly) return (
    <section className="cloud-library-guidance session-recovery">
      <strong role="alert">Could not check your sign-in.</strong>
      <p>You can still work locally. Online saving is paused.</p>
      <button type="button" className="btn primary" onClick={() => {
        if (methodsError) retryMethods();
        void library.retrySession();
      }}>Check sign-in again</button>
    </section>
  );
  if (!authenticated && (methodsError || (methods?.enabled && (
    library.session.status === 'access-required' || (!methods.google && !methods.email)
  )))) return (
    <section className="cloud-library-guidance">
      {part === 'account' && <SavedStudioAccounts key={sessionBoundary} methods={methods} />}
      <strong>The online library is unavailable</strong>
      <p>You can still open and save projects in this browser.</p>
      <button type="button" className="btn" onClick={() => {
        retryMethods();
        void library.retrySession();
      }}>Try again</button>
    </section>
  );
  if (!authenticated && methods?.previewOnly) return (
    <p className="cloud-preview-note" data-testid="cloud-preview-note">
      Online sign-in works at <a href="https://led.mandalacodes.com" target="_blank" rel="noreferrer">led.mandalacodes.com</a>. This local preview keeps projects in this browser.
    </p>
  );
  if ((!methods && !methodsError) || library.session.status === 'loading') return <p role="status">Checking online library access…</p>;
  if (methods?.enabled && !authenticated) {
    return (
      <>
        {part === 'account' && <SavedStudioAccounts key={sessionBoundary} methods={methods} />}
        <PasswordlessSignIn variant={invitingAdmin ? 'give-access' : part === 'account' ? 'account' : 'inline'}
          origin={invitingAdmin ? 'account' : part === 'account' ? 'studio' : 'projects'} methods={methods} googleOutcome={googleOutcome}
          onSignedIn={library.retrySession} saveProjectId={saveProjectId} />
      </>
    );
  }
  if (library.session.status === 'password-change') return <PasswordChange key={sessionBoundary} library={library} />;
  if (library.session.status === 'access-required') return (
    <section className="cloud-account-form cloud-library-guidance" aria-labelledby="cloud-access-required-title">
      <strong id="cloud-access-required-title">Finish secure library sign-in</strong>
      <p>Your Lightweaver account is signed in. Continue once through the secure access page to open its online projects.</p>
      <p>Your work stays in this browser while you continue.</p>
      <button type="button" className="btn primary" onClick={library.signIn}>Continue to secure library</button>
      <button type="button" className="btn" onClick={library.retrySession}>Try again</button>
    </section>
  );
  if (library.session.status === 'bootstrap') return (
    <form className="cloud-account-form cloud-library-guidance" onSubmit={createOwner}>
      <strong>Create owner account</strong><p>Create the first Lightweaver owner login for this library.</p>
      <label htmlFor="bootstrap-username">Username</label><input id="bootstrap-username" className="pm-input" required minLength={3} maxLength={64} value={bootstrap.username} onChange={event => setBootstrap(current => ({ ...current, username: event.target.value }))} />
      <label htmlFor="bootstrap-display-name">Display name</label><input id="bootstrap-display-name" className="pm-input" required maxLength={80} value={bootstrap.displayName} onChange={event => setBootstrap(current => ({ ...current, displayName: event.target.value }))} />
      <label htmlFor="bootstrap-password">Temporary password</label><input id="bootstrap-password" className="pm-input" type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={bootstrap.temporaryPassword} onChange={event => setBootstrap(current => ({ ...current, temporaryPassword: event.target.value }))} />
      <button type="submit" className="btn primary" disabled={busy}>Create owner account</button>
      {notice && <p className="cloud-account-error" role="alert">{notice}</p>}
    </form>
  );
  if (!authenticated) return (
    <form className="cloud-account-form cloud-library-guidance" onSubmit={signIn}>
      <strong>{library.session.status === 'error' ? 'The online library is unavailable' : 'Sign in to use the online project library'}</strong>
      <label htmlFor="cloud-login-username">Username</label><input id="cloud-login-username" className="pm-input" autoComplete="username" required maxLength={64} value={login.username} onChange={event => setLogin(current => ({ ...current, username: event.target.value }))} />
      <label htmlFor="cloud-login-password">Password</label><input id="cloud-login-password" className="pm-input" type="password" autoComplete="current-password" required maxLength={256} value={login.password} onChange={event => setLogin(current => ({ ...current, password: event.target.value }))} />
      <button type="submit" className="btn primary" disabled={busy}>Sign in</button>
      {library.session.status === 'error' && <button type="button" className="btn" onClick={library.retrySession}>Try again</button>}
      {notice && <p className="cloud-account-error" role="alert">{notice}</p>}
    </form>
  );

  const identity = (
    <div className="cloud-account-session" data-testid="cloud-account-session">
        <div className="cloud-identity" aria-live="polite" aria-atomic="true">
          <span className="cloud-identity-kicker">Signed in as</span>
          <strong title={library.session.displayName}>{library.session.displayName}</strong>
          {/* Passwordless accounts never type a username, so it means nothing to them. */}
          {library.session.username && methods?.enabled !== true && <span title={library.session.username}>@{library.session.username}</span>}
          {library.session.email && library.session.email !== library.session.displayName && (
            <span title={library.session.email}>{library.session.email}</span>
          )}
          <span>{roleLabel}</span>
        </div>
        <div className="cloud-account-session-actions">
          {methods?.enabled === false && <button type="button" className="btn ghost-sm" onClick={() => setChangingPassword(true)}>Change password</button>}
          <button type="button" className="btn ghost-sm" disabled={accountPending} onClick={() => void library.logout()}>Sign out</button>
        </div>
    </div>
  );
  const admin = (
    <>
      {methods?.enabled === false && changingPassword && <PasswordChange key={`personal:${sessionBoundary}`} library={library} onCancel={() => setChangingPassword(false)} onDone={() => setChangingPassword(false)} />}
      {invitingAdmin && !nativeOwner && (
        <p role="status">Only a Studio Owner can create an admin link. Use an Owner account or ask the Owner for your invitation.</p>
      )}
      {invitingAdmin && nativeOwner && !methods?.google && (
        <p role="status">Google sign-in is unavailable. Try again later to create an admin link.</p>
      )}
      {nativeOwner && part === 'account' && methods?.enabled && methods.google && (
        <StudioAccessLinks key={`links:${sessionBoundary}`} library={library} disabled={accountPending} startOpen={invitingAdmin} />
      )}
      {nativeOwner && methods && <OwnerAccounts expanded={part === 'account'} key={sessionBoundary} library={library} passwordless={methods.enabled} />}
    </>
  );
  const projectNotice = library.session.projectListUnavailable && (
    <section className="cloud-library-guidance" role="status">
      <strong>The online library is unavailable</strong>
      <p>You’re still signed in. Try loading your projects again or work in this browser.</p>
      <button type="button" className="btn" disabled={accountPending}
        onClick={() => void library.retrySession({ expectedUsername: library.session.username })}>Try again</button>
    </section>
  );
  if (part === 'identity') return <>{identity}{projectNotice}</>;
  if (part === 'admin') return admin;
  return (
    <>
      {identity}
      {projectNotice}
      {(part === 'account' || part === 'personal') && (
        <SavedStudioAccounts key={sessionBoundary} methods={methods} googleOutcome={googleOutcome}
          onPending={setAccountPending} origin={part === 'personal' ? 'personal' : 'account'} />
      )}
      {part !== 'personal' && admin}
    </>
  );
}
