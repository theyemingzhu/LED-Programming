import { useEffect, useRef } from 'react';

// A small menu under a button. Arrow keys move, Enter picks, Escape closes
// and gives focus back to the button. A click anywhere else closes it. The
// Escape is stopped here so it does not also close the Home screen.
export function HomeMenu({ open, onClose, anchorRef, label, items, className = '', fixed = false }) {
  const menuRef = useRef(null);

  // Focus moves in at once, not on the next frame: until it does, a quick
  // Escape lands on the button and closes the whole Home screen.
  useEffect(() => {
    if (open) menuRef.current?.querySelector('[role="menuitem"]:not([disabled])')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = event => {
      if (menuRef.current?.contains(event.target) || anchorRef?.current?.contains(event.target)) return;
      onClose(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  // A menu inside a clipped bar (the crumb) sits at screen position instead.
  let style;
  if (fixed && anchorRef?.current) {
    const rect = anchorRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - 296));
    // A button near the bottom of the screen (the footer chip) opens upward.
    style = rect.top > window.innerHeight / 2
      ? { position: 'fixed', bottom: window.innerHeight - rect.top + 6, top: 'auto', left, right: 'auto' }
      : { position: 'fixed', top: rect.bottom + 6, left, right: 'auto' };
  }

  const onKeyDown = event => {
    const entries = [...menuRef.current.querySelectorAll('[role="menuitem"]:not([disabled])')];
    const at = entries.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      entries[(at + 1) % entries.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      entries[(at - 1 + entries.length) % entries.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      entries[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      entries[entries.length - 1]?.focus();
    } else if (event.key === 'Tab') {
      onClose(false);
    }
  };

  return (
    <div ref={menuRef} className={`home-menu ${className}`} role="menu" aria-label={label} style={style} onKeyDown={onKeyDown}>
      {items.map(entry => (
        <button
          key={entry.id}
          type="button"
          role="menuitem"
          className={`home-menu-item${entry.danger ? ' is-danger' : ''}`}
          disabled={entry.disabled}
          title={entry.title}
          onPointerEnter={entry.onPointerEnter}
          onFocus={entry.onFocus}
          onClick={() => {
            // Focus goes back to the button first, so a window this action opens returns focus there.
            anchorRef?.current?.focus();
            onClose(false);
            entry.onSelect();
          }}
        >
          <span className="home-menu-label">{entry.label}</span>
          {entry.badge && <small className="home-menu-badge">{entry.badge}</small>}
        </button>
      ))}
    </div>
  );
}
