// The guide for someone who lives with a piece. No documents: one drawing, a
// few words and one button per card, and the button leads into the real screen,
// where a pointer (GuidePointer.jsx) shows the one control to touch.
//   menu      the Guide button: Enjoy it, Set it up, Fix it
//   add, make, playlists, original
//             the picture guides: one real step per card, and Show me goes to
//             the control itself, where the pointer carries on step by step
//   computer  where this browser cannot reach a piece
//   wifi      the five drawn cards for a new Wi-Fi; the only part that cannot
//             lead into a live control, because it happens on the piece's own network
// The words are in lib/ownerGuide.js, the pictures in GuidePicture.jsx and guideArt.jsx. This
// component only draws them; YourPieces.jsx decides what each choice does.
import { useEffect, useRef, useState } from 'react';

import { GUIDE_COMPUTER, GUIDE_GROUPS, GUIDE_TILES, GUIDE_UNCHANGED, GUIDE_WALKS, GUIDE_WHICH, guideTiles } from '../../lib/ownerGuide.js';
import { IconChevron } from '../card/CardIcons.jsx';
import { CloudLibraryDialogPortal } from '../projects/ProjectHistoryDialog.jsx';
import { GuideArt } from './guideArt.jsx';
import { GuidePicture } from './GuidePicture.jsx';
import { GuideSteps } from './GuideSteps.jsx';
import { PiecePicture } from './PieceProgress.jsx';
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

// The parts of the guide, what someone enjoys first: large pictures for that,
// one line each for setting up and fixing. With several pieces, a choice about
// one of them asks which, so help never goes to the wrong one.
function Menu({ pieces, blocked, current, points, readPicture, onClose, onChoose }) {
  const closeRef = useRef(null);
  const [asking, setAsking] = useState('');
  const tiles = guideTiles({ pieces, blocked, onPiece: Boolean(current) });
  const playable = pieces.filter(piece => piece?.cardId);
  const choose = tile => {
    const one = tile.one && !current && playable.length > 1 && !(tile.id === 'updates' && blocked);
    if (one) { setAsking(tile.id); return; }
    onChoose(tile.id, current || (playable.length === 1 ? playable[0] : null));
  };
  useEffect(() => { closeRef.current?.focus(); }, [asking]);
  return (
    <Frame label="Guide" className="guide-menu" testId="owner-guide" data-view={asking ? 'which' : 'menu'} onClose={onClose} focusRef={closeRef}>
      {titleId => (
        <>
          <div className="guide-menu-head">
            <h2 id={titleId}>{asking ? GUIDE_WHICH : 'Guide'}</h2>
            {asking && <button type="button" className="btn ghost-sm" data-testid="owner-guide-which-back" onClick={() => setAsking('')}>Back</button>}
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          {asking ? (
            <div className="guide-rows" data-testid="owner-guide-which">
              {playable.map(piece => (
                <button key={piece.id} type="button" className="guide-row" onClick={() => onChoose(asking, piece)}>
                  <WhichPicture piece={piece} read={readPicture} /><span>{piece.name}</span><IconChevron size={16} />
                </button>
              ))}
            </div>
          ) : (
            <div data-testid="owner-guide-tiles">
              {GUIDE_GROUPS.map(group => {
                const shown = tiles.filter(tile => tile.group === group.id);
                const pictures = group.id === 'enjoy';
                return shown.length > 0 && (
                  <section key={group.id} className="guide-group" aria-labelledby={`${titleId}-${group.id}`}>
                    <h3 id={`${titleId}-${group.id}`}>{group.name}</h3>
                    <div className={pictures ? 'guide-tiles' : 'guide-rows'}>
                      {shown.map(tile => (
                        <button key={tile.id} type="button" className={pictures ? 'guide-tile' : 'guide-row'} data-testid={`owner-guide-tile-${tile.id}`} onClick={() => choose(tile)}>
                          <GuidePicture id={tile.picture} points={points} decorative />
                          <span>{tile.label}</span>
                          {!pictures && <IconChevron size={16} />}
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </Frame>
  );
}

function WhichPicture({ piece, read }) {
  const [summary, setSummary] = useState(null);
  useEffect(() => {
    let now = true;
    void read?.(piece).then(value => { if (now) setSummary(value); });
    return () => { now = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [piece.id]);
  return <PiecePicture summary={summary} />;
}

// One picture guide. On the piece's own screen, so every Show me has somewhere to go.
function Walk({ walk, name, points, unchanged, onShow, onClose }) {
  const primary = useRef(null);
  const label = GUIDE_TILES.find(tile => tile.id === walk).label;
  const picture = step => <GuidePicture id={step.picture} points={points} name={name} live />;
  return (
    <Frame label={label} className="guide-card guide-walk" testId="owner-guide" data-view={walk} onClose={onClose} focusRef={primary}>
      {titleId => (
        <>
          <div className="guide-menu-head">
            <p className="guide-walk-name">{label}</p>
            <button type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          {unchanged ? (
            <>
              {picture(GUIDE_UNCHANGED)}
              <div className="guide-card-copy"><h2 id={titleId}>{GUIDE_UNCHANGED.headline}</h2><p>{GUIDE_UNCHANGED.line}</p></div>
              <div className="guide-card-actions"><button ref={primary} type="button" className="btn primary" data-testid="owner-guide-primary" onClick={onClose}>{GUIDE_UNCHANGED.button}</button></div>
            </>
          ) : (
            <GuideSteps steps={GUIDE_WALKS[walk]} picture={picture} testId="owner-guide-walk" titleId={titleId} nextRef={primary} onDone={onClose} onShow={onShow} />
          )}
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

// view: 'menu' | 'computer' | 'wifi' | a picture guide ('add', 'make', 'playlists', 'original').
// onChoose gets a tile id (lib/ownerGuide.js GUIDE_TILES) and the piece it is about, or null.
// `current` is the piece whose screen this is. `cardId` names the piece whose own network the
// Wi-Fi walk shows, and `finish` ({ label, run }) is what its last button does: find the piece.
// The welcome card is not a dialog: it sits at the top of the list (YourPieces.jsx).
export function OwnerGuide({
  view, pieces = [], blocked = false, cardId = '', finish = null, current = null, points = null, readPicture = null, unchanged = false,
  onClose, onChoose, onShow,
}) {
  if (view === 'menu') return <Menu {...{ pieces, blocked, current, points, readPicture, onClose, onChoose }} />;
  if (view === 'computer') return <Computer onClose={onClose} />;
  if (view === 'wifi') return <WifiWalk cardId={cardId} finish={finish} onClose={onClose} />;
  if (GUIDE_WALKS[view]) return <Walk {...{ walk: view, name: current?.name, points, unchanged, onShow, onClose }} />;
  return null;
}
