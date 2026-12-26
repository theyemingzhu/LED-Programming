import { useEffect, useRef } from 'react';

import { paintGlow } from '../../lib/glowPaint.js';
import { TILE_SHAPE_STILL_SECONDS } from '../../lib/patternTileShape.js';
import './wall.css';

const FRAME_GAP_MS = 40;
const ROOM = 0.14;       // the glow spreads this far past a piece's edge
const MARGIN = 0.16;     // round the whole wall, of the longest side of a piece
const SOFT = 0.45;       // how strongly lights glow when Studio does not know the look
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

// A design color as [r, g, b], whatever way the token is written.
function tokenBytes(element, name) {
  const canvas = document.createElement('canvas');
  canvas.width = 1; canvas.height = 1;
  const context = canvas.getContext('2d');
  context.fillStyle = getComputedStyle(element).getPropertyValue(name).trim() || 'white';
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}

// The pieces side by side with their lights. One canvas for each piece, so a
// piece can be dragged with its light; one clock for all of them. `renderPiece`
// gives each piece what sits on it. Moves only while `live` and never for
// someone who asked for less motion.
export function WallBoard({ wall, draw, live = false, dark = [], pieceProps = () => ({}), renderPiece = () => null, className = '', testId }) {
  const ref = useRef(null);
  const now = useRef({});
  now.current = { wall, draw, dark };
  const paint = useRef(() => {});

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    let timer = 0; let last = 0; let time = TILE_SHAPE_STILL_SECONDS;
    const soft = [1, 2, 3].map(number => tokenBytes(element, `--layer-${number}`).map(value => value * SOFT));
    paint.current = () => {
      const { wall: laid, draw: at, dark: off } = now.current;
      const lit = at(time);
      const density = Math.min(2, globalThis.devicePixelRatio || 1);
      element.querySelectorAll('canvas').forEach((canvas, index) => {
        const piece = laid.pieces[index];
        const width = Math.round(canvas.clientWidth * density); const height = Math.round(canvas.clientHeight * density);
        if (!piece || !width || !height) return;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        const side = Math.max(piece.box.w, piece.box.h) || 1;
        const scale = Math.min(width / (piece.box.w + side * ROOM * 2), height / (piece.box.h + side * ROOM * 2));
        const placed = piece.strips.flatMap(strip => strip.pts.map(pt => ({
          x: (pt.x - piece.box.x + side * ROOM) * scale, y: (pt.y - piece.box.y + side * ROOM) * scale,
        })));
        const colors = lit[index] || placed.map(() => soft[index % soft.length]);
        paintGlow(canvas.getContext('2d'), placed, colors, { width, height, dim: off[index] ? 0.12 : 1 });
      });
    };
    const moving = live && !calm();
    const run = at => {
      timer = requestAnimationFrame(run);
      if (at - last < FRAME_GAP_MS) return;
      time += last ? Math.min(0.2, (at - last) / 1000) : 0;
      last = at;
      paint.current();
    };
    const resize = new ResizeObserver(() => paint.current());
    resize.observe(element);
    if (moving) timer = requestAnimationFrame(run);
    return () => { cancelAnimationFrame(timer); resize.disconnect(); };
  }, [live]);
  // A still wall is drawn again when what it shows changes.
  const darkKey = dark.map(Number).join('');
  useEffect(() => { paint.current(); }, [wall, draw, darkKey]);

  const longest = Math.max(1e-6, ...wall.pieces.map(piece => Math.max(piece.box.w, piece.box.h)));
  const margin = longest * MARGIN;
  const width = wall.width + margin * 2; const height = wall.height + margin * 2;
  const share = (value, whole) => `${(value / whole) * 100}%`;
  return (
    <div className={`wall-board ${className}`} data-testid={testId}>
      <div className="wall-artboard" ref={ref} style={{ '--wall-ratio': width / height }}>
        {wall.pieces.map((piece, index) => {
          const { style, ...rest } = pieceProps(piece, index);
          const side = Math.max(piece.box.w, piece.box.h) || 1;
          const spread = (span, along) => ({ [along === 'x' ? 'left' : 'top']: share(-side * ROOM, span), [along === 'x' ? 'width' : 'height']: share(span + side * ROOM * 2, span) });
          return (
            <div key={piece.id} className="wall-piece" data-placeholder={piece.placeholder || undefined} {...rest}
              style={{
                left: share(piece.box.x + margin, width), top: share(piece.box.y + margin, height),
                width: share(piece.box.w, width), height: share(piece.box.h, height), ...style,
              }}>
              <canvas aria-hidden="true" style={{ ...spread(piece.box.w || side, 'x'), ...spread(piece.box.h || side, 'y') }} />
              {renderPiece(piece, index)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
