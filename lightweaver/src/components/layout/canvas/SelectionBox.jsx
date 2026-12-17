// The box around the selected strips, like the selection box in a drawing app.
// Sizes are in screen pixels times `unit` (user units per pixel), so the line
// and the handles keep their weight at any zoom. The square handles are only
// drawn; the places that turn the selection are small areas just outside each
// corner, so nothing over a strip, an LED or the empty canvas is covered.

const HANDLE_PX = 8;
const PAD_PX = 5;
const ZONE_GAP_PX = 4;
const ZONE_PX = 16;

const ROTATE_CURSOR = `url("data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9a8 8 0 0 1 14 0M19 4v5h-5M19 15a8 8 0 0 1-14 0M5 20v-5h5"/></svg>',
)}") 12 12, crosshair`;
export const ROTATE_CURSOR_VALUE = ROTATE_CURSOR;

export function SelectionBox({ box, rotateDrag, scaleDrag = null, unit, disabled, showHandles = true, scaling = true, onRotateStart, onScaleStart }) {
  const shown = rotateDrag?.box || box;
  if (!shown || !(unit > 0)) return null;
  const pad = PAD_PX * unit;
  const handle = HANDLE_PX * unit;
  const left = shown.x - pad;
  const top = shown.y - pad;
  const right = shown.x + shown.w + pad;
  const bottom = shown.y + shown.h + pad;
  const corners = [
    { id: 'nw', x: left, y: top, sx: -1, sy: -1 },
    { id: 'ne', x: right, y: top, sx: 1, sy: -1 },
    { id: 'se', x: right, y: bottom, sx: 1, sy: 1 },
    { id: 'sw', x: left, y: bottom, sx: -1, sy: 1 },
  ];
  const zone = ZONE_PX * unit;
  const gap = ZONE_GAP_PX * unit;
  const turning = Boolean(rotateDrag);
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;
  // A side handle is only drawn when its side is long enough to hold one and
  // the selection has real extent along the axis it scales. A flat strip has
  // no height to scale, and a top or bottom handle would sit on the strip's
  // own grab area, so dragging the strip would scale it instead of moving it.
  const tallEnough = shown.h >= 24 * unit;
  const wideEnough = shown.w >= 24 * unit;
  const sides = [
    { id: 'n', x: midX, y: top, dx: 0, dy: -1, show: tallEnough && right - left >= 24 * unit, cursor: 'ns-resize' },
    { id: 's', x: midX, y: bottom, dx: 0, dy: 1, show: tallEnough && right - left >= 24 * unit, cursor: 'ns-resize' },
    { id: 'w', x: left, y: midY, dx: -1, dy: 0, show: wideEnough && bottom - top >= 24 * unit, cursor: 'ew-resize' },
    { id: 'e', x: right, y: midY, dx: 1, dy: 0, show: wideEnough && bottom - top >= 24 * unit, cursor: 'ew-resize' },
  ].filter(side => side.show);
  const cornerCursor = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };
  const handleGrab = (id, event) => onScaleStart?.(event, box, id);
  const readout = rotateDrag ? `${Number(rotateDrag.degrees.toFixed(1))}°` : '';
  return (
    <>
      <g data-testid="selection-box" data-rotating={turning || undefined}
         transform={turning ? `rotate(${rotateDrag.degrees} ${shown.cx} ${shown.cy})` : undefined}>
        <rect data-testid="selection-box-outline" x={left} y={top} width={right - left} height={bottom - top}
              fill="none" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        {showHandles && sides.map(side => (
          <g key={`s-${side.id}`}>
            <rect data-testid={`selection-handle-${side.id}`}
                  x={side.x - handle / 2} y={side.y - handle / 2} width={handle} height={handle}
                  fill="var(--bg-panel)" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
            {/* The grab area leans outward so it never covers a strip lying on the box edge. */}
            {scaling && <rect data-testid={`selection-scale-${side.id}`}
                  x={side.x - handle / 2 + side.dx * 3 * unit} y={side.y - handle / 2 + side.dy * 3 * unit} width={handle} height={handle} fill="transparent"
                  style={{ pointerEvents: disabled ? 'none' : 'all', cursor: side.cursor }}
                  onPointerDown={event => handleGrab(side.id, event)}
                  onClick={event => event.stopPropagation()}/>}
          </g>
        ))}
        {showHandles && corners.map(corner => (
          <rect key={`h-${corner.id}`} data-testid={`selection-handle-${corner.id}`}
                x={corner.x - handle / 2} y={corner.y - handle / 2} width={handle} height={handle}
                fill="var(--bg-panel)" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        ))}
        {showHandles && scaling && corners.map(corner => (
          <rect key={`c-${corner.id}`} data-testid={`selection-scale-${corner.id}`}
                x={corner.x - handle / 2} y={corner.y - handle / 2} width={handle} height={handle} fill="transparent"
                style={{ pointerEvents: disabled ? 'none' : 'all', cursor: cornerCursor[corner.id] }}
                onPointerDown={event => handleGrab(corner.id, event)}
                onClick={event => event.stopPropagation()}/>
        ))}
        {showHandles && corners.map(corner => (
          <rect key={`r-${corner.id}`} data-testid={`selection-rotate-${corner.id}`}
                x={corner.sx > 0 ? corner.x + gap : corner.x - gap - zone}
                y={corner.sy > 0 ? corner.y + gap : corner.y - gap - zone}
                width={zone} height={zone} fill="transparent"
                style={{ pointerEvents: disabled ? 'none' : 'all', cursor: ROTATE_CURSOR }}
                onPointerDown={event => onRotateStart?.(event, box)}
                onClick={event => event.stopPropagation()}/>
        ))}
      </g>
      {turning && rotateDrag.pointer && (
        <g data-testid="selection-rotate-readout" pointerEvents="none">
          <rect x={rotateDrag.pointer.x + 14 * unit} y={rotateDrag.pointer.y - 30 * unit} width={54 * unit} height={20 * unit} rx={4 * unit}
                fill="var(--bg-panel)" fillOpacity="0.92" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke"/>
          <text x={rotateDrag.pointer.x + 41 * unit} y={rotateDrag.pointer.y - 16 * unit} textAnchor="middle"
                fontSize={12 * unit} fill="white" fontFamily="var(--font-ui, sans-serif)">{readout}</text>
        </g>
      )}
      {scaleDrag?.pointer && (
        <g data-testid="selection-scale-readout" pointerEvents="none">
          <rect x={scaleDrag.pointer.x + 14 * unit} y={scaleDrag.pointer.y - 30 * unit} width={112 * unit} height={20 * unit} rx={4 * unit}
                fill="var(--bg-panel)" fillOpacity="0.92" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke"/>
          <text x={scaleDrag.pointer.x + 70 * unit} y={scaleDrag.pointer.y - 16 * unit} textAnchor="middle"
                fontSize={12 * unit} fill="white" fontFamily="var(--font-ui, sans-serif)">{scaleDrag.size}</text>
        </g>
      )}
    </>
  );
}

