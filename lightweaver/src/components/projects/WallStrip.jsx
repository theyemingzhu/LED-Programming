import { WallBoard } from './WallBoard.jsx';
import { useWallPicture } from './useWallPicture.js';

// The wall, small and still, at the top of the All together panel.
export default function WallStrip({ artworks, pieces, readProject, play }) {
  const { wall, draw } = useWallPicture({ artworks, pieces, readProject, play });
  const pieceOf = index => pieces.find(piece => piece.artworkId === wall.pieces[index]?.id);
  return (
    <div className="place-wall-strip" role="img" data-testid="place-wall-strip" data-locked={play ? 'true' : 'false'}
      aria-label={`${artworks.map((artwork, index) => `${index + 1} ${artwork.name}`).join(', ')}, from left to right`}>
      <WallBoard wall={wall} draw={draw} dark={wall.pieces.map((_, index) => pieceOf(index)?.blackout === true)}
        pieceProps={(piece, index) => ({ 'data-found': pieceOf(index)?.reachable ? 'yes' : 'no' })}
        renderPiece={(piece, index) => <span className="wall-number">{index + 1}</span>} />
    </div>
  );
}
