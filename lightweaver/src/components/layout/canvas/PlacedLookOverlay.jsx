import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { normalizePlacedLook, placedLookStops } from '../../../lib/placedLook.js';
import { colourEffects } from '../../../lib/overlayEffects.js';
import { isSampledPicture, overlayPictureUrl } from '../../../lib/overlayPicture.js';
import { resizeFrame, snapGuides, snapMove, snapPoint, turnFrame } from '../../../lib/overlayFrame.js';
import { ROTATE_CURSOR_VALUE } from './SelectionBox.jsx';
import { setPlacedLookPreview } from './mirrorEcho.js';
import '../placed-look.css';

function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  } catch {
    return false;
  }
}

// Seconds since the look came on, about 25 times a second. With reduced
// motion the look is one still picture.
export function usePlacedLookClock(active) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    if (prefersReducedMotion()) { setTime(0); return undefined; }
    let frame = 0;
    let last = 0;
    const start = performance.now();
    const tick = now => {
      if (now - last >= 40) { last = now; setTime((now - start) / 1000); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return time;
}

const turned = look => `translate(${look.frame.x} ${look.frame.y}) rotate(${look.frame.turn})`;

// The picture itself, faint, so the frame reads as "this is what the lights
// are looking at". One repeat as a gradient that repeats: across the frame
// for a sweep, out from its centre for rings. A loop, a video or a shared tab
// is drawn as itself. `effects` (an overlay's) recolour it as they do the lights.
const PICTURE_OPACITY = 0.3;
export function PlacedLookPicture({ look, time, effects = null, strength = 1 }) {
  return isSampledPicture(look)
    ? <SampledPicture look={look} time={time} effects={effects} strength={strength}/>
    : <GradientPicture look={look} time={time} effects={effects} strength={strength}/>;
}

// A comp's overlays, drawn together the way they mix on the lights: the top of
// the list covers the ones under it, by its Amount and blend. The stack is made
// at full strength and only then drawn faint, so what is hidden never tints it.
const STACK_BLEND = { add: 'screen', shape: 'multiply' };
export function OverlayPictures({ overlays, time }) {
  return (
    <g opacity={PICTURE_OPACITY} pointerEvents="none" style={{ isolation: 'isolate' }}>
      {[...overlays].reverse().map(overlay => (
        <g key={overlay.id} opacity={overlay.amount} style={STACK_BLEND[overlay.blend] ? { mixBlendMode: STACK_BLEND[overlay.blend] } : undefined}>
          <PlacedLookPicture look={overlay.picture} time={time * (overlay.effects?.slow ?? 1)} effects={overlay.effects || null} strength={1 / PICTURE_OPACITY}/>
        </g>
      ))}
    </g>
  );
}

// Ten pictures a second is enough behind the lights, and light on the browser.
const SAMPLED_FPS = 10;
function SampledPicture({ look, time, effects, strength }) {
  const { halfWidth, halfHeight } = look.frame;
  const at = Math.floor(time * SAMPLED_FPS) / SAMPLED_FPS;
  const href = useMemo(() => overlayPictureUrl(look, { t: at, effects }), [look, at, effects]);
  return (
    <g data-testid="placed-look-picture" data-mode={look.mode} transform={turned(look)} pointerEvents="none">
      <image href={href} x={-halfWidth} y={-halfHeight} width={halfWidth * 2} height={halfHeight * 2} preserveAspectRatio="none" opacity={PICTURE_OPACITY * strength}/>
    </g>
  );
}

function GradientPicture({ look, time, effects, strength }) {
  const id = `lw-placed-look-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const { halfWidth, halfHeight } = look.frame;
  const recolour = colourEffects(effects);
  const stops = placedLookStops(look, time).map(stop => {
    // Its light at this place, as the lights get it: recoloured, then split
    // back into a full colour and a strength, which is how it is drawn.
    const lit = recolour ? recolour({ rgb: stop.rgb.map(channel => channel * stop.level), level: stop.level }) : null;
    const peak = lit ? Math.max(...lit.rgb) : 0;
    const was = Math.max(...stop.rgb);
    const rgb = lit ? lit.rgb.map(channel => Math.round(peak ? channel * was / peak : 0)) : stop.rgb;
    const level = lit ? (was ? Math.min(1, peak / was) : 0) : stop.level;
    return <stop key={stop.offset} offset={stop.offset} stopColor={`rgb(${rgb.join(' ')})`} stopOpacity={0.24 * strength * level}/>;
  });
  return (
    <g data-testid="placed-look-picture" data-mode={look.mode} transform={turned(look)} pointerEvents="none">
      <defs>
        {look.mode === 'rings'
          ? <radialGradient id={id} cx="0.5" cy="0.5" r={0.5 / look.repeat} fx="0.5" fy="0.5" spreadMethod="repeat">{stops}</radialGradient>
          : <linearGradient id={id} x1="0" y1="0" x2={1 / look.repeat} y2="0" spreadMethod="repeat">{stops}</linearGradient>}
      </defs>
      <rect x={-halfWidth} y={-halfHeight} width={halfWidth * 2} height={halfHeight * 2} fill={`url(#${id})`}/>
    </g>
  );
}

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const CORNER_NAMES = ['top left', 'top right', 'bottom right', 'bottom left'];
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const SIDE_NAMES = ['top', 'right', 'bottom', 'left'];
const SNAP_PX = 6;
// The cursor for pulling along `degrees` (0 is across), as it stands on the screen.
const PULL_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const pullCursor = degrees => PULL_CURSORS[((Math.round(degrees / 45) % 4) + 4) % 4];

const LOCK_PATH = 'M-4.500 -1h9v6.500h-9zM-2.500 -1v-2a2.500 2.500 0 0 1 5 0v2';
const OPEN_LOCK_PATH = 'M-4.500 -1h9v6.500h-9zM-2.500 -1v-2a2.500 2.500 0 0 1 5 0';

// The frame: drag the move mark to move it, drag a corner to size it, arrow
// keys nudge it. An overlay's frame (`onChange` given) works like Illustrator's
// box: a press anywhere inside moves it, its sides and corners pull while the
// opposite one stays (Shift keeps the shape, Alt sizes from the middle), it
// turns by the mark above it or just outside a corner (Shift: 15 degrees at a
// time), and it snaps to the strips and the artboard (`snapTo`; Ctrl or Cmd
// lets go). The placed look try-out keeps its mark above the frame, sizes from
// its middle by the corners, and lets presses inside reach the strips.
// Everything is in artwork units, so it stays put when the view zooms; only
// the line weights and handle sizes follow the screen.
// `onChange`, when given, receives each new look (an overlay's picture is
// edited this way); without it the frame edits the placed look try-out.
// `onLockChange`, when given, puts a lock beside the frame. A locked frame
// shows only its outline and the lock: it does not move, size or nudge, and a
// press inside it goes through to the strips underneath.
const GUIDE_REACH = 4000;
function grabOffset(frame, [i, j], point) {
  const angle = frame.turn * Math.PI / 180;
  const dx = i * frame.halfWidth, dy = j * frame.halfHeight;
  return {
    x: point.x - (frame.x + dx * Math.cos(angle) - dy * Math.sin(angle)),
    y: point.y - (frame.y + dx * Math.sin(angle) + dy * Math.cos(angle)),
  };
}
export function PlacedLookFrame({ look, svgRef, scale, spaceRef, onChange = null, locked = false, onLockChange = null, snapTo = null }) {
  const [lines, setLines] = useState(null); // the guides the frame is on right now
  const dragRef = useRef(null);
  const { x, y, halfWidth, halfHeight, turn } = look.frame;
  const bodyMoves = Boolean(onChange) && !locked;
  const pointAt = event => {
    const matrix = svgRef.current?.getScreenCTM()?.inverse();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix) : null;
  };
  const setFrame = frame => (onChange || setPlacedLookPreview)(normalizePlacedLook({ ...look, frame: { ...look.frame, ...frame } }));
  const begin = (kind, handle = null) => event => {
    // Space-drag still pans the view.
    if (locked || spaceRef?.current || event.button > 0) return;
    const point = pointAt(event);
    if (!point) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      kind, handle, dx: point.x - x, dy: point.y - y, from: point, start: look.frame,
      // How far the press was from the corner or side itself, so nothing jumps.
      off: handle ? grabOffset(look.frame, handle, point) : null,
      guides: onChange && snapTo ? snapGuides(snapTo.strips, snapTo.artboard, scale * 2) : null,
    };
  };
  // One step of an overlay's drag, from where the drag began.
  const drawn = (drag, point, event) => {
    const free = event.ctrlKey || event.metaKey;
    const reach = free ? 0 : scale * SNAP_PX;
    const guides = (!free && drag.guides) || { xs: [], ys: [] };
    if (drag.kind === 'move') return snapMove({ ...drag.start, x: point.x - drag.dx, y: point.y - drag.dy }, guides, reach);
    if (drag.kind === 'turn') return { frame: turnFrame(drag.start, drag.from, point, { steps: event.shiftKey, free }), lines: null };
    const pulled = snapPoint({ x: point.x - drag.off.x, y: point.y - drag.off.y }, drag.handle, drag.start.turn, guides, event.shiftKey ? 0 : reach);
    return { frame: resizeFrame(drag.start, drag.handle, pulled.point, { fromCentre: event.altKey, keepShape: event.shiftKey, least: scale * 14 }), lines: pulled.lines };
  };
  const move = event => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = pointAt(event);
    if (!point) return;
    if (onChange) {
      const next = drawn(drag, point, event);
      setLines(next.lines);
      setFrame(next.frame);
      return;
    }
    if (drag.kind === 'move') {
      setFrame({ x: point.x - drag.dx, y: point.y - drag.dy });
      return;
    }
    // A corner: measure the pointer in the frame's own turned axes.
    const angle = -turn * Math.PI / 180;
    const dx = point.x - x;
    const dy = point.y - y;
    const least = scale * 14;
    setFrame({
      halfWidth: Math.max(least, Math.abs(dx * Math.cos(angle) - dy * Math.sin(angle))),
      halfHeight: Math.max(least, Math.abs(dx * Math.sin(angle) + dy * Math.cos(angle))),
    });
  };
  const end = () => { dragRef.current = null; setLines(null); };
  const swallow = event => event.stopPropagation();
  const dragHandlers = (kind, handle) => ({
    onPointerDown: begin(kind, handle), onPointerMove: move, onPointerUp: end, onPointerCancel: end,
    onClick: swallow, onDoubleClick: swallow,
  });
  const lockButton = onLockChange && (
    <g className={`lw-placed-look-lock${locked ? ' is-locked' : ''}`} data-testid="placed-look-lock" role="button" tabIndex={0}
       aria-pressed={locked} aria-label={locked ? 'Unlock the frame' : 'Lock the frame where it is'}
       transform={`translate(${halfWidth + scale * 30} ${-halfHeight}) rotate(${-turn}) scale(${scale})`}
       onPointerDown={event => { event.stopPropagation(); event.preventDefault(); }}
       onClick={event => { event.stopPropagation(); onLockChange(!locked); }}
       onDoubleClick={swallow}
       onKeyDown={event => {
         if (event.key !== 'Enter' && event.key !== ' ') return;
         event.preventDefault();
         event.stopPropagation();
         onLockChange(!locked);
       }}>
      <title>{locked ? 'Unlock: move and size the frame again' : 'Lock: keep the frame where it is'}</title>
      <circle r="11" fill="var(--bg-canvas)" stroke={locked ? 'var(--accent-hi)' : 'var(--text-mid)'} strokeOpacity="0.9" strokeWidth="1.5"/>
      <path d={locked ? LOCK_PATH : OPEN_LOCK_PATH} transform="translate(0 -1)" fill="none" stroke={locked ? 'var(--accent-hi)' : 'var(--text-hi)'}
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none"/>
    </g>
  );
  return (<>
    {lines && <g data-testid="placed-look-guides" pointerEvents="none" stroke="var(--accent-hi)" strokeWidth={scale * 1.2}>
      {lines.x !== null && <line x1={lines.x} x2={lines.x} y1={y - GUIDE_REACH * scale} y2={y + GUIDE_REACH * scale}/>}
      {lines.y !== null && <line y1={lines.y} y2={lines.y} x1={x - GUIDE_REACH * scale} x2={x + GUIDE_REACH * scale}/>}
    </g>}
    <g className={`lw-placed-look${locked ? ' is-locked' : ''}`} data-testid="placed-look-frame" data-locked={locked ? 'true' : undefined} tabIndex={0} role="group"
       aria-label={locked
         ? 'Placed look frame, locked. Unlock it to move or size it.'
         : `Placed look frame. Drag ${onChange ? 'inside it' : 'the move handle'} or use arrow keys to move it. Drag a corner${onChange ? ' or a side' : ''} to resize it.`}
       data-x={x.toFixed(2)} data-y={y.toFixed(2)}
       data-half-width={halfWidth.toFixed(2)} data-half-height={halfHeight.toFixed(2)}
       transform={turned(look)}
       onKeyDown={event => {
         const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
         if (!step || locked) return;
         event.preventDefault();
         event.stopPropagation();
         const nudge = scale * (event.shiftKey ? 10 : 2);
         setFrame({ x: x + step[0] * nudge, y: y + step[1] * nudge });
       }}>
      {/* An overlay's inside is its move handle: press anywhere in it and drag. */}
      <rect className={`lw-placed-look-body${bodyMoves ? ' is-handle' : ''}`} data-testid="placed-look-body"
            x={-halfWidth} y={-halfHeight} width={halfWidth * 2} height={halfHeight * 2}
            fill={bodyMoves ? 'transparent' : 'none'} stroke="var(--text-mid)" strokeOpacity={locked ? 0.4 : 0.75} strokeWidth={scale * 1.5}
            strokeDasharray={`${scale * 7} ${scale * 6}`} pointerEvents={bodyMoves ? 'all' : 'none'}
            {...(bodyMoves ? dragHandlers('move') : {})}/>
      {!locked && <>
        {onChange && <>
          {CORNERS.map(([i, j], index) => (
            <circle key={`turn-${index}`} data-testid={`placed-look-turn-${index}`} cx={i * (halfWidth + scale * 12)} cy={j * (halfHeight + scale * 12)} r={scale * 17}
                    fill="transparent" style={{ cursor: ROTATE_CURSOR_VALUE, touchAction: 'none' }} {...dragHandlers('turn')}/>
          ))}
          <g className="lw-placed-look-turn" data-testid="placed-look-turn" aria-label="Turn the frame" style={{ cursor: ROTATE_CURSOR_VALUE, touchAction: 'none' }}
             transform={`translate(0 ${-halfHeight - scale * 26}) scale(${scale})`} {...dragHandlers('turn')}>
            <title>Drag to turn. Shift turns 15 degrees at a time.</title>
            <circle r="16" fill="transparent"/>
            <g pointerEvents="none" strokeWidth="1.5">
              <path d="M0 9v17" stroke="var(--text-mid)" strokeOpacity="0.75"/>
              <circle r="9" fill="var(--bg-canvas)" stroke="var(--text-hi)" strokeOpacity="0.9"/>
              <path d="M3.500 -2.500A4.300 4.300 0 1 0 4.200 1M4 -5v2.800H1.200" fill="none" stroke="var(--text-hi)" strokeLinecap="round" strokeLinejoin="round"/>
            </g>
          </g>
          {SIDES.map(([i, j], index) => (
            <g key={`side-${index}`} className="lw-placed-look-side" data-testid={`placed-look-side-${SIDE_NAMES[index]}`} aria-label={`Size from the ${SIDE_NAMES[index]} side`}
               style={{ cursor: pullCursor(turn + (i ? 0 : 90)), touchAction: 'none' }} {...dragHandlers('size', [i, j])}>
              <rect x={i ? i * halfWidth - scale * 7 : -halfWidth} y={j ? j * halfHeight - scale * 7 : -halfHeight}
                    width={i ? scale * 14 : halfWidth * 2} height={j ? scale * 14 : halfHeight * 2} fill="transparent"/>
              <rect x={i * halfWidth - scale * 5} y={j * halfHeight - scale * 5} width={scale * 10} height={scale * 10} rx={scale * 2}
                    fill="var(--bg-canvas)" stroke="var(--text-hi)" strokeOpacity="0.9" strokeWidth={scale * 1.5} pointerEvents="none"/>
            </g>
          ))}
        </>}
        <g className="lw-placed-look-move" data-testid="placed-look-move"
           aria-label="Move placed look frame"
           transform={bodyMoves ? `rotate(${-turn}) scale(${scale})` : `translate(0 ${-halfHeight - scale * 22}) scale(${scale})`}
           {...dragHandlers('move')}>
          <title>{bodyMoves ? 'Drag to move. Anywhere inside the frame works too.' : 'Move placed look frame'}</title>
          <circle r="20" fill="transparent"/>
          <g pointerEvents="none" strokeWidth="1.5">
            {!bodyMoves && <path d="M0 10v12" stroke="var(--text-mid)" strokeOpacity="0.75"/>}
            <circle r="10" fill="var(--bg-canvas)" fillOpacity={bodyMoves ? 0.85 : 1} stroke="var(--text-hi)" strokeOpacity="0.9"/>
            <path d="M-6 0H6M0 -6V6M-3 -2L-6 0l3 2M3 -2L6 0 3 2M-2 -3L0 -6l2 3M-2 3L0 6l2 -3"
                  fill="none" stroke="var(--text-hi)" strokeLinecap="round" strokeLinejoin="round"/>
          </g>
        </g>
        {CORNERS.map(([i, j], index) => (
          <g key={index} className="lw-placed-look-corner" data-testid={`placed-look-corner-${index}`}
             aria-label={`Size from the ${CORNER_NAMES[index]} corner`}
             transform={`translate(${i * halfWidth} ${j * halfHeight})`}
             style={{ cursor: pullCursor(turn + (i * j > 0 ? 45 : -45)), touchAction: 'none' }}
             {...dragHandlers('size', [i, j])}>
            <circle r={scale * (onChange ? 13 : 20)} fill="transparent"/>
            <circle r={scale * 7} fill="var(--bg-canvas)" stroke="var(--text-hi)" strokeOpacity="0.9" strokeWidth={scale * 1.5} pointerEvents="none"/>
          </g>
        ))}
      </>}
      {lockButton}
    </g>
  </>);
}

