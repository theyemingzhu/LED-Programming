/* The panels of the Patterns page on a computer: drag the line between two to
   size both, drag a panel by its bar to put it somewhere else. The panels stay
   where they are in the page; only their boxes change (lib/paneDock.js), so
   nothing in them restarts. */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_PANES, PANES_KEY, PANE_NAMES, PRESETS, dropAt, dropPane, dropWords, freeEdge, moveEdge, placePanes, readTree, shapeOf, snapEdge } from '../lib/paneDock.js';
import { quietMs } from '../lib/quietMotion.js';
import './pane-dock.css';

const [WIDE, TALL] = [1101, 620];
export const PANES_QUERY = `(min-width: ${WIDE}px) and (min-height: ${TALL}px)`;

let tree = null;
const listeners = new Set();
const treeNow = () => {
  if (!tree) { try { tree = readTree(JSON.parse(localStorage.getItem(PANES_KEY))); } catch { tree = DEFAULT_PANES; } }
  return tree;
};
const keepTree = next => {
  tree = next;
  try { localStorage.setItem(PANES_KEY, JSON.stringify(next)); } catch { /* keep it for this page */ }
  listeners.forEach(listener => listener());
};
const useTree = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, treeNow, treeNow);

// The parts of the page that are panels, and what in each one tells how tall it wants to be.
const PARTS = { library: '.pm-library-col', piece: '.pl-stage', plays: '.pl-comps', adjust: '.pm-aside' };
const HOLDS = { plays: '.cg-table', adjust: '.pd-panel' };
// What a panel is dragged by. Buttons in the bars of Library and What plays drag too; a click stays a click.
const BARS = { library: '.pt-tabs', adjust: '.pd-bar', plays: '.cg-gutter--bar', piece: '.pl-caption' };
const DRAG_PX = 5;
const STEP = 16;
const PLACE = ['left', 'top', 'width', 'height'];
const setBox = (element, box) => PLACE.forEach(side => { element.style[side] = box ? `${box[side]}px` : ''; });

function barAt(target) {
  const id = Object.keys(BARS).find(key => target.closest(BARS[key]));
  if (id) return id === 'piece' && target.closest('button') ? null : id;
  return null;
}

