// "All together": one panel to look at, brighten, play and pause every piece of
// a place at once, and on a phone the whole of what an owner sees of it. What it
// does with the pieces is usePlaceSession.js. Locked, the pieces are one wall:
// one look, one brightness, one play button. Contract: docs/place-set.md.
import { Suspense, lazy, useMemo, useRef, useState } from 'react';

import { IconClose, IconPause, IconPlay, IconPower, IconRefresh } from '../card/CardIcons.jsx';
import { pieceOwnPageHref } from '../../lib/pieceOwnPage.js';
import { SEARCH_BUTTON_LABEL } from '../../lib/placeSearch.js';
import { NOT_REACHED_SENTENCE, findingSentence, lookChoiceLabel } from '../../lib/placeSession.js';
import { pieceSpot, sharedLook, spotLabel } from '../../lib/placeSet.js';
import './pieces-phone.css';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';
import { LockButton, PlayToggle } from './WallControls.jsx';
import { GuidePointer } from '../pieces/GuidePointer.jsx';
import { usePlaceSession } from './usePlaceSession.js';
import { usePlaceSet } from './usePlaceSet.js';

// The drawings bring Studio's own pattern renderer with them, so they load apart.
const WallStrip = lazy(() => import('./WallStrip.jsx'));
const WallLooks = lazy(() => import('./WallLooks.jsx'));

const percent = value => Math.round(value * 100);

const SCENE_NAME_MAX = 60;
const sceneKey = value => String(value).trim().toLowerCase();

// Scenes: a row of buttons, one per saved scene. Pressing one recalls it on every
// piece. Owner and worker may also save what the pieces show now, and remove.
// scenes: { list, create, update, remove } from the library, each answering { ok, value | error }.
function ScenesBlock({ scenes, canEdit, items, busy, disabled, onRecall, onSave, onRemove }) {
  const [form, setForm] = useState(null); // { kind: 'save', name } | { kind: 'remove', id }
  const known = sceneKey(form?.name || '');
  const existing = form?.kind === 'save' && known ? items.find(item => sceneKey(item.name) === known) : null;
  if (scenes.loading && !items.length) return null;
  if (!items.length && !canEdit) return null;
  return (
    <div className="place-scenes" data-testid="place-scenes">
      <div className="place-scene-row">
        {items.map(item => (
          <span className="place-scene" key={item.id}>
            <button type="button" className="btn ghost-sm place-scene-btn" data-testid={`place-mood-${item.id}`} disabled={disabled} onClick={() => onRecall(item)}>{item.name}</button>
            {canEdit && (
              <button type="button" className="btn ghost-sm place-icon place-scene-x" aria-label={`Remove mood ${item.name}`}
                title="Remove" disabled={busy} onClick={() => setForm({ kind: 'remove', id: item.id })}><IconClose size={12} /></button>
            )}
          </span>
        ))}
        {canEdit && form?.kind !== 'save' && (
          <button type="button" className="btn ghost-sm" disabled={disabled} onClick={() => setForm({ kind: 'save', name: '' })}>Save as mood</button>
        )}
      </div>
      {canEdit && !items.length && form?.kind !== 'save' && (
        <p className="place-panel-line" data-testid="place-scenes-empty">No moods yet. Set the pieces how you like, then save that as a mood.</p>
      )}
      {canEdit && form?.kind === 'save' && (
        <form className="place-scene-form" aria-label="Save as mood" onSubmit={event => {
          event.preventDefault();
          if (!known || busy) return;
          void onSave(form.name.trim(), existing).then(done => { if (done) setForm(null); });
        }}>
          <input autoFocus className="pm-input" aria-label="Mood name" maxLength={SCENE_NAME_MAX} value={form.name}
            onChange={event => setForm({ kind: 'save', name: event.target.value })} />
          <button type="submit" className="btn primary ghost-sm" disabled={busy || !known}>{existing ? 'Replace' : 'Save'}</button>
          <button type="button" className="btn ghost-sm" onClick={() => setForm(null)}>Cancel</button>
        </form>
      )}
      {canEdit && form?.kind === 'remove' && (() => {
        const target = items.find(item => item.id === form.id);
        return target ? (
          <div className="place-scene-form" role="group" aria-label={`Remove mood ${target.name}`}>
            <span className="place-panel-line">Remove {target.name}?</span>
            <button type="button" className="btn ghost-sm danger" disabled={busy}
              onClick={() => void onRemove(target).then(() => setForm(null))}>Remove</button>
            <button type="button" className="btn ghost-sm" onClick={() => setForm(null)}>Keep</button>
          </div>
        ) : null;
      })()}
    </div>
  );
}

