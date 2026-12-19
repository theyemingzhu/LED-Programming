import { useEffect, useRef, useState } from 'react';
import './canvas-polish.css';
import { tip } from '../../../lib/shortcuts.js';
import { enterPaintLive, exitPaintLive, usePaintLive } from './paintLiveStore.js';

// The tools a viewer reaches with V, A, C, R, H and Z (P is the Draw button
// beside them, O is Reflect). Icons only, thin lines, like the rest of the
// toolbar; the title names the key and the pressed state shows the tool.
// Rotate and Reflect share one place: the small corner triangle (or a long
// press) opens the pair.
const ICONS = {
  select: <path fill="currentColor" d="M4 2.500v10l2.600-2.500 1.900 3.900 1.700-.8-1.900-3.800H12z"/>,
  direct: <path d="M4 2.500v10l2.600-2.500 1.900 3.900 1.700-.8-1.900-3.800H12z"/>,
  scissors: <path d="M5.600 10.600 11.500 2.500M10.400 10.600 4.500 2.500M6.300 12a1.800 1.800 0 1 1-3.600 0 1.800 1.800 0 0 1 3.600 0zM13.300 12a1.800 1.800 0 1 1-3.600 0 1.800 1.800 0 0 1 3.600 0z"/>,
  rotate: <path d="M13 8a5 5 0 1 1-1.600-3.700M13 2.500v3h-3"/>,
  reflect: <path d="M8 2v12M5.500 5 2.500 8l3 3zM10.500 5l3 3-3 3z"/>,
  hand: <path d="M5.500 8.500V4.200a1 1 0 0 1 2 0V7M7.500 7V3a1 1 0 0 1 2 0v4M9.500 7V3.800a1 1 0 0 1 2 0V8M11.500 6.200a1 1 0 0 1 2 0V10a4.500 4.500 0 0 1-4.500 4.500h-.700a4 4 0 0 1-2.800-1.200L2.800 10.400a1 1 0 0 1 1.400-1.400l1.300 1.300"/>,
  paint: <path d="M13.500 2.500c.8.8.8 1.700 0 2.500L8.300 10.200 6 8l5.200-5.200c.8-.8 1.700-.8 2.300-.3zM5.700 8.800c-1.600.1-2.200 1.300-2.200 2.400 0 .8-.5 1.300-1 1.600 2.800.9 5.500-.2 5.500-2.200M6 8l2 2.200"/>,
  zoom: <path d="M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM10.300 10.300 14 14M5 7h4M7 5v4"/>,
};

const TOOLS = {
  select: { id: 'select', label: 'Selection', register: 'tool-select', note: ' Scale from the box handles.' },
  direct: { id: 'direct', label: 'Direct Selection', register: 'tool-direct', note: ' Drag a strip end to trim or extend it.' },
  scissors: { id: 'scissors', label: 'Scissors', register: 'tool-scissors', note: ' Click a strip to cut it in two.' },
  rotate: { id: 'rotate', label: 'Rotate', register: 'tool-rotate', note: ' Click to set the pivot, then drag. Shift snaps to 15 degrees.' },
  reflect: { id: 'reflect', label: 'Reflect', register: 'tool-reflect', note: ' Select strips, then click and drag to set a mirror line. Shift snaps to 45 degrees.' },
  hand: { id: 'hand', label: 'Hand', register: 'tool-hand', note: ' Double-click fits everything.' },
  zoom: { id: 'zoom', label: 'Zoom', register: 'tool-zoom', note: ' Alt-click zooms out.' },
};

const ORDER = ['select', 'direct', 'scissors', 'group', 'hand', 'zoom'];
const GROUP = ['rotate', 'reflect'];
const LONG_PRESS_MS = 450;

const Icon = ({ id }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
       strokeWidth="1.300" strokeLinecap="round" strokeLinejoin="round">{ICONS[id]}</svg>
);

// The Paint live tool: draw light on the artwork and record it as a take. Choosing it
// puts its options in the Control bar; any other tool, or Done there, leaves it.
export function PaintLiveToolButton({ onTool }) {
  const paint = usePaintLive();
  const label = 'Paint live';
  return (
    <button type="button" className={`tb-btn icon pl-tool${paint.active ? ' active' : ''}`} data-testid="layout-tool-paint" aria-pressed={paint.active}
            aria-label={label} title="Paint live: draw light on the piece with a finger or mouse, and keep it as a take"
            onClick={() => { if (paint.active) { exitPaintLive(); return; } onTool?.('select'); enterPaintLive(null); }}>
      <Icon id="paint"/>
    </button>
  );
}

const titleOf = item => `${tip(item.register, item.label)}.${item.note}`.replace(/\.$/, '');

export function CanvasToolButtons({ tool, onTool, onFitAll }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState('rotate');
  const rootRef = useRef(null);
  const pressRef = useRef(0);
  const longRef = useRef(false);

  useEffect(() => {
    if (!open) return undefined;
    const away = event => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  useEffect(() => { if (GROUP.includes(tool) && !TOOLS[tool].disabled) setShown(tool); }, [tool]);
  useEffect(() => () => window.clearTimeout(pressRef.current), []);

  const renderTool = (item, extra = {}) => (
    <button key={item.id} type="button"
            className={`tb-btn icon${tool === item.id ? ' active' : ''}`}
            data-testid={`layout-tool-${item.id}`}
            aria-pressed={tool === item.id}
            aria-label={item.label}
            disabled={item.disabled}
            title={titleOf(item)}
            onClick={() => onTool(item.id)}
            onDoubleClick={item.id === 'hand' ? onFitAll : undefined}
            {...extra}>
      <Icon id={item.id}/>
    </button>
  );

  return (
    <div className="tb-group la-tool-group" role="group" aria-label="Tools">
      {ORDER.map(id => {
        if (id !== 'group') return renderTool(TOOLS[id]);
        const item = TOOLS[shown];
        return (
          <span key="group" className="la-tool-pair" ref={rootRef}>
            {renderTool(item, {
              onPointerDown: () => {
                longRef.current = false;
                window.clearTimeout(pressRef.current);
                pressRef.current = window.setTimeout(() => { longRef.current = true; setOpen(true); }, LONG_PRESS_MS);
              },
              onPointerUp: () => window.clearTimeout(pressRef.current),
              onPointerLeave: () => window.clearTimeout(pressRef.current),
              onClick: () => { if (longRef.current) { longRef.current = false; return; } onTool(item.id); },
            })}
            <button type="button" className="la-tool-corner" data-testid="layout-tool-group-toggle"
                    aria-label="More tools: Rotate and Reflect" aria-haspopup="menu" aria-expanded={open}
                    title="Rotate and Reflect"
                    onClick={event => { event.stopPropagation(); setOpen(value => !value); }}/>
            {open && (
              <div className="la-tool-popout" role="menu" aria-label="Rotate and Reflect" data-testid="layout-tool-popout">
                {GROUP.map(id => {
                  const entry = TOOLS[id];
                  return (
                    <button key={id} type="button" role="menuitem" className={`tb-btn icon${tool === id ? ' active' : ''}`}
                            data-testid={`layout-tool-pop-${id}`} disabled={entry.disabled} aria-label={entry.label}
                            title={titleOf(entry)}
                            onClick={() => { setShown(id); setOpen(false); onTool(id); }}>
                      <Icon id={id}/>
                    </button>
                  );
                })}
              </div>
            )}
          </span>
        );
      })}
    </div>
  );
}
