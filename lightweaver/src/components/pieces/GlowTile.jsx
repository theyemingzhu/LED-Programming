import { useEffect, useRef } from 'react';
import { fitPoints, paintGlow } from '../../lib/glowPaint.js';
import { TILE_SHAPE_STILL_SECONDS, renderTileShapeColors } from '../../lib/patternTileShape.js';

const FRAME_GAP_MS = 40;
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const bytes = color => color.slice(4, -1).split(',').map(Number);

// The piece in its own shape, lit with one look. Still by default; `live` moves
// it, and only while it is on the screen. `look` is { patternId, palette }.
export default function GlowTile({ look, points, live = false, dim = false, margin = 0.1, className = '' }) {
  const ref = useRef(null);
  const { patternId, palette } = look;
  const colors = palette.join();
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!context) return undefined;
    let placed = []; let width = 0; let height = 0; let timer = 0; let seen = false; let began = 0;
    const draw = t => {
      if (!width || !height) return;
      const frame = renderTileShapeColors({ patternId, palette: colors.split(','), points, t });
      if (!frame) return;
      paintGlow(context, placed, frame.map(bytes), { width, height, dim: dim ? 0.35 : 1 });
    };
    const moving = live && !dim && !calm();
    const run = now => {
      timer = 0;
      if (!seen || !moving) return;
      if (now - began > FRAME_GAP_MS) { began = now; draw(TILE_SHAPE_STILL_SECONDS + now / 1000); }
      timer = requestAnimationFrame(run);
    };
    const resize = new ResizeObserver(([entry]) => {
      const box = entry.contentRect;
      const density = Math.min(2, globalThis.devicePixelRatio || 1);
      width = Math.round(box.width * density); height = Math.round(box.height * density);
      canvas.width = width; canvas.height = height;
      placed = fitPoints(points, width, height, margin);
      if (seen) draw(TILE_SHAPE_STILL_SECONDS + (moving ? performance.now() / 1000 : 0));
    });
    const watch = new IntersectionObserver(([entry]) => {
      const first = !seen;
      seen = entry.isIntersecting;
      if (!seen) return;
      if (first) draw(TILE_SHAPE_STILL_SECONDS + (moving ? performance.now() / 1000 : 0));
      if (moving && !timer) timer = requestAnimationFrame(run);
    }, { rootMargin: '80px' });
    resize.observe(canvas); watch.observe(canvas);
    return () => { cancelAnimationFrame(timer); resize.disconnect(); watch.disconnect(); };
  }, [patternId, colors, points, live, dim, margin]);
  return <canvas ref={ref} className={`glow-tile ${className}`} aria-hidden="true" data-pattern={patternId} />;
}