// The Rotate tool's pivot: a small crosshair that keeps its size at any zoom.
export function PivotMark({ pivot, unit }) {
  if (!pivot || !(unit > 0)) return null;
  const arm = 7 * unit;
  return (
    <g data-testid="rotate-pivot" data-x={pivot.x} data-y={pivot.y} pointerEvents="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none">
      <line x1={pivot.x - arm} x2={pivot.x + arm} y1={pivot.y} y2={pivot.y} vectorEffect="non-scaling-stroke"/>
      <line x1={pivot.x} x2={pivot.x} y1={pivot.y - arm} y2={pivot.y + arm} vectorEffect="non-scaling-stroke"/>
      <circle cx={pivot.x} cy={pivot.y} r={3 * unit} vectorEffect="non-scaling-stroke"/>
    </g>
  );
}

// One handle on each end of the single selected strip. Dragging one trims the
// strip or extends it (see useLayoutCanvasInteraction). Constant on-screen size.
const END_DOT_PX = 4.5;
const END_HIT_PX = 8;

export function StripEndHandles({ handles, endDrag, unit, disabled, onStart }) {
  if (!handles || !(unit > 0)) return null;
  const ends = [{ which: 'start', label: 'Start of the strip', ...handles.start }, { which: 'end', label: 'End of the strip', ...handles.end }];
  return (
    <>
      {ends.map(end => (
        <g key={end.which} data-testid={`strip-end-${end.which}`} data-dragging={endDrag?.which === end.which || undefined}>
          <circle cx={end.x} cy={end.y} r={END_DOT_PX * unit} fill="var(--bg-panel)" stroke="var(--accent)"
                  strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
          <circle data-testid={`strip-end-hit-${end.which}`} cx={end.x} cy={end.y} r={END_HIT_PX * unit} fill="transparent"
                  aria-label={`Drag to trim or extend: ${end.label}`}
                  style={{ pointerEvents: disabled ? 'none' : 'all', cursor: 'grab' }}
                  onPointerDown={event => onStart?.(event, handles.id, end.which)}
                  onClick={event => event.stopPropagation()}/>
        </g>
      ))}
      {endDrag?.pointer && (
        <g data-testid="strip-end-readout" pointerEvents="none">
          <rect x={endDrag.pointer.x + 14 * unit} y={endDrag.pointer.y - 30 * unit} width={64 * unit} height={20 * unit} rx={4 * unit}
                fill="var(--bg-panel)" fillOpacity="0.92" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke"/>
          <text x={endDrag.pointer.x + 46 * unit} y={endDrag.pointer.y - 16 * unit} textAnchor="middle"
                fontSize={12 * unit} fill="white" fontFamily="var(--font-ui, sans-serif)">{endDrag.length}</text>
        </g>
      )}
    </>
  );
}
