import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { MOTIF, STILL_MOMENT, choiceFrame, pathPoint, pictureStops } from '../../../lib/choicePicture.js';
import { fitPoints, paintGlow } from '../../../lib/glowPaint.js';
import './choice-cards.css';

// The Flow, Feel and Sound rows open into picture cards: one card for each
// choice, with a small piece that plays what the choice does, its icon, its
// name and one line. A click on a row's name opens its cards, and one row is
// open at a time. The icons in the row stay for people who know them.

// Which row is open: one in the whole of Studio, kept for as long as the page is.
let openRow = null;
const watchers = new Set();
const subscribe = watcher => { watchers.add(watcher); return () => watchers.delete(watcher); };
const setOpenRow = next => { openRow = next; watchers.forEach(watcher => watcher()); };

// [open, toggle, tray id, close] for one row.
export function useChoiceTray() {
  const id = useId();
  const open = useSyncExternalStore(subscribe, () => openRow === id, () => false);
  useEffect(() => () => { if (openRow === id) setOpenRow(null); }, [id]);
  return [open, () => setOpenRow(openRow === id ? null : id), `${id}-tray`, () => { if (openRow === id) setOpenRow(null); }];
}

// The row's name, as the button that opens its cards.
export function RowName({ name, kind, open, onToggle, trayId, title = `${name}: see every choice as a picture` }) {
  return (
    <button type="button" className="ptn-flow-label ptn-row-open" aria-expanded={open} aria-controls={open ? trayId : undefined}
            data-testid={`${kind}-open`} title={open ? `Close ${name}` : title}
            onClick={onToggle}>
      <span>{name}</span>
      <svg viewBox="0 0 8 8" aria-hidden="true"><path d="M2 3l2 2 2-2"/></svg>
    </button>
  );
}

// Every picture is drawn from one timer, about 30 times a second.
const FRAME_GAP_MS = 33;
const painters = new Set();
let timer = 0;
let last = 0;
const run = now => {
  timer = painters.size ? globalThis.requestAnimationFrame(run) : 0;
  if (now - last < FRAME_GAP_MS) return;
  last = now;
  painters.forEach(paint => paint(now / 1000));
};
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

// The strips of the small piece, as faint lines under its lights.
const STRIP_LINES = (() => {
  const strips = new Map();
  MOTIF.forEach(point => { if (!strips.has(point.s)) strips.set(point.s, []); strips.get(point.s).push(point); });
  return [...strips.values()].map(points => points.map((point, at) => `${at ? 'L' : 'M'}${point.x.toFixed(3)} ${point.y.toFixed(3)}`).join(''));
})();
const PATH_LINE = Array.from({ length: 25 }, (_, at) => pathPoint(at / 24)).map((point, at) => `${at ? 'L' : 'M'}${point.x.toFixed(3)} ${point.y.toFixed(3)}`).join('');

export function ChoicePicture({ kind, id, stops, angle = 0 }) {
  const ref = useRef(null);
  const key = stops.map(stop => stop.join('.')).join('|');
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext?.('2d');
    if (!context) return undefined;
    let placed = []; let width = 0; let height = 0; let seen = false;
    const paint = t => {
      if (!seen || !width || !height) return;
      const frame = choiceFrame(kind, id, t, { stops, angle });
      paintGlow(context, placed, frame.map(light => light.colour.map(part => part * light.level)), { width, height });
    };
    const still = () => paint(STILL_MOMENT[kind] ?? 1);
    const moving = !calm();
    const resize = new ResizeObserver(([entry]) => {
      const density = Math.min(2, globalThis.devicePixelRatio || 1);
      width = Math.round(entry.contentRect.width * density); height = Math.round(entry.contentRect.height * density);
      canvas.width = width; canvas.height = height;
      placed = fitPoints(MOTIF, width, height, 0.1);
      still();
    });
    const watch = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      if (!seen) { painters.delete(paint); return; }
      still();
      if (!moving) return;
      painters.add(paint);
      if (!timer) timer = globalThis.requestAnimationFrame(run);
    });
    resize.observe(canvas); watch.observe(canvas);
    return () => { painters.delete(paint); resize.disconnect(); watch.disconnect(); };
  // `key` stands for stops.
  }, [kind, id, key, angle]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="choice-art" aria-hidden="true">
      <svg className="choice-art-lines" viewBox="-1.125 -1.125 2.25 2.25" preserveAspectRatio="xMidYMid meet">
        {STRIP_LINES.map(line => <path key={line} d={line}/>)}
        {kind === 'flow' && id === 'path' && <path className="choice-art-path" d={PATH_LINE}/>}
      </svg>
      <canvas ref={ref} className="choice-art-light"/>
    </span>
  );
}

