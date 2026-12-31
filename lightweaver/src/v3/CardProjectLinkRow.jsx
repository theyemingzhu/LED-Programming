// The one line, one primary and one quiet secondary that say how the open
// project relates to the project the card plays. Shown only when they differ
// (a matching card already has its status in the identity row, and a blank
// card has its own first-install flow). All wording is lib/cardProjectLink.js.
import { useEffect, useState } from 'react';
import { useCardProjectLink } from './useCardProjectLink.js';

const QUIET_STATES = new Set(['matches', 'blank']);

export function CardProjectLinkRow({ onChangesPending = null, reviewingSave = false, versionsOnly = false, layoutWaiting = false }) {
  const { link, run } = useCardProjectLink();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // When the card is behind the open project, saving is what the page is
  // asking for: this row's button becomes the page's one main action, and
  // Card Home steps its own Control button down (Impeccable pass 2026-12-16).
  const savePending = Boolean(link?.changesNotOnCard && link.primary?.id === 'save-changes');
  useEffect(() => { onChangesPending?.(savePending); }, [onChangesPending, savePending]);
  // A matching card may still offer to open artwork missing from a partial copy.
  // On an owner's screen only a version the maker sent is theirs to act on.
  const quiet = !link || (versionsOnly && link.state !== 'new-version') || (QUIET_STATES.has(link.state) && !link.primary);
  if (quiet && !message) return null;
  if (quiet) {
    return (
      <div className="lw-card-link" data-testid="card-project-link" data-state={link?.state || 'matches'}>
        <p role="status" data-testid="card-project-link-saved">{message}</p>
      </div>
    );
  }

  const act = async action => {
    if (!action || busy) return;
    setBusy(true);
    setMessage('');
    try {
      let reported = false;
      const result = await run(action.id, { report: report => { if (report?.message) { reported = true; setMessage(report.message); } } });
      if (result && result.ok === false && result.reason && !reported) {
        setMessage('That did not finish. Nothing was replaced.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lw-card-link" data-testid="card-project-link" data-state={link.state}>
      {!(layoutWaiting && link.state === 'different-not-in-library') && <p data-testid="card-project-link-line">{link.line}</p>}
      {link.hint && !(savePending && reviewingSave) && <p data-testid="card-project-link-hint">{link.hint}</p>}
      {link.primary && !(savePending && reviewingSave) && (
        <button type="button" className={savePending ? 'btn primary' : 'btn'} data-testid="card-project-link-primary" disabled={busy} onClick={() => act(link.primary)}>
          {link.primary.label}
        </button>
      )}
      {link.secondary && (
        <button type="button" className="btn btn-ghost" data-testid="card-project-link-secondary" disabled={busy} onClick={() => act(link.secondary)}>
          {link.secondary.label}
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
