/* The panels of a page on a computer (which ones: lib/panePages.js): drag the line between two to
   size both, drag a panel by its bar to put it somewhere else. The panels stay
   where they are in the page; only their boxes change (lib/paneDock.js), so
   nothing in them restarts. */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { carryPanel } from '../lib/carryPanel.js';
import { dropAt, shapeOf, snapEdge } from '../lib/paneDock.js';
import { quietMs } from '../lib/quietMotion.js';
import { useMediaMatch } from '../lib/useMediaMatch.js';
import './pane-dock.css';

const [WIDE, TALL] = [1101, 620];
const PANES_QUERY = `(min-width: ${WIDE}px) and (min-height: ${TALL}px)`;

/** Whether this window has room for panels that move. A smaller one keeps the page's own order. */
export const usePanesFit = () => useMediaMatch(PANES_QUERY);

// One tree for each page, kept in this browser.
const trees = new Map();
const listeners = new Set();
const treeOf = set => {
  if (!trees.has(set.key)) {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(set.key)); } catch { /* the usual one */ }
    trees.set(set.key, set.readTree(kept));
  }
  return trees.get(set.key);
};
const keepTree = (set, next) => {
  trees.set(set.key, next);
  try { localStorage.setItem(set.key, JSON.stringify(next)); } catch { /* keep it for this page */ }
  listeners.forEach(listener => listener());
};
const listen = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const useTree = set => { const read = () => treeOf(set); return useSyncExternalStore(listen, read, read); };

const STEP = 16;
const PLACE = ['left', 'top', 'width', 'height'];
const setBox = (element, box) => PLACE.forEach(side => { element.style[side] = box ? `${box[side]}px` : ''; });

function barAt(bars, target) {
  const id = Object.keys(bars).find(key => target.closest(bars[key]));
  return id && !(id === 'piece' && target.closest('button')) ? id : null;
}
// The edges are 8 px to take hold of, also where the panels touch.
const HOLD = 8;
const holdBox = ({ dir, box }) => {
  const [side, size] = dir === 'row' ? ['left', 'width'] : ['top', 'height'];
  const more = Math.max(0, HOLD - box[size]);
  return { ...box, [side]: box[side] - more / 2, [size]: box[size] + more };
};

