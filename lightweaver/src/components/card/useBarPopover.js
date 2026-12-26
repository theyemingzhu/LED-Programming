// A box that hangs above the bottom bar: where it sits, and what puts it away.
import { useEffect, useLayoutEffect, useState } from 'react';

/** Where the menu sits: above the bar on a computer, a sheet from the bottom on a phone (card-tabs.css). */
export function usePlaceAbove(anchorRef, open) {
  const [place, setPlace] = useState(null);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const measure = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      const bar = anchorRef.current?.closest('footer')?.getBoundingClientRect();
      if (!anchor || !bar) return;
      const width = Math.min(340, window.innerWidth - 16);
      const bottom = Math.max(8, window.innerHeight - bar.top + 6);
      setPlace({ '--cs-bottom': `${bottom}px`, '--cs-left': `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`, '--cs-max': `${window.innerHeight - bottom - 16}px` });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [anchorRef, open]);
  return place;
}

export function useDismiss({ open, popRef, anchorRef, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose(popRef.current?.contains(document.activeElement) || anchorRef.current === document.activeElement);
    };
    const onPointer = event => {
      if (popRef.current?.contains(event.target) || anchorRef.current?.contains(event.target)) return;
      onClose(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer, true); };
  }, [open, popRef, anchorRef, onClose]);
}
