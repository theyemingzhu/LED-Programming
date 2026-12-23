import { useEffect, useRef, useState } from 'react';
import './canvas-polish.css';
import { keysFor } from '../menus/MenuBar.jsx';

// The zoom percentage as a small button. It opens the View list: the very items
// the header's View menu shows (menus/layoutMenus.js, viewMenuItems), so a view
// switch is found in either place under the same name.
export function ZoomMenu({ zoom, items = [], className = '', testId, above = false }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const percent = Math.round(zoom * 100);

  useEffect(() => {
    if (!open) return undefined;
    rootRef.current?.querySelector('[role^="menuitem"]')?.focus();
    const away = event => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };
  const onMenuKey = event => {
    const entries = [...rootRef.current.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
    const at = entries.indexOf(document.activeElement);
    const move = index => { event.preventDefault(); entries[(index + entries.length) % entries.length]?.focus(); };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(entries.length - 1);
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Tab') close(false);
  };

  return (
    <span className={`lw-zoom-menu${above ? ' is-above' : ''}`} ref={rootRef}>
      <button type="button" ref={triggerRef} className={`lw-zoom-readout ${className}`.trim()} data-testid={testId}
              aria-haspopup="menu" aria-expanded={open} aria-label={`Zoom ${percent}%`} title="View"
              onClick={() => setOpen(value => !value)}
              onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}>
        {percent}%
      </button>
      {open && (
        <div className="lw-zoom-menu-list" role="menu" aria-label="Zoom" onKeyDown={onMenuKey}>
          {items.map((item, index) => {
            if (item.sep) return <span key={`s${index}`} className="lw-zoom-menu-sep" role="separator"/>;
            if (item.heading) return <span key={`h${index}`} className="lw-zoom-menu-heading" role="presentation">{item.heading}</span>;
            const keys = keysFor(item);
            const state = item.checked !== undefined;
            return (
              <button key={item.id} type="button" tabIndex={-1} disabled={item.disabled} data-testid={`zoom-menu-${item.id}`}
                      role={item.radio ? 'menuitemradio' : state ? 'menuitemcheckbox' : 'menuitem'}
                      aria-checked={state ? Boolean(item.checked) : undefined}
                      onClick={() => { close(false); item.run?.(); }}>
                <span>{item.label}</span>
                {state ? <span className="lw-zoom-check" aria-hidden="true">{item.checked ? (item.radio ? '•' : '✓') : ''}</span> : keys && <kbd>{keys}</kbd>}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
