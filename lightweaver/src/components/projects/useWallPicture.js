import { useCallback, useEffect, useMemo, useState } from 'react';

import { sharedLook, wallLayout } from '../../lib/placeSet.js';
import { currentLook, lookPicture, pieceDrawing, wallColors } from '../../lib/wallPicture.js';

// The wall of a place, ready to draw: where each piece sits with its real
// lights, and the colors at a moment. `play` is how a locked wall plays, or null
// when each piece plays on its own.
export function useWallPicture({ artworks, pieces, readProject, play }) {
  const [drawings, setDrawings] = useState(() => new Map());
  const versions = artworks.map(artwork => `${artwork.id}:${artwork.publishedRevision}`).sort().join('|');
  useEffect(() => {
    if (!readProject) return undefined;
    let live = true;
    for (const artwork of artworks) {
      Promise.resolve(readProject(artwork)).then(project => {
        const drawing = project && pieceDrawing(project);
        if (live && drawing) setDrawings(now => new Map(now).set(artwork.id, drawing));
      }).catch(() => { /* drawn as an empty square */ });
    }
    return () => { live = false; };
    // Read again only when a piece or its version changes, not on every new list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions, readProject]);

  const order = artworks.map(artwork => artwork.id).join('|');
  const wall = useMemo(() => wallLayout(order.split('|').filter(Boolean).map(id => ({ id, ...drawings.get(id) }))), [order, drawings]);

  const pictures = useMemo(() => artworks.map(artwork => {
    const piece = pieces?.find(item => item.artworkId === artwork.id);
    return lookPicture(piece, currentLook(piece), drawings.get(artwork.id));
  }), [artworks, pieces, drawings]);
  // Locked with one look on every piece: that look is drawn for every piece.
  const shared = play && sharedLook(pieces || []) ? pictures.find(Boolean) || null : null;
  const draw = useCallback(t => (shared
    ? wallColors(play === 'one' ? { wall, one: shared, t } : { wall, pictures: wall.pieces.map(() => shared), t })
    : wallColors({ wall, pictures, t })), [wall, pictures, shared, play]);
  const countOf = useCallback(id => drawings.get(id)?.count ?? null, [drawings]);
  return { wall, draw, countOf, drawn: Boolean(shared) || pictures.some(Boolean) };
}
