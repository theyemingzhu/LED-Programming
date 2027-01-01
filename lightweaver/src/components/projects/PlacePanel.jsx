// "All together": one panel to look at, brighten, play and pause every piece of
// a place at once, and on a phone the whole of what an owner sees of it. What it
// does with the pieces is usePlaceSession.js. One row of buttons says who the
// next press is for, every piece or one, and the same few controls serve both.
// Contract: docs/place-set.md.
import { Suspense, lazy, useMemo, useRef, useState } from 'react';

import { IconClose, IconPause, IconPlay, IconPower, IconRefresh } from '../card/CardIcons.jsx';
import { PlaceControllers } from '../card/ControllerRows.jsx';
import { openCardLinkWhenReady } from '../../lib/cardWaitPage.js';
import { pieceOwnPageHref } from '../../lib/pieceOwnPage.js';
import { SEARCH_BUTTON_LABEL } from '../../lib/placeSearch.js';
import { NOT_REACHED_SENTENCE, findingSentence, lookChoiceLabel, lookChoices, pieceCheckHint } from '../../lib/placeSession.js';
import { groupControlLine, groupLookReport, pieceLookLine, reportedOff } from '../../lib/placePlaying.js';
import { ALL_PIECES, foundSentence, pieceSpot, placeMembers, spotLabel } from '../../lib/placeSet.js';
import './pieces-phone.css';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';
import { LinkPieces } from './LinkPieces.jsx';
import { OwnPiece } from './OwnPiece.jsx';
import { PieceChooser, PlayToggle, choosesByTile, groupTarget } from './WallControls.jsx';
import { GuidePointer } from '../pieces/GuidePointer.jsx';
import { usePlaceResume } from './usePlaceResume.js';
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

// A piece of the list. One that was not found offers its own page, if an address is known.
function PieceRow({ piece, spot = '', page, nobody }) {
  const hint = pieceCheckHint(piece.reason);
  return (
    <li className="place-row" data-testid="place-row" data-found={piece.reachable ? 'yes' : 'no'}>
      {spot && <span className="place-spot">{spot}</span>}
      {!piece.reachable && page ? (
        <a className="place-own-page" data-testid="place-own-page" href={page} target="_blank" rel="noopener noreferrer" onClick={event => openCardLinkWhenReady(event, page)}>Open {piece.name}</a>
      ) : <strong>{piece.name}</strong>}
      {piece.reachable ? <span className="place-plays">{pieceLookLine(piece)}</span>
        : (!nobody || hint) && <span className="place-missing">{hint || 'not found on this network'}</span>}
    </li>
  );
}