// An overlay that is not selected: its picture is also a press target, under
// the strips (a strip under the pointer still wins). A press selects the
// overlay and a drag moves it straight away, with no trip to the Layers panel.
// A locked overlay is not offered.
export function OverlayPickArea({ overlay, svgRef, spaceRef, onPick, onMove }) {
  const dragRef = useRef(null);
  const { x, y, halfWidth, halfHeight } = overlay.picture.frame;
  const pointAt = event => {
    const matrix = svgRef.current?.getScreenCTM()?.inverse();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix) : null;
  };
  const down = event => {
    if (spaceRef?.current || event.button > 0) return;
    const point = pointAt(event);
    if (!point) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { dx: point.x - x, dy: point.y - y, look: overlay.picture, moved: false };
    onPick(overlay.id);
  };
  const move = event => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = pointAt(event);
    if (!point) return;
    drag.moved = true;
    onMove(overlay.id, normalizePlacedLook({ ...drag.look, frame: { ...drag.look.frame, x: point.x - drag.dx, y: point.y - drag.dy } }));
  };
  const end = () => { dragRef.current = null; };
  const swallow = event => event.stopPropagation();
  return (
    <rect className="lw-overlay-pick" data-testid={`overlay-pick-${overlay.id}`} transform={turned(overlay.picture)}
          x={-halfWidth} y={-halfHeight} width={halfWidth * 2} height={halfHeight * 2}
          fill="transparent" pointerEvents="all"
          onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
          onClick={swallow} onDoubleClick={swallow}>
      <title>{`${overlay.name}: press to select, drag to move`}</title>
    </rect>
  );
}
