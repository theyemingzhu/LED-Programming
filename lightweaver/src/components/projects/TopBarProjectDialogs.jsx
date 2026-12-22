import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { AccountAccessPanel } from './AccountAccessPanel.jsx';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';
import { useStudioSignInMethods } from './useStudioSignInMethods.js';

export function ProjectSaveDialog({ projectName, projectId, googleOutcome, skipDestination, onSaveBrowser, onSaveOnline, onClose }) {
  const library = useCloudLibrary();
  const [signingIn, setSigningIn] = useState(Boolean(googleOutcome || library.sessionCheckFailed));
  const [title, setTitle] = useState(projectName || 'Untitled project');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const titleRef = useRef(null);
  const helpRef = useRef(null);
  const authenticated = library.session.status === 'authenticated';
  const onlineProject = library.activeRemoteProject;
  const checkingOnlineProject = authenticated && !onlineProject && library.restoringOnlineProject;
  const awaitingCreate = library.firstSave?.pending && !saving;
  const saveError = error || library.firstSave?.message;
  const canCreateOnline = authenticated && !onlineProject && !checkingOnlineProject && !awaitingCreate
    && !library.firstSave?.reviewOnly && library.session.role !== 'customer';
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(signingIn && !authenticated);

  useLayoutEffect(() => canCreateOnline ? library.pauseAutoCreate() : undefined, [canCreateOnline, library.pauseAutoCreate]);

  useEffect(() => {
    const target = canCreateOnline ? titleRef : signingIn && !authenticated ? helpRef : null;
    if (!target) return undefined;
    const frame = requestAnimationFrame(() => target.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [authenticated, canCreateOnline, signingIn]);

  const save = async event => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || saving) return;
    setSaving(true);
    setError('');
    let result;
    try {
      result = await library.createProject(cleanTitle, { separateCopy: library.firstSave?.copyRequired });
    } catch (failure) {
      result = { ok: false, error: failure };
    } finally {
      setSaving(false);
    }
    if (result.ok) onClose({ saved: result.associated !== false, project: result.project });
    else if (result.reason === 'stale-session') {
      setError('Your session changed. Sign in again to save online.');
      setSigningIn(true);
    } else {
      setError(result.error?.message || 'The project could not be saved online.');
    }
  };

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef}
      onClose={() => { if (!saving) onClose(); }}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className="cloud-library-dialog topbar-project-dialog"
          role="dialog" aria-modal="true" aria-labelledby="topbar-save-title">
          <div className="cloud-dialog-heading">
            <h2 id="topbar-save-title">{skipDestination ? 'Save project online' : 'Save project'}</h2>
            <button ref={closeRef} type="button" className="btn ghost-sm topbar-dialog-close"
              aria-label="Close Save project" disabled={saving} onClick={() => onClose()}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <div className="project-save-context">
            <strong title={projectName}>{projectName || 'Untitled project'}</strong>
            {!awaitingCreate && !saveError && <p ref={helpRef} tabIndex={-1}>{checkingOnlineProject ? 'Checking where this project is saved.'
              : onlineProject ? 'Edits sync automatically. Save online to sync now.'
                : library.differentDraftAccount ? 'Automatic online saving is off. Save online to create a copy with your account.'
                : 'Save online to continue this project on another computer.'}</p>}
          </div>
          {saveError && <p ref={helpRef} tabIndex={-1} className="cloud-library-notice project-save-error" role="alert">{saveError}</p>}
          {canCreateOnline ? (
            <form onSubmit={save}>
              <label className="topbar-project-title">
                <span>Project title</span>
                <input ref={titleRef} className="pm-input" value={title} maxLength={160} required disabled={saving} onChange={event => setTitle(event.target.value)} />
              </label>
              <div className="set-actions">
                {!skipDestination && <button type="button" className="btn" disabled={saving} onClick={onSaveBrowser}>Save in browser</button>}
                <button type="submit" className="btn primary" disabled={saving || !title.trim()}>
                  {saving ? 'Saving…' : library.firstSave?.copyRequired ? 'Save as separate copy' : 'Save online'}
                </button>
              </div>
            </form>
          ) : (
            <>
              {!authenticated && signingIn && (
                <div className="project-save-sign-in">
                  <AccountAccessPanel {...{ googleOutcome, methods, methodsError, retryMethods }} saveProjectId={projectId} />
                </div>
              )}
              {checkingOnlineProject && <p role="status">Checking the existing online project…</p>}
              {awaitingCreate && <p role="status">Saving online…</p>}
              {authenticated && !onlineProject && !checkingOnlineProject && library.session.role === 'customer' && <p className="project-save-limited">Open an assigned project from the online library to sync your edits.</p>}
              <div className="set-actions">
                <button type="button" className="btn" disabled={saving} onClick={onSaveBrowser}>Save in browser</button>
                {authenticated && onlineProject && <button type="button" className="btn primary" onClick={onSaveOnline}>Save online</button>}
                {!authenticated && !signingIn && <button type="button" className="btn primary" onClick={() => setSigningIn(true)}>Save online</button>}
              </div>
            </>
          )}
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
