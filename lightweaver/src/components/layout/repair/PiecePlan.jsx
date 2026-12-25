import { useMemo } from 'react';

const box = viewBox => {
  const [x, y, w, h] = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

// The frame of the drawing: the artwork, widened to hold every light and mark.
export function planFrame(viewBox, points, margin = 0.05) {
  const art = box(viewBox);
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  if (art) { xs.push(art.x, art.x + art.w); ys.push(art.y, art.y + art.h); }
  if (!xs.length) return null;
  const span = list => list.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
  const [left, right] = span(xs);
  const [top, bottom] = span(ys);
  const size = Math.max(right - left, bottom - top, 1);
  const pad = size * margin;
  return { x: left - pad, y: top - pad, w: right - left + pad * 2, h: bottom - top + pad * 2, size };
}

// The piece as a plain drawing: its cut lines, faint, with whatever is put on top.
// `behind` turns it over, as it looks from the back while wiring; `children` gets
// the function that turns a point, so words on top stay readable.
export function PiecePlan({ frame, layers = [], behind = false, className = '', label, children, ...rest }) {
  const paths = useMemo(() => layers.flatMap(layer => (layer.subPaths?.length ? layer.subPaths : [layer]).map(path => path.pathData)).filter(Boolean), [layers]);
  const turn = point => (behind ? { ...point, x: 2 * frame.x + frame.w - point.x } : point);
  return (
    <svg className={`pln ${className}`} viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet" {...rest}>
      <g transform={behind ? `translate(${2 * frame.x + frame.w} 0) scale(-1 1)` : undefined} className="pln-art">
        {paths.map((d, index) => <path key={index} d={d} vectorEffect="non-scaling-stroke"/>)}
      </g>
      {children(turn)}
    </svg>
  );
}
