import { useEffect, useRef, useState } from 'react';
import { bankPreviewPatternId } from '../lib/cardPatternBank.js';
import { fullMoment, paintTile, queueStill } from '../lib/carvedTile.js';
import { resolvePreviewPatternId } from '../lib/patternPiecePreview.js';

const FRAME_MS = 33;
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

function copyPicture(ctx, source) {
  if (!ctx || ctx.isContextLost?.() || !source.width || !source.height) return false;
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(source, 0, 0);
    return true;
  } catch {
    return false; // A missing backing store falls back to the normal still.
  } finally { ctx.restore(); }
}

// Only the selected and hovered bank tiles ever need a copy. Keep their exact
// fullMoment until they stop moving. A lost or resized canvas needs a fresh draw.
function keepStill(ctx) {
  const { canvas } = ctx;
  if (ctx.isContextLost?.()) return null;
  const copy = canvas.ownerDocument.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const backup = copy.getContext('2d');
  if (!copyPicture(backup, canvas)) return null;
  let valid = true;
  copy.addEventListener('contextlost', () => { valid = false; });
  return () => valid && !backup.isContextLost?.()
    && copy.width === canvas.width && copy.height === canvas.height && copyPicture(ctx, copy);
}

// A library tile drawn on the piece's own lines. Still by default; `live` moves
// this tile only, for the hovered or selected one, so the library never animates
// a hundred tiles at once.
export default function PatternShapeTile({ patternId, palette, piece, live = false, waitForPicture, fallback = null }) {
  const ref = useRef(null);
  const picture = useRef(null);
  const [failed, setFailed] = useState(null);
  const colors = palette.join();
  // New card evidence can change a visible tile's alias without a hover or
  // layout change. Only track the bank-specific part of the source lookup.
  const bankSource = waitForPicture ? bankPreviewPatternId(patternId) : null;
  const runs = failed?.patternId !== patternId || failed?.colors !== colors || failed?.piece !== piece;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const look = { patternId, palette: colors.split(',') };
    let frame = 0; let last = 0; let began = 0; let seen = typeof IntersectionObserver === 'undefined';
    let giveBack; let painted = false; let disposed = false;
    const previous = picture.current;
    // A card change can resolve the same name to a different built-in.
    let hasPicture = previous?.canvas === canvas && previous.piece === piece && previous.colors === colors
      && previous.patternId === patternId && previous.scope === waitForPicture
      && (!waitForPicture || previous.source === resolvePreviewPatternId(patternId));
    if (!hasPicture) picture.current = null;
    else if (!live && waitForPicture) {
      painted = previous.still || Boolean(previous.restore?.());
      previous.restore = null;
      previous.still = painted;
    }
    const draw = elapsed => {
      if (waitForPicture && hasPicture && picture.current.still
        && picture.current.source === resolvePreviewPatternId(patternId)) {
        if (!elapsed) return;
        picture.current.restore = keepStill(ctx);
      }
      if (!paintTile(ctx, look, piece, fullMoment(look, piece) + elapsed)) {
        picture.current = null; hasPicture = false;
        setFailed({ patternId, colors, piece });
        return;
      }
      if (!hasPicture) { picture.current = { canvas, piece, colors, patternId, scope: waitForPicture }; hasPicture = true; }
      picture.current.still = elapsed === 0;
      if (!elapsed && waitForPicture) picture.current.source = resolvePreviewPatternId(patternId);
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
    const invalidate = () => { picture.current = null; hasPicture = false; painted = false; };
    const restored = () => { invalidate(); if (seen) start(); };
    if (waitForPicture) {
      canvas.addEventListener('contextlost', invalidate);
      canvas.addEventListener('contextrestored', restored);
    }
    const size = new ResizeObserver(([{ contentRect: box }]) => {
      if (disposed) return;
      const density = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(box.width * density);
      const height = Math.round(box.height * density);
      // Even assigning the same size blanks the picture on hover.
      if (canvas.width !== width || canvas.height !== height) {
        invalidate();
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
    return () => {
      disposed = true; giveBack?.(); cancelAnimationFrame(frame); size.disconnect(); watch?.disconnect();
      if (waitForPicture) {
        canvas.removeEventListener('contextlost', invalidate);
        canvas.removeEventListener('contextrestored', restored);
      }
    };
  }, [patternId, colors, piece, live, runs, waitForPicture, bankSource]);
  return runs ? <canvas ref={ref} className="pmcard-shape" data-testid="pattern-tile-shape" aria-hidden="true" /> : fallback;
}
