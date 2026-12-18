import { memo } from 'react';

// A Layers row thumbnail, as Illustrator draws one: the whole piece in miniature,
// with this row's strips drawn in its colour where they really sit, so a row can
// be found by its shape. The frame is the piece's bounds, the same for every row.
export function pieceBounds(strips) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const strip of strips || []) {
    for (const px of strip?.pixels || []) {
      if (!Number.isFinite(px?.x) || !Number.isFinite(px?.y)) continue;
      if (px.x < minX) minX = px.x; if (px.x > maxX) maxX = px.x;
      if (px.y < minY) minY = px.y; if (px.y > maxY) maxY = px.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  const w = Math.max(maxX - minX, 1); const h = Math.max(maxY - minY, 1);
  // A frame with the thumbnail's own shape (3:2), the piece centred in it, a little margin around.
  const side = Math.max(w / 3, h / 2) * 1.12;
  const cx = (minX + maxX) / 2; const cy = (minY + maxY) / 2;
  return { x: cx - side * 1.5, y: cy - side, w: side * 3, h: side * 2 };
}

// Every strip's LEDs as one polyline, thinned to at most 40 points so a long strip stays cheap.
function line(strip) {
  const pixels = strip?.pixels || [];
  if (pixels.length < 1) return '';
  const step = Math.max(1, Math.ceil(pixels.length / 40));
  const pts = pixels.filter((_, i) => i % step === 0 || i === pixels.length - 1);
  return pts.map((px, i) => `${i ? 'L' : 'M'}${px.x.toFixed(1)} ${px.y.toFixed(1)}`).join(' ');
}

export const LayerThumb = memo(function LayerThumb({ strips, frame, tint, testId }) {
  if (!frame) return <span className="lyr-thumb" aria-hidden="true"/>;
  const weight = frame.w / 18;
  return (
    <svg className="lyr-thumb" data-testid={testId} viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`} aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      {strips.map(strip => (
        <path key={strip.id} d={line(strip)} fill="none" stroke={tint} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"/>
      ))}
    </svg>
  );
});
