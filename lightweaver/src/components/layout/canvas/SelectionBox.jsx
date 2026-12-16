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

export function SelectionBox({ box, rotateDrag, unit, disabled, onRotateStart }) {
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
  const readout = rotateDrag ? `${Number(rotateDrag.degrees.toFixed(1))}°` : '';
  return (
    <>
      <g data-testid="selection-box" data-rotating={turning || undefined}
         transform={turning ? `rotate(${rotateDrag.degrees} ${shown.cx} ${shown.cy})` : undefined}>
        <rect data-testid="selection-box-outline" x={left} y={top} width={right - left} height={bottom - top}
              fill="none" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        {corners.map(corner => (
          <rect key={`h-${corner.id}`} data-testid={`selection-handle-${corner.id}`}
                x={corner.x - handle / 2} y={corner.y - handle / 2} width={handle} height={handle}
                fill="var(--bg-panel)" stroke="var(--accent)" strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        ))}
        {corners.map(corner => (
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
    </>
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
