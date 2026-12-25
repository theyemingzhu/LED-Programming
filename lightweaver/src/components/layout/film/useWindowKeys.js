import { useCallback, useEffect, useRef } from 'react';

/**
 * The keys of a window that covers Layout: Escape calls `onClose`, Tab stays inside, and nothing
 * pressed here reaches the canvas behind, where Delete removes strips. Focus goes back when it
 * closes. Returns the same close, for the button.
 */
export function useWindowKeys(rootRef, onClose) {
  const closeRef = useRef(null);
  closeRef.current = onClose;
  useEffect(() => {
    const root = rootRef.current;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.focus();
    const onKey = event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const stops = [...root.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(node => node.offsetParent !== null);
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === root)) return;
      event.preventDefault();
      (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
    };
    root.addEventListener('keydown', onKey);
    return () => { root.removeEventListener('keydown', onKey); if (back?.isConnected) back.focus(); };
  }, [rootRef]);
  return useCallback(() => closeRef.current(), []);
}
