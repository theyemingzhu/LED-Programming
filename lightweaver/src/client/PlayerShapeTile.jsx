import { useEffect, useMemo, useRef } from 'react';
import { TILE_SHAPE_BOX, renderTileShapeColors, tileShapeDots } from '../lib/patternTileShape.js';

// A look drawn on the piece's own shape as single lights: the phone player's picture.
// Studio's library draws the carved wood instead (v3/PatternShapeTile.jsx). Still by default (one cached
// frame); `live` moves this tile only, used for the look that is on.
export default function PlayerShapeTile({ patternId, palette, points, geometryHash, live = false, fallback = null }) {
  const dots = useMemo(
    () => tileShapeDots({ patternId, palette, points, geometryHash }),
    [patternId, palette, points, geometryHash],
  );
  const dotRefs = useRef([]);
  useEffect(() => {
    if (!live || !dots) return undefined;
    let raf = 0;
    let start = null;
    const tick = (now) => {
      if (start === null) start = now;
      const colors = renderTileShapeColors({ patternId, palette, points, t: (now - start) / 1000 });
      if (colors) colors.forEach((color, i) => dotRefs.current[i]?.setAttribute('fill', color));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      dots.forEach((dot, i) => dotRefs.current[i]?.setAttribute('fill', dot.color));
    };
  }, [live, dots, patternId, palette, points]);
  if (!dots) return fallback;
  return (
    <svg
      className="pmcard-shape"
      data-testid="pattern-tile-shape"
      viewBox={`0 0 ${TILE_SHAPE_BOX.w} ${TILE_SHAPE_BOX.h}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {dots.map((dot, i) => (
        <circle key={i} ref={(el) => { dotRefs.current[i] = el; }} cx={dot.x} cy={dot.y} r="1.9" fill={dot.color} />
      ))}
    </svg>
  );
}
