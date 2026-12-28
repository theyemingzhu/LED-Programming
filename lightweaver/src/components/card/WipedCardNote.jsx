import React from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { useOptionalCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { lastPieceForCard } from '../../lib/cardMemory.js';
import { listProjectLibraryRecords } from '../../lib/projectStorage.js';
import './find-card.css';

/** The piece Studio last saw on a card, or null. The card's id survives a wipe. */
export function useLastPiece(cardId, beforeReset) {
  const cloud = useOptionalCloudLibrary();
  return cardId ? lastPieceForCard(cardId, {
    artworks: cloud?.artworks || [], cloudProjects: cloud?.activeProjects || [],
    accountCards: cloud?.cards || [], browserRecords: listProjectLibraryRecords(),
  }, beforeReset) : null;
}

/**
 * An empty card on the cable that Studio remembers. The card's id is part of
 * its chip, so it survives a wipe. This only tells: putting a piece back waits
 * for a press on Card Home, once the card is on Wi-Fi.
 */
export function WipedCardNote({ cardId }) {
  const piece = useLastPiece(cardId);
  if (!piece?.item) return null;
  return (
    <div className="find-card-target" role="status" data-testid="wiped-card-note">
      {piece.summary && <ProjectPreview summary={piece.summary} />}
      <p><strong>This was {piece.item.title}’s card.</strong> It is empty now. When it is on Wi-Fi, you can put {piece.item.title} back or choose another piece.</p>
    </div>
  );
}
