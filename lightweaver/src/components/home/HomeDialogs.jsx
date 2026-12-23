import { useEffect, useRef } from 'react';
import { CloudLibraryDialogPortal, ProjectHistoryDialog } from '../projects/ProjectHistoryDialog.jsx';

// What a project action may open: the history window, the permanent-delete
// confirmation, the share link, the customer drafts.
export function HomeDialogs({ actions, library }) {
  const deleteDialogRef = useRef(null);
  const deleteCancelRef = useRef(null);
  const { deleteTarget, setDeleteTarget, deleteConfirmation, setDeleteConfirmation, confirmDelete, canManageProjects } = actions;
  const closeDelete = () => { setDeleteTarget(null); setDeleteConfirmation(''); };
  return (
    <>
      {library.session.status === 'authenticated' && actions.historyProject && (
        <ProjectHistoryDialog
          project={actions.historyProject}
          revisions={actions.history}
          loading={actions.historyLoading}
          onClose={() => actions.setHistoryProject(null)}
          onRestore={library.session.role !== 'customer' || actions.historyProject.draftOfProjectId ? actions.restoreRevision : null}
        />
      )}
      {canManageProjects && deleteTarget && (
        <CloudLibraryDialogPortal dialogRef={deleteDialogRef} initialFocusRef={deleteCancelRef} onClose={closeDelete}>
          <div className="cloud-library-backdrop">
            <section ref={deleteDialogRef} className="cloud-library-dialog" role="dialog" aria-modal="true" aria-labelledby="cloud-delete-title">
              <span className="cloud-kicker">Owner-only permanent action</span>
              <h2 id="cloud-delete-title">Delete {deleteTarget.title} permanently?</h2>
              <p>This removes the archived project and all of its online history. Download a backup first if it may be needed later.</p>
              <label htmlFor="cloud-delete-confirmation">Type <strong>{deleteTarget.title}</strong> to confirm</label>
              <input id="cloud-delete-confirmation" className="pm-input" aria-label="Type project title to confirm" value={deleteConfirmation} onChange={event => setDeleteConfirmation(event.target.value)} />
              <div className="set-actions">
                <button ref={deleteCancelRef} type="button" className="btn" onClick={closeDelete}>Cancel</button>
                <button type="button" className="btn danger" disabled={deleteConfirmation !== deleteTarget.title} onClick={confirmDelete}>Delete permanently</button>
              </div>
            </section>
          </div>
        </CloudLibraryDialogPortal>
      )}
    </>
  );
}

export function HomeSharePanel({ actions }) {
  const { shareLink, busy } = actions;
  if (!shareLink) return null;
  return (
    <section className="home-panel cloud-share-link" data-testid="share-link-result" aria-label={`Share link for ${shareLink.title}`}>
      <p role="status">
        {shareLink.copied ? 'Link copied. ' : 'Copy this link to share it. '}
        Anyone who signs in with Google through it gets their own copy of this project as it is now. Your original is never changed. The link works for 30 days.
      </p>
      <div className="cloud-share-row">
        <input className="pm-input" readOnly aria-label="Share link" value={shareLink.url} onFocus={event => event.target.select()} />
        <button type="button" className="btn ghost-sm" onClick={actions.recopyShare}>Copy link</button>
        <button type="button" className="btn ghost-sm" disabled={busy === `share-off-${shareLink.projectId}`} onClick={actions.turnOffShare}>Turn off this link</button>
      </div>
    </section>
  );
}

export function HomeDraftReview({ actions, library }) {
  const { draftReview, canManageProjects, busy, run } = actions;
  const reviewRef = useRef(null);
  useEffect(() => {
    const panel = reviewRef.current;
    if (!panel || !draftReview || !canManageProjects) return;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'nearest' });
  }, [canManageProjects, draftReview]);
  if (!canManageProjects || !draftReview) return null;
  return (
    <section ref={reviewRef} tabIndex={-1} className="home-panel cloud-draft-review" aria-label={`Draft review for ${draftReview.project.title}`}>
      <div className="cloud-library-heading">
        <div><span className="cloud-kicker">Customer drafts</span><h4>{draftReview.project.title}</h4></div>
        <button type="button" className="btn ghost-sm" onClick={() => actions.setDraftReview(null)}>Close review</button>
      </div>
      {draftReview.drafts.length === 0 ? <p>No customer drafts for this project.</p> : draftReview.drafts.map(draft => (
        <div className="cloud-history-row" key={draft.id}>
          <div><strong>{draft.customer?.displayName || 'Art Owner'} · revision {draft.revision}</strong><span>{draft.customer?.username ? `@${draft.customer.username} · ` : ''}Based on assigned project</span></div>
          <div className="cloud-project-actions">
            <button type="button" className="btn ghost-sm" onClick={() => run(`open-draft-${draft.id}`, () => library.openProject(draft))}>Open draft</button>
            <button type="button" className="btn primary ghost-sm" disabled={busy === `promote-${draft.id}`} onClick={() => actions.promoteDraft(draft)}>Apply to main as new revision</button>
          </div>
        </div>
      ))}
    </section>
  );
}
