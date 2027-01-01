import { useEffect, useRef, useState } from 'react';
import { fullMoment, paintTile, queueStill } from '../lib/carvedTile.js';

const FRAME_MS = 33;
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

// A library tile drawn on the piece's own lines. Still by default; `live` moves
// this tile only, for the hovered or selected one, so the library never animates
// a hundred tiles at once.
export default function PatternShapeTile({ patternId, palette, piece, live = false, waitForPicture, fallback = null }) {
  const ref = useRef(null);
  const picture = useRef(null);
  const [failed, setFailed] = useState(null);
  const colors = palette.join();
  const runs = failed?.patternId !== patternId || failed?.colors !== colors || failed?.piece !== piece;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const look = { patternId, palette: colors.split(',') };
    let frame = 0; let last = 0; let began = 0; let seen = typeof IntersectionObserver === 'undefined';
    let giveBack; let painted = false; let disposed = false;
    const previous = picture.current;
    let hasPicture = previous?.canvas === canvas && previous.piece === piece && previous.colors === colors && previous.patternId === patternId;
    const draw = elapsed => {
      if (!paintTile(ctx, look, piece, fullMoment(look, piece) + elapsed)) setFailed({ patternId, colors, piece });
      else if (!hasPicture) { picture.current = { canvas, piece, colors, patternId }; hasPicture = true; }
    };
    const still = () => {
      giveBack = null;
      if (disposed || !seen || canvas.width <= 1) return;
      draw(0);
      painted = true;
    };
    const move = now => {
      if (disposed || !seen) return;
      frame = requestAnimationFrame(move);
      if (now - last < FRAME_MS || document.hidden || canvas.width <= 1) return;
      began ||= now;
      if (waitForPicture?.(now, hasPicture)) return;
      last = now;
      draw((now - began) / 1000);
    };
    const start = () => {
      // A moving tile paints its own first frame. Don't also queue a still.
      if (live && !calm()) frame ||= requestAnimationFrame(move);
      else if (!painted) giveBack ||= queueStill(still);
    };
    const size = new ResizeObserver(([{ contentRect: box }]) => {
      if (disposed) return;
      const density = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(box.width * density);
      const height = Math.round(box.height * density);
      // Even assigning the same size blanks the picture on hover.
      if (canvas.width !== width || canvas.height !== height) {
        picture.current = null; hasPicture = false; painted = false;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
      }
      if (seen) start();
    });
    // With nothing to tell which tiles are on screen, every tile is drawn.
    const watch = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      if (disposed) return;
      seen = entry.isIntersecting;
      if (seen) start();
      else { giveBack?.(); giveBack = null; cancelAnimationFrame(frame); frame = 0; }
    }, { rootMargin: '200px' });
    size.observe(canvas);
    watch?.observe(canvas);
    return () => { disposed = true; giveBack?.(); cancelAnimationFrame(frame); size.disconnect(); watch?.disconnect(); };
  }, [patternId, colors, piece, live, runs, waitForPicture]);
  return runs ? <canvas ref={ref} className="pmcard-shape" data-testid="pattern-tile-shape" aria-hidden="true" /> : fallback;
}
