// "Check for a new version": one press, one plain sentence. It reads the
// artworks list from the website once and the signed card release once, then
// says what it found. Nothing here runs on a timer; a person pressed it.
// Contract: docs/artwork-refresh.md, section 1.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { newVersionForCard } from '../lib/artworkSend.js';
import { checkResultSentence } from '../lib/versionCheck.js';
import { useCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useCardActions } from './CardActionsProvider.jsx';

function useLibrarySafely() {
  try { return useCloudLibrary(); } catch { return null; }
}

export function CheckForNewVersion() {
  const library = useLibrarySafely();
  const actions = useCardActions();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const cardId = isCardLinkConnected(cardLink) ? String(cardLink?.card?.id || cardLink?.readiness?.cardId || '') : '';
  const [busy, setBusy] = useState(false);
  // null until pressed, then { reached, cardUpdate } from that one check.
  const [checked, setChecked] = useState(null);

  // A different card is a different question: forget the last answer.
  useEffect(() => { setChecked(null); }, [cardId]);

  const signedIn = library?.session?.status === 'authenticated' && !library.session.mustChangePassword;
  const artwork = signedIn && cardId && Array.isArray(library?.artworks)
    ? library.artworks.find(item => item.cardId === cardId) : null;
  if (!artwork) return null;

  const check = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const [listed, release] = await Promise.all([
        library.refreshArtworks().catch(() => ({ ok: false })),
        (actions?.checkFirmwareRelease?.() ?? Promise.resolve({ reached: false, cardUpdate: false })).catch(() => ({ reached: false, cardUpdate: false })),
      ]);
      setChecked({ reached: listed?.ok === true && release?.reached === true, cardUpdate: release?.cardUpdate === true });
    } finally {
      setBusy(false);
    }
  };

  // The version is read live, so the sentence follows the list that was just re-read.
  const waiting = newVersionForCard(library.artworks, cardId, { role: library.session.role });
  const sentence = checked ? checkResultSentence({
    reached: checked.reached,
    newVersion: waiting ? waiting.version : null,
    cardUpdate: checked.cardUpdate,
  }) : '';

  return (
    <div className="lw-card-check" data-testid="card-check-version">
      <button type="button" className="btn btn-ghost" data-testid="card-check-version-button" disabled={busy} onClick={() => void check()}>
        {busy ? 'Checking…' : 'Check for a new version'}
      </button>
      {sentence && (
        <p role="status" data-testid="card-check-version-result">
          {sentence}
          {checked?.reached && checked.cardUpdate && (
            <>{' '}<button type="button" className="btn btn-ghost" data-testid="card-check-version-update" onClick={() => actions?.startCardUpdate?.()}>Update card</button></>
          )}
        </p>
      )}
    </div>
  );
}
