// "All together": one panel to look at, brighten, play and pause every piece of
// a place at once. The panel finds the pieces once when it opens, and again only
// when a person presses Look again. It talks to the cards directly over the
// local network (lib/placeSession.js); nothing here runs on a timer, and the
// website is not involved. Contract: docs/artwork-refresh.md, section 2.
import { keepTime } from '../../lib/pieceDay.js';
import { useEffect, useMemo, useRef, useState } from 'react';

import { IconClose, IconPause, IconPlay, IconPower, IconRefresh } from '../card/CardIcons.jsx';
import { directProbingBlocked, searchPickerCards } from '../../lib/cardPicker.js';
import { pieceOwnPageHref } from '../../lib/pieceOwnPage.js';
import { SEARCHING_SENTENCE, SEARCH_BUTTON_LABEL, matchFoundCards, rememberBody, searchAccountRows, searchSentence } from '../../lib/placeSearch.js';
import {
  BROWSER_ASK_SENTENCE, NOT_REACHED_SENTENCE, PLACE_ASK_TIMEOUT_MS, findPiece, findPlace, findingSentence, localNetworkAnswer, lookChoiceLabel, lookChoices, nothingFoundSentence, recallScene, sceneFromPieces, sceneSentence,
  sendSentence, sendToAll, sendToOne,
} from '../../lib/placeSession.js';
import './pieces-phone.css';
import { clockPlan, clockSentence, sendClock } from '../../lib/placeClock.js';
import { RIPPLE_STEP_MS, glowSentence, middlePiece, recallRipple, sendGlow, sendRipple } from '../../lib/placeRipple.js';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';
import { GuidePointer } from '../pieces/GuidePointer.jsx';

const percent = value => Math.round(value * 100);

function averageBrightness(pieces) {
  const known = pieces.filter(piece => piece.reachable && piece.brightness !== null);
  if (!known.length) return null;
  return known.reduce((sum, piece) => sum + piece.brightness, 0) / known.length;
}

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

