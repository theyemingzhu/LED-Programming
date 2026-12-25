import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccountAccessPanel } from '../projects/AccountAccessPanel.jsx';
import { lastFullBackup } from '../../lib/fullBackup.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';

export function HomeSignedOut({ googleOutcome, methods, methodsError, retryMethods }) {
  const { sessionCheckFailed } = useCloudLibrary();
  return (
    <div className="home-signed-out">
      {!methods?.enabled && !sessionCheckFailed && <p className="project-library-intro">Sign in to open projects saved online on any computer.</p>}
      <AccountAccessPanel googleOutcome={googleOutcome} methods={methods} methodsError={methodsError} retryMethods={retryMethods} />
    </div>
  );
}

// The sync line and the conflict box. A conflict shows on every page, since it
// is about the project that is open, not about the page.
export function HomeSyncNotices({ library, actions, showSync }) {
  const { run, busy, isCustomer } = actions;
  return (
    <>
      {showSync && library.firstSave?.message && library.firstSave.message !== actions.notice && (
        <p className="cloud-library-notice" role="alert">{library.firstSave.message}</p>
      )}
      {showSync && library.activeRemoteProject && (
        <div className="cloud-sync-line">
          <div className={`cloud-sync cloud-sync-${library.syncState.status}`} data-testid="cloud-sync-status" role="status">
            <span className="cloud-sync-dot" />
            <strong>{library.syncState.label}</strong>
            {!library.syncState.online && <span>Sync resumes when you reconnect.</span>}
          </div>
          {library.syncState.status === 'error' && library.syncState.online && (
            <button type="button" className="btn" onClick={() => run('retry-sync', () => library.saveNow())}>Retry sync</button>
          )}
        </div>
      )}
      {library.syncState.conflict && (
        <div className="cloud-conflict">
          <div>
            <strong>Your edits differ from the online version.</strong>
            <span>Open latest saves your edits in this browser first. In a private window, save a file before closing.</span>
          </div>
          <div className="set-actions">
            <button type="button" className="btn" disabled={Boolean(busy)}
              onClick={() => run('open-latest', () => library.resolveConflict('open-latest'), 'Opened the online version. Find your earlier edits under On this device.')}>
              Open latest
            </button>
            <button type="button" className="btn primary" disabled={Boolean(busy)}
              onClick={() => run('save-copy', () => library.resolveConflict('save-copy'),
                isCustomer ? result => `Saved “${result.copyName}” under On this device. Your online draft is unchanged.` : undefined)}>
              {isCustomer ? 'Save a browser copy' : 'Save as copy'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

const shortDate = value => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

// Under the archived gallery: what was deleted in the last 30 days.
export function HomeRecentlyDeleted({ library, actions }) {
  const [deleted, setDeleted] = useState([]);
  const { busy, canManageProjects } = actions;
  const { listDeletedProjects, archivedProjects, activeProjects } = library;
  // Deleting or putting back changes the library lists, so they say when to look again.
  useEffect(() => {
    if (!canManageProjects) return undefined;
    let live = true;
    void listDeletedProjects().then(projects => { if (live) setDeleted(projects); });
    return () => { live = false; };
  }, [canManageProjects, listDeletedProjects, archivedProjects, activeProjects]);
  if (!canManageProjects || !deleted.length) return null;
  const forget = (project, result) => {
    if (result?.ok) setDeleted(current => current.filter(item => item.id !== project.id));
  };
  return (
    <section className="home-panel" aria-labelledby="home-deleted-title" data-testid="recently-deleted">
      <h3 id="home-deleted-title">Recently deleted</h3>
      {deleted.map(project => (
        <div className="cloud-history-row" key={project.id}>
          <div><strong>{project.title}</strong><span>Gone for good on {shortDate(project.goneAt)}</span></div>
          <div className="cloud-project-actions">
            <button type="button" className="btn ghost-sm" disabled={Boolean(busy)} aria-label={`Put back ${project.title}`}
              onClick={async () => forget(project, await actions.putBackDeleted(project))}>Put back</button>
            <button type="button" className="btn ghost-sm" disabled={Boolean(busy)} aria-label={`Erase ${project.title} now`}
              onClick={async () => forget(project, await actions.eraseDeleted(project))}>Erase now</button>
          </div>
        </div>
      ))}
    </section>
  );
}

// Below the online gallery: save this artwork online, bring browser projects
// online, backups.
export function HomeOnlineFooter({ library, actions, sharedCopy = false }) {
  const [newTitle, setNewTitle] = useState('');
  const [focused, setFocused] = useState(false);
  const projectImportRef = useRef(null);
  const masterRestoreRef = useRef(null);
  const { busy } = actions;
  const backedUpAt = lastFullBackup();
  const importing = busy === 'claim' || busy === 'import-project';
  const maker = library.session.role !== 'customer';
  const naming = !library.activeRemoteProject && (focused || Boolean(newTitle));
  useLayoutEffect(() => naming ? library.pauseAutoCreate() : undefined, [naming, library.pauseAutoCreate]);
  const create = async () => {
    const result = await actions.createOnline(newTitle);
    if (result?.ok) setNewTitle('');
  };
  return (
    <section className="project-library-management home-online-footer" aria-label="Manage the online library">
      {library.firstSave?.pending && <p role="status">Saving online…</p>}
      {maker && (!sharedCopy || naming) && !library.activeRemoteProject && !library.firstSave?.pending && !library.firstSave?.reviewOnly && (
        <div className="cloud-create-row">
          <label htmlFor="cloud-new-project-title">Save this artwork online</label>
          <input
            id="cloud-new-project-title"
            className="pm-input"
            aria-label="Online project title"
            value={newTitle}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={event => setNewTitle(event.target.value)}
            placeholder="Artwork title"
            maxLength={160}
          />
          <button type="button" className="btn primary" disabled={busy === 'create'} onClick={create}>
            {library.firstSave?.copyRequired ? 'Save as separate copy' : 'Create online project'}
          </button>
        </div>
      )}
      {maker && library.browserProjects.length > 0 && (
        <button type="button" className="btn cloud-claim-browser" disabled={importing} onClick={actions.claimBrowserProjects}>Bring browser projects online</button>
      )}
      {maker && (
        <details className="cloud-library-fold" data-testid="cloud-library-backups">
          <summary>Backups and import</summary>
          <div className="cloud-library-tools">
            <button type="button" className="btn ghost-sm" disabled={importing} onClick={() => projectImportRef.current?.click()}>Import project</button>
            <button type="button" className="btn ghost-sm" disabled={Boolean(busy)} onClick={actions.downloadMaster}>{busy === 'export-master' ? 'Saving backup…' : 'Download full backup'}</button>
            <button type="button" className="btn ghost-sm" disabled={Boolean(busy)} onClick={() => masterRestoreRef.current?.click()}>{busy === 'restore-master' ? 'Restoring…' : 'Restore from a backup'}</button>
          </div>
          <p className="cloud-preview-note" data-testid="last-full-backup">
            {backedUpAt ? `Last saved from this browser on ${shortDate(backedUpAt)}.` : 'No full backup saved from this browser yet.'}
            {' '}Restoring only adds what is missing.
            {library.session.role === 'owner' && ' The file holds people’s names and email addresses, so keep it private.'}
          </p>
        </details>
      )}
      {/* The file pickers stay outside the fold so a closed fold can still receive a chosen file. */}
      <input ref={projectImportRef} data-testid="cloud-project-import" type="file" accept=".lw.json,.lwproj.json,.json" hidden onChange={actions.importIndividual} />
      <input ref={masterRestoreRef} data-testid="cloud-master-restore" type="file" accept=".lw-library.json,.json" hidden onChange={actions.restoreMaster} />
    </section>
  );
}
