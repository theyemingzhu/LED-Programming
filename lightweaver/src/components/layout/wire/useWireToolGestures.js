import { useCallback, useEffect, useRef, useState } from 'react';
import { svgPt } from '../../../lib/layoutGeometry.js';
import { connectJumper, jumperEnds, nearestJumperEnd } from '../../../lib/wireJumper.js';
import { wireTestHandle } from './wireToolsStore.js';

const GRAB_PX = 14;

// What a press on the canvas does under the Wiring tools. `onPointerDown(event)`
// returns true when a wiring tool took the press. Wire drags a jumper between two
// strip ends; Reverse and Find act on the strip clicked. Select, Cut and
// Join stay with the canvas.
export function useWireToolGestures({ enabled, tool, locked, svgRef, compiled, updateWiring, actionsRef, selectStrip }) {
  const [drag, setDrag] = useState(null);
  const [problem, setProblem] = useState('');
  const live = useRef({});
  live.current = { compiled, locked, updateWiring, actionsRef, selectStrip };
  const cleanup = useRef(null);
  useEffect(() => () => cleanup.current?.(), []);
  useEffect(() => { setDrag(null); }, [tool, enabled]);
  useEffect(() => {
    if (!problem) return undefined;
    const timer = window.setTimeout(() => setProblem(''), 4000);
    return () => window.clearTimeout(timer);
  }, [problem]);

  const onPointerDown = useCallback(event => {
    if (!enabled || event.button !== 0 || !svgRef.current) return false;
    if (tool !== 'wire' && tool !== 'reverse' && tool !== 'find') return false;
    const svg = svgRef.current;
    const hit = event.target?.closest?.('[data-strip-path]')?.getAttribute('data-strip-path');
    const now = live.current;
    if (tool === 'wire') {
      event.preventDefault();
      const matrix = svg.getScreenCTM();
      const unit = matrix ? 1 / Math.abs(matrix.a || 1) : 1;
      const ends = jumperEnds(now.compiled);
      const start = nearestJumperEnd(ends, svgPt(svg, event.clientX, event.clientY), GRAB_PX * unit);
      if (!start) return true;
      if (now.locked) { setProblem('Wiring is locked'); return true; }
      let current = { from: { x: start.x, y: start.y }, to: { x: start.x, y: start.y }, target: null };
      setDrag(current);
      const move = moveEvent => {
        const point = svgPt(svg, moveEvent.clientX, moveEvent.clientY);
        const target = nearestJumperEnd(jumperEnds(live.current.compiled), point, GRAB_PX * unit, start.runId);
        current = { ...current, to: target ? { x: target.x, y: target.y } : point, target };
        setDrag(current);
      };
      const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', stop); cleanup.current = null; setDrag(null); };
      const up = () => {
        const target = current.target;
        stop();
        if (!target) return;
        const result = live.current.updateWiring(
          draft => connectJumper(draft, { sourceRunId: start.runId, targetRunId: target.runId, targetEnd: target.which }),
          { changeKind: 'route' },
        );
        if (result && result.ok === false) setProblem(result.errors?.[0]?.message || 'That jumper could not be made.');
      };
      cleanup.current = stop;
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', stop);
      return true;
    }
    event.preventDefault();
    if (!hit) return true;
    if (tool === 'reverse') {
      if (now.locked) setProblem('Wiring is locked'); else now.actionsRef?.current?.flip?.(hit);
    } else if (tool === 'find') {
      now.selectStrip(hit);
      wireTestHandle()?.find?.(hit);
    }
    return true;
  }, [enabled, tool, svgRef]);

  return { onPointerDown, drag, problem };
}
