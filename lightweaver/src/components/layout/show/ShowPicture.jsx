import { useEffect, useMemo, useRef } from 'react';
import { PICTURE_STAY, paintShow, pictureLights } from '../../../lib/showPicture.js';
import { prefersStill, useShowClock } from './showClock.js';

// The piece playing a planned show, small: every LED where it sits, with a soft
// glow round it, going through all the comps in half a minute.
const FULL_GLOW = 3; // the comp a still picture shows
// A screen shows a dim LED far darker than the eye sees one on a wall, so low levels are lifted.
const LIFT = Uint8Array.from({ length: 256 }, (_, value) => Math.round(255 * (value / 255) ** 0.62));
const GLOW_SCALE = 8; // the glow is the picture drawn this much smaller and stretched back

export function ShowPicture({ strips, plan, label, onComp = null }) {
  const canvas = useRef(null);
  const glow = useRef(null);
  const lights = useMemo(() => pictureLights(strips, plan.parts), [strips, plan.parts]);
  const box = useMemo(() => {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (let i = 0; i < lights.count; i += 1) { const x = lights.xy[i * 2]; const y = lights.xy[i * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: (x1 - x0) || 1, h: (y1 - y0) || 1 };
  }, [lights]);
  const colours = useMemo(() => new Float32Array(lights.count * 3), [lights]);
  const shown = useRef(-1);

  const paint = seconds => {
    const node = canvas.current;
    const g = node?.getContext('2d');
    if (!g || !node.clientWidth) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(node.clientWidth * dpr); const h = Math.round(node.clientHeight * dpr);
    if (node.width !== w || node.height !== h) { node.width = w; node.height = h; }
    const { index } = paintShow(lights, plan, seconds, colours);
    if (index !== shown.current) { shown.current = index; onComp?.(index); }
    const fit = Math.min(w / box.w, h / box.h) * 0.88;
    const dot = Math.max(1.1 * dpr, Math.min(3.4 * dpr, Math.sqrt((box.w * box.h * fit * fit) / lights.count) * 0.17));
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < lights.count; i += 1) {
      const r = LIFT[Math.min(255, colours[i * 3]) | 0]; const green = LIFT[Math.min(255, colours[i * 3 + 1]) | 0]; const b = LIFT[Math.min(255, colours[i * 3 + 2]) | 0];
      // An LED that is nearly out is still there to see.
      g.fillStyle = `rgb(${Math.max(26, r)},${Math.max(21, green)},${Math.max(17, b)})`;
      g.beginPath();
      g.arc(w / 2 + (lights.xy[i * 2] - box.x) * fit, h / 2 + (lights.xy[i * 2 + 1] - box.y) * fit, dot, 0, Math.PI * 2);
      g.fill();
    }
    const small = glow.current || (glow.current = document.createElement('canvas'));
    small.width = Math.max(1, Math.round(w / GLOW_SCALE)); small.height = Math.max(1, Math.round(h / GLOW_SCALE));
    const s = small.getContext('2d');
    s.imageSmoothingQuality = 'high';
    s.drawImage(node, 0, 0, small.width, small.height);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(small, 0, 0, w, h);
    g.drawImage(small, 0, 0, w, h);
  };
  useShowClock(paint);
  useEffect(() => { shown.current = -1; paint(prefersStill() ? FULL_GLOW * PICTURE_STAY + 1 : performance.now() / 1000); }, [lights, plan]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} className="shw-picture" role="img" aria-label={label}/>;
}