export function PlacePanel({ place, artworks, onClose, scenes = null, canEditScenes = false,
  // Reads the project a piece plays, to draw its lights: (artwork) => Promise of a project or null.
  readProject = null,
  // Opens the wall view on a wide screen. Null for someone who does not make pieces.
  onOpenWall = null, ...session }) {
  const savedPages = useMemo(() => new Map(artworks.map(artwork => [artwork.id, pieceOwnPageHref(artwork)])), [artworks]);
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const set = usePlaceSet(place.id);
  const canLock = artworks.length >= 2;
  const locked = canLock && set.locked;
  const {
    pieces, reachable, nobody, missing, choices, allOff, blocked, finding, sending, searching, sentence, spread,
    find, searchWifi, canSearch, sendAll, sendOne, glow, allLook, setAllLook, slider, setSlider, sliderRef,
    arrive, setArrive, rippling, startId, setRippleFrom, sceneItems, sceneLoading, sceneBusy, recall, saveScene, removeScene,
  } = usePlaceSession({ place, artworks, scenes, wallPlay: locked ? set.play : null, ...session });
  const playing = locked && pieces ? sharedLook(pieces) : null;
  const hasSavedPage = missing.some(piece => savedPages.get(piece.artworkId));

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className="cloud-library-dialog place-panel" role="dialog" aria-modal="true"
          aria-labelledby="place-panel-title" data-testid="place-panel">
          <div className="place-panel-head">
            <h2 id="place-panel-title">{place.name}</h2>
            {onOpenWall && canLock && <button type="button" className="btn ghost-sm place-open-wall" data-testid="place-open-wall" title="See the pieces as one wall" onClick={onOpenWall}>Open the wall</button>}
            {canLock && <LockButton locked={locked} onChange={set.setLocked} />}
            <button type="button" className="btn ghost-sm place-icon" aria-label="Look again" title="Check known addresses again"
              disabled={finding || sending || searching} onClick={() => void find()}><IconRefresh size={16} /></button>
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          <p className="place-panel-line" role="status" data-testid="place-finding">
            {finding ? findingSentence(artworks.length) : ''}
          </p>
          {canLock && pieces && !nobody && (
            <Suspense fallback={<div className="place-wall-strip" />}>
              <WallStrip artworks={artworks} pieces={pieces} readProject={readProject} play={locked ? set.play : null} />
            </Suspense>
          )}
          {locked && pieces && !nobody && (
            <>
              <p className="place-panel-line place-playing" data-testid="place-playing">
                {playing ? <>Playing <strong>{playing}</strong> on every piece</> : 'Each piece plays something else. Pick a look for the whole wall.'}
              </p>
              <Suspense fallback={null}><WallLooks choices={choices} pieces={pieces} current={playing} disabled={sending} onPick={name => void sendAll({ kind: 'look', name })} /></Suspense>
            </>
          )}
          {pieces && !nobody && (
            <div className="place-controls" data-testid="place-controls">
              {!locked && <select className="pm-input" aria-label="Look on all" data-testid="place-look-all" value={allLook} disabled={sending}
                onChange={event => {
                  const name = event.target.value;
                  setAllLook(name);
                  if (name) void sendAll({ kind: 'look', name });
                }}>
                <option value="">Look on all</option>
                {choices.map(choice => <option key={choice.key} value={choice.name}>{lookChoiceLabel(choice)}</option>)}
              </select>}
              <input ref={sliderRef} type="range" className="lw place-slider" min="0" max="100" step="1"
                aria-label={locked ? 'Brightness for the whole wall' : 'Brightness on all'} title="Brightness" disabled={sending} style={{ '--fill': `${slider === null ? 0 : percent(slider)}%` }}
                value={slider === null ? 0 : percent(slider)}
                onChange={event => setSlider(Number(event.target.value) / 100)} />
              <span className="place-transport">
                <button type="button" className="btn ghost-sm" data-testid="place-power" aria-pressed={allOff} disabled={sending}
                  onClick={() => void sendAll({ kind: 'power', on: allOff })}><IconPower size={16} /> {allOff ? 'All on' : 'All off'}</button>
                {locked ? <PlayToggle reachable={reachable} disabled={sending} sendAll={sendAll} /> : <>
                <button type="button" className="btn ghost-sm place-icon" aria-label="Play all" title="Play all"
                disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'play' })}><IconPlay size={16} /></button>
                <button type="button" className="btn ghost-sm place-icon" aria-label="Pause all" title="Pause all"
                disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'pause' })}><IconPause size={16} /></button>
                </>}
              </span>
              {!locked && reachable.length >= 2 && (
                <button type="button" className="btn ghost-sm place-toggle" aria-pressed={arrive === 'ripple'} disabled={sending}
                  title="A look, play, pause or a mood starts at one piece and spreads to the others"
                  onClick={() => setArrive(now => (now === 'ripple' ? 'all' : 'ripple'))}>Ripple</button>
              )}
            </div>
          )}
          {rippling && (
            <div className="place-arrive" data-testid="place-arrive">
              <span className="place-panel-line">from</span>
              <select className="pm-input" aria-label="Ripple from" value={startId} disabled={sending}
                onChange={event => setRippleFrom(event.target.value)}>
                {reachable.map(piece => <option key={piece.artworkId} value={piece.artworkId}>{piece.name}</option>)}
              </select>
              <button type="button" className="btn ghost-sm" disabled={sending} onClick={() => void glow()}>Send a glow</button>
            </div>
          )}
          {pieces && !nobody && scenes && (
            <ScenesBlock scenes={{ loading: sceneLoading }} canEdit={canEditScenes} items={sceneItems} busy={sceneBusy}
              disabled={sending || sceneBusy} onRecall={scene => void recall(scene)}
              onSave={saveScene} onRemove={removeScene} />
          )}
          {sentence && <p className="place-sentence" role="status" data-testid="place-sentence" data-spread-ms={spread ?? undefined}>
            {blocked && nobody && hasSavedPage && sentence === NOT_REACHED_SENTENCE
              ? 'This browser can’t search for pieces. Open a saved page on the same Wi-Fi as your pieces.'
              : sentence}
          </p>}
          {canSearch && (
            <div className="place-search" data-testid="place-search">
              <button type="button" className={nobody ? 'btn primary' : 'btn ghost-sm'} onClick={() => void searchWifi()}>{SEARCH_BUTTON_LABEL}</button>
            </div>
          )}
          {nobody && hasSavedPage && (
            <p className="place-saved-note">Saved addresses can change. Check the name on the page that opens.</p>
          )}
          {pieces && (
            <ul className="place-rows" data-testid="place-rows">
              {pieces.map((piece, index) => (
                <li key={piece.artworkId} className="place-row" data-testid="place-row" data-found={piece.reachable ? 'yes' : 'no'}>
                  {locked && <span className="place-spot">{spotLabel(pieceSpot(index, pieces.length))}</span>}
                  {!piece.reachable && savedPages.get(piece.artworkId) ? (
                    <a className="place-own-page" data-testid="place-own-page" href={savedPages.get(piece.artworkId)}
                      target="_blank" rel="noopener noreferrer">Open {piece.name}</a>
                  ) : <strong>{piece.name}</strong>}
                  {piece.reachable && locked ? (
                    <span className="place-plays">{piece.blackout ? 'off' : piece.looks.find(look => look.id === piece.currentLookId)?.name || 'its own look'}</span>
                  ) : piece.reachable ? (
                    <select className="pm-input" aria-label={`Look for ${piece.name}`} value={piece.currentLookId} disabled={sending || !piece.looks.length}
                      onChange={event => void sendOne(piece, event.target.value)}>
                      {!piece.looks.some(look => look.id === piece.currentLookId) && <option value={piece.currentLookId}>{piece.currentLookId || 'No look'}</option>}
                      {piece.looks.map(look => <option key={look.id} value={look.id}>{look.name}</option>)}
                    </select>
                  ) : !nobody && <span className="place-missing">not found on this network</span>}
                </li>
              ))}
            </ul>
          )}
          {pieces && !nobody && !locked && <GuidePointer steps={['together-look']} inline />}
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
