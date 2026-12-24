import { useEffect, useRef } from 'react';

// One clock for every small show picture on screen, about 15 pictures a second:
// the light moves slowly, and six pictures drawn together stay cheap.
const FRAME_MS = 66;
const painters = new Set();
let handle = 0; let last = 0;

function tick(now) {
  handle = painters.size ? requestAnimationFrame(tick) : 0;
  if (now - last < FRAME_MS) return;
  last = now;
  for (const paint of painters) paint(now / 1000);
}

export const prefersStill = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Calls `paint(seconds)` while mounted; once only when the owner asked for less motion. */
export function useShowClock(paint) {
  const latest = useRef(paint);
  latest.current = paint;
  useEffect(() => {
    if (prefersStill()) return undefined;
    const run = seconds => latest.current(seconds);
    painters.add(run);
    if (!handle) handle = requestAnimationFrame(tick);
    return () => { painters.delete(run); };
  }, []);
}
