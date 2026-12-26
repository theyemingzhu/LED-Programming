import { useEffect, useRef } from 'react';
import { fitPoints, paintGlow } from '../../lib/glowPaint.js';
import { breathAt, breathById } from '../../lib/breathe/breath.js';
import { breathePoints, createBreatheLight } from '../../lib/breathe/breatheLight.js';
import { journeyWeights } from '../../lib/breathe/mind.js';

const FRAME_GAP_MS = 32;
const PREVIEW_S = 70; // there and back through the three colours
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** The piece in its own shape, breathing. Before a session starts it shows a quiet example of one. */
export default function BreatheStage({ points, frameRef, className = '', label = 'The piece, breathing' }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!context || !points.length) return undefined;
    const places = breathePoints(points.map(point => points[point.of] || point)); // a twin breathes with its source
    const preview = createBreatheLight();
    const breath = breathById('calm');
    let placed = []; let width = 0; let height = 0; let timer = 0; let drawn = 0;
    const draw = ms => {
      if (!width || !height) return;
      let colours = frameRef.current?.(places);
      if (!colours) {
        const t = calm() ? 4 : ms / 1000;
        const share = Math.abs(((t / PREVIEW_S + 1) % 2) - 1);
        preview.step(t, journeyWeights(1 - share));
        colours = preview.frame(t, places, breathAt(breath, t).open, 0.8);
      }
      paintGlow(context, placed, colours, { width, height });
    };
    const loop = ms => { timer = requestAnimationFrame(loop); if (ms - drawn >= FRAME_GAP_MS) { drawn = ms; draw(ms); } };
    const resize = new ResizeObserver(([entry]) => {
      const dense = Math.min(2, globalThis.devicePixelRatio || 1);
      width = Math.round(entry.contentRect.width * dense); height = Math.round(entry.contentRect.height * dense);
      canvas.width = width; canvas.height = height;
      placed = fitPoints(points, width, height, 0.14);
      draw(performance.now());
    });
    resize.observe(canvas);
    timer = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(timer); resize.disconnect(); };
  }, [points, frameRef]);
  return <canvas ref={ref} className={`brt-canvas ${className}`} role="img" aria-label={label} data-testid="breathe-picture"/>;
}
