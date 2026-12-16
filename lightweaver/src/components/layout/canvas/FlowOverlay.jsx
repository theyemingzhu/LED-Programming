import { useCallback, useMemo, useRef, useState } from 'react';
import { activeGrouping, effectiveFlow, setLayerFlow } from '../../../lib/groupings.js';
import { flowGuide, flowLightPositions } from '../../../lib/layerFlow.js';
import { useGroupings } from '../hooks/useGroupings.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useFlowShown } from '../layers/flowStore.js';
import { overlayHistoryStep } from '../layers/overlayStore.js';

// What the canvas needs to draw the selected layer's flow: its arrow (straight)
// or its centre dot (from the centre, around), and a writer for them. A drag
// is one Undo step. Null when no layer with a flow is selected.
export function useFlowCanvas({ strips, enabled }) {
  const { projectId } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const shown = useFlowShown();
  const grouping = activeGrouping(groupings);
  const layerId = enabled && shown && grouping && shown.groupingId === grouping.id ? shown.layerId : null;
  const flow = layerId ? effectiveFlow(grouping, layerId) : null;
  const groupingId = grouping?.id || null;
  const pixels = useMemo(
    () => (flow ? flowLightPositions(grouping, layerId, strips) : []),
    [flow, grouping, layerId, strips],
  );
  const onChange = useCallback(next => {
    if (!groupingId || !layerId) return;
    update(current => setLayerFlow(current, groupingId, layerId, next), { history: overlayHistoryStep(`flow:${layerId}`) });
  }, [update, groupingId, layerId]);
  return flow && pixels.length ? { layerId, flow, pixels, onChange } : null;
}

const degrees = radians => ((radians * 180) / Math.PI + 360) % 360;
// A drag lands on a straight direction when it is within a few degrees of one.
const snapAngle = angle => {
  const near = [0, 90, 180, 270, 360].find(item => Math.abs(angle - item) < 4);
  return near == null ? Math.round(angle) : near % 360;
};

// The handles of one flow, in artwork units so they stay put when the view
// zooms; line weights and handle sizes follow the screen through `scale`.
// Straight: an arrow through the lights, its head drags to set the angle.
// From the centre and Around: a dot at the centre drags to move it; double-click
// puts it back in the middle of the lights.
export function FlowOverlay({ flow, pixels, svgRef, scale, spaceRef, onChange }) {
  if (flow?.kind === 'path') return <PathFlowOverlay flow={flow} svgRef={svgRef} scale={scale} spaceRef={spaceRef} onChange={onChange}/>;
  return <PointFlowOverlay flow={flow} pixels={pixels} svgRef={svgRef} scale={scale} spaceRef={spaceRef} onChange={onChange}/>;
}

const pathData = points => points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join('');

// Drawn path. Before a line exists the whole canvas takes one stroke: press,
// draw, let go, and that is the path (one Undo step). Once drawn, the line
// shows with a dot where light starts and an arrow where it ends; the Flow
// row's pencil clears it to draw again.
function PathFlowOverlay({ flow, svgRef, scale, spaceRef, onChange }) {
  const [stroke, setStroke] = useState(null);
  const strokeRef = useRef(null);
  const colour = 'var(--accent-hi)';
  const { points } = flowGuide(flow, []);
  const pointAt = event => {
    const matrix = svgRef.current?.getScreenCTM()?.inverse();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix) : null;
  };

  if (!points) {
    const gap = scale * 4;
    const begin = event => {
      if (spaceRef?.current || event.button > 0) return;
      const point = pointAt(event);
      if (!point) return;
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      strokeRef.current = [{ x: point.x, y: point.y }];
      setStroke(strokeRef.current);
    };
    const move = event => {
      const line = strokeRef.current;
      if (!line) return;
      const point = pointAt(event);
      if (!point) return;
      const last = line[line.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < gap) return;
      strokeRef.current = [...line, { x: point.x, y: point.y }];
      setStroke(strokeRef.current);
    };
    const end = () => {
      const line = strokeRef.current;
      strokeRef.current = null;
      setStroke(null);
      if (!line || line.length < 2) return;
      let length = 0;
      for (let index = 1; index < line.length; index++) length += Math.hypot(line[index].x - line[index - 1].x, line[index].y - line[index - 1].y);
      if (length < scale * 16) return;
      onChange({ ...flow, kind: 'path', path: line });
    };
    return (
      <g className="lw-flow" data-testid="flow-path-draw" role="group" aria-label="Draw the flow path. Press and drag across the artwork.">
        <rect x={-1e5} y={-1e5} width={2e5} height={2e5} fill="transparent" style={{ cursor: 'crosshair', touchAction: 'none' }}
              data-testid="flow-path-surface"
              onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
              onClick={event => event.stopPropagation()}/>
        {stroke && stroke.length > 1 && (
          <path d={pathData(stroke)} fill="none" stroke={colour} strokeOpacity="0.9" strokeWidth={scale * 2.5}
                strokeLinecap="round" strokeLinejoin="round" pointerEvents="none"/>
        )}
      </g>
    );
  }

  const ordered = flow.reverse ? [...points].reverse() : points;
  const head = ordered[ordered.length - 1];
  const before = ordered[ordered.length - 2];
  const back = Math.atan2(before.y - head.y, before.x - head.x);
  const wing = scale * 9;
  const barb = side => ({ x: head.x + Math.cos(back + side * 0.5) * wing, y: head.y + Math.sin(back + side * 0.5) * wing });
  const start = ordered[0];
  return (
    <g className="lw-flow" data-testid="flow-path-guide" data-points={String(points.length)} pointerEvents="none"
       aria-label="Flow path. Light starts at the dot and travels to the arrow.">
      <path d={pathData(points)} fill="none" stroke={colour} strokeOpacity="0.85" strokeWidth={scale * 2}
            strokeLinecap="round" strokeLinejoin="round"/>
      <path d={`M${barb(-1).x} ${barb(-1).y}L${head.x} ${head.y}L${barb(1).x} ${barb(1).y}`} fill="none" stroke={colour}
            strokeWidth={scale * 2} strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx={start.x} cy={start.y} r={scale * 5} fill="var(--bg-canvas)" stroke={colour} strokeWidth={scale * 1.5}/>
    </g>
  );
}

