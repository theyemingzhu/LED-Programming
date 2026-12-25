// A piece drawn in its own shape: lit, dark, partly lit or waking. The lights are
// plain dots in one warm colour, so lit and dark never look alike whatever look
// the piece plays. When the website does not know the shape (someone came from
// the plate with no account), rings stand in for it.
import { useMemo } from 'react';

import { tileShapeDots } from '../../lib/patternTileShape.js';
import { adaptPattern } from '../../v3/v3-data.js';

const RINGS = [[1, 34], [0.68, 24], [0.36, 13]].flatMap(([size, count]) => Array.from({ length: count }, (_, index) => {
  const angle = (index / count) * Math.PI * 2;
  return { x: Math.cos(angle) * 30 * size, y: Math.sin(angle) * 30 * size };
}));

// Only where the lights sit is used; the look named here is never seen.
function shapeDots(shape) {
  if (!shape?.points?.length) return RINGS;
  return tileShapeDots({ patternId: 'ember', palette: adaptPattern('ember').pal, points: shape.points, geometryHash: shape.hash }) || RINGS;
}

export function PieceDrawing({ mode, shape = null, label = '' }) {
  const { dots, box, size } = useMemo(() => {
    const found = shapeDots(shape);
    const xs = found.map(dot => dot.x);
    const ys = found.map(dot => dot.y);
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top];
    // Room for the glow around the outermost lights.
    const edge = Math.max(width, height, 1) * 0.07;
    return { dots: found, box: [left - edge, top - edge, width + edge * 2, height + edge * 2].join(' '), size: Math.max(width, height, 1) * 0.022 };
  }, [shape]);
  return (
    <span className="dark-piece" data-mode={mode} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <svg viewBox={box} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <g className="dark-glow">{dots.map((dot, index) => <circle key={index} cx={dot.x} cy={dot.y} r={size * 2.4} />)}</g>
        <g className="dark-lights">{dots.map((dot, index) => <circle key={index} cx={dot.x} cy={dot.y} r={size} />)}</g>
      </svg>
    </span>
  );
}

export function CameraIcon() {
  return (
    <svg width="40" height="34" viewBox="0 0 40 34" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9h8l3-5h12l3 5h8v22H3z" /><circle cx="20" cy="19" r="7" />
    </svg>
  );
}
