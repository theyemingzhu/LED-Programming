import { useCallback, useEffect, useRef, useState } from 'react';
import { useProject } from '../../state/ProjectContext.jsx';

// Press and hold to see the piece as it was before the last change; let go and
// it is back. It is one Undo and one Redo, so both pages, the real pattern
// engine and a connected piece all show the same thing, and nothing is lost.
export function BeforeHold({ className = '' }) {
  const { undoLayout, redoLayout, layoutHistLen } = useProject();
  const [held, setHeld] = useState(false);
  const down = useRef(false);
  const redo = useRef(redoLayout);
  redo.current = redoLayout;
  const release = useCallback(() => {
    if (!down.current) return;
    down.current = false;
    setHeld(false);
    redo.current();
  }, []);
  const press = () => {
    if (down.current || !layoutHistLen) return;
    if (undoLayout()?.ok === false) return;
    down.current = true;
    setHeld(true);
  };
  useEffect(() => {
    // However the hold ends, the change comes back.
    const ends = ['pointerup', 'pointercancel', 'keyup', 'blur', 'pagehide'];
    ends.forEach(type => window.addEventListener(type, release));
    return () => { ends.forEach(type => window.removeEventListener(type, release)); release(); };
  }, [release]);
  return (
    <button type="button" className={`${className} before-hold${held ? ' on' : ''}`} data-testid="before-hold" aria-pressed={held} disabled={!held && !layoutHistLen}
            aria-label="Press and hold to see it before your last change" title={held ? 'Before your last change' : 'Press and hold: before your last change'}
            onPointerDown={event => { if (event.button === 0) { event.currentTarget.releasePointerCapture?.(event.pointerId); press(); } }}
            onContextMenu={event => event.preventDefault()}
            onKeyDown={event => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); press(); } }}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v14M10 4H4v12h6"/><path d="M12.500 4H16v12h-3.500" strokeDasharray="2 2"/></svg>
    </button>
  );
}
