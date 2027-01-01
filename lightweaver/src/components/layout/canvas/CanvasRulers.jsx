import { useCallback, useEffect, useRef, useState } from 'react';
import { rulerStep } from '../../../lib/canvasChrome.js';

// Rulers along the top and left of the canvas, in millimetres at the piece's
// real scale, with guides dragged out of them, as in Illustrator. Zero is the
// artboard's top-left corner. A guide dragged back onto its ruler goes away.
// Guides are a drawing aid only: they live in this browser, per project, and
// never reach the project file or the card.

export const RULER_SIZE = 18;
const GUIDES_KEY = projectId => `lw_layout_guides_v1:${projectId || 'default'}`;

export function readGuides(projectId) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(GUIDES_KEY(projectId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter(g => (g.axis === 'x' || g.axis === 'y') && Number.isFinite(g.at)) : [];
  } catch { return []; }
}
function writeGuides(projectId, guides) {
  try { window.localStorage.setItem(GUIDES_KEY(projectId), JSON.stringify(guides)); } catch { /* storage full: guides stay for this visit */ }
}

function sameCtm(a, b) {
  return a && b && a.a === b.a && a.d === b.d && a.e === b.e && a.f === b.f && a.w === b.w && a.h === b.h && a.left === b.left && a.top === b.top;
}

// A colour or font from the theme tokens; the element's own text colour when a token is missing.
function cssVar(el, name) {
  if (!el) return '';
  const style = getComputedStyle(el);
  return style.getPropertyValue(name).trim() || style.color;
}

function drawRuler(canvas, { horizontal, ctm, origin, mm, cursor }) {
  if (!canvas || !ctm) return;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  const ink = cssVar(canvas, '--text-lo');
  const faint = cssVar(canvas, '--text-faint');
  const scale = horizontal ? ctm.a : ctm.d; // screen px per artwork unit
  const offset = horizontal ? ctm.e - ctm.left : ctm.f - ctm.top; // ruler-local screen position of unit 0
  const unitsPerMm = mm;
  const pxPerMm = scale * unitsPerMm;
  if (!(pxPerMm > 0)) return;
  const step = rulerStep(pxPerMm);
  const minor = step / (String(step).startsWith('5') ? 5 : 10);
  const length = horizontal ? width : height;
  const toScreen = valueMm => offset + (origin + valueMm * unitsPerMm) * scale;
  const firstMm = Math.floor(((0 - offset) / scale - origin) / unitsPerMm / minor) * minor;
  const lastMm = ((length - offset) / scale - origin) / unitsPerMm;
  g.lineWidth = 1;
  g.font = `10px ${cssVar(canvas, '--font-ui')}`;
  g.textBaseline = 'top';
  for (let value = firstMm; value <= lastMm; value += minor) {
    const rounded = Math.round(value / minor) * minor;
    const at = Math.round(toScreen(rounded)) + 0.5;
    const major = Math.abs(rounded / step - Math.round(rounded / step)) < 1e-6;
    const half = !major && Math.abs((rounded * 2) / step - Math.round((rounded * 2) / step)) < 1e-6;
    const tick = major ? RULER_SIZE : half ? 7 : 4;
    g.strokeStyle = major ? ink : faint;
    g.beginPath();
    if (horizontal) { g.moveTo(at, RULER_SIZE); g.lineTo(at, RULER_SIZE - tick); } else { g.moveTo(RULER_SIZE, at); g.lineTo(RULER_SIZE - tick, at); }
    g.stroke();
    // A label whose tick sits under the corner would show cut in half; leave it out.
    if (major && at >= 0) {
      g.fillStyle = ink;
      const label = String(Math.round(rounded));
      if (horizontal) g.fillText(label, at + 3, 2);
      else { g.save(); g.translate(2, at + 3); g.rotate(Math.PI / 2); g.textBaseline = 'bottom'; g.fillText(label, 0, 0); g.restore(); }
    }
  }
  if (cursor != null) {
    g.strokeStyle = cssVar(canvas, '--accent-hi');
    g.beginPath();
    const at = Math.round(cursor) + 0.5;
    if (horizontal) { g.moveTo(at, 0); g.lineTo(at, RULER_SIZE); } else { g.moveTo(0, at); g.lineTo(RULER_SIZE, at); }
    g.stroke();
  }
}

