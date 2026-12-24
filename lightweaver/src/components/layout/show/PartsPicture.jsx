import { useMemo } from 'react';

// The piece as it was read: every strip drawn in its part's colour.
// Neighbouring parts sit far apart on the wheel so the division is plain.
export const partColour = index => `oklch(from var(--layer-1) l 0.11 ${Math.round((48 + index * 137.508) % 360)})`;

export function PartsPicture({ strips, parts, active, onActive }) {
  const drawn = useMemo(() => {
    const byId = new Map(strips.map(strip => [strip.id, strip]));
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    const shapes = parts.map(part => ({
      id: part.id,
      d: part.stripIds.map(id => {
        const strip = byId.get(id);
        const points = strip?.pixels || [];
        for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
        return points.length ? `M${points.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}${strip.closed ? 'Z' : ''}` : '';
      }).join(''),
    }));
    const pad = Math.max(x1 - x0, y1 - y0) * 0.05;
    return { shapes, viewBox: `${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}` };
  }, [strips, parts]);
  return (
    <svg className="shw-parts-picture" viewBox={drawn.viewBox} aria-hidden="true" focusable="false">
      {drawn.shapes.map((shape, index) => (
        <path key={shape.id} d={shape.d} fill="none" stroke={partColour(index)} vectorEffect="non-scaling-stroke"
              strokeWidth={active === shape.id ? 3.5 : 2} strokeLinejoin="round" strokeLinecap="round" opacity={active && active !== shape.id ? 0.28 : 1}
              onPointerEnter={() => onActive(shape.id)} onPointerLeave={() => onActive(null)}/>
      ))}
    </svg>
  );
}
