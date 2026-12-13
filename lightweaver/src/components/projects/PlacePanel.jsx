// "All together": one panel to look at, brighten, play and pause every piece of
// a place at once. The panel finds the pieces once when it opens, and again only
// when a person presses Look again. It talks to the cards directly over the
// local network (lib/placeSession.js); nothing here runs on a timer, and the
// website is not involved. Contract: docs/artwork-refresh.md, section 2.
import { useEffect, useMemo, useRef, useState } from 'react';

import { IconPause, IconPlay, IconRefresh } from '../card/CardIcons.jsx';
import {
  findPlace, findingSentence, lookChoiceLabel, lookChoices, nothingFoundSentence, sendSentence, sendToAll, sendToOne,
} from '../../lib/placeSession.js';
import { CloudLibraryDialogPortal } from './ProjectHistoryDialog.jsx';

const percent = value => Math.round(value * 100);

function averageBrightness(pieces) {
  const known = pieces.filter(piece => piece.reachable && piece.brightness !== null);
  if (!known.length) return null;
  return known.reduce((sum, piece) => sum + piece.brightness, 0) / known.length;
}

export function PlacePanel({ place, artworks, cards = [], connected = null, onClose, fetchImpl, secure = window.location.protocol === 'https:' }) {
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const sliderRef = useRef(null);
  const [pieces, setPieces] = useState(null);
  const [finding, setFinding] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentence, setSentence] = useState('');
  const [spread, setSpread] = useState(null);
  const [allLook, setAllLook] = useState('');
  const [slider, setSlider] = useState(null);
  const generation = useRef(0);
  const live = useRef(true);
  const piecesRef = useRef(null);
  piecesRef.current = pieces;
  const options = useMemo(() => ({ cards, connected, ...(fetchImpl ? { fetchImpl } : {}) }), [cards, connected, fetchImpl]);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const find = async () => {
    const mine = ++generation.current;
    setFinding(true);
    setSentence('');
    const found = await findPlace(artworks, optionsRef.current);
    if (!live.current || mine !== generation.current) return;
    setPieces(found);
    setSlider(averageBrightness(found));
    setFinding(false);
    if (!found.some(piece => piece.reachable)) setSentence(nothingFoundSentence({ secure }));
  };

  // Once, when the panel opens. Nothing else triggers a read.
  useEffect(() => {
    live.current = true;
    void find();
    return () => { live.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choices = useMemo(() => (pieces ? lookChoices(pieces) : []), [pieces]);
  const reachable = pieces ? pieces.filter(piece => piece.reachable) : [];

  const apply = (sentResults, action) => {
    // Show what the cards confirmed, without reading them again.
    setPieces(current => current.map(piece => {
      const result = sentResults.find(item => item.artworkId === piece.artworkId);
      if (result?.status !== 'changed') return piece;
      if (action.kind === 'look') {
        const wanted = piece.looks.find(look => look.name.trim().toLowerCase() === action.name.trim().toLowerCase());
        return wanted ? { ...piece, currentLookId: wanted.id } : piece;
      }
      if (action.kind === 'look-id') return { ...piece, currentLookId: action.lookId };
      if (action.kind === 'brightness') return { ...piece, brightness: piece.ceiling === null ? action.value : Math.min(action.value, piece.ceiling) };
      if (action.kind === 'playlist') return { ...piece, playing: action.verb === 'play' };
      return piece;
    }));
  };

  const sendAll = async action => {
    if (sending || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    const { results, spreadMs } = await sendToAll(piecesRef.current, action, optionsRef.current);
    if (!live.current) return;
    apply(results, action);
    setSentence(sendSentence(results));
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

  return (
    <CloudLibraryDialogPortal dialogRef={dialogRef} initialFocusRef={closeRef} onClose={onClose}>
      <div className="cloud-library-backdrop">
        <section ref={dialogRef} className="cloud-library-dialog place-panel" role="dialog" aria-modal="true"
          aria-labelledby="place-panel-title" data-testid="place-panel">
          <div className="place-panel-head">
            <h2 id="place-panel-title">{place.name}</h2>
            <button type="button" className="btn ghost-sm place-icon" aria-label="Look again" title="Look again"
              disabled={finding || sending} onClick={() => void find()}><IconRefresh size={16} /></button>
            <button ref={closeRef} type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
          </div>
          <p className="place-panel-line" role="status" data-testid="place-finding">
            {finding ? findingSentence(artworks.length) : ''}
          </p>
          {pieces && !nobody && (
            <div className="place-controls" data-testid="place-controls">
              <select className="pm-input" aria-label="Look on all" value={allLook} disabled={sending}
                onChange={event => {
                  const name = event.target.value;
                  setAllLook(name);
                  if (name) void sendAll({ kind: 'look', name });
                }}>
                <option value="">Look on all</option>
                {choices.map(choice => <option key={choice.key} value={choice.name}>{lookChoiceLabel(choice)}</option>)}
              </select>
              <input ref={sliderRef} type="range" className="place-slider" min="0" max="100" step="1"
                aria-label="Brightness on all" disabled={sending}
                value={slider === null ? 0 : percent(slider)}
                onChange={event => setSlider(Number(event.target.value) / 100)} />
              <button type="button" className="btn ghost-sm place-icon" aria-label="Play all" title="Play all"
                disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'play' })}><IconPlay size={16} /></button>
              <button type="button" className="btn ghost-sm place-icon" aria-label="Pause all" title="Pause all"
                disabled={sending} onClick={() => void sendAll({ kind: 'playlist', verb: 'pause' })}><IconPause size={16} /></button>
            </div>
          )}
          {sentence && <p className="place-sentence" role="status" data-testid="place-sentence" data-spread-ms={spread ?? undefined}>{sentence}</p>}
          {pieces && (
            <ul className="place-rows" data-testid="place-rows">
              {pieces.map(piece => (
                <li key={piece.artworkId} className="place-row" data-testid="place-row" data-found={piece.reachable ? 'yes' : 'no'}>
                  <strong>{piece.name}</strong>
                  {piece.reachable ? (
                    <select className="pm-input" aria-label={`Look for ${piece.name}`} value={piece.currentLookId} disabled={sending || !piece.looks.length}
                      onChange={event => void sendOne(piece, event.target.value)}>
                      {!piece.looks.some(look => look.id === piece.currentLookId) && <option value={piece.currentLookId}>{piece.currentLookId || 'No look'}</option>}
                      {piece.looks.map(look => <option key={look.id} value={look.id}>{look.name}</option>)}
                    </select>
                  ) : <span className="place-missing">not found on this network</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </CloudLibraryDialogPortal>
  );
}
