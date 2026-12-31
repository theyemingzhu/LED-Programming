import { useCallback, useEffect, useMemo, useState } from 'react';

import { sharedLook, wallLayout } from '../../lib/placeSet.js';
import { currentLook, lookPicture, pieceDrawing, wallColors } from '../../lib/wallPicture.js';

// Keep the previous selection for recall, but an unconfirmed piece must
// neither draw it nor inherit a neighboring piece's shared animation.
export function wallPreviews(artworks, pieces, drawings, play) {
  const pictures = artworks.map(artwork => {
    const piece = pieces?.find(item => item.artworkId === artwork.id);
    return piece?.lookConflict ? null : lookPicture(piece, currentLook(piece), drawings.get(artwork.id));
  });
  const shared = play && !pieces?.some(piece => piece.lookConflict) && sharedLook(pieces || [])
    ? pictures.find(Boolean) || null : null;
  return { pictures, shared };
}

// The wall of a place, ready to draw: where each piece sits with its real
// lights, and the colors at a moment. `play` is how a locked wall plays, or null
// when each piece plays on its own.
export function useWallPicture({ artworks, pieces, readProject, play }) {
  const [loaded, setLoaded] = useState(null);
  const versions = artworks.map(artwork => JSON.stringify([artwork.id, artwork.projectId, artwork.publishedRevision])).sort().join('|');
  const drawings = useMemo(() => loaded?.versions === versions && loaded.reader === readProject
    ? loaded.drawings : new Map(), [loaded, versions, readProject]);
  useEffect(() => {
    if (!readProject) return undefined;
    let live = true;
    const found = new Map();
    for (const artwork of artworks) {
      Promise.resolve(readProject(artwork)).then(project => {
        const drawing = project && pieceDrawing(project);
        if (!live || !drawing) return;
        found.set(artwork.id, drawing);
        setLoaded({ versions, reader: readProject, drawings: new Map(found) });
      }).catch(() => { /* drawn as an empty square */ });
    }
    return () => { live = false; };
    // Read again only when a piece or its version changes, not on every new list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions, readProject]);

  const order = artworks.map(artwork => artwork.id).join('|');
  const wall = useMemo(() => wallLayout(order.split('|').filter(Boolean).map(id => ({ id, ...drawings.get(id) }))), [order, drawings]);

  const { pictures, shared } = useMemo(() => wallPreviews(artworks, pieces, drawings, play), [artworks, pieces, drawings, play]);
  const draw = useCallback(t => (shared
    ? wallColors(play === 'one' ? { wall, one: shared, t } : { wall, pictures: wall.pieces.map(() => shared), t })
    : wallColors({ wall, pictures, t })), [wall, pictures, shared, play]);
  const countOf = useCallback(id => drawings.get(id)?.count ?? null, [drawings]);
  const savedPreview = artwork => !artwork?.publishedRevision && drawings.has(artwork?.id);
  return { wall, draw, countOf, savedPreview, drawn: Boolean(shared) || pictures.some(Boolean) };
}