/** Sits in the page's grid beside the panels it places. */
export function PaneDock() {
  const now = useTree();
  const root = useRef(null);
  const placed = useRef(null);      // { panes, edges, box }
  const heights = useRef({});
  const glideFrom = useRef(null);
  const held = useRef(null);        // the tree while an edge is held: a panel that rewraps then is measured again
  const [edges, setEdges] = useState([]);
  const [drag, setDrag] = useState(null); // { id, x, y, box, words, stays }

  const grid = () => root.current?.parentElement;
  const part = id => grid()?.querySelector(PARTS[id]);
  const place = (next = held.current || treeNow()) => {
    const host = grid();
    if (!host) return;
    const { clientWidth: width, clientHeight: height } = host;
    const box = { left: 0, top: 0, width, height };
    if (!box.width || !box.height) return; // Patterns is not the page on screen
    const done = placePanes(next, box, heights.current);
    placed.current = { ...done, box };
    Object.entries(done.panes).forEach(([id, at]) => { const element = part(id); if (element) setBox(element, at); });
    if (held.current) done.edges.forEach(edge => { const line = root.current.querySelector(`[data-edge="${edge.key}"]`); if (line) setBox(line, edge.box); });
    else setEdges(before => (JSON.stringify(before) === JSON.stringify(done.edges) ? before : done.edges));
  };
  const placeRef = useRef(place);
  placeRef.current = place;

  useLayoutEffect(() => {
    placeRef.current(now);
    const from = glideFrom.current;
    glideFrom.current = null;
    const ms = quietMs();
    if (!from || !ms) return;
    Object.entries(placed.current?.panes || {}).forEach(([id, at]) => {
      const was = from[id];
      if (was && (was.left !== at.left || was.top !== at.top)) part(id)?.animate?.([{ transform: `translate(${was.left - at.left}px, ${was.top - at.top}px)` }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    });
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  // The window changes, or a panel holds more or fewer rows.
  useLayoutEffect(() => {
    const host = grid();
    const measure = () => {
      const next = {};
      Object.entries(HOLDS).forEach(([id, holds]) => { const element = part(id)?.querySelector(holds); if (element) next[id] = Math.ceil(element.offsetHeight) + 2; });
      heights.current = next;
    };
    const watch = new ResizeObserver(() => { measure(); placeRef.current(); });
    const seen = new Set();
    const attach = () => [host, ...Object.entries(HOLDS).map(([id, holds]) => part(id)?.querySelector(holds))].forEach(element => { if (element && !seen.has(element)) { seen.add(element); watch.observe(element); } });
    attach();
    measure();
    placeRef.current();
    // Another comp or selection can put a new element in a panel.
    const swapped = new MutationObserver(attach);
    ['plays', 'adjust'].forEach(id => { const element = part(id); if (element) swapped.observe(element, { childList: true, subtree: true }); });
    return () => {
      watch.disconnect();
      swapped.disconnect();
      Object.values(PARTS).forEach(selector => { const element = host.querySelector(selector); if (element) setBox(element, null); });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A panel dragged by its bar.
  useEffect(() => {
    const host = grid();
    let stop = null;
    const down = event => {
      if (event.button !== 0 || stop) return;
      const id = barAt(event.target);
      if (!id) return;
      const start = { x: event.clientX, y: event.clientY };
      let active = false;
      let drop = null;
      const move = e => {
        if (e.pointerId !== event.pointerId) return;
        if (!active && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_PX) return;
        active = true;
        document.body.classList.add('is-pane-dragging');
        const frame = host.getBoundingClientRect();
        const { panes, box } = placed.current;
        drop = dropAt({ panes, box, id, x: e.clientX - frame.left, y: e.clientY - frame.top });
        let next = dropPane(treeNow(), id, drop);
        if (shapeOf(next) === shapeOf(treeNow())) { drop = null; next = treeNow(); }
        setDrag({ id, x: e.clientX - frame.left, y: e.clientY - frame.top, box: placePanes(next, box, heights.current).panes[id], words: dropWords(drop), stays: !drop });
      };
      const finish = keep => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', key, true);
        document.body.classList.remove('is-pane-dragging');
        stop = null;
        setDrag(null);
        if (!active) return;
        // The press that carried a panel is not also a click on its tab.
        const swallow = e => { e.preventDefault(); e.stopPropagation(); };
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
        if (keep && drop) { glideFrom.current = placed.current.panes; keepTree(dropPane(treeNow(), id, drop)); }
      };
      const up = e => { if (e.pointerId === event.pointerId) finish(true); };
      const cancel = e => { if (e.pointerId === event.pointerId) finish(false); };
      const key = e => { if (active && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', key, true);
      stop = () => finish(false);
    };
    host.addEventListener('pointerdown', down);
    return () => { host.removeEventListener('pointerdown', down); stop?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const edgeDown = (event, edge) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const line = event.currentTarget;
    const from = edge.dir === 'row' ? event.clientX : event.clientY;
    const { edges: all } = placed.current;
    const before = treeNow();
    let next = before;
    try { line.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
    line.dataset.active = 'true';
    document.body.classList.add(edge.dir === 'row' ? 'is-pane-sizing-row' : 'is-pane-sizing-col');
    const move = e => {
      const by = (edge.dir === 'row' ? e.clientX : e.clientY) - from;
      const { at, snapped } = snapEdge(edge, edge.at + by, all);
      line.toggleAttribute('data-snapped', snapped && by !== 0);
      next = at === edge.at ? before : moveEdge(before, edge, at);
      held.current = next;
      placeRef.current(next);
    };
    const done = e => {
      held.current = null;
      line.removeEventListener('pointermove', move);
      line.removeEventListener('pointerup', done);
      line.removeEventListener('pointercancel', done);
      delete line.dataset.active;
      line.removeAttribute('data-snapped');
      document.body.classList.remove('is-pane-sizing-row', 'is-pane-sizing-col');
      if (e.type === 'pointercancel') { placeRef.current(before); return; }
      if (next !== before) keepTree(next);
    };
    line.addEventListener('pointermove', move);
    line.addEventListener('pointerup', done);
    line.addEventListener('pointercancel', done);
  };
  const edgeKey = (event, edge) => {
    const [less, more] = edge.dir === 'row' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const by = event.key === less ? -STEP : event.key === more ? STEP : 0;
    if (!by) return;
    event.preventDefault();
    keepTree(moveEdge(treeNow(), edge, Math.max(Math.min(edge.low, edge.at), Math.min(Math.max(edge.high, edge.at), edge.at + by))));
  };

  return (
    <div className="pdk" ref={root} data-testid="pane-dock">
      {edges.map(edge => (
        <div key={edge.key} className="pdk-edge" data-edge={edge.key} data-dir={edge.dir} data-testid={`pane-edge-${edge.names.join('-')}`} style={edge.box} tabIndex={0}
             role="separator" aria-orientation={edge.dir === 'row' ? 'vertical' : 'horizontal'} aria-label={`Between ${edge.names.map(name => PANE_NAMES[name]).join(' and ')}`}
             aria-valuenow={Math.round(edge.at)} aria-valuemin={Math.round(edge.low)} aria-valuemax={Math.round(edge.high)}
             title="Drag to size both sides. Double-click for the usual size."
             onPointerDown={event => edgeDown(event, edge)} onKeyDown={event => edgeKey(event, edge)} onDoubleClick={() => keepTree(freeEdge(treeNow(), edge))}/>
      ))}
      {drag && <>
        <div className="pdk-drop" data-testid="pane-drop" data-stays={drag.stays || undefined} style={drag.box}><span>{drag.words}</span></div>
        <div className="pdk-ghost" aria-hidden="true" style={{ left: drag.x, top: drag.y }}>{PANE_NAMES[drag.id].replace('the piece', 'Piece')}</div>
      </>}
    </div>
  );
}

const [width, height] = [1400, 800];
const PIC = { left: 0, top: 0, width, height };
function Picture({ of }) {
  const { panes } = placePanes(of, PIC, { plays: 200 });
  return (
    <svg viewBox="-20 -20 1440 840" aria-hidden="true">
      {Object.entries(panes).map(([id, at]) => <rect key={id} data-pane={id} x={at.left + 12} y={at.top + 12} width={at.width - 24} height={at.height - 24} rx="24"/>)}
      <circle cx={panes.piece.left + panes.piece.width / 2} cy={panes.piece.top + panes.piece.height / 2} r={Math.min(panes.piece.width, panes.piece.height) * 0.32}/>
    </svg>
  );
}

/** The page bar's button: ready arrangements as pictures. One press puts everything back. */
export function PanesMenu() {
  const now = useTree();
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const list = useRef(null);
  const close = () => { setOpen(false); button.current?.focus(); };
  useEffect(() => { if (open) (list.current?.querySelector('[aria-checked="true"]') || list.current?.querySelector('button'))?.focus(); }, [open]);
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const items = [...list.current.querySelectorAll('button')];
    items[(items.indexOf(document.activeElement) + by + items.length) % items.length].focus();
  };
  return (
    <div className="pdk-menu">
      <button ref={button} type="button" className="btn" data-testid="panes-menu" aria-haspopup="menu" aria-expanded={open} aria-label="Arrange panels" title="Arrange panels" onClick={() => setOpen(on => !on)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 9.500h12M6.500 2.500v7"/></svg>
      </button>
      {open && <>
        <div className="pm-menu-backdrop" aria-hidden="true" onClick={() => setOpen(false)}/>
        <div ref={list} className="pdk-list" role="menu" aria-label="Arrange panels" onKeyDown={onKeyDown}>
          {PRESETS.map(preset => (
            <button key={preset.id} type="button" role="menuitemradio" aria-checked={shapeOf(now) === shapeOf(preset.tree)} data-testid={`panes-${preset.id}`} onClick={() => { keepTree(preset.tree); close(); }}>
              <Picture of={preset.tree}/><span>{preset.name}</span>
            </button>
          ))}
          <p>Or drag a panel by its bar.</p>
        </div>
      </>}
    </div>
  );
}
