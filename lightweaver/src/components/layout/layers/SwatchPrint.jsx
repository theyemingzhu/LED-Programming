import { useEffect, useRef, useState } from 'react';
import { motionPlayer, motionPrint, printKey, PRINT_LIGHTS } from '../../../lib/swatchMotionPrint.js';

// The face of a swatch tile: its motion print (lib/swatchMotionPrint.js), and,
// while the pointer is on the tile, the pattern itself playing along the tile.
// It sits over the tile's gradient, which stays underneath as the fallback for
// a pattern with no print and while prints are still being drawn.

// Prints are drawn a few at a time when the page is idle, so opening the panel never stalls.
const queue = [];
let scheduled = false;
const SLICE_MS = 8;

function pump(deadline) {
  scheduled = false;
  const started = performance.now();
  // A card streaming live can keep the page busy through every idle timeout.
  // Timed-out callbacks have zero remaining time. Give them the same short
  // slice as the timer fallback so the preview queue still advances.
  const timeLeft = () => (deadline?.timeRemaining && !deadline.didTimeout
    ? deadline.timeRemaining()
    : SLICE_MS - (performance.now() - started));
  while (queue.length && timeLeft() > 1) {
    const job = queue.shift();
    if (!job.cancelled) job.done(motionPrint(job.input));
  }
  if (queue.length) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') window.requestIdleCallback(pump, { timeout: 400 });
  else setTimeout(() => pump(null), 16);
}

function requestPrint(input, done) {
  const job = { input, done, cancelled: false };
  queue.push(job);
  schedule();
  return () => { job.cancelled = true; };
}

const reducedMotion = () => {
  try { return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true; } catch { return false; }
};

export function SwatchPrint({ patternId, palette, look = null, speed = 1, playing = false }) {
  const canvasRef = useRef(null);
  const [print, setPrint] = useState(null);
  const key = printKey({ patternId, palette, speed, look });

  useEffect(() => {
    setPrint(null);
    return requestPrint({ patternId, palette, speed, look }, setPrint);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Still: the print. Playing: one line of lights across the tile, moving.
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext?.('2d');
    if (!canvas || !context || !print) return undefined;
    const drawPrint = () => {
      canvas.width = print.width;
      canvas.height = print.height;
      context.putImageData(new ImageData(print.data, print.width, print.height), 0, 0);
    };
    if (!playing || reducedMotion()) { drawPrint(); return undefined; }
    const play = motionPlayer({ patternId, palette, speed, look, gain: print.gain });
    if (!play) { drawPrint(); return undefined; }
    canvas.width = PRINT_LIGHTS;
    canvas.height = 1;
    const row = new ImageData(PRINT_LIGHTS, 1);
    let frame = 0;
    const started = performance.now();
    const tick = now => {
      const column = play((now - started) / 1000);
      if (column) { row.data.set(column); context.putImageData(row, 0, 0); }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => { window.cancelAnimationFrame(frame); drawPrint(); };
  }, [print, playing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!print) return null;
  return <canvas ref={canvasRef} className="ptn-print" aria-hidden="true" data-testid="swatch-print"
                 data-playing={playing ? 'true' : undefined}/>;
}
