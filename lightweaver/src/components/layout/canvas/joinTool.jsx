import { useCallback, useEffect, useState } from 'react';
import { joinMeets, joinProblem } from '../../../lib/joinStrips.js';

// The Join tool: click one strip, then another, and they are one strip. The
// first click picks where the data comes from; until the second, a dashed line
// runs from its last LED to the pointer, or to the end of the strip under it.
export function useJoinTool({ enabled, strips, wiring, locked, joinStrips, selectStrip, showNote, hoverStripId, cursor }) {
  const [firstId, setFirstId] = useState(null);
  useEffect(() => { setFirstId(null); }, [enabled]);
  const first = enabled && firstId ? strips.find(strip => strip.id === firstId) : null;

  const onPointerDown = useCallback(event => {
    if (!enabled || event.button !== 0) return false;
    event.preventDefault();
    const hit = event.target?.closest?.('[data-strip-path]')?.getAttribute('data-strip-path');
    if (!hit) { setFirstId(null); return true; }
    if (locked) { showNote?.('Unlock wiring to join strips'); return true; }
    if (!first) { setFirstId(hit); selectStrip(hit); return true; }
    if (hit === first.id) return true;
    const made = joinStrips(first.id, hit);
    if (!made.ok) { showNote?.(made.error); return true; }
    setFirstId(null);
    showNote?.(`Joined into ${made.name}, ${made.count} LEDs.${made.clearedPoints ? ' Its reflection points were cleared.' : ''}`, { undo: true });
    return true;
  }, [enabled, locked, first, joinStrips, selectStrip, showNote]);

  let line = null;
  if (first) {
    const over = hoverStripId && hoverStripId !== first.id ? strips.find(strip => strip.id === hoverStripId) : null;
    const meets = over && !joinProblem(strips, wiring, first.id, over.id) ? joinMeets(first, over, wiring) : null;
    const from = joinMeets(first, first, wiring)?.from;
    if (meets) line = { from: meets.from, to: meets.to, meets: true };
    else if (from && cursor) line = { from, to: cursor, meets: false };
  }
  const hint = !enabled ? '' : first ? `Now click the strip that follows ${first.name || 'it'}` : 'Click the first strip to join';
  return { onPointerDown, line, hint };
}

export function JoinLine({ line, unit }) {
  if (!line) return null;
  return (
    <g className="join-line" pointerEvents="none" data-testid="join-line" data-meets={line.meets || undefined}>
      <line x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y}
            strokeWidth={unit * 1.8} strokeDasharray={`${unit * 4} ${unit * 3}`} strokeLinecap="round"/>
      <circle cx={line.from.x} cy={line.from.y} r={unit * 5} strokeWidth={unit * 1.4}/>
      {line.meets && <circle cx={line.to.x} cy={line.to.y} r={unit * 5} strokeWidth={unit * 1.4}/>}
    </g>
  );
}
