import { formatClock, rulerTicks, timeToX, xToTime } from '../../../lib/timelineLayout.js';
import { trackPointer } from './trackPointer.js';

// Time marks. Pressing or dragging on it scrubs the playhead.
export function TimelineRuler({ totalMs, pxPerSecond, onScrub }) {
  const ticks = rulerTicks(totalMs, pxPerSecond);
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
    <div className="tl-ruler" data-testid="timeline-ruler" onPointerDown={down} title="Click or drag to move the playhead">
      {ticks.map(tick => (
        <span key={tick.ms} className="tl-tick" style={{ left: timeToX(tick.ms, pxPerSecond) }}>{formatClock(tick.ms)}</span>
      ))}
    </div>
  );
}
