import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { useOptionalCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { lastPieceForCard } from '../../lib/cardMemory.js';
import { makesPieces } from '../../lib/pieceSetup.js';
import { pieceSetupHash } from '../../lib/studioRoute.js';
import './find-card.css';

// An empty card on the cable: straight on to the pictures, with its last piece
// already picked or with nothing picked. Both weigh the same. Nothing is
// written here; "Install Tree on this card" is the one press that writes.
// Someone who does not set up pieces gets `fallback` instead.
export function WipedCardDoors({ cardId, onGo, fallback = null }) {
  const cloud = useOptionalCloudLibrary();
  if (!cardId || !makesPieces(cloud?.session) || !cloud.activeProjects?.length) return fallback;
  const last = lastPieceForCard(cardId, {
    artworks: cloud.artworks || [], cloudProjects: cloud.activeProjects, accountCards: cloud.cards || [],
  });
  const title = last?.name ? `This was ${last.name}’s card. It is empty now.` : 'This card is empty.';
  const go = choice => { onGo?.(); window.location.hash = pieceSetupHash({ cardId, ...choice }); };
  return (
    <section className="found-card" data-testid="wiped-card-doors" aria-label={title}>
      <ProjectPreview summary={last?.summary} />
      <div className="found-card-body">
        <h3>{title}</h3>
        <div className="found-card-actions">
          {last?.item && <button type="button" className="btn is-even" onClick={() => go({ projectId: last.item.id })}>Put {last.name || last.item.title} back</button>}
          <button type="button" className="btn is-even" onClick={() => go({ another: true })}>{last?.item ? 'Choose another piece' : 'Choose a piece'}</button>
        </div>
      </div>
    </section>
  );
}
