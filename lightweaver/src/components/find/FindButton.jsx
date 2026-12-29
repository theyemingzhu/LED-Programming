import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import './find.css';

const FindPanel = lazy(() => import('./FindPanel.jsx'));

// The one box that finds anything, in the top bar. It looks like the box it opens.
export function FindButton() {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const close = useCallback((refocus = false) => { setOpen(false); if (refocus) button.current?.focus(); }, []);
  return (
    <div className="find">
      <button ref={button} type="button" className="find-button" data-testid="find-open" aria-haspopup="dialog" aria-expanded={open} aria-label="Find anything" title="Find anything: a tool, a pattern, a part of the piece"
              onClick={() => setOpen(value => !value)}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round"><circle cx="7" cy="7" r="4.200"/><path d="m10.200 10.200 3.300 3.300"/></svg>
        <span>Find anything</span>
      </button>
      {open && <Suspense fallback={null}><FindPanel anchor={button} close={close}/></Suspense>}
    </div>
  );
}
