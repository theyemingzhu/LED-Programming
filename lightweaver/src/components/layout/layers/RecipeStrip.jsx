import { useEffect, useRef } from 'react';
import { renderBuiltPattern } from '../../../lib/builtPattern.js';

// A built recipe drawn as a moving strip of lights on a small canvas. Every
// strip on the page shares one animation clock, so they move together and cost
// one requestAnimationFrame. With reduced motion each strip draws one frame.

const strips = new Set();
let frame = 0;
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

function draw(strip, t) {
  const canvas = strip.canvas;
  if (!canvas || !strip.recipe) return;
  const width = canvas.clientWidth || 120;
  const height = canvas.clientHeight || 12;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const count = strip.lights;
  const bytes = renderBuiltPattern(strip.recipe, count, t, strip.bytes);
  strip.bytes = bytes;
  const w = canvas.width / count;
  for (let i = 0; i < count; i += 1) {
    ctx.fillStyle = `rgb(${bytes[i * 3]},${bytes[i * 3 + 1]},${bytes[i * 3 + 2]})`;
    ctx.fillRect(Math.floor(i * w), 0, Math.ceil(w) + 1, canvas.height);
  }
}

function tick(now) {
  frame = 0;
  const t = now / 1000;
  strips.forEach(strip => draw(strip, t));
  if (strips.size && !reduced()) frame = requestAnimationFrame(tick);
}

function start() {
  if (!frame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(tick);
}

export function RecipeStrip({ recipe, lights = 60, className = '', testId, label }) {
  const ref = useRef(null);
  const strip = useRef({ canvas: null, recipe: null, lights, bytes: null });
  strip.current.recipe = recipe;
  strip.current.lights = lights;
  useEffect(() => {
    const entry = strip.current;
    entry.canvas = ref.current;
    strips.add(entry);
    start();
    return () => { strips.delete(entry); };
  }, []);
  // A still page (reduced motion) redraws when the recipe changes.
  useEffect(() => { if (reduced()) draw(strip.current, 4); else start(); }, [recipe]);
  return <canvas ref={ref} className={`pb-strip ${className}`} data-testid={testId} role={label ? 'img' : undefined}
                 aria-label={label} aria-hidden={label ? undefined : 'true'}/>;
}
