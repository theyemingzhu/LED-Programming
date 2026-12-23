import { formatClock, rulerTicks, timeToX, xToTime } from '../../../lib/timelineLayout.js';
import { trackPointer } from './trackPointer.js';

// Room for the playhead's flag, and for one number with its gap.
export const FLAG_PX = 40;
const LABEL_PX = 28;

// Time marks. Pressing or dragging on it scrubs the playhead.
export function TimelineRuler({ totalMs, pxPerSecond, onScrub, headMs = null }) {
  const ticks = rulerTicks(totalMs, pxPerSecond);
  // Small marks between the numbers, drawn as one repeating background.
  const stepMs = ticks.length > 1 ? ticks[1].ms - ticks[0].ms : 0;
  const parts = { 15: 3, 30: 6, 60: 6, 120: 4 }[stepMs / 1000] || 5;
  const small = stepMs ? { '--tl-small-tick': `${timeToX(stepMs, pxPerSecond) / parts}px` } : undefined;
  // The number the playhead's flag stands on steps aside.
  const headX = headMs === null ? null : timeToX(headMs, pxPerSecond);
  const flipped = headX !== null && timeToX(totalMs, pxPerSecond) - headX < FLAG_PX;
  const under = x => headX !== null && x + LABEL_PX > headX - (flipped ? FLAG_PX : 0) && x < headX + (flipped ? 0 : FLAG_PX);
  const scrubAt = (event, element) => {
    const box = element.getBoundingClientRect();
    onScrub(Math.max(0, Math.min(totalMs, xToTime(event.clientX - box.left, pxPerSecond))));
  };
  const down = event => {
    if (event.button !== 0) return;
    const element = event.currentTarget;
    scrubAt(event, element);
    trackPointer(event, { threshold: 0, onMove: (_dx, _dy, next) => scrubAt(next, element) });
  };
  return (
    <div className="tl-ruler" style={small} data-testid="timeline-ruler" onPointerDown={down} title="Click or drag to move the playhead">
      {ticks.map(tick => (
        <span key={tick.ms} className={`tl-tick${under(timeToX(tick.ms, pxPerSecond)) ? ' is-under' : ''}`} style={{ left: timeToX(tick.ms, pxPerSecond) }}>{formatClock(tick.ms)}</span>
      ))}
    </div>
  );
}