const PHONE = '(max-width: 640px)';
const EDGE = 8;

// Where the cards go: beside the panel their row is in, level with the row, and
// always whole on the screen. Under or over the row when there is no room beside it.
function placeBeside(row, tray) {
  const view = { wide: globalThis.innerWidth, tall: globalThis.innerHeight };
  const box = tray.getBoundingClientRect();
  const panel = (row.closest('[data-testid="adjust-rows"], [role="dialog"]') || row).getBoundingClientRect();
  const at = row.getBoundingClientRect();
  const keep = (value, size, most) => Math.max(EDGE, Math.min(value, most - size - EDGE));
  if (panel.left - box.width - EDGE * 2 >= 0) return { left: panel.left - box.width - EDGE, top: keep(at.top - EDGE * 5, box.height, view.tall) };
  if (panel.right + box.width + EDGE * 2 <= view.wide) return { left: panel.right + EDGE, top: keep(at.top - EDGE * 5, box.height, view.tall) };
  const under = at.bottom + EDGE / 2;
  return { left: keep(at.left, box.width, view.wide), top: under + box.height + EDGE <= view.tall ? under : keep(at.top - box.height - EDGE / 2, box.height, view.tall) };
}

// What one row opens into, floating beside it (panels clip what overflows them);
// on a phone it comes up from the bottom.
export function RowTray({ id, kind, label, onClose, head = null, count = undefined, narrow = false, children }) {
  const anchor = useRef(null);
  const tray = useRef(null);
  const [place, setPlace] = useState(null);
  const phone = globalThis.matchMedia?.(PHONE).matches === true;
  useLayoutEffect(() => {
    if (phone) return undefined;
    const row = anchor.current?.parentElement;
    const fit = () => { if (row && tray.current) setPlace(placeBeside(row, tray.current)); };
    fit();
    globalThis.addEventListener('resize', fit);
    // It may grow while it is open, and stays whole on the screen.
    const grown = new ResizeObserver(fit);
    grown.observe(tray.current);
    return () => { globalThis.removeEventListener('resize', fit); grown.disconnect(); };
  }, [phone]);
  useEffect(() => {
    const away = event => {
      const target = event.target;
      if (tray.current?.contains(target) || target.closest?.('.ptn-row-open, .lw-zoom-menu-list')) return;
      onClose?.();
    };
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose?.(); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
  }, [onClose]);
  const box = (
    <div ref={tray} className={`choice-tray${phone ? ' is-sheet' : ''}${narrow ? ' is-narrow' : ''}`} id={id} data-testid={`${kind}-tray`} data-count={count} role="group" aria-label={label}
         style={phone ? undefined : { left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}>
      {(head || phone) && (
        <div className="choice-head">
          {head}
          {phone && <button type="button" className="choice-done" data-testid={`${kind}-done`} onClick={() => onClose?.()}>Done</button>}
        </div>
      )}
      {children}
    </div>
  );
  return (
    <>
      <span ref={anchor} hidden/>
      {createPortal(phone ? <div className="choice-sheet-back">{box}</div> : box, document.body)}
    </>
  );
}

// The picture cards of one row. `items` are { id, name, note, icon };
// `current` is the chosen id ('' when the selection is mixed). `colours` are the
// colors the selection shows, so the pictures play in them. `children` sit under the cards.
export function ChoiceTray({ id, kind, question, hint = null, items, current, onChoose, onClose, colours = null, angle = 0, children = null }) {
  const stops = pictureStops(colours);
  return (
    <RowTray id={id} kind={kind} label={question} count={items.length} onClose={onClose}
             head={<p className="choice-ask">{question}{hint && <span className="choice-hint"> {hint}</span>}</p>}>
      <div className="choice-cards">
        {items.map(item => {
          const on = current === item.id;
          return (
            <button key={item.id} type="button" className="choice-card" aria-pressed={on} data-testid={`${kind}-card-${item.id}`}
                    onClick={() => onChoose(item.id)}>
              <ChoicePicture kind={kind} id={item.id} stops={stops} angle={on ? angle : 0}/>
              <span className="choice-name">{item.icon}<span>{item.name}</span>
                {on && <svg className="choice-tick" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.500 8.500l3 3 6-7"/></svg>}
              </span>
              <span className="choice-note">{item.note}</span>
            </button>
          );
        })}
      </div>
      {children}
    </RowTray>
  );
}
