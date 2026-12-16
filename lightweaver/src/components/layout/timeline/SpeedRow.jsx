import { useRef, useState } from 'react';
import { MAX_MOMENT_SPEED, MAX_MOMENT_SPEED_POINTS, MIN_MOMENT_SPEED } from '../../../lib/cardPlaylist.js';
import { changeTenthsFromX, movePoint, timeToX, formatFade } from '../../../lib/timelineLayout.js';
import { trackPointer } from './trackPointer.js';

const MIN_Y = 8;
const MAX_Y = 92;
const SPAN = Math.log2(MAX_MOMENT_SPEED / MIN_MOMENT_SPEED); // 4 doublings, 100% in the middle
// 400% at the top, 25% at the bottom, on a log scale so 50% and 200% sit the same distance from 100%.
const yFor = rate => MAX_Y - (Math.log2(rate / MIN_MOMENT_SPEED) / SPAN) * (MAX_Y - MIN_Y);
const rateAtY = (y, height) => {
  const clamped = Math.max(MIN_Y / 100 * height, Math.min(MAX_Y / 100 * height, y));
  const share = (MAX_Y / 100 * height - clamped) / ((MAX_Y - MIN_Y) / 100 * height);
  return Math.max(MIN_MOMENT_SPEED, Math.min(MAX_MOMENT_SPEED, Math.round(MIN_MOMENT_SPEED * 2 ** (share * SPAN))));
};

// The Speed row of the selected Moment: how fast its patterns run, a line of
// points from 25 to 400 percent with 100 in the middle. Double-click the line
// to add a point, drag a point, double-click it or press Delete to remove it,
// drag it off the row to remove it.
export function SpeedRow({ moment, rect, pxPerSecond, actions }) {
  const spanRef = useRef(null);
  const [draft, setDraft] = useState(null); // { index, at, rate }
  const [selected, setSelected] = useState(null);
  const points = moment.speed.map(point => ({ at: point.atMs / 100, rate: point.rate }));
  const shown = draft ? points.map((point, index) => (index === draft.index ? { at: draft.at, rate: draft.rate } : point)) : points;
  const full = points.length >= MAX_MOMENT_SPEED_POINTS;
  const width = rect.w;
  const toX = tenths => timeToX(tenths * 100, pxPerSecond);
  const sorted = [...shown].sort((a, b) => a.at - b.at);
  const line = sorted.length
    ? [{ at: 0, rate: sorted[0].rate }, ...sorted, { at: moment.seconds * 10, rate: sorted[sorted.length - 1].rate }]
    : [{ at: 0, rate: 100 }, { at: moment.seconds * 10, rate: 100 }];

  // The value sits beside its point, never on it: right of the point (left of
  // it near the end of the Moment), in the half of the row the point is not in.
  const TIP_W = 72;
  const tipStyle = point => {
    const x = toX(point.at);
    const left = x + 10 + TIP_W <= width ? x + 10 : Math.max(0, x - 10 - TIP_W);
    return yFor(point.rate) < 50 ? { left, top: 'auto', bottom: 2 } : { left, top: 2 };
  };
  const local = event => {
    const box = spanRef.current.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, height: box.height };
  };
  const pointFrom = event => {
    const { x, y, height } = local(event);
    return { at: changeTenthsFromX(x, pxPerSecond, moment.seconds), rate: rateAtY(y, height) };
  };
  const addAt = event => {
    if (full) return;
    actions.setSpeed([...points, pointFrom(event)].sort((a, b) => a.at - b.at));
  };
  const remove = index => { setSelected(null); actions.setSpeed(points.filter((_, i) => i !== index)); };
  const startPoint = (event, index) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    setSelected(index);
    trackPointer(event, {
      threshold: 0,
      onMove: (_dx, _dy, next) => setDraft({ index, ...pointFrom(next) }),
      onEnd: ({ event: next, moved, cancelled }) => {
        setDraft(null);
        if (cancelled || !moved) return;
        const { y, height } = local(next);
        // Dragged well off the row: the point goes.
        if (y < -height || y > height * 2) { remove(index); return; }
        const point = pointFrom(next);
        // The list is re-sorted, so the old index may name another point now.
        setSelected(null);
        actions.setSpeed(movePoint(points, index, point));
      },
    });
  };

  return (
    <div className="tl-row tl-speed-row" data-testid="timeline-speed">
      <div className="tl-gutter">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M1.5 9.5a4.5 4.5 0 1 1 9 0M6 9.5 8.6 5.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>
        <span className="tl-gutter-name">Speed</span>
      </div>
      <div className="tl-track">
        <div className="tl-span tl-speed-span" ref={spanRef} style={{ left: rect.x, width }} data-timeline-drop="speed"
             onDoubleClick={addAt} title={full ? '16 points is the most' : 'Double-click to add a point'}
             tabIndex={0} aria-label="Speed points, 25 to 400 percent. Delete removes the selected point."
             onKeyDown={event => { if ((event.key === 'Delete' || event.key === 'Backspace') && selected !== null) { event.preventDefault(); remove(selected); } }}>
          <svg className="tl-bright-svg" width={width} height="100%" role="img" aria-label="Speed over the Moment, 100 percent in the middle">
            <line className="tl-bright-top" x1="0" x2={width} y1={`${yFor(100)}%`} y2={`${yFor(100)}%`}/>
            {line.slice(1).map((point, i) => {
              const prev = line[i];
              return <line key={i} className="tl-speed-line" x1={toX(prev.at)} y1={`${yFor(prev.rate)}%`} x2={toX(point.at)} y2={`${yFor(point.rate)}%`}/>;
            })}
            {shown.map((point, index) => (
              <g key={index}>
                <circle className="tl-bright-hit" cx={toX(point.at)} cy={`${yFor(point.rate)}%`} r="9" data-testid={`timeline-speed-point-${index}`}
                        onPointerDown={event => startPoint(event, index)}
                        onClick={event => event.stopPropagation()}
                        onDoubleClick={event => { event.stopPropagation(); remove(index); }}/>
                <circle className={`tl-speed-point${selected === index ? ' is-selected' : ''}`} cx={toX(point.at)} cy={`${yFor(point.rate)}%`} r="4" pointerEvents="none"/>
              </g>
            ))}
          </svg>
          {draft && <span className="tl-tip" role="status" style={tipStyle(draft)}>{`${formatFade(draft.at * 100)} s, ${draft.rate}%`}</span>}
          {!draft && selected !== null && shown[selected] && <span className="tl-tip" role="status" style={tipStyle(shown[selected])}>{`${shown[selected].rate}%`}</span>}
          {full && <span className="tl-note tl-note-corner" role="status">16 points is the most</span>}
        </div>
      </div>
    </div>
  );
}
