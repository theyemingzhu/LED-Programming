import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './floating-panel.css';

// The shell for Pattern options and Swatch options: an Illustrator-style panel
// that floats over the canvas stage with no dimming, so the wall stays in view
// while a pattern is tuned. Drag it by its title bar (it stays inside the
// stage), double-click the title bar or press the chevron to fold it to the bar.
// Position and folded state are remembered per kind of panel. Escape closes it.
// It renders into `slot` (the canvas stage); without one it renders in place.

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
const Icon = {
  chevron: svg(<path d="m4 6 4 4 4-4"/>),
  close: svg(<path d="m4 4 8 8M12 4l-8 8"/>),
};

const keyOf = id => `lw_float_${id}`;
function readSaved(id) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(keyOf(id)) || 'null');
    return {
      pos: saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? { x: saved.x, y: saved.y } : null,
      folded: saved?.folded === true,
    };
  } catch { return { pos: null, folded: false }; }
}
function writeSaved(id, value) {
  try { window.localStorage.setItem(keyOf(id), JSON.stringify({ x: value.pos?.x ?? null, y: value.pos?.y ?? null, folded: value.folded })); } catch { /* storage may be off */ }
}

const INTERACTIVE = 'button, input, select, textarea, a, [data-no-drag]';

export function FloatingPanel({ slot = null, storageId, testId, title, titleId, head = null, closeTestId = null, className = '', onClose, children }) {
  const rootRef = useRef(null);
  const saved = useRef(null);
  if (!saved.current) saved.current = readSaved(storageId);
  const [pos, setPos] = useState(saved.current.pos);
  const [folded, setFolded] = useState(saved.current.folded);
  const dragRef = useRef(null);

  const clamp = useCallback((x, y) => {
    const root = rootRef.current;
    const stage = root?.offsetParent;
    if (!root || !stage) return { x, y };
    const bar = root.firstElementChild?.offsetHeight || 24;
    return {
      x: Math.min(Math.max(0, x), Math.max(0, stage.clientWidth - root.offsetWidth)),
      y: Math.min(Math.max(0, y), Math.max(0, stage.clientHeight - bar)),
    };
  }, []);

  // A remembered spot may lie outside a smaller stage now: pull it back in.
  useLayoutEffect(() => {
    if (!pos) return undefined;
    const fit = () => setPos(current => {
      if (!current) return current;
      const next = clamp(current.x, current.y);
      return next.x === current.x && next.y === current.y ? current : next;
    });
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [Boolean(pos), clamp]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes it. Captured so the canvas underneath does not also act on it.
  useEffect(() => {
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      // Only when the panel or nothing in particular has focus, and never while
      // typing: Layout's own Escape (draw, preview tools) keeps working.
      const target = event.target;
      const inPanel = rootRef.current?.contains(target);
      if (!inPanel && target !== document.body && target !== document.documentElement) return;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Take focus unless something inside already asked for it (a Done button, say).
  useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
  }, []);

  const remember = (nextPos, nextFolded) => writeSaved(storageId, { pos: nextPos, folded: nextFolded });
  const toggleFold = () => { const next = !folded; setFolded(next); remember(pos, next); };

  const onPointerDown = event => {
    if (event.button !== 0 || event.target.closest?.(INTERACTIVE)) return;
    const root = rootRef.current;
    if (!root) return;
    dragRef.current = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x: root.offsetLeft, y: root.offsetTop };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = event => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    drag.last = clamp(drag.x + event.clientX - drag.sx, drag.y + event.clientY - drag.sy);
    setPos(drag.last);
  };
  const endDrag = event => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    // Remember where it was put down; a state updater must not write storage
    // (React may run it twice).
    if (drag.last) remember(drag.last, folded);
  };

  const panel = (
    <section ref={rootRef} className={`fp ${className}`.trim()} role="dialog" aria-labelledby={titleId} tabIndex={-1} data-testid={testId}
             data-folded={folded ? 'true' : undefined} style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined}>
      <header className="fp-bar" data-testid={`${testId}-titlebar`} title="Drag to move. Double-click to fold."
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
              onDoubleClick={event => { if (!event.target.closest?.(INTERACTIVE)) toggleFold(); }}>
        <button type="button" className="fp-icon fp-chevron" data-testid={`${testId}-fold`} aria-expanded={!folded}
                aria-label={folded ? 'Unfold' : 'Fold'} title={folded ? 'Unfold' : 'Fold'} onClick={toggleFold}>{Icon.chevron}</button>
        <h2 id={titleId} className="fp-title">{title}</h2>
        {head}
        <button type="button" className="fp-icon" aria-label="Close" title="Close (Escape)" data-testid={closeTestId || `${testId}-close`}
                onClick={onClose}>{Icon.close}</button>
      </header>
      {!folded && <div className="fp-body" data-testid={`${testId}-body`}>{children}</div>}
    </section>
  );
  return slot ? createPortal(panel, slot) : panel;
}
