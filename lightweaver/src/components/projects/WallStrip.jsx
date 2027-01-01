import { ALL_PIECES } from '../../lib/placeSet.js';
import { reportedOff } from '../../lib/placePlaying.js';
import { WallBoard } from './WallBoard.jsx';
import { useWallPicture } from './useWallPicture.js';

// The wall, small and still, at the top of the All together panel. Pressing a
// piece chooses it; the row of buttons under it does the same from a keyboard.
export default function WallStrip({ artworks, pieces, readProject, play, target, onChoose }) {
  const { wall, draw, savedPreview } = useWallPicture({ artworks, pieces, readProject, play });
  const pieceOf = index => pieces.find(piece => piece.artworkId === wall.pieces[index]?.id);
  return (
    <div className="place-wall-strip" role="img" data-testid="place-wall-strip"
      aria-label={`${artworks.map((artwork, index) => `${index + 1} ${artwork.name}${savedPreview(artwork) ? ' (saved project preview)' : ''}`).join(', ')}, from left to right`}>
      <WallBoard wall={wall} draw={draw} dark={wall.pieces.map((_, index) => reportedOff(pieceOf(index)))}
        pieceProps={(piece, index) => ({
          'data-found': pieceOf(index)?.reachable ? 'yes' : 'no',
          'data-chosen': target === ALL_PIECES ? undefined : target === piece.id ? 'yes' : 'no',
          title: artworks[index]?.name,
          onClick: () => onChoose(piece.id),
        })}
        renderPiece={(piece, index) => <span className="wall-number">{index + 1}</span>} />
    </div>
  );
}
