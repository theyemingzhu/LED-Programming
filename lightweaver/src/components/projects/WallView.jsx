// A place as one wall, full screen: the maker's view of pieces that hang side by
// side. It is a view of the place, not a second Layout: the order is the
// artworks' own position, and everything it sends goes through usePlaceSession,
// the same as "All together". Contract: docs/place-set.md.
import { useEffect, useMemo, useRef, useState } from 'react';

import { IconRefresh } from '../card/CardIcons.jsx';
import { PlaceControllers } from '../card/ControllerRows.jsx';
import { moveCard } from '../../lib/linkPieces.js';
import { SEARCH_BUTTON_LABEL } from '../../lib/placeSearch.js';
import { controlFailureSentence, lookChoices, pieceCheckHint } from '../../lib/placeSession.js';
import { groupLookReport, pieceLookLine } from '../../lib/placePlaying.js';
import { ALL_PIECES, dropIndex, foundSentence, pieceSpot, positionChanges, spotLabel } from '../../lib/placeSet.js';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';
import { WallBoard } from './WallBoard.jsx';
import { PieceChooser, PlayToggle, choosesByTile, groupTarget } from './WallControls.jsx';
import WallLooks from './WallLooks.jsx';
import { usePlaceResume } from './usePlaceResume.js';
import { usePlaceSession } from './usePlaceSession.js';
import { usePlaceSet } from './usePlaceSet.js';
import { useWallPicture } from './useWallPicture.js';

const WAYS = [
  { id: 'one', name: 'One picture', line: 'One look across all the pieces. Pieces with older card software pass it from left to right.' },
  { id: 'same', name: 'Same look on each', line: 'Each piece plays its own copy, in step.' },
];

// A press that moves less than this is a press, not a drag.
const PRESS_PX = 5;
const percent = value => Math.round(value * 100);
const lightsLine = count => (count === null ? '' : `${count} ${count === 1 ? 'light' : 'lights'}`);

