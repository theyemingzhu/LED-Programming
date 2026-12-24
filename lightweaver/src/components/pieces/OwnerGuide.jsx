// The guide for someone who lives with a piece. No documents: one drawing, a
// few words and one button per card, and the button leads into the real screen,
// where a pointer (GuidePointer.jsx) shows the one control to touch.
//   menu      the Guide button: large tiles, each a drawing and a few words
//   computer  where this browser cannot reach a piece
//   wifi      the five drawn cards for a new Wi-Fi; the only part that cannot
//             lead into a live control, because it happens on the piece's own network
// The words are in lib/ownerGuide.js, the drawings in guideArt.jsx. This
// component only draws them; YourPieces.jsx decides what each choice does.
import { useRef } from 'react';

import { GUIDE_COMPUTER, guideTiles } from '../../lib/ownerGuide.js';
import { CloudLibraryDialogPortal } from '../projects/ProjectHistoryDialog.jsx';
import { GuideArt } from './guideArt.jsx';
import { WifiSteps } from './WifiSteps.jsx';
import './guide.css';

function Frame({ label, className, onClose, focusRef, testId, children, ...rest }) {
  const dialogRef = useRef(null);
  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={focusRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className={`cloud-library-dialog ${className}`} role="dialog" aria-modal="true"
          aria-labelledby={`${testId}-title`} data-testid={testId} data-guide-view={rest['data-view']}>
          {typeof children === 'function' ? children(`${testId}-title`) : children}
        </section>
      </div>
    </CloudLibraryDialogPortal>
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

function WifiWalk({ cardId, finish, onClose }) {
  const nextRef = useRef(null);
  return (
    <Frame label="New Wi-Fi" className="guide-card" testId="owner-guide" data-view="wifi" onClose={onClose} focusRef={nextRef}>
      {titleId => <WifiSteps cardId={cardId} titleId={titleId} nextRef={nextRef} doneLabel={finish?.label} onDone={finish?.run || onClose} />}
    </Frame>
  );
}

// view: 'menu' | 'computer' | 'wifi'. onChoose gets a tile id ('look', 'make', 'playlists', 'together', 'updates', 'wifi')
// from the menu. `cardId` names the piece whose own network the walk shows, and `finish`
// ({ label, run }) is what its last button does: find the piece. The welcome card is not a dialog: it sits at the top of the list (YourPieces.jsx).
export function OwnerGuide({ view, pieces = [], blocked = false, cardId = '', finish = null, onClose, onChoose }) {
  if (view === 'menu') return <Menu pieces={pieces} blocked={blocked} onClose={onClose} onChoose={onChoose} />;
  if (view === 'computer') return <Computer onClose={onClose} />;
  if (view === 'wifi') return <WifiWalk cardId={cardId} finish={finish} onClose={onClose} />;
  return null;
}