/** Sits in the page's grid beside the panels it places. */
export function PaneDock({ set }) {
  const now = useTree(set);
  const root = useRef(null);
  const placed = useRef(null);      // { panes, edges, box }
  const heights = useRef({});
  const glideFrom = useRef(null);
  const held = useRef(null);        // the tree while an edge is held: a panel that rewraps then is measured again
  const [edges, setEdges] = useState([]);
  const [drag, setDrag] = useState(null); // { id, x, y, box, words, stays }

  const grid = () => root.current?.parentElement;
  const part = id => grid()?.querySelector(set.parts[id]);
  const place = (next = held.current || treeOf(set)) => {
    const host = grid();
    if (!host) return;
    const { clientWidth: width, clientHeight: height } = host;
    const box = { left: 0, top: 0, width, height };
    if (!box.width || !box.height) return; // Patterns is not the page on screen
    const done = set.placePanes(next, box, heights.current);
    placed.current = { ...done, box };
    Object.entries(done.panes).forEach(([id, at]) => { const element = part(id); if (element) setBox(element, at); });
    if (held.current) done.edges.forEach(edge => { const line = root.current.querySelector(`[data-edge="${edge.key}"]`); if (line) setBox(line, holdBox(edge)); });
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
    host.dataset.paneHost = set.gap > 1 ? 'apart' : 'joined';
    Object.keys(set.parts).forEach(id => { const element = part(id); if (element) element.dataset.pane = id; });
    const measure = () => {
      const next = {};
      Object.entries(set.holds || {}).forEach(([id, holds]) => { const element = part(id)?.querySelector(holds); if (element) next[id] = Math.ceil(element.offsetHeight) + 2; });
      heights.current = next;
    };
    const watch = new ResizeObserver(() => { measure(); placeRef.current(); });
    const seen = new Set();
    const attach = () => [host, ...Object.entries(set.holds || {}).map(([id, holds]) => part(id)?.querySelector(holds))].forEach(element => { if (element && !seen.has(element)) { seen.add(element); watch.observe(element); } });
    attach();
    measure();
    placeRef.current();
    // Another comp or selection can put a new element in a panel.
    const swapped = new MutationObserver(attach);
    Object.keys(set.holds || {}).forEach(id => { const element = part(id); if (element) swapped.observe(element, { childList: true, subtree: true }); });
    return () => {
      watch.disconnect();
      swapped.disconnect();
      Object.values(set.parts).forEach(selector => { const element = host.querySelector(selector); if (element) { setBox(element, null); delete element.dataset.pane; } });
      delete host.dataset.paneHost;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A panel dragged by its bar.
  useEffect(() => {
    const host = grid();
    let stop = null;
    const down = event => {
      if (event.button !== 0 || stop) return;
      const id = barAt(set.bars, event.target);
      if (!id) return;
      let drop = null;
      stop = carryPanel(event, {
        onMove: e => {
          const frame = host.getBoundingClientRect();
          const { panes, box } = placed.current;
          drop = dropAt({ panes, box, id, gap: set.gap, x: e.clientX - frame.left, y: e.clientY - frame.top });
          let next = set.dropPane(treeOf(set), id, drop);
          if (shapeOf(next) === shapeOf(treeOf(set))) { drop = null; next = treeOf(set); }
          setDrag({ id, x: e.clientX - frame.left, y: e.clientY - frame.top, box: set.placePanes(next, box, heights.current).panes[id], words: set.dropWords(drop), stays: !drop });
        },
        onEnd: landed => {
          stop = null;
          setDrag(null);
          if (landed && drop) { glideFrom.current = placed.current.panes; keepTree(set, set.dropPane(treeOf(set), id, drop)); }
        },
      });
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
    const before = treeOf(set);
    let next = before;
    try { line.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
    line.dataset.active = 'true';
    document.body.classList.add(edge.dir === 'row' ? 'is-pane-sizing-row' : 'is-pane-sizing-col');
    const move = e => {
      const by = (edge.dir === 'row' ? e.clientX : e.clientY) - from;
      const { at, snapped } = snapEdge(edge, edge.at + by, all);
      line.toggleAttribute('data-snapped', snapped && by !== 0);
      next = at === edge.at ? before : set.moveEdge(before, edge, at);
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
      if (next !== before) keepTree(set, next);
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
    keepTree(set, set.moveEdge(treeOf(set), edge, Math.max(Math.min(edge.low, edge.at), Math.min(Math.max(edge.high, edge.at), edge.at + by))));
  };

  return (
    <div className="pdk" ref={root} data-testid="pane-dock">
      {edges.map(edge => (
        <div key={edge.key} className="pdk-edge" data-edge={edge.key} data-dir={edge.dir} data-testid={`pane-edge-${edge.names.join('-')}`} style={holdBox(edge)} tabIndex={0}
             role="separator" aria-orientation={edge.dir === 'row' ? 'vertical' : 'horizontal'} aria-label={`Between ${edge.names.map(name => set.names[name]).join(' and ')}`}
             aria-valuenow={Math.round(edge.at)} aria-valuemin={Math.round(edge.low)} aria-valuemax={Math.round(edge.high)}
             title="Drag to size both sides. Double-click for the usual size."
             onPointerDown={event => edgeDown(event, edge)} onKeyDown={event => edgeKey(event, edge)} onDoubleClick={() => keepTree(set, set.freeEdge(treeOf(set), edge))}/>
      ))}
      {drag && <>
        <div className="pdk-drop" data-testid="pane-drop" data-stays={drag.stays || undefined} style={drag.box}><span>{drag.words}</span></div>
        <div className="pdk-ghost" aria-hidden="true" style={{ '--pdk-x': `${drag.x}px`, '--pdk-y': `${drag.y}px` }}>{set.names[drag.id].replace('the piece', 'Piece')}</div>
      </>}
    </div>
  );
}

const [width, height] = [1400, 800];
const PIC = { left: 0, top: 0, width, height };
function Picture({ of, set }) {
  const { panes } = set.placePanes(of, PIC, { plays: 200 });
  return (
    <svg viewBox="-20 -20 1440 840" aria-hidden="true">
      {Object.entries(panes).map(([id, at]) => <rect key={id} data-pane={id} x={at.left + 12} y={at.top + 12} width={at.width - 24} height={at.height - 24} rx="24"/>)}
      <circle cx={panes.piece.left + panes.piece.width / 2} cy={panes.piece.top + panes.piece.height / 2} r={Math.min(panes.piece.width, panes.piece.height) * 0.32}/>
    </svg>
  );
}

/** The page bar's button: ready arrangements as pictures. One press puts everything back. */
export function PanesMenu({ set }) {
  const now = useTree(set);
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
          {set.presets.map(preset => (
            <button key={preset.id} type="button" role="menuitemradio" aria-checked={shapeOf(now) === shapeOf(preset.tree)} data-testid={`panes-${preset.id}`} onClick={() => { keepTree(set, preset.tree); close(); }}>
              <Picture of={preset.tree} set={set}/><span>{preset.name}</span>
            </button>
          ))}
          <p>Or drag a panel by its bar.</p>
        </div>
      </>}
    </div>
  );
}

/** A slim title bar for a panel that has none of its own: what it is carried by. */
export const PaneBar = ({ name }) => <div className="pdk-bar" data-testid="pane-bar"><span>{name}</span></div>;