// lightsOf(artwork): how many lights the library says a piece has, when its lights could not be drawn.
// onMove(id, position): saves where a piece hangs, answers { ok }. Null for someone who may not.
// onOrder(ids): saves the order in the place's list of linked pieces, when it has one, so the two agree.
export default function WallView({ place, artworks: held, readProject, lightsOf = () => null, onMove = null, onOrder = null, onClose, memory = null, ...session }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const boardRef = useRef(null);
  // The order while it is being saved; the artworks' own order the rest of the time.
  const [order, setOrder] = useState(null);
  const [note, setNote] = useState('');
  const [drag, setDrag] = useState(null); // { id, from, startX, dx, middles }
  const artworks = useMemo(() => (order ? order.map(id => held.find(artwork => artwork.id === id)).filter(Boolean) : held), [held, order]);
  const set = usePlaceSet(place.id, artworks);
  const all = set.target === ALL_PIECES;
  const {
    pieces, reachable, nobody, choices, finding, sending, searching, sentence, controlSummary, controllerActions, runAvailable,
    find, searchWifi, canSearch, chosen, send, playAs, blink, slider, setSlider, sliderRef, putBack, lastChoice,
  } = usePlaceResume(usePlaceSession({ place, artworks, wallPlay: set.play, target: set.target, readProject, ...session }),
    { memory, artworks, linkedIds: artworks.map(artwork => artwork.id), target: set.target, options: session });
  const { wall, draw, countOf, savedPreview } = useWallPicture({ artworks, pieces, readProject, play: set.play });
  useEffect(() => { if (sentence) setNote(''); }, [sentence]);

  const pieceOf = artwork => pieces?.find(piece => piece.artworkId === artwork?.id);
  const countFor = artwork => countOf(artwork.id) ?? lightsOf(artwork);
  const spots = artworks.map((_, index) => pieceSpot(index, artworks.length));
  // Who the controls are for: every piece that was found, or the chosen one.
  const heard = all ? reachable : reachable.filter(piece => piece.artworkId === set.target);
  const forWhom = all ? groupTarget(heard, artworks.length) : artworks.find(artwork => artwork.id === set.target)?.name;
  const { playing } = groupLookReport(heard);
  const movable = Boolean(onMove) && artworks.length > 1 && !order;

  // Save a new order. If one piece is refused, the ones already moved go back.
  const moveTo = async ids => {
    const changes = positionChanges(held, ids);
    if (ids.join('|') === artworks.map(artwork => artwork.id).join('|') || (!changes.length && !onOrder)) return;
    setOrder(ids);
    setNote('');
    const done = [];
    let refused = null;
    for (const change of changes) {
      const result = await onMove(change.id, change.position);
      if (!result?.ok) { refused = result || {}; break; }
      done.push(change);
    }
    if (!refused && onOrder) {
      const result = await onOrder(ids);
      if (!result?.ok) refused = result || {};
    }
    for (const change of refused ? done.reverse() : []) await onMove(change.id, change.before);
    setOrder(null);
    setNote(refused ? `The order was not saved, so it is as it was. ${refused.error?.message || 'Try again.'}` : 'The order is saved.');
  };

  const pieceProps = (piece, index) => {
    const artwork = artworks[index];
    const label = `${spotLabel(spots[index])}, ${artwork?.name}${savedPreview(artwork) ? ', saved project preview' : ''}`;
    const base = { 'data-testid': 'wall-piece', 'data-found': !pieces ? undefined : pieceOf(artwork)?.reachable ? 'yes' : 'no', role: 'group', 'aria-label': label,
      'data-chosen': all ? undefined : set.target === piece.id ? 'yes' : 'no' };
    if (!movable) return { ...base, title: 'Press to choose this piece', onClick: () => set.setTarget(piece.id) };
    const end = event => {
      if (!drag || drag.id !== piece.id) return;
      setDrag(null);
      if (event.type === 'pointercancel') return;
      if (Math.abs(event.clientX - drag.startX) < PRESS_PX) { set.setTarget(piece.id); return; }
      const to = dropIndex(drag.middles, drag.from, drag.middles[drag.from] + event.clientX - drag.startX);
      void moveTo(moveCard(artworks.map(item => item.id), piece.id, to - drag.from));
    };
    return {
      ...base,
      'data-movable': 'true', 'data-dragging': drag?.id === piece.id || undefined, tabIndex: 0,
      'aria-label': `${label}. Press Enter to choose it. Use the left and right arrow keys to move it.`,
      title: 'Press to choose this piece. Drag left or right to say where it hangs',
      style: drag?.id === piece.id ? { transform: `translateX(${drag.dx}px)` } : undefined,
      onPointerDown: event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const middles = [...boardRef.current.querySelectorAll('[data-testid="wall-piece"]')].map(element => {
          const box = element.getBoundingClientRect();
          return box.left + box.width / 2;
        });
        setDrag({ id: piece.id, from: index, startX: event.clientX, dx: 0, middles });
      },
      onPointerMove: event => { if (drag?.id === piece.id) { const dx = event.clientX - drag.startX; setDrag(now => now && { ...now, dx }); } },
      onPointerUp: end,
      onPointerCancel: end,
      onKeyDown: event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); set.setTarget(piece.id); return; }
        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        if (!step) return;
        event.preventDefault();
        void moveTo(moveCard(artworks.map(item => item.id), piece.id, step));
      },
    };
  };

  const said = note || sentence || (pieceCheckHint(chosen?.reason) ? controlFailureSentence(chosen) : '');
  // Two or three choices fit the bar. Tiles need room, so they head the side panel.
  const tiles = choosesByTile(artworks.length);
  const chooser = artworks.length >= 2 && <PieceChooser artworks={artworks} pieces={pieces} target={set.target} onChange={set.setTarget} />;
  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef} onClose={onClose}>
      <section ref={dialogRef} className={`wall-view${tiles ? ' has-tiles' : ''}`} role="dialog" aria-modal="true" aria-labelledby="wall-view-title" data-testid="wall-view">
        <header className="wall-bar">
          <h2 id="wall-view-title">{place.name}</h2>
          <span className="wall-bar-count">{artworks.length} {artworks.length === 1 ? 'piece' : 'pieces'}</span>
          <span className="wall-bar-grow" />
          {!tiles && chooser}
          <span className="wall-found" role="status" data-testid="wall-found" data-all={pieces && !finding && reachable.length === artworks.length ? 'true' : undefined}>
            {finding || !pieces ? 'Looking for the pieces' : foundSentence(pieces)}
          </span>
          <button type="button" className="btn ghost-sm place-icon" aria-label="Look again" title="Look for the pieces again"
            disabled={finding || sending || searching} onClick={() => void find()}><IconRefresh size={16} /></button>
          <button ref={closeRef} type="button" className="btn ghost-sm" title="Go back to All together" onClick={onClose}>Close</button>
        </header>

        <aside className="wall-side" aria-label="The set">
          {tiles && chooser}
          <h3>Pieces in this set</h3>
          <ul className="wall-cards">
            {artworks.map((artwork, index) => {
              const piece = pieceOf(artwork);
              const found = !pieces ? 'looking' : !piece?.reachable ? pieceCheckHint(piece?.reason) || 'not found'
                : piece.stream || piece.lookConflict ? pieceLookLine(piece) : 'found';
              return (
                <li key={artwork.id} className="wall-card" data-testid="wall-card" data-found={piece?.reachable ? 'yes' : 'no'}>
                  <span className="wall-card-words">
                    <span className="wall-card-spot">{spotLabel(spots[index])}</span>
                    <strong>{artwork.name}</strong>
                    <span className="wall-card-line">{[lightsLine(countFor(artwork)), found].filter(Boolean).join(' · ')}</span>
                  </span>
                  <button type="button" className="btn ghost-sm" aria-label={`Blink ${artwork.name}`} title="Dim this piece for a moment, to see which one it is"
                    disabled={!piece?.reachable || sending || searching} onClick={() => void blink(piece)}>Blink</button>
                </li>
              );
            })}
          </ul>
          {lastChoice && <p className="place-panel-line" data-testid="wall-last-choice">{lastChoice}</p>}
          {putBack && <button type="button" className="btn primary" data-testid="wall-put-back" disabled={sending || searching} onClick={() => void putBack()}>Put the wall back as it was</button>}
          {canSearch && <button type="button" className="btn ghost-sm" onClick={() => void searchWifi()}>{SEARCH_BUTTON_LABEL}</button>}
          {artworks.length >= 2 && <h3>How they play together</h3>}
          {all ? (
            <div className="wall-cards" role="group" aria-label="How they play together">
              {WAYS.map(way => (
                <button key={way.id} type="button" className="wall-way" data-testid={`wall-way-${way.id}`} aria-pressed={set.play === way.id} disabled={sending}
                  onClick={() => { if (set.play !== way.id) { set.setPlay(way.id); void playAs(way.id); } }}>
                  <strong>{way.name}</strong>
                  <span>{way.line}</span>
                </button>
              ))}
            </div>
          ) : artworks.length >= 2 && (
            <p className="wall-own" data-testid="wall-own">Only {forWhom} is chosen. Choose All to play the pieces together.</p>
          )}
        </aside>

        <div className="wall-stage" ref={boardRef}>
          {movable && <p className="wall-hint">Press a piece to choose it, drag it to say where it hangs</p>}
          <WallBoard wall={wall} draw={draw} live dark={artworks.map(artwork => pieceOf(artwork)?.blackout === true)} className={all ? 'is-all' : ''}
            pieceProps={pieceProps}
            renderPiece={(piece, index) => (
              <span className="wall-label">
                <span className="wall-number">{spots[index]?.number}</span>
                {spots[index]?.label && <span>{spots[index].label}</span>}
                <small>{lightsLine(artworks[index] ? countFor(artworks[index]) : null)}{savedPreview(artworks[index]) && ' · Saved preview'}</small>
              </span>
            )} />
        </div>

        <footer className="wall-foot">
          {heard.length > 0 && (
            <>
              <PlayToggle pieces={heard} name={forWhom} disabled={sending} onSend={send} />
              <WallLooks choices={all ? choices : lookChoices(heard)} pieces={heard} current={controlSummary.historical ? '' : playing} disabled={sending}
                label={all ? undefined : `Looks of ${forWhom}`} onPick={name => void send({ kind: 'look', name })} />
              <label className="wall-brightness">
                <span>Brightness</span>
                <input ref={sliderRef} type="range" className="lw" min="0" max="100" step="1" aria-label={all ? 'Brightness on all' : `Brightness of ${forWhom}`} disabled={sending}
                  style={{ '--fill': `${slider === null ? 0 : percent(slider)}%` }} value={slider === null ? 0 : percent(slider)}
                  onChange={event => setSlider(Number(event.target.value) / 100)} />
              </label>
            </>
          )}
          <div className="wall-said">
            {all && pieces && !finding && controlSummary && <span className="place-panel-line" data-testid="place-control-summary">
              {controlSummary.discovered} discovered · {controlSummary.available} available · {controlSummary.historical && 'Last command · '}{controlSummary.accepted} accepted · {controlSummary.verified} verified<br />
            </span>}
            {all && runAvailable && <button type="button" className="btn" disabled={sending || searching}
              data-testid="place-run-available" onClick={() => void runAvailable()}>Play on available pieces</button>}
            <PlaceControllers pieces={pieces} cards={session.cards} disabled={sending || searching} {...controllerActions} />
            <div role="status" data-testid="wall-sentence">
            {said || (heard.length ? `Looks and brightness go to ${all && heard.length === artworks.length ? forWhom : `${forWhom} only`}.` : chosen && !nobody ? `${forWhom} was not found on this network.` : '')}
            </div>
          </div>
        </footer>
      </section>
    </CloudLibraryDialogPortal>
  );
}
