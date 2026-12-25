import { useEffect, useRef, useState } from 'react';
import { fullMoment, paintTile, queueStill } from '../lib/carvedTile.js';

const FRAME_MS = 33;
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

// A library tile drawn on the piece's own lines. Still by default; `live` moves
// this tile only, for the hovered or selected one, so the library never animates
// a hundred tiles at once.
export default function PatternShapeTile({ patternId, palette, piece, live = false, fallback = null }) {
  const ref = useRef(null);
  const [runs, setRuns] = useState(true);
  const colors = palette.join();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const look = { patternId, palette: colors.split(',') };
    let frame = 0; let last = 0; let began = 0; let seen = typeof IntersectionObserver === 'undefined'; let giveBack = () => {};
    const still = () => { if (canvas.width > 1 && !paintTile(ctx, look, piece, fullMoment(look, piece))) setRuns(false); };
    const move = now => {
      frame = requestAnimationFrame(move);
      if (now - last < FRAME_MS || document.hidden || canvas.width <= 1) return;
      began ||= now;
      last = now;
      paintTile(ctx, look, piece, fullMoment(look, piece) + (now - began) / 1000);
    };
    const start = () => {
      giveBack();
      giveBack = queueStill(still);
      if (live && !calm() && !frame) frame = requestAnimationFrame(move);
    };
    const size = new ResizeObserver(([{ contentRect: box }]) => {
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(box.width * density);
      canvas.height = Math.round(box.height * density);
      if (seen) start();
    });
    // With nothing to tell which tiles are on screen, every tile is drawn.
    const watch = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      if (seen) start();
      else { giveBack(); cancelAnimationFrame(frame); frame = 0; }
    }, { rootMargin: '200px' });
    size.observe(canvas);
    watch?.observe(canvas);
    return () => { giveBack(); cancelAnimationFrame(frame); size.disconnect(); watch?.disconnect(); };
  }, [patternId, colors, piece, live]);
  return runs ? <canvas ref={ref} className="pmcard-shape" data-testid="pattern-tile-shape" aria-hidden="true" /> : fallback;
}
