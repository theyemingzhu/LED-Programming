import { useCallback, useEffect, useRef, useState } from 'react';
import { formatCombo, hasMod, isTypingTarget, visibleShortcutGroups } from '../../lib/shortcuts.js';
import { isInstalledApp } from '../../lib/installApp.js';
import './shortcut-sheet.css';

// The list of every shortcut, opened with ? (or from a menu through the
// lw:shortcuts-sheet event). Quiet by design: a dark panel, plain rows, a text
// Close. It reads the register in lib/shortcuts.js and writes nothing.

export const OPEN_SHORTCUT_SHEET_EVENT = 'lw:shortcuts-sheet';

function anotherDialogOpen(own) {
  return [...document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog[open]')].some(node => node !== own && !own?.contains(node));
}

export function ShortcutSheet() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef(null);
  const returnRef = useRef(null);

  const show = useCallback(() => {
    if (anotherDialogOpen(panelRef.current)) return;
    returnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    const back = returnRef.current;
    returnRef.current = null;
    window.requestAnimationFrame(() => { if (back?.isConnected) back.focus(); });
  }, []);

  useEffect(() => {
    const onKey = event => {
      if (event.defaultPrevented || event.isComposing) return;
      const question = event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey;
      const slash = event.key === '/' && hasMod(event) && !event.altKey && !event.shiftKey;
      if (!question && !slash) return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      show();
    };
    const onOpen = () => show();
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_SHORTCUT_SHEET_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_SHORTCUT_SHEET_EVENT, onOpen);
    };
  }, [show]);

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.querySelector('[data-sheet-close]')?.focus();
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (event.key !== 'Tab') return;
      const focusable = [...panelRef.current.querySelectorAll('button, [href], [tabindex="0"]')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      else if (!panelRef.current.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!open) return null;
  return (
    <div className="ksheet-scrim" data-testid="shortcut-sheet-scrim" onPointerDown={event => { if (event.target === event.currentTarget) close(); }}>
      <div ref={panelRef} className="ksheet" role="dialog" aria-modal="true" aria-labelledby="ksheet-title" data-testid="shortcut-sheet">
        <div className="ksheet-head">
          <h2 id="ksheet-title" className="ksheet-title">Keyboard shortcuts</h2>
          <button type="button" className="ksheet-close" data-sheet-close data-testid="shortcut-sheet-close" onClick={close}>Close</button>
        </div>
        <div className="ksheet-body">
          {visibleShortcutGroups({ installed: isInstalledApp() }).map(group => (
            <section key={group.id} className="ksheet-group" aria-label={group.title}>
              <h3 className="ksheet-group-title">{group.title}</h3>
              <ul className="ksheet-list">
                {group.items.map(item => (
                  <li key={item.id} className="ksheet-row">
                    <span className="ksheet-label">{item.label}</span>
                    <span className="ksheet-keys">
                      {item.combos.map(combo => <kbd key={combo} className="ksheet-kbd">{formatCombo(combo)}</kbd>)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
