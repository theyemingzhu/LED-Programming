// The guide for someone who lives with a piece. No documents: one drawing, a
// few words and one button per card, and the button leads into the real screen,
// where a pointer (GuidePointer.jsx) shows the one control to touch.
//   welcome   the first card, once per account per browser
//   menu      the Guide button: large tiles, each a drawing and a few words
//   computer  where this browser cannot reach a piece
//   wifi      the five drawn cards for a new Wi-Fi; the only part that cannot
//             lead into a live control, because it happens on the piece's own network
// The words are in lib/ownerGuide.js, the drawings in guideArt.jsx. This
// component only draws them; YourPieces.jsx decides what each choice does.
import { useRef, useState } from 'react';

import { GUIDE_COMPUTER, GUIDE_WELCOME, GUIDE_WIFI_STEPS, guideTiles, welcomeButton } from '../../lib/ownerGuide.js';
import { CloudLibraryDialogPortal } from '../projects/ProjectHistoryDialog.jsx';
import { GuideArt } from './guideArt.jsx';
import './guide.css';

function Frame({ label, className, onClose, focusRef, testId, children, onKeyDown, ...rest }) {
  const dialogRef = useRef(null);
  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={focusRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className={`cloud-library-dialog ${className}`} role="dialog" aria-modal="true"
          aria-labelledby={`${testId}-title`} data-testid={testId} data-guide-view={rest['data-view']} onKeyDown={onKeyDown}>
          {typeof children === 'function' ? children(`${testId}-title`) : children}
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}

function Welcome({ pieces, onClose, onChoose }) {
  const primary = useRef(null);
  const first = (pieces || []).find(piece => piece?.cardId) || null;
  return (
    <Frame label="Welcome" className="guide-card" testId="owner-guide" data-view="welcome" onClose={onClose} focusRef={primary}>
      {titleId => (
        <>
          <div className="guide-card-art"><GuideArt id={GUIDE_WELCOME.art} /></div>
          <div className="guide-card-copy">
            <h2 id={titleId}>{GUIDE_WELCOME.headline}</h2>
            <p>{GUIDE_WELCOME.line}</p>
          </div>
          <div className="guide-card-actions">
            <button ref={primary} type="button" className="btn primary" data-testid="owner-guide-primary"
              onClick={() => (first ? onChoose('open-first') : onClose())}>{welcomeButton(first)}</button>
            <button type="button" className="guide-quiet" data-testid="owner-guide-not-now" onClick={onClose}>{GUIDE_WELCOME.quiet}</button>
          </div>
        </>
      )}
    </Frame>
  );
}

function Menu({ pieces, blocked, onClose, onChoose }) {
  const closeRef = useRef(null);
  const tiles = guideTiles({ pieces, blocked });
  return (
    <Frame label="Guide" className="guide-menu" testId="owner-guide" data-view="menu" onClose={onClose} focusRef={closeRef}>
      {titleId => (
        <>
          <div className="guide-menu-head">
            <h2 id={titleId}>Guide</h2>
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          <div className="guide-tiles" data-testid="owner-guide-tiles">
            {tiles.map(tile => (
              <button key={tile.id} type="button" className="guide-tile" data-testid={`owner-guide-tile-${tile.id}`} onClick={() => onChoose(tile.id)}>
                <span aria-hidden="true"><GuideArt id={tile.art} /></span>
                {tile.label}
              </button>
            ))}
          </div>
        </>
      )}
    </Frame>
  );
}

function Computer({ onClose }) {
  const primary = useRef(null);
  return (
    <Frame label="Computer" className="guide-card" testId="owner-guide" data-view="computer" onClose={onClose} focusRef={primary}>
      {titleId => (
        <>
          <div className="guide-card-art"><GuideArt id={GUIDE_COMPUTER.art} /></div>
          <div className="guide-card-copy">
            <h2 id={titleId}>{GUIDE_COMPUTER.headline}</h2>
            <p>{GUIDE_COMPUTER.line}</p>
          </div>
          <div className="guide-card-actions">
            <button ref={primary} type="button" className="btn primary" data-testid="owner-guide-primary" onClick={onClose}>{GUIDE_COMPUTER.button}</button>
          </div>
        </>
      )}
    </Frame>
  );
}

const SWIPE = 40;

function WifiWalk({ onClose }) {
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState('next');
  const nextRef = useRef(null);
  const touch = useRef(null);
  const last = index === GUIDE_WIFI_STEPS.length - 1;
  const step = GUIDE_WIFI_STEPS[index];
  const go = to => {
    if (to < 0 || to >= GUIDE_WIFI_STEPS.length || to === index) return;
    setDir(to > index ? 'next' : 'back');
    setIndex(to);
  };
  const onKeyDown = event => {
    if (event.key === 'ArrowRight') { event.preventDefault(); go(index + 1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
  };
  return (
    <Frame label="New Wi-Fi" className="guide-card" testId="owner-guide" data-view="wifi" onClose={onClose} focusRef={nextRef} onKeyDown={onKeyDown}>
      {titleId => (
        <>
          <div className="guide-walk-stage" data-testid="owner-guide-wifi"
            onTouchStart={event => { touch.current = event.changedTouches[0]?.clientX ?? null; }}
            onTouchEnd={event => {
              const start = touch.current;
              touch.current = null;
              const end = event.changedTouches[0]?.clientX;
              if (start === null || end === undefined) return;
              if (end - start <= -SWIPE) go(index + 1);
              else if (end - start >= SWIPE) go(index - 1);
            }}>
            <div className="guide-slide" key={step.id} data-dir={dir} data-testid="owner-guide-card" data-step={step.id}
              role="group" aria-roledescription="step" aria-label={`Step ${index + 1} of ${GUIDE_WIFI_STEPS.length}`}>
              <div className="guide-card-art"><GuideArt id={step.art} /></div>
              <div className="guide-card-copy" aria-live="polite">
                <h2 id={titleId}>{step.headline}</h2>
                <p>{step.line}</p>
              </div>
            </div>
          </div>
          <div className="guide-dots" role="group" aria-label="Steps">
            {GUIDE_WIFI_STEPS.map((item, at) => (
              <button key={item.id} type="button" className="guide-dot" aria-label={`Step ${at + 1} of ${GUIDE_WIFI_STEPS.length}`}
                aria-current={at === index ? 'step' : undefined} data-testid={`owner-guide-dot-${at + 1}`} onClick={() => go(at)} />
            ))}
          </div>
          <div className="guide-walk-nav">
            <button type="button" className="btn" data-testid="owner-guide-back" disabled={index === 0} onClick={() => go(index - 1)}>Back</button>
            <button ref={nextRef} type="button" className="btn primary" data-testid="owner-guide-next"
              onClick={() => (last ? onClose() : go(index + 1))}>{last ? 'Done' : 'Next'}</button>
          </div>
        </>
      )}
    </Frame>
  );
}

// view: 'welcome' | 'menu' | 'computer' | 'wifi'. onChoose gets 'open-first' from the welcome
// card, or a tile id ('look', 'together', 'updates', 'wifi') from the menu.
export function OwnerGuide({ view, pieces = [], blocked = false, onClose, onChoose }) {
  if (view === 'welcome') return <Welcome pieces={pieces} onClose={onClose} onChoose={onChoose} />;
  if (view === 'menu') return <Menu pieces={pieces} blocked={blocked} onClose={onClose} onChoose={onChoose} />;
  if (view === 'computer') return <Computer onClose={onClose} />;
  if (view === 'wifi') return <WifiWalk onClose={onClose} />;
  return null;
}