export function PlacePanel({ place, artworks: inPlace, onClose, scenes = null, canEditScenes = false,
  // Reads the project a piece plays, to draw its lights: (artwork) => Promise of a project or null.
  readProject = null,
  // Opens the wall view on a wide screen. Null for someone who does not make pieces.
  onOpenWall = null,
  // Which pieces play together, { linked: [id] | null, canChange }, and how that is saved:
  // (ids) => Promise of { ok }. Without them every piece is linked, in the order it hangs.
  link = null, onSaveLink = null,
  // Keeps what the pieces were told to play (usePlaceLinks.js memoryOf).
  memory = null, ...session }) {
  const { linked, own } = useMemo(() => placeMembers(inPlace, link), [inPlace, link]);
  const artworks = useMemo(() => [...linked, ...own], [linked, own]);
  const linkedIds = useMemo(() => linked.map(artwork => artwork.id), [linked]);
  const [linking, setLinking] = useState(false);
  const linkRef = useRef(null);
  const savedPages = useMemo(() => new Map(artworks.map(artwork => [artwork.id, pieceOwnPageHref(artwork)])), [artworks]);
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const set = usePlaceSet(place.id, linked);
  const canChoose = linked.length >= 2;
  const canLink = Boolean(onSaveLink) && link?.canChange === true && artworks.length >= 2;
  const all = set.target === ALL_PIECES;
  const {
    pieces, reachable, nobody, missing, choices, allOff, blocked, chosen, send, finding, sending, searching, sentence, spread,
    controlSummary, controllerActions, runAvailable, lastChoice, pendingLook,
    find, searchWifi, canSearch, sendAll, sendOne, glow, allLook, setAllLook, slider, setSlider, sliderRef,
    arrive, setArrive, rippling, startId, setRippleFrom, sceneItems, sceneLoading, sceneBusy, recall, saveScene, removeScene, blink, hush, putBack,
  } = usePlaceResume(usePlaceSession({ place, artworks, scenes, wallPlay: set.play, target: set.target, linked: linkedIds, ...session }),
    { memory, artworks, linkedIds, target: set.target, options: session });
  // Who the controls are for: every piece that was found, or the chosen one.
  const heard = all ? reachable : reachable.filter(piece => piece.artworkId === set.target);
  const everyPiece = own.length ? 'the linked pieces' : 'every piece';
  const forWhom = all ? groupTarget(heard, linked.length, everyPiece) : chosen?.name;
  const partial = all && heard.length < linked.length;
  const dark = heard.filter(reportedOff);
  const { playing, line } = groupLookReport(heard);
  const report = line || (all && lastChoice);
  const off = all ? allOff : chosen?.blackout === true;
  const offLine = all && !partial ? (own.length ? 'The linked pieces are off' : 'Every piece is off')
    : `${forWhom} ${heard.length === 1 ? 'is' : 'are'} off`;
  // A chosen piece that was found needs no list; one that was not keeps its line and its link.
  // Scope and controller updates alone shouldn't repaint the LED canvases.
  const wallPieces = useMemo(() => pieces?.filter(piece => linkedIds.includes(piece.artworkId)) || [], [pieces, linkedIds]);
  const ownPieces = pieces?.filter(piece => !linkedIds.includes(piece.artworkId)) || [];
  const rows = nobody || all || !canChoose ? wallPieces : wallPieces.filter(piece => piece === chosen && !piece.reachable);
  const closeLinking = () => { setLinking(false); hush(); requestAnimationFrame(() => linkRef.current?.focus()); };
  const hasSavedPage = missing.some(piece => savedPages.get(piece.artworkId));

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className="cloud-library-dialog place-panel" role="dialog" aria-modal="true"
          aria-labelledby="place-panel-title" data-testid="place-panel">
          <div className="place-panel-head">
            <h2 id="place-panel-title">{place.name}</h2>
            {onOpenWall && canChoose && !linking && <button type="button" className="btn ghost-sm place-open-wall" data-testid="place-open-wall" title="See the pieces as one wall" onClick={onOpenWall}>Open the wall</button>}
            <button type="button" className="btn ghost-sm place-icon" aria-label="Look again" title="Check known addresses again"
              disabled={finding || sending || searching} onClick={() => void find()}><IconRefresh size={16} /></button>
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          <p className="place-panel-line" role="status" data-testid="place-finding">
            {finding ? findingSentence(artworks.length) : wallPieces.length && !(partial && choosesByTile(linked.length) && !nobody) ? foundSentence(wallPieces) : ''}
          </p>
          {linking ? (
            <LinkPieces artworks={artworks} linked={artworks.map(artwork => artwork.id).filter(id => (link?.linked || linkedIds).includes(id))} pieces={pieces}
              busy={finding || sending || searching} sentence={sentence} onBlink={piece => void blink(piece)} onSave={onSaveLink} onDone={closeLinking} />
          ) : (<>
          {canChoose && pieces && !nobody && (
            <>
              <Suspense fallback={<div className="place-wall-strip" />}>
                <WallStrip artworks={linked} pieces={wallPieces} readProject={readProject} play={set.play} target={set.target} onChoose={set.setTarget} />
              </Suspense>
              <PieceChooser artworks={linked} pieces={wallPieces} target={set.target} onChange={set.setTarget} />
            </>
          )}
          {pieces && (heard.length > 0 || canLink) && (
            <div className="place-now">
              {heard.length > 0 ? <p className="place-panel-line place-playing" data-testid="place-playing">
                {controlSummary.historical ? (playing ? `Last reported look · ${playing}` : 'Look again to check the pieces.')
                  : off && dark.length === heard.length ? offLine
                  : dark.length ? (dark.length === 1 ? `${dark[0].name} is off.` : `${dark.length} pieces are off.`)
                  : report ? report
                  : playing ? (choosesByTile(linked.length) && !partial ? <>Look: <strong>{playing}</strong></> : <>Playing <strong>{playing}</strong> on {forWhom}</>)
                  : heard.length > 1 ? 'The pieces play different looks. Pick one for all of them.' : 'Pick a look.'}
              </p> : !linked.length && <p className="place-panel-line place-playing" data-testid="place-not-linked">Link pieces to play them together.</p>}
              {canLink && <button ref={linkRef} type="button" className="btn ghost-sm place-link" data-testid="place-link"
                title="Choose which pieces play together, and their order" onClick={() => { hush(); setLinking(true); }}>Linked pieces</button>}
            </div>
          )}
          {putBack && <button type="button" className="btn primary place-put-back" data-testid="place-put-back" disabled={sending || searching} onClick={() => void putBack()}>Put the wall back as it was</button>}
          {heard.length > 0 && (
            <>
              <Suspense fallback={null}><WallLooks choices={all ? choices : lookChoices(heard)} pieces={heard} current={controlSummary.historical ? '' : playing} disabled={sending}
                label={all ? undefined : `Looks of ${forWhom}`} pendingLook={pendingLook} onPick={send} /></Suspense>
              <div className="place-controls" data-testid="place-controls">
                <input ref={sliderRef} type="range" className="lw place-slider" min="0" max="100" step="1"
                  aria-label={all ? 'Brightness on all' : `Brightness of ${forWhom}`} title="Brightness" disabled={sending} style={{ '--fill': `${slider === null ? 0 : percent(slider)}%` }}
                  value={slider === null ? 0 : percent(slider)}
                  onChange={event => setSlider(Number(event.target.value) / 100)} />
                <span className="place-transport">
                  <button type="button" className="btn ghost-sm" data-testid="place-power" aria-pressed={off} disabled={sending}
                    onClick={() => void send({ kind: 'power', on: off })}><IconPower size={16} /> {all ? (off ? 'All on' : 'All off') : `Turn ${off ? 'on' : 'off'}`}</button>
                  <PlayToggle pieces={heard} name={forWhom} disabled={sending} onSend={send} />
                </span>
              </div>
            </>
          )}
          {pieces && !nobody && scenes && linked.length > 0 && (all || !canChoose) && (
            <ScenesBlock scenes={{ loading: sceneLoading }} canEdit={canEditScenes} items={sceneItems} busy={sceneBusy}
              disabled={sending || sceneBusy} onRecall={scene => void recall(scene)}
              onSave={saveScene} onRemove={removeScene} />
          )}
          {all && heard.length > 0 && (
            <details className="place-more" data-testid="place-more">
              <summary>More{rippling && <span> · Ripple is on</span>}</summary>
              <div className="place-more-row">
                <select className="pm-input" aria-label="Look on all" data-testid="place-look-all" value={allLook} disabled={sending}
                  onChange={event => {
                    const name = event.target.value;
                    setAllLook(name);
                    if (name) void sendAll({ kind: 'look', name });
                  }}>
                  <option value="">Look on all</option>
                  {choices.filter(choice => !choice.livePatternId).map(choice => <option key={choice.key} value={choice.name}>{lookChoiceLabel(choice)}</option>)}
                </select>
                <button type="button" className="btn ghost-sm place-icon" aria-label="Play all" title="Play all"
                  disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'play' })}><IconPlay size={16} /></button>
                <button type="button" className="btn ghost-sm place-icon" aria-label="Pause all" title="Pause all"
                  disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'pause' })}><IconPause size={16} /></button>
                {reachable.length >= 2 && (
                  <button type="button" className="btn ghost-sm place-toggle" aria-pressed={arrive === 'ripple'} disabled={sending}
                    title="A look, play, pause or a mood starts at one piece and spreads to the others"
                    onClick={() => setArrive(now => (now === 'ripple' ? 'all' : 'ripple'))}>Ripple</button>
                )}
              </div>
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
              <ul className="place-rows">
                {reachable.map(piece => (
                  <li key={piece.artworkId} className="place-row">
                    <strong>{piece.name}</strong>
                    <select className="pm-input" aria-label={`Look for ${piece.name}`} value={piece.currentLookId} disabled={sending || !piece.looks.length}
                      onChange={event => void sendOne(piece, { kind: 'look-id', lookId: event.target.value })}>
                      {!piece.looks.some(look => look.id === piece.currentLookId) && <option value={piece.currentLookId}>{piece.currentLookId || 'No look'}</option>}
                      {piece.looks.map(look => <option key={look.id} value={look.id}>{look.name}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {all && pieces && !finding && controlSummary && <div className="place-panel-line" data-testid="place-control-summary">
            {groupControlLine(controlSummary)}
          </div>}
          {sentence && <p className="place-sentence" role="status" data-testid="place-sentence" data-spread-ms={spread ?? undefined}>
            {blocked && nobody && hasSavedPage && sentence === NOT_REACHED_SENTENCE
              ? 'This browser can’t search for pieces. Open a saved page on the same Wi-Fi as your pieces.'
              : sentence}
          </p>}
          {all && runAvailable && <button type="button" className="btn" disabled={sending || searching}
            data-testid="place-run-available" onClick={() => void runAvailable()}>Play on available pieces</button>}
          <PlaceControllers pieces={pieces} cards={session.cards} disabled={sending || searching} {...controllerActions} />
          {canSearch && (
            <div className="place-search" data-testid="place-search">
              <button type="button" className={nobody ? 'btn primary' : 'btn ghost-sm'} onClick={() => void searchWifi()}>{SEARCH_BUTTON_LABEL}</button>
            </div>
          )}
          {nobody && hasSavedPage && (
            <p className="place-saved-note">Saved addresses can change. Check the name on the page that opens.</p>
          )}
          {rows.length > 0 && (
            <ul className="place-rows" data-testid="place-rows">
              {rows.map(piece => <PieceRow key={piece.artworkId} piece={piece} page={savedPages.get(piece.artworkId)} nobody={nobody}
                spot={canChoose ? spotLabel(pieceSpot(wallPieces.indexOf(piece), wallPieces.length)) : ''} />)}
            </ul>
          )}
          {ownPieces.length > 0 && (
            <section className="own-pieces" aria-label="Pieces on their own" data-testid="own-pieces">
              {linked.length > 0 && <h3>On their own</h3>}
              <ul>
                {ownPieces.map(piece => (piece.reachable
                  ? <OwnPiece key={piece.artworkId} piece={piece} disabled={sending || searching} onSend={action => sendOne(piece, action)} />
                  : <PieceRow key={piece.artworkId} piece={piece} page={savedPages.get(piece.artworkId)} nobody={nobody} />))}
              </ul>
            </section>
          )}
          {pieces && !nobody && all && linked.length > 0 && <GuidePointer steps={['together-look']} inline />}
          </>)}
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