function PointFlowOverlay({ flow, pixels, svgRef, scale, spaceRef, onChange }) {
  const dragRef = useRef(null);
  const guide = flowGuide(flow, pixels);
  const pointAt = event => {
    const matrix = svgRef.current?.getScreenCTM()?.inverse();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix) : null;
  };
  const begin = event => {
    if (spaceRef?.current || event.button > 0) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = true;
  };
  const end = () => { dragRef.current = null; };
  const swallow = event => event.stopPropagation();
  const handlers = move => ({
    onPointerDown: begin,
    onPointerMove: event => {
      if (!dragRef.current) return;
      const point = pointAt(event);
      if (point) move(point);
    },
    onPointerUp: end, onPointerCancel: end, onClick: swallow,
  });
  const stroke = 'var(--accent-hi)';

  if (guide.kind === 'straight') {
    const { middle, direction: d } = guide;
    const half = Math.max(guide.half, scale * 24);
    const sign = flow.reverse ? -1 : 1;
    const tail = { x: middle.x - d.x * half * sign, y: middle.y - d.y * half * sign };
    const head = { x: middle.x + d.x * half * sign, y: middle.y + d.y * half * sign };
    const back = Math.atan2(tail.y - head.y, tail.x - head.x);
    const wing = scale * 9;
    const barb = side => ({ x: head.x + Math.cos(back + side * 0.5) * wing, y: head.y + Math.sin(back + side * 0.5) * wing });
    const move = point => {
      const dx = (point.x - middle.x) * sign;
      const dy = (point.y - middle.y) * sign;
      if (Math.hypot(dx, dy) < scale * 4) return;
      onChange({ ...flow, kind: 'straight', angle: snapAngle(degrees(Math.atan2(dy, dx))) });
    };
    return (
      <g className="lw-flow" data-testid="flow-arrow-guide" data-angle={String(flow.angle || 0)} role="group"
         aria-label="Flow direction. Drag the arrow head to turn it.">
        <path d={`M${tail.x} ${tail.y}L${head.x} ${head.y}M${barb(-1).x} ${barb(-1).y}L${head.x} ${head.y}L${barb(1).x} ${barb(1).y}`}
              fill="none" stroke={stroke} strokeOpacity="0.9" strokeWidth={scale * 2} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none"/>
        <g data-testid="flow-arrow-head" transform={`translate(${head.x} ${head.y})`} style={{ cursor: 'grab', touchAction: 'none' }} {...handlers(move)}>
          <title>Drag to turn the flow</title>
          <circle r={scale * 16} fill="transparent"/>
          <circle r={scale * 6} fill="var(--bg-canvas)" stroke={stroke} strokeWidth={scale * 1.5} pointerEvents="none"/>
        </g>
      </g>
    );
  }

  const { centre, reach } = guide;
  const move = point => onChange({ ...flow, centre: { x: point.x, y: point.y } });
  const reset = event => {
    event.stopPropagation();
    const { centre: _drop, ...rest } = flow;
    onChange(rest);
  };
  const rings = flow.kind === 'around' ? [0.5] : [1 / 3, 2 / 3, 1];
  return (
    <g className="lw-flow" data-testid="flow-centre-handle" data-x={centre.x.toFixed(2)} data-y={centre.y.toFixed(2)} role="group"
       aria-label="Flow centre. Drag the dot to move it. Double-click it to put it back in the middle of the lights.">
      <g pointerEvents="none" fill="none" stroke={stroke} strokeOpacity="0.45" strokeWidth={scale * 1.2}>
        {rings.map(share => <circle key={share} cx={centre.x} cy={centre.y} r={Math.max(scale * 8, reach * share)}
                                    strokeDasharray={`${scale * 5} ${scale * 5}`}/>)}
        {flow.kind === 'around' && (() => {
          const r = Math.max(scale * 8, reach * 0.5);
          const turn = flow.reverse ? -1 : 1;
          const at = share => ({ x: centre.x + Math.sin(share * Math.PI * 2) * r, y: centre.y - Math.cos(share * Math.PI * 2) * r });
          const a = at(0.18 * turn);
          return <path d={`M${centre.x} ${centre.y - r}A${r} ${r} 0 0 ${turn > 0 ? 1 : 0} ${a.x} ${a.y}`} strokeOpacity="0.95" strokeWidth={scale * 2.2} strokeDasharray="none"/>;
        })()}
      </g>
      <g data-testid="flow-centre-dot" transform={`translate(${centre.x} ${centre.y})`} style={{ cursor: 'grab', touchAction: 'none' }}
         {...handlers(move)} onDoubleClick={reset}>
        <title>Drag to move the centre. Double-click to put it back in the middle.</title>
        <circle r={scale * 16} fill="transparent"/>
        <circle r={scale * 6} fill="var(--bg-canvas)" stroke={stroke} strokeWidth={scale * 1.5} pointerEvents="none"/>
        <circle r={scale * 2} fill={stroke} pointerEvents="none"/>
      </g>
    </g>
  );
}
