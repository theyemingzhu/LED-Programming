/* The piece on Patterns, to be touched: a click on a part selects it (the same
   selection Layout and the Adjust panel use), frames it in gold,
   and opens its pattern, speed and brightness beside it. A click on empty ground
   goes back to the whole piece. The lights themselves are drawn by its child. */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { WHOLE_PIECE, activeGrouping, findLayer, layerRef, parseRef, stripIdsIn, stripRef } from '../lib/groupings.js';
import { drawnStrips, fitView, lightPitch, stripAt, stripBox, stripLine } from '../lib/piecePick.js';
import { PartPopover } from '../components/layout/layers/PartPopover.jsx';
import './piece-touch.css';

const REACH = 22;
const WHOLE = layerRef(WHOLE_PIECE);

export function PieceTouch({ enabled, segments, viewBox, groupings, groupingId, refs, onSelect, children, ...rest }) {
  const stage = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [openStrip, setOpenStrip] = useState(null);
  const [over, setOver] = useState(null);
  const maskId = `pt-mask-${useId().replace(/:/g, '')}`;
  const close = useCallback(() => setOpenStrip(null), []);

  useEffect(() => {
    const element = stage.current;
    if (!element) return undefined;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  useEffect(() => { setOpenStrip(null); }, [enabled, groupingId]);

  const view = useMemo(() => fitView(viewBox, size.width, size.height), [viewBox, size]);
  const drawn = useMemo(() => drawnStrips(segments), [segments]);
  const touched = useRef(null);
  const pointIn = event => {
    const box = stage.current.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const press = event => {
    if (!enabled || event.button > 0) return;
    touched.current = pointIn(event);
    const stripId = stripAt(drawn, view, touched.current, REACH);
    onSelect([stripId ? stripRef(stripId) : WHOLE]);
    setOpenStrip(stripId);
  };
  const rectOf = stripId => {
    const box = stripBox(drawn, view, stripId, touched.current);
    const host = stage.current?.getBoundingClientRect();
    return box && host ? { left: box.left + host.left, right: box.right + host.left, top: box.top + host.top, bottom: window.innerWidth < 700 ? host.bottom : box.bottom + host.top } : null;
  };
  // On a phone the stage is a band: the panel goes under it, so the piece stays in sight.
  const boundsOf = () => {
    const host = stage.current.getBoundingClientRect();
    return window.innerWidth < 700 ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : { left: host.left, top: host.top, width: host.width, height: Math.max(host.height, 0) };
  };

  const marked = useMemo(() => {
    if (!enabled || !refs?.length || refs[0] === WHOLE) return [];
    const grouping = groupings.groupings.find(item => item.id === groupingId) || activeGrouping(groupings);
    const ids = new Set(refs.map(parseRef).filter(Boolean).flatMap(row => {
      if (row.type === 'strip') return [row.id];
      const layer = findLayer(grouping, row.id);
      return layer ? stripIdsIn(layer) : [];
    }));
    return drawn.filter(strip => ids.has(strip.stripId));
  }, [enabled, refs, groupings, groupingId, drawn]);
  const frames = view ? marked.map((strip, index) => ({ id: strip.stripId, key: `${strip.stripId}-${index}`, d: stripLine(strip.points), width: Math.min(24, Math.max(11, lightPitch(strip.points) * view.scale * 1.5)) })) : [];

  const [vx, vy, vw, vh] = String(viewBox || '').trim().split(/[\s,]+/).map(Number);

  return (
    <div ref={stage} className={`pt-stage${enabled ? ' is-live' : ''}${over ? ' is-over' : ''}`} data-testid="piece-touch" data-touch-strip={openStrip || undefined}
         onClick={press} onPointerMove={enabled ? event => { if (event.pointerType === 'mouse') setOver(stripAt(drawn, view, pointIn(event), REACH)); } : undefined} onPointerLeave={() => setOver(null)}>
      {children}
      {frames.length > 0 && (
        <svg className="pt-frames" viewBox={viewBox} aria-hidden="true" data-testid="piece-selection" data-strips={frames.map(frame => frame.id).join(',')}>
          {/* Only the edge is drawn, over the picture: the lights inside it stay as they are. */}
          <mask id={maskId} maskUnits="userSpaceOnUse" x={vx - vw} y={vy - vh} width={vw * 3} height={vh * 3}>
            {frames.map(frame => <path key={frame.key} d={frame.d} stroke="white" style={{ strokeWidth: frame.width + 3 }}/>)}
            {frames.map(frame => <path key={`${frame.key}-inside`} d={frame.d} stroke="black" style={{ strokeWidth: frame.width }}/>)}
          </mask>
          <rect className="pt-frame-edge" x={vx - vw} y={vy - vh} width={vw * 3} height={vh * 3} mask={`url(#${maskId})`}/>
        </svg>
      )}
      {openStrip && enabled && (
        <PartPopover key={openStrip} stripId={openStrip} rectOf={rectOf} boundsOf={boundsOf} placeKey={`${size.width}x${size.height}`} groupings={groupings} groupingId={groupingId} refs={refs} onSelect={onSelect} onClose={close} {...rest}/>
      )}
    </div>
  );
}