export function CanvasRulers({ svgRef, stageRef, viewBox, pxPerMm, projectId, show = true }) {
  const topRef = useRef(null);
  const leftRef = useRef(null);
  const [ctm, setCtm] = useState(null);
  const ctmRef = useRef(null);
  const cursorRef = useRef(null);
  const [guides, setGuides] = useState(() => readGuides(projectId));
  const [drag, setDrag] = useState(null); // { axis, at (units) | null, index | null }
  useEffect(() => { setGuides(readGuides(projectId)); }, [projectId]);
  // The View menu offers Clear guides only while there are some.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('lw:guides-count', { detail: { count: show ? guides.length : 0 } }));
  }, [guides.length, show]);
  useEffect(() => {
    const clear = () => { setGuides([]); writeGuides(projectId, []); };
    window.addEventListener('lw:clear-guides', clear);
    return () => window.removeEventListener('lw:clear-guides', clear);
  }, [projectId]);

  const vb = String(viewBox || '0 0 0 0').trim().split(/[\s,]+/).map(Number);
  const mm = Number(pxPerMm) > 0 ? Number(pxPerMm) : 3.7795;

  // One frame loop that reads the canvas transform and redraws only when it moved.
  useEffect(() => {
    if (!show) return undefined;
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const svg = svgRef?.current;
      const stage = stageRef?.current;
      if (!svg || !stage || stage.closest('[inert]')) return;
      const matrix = svg.getScreenCTM?.();
      if (!matrix) return;
      const box = stage.getBoundingClientRect();
      const next = { a: matrix.a, d: matrix.d, e: matrix.e, f: matrix.f, left: box.left, top: box.top, w: box.width, h: box.height };
      const cursor = cursorRef.current;
      const moved = !sameCtm(next, ctmRef.current);
      if (moved) { ctmRef.current = next; setCtm(next); }
      if (moved || cursor?.dirty) {
        if (cursor) cursor.dirty = false;
        drawRuler(topRef.current, { horizontal: true, ctm: next, origin: vb[0] || 0, mm, cursor: cursor ? cursor.x - next.left : null });
        drawRuler(leftRef.current, { horizontal: false, ctm: next, origin: vb[1] || 0, mm, cursor: cursor ? cursor.y - next.top : null });
      }
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [show, svgRef, stageRef, vb[0], vb[1], mm]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cursor ticks follow the pointer over the stage.
  useEffect(() => {
    if (!show) return undefined;
    const stage = stageRef?.current;
    if (!stage) return undefined;
    const move = event => { cursorRef.current = { x: event.clientX, y: event.clientY, dirty: true }; };
    const leave = () => { cursorRef.current = null; ctmRef.current = null; };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerleave', leave);
    return () => { stage.removeEventListener('pointermove', move); stage.removeEventListener('pointerleave', leave); };
  }, [show, stageRef]);

  const toUnits = useCallback((axis, client) => {
    const c = ctmRef.current;
    if (!c) return null;
    return axis === 'x' ? (client - c.e) / c.a : (client - c.f) / c.d;
  }, []);

  // A guide is placed while the pointer is over the stage; over its ruler it is removed.
  const startDrag = (axis, index) => event => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);
    const overRuler = e => {
      const c = ctmRef.current;
      return !c || (axis === 'y' ? e.clientY < c.top : e.clientX < c.left);
    };
    const move = e => setDrag({ axis, index, at: overRuler(e) ? null : toUnits(axis === 'y' ? 'y' : 'x', axis === 'y' ? e.clientY : e.clientX) });
    const up = e => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      const at = overRuler(e) ? null : toUnits(axis, axis === 'y' ? e.clientY : e.clientX);
      setGuides(current => {
        const next = index == null ? [...current] : current.filter((_, i) => i !== index);
        if (at != null && Number.isFinite(at)) next.push({ axis, at: Math.round(at * 100) / 100 });
        writeGuides(projectId, next);
        return next;
      });
      setDrag(null);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    move(event);
  };

  if (!show) return null;
  const c = ctm;
  const place = (axis, at) => (c ? (axis === 'x' ? c.e - c.left + at * c.a : c.f - c.top + at * c.d) : -9999);
  // The guide being dragged stays in the page (it holds the pointer) but hides; the ghost shows where it goes.
  const shown = guides.map((guide, index) => ({ ...guide, index, carried: drag?.index === index }));
  const ghost = drag && drag.at != null ? { axis: drag.axis, at: drag.at, index: -1 } : null;
  const readout = ghost ? `${Math.round(((ghost.at - (ghost.axis === 'x' ? vb[0] : vb[1]) || 0)) / mm)} mm` : '';

  return (
    <>
      {/* Top ruler: drag down for a horizontal guide. Left ruler: drag right for a vertical one. */}
      <canvas ref={topRef} className="lw-ruler lw-ruler-top" data-testid="canvas-ruler-top"
              title="Drag down to place a guide" onPointerDown={startDrag('y', null)}/>
      <canvas ref={leftRef} className="lw-ruler lw-ruler-left" data-testid="canvas-ruler-left"
              title="Drag right to place a guide" onPointerDown={startDrag('x', null)}/>
      <span className="lw-ruler-corner" aria-hidden="true">mm</span>
      <div className="lw-guides" data-testid="canvas-guides">
        {[...shown, ...(ghost ? [ghost] : [])].map(guide => (
          <div key={guide.index} className={`lw-guide lw-guide-${guide.axis}${guide.index === -1 ? ' is-ghost' : ''}${guide.carried ? ' is-carried' : ''}`} data-testid={guide.carried ? undefined : 'canvas-guide'}
               style={guide.axis === 'x' ? { left: place('x', guide.at) } : { top: place('y', guide.at) }}
               onPointerDown={guide.index === -1 ? undefined : startDrag(guide.axis, guide.index)}
               title="Drag to move. Drag onto the ruler to remove."/>
        ))}
        {ghost && <span className="lw-guide-readout" style={ghost.axis === 'x' ? { left: place('x', ghost.at) + 6, top: 6 } : { top: place('y', ghost.at) + 6, left: 6 }}>{readout}</span>}
      </div>
    </>
  );
}
