import { useCallback, useEffect, useRef, useState } from 'react';
import { PREVIEW_FRAME_MS } from '../../../lib/previewVisuals.js';
import { advanceTime } from '../../../lib/timelineClock.js';

// The playhead: time in ms, play and pause, driven by requestAnimationFrame.
// `loop` is { startMs, endMs } to stay inside one Moment, or null. The time
// `rate` runs it faster (the 20 second look at the whole show). The time
// is published about 30 times a second; the exact one is on `timeRef`.
export function useTimelineClock({ totalMs, end, loop, rate = 1 }) {
  const [tMs, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timeRef = useRef(0);
  const ctx = useRef({ totalMs, end, loop, rate });
  ctx.current = { totalMs, end, loop, rate };

  useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    let previous = null;
    let published = 0;
    const tick = now => {
      if (previous !== null) {
        const step = advanceTime(timeRef.current, Math.min(250, now - previous) * ctx.current.rate, ctx.current);
        timeRef.current = step.tMs;
        if (now - published >= PREVIEW_FRAME_MS || step.ended) { published = now; setT(step.tMs); }
        if (step.ended) { setPlaying(false); return; }
      }
      previous = now;
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing]);

  const seek = useCallback(ms => { timeRef.current = Math.max(0, ms); setT(timeRef.current); }, []);
  const play = useCallback(() => setPlaying(true), []);
  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => setPlaying(value => !value), []);
  return { tMs, playing, seek, play, pause, toggle, timeRef };
}
