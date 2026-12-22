import { useEffect, useRef, useState } from 'react';
import './canvas-polish.css';
import { formatCombo, shortcutFor } from '../../../lib/shortcuts.js';

// The zoom percentage as a small button. It opens the View menu: the views
// people go back to, and the canvas switches that would otherwise need a key
// the browser already owns (Cmd+1 picks a tab, Cmd+U shows page source, Tab
// moves focus). Only Fit all has a key, F, and it is written beside it.
const ITEMS = [
  { id: 'fit', label: 'Fit all', register: 'zoom-fit' },
  { id: 'actual', label: '100%' },
  { id: 'selection', label: 'Zoom to selection' },
];

export function ZoomMenu({ zoom, onFit, onActual, onSelection, view = null, className = '', testId, above = false }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const percent = Math.round(zoom * 100);
  const run = { fit: onFit, actual: onActual, selection: onSelection };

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
    const items = [...rootRef.current.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
    const at = items.indexOf(document.activeElement);
    const move = index => { event.preventDefault(); items[(index + items.length) % items.length]?.focus(); };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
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
          {ITEMS.map(item => (
            <button key={item.id} type="button" role="menuitem" tabIndex={-1} data-testid={`zoom-menu-${item.id}`}
                    onClick={() => { close(false); run[item.id]?.(); }}>
              <span>{item.label}</span>
              {item.register && <kbd>{formatCombo(shortcutFor(item.register).combos.at(-1))}</kbd>}
            </button>
          ))}
          {view && <>
            <span className="lw-zoom-menu-sep" role="separator"/>
            {view.onToggleWallView && <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.wallView)} tabIndex={-1}
                    data-testid="view-menu-wall" onClick={() => { close(false); view.onToggleWallView(); }}>
              <span>Wall view</span><span className="lw-zoom-check" aria-hidden="true">{view.wallView ? '✓' : ''}</span>
            </button>}
            <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.smartGuides)} tabIndex={-1}
                    data-testid="view-menu-guides" onClick={() => { close(false); view.onToggleGuides?.(); }}>
              <span>Smart guides</span><span className="lw-zoom-check" aria-hidden="true">{view.smartGuides ? '✓' : ''}</span>
            </button>
            {view.onToggleBoundingBox && <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.boundingBox)} tabIndex={-1}
                    data-testid="view-menu-bounding-box" onClick={() => { close(false); view.onToggleBoundingBox(); }}>
              <span>Show bounding box</span><span className="lw-zoom-check" aria-hidden="true">{view.boundingBox ? '✓' : ''}</span>
            </button>}
            {view.onToggleShowSelection && <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.showSelection)} tabIndex={-1}
                    data-testid="view-menu-selection" onClick={() => { close(false); view.onToggleShowSelection(); }}>
              <span>Show selection on canvas</span><span className="lw-zoom-check" aria-hidden="true">{view.showSelection ? '✓' : ''}</span>
            </button>}
            {view.onToggleRulers && <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.rulers)} tabIndex={-1}
                    data-testid="view-menu-rulers" onClick={() => { close(false); view.onToggleRulers(); }}>
              <span>Rulers</span><span className="lw-zoom-check" aria-hidden="true">{view.rulers ? '✓' : ''}</span>
            </button>}
            {view.onClearGuides && <button type="button" role="menuitem" tabIndex={-1}
                    data-testid="view-menu-clear-guides" onClick={() => { close(false); view.onClearGuides(); }}>
              <span>Clear guides</span>
            </button>}
            <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.panelsHidden)} tabIndex={-1}
                    data-testid="view-menu-panels" onClick={() => { close(false); view.onTogglePanels?.(); }}>
              <span>Hide panels</span><span className="lw-zoom-check" aria-hidden="true">{view.panelsHidden ? '✓' : ''}</span>
            </button>
            {view.onToggleRail && <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.railCollapsed)} tabIndex={-1}
                    data-testid="view-menu-rail" onClick={() => { close(false); view.onToggleRail(); }}>
              <span>Collapse panels to icons</span><span className="lw-zoom-check" aria-hidden="true">{view.railCollapsed ? '✓' : ''}</span>
            </button>}
            {view.onToggleLightsDown && <button type="button" role="menuitemcheckbox" aria-checked={Boolean(view.lightsDown)} tabIndex={-1}
                    data-testid="view-menu-lights-down" onClick={() => { close(false); view.onToggleLightsDown(); }}>
              <span>Lights down while playing</span><span className="lw-zoom-check" aria-hidden="true">{view.lightsDown ? '✓' : ''}</span>
            </button>}
            <button type="button" role="menuitem" tabIndex={-1} data-testid="view-menu-show-all"
                    disabled={!view.anyHidden} onClick={() => { close(false); view.onShowAll?.(); }}>
              <span>Show everything</span>
            </button>
            <span className="lw-zoom-menu-sep" role="separator"/>
            <button type="button" role="menuitem" tabIndex={-1} data-testid="view-menu-shortcuts"
                    onClick={() => { close(false); window.dispatchEvent(new CustomEvent('lw:shortcuts-sheet')); }}>
              <span>Keyboard shortcuts</span><kbd>?</kbd>
            </button>
          </>}
        </div>
      )}
    </span>
  );
}
