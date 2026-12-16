// The guide for someone who lives with a piece: a sheet with four short pages,
// opened from "Guide" on Your pieces and, once per account per browser, by
// itself. The words are in lib/ownerGuide.js; this only draws them.
//
// On a phone it is a sheet from the bottom, the same shape as "All together".
// The four tabs sit in one row; the one primary button moves to the next page
// and reads Done on the last.
import { useRef, useState } from 'react';

import { directProbingBlocked } from '../../lib/cardPicker.js';
import { ownerGuidePages } from '../../lib/ownerGuide.js';
import { CloudLibraryDialogPortal } from '../projects/ProjectHistoryDialog.jsx';
import '../projects/pieces-phone.css';

// Tests run on http, where the real check never fires; they set the same flag
// the piece remote reads (PieceRemote.jsx).
const TEST_SERVER = import.meta.env?.VITE_LW_TEST_SERVER === '1';
const probingBlocked = () => (TEST_SERVER && typeof globalThis.__lwProbingBlocked === 'boolean' ? globalThis.__lwProbingBlocked : directProbingBlocked());

export function OwnerGuide({ onClose, blocked = probingBlocked() }) {
  const pages = ownerGuidePages({ blocked });
  const [index, setIndex] = useState(0);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const tabRefs = useRef([]);
  const page = pages[index];
  const last = index === pages.length - 1;

  const onTabKey = (event, at) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (at + step + pages.length) % pages.length;
    setIndex(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className="cloud-library-dialog owner-guide" role="dialog" aria-modal="true"
          aria-labelledby="owner-guide-title" data-testid="owner-guide" data-blocked={blocked ? 'yes' : 'no'}>
          <div className="owner-guide-head">
            <h2 id="owner-guide-title">Guide</h2>
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          <div className="owner-guide-tabs" role="tablist" aria-label="Guide pages">
            {pages.map((item, at) => (
              <button key={item.id} type="button" role="tab" id={`owner-guide-tab-${item.id}`}
                ref={element => { tabRefs.current[at] = element; }}
                className="owner-guide-tab" aria-selected={at === index} aria-controls="owner-guide-panel"
                tabIndex={at === index ? 0 : -1} data-testid={`owner-guide-tab-${item.id}`}
                onKeyDown={event => onTabKey(event, at)} onClick={() => setIndex(at)}>
                {item.tab}
              </button>
            ))}
          </div>
          <div id="owner-guide-panel" className="owner-guide-page" role="tabpanel" aria-labelledby={`owner-guide-tab-${page.id}`}
            data-testid="owner-guide-page" data-page={page.id}>
            <h3>{page.title}</h3>
            {page.intro && <p className="owner-guide-intro">{page.intro}</p>}
            <ol className="owner-guide-steps">
              {page.steps.map(step => <li key={step}>{step}</li>)}
            </ol>
          </div>
          <div className="owner-guide-foot">
            <button type="button" className="btn primary" data-testid="owner-guide-next"
              onClick={() => (last ? onClose() : setIndex(index + 1))}>{last ? 'Done' : 'Next'}</button>
          </div>
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
