import { useRef, useState } from 'react';
import { MAX_MOMENT_BRIGHTNESS_POINTS } from '../../../lib/cardPlaylist.js';
import { changeTenthsFromX, movePoint, timeToX, formatFade } from '../../../lib/timelineLayout.js';
import { trackPointer } from './trackPointer.js';

const MIN_Y = 8;
const MAX_Y = 92;
const yFor = level => MAX_Y - ((level - 5) / 95) * (MAX_Y - MIN_Y);

// The Brightness row of the selected Moment: a line of points, 5 to 100 percent,
// where the top is 100. Click the line to add a point, drag a point, double-click
// or Delete to remove one.
export function BrightnessRow({ moment, rect, pxPerSecond, actions }) {
  const spanRef = useRef(null);
  const [draft, setDraft] = useState(null); // { index, at, level }
  const [selected, setSelected] = useState(null);
  const points = moment.brightness.map(point => ({ at: point.atMs / 100, level: point.level }));
  const shown = draft ? points.map((point, index) => (index === draft.index ? { at: draft.at, level: draft.level } : point)) : points;
  const full = points.length >= MAX_MOMENT_BRIGHTNESS_POINTS;
  const width = rect.w;
  const toX = tenths => timeToX(tenths * 100, pxPerSecond);
  const sorted = [...shown].sort((a, b) => a.at - b.at);
  const line = sorted.length ? [{ at: 0, level: sorted[0].level }, ...sorted, { at: moment.seconds * 10, level: sorted[sorted.length - 1].level }] : [{ at: 0, level: 100 }, { at: moment.seconds * 10, level: 100 }];

  const local = event => {
    const box = spanRef.current.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, height: box.height };
  };
  const pointFrom = event => {
    const { x, y, height } = local(event);
    const clampedY = Math.max(MIN_Y / 100 * height, Math.min(MAX_Y / 100 * height, y));
    const level = Math.round(5 + ((MAX_Y / 100 * height - clampedY) / ((MAX_Y - MIN_Y) / 100 * height)) * 95);
    return { at: changeTenthsFromX(x, pxPerSecond, moment.seconds), level: Math.max(5, Math.min(100, level)) };
  };

  const addAt = event => {
    if (full) return;
    const { x, y, height } = local(event);
    const point = pointFrom(event);
    // Only near the line itself, so a stray click on the row does not add a point.
    const lineLevelY = (() => {
      const level = brightnessLevelOn(line, point.at);
      return yFor(level) / 100 * height;
    })();
    if (Math.abs(y - lineLevelY) > 10 && x >= 0) return;
    actions.setBrightness(addPoint(points, point));
  };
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
        const point = pointFrom(next);
        // The list is re-sorted, so the old index may name another point now.
        setSelected(null);
        actions.setBrightness(movePoint(points, index, point));
      },
    });
  };
  const remove = index => { setSelected(null); actions.setBrightness(points.filter((_, i) => i !== index)); };

  return (
    <div className="tl-row tl-bright-row" data-testid="timeline-brightness">
      <div className="tl-gutter">
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><circle cx="6" cy="6" r="2.2" fill="currentColor"/><path d="M6 .8v1.6M6 9.6v1.6M.8 6h1.6M9.6 6h1.6M2.3 2.3l1.1 1.1M8.6 8.6l1.1 1.1M2.3 9.7l1.1-1.1M8.6 3.4l1.1-1.1" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/></svg>
        <span className="tl-gutter-name">Brightness</span>
      </div>
      <div className="tl-track">
        <div className="tl-span tl-bright-span" ref={spanRef} style={{ left: rect.x, width }} data-timeline-drop="brightness"
             onClick={addAt} title={full ? '16 points is the most' : 'Click the line to add a point'}
             tabIndex={0} aria-label="Brightness points. Delete removes the selected point."
             onKeyDown={event => { if ((event.key === 'Delete' || event.key === 'Backspace') && selected !== null) { event.preventDefault(); remove(selected); } }}>
          <svg className="tl-bright-svg" width={width} height="100%" role="img" aria-label="Brightness over the Moment, 100 percent at the top">
            <line className="tl-bright-top" x1="0" x2={width} y1={`${MIN_Y}%`} y2={`${MIN_Y}%`}/>
            {line.slice(1).map((point, i) => {
              const prev = line[i];
              return <line key={i} className="tl-bright-line" x1={toX(prev.at)} y1={`${yFor(prev.level)}%`} x2={toX(point.at)} y2={`${yFor(point.level)}%`}/>;
            })}
            {shown.map((point, index) => (
              <g key={index}>
                <circle className="tl-bright-hit" cx={toX(point.at)} cy={`${yFor(point.level)}%`} r="9" data-testid={`timeline-bright-point-${index}`}
                        onPointerDown={event => startPoint(event, index)}
                        onClick={event => event.stopPropagation()}
                        onDoubleClick={event => { event.stopPropagation(); remove(index); }}/>
                <circle className={`tl-bright-point${selected === index ? ' is-selected' : ''}`} cx={toX(point.at)} cy={`${yFor(point.level)}%`} r="4" pointerEvents="none"/>
              </g>
            ))}
          </svg>
          {draft && <span className="tl-tip" role="status">{`${formatFade(draft.at * 100)} s, ${draft.level}%`}</span>}
          {full && <span className="tl-note tl-note-corner" role="status">16 points is the most</span>}
        </div>
      </div>
    </div>
  );
}

function addPoint(points, point) {
  return [...points, point].sort((a, b) => a.at - b.at);
}

function brightnessLevelOn(line, at) {
  for (let i = 0; i + 1 < line.length; i += 1) {
    if (at >= line[i].at && at <= line[i + 1].at) {
      const span = line[i + 1].at - line[i].at;
      return span === 0 ? line[i + 1].level : line[i].level + ((line[i + 1].level - line[i].level) * (at - line[i].at)) / span;
    }
  }
  return line[line.length - 1].level;
}
