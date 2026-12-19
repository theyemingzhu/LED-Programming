import { useRef, useState } from 'react';
import {
  TAKE_HOLD_MS, paintEndStroke, paintHoldEnd, paintHoldStart, paintStroke, paintTap, usePaintLive,
} from './paintLiveStore.js';
import '../paint-live.css';

const MOVE_PX = 7; // a press that stays this close is a tap or a hold, not a drag
const clockNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// Paint live's touch surface. It sits over the artwork while the mode is on,
// so every press and drag is a gesture of light, never a click on a strip:
//   drag   a trail (a comet with a tail)
//   tap    a ripple growing from the point
//   press and hold (about 0.4 s, without moving)   light it all, until you let go
// The first moments of a press are not yet any of these, so nothing shows until
// it is clear which one it is. The gesture is told to the store with artwork
// points and the clock; the canvas draws what it makes (LayoutCanvas).
export function PaintLiveTouch({ svgRef, scale, spaceRef, strips, centre }) {
  const paint = usePaintLive();
  const dragRef = useRef(null);
  const [finger, setFinger] = useState(null);
  const pointAt = event => {
    const matrix = svgRef.current?.getScreenCTM()?.inverse();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix) : null;
  };
  const finish = (event, cancelled) => {
    const g = dragRef.current;
    if (!g || g.id !== event.pointerId) return;
    dragRef.current = null;
    clearTimeout(g.timer);
    setFinger(null);
    const now = clockNow();
    if (g.stroke) {
      const point = pointAt(event) || g.last;
      if (!cancelled && point) paintStroke(point, now, strips);
      paintEndStroke(now);
    } else if (g.holding) {
      paintHoldEnd(now);
    } else if (!cancelled) {
      paintTap(g.start, now, strips);
    }
  };
  const begin = event => {
    if (spaceRef?.current || event.button > 0) return;
    const point = pointAt(event);
    if (!point) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const g = { id: event.pointerId, start: point, last: point, x: event.clientX, y: event.clientY, startedAt: clockNow(), stroke: false, holding: false, timer: 0 };
    g.timer = setTimeout(() => {
      if (dragRef.current !== g || g.stroke) return;
      g.holding = true;
      paintHoldStart(g.start, clockNow(), strips);
    }, TAKE_HOLD_MS);
    dragRef.current = g;
    setFinger(point);
  };
  const move = event => {
    const g = dragRef.current;
    if (!g || g.id !== event.pointerId) return;
    const point = pointAt(event);
    if (!point) return;
    g.last = point;
    setFinger(point);
    if (g.holding) return;
    if (!g.stroke) {
      if (Math.hypot(event.clientX - g.x, event.clientY - g.y) < MOVE_PX) return;
      g.stroke = true;
      clearTimeout(g.timer);
      paintStroke(g.start, g.startedAt, strips);
    }
    paintStroke(point, clockNow(), strips);
  };
  const folds = paint.fold > 1 && centre
    ? Array.from({ length: paint.fold }, (_, k) => {
      const angle = (Math.PI * 2 * k) / paint.fold - Math.PI / 2;
      const reach = scale * 4000;
      return { k, x: centre.x + Math.cos(angle) * reach, y: centre.y + Math.sin(angle) * reach };
    })
    : [];
  return (
    <g className="lw-paint-live" data-testid="paint-live-touch" data-recording={paint.recording ? 'true' : 'false'} data-fold={paint.fold}>
      {folds.map(line => (
        <line key={line.k} x1={centre.x} y1={centre.y} x2={line.x} y2={line.y} className="lw-paint-fold" strokeWidth={scale * 0.8} pointerEvents="none"/>
      ))}
      {centre && <circle cx={centre.x} cy={centre.y} r={scale * 5} className="lw-paint-centre" strokeWidth={scale * 1.2} pointerEvents="none"/>}
      <rect data-testid="paint-live-surface" x={-100000} y={-100000} width={200000} height={200000} fill="transparent"
            style={{ touchAction: 'none', cursor: 'crosshair' }}
            onPointerDown={begin} onPointerMove={move} onPointerUp={event => finish(event, false)} onPointerCancel={event => finish(event, true)}
            onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
            onContextMenu={event => event.preventDefault()}/>
      {finger && <circle cx={finger.x} cy={finger.y} r={scale * 7} className="lw-paint-finger" strokeWidth={scale * 1.4} pointerEvents="none"/>}
    </g>
  );
}