export function PlacePanel({ place, artworks, cards = [], connected = null, onClose, fetchImpl, scenes = null, canEditScenes = false, secure = window.location.protocol === 'https:', permissions = globalThis.navigator?.permissions,
  // Looks for cards on this Wi-Fi. Injectable so a test can stand in for the network.
  search = searchPickerCards, blocked = directProbingBlocked(),
  // Remembers where a piece was found: (artworkId, { hostname?, address? }) => Promise. Best effort.
  onRemember = null }) {
  const savedPages = useMemo(() => new Map(artworks.map(artwork => [artwork.id, pieceOwnPageHref(artwork)])), [artworks]);
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const sliderRef = useRef(null);
  const [pieces, setPieces] = useState(null);
  const [finding, setFinding] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentence, setSentence] = useState('');
  const [searching, setSearching] = useState(false);
  // Where a search found each piece while this panel has been open: cardId to hosts.
  const foundRef = useRef({});
  const [spread, setSpread] = useState(null);
  const [allLook, setAllLook] = useState('');
  const [slider, setSlider] = useState(null);
  // How changes arrive. Kept here only; nothing is saved.
  const [arrive, setArrive] = useState('all');
  const [rippleFrom, setRippleFrom] = useState('');
  const generation = useRef(0);
  const live = useRef(true);
  const [sceneItems, setSceneItems] = useState([]);
  const [sceneLoading, setSceneLoading] = useState(Boolean(scenes));
  const [sceneBusy, setSceneBusy] = useState(false);
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const piecesRef = useRef(null);
  piecesRef.current = pieces;
  const options = useMemo(() => ({ cards, connected, ...(fetchImpl ? { fetchImpl } : {}) }), [cards, connected, fetchImpl]);
  const optionsRef = useRef(options);
  optionsRef.current = { ...options, found: foundRef.current };
  const onRememberRef = useRef(onRemember);
  onRememberRef.current = onRemember;

  const find = async () => {
    const mine = ++generation.current;
    setFinding(true);
    setSentence('');
    // The browser's own question about the local network can sit on screen for
    // a while, so the wait is longer until the person has answered it.
    const asked = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (!live.current || mine !== generation.current) return;
    if (asked === 'prompt') setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPlace(artworks, asked === 'prompt'
      ? { timeoutMs: PLACE_ASK_TIMEOUT_MS, ...optionsRef.current }
      : optionsRef.current);
    if (!live.current || mine !== generation.current) return;
    setPieces(found);
    found.forEach(piece => { void keepTime({ piece }); });
    setSlider(averageBrightness(found));
    setFinding(false);
    if (found.some(piece => piece.reachable)) setSentence('');
    else setSentence(nothingFoundSentence({ secure, answer: asked === 'prompt' ? await localNetworkAnswer(permissions) : asked }));
  };

  // One press: look for the cards on this Wi-Fi, keep the ones that are pieces
  // of this place (exact card id), and read each through the normal path, so a
  // card that reports another id is refused as always. Cards that are not
  // pieces of this place are dropped here and never written to or shown.
  const searchWifi = async () => {
    const before = piecesRef.current;
    if (!before || searching || finding || sending) return;
    setSearching(true);
    setSentence(SEARCHING_SENTENCE);
    const missing = artworks.filter(artwork => before.some(piece => piece.artworkId === artwork.id && !piece.reachable));
    let records = [];
    try {
      const answer = await search({
        sweep: true,
        accountCards: searchAccountRows(artworks, cards),
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      records = Array.isArray(answer?.cards) ? answer.cards : [];
    } catch { records = []; }
    if (!live.current) return;
    const { matches } = matchFoundCards(missing, records);
    const read = await Promise.all(matches.map(async match => ({
      match,
      piece: await findPiece(match.artwork, { ...optionsRef.current, found: { [match.artwork.cardId]: match.hosts } }),
    })));
    if (!live.current) return;
    const got = read.filter(entry => entry.piece.reachable);
    const next = (piecesRef.current || before).map(piece => got.find(entry => entry.piece.artworkId === piece.artworkId)?.piece || piece);
    foundRef.current = { ...foundRef.current, ...Object.fromEntries(got.map(entry => [entry.piece.cardId, [entry.piece.host]])) };
    optionsRef.current = { ...optionsRef.current, found: foundRef.current };
    // The library learns where each piece was found, quietly. A failure changes nothing.
    for (const { match, piece } of got) {
      const body = rememberBody(match.record, piece.host);
      if (!onRememberRef.current || !Object.keys(body).length) continue;
      try { Promise.resolve(onRememberRef.current(piece.artworkId, body)).catch(() => {}); } catch { /* best effort */ }
    }
    setPieces(next);
    setSlider(averageBrightness(next));
    setSearching(false);
    setSentence(searchSentence(before, next, {
      secure, answer: secure && !next.some(piece => piece.reachable) ? await localNetworkAnswer(permissions) : 'unknown',
    }));
  };

  // The saved scenes: once when the panel opens, and again after a save or remove.
  const loadScenes = async () => {
    const api = scenesRef.current;
    if (!api) { setSceneLoading(false); return; }
    const result = await api.list(place.id);
    if (!live.current) return;
    if (result.ok) setSceneItems(result.value);
    setSceneLoading(false);
  };

  const stopRef = useRef(null);
  // Once, when the panel opens. Nothing else triggers a read.
  useEffect(() => {
    live.current = true;
    const stop = new AbortController();
    stopRef.current = stop;
    void find();
    void loadScenes();
    // Closing the panel stops a ripple that is still travelling.
    return () => { live.current = false; stop.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choices = useMemo(() => (pieces ? lookChoices(pieces) : []), [pieces]);
  const reachable = pieces ? pieces.filter(piece => piece.reachable) : [];
  // Off while anything is lit; On only when every piece reached is dark.
  const allOff = reachable.length > 0 && reachable.every(piece => piece.blackout === true);

  // What a piece shows once the card confirmed one write, without reading it again.
  const applied = (piece, action) => {
    if (action.kind === 'look') {
      const wanted = piece.looks.find(look => look.name.trim().toLowerCase() === action.name.trim().toLowerCase());
      return wanted ? { ...piece, currentLookId: wanted.id, blackout: false } : piece;
    }
    if (action.kind === 'look-id') return { ...piece, currentLookId: action.lookId, blackout: false };
    if (action.kind === 'power') return { ...piece, blackout: !action.on };
    if (action.kind === 'brightness') return { ...piece, brightness: piece.ceiling === null ? action.value : Math.min(action.value, piece.ceiling) };
    if (action.kind === 'playlist') return { ...piece, playing: action.verb === 'play' };
    return piece;
  };

  const apply = (sentResults, action) => {
    setPieces(current => current.map(piece => {
      const result = sentResults.find(item => item.artworkId === piece.artworkId);
      return result?.status === 'changed' ? applied(piece, action) : piece;
    }));
  };

  // The piece a ripple starts from: the one chosen, else the middle one.
  const startId = reachable.some(piece => piece.artworkId === rippleFrom) ? rippleFrom : (middlePiece(pieces || [])?.artworkId || '');
  const startRef = useRef(startId);
  startRef.current = startId;
  const rippling = arrive === 'ripple' && reachable.length >= 2;
  const ripplingRef = useRef(rippling);
  ripplingRef.current = rippling;

  // Cards that can take a shared time are handed one after a look or a mood,
  // because a new look starts each card's own clock again. In a ripple the
  // pieces further out get an earlier time, so the same look arrives later.
  // Today's cards do not have this, and then nothing is sent or said.
  const CLOCK_BASE_MS = 600000;
  const inStep = async () => {
    const now = piecesRef.current || [];
    if (now.filter(piece => piece.reachable && piece.sharedClock).length < 2) return '';
    const ripple = ripplingRef.current;
    const plan = clockPlan(now, ripple
      ? { startArtworkId: startRef.current, stepMs: RIPPLE_STEP_MS, baseMs: CLOCK_BASE_MS }
      : { baseMs: CLOCK_BASE_MS });
    const { results } = await sendClock(now, plan, optionsRef.current);
    const reached = results.filter(result => result.status !== 'not-found');
    return clockSentence(reached, reached.length, { ripple });
  };

  const sendAll = async action => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    // Brightness is dragged, and Off should not travel, so both go out at once.
    const { results, spreadMs } = ripplingRef.current && action.kind !== 'brightness' && action.kind !== 'power'
      ? await sendRipple(piecesRef.current, () => action, { startArtworkId: startRef.current, signal: stopRef.current?.signal, ...optionsRef.current })
      : await sendToAll(piecesRef.current, action, optionsRef.current);
    if (!live.current) return;
    apply(results, action);
    const step = action.kind === 'look' ? await inStep() : '';
    if (!live.current) return;
    setSentence([sendSentence(results), step].filter(Boolean).join(' '));
    setSpread(Math.round(spreadMs));
    setSending(false);
  };

  const sendOne = async (piece, lookId) => {
    if (sending) return;
    const action = { kind: 'look-id', lookId };
    setSending(true);
    setSentence('');
    const result = await sendToOne(piece, action, optionsRef.current);
    if (!live.current) return;
    apply([result], action);
    setSentence(result.status === 'changed' ? `Changed on ${piece.name}.` : `${piece.name} did not answer.`);
    setSending(false);
  };

  const recall = async scene => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    const results = ripplingRef.current
      ? (await recallRipple(scene.payload, piecesRef.current, { startArtworkId: startRef.current, signal: stopRef.current?.signal, ...optionsRef.current })).results
      : await recallScene(scene.payload, piecesRef.current, optionsRef.current);
    if (!live.current) return;
    const next = piecesRef.current.map(piece => {
      const result = results.find(item => item.artworkId === piece.artworkId);
      return result ? result.actions.reduce(applied, piece) : piece;
    });
    setPieces(next);
    setSlider(averageBrightness(next));
    const step = await inStep();
    if (!live.current) return;
    setSentence([sceneSentence(results, scene.name), step].filter(Boolean).join(' '));
    setSending(false);
  };

  // A glow: each piece dips and comes back to the brightness it had.
  const glow = async () => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    // Each piece is read again just before its dip, so what is put back is what it has now.
    const refresh = piece => {
      const artwork = artworks.find(item => item.id === piece.artworkId);
      return artwork ? findPiece(artwork, { ...optionsRef.current, found: { ...foundRef.current, [piece.cardId]: [piece.host] } }) : null;
    };
    const { results } = await sendGlow(piecesRef.current, { startArtworkId: startRef.current, signal: stopRef.current?.signal, refresh, ...optionsRef.current });
    if (!live.current) return;
    setSentence(glowSentence(results));
    setSending(false);
  };

  const saveScene = async (name, existing) => {
    const api = scenesRef.current;
    if (!api || sceneBusy) return false;
    setSceneBusy(true);
    setSentence('');
    const payload = sceneFromPieces(piecesRef.current || []);
    const result = existing
      ? await api.update(place.id, existing.id, { payload })
      : await api.create(place.id, { name, payload });
    if (!live.current) return false;
    setSceneBusy(false);
    if (!result.ok) { setSentence(result.error?.message || 'The mood was not saved.'); return false; }
    setSentence(`${name} is saved.`);
    await loadScenes();
    return true;
  };

  const removeScene = async scene => {
    const api = scenesRef.current;
    if (!api || sceneBusy) return;
    setSceneBusy(true);
    const result = await api.remove(place.id, scene.id);
    if (!live.current) return;
    setSceneBusy(false);
    setSentence(result.ok ? `${scene.name} is removed.` : (result.error?.message || 'The mood was not removed.'));
    if (result.ok) await loadScenes();
  };

  // The slider applies on release: the browser's own change event, not input.
  const sendAllRef = useRef(sendAll);
  sendAllRef.current = sendAll;
  useEffect(() => {
    const element = sliderRef.current;
    if (!element) return undefined;
    const onChange = () => { void sendAllRef.current({ kind: 'brightness', value: Number(element.value) / 100 }); };
    element.addEventListener('change', onChange);
    return () => element.removeEventListener('change', onChange);
  }, [pieces === null, reachable.length > 0]);

  const nobody = pieces && !reachable.length;
  const missing = pieces?.filter(piece => !piece.reachable) || [];
  const hasSavedPage = missing.some(piece => savedPages.get(piece.artworkId));
  const canSearch = missing.length > 0 && !finding && !sending && !searching && !blocked;

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className="cloud-library-dialog place-panel" role="dialog" aria-modal="true"
          aria-labelledby="place-panel-title" data-testid="place-panel">
          <div className="place-panel-head">
            <h2 id="place-panel-title">{place.name}</h2>
            <button type="button" className="btn ghost-sm place-icon" aria-label="Look again" title="Check known addresses again"
              disabled={finding || sending || searching} onClick={() => void find()}><IconRefresh size={16} /></button>
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          <p className="place-panel-line" role="status" data-testid="place-finding">
            {finding ? findingSentence(artworks.length) : ''}
          </p>
          {pieces && !nobody && (
            <div className="place-controls" data-testid="place-controls">
              <select className="pm-input" aria-label="Look on all" data-testid="place-look-all" value={allLook} disabled={sending}
                onChange={event => {
                  const name = event.target.value;
                  setAllLook(name);
                  if (name) void sendAll({ kind: 'look', name });
                }}>
                <option value="">Look on all</option>
                {choices.map(choice => <option key={choice.key} value={choice.name}>{lookChoiceLabel(choice)}</option>)}
              </select>
              <input ref={sliderRef} type="range" className="lw place-slider" min="0" max="100" step="1"
                aria-label="Brightness on all" disabled={sending} style={{ '--fill': `${slider === null ? 0 : percent(slider)}%` }}
                value={slider === null ? 0 : percent(slider)}
                onChange={event => setSlider(Number(event.target.value) / 100)} />
              <span className="place-transport">
                <button type="button" className="btn ghost-sm" data-testid="place-power" aria-pressed={allOff} disabled={sending}
                  onClick={() => void sendAll({ kind: 'power', on: allOff })}><IconPower size={16} /> {allOff ? 'All on' : 'All off'}</button>
                <button type="button" className="btn ghost-sm place-icon" aria-label="Play all" title="Play all"
                disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'play' })}><IconPlay size={16} /></button>
                <button type="button" className="btn ghost-sm place-icon" aria-label="Pause all" title="Pause all"
                disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'pause' })}><IconPause size={16} /></button>
              </span>
              {reachable.length >= 2 && (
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
              {pieces.map(piece => (
                <li key={piece.artworkId} className="place-row" data-testid="place-row" data-found={piece.reachable ? 'yes' : 'no'}>
                  {!piece.reachable && savedPages.get(piece.artworkId) ? (
                    <a className="place-own-page" data-testid="place-own-page" href={savedPages.get(piece.artworkId)}
                      target="_blank" rel="noopener noreferrer">Open {piece.name}</a>
                  ) : <strong>{piece.name}</strong>}
                  {piece.reachable ? (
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
          {pieces && !nobody && <GuidePointer steps={['together-look']} inline />}
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
