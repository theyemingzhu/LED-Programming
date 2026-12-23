import { useRef, useState } from 'react';
import { MAX_MOMENT_BRIGHTNESS_POINTS } from '../../../lib/cardPlaylist.js';
import { changeTenthsFromX, movePoint, timeToX, formatFade } from '../../../lib/timelineLayout.js';
import { trackPointer } from './trackPointer.js';
import { CurveShape, wholeLine } from './CurveShapes.jsx';
import { LwIcon } from '../../icons/lwIcons.jsx';

const REST = { level: 100 };
const MIN_Y = 8;
const MAX_Y = 92;
const yFor = level => MAX_Y - ((level - 5) / 95) * (MAX_Y - MIN_Y);

// The Brightness row of the selected Moment: a line of points, 5 to 100 percent,
// where the top is 100. Click the line to add a point, drag a point, double-click
// or Delete to remove one.
function BrightnessSpan({ moment, rect, pxPerSecond, actions }) {
  const spanRef = useRef(null);
  const [draft, setDraft] = useState(null); // { index, at, level }
  const [selected, setSelected] = useState(null);
  const points = moment.brightness.map(point => ({ at: point.atMs / 100, level: point.level }));
  const shown = draft ? points.map((point, index) => (index === draft.index ? { at: draft.at, level: draft.level } : point)) : points;
  const full = points.length >= MAX_MOMENT_BRIGHTNESS_POINTS;
  const width = rect.w;
  const toX = tenths => timeToX(tenths * 100, pxPerSecond);
  const line = wholeLine(shown, moment.seconds, REST);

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
    <div className="tl-span tl-bright-span" ref={spanRef} style={{ left: rect.x, width }} data-timeline-drop="brightness"
         onClick={addAt} title={full ? '16 points is the most' : 'Click the line to add a point'}
         tabIndex={0} aria-label="Brightness points. Delete removes the selected point."
         onKeyDown={event => { if ((event.key === 'Delete' || event.key === 'Backspace') && selected !== null) { event.preventDefault(); remove(selected); } }}>
      <CurveShape line={line} toX={toX} toY={point => yFor(point.level)} width={width} rest={MIN_Y} floor={100}/>
      <svg className="tl-bright-svg" width={width} height="100%" role="img" aria-label="Brightness over the Moment, 100 percent at the top">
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

// The Brightness row runs the length of the show. The selected Moment's line is
// edited here; the others are drawn quietly, and a click on one selects it.
export function BrightnessRow({ moments, moment, rect, pxPerSecond, actions, onSelect }) {
  return (
    <div className="tl-row tl-bright-row" data-testid="timeline-brightness">
      <div className="tl-gutter">
        <i className="tl-gutter-icon" aria-hidden="true"><LwIcon name="sun"/></i>
        <span className="tl-gutter-name">Brightness</span>
      </div>
      <div className="tl-track">
        {moments.filter(item => item.id !== moment?.id).map(item => {
          const width = timeToX(item.lengthMs, pxPerSecond);
          const line = wholeLine((item.brightness || []).map(point => ({ at: point.atMs / 100, level: point.level })), item.seconds, REST);
          return (
            <span key={item.id} className="tl-curve-rest" aria-hidden="true" onClick={() => onSelect(item.id)} style={{ left: timeToX(item.startMs, pxPerSecond), width }}>
              <CurveShape line={line} toX={tenths => timeToX(tenths * 100, pxPerSecond)} toY={point => yFor(point.level)} width={width} rest={MIN_Y} floor={100}/>
            </span>
          );
        })}
        {moment && rect && <BrightnessSpan key={moment.id} moment={moment} rect={rect} pxPerSecond={pxPerSecond} actions={actions}/>}
      </div>
    </div>
  );
}
