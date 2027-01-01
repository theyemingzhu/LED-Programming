import { useRef } from 'react';

// On a phone the piece fills the top half and one drawer sits under the thumb.
// The tabs say what is in it; the open tab closes it, and dragging the tabs
// makes it taller or shorter.
const TABS = [['looks', 'Comps'], ['timeline', 'Timeline'], ['layers', 'Layers']];
const LEAST = 150;
const MOST = 0.62; // of the window: the piece always keeps some of it

export function PhoneDrawerTabs({ tabs = TABS, open, height, onOpen, onHeight, children }) {
  const drag = useRef(null);
  const moved = useRef(false);
  const start = event => {
    if (event.target.closest('.la-drawer-end')) return;
    moved.current = false;
    const from = event.currentTarget.parentElement.querySelector('[data-drawer-room]')?.getBoundingClientRect().height || 0;
    drag.current = { y: event.clientY, from, id: event.pointerId };
  };
  const move = event => {
    const now = drag.current;
    if (!now || now.id !== event.pointerId) return;
    const up = now.y - event.clientY;
    if (!moved.current && Math.abs(up) < 8) return;
    if (!moved.current) event.currentTarget.setPointerCapture?.(event.pointerId);
    moved.current = true;
    const next = now.from + up;
    if (next < LEAST / 2) { onOpen(null); return; }
    if (!open) onOpen(tabs[0][0]);
    onHeight?.(Math.round(Math.max(LEAST, Math.min(window.innerHeight * MOST, next))));
  };
  const end = () => { drag.current = null; };
  return (
    <div className="la-drawer-tabs" data-testid="phone-drawer-tabs" role="tablist" aria-label="Drawer"
         onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
         onClickCapture={event => { if (moved.current) { moved.current = false; event.stopPropagation(); event.preventDefault(); } }}
         data-height={height || undefined}>
      <span className="la-drawer-grip" aria-hidden="true"/>
      {tabs.map(([id, name]) => (
        <button key={id} type="button" role="tab" className="la-drawer-tab" data-testid={`drawer-${id}`} aria-selected={open === id}
                onClick={() => onOpen(open === id ? null : id)}>{name}</button>
      ))}
      {/* What the piece is doing, or the one press it waits for: in reach whatever is open. */}
      {children && <span className="la-drawer-end">{children}</span>}
    </div>
  );
}
