import { useEffect, useRef, useState } from 'react';

import { directProbingBlocked, searchPickerCards } from '../../lib/cardPicker.js';
import {
  defaultFoundNames, foundKnownSentence, newFoundCards, planFoundPieces,
} from '../../lib/artworkSetup.js';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { giveCardWords } from '../../lib/cardWords.js';
import { BROWSER_ASK_SENTENCE, localNetworkAnswer } from '../../lib/placeSession.js';
import { foundRow, glowFoundCard, glowFoundSentence, moveCard, orderedFresh } from '../../lib/linkPieces.js';

const NEW_PLACE = '__new-place';

export const NO_CARDS_SENTENCE = 'No cards replied. Check that you are on the cards\' Wi-Fi and that this browser may use the local network.';
export const BLOCKED_SENTENCE = 'This browser cannot look for cards by itself. Try Chrome or Edge on a computer on the cards\' Wi-Fi.';

// Where the library already remembers cards, so the search tries them first.
function rememberedHosts(artworks) {
  return artworks.flatMap(artwork => [artwork.cardAddress, artwork.cardHostname]).filter(Boolean);
}

// The card's name, else its word ("Sky"), never a part of its number.
function foundTitle(card) {
  return card.cardName || card.label || cardDisplayName(card.id);
}

// "Find cards on this Wi-Fi": one press runs the card search once, lists the
// cards that answered and are on no artwork, and makes them into pieces.
// `search` is the real card search unless a test hands in another.
export function FindCards({
  places, artworks, projects, defaultProjectId, accountCards, busy, onMake, onClose, search = searchPickerCards,
  glow = glowFoundCard,
}) {
  // phase: 'searching' | 'done'
  const [phase, setPhase] = useState('searching');
  // True while the browser may be showing its own question about the local network.
  const [asking, setAsking] = useState(false);
  const [count, setCount] = useState(0);
  const [found, setFound] = useState([]);
  const [problem, setProblem] = useState('');
  const [checked, setChecked] = useState({});
  const [names, setNames] = useState({});
  const [placeChoice, setPlaceChoice] = useState(NEW_PLACE);
  const [placeName, setPlaceName] = useState('');
  const [projectId, setProjectId] = useState(defaultProjectId);
  // The cards in the order they hang, left to right, by id.
  const [order, setOrder] = useState([]);
  const [announce, setAnnounce] = useState('');
  const [glowing, setGlowing] = useState('');
  const [glowSentence, setGlowSentence] = useState('');
  const controller = useRef(null);
  const glowController = useRef(null);
  const dragId = useRef('');

  const stopGlow = () => { glowController.current?.abort(); glowController.current = null; };

  const run = async () => {
    controller.current?.abort();
    stopGlow();
    setGlowing('');
    setGlowSentence('');
    const mine = new AbortController();
    controller.current = mine;
    setPhase('searching');
    setProblem('');
    setCount(0);
    if (directProbingBlocked()) {
      setPhase('done');
      setProblem(BLOCKED_SENTENCE);
      return;
    }
    const seen = new Set();
    setAsking(false);
    if (globalThis.isSecureContext) {
      void localNetworkAnswer().then(answer => { if (!mine.signal.aborted && answer === 'prompt') setAsking(true); }, () => {});
    }
    try {
      const result = await search({
        sweep: true,
        hosts: rememberedHosts(artworks),
        accountCards,
        signal: mine.signal,
        onCard: card => { seen.add(card.id); setCount(seen.size); },
      });
      if (mine.signal.aborted) return;
      const { fresh, known } = newFoundCards(result.cards, artworks);
      setFound(result.cards);
      setChecked({});
      giveCardWords(result.cards.map(card => card.id));
      setOrder(fresh.map(card => card.id));
      setNames(defaultFoundNames(fresh));
      setPhase('done');
      if (!result.cards.length) setProblem(NO_CARDS_SENTENCE);
      else if (!fresh.length) setProblem(foundKnownSentence(known));
    } catch {
      if (mine.signal.aborted) return;
      setPhase('done');
      setProblem('The search could not finish. Try again.');
    }
  };

  // The search starts because the button was pressed, which mounted this form.
  useEffect(() => {
    void run();
    return () => { controller.current?.abort(); glowController.current?.abort(); };
    // Once per press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { fresh: unordered, known } = newFoundCards(found, artworks);
  const fresh = orderedFresh(unordered, order);
  const target = placeChoice === NEW_PLACE ? null : places.find(place => place.id === placeChoice) || null;
  const inPlace = target ? artworks.filter(artwork => artwork.placeId === target.id) : [];
  const placeCount = inPlace.length ? Math.max(inPlace.length, ...inPlace.map(artwork => artwork.position + 1)) : 0;
  const plan = planFoundPieces({ fresh, checked, names, placeCount });
  const chosenProject = projects.some(project => project.id === projectId) ? projectId : '';
  const ready = plan.pieces.length > 0 && !plan.problem && Boolean(chosenProject)
    && (target ? true : Boolean(placeName.trim()) && placeName.trim().length <= 80);
  const ids = fresh.map(card => card.id);
  const included = fresh.filter(card => checked[card.id] !== false).map(card => card.id);
  // Numbers and the ripple start count the pieces already in the chosen place.
  const row = foundRow({ inPlace, included, placeCount });
  const startId = row.startId;

  const move = (id, delta) => {
    const next = moveCard(ids, id, delta);
    setOrder(next);
    const nextIncluded = next.filter(cardId => checked[cardId] !== false);
    const number = foundRow({ inPlace, included: nextIncluded, placeCount }).numberOf.get(id);
    setAnnounce(number ? `Piece ${number} of ${row.total}` : `${foundTitle(fresh.find(card => card.id === id) || { id })} moved. It is not included.`);
  };
  const glowCard = async (card, name) => {
    if (glowing) return;
    stopGlow();
    const mine = new AbortController();
    glowController.current = mine;
    setGlowing(card.id);
    setGlowSentence('');
    let status = 'no-answer';
    try { status = (await glow(card, { signal: mine.signal })).status; } catch { status = 'no-answer'; }
    if (glowController.current !== mine || mine.signal.aborted) return;
    glowController.current = null;
    setGlowing('');
    setGlowSentence(glowFoundSentence(name, status));
  };

  if (phase === 'searching') {
    return (
      <div className="artworks-edit artworks-edit-inline" data-testid="find-cards" aria-live="polite">
        <span className="artworks-hint" role="status">{count ? `Looking for cards. ${count} found so far.` : asking ? BROWSER_ASK_SENTENCE : 'Looking for cards on this Wi-Fi.'}</span>
        <button type="button" className="btn ghost-sm" onClick={() => { controller.current?.abort(); onClose(); }}>Stop</button>
      </div>
    );
  }

  return (
    <form className="artworks-edit artworks-found" data-testid="find-cards" aria-label="Cards on this Wi-Fi" onSubmit={event => {
      event.preventDefault();
      if (!ready) return;
      void onMake({
        placeId: target?.id || null,
        placeName: placeName.trim(),
        projectId: chosenProject,
        pieces: plan.pieces,
      });
    }}>
      {fresh.length > 0 && (
        <>
          <p className="artworks-hint" role="status">
            {fresh.length === 1 ? '1 new card found.' : `${fresh.length} new cards found.`}
          </p>
          <p className="artworks-hint">Drag the pieces into the order they hang. Press Glow to see which is which.</p>
          <div className="artworks-found-tiles">
            {fresh.map((card, index) => {
              const name = foundTitle(card);
              const number = row.numberOf.get(card.id);
              return (
                <div className="artworks-found-tile" key={card.id} data-testid="found-card"
                  onDragOver={event => { if (dragId.current) event.preventDefault(); }}
                  onDrop={event => {
                    event.preventDefault();
                    const from = ids.indexOf(dragId.current);
                    dragId.current = '';
                    if (from >= 0 && from !== index) move(ids[from], index - from);
                  }}>
                  <div className="artworks-found-tile-top">
                    <label className="artworks-found-pick">
                      <input type="checkbox" aria-label={`Include ${name}`} checked={checked[card.id] !== false}
                        onChange={event => setChecked(value => ({ ...value, [card.id]: event.target.checked }))} />
                      {number && <span className="artworks-found-number" aria-hidden="true">{number}</span>}
                      <span className="artworks-found-short" title={card.id}>{name}</span>
                    </label>
                    <button type="button" className="btn ghost-sm artworks-found-handle" draggable aria-label={`Move ${name}`}
                      title="Drag, or press the left and right arrow keys"
                      onDragStart={event => { dragId.current = card.id; event.dataTransfer?.setData('text/plain', card.id); }}
                      onDragEnd={() => { dragId.current = ''; }}
                      onKeyDown={event => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                        event.preventDefault();
                        move(card.id, event.key === 'ArrowLeft' ? -1 : 1);
                      }}>
                      <span aria-hidden="true">{'\u2194'}</span>
                    </button>
                  </div>
                  <input className="pm-input" aria-label={`Piece name for ${name}`} maxLength={80}
                    value={names[card.id] ?? ''} onChange={event => setNames(value => ({ ...value, [card.id]: event.target.value }))} />
                  <div className="artworks-found-tile-foot">
                    <button type="button" className="btn ghost-sm" aria-label={`Glow ${name}`}
                      disabled={Boolean(glowing)} onClick={() => void glowCard(card, name)}>
                      {glowing === card.id ? 'Glowing' : 'Glow'}
                    </button>
                    {startId === card.id && <span className="artworks-found-start">Ripple starts here</span>}
                  </div>
                </div>
              );
            })}
          </div>
          <span className="sr-only" aria-live="polite">{announce}</span>
          {glowSentence && <p className="artworks-hint" role="status" data-testid="found-glow-status">{glowSentence}</p>}
          <select className="pm-input" aria-label="Place for these pieces" value={placeChoice} onChange={event => setPlaceChoice(event.target.value)}>
            {places.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}
            <option value={NEW_PLACE}>New place</option>
          </select>
          {!target && (
            <input className="pm-input" aria-label="New place name" placeholder="Place name" maxLength={80}
              value={placeName} onChange={event => setPlaceName(event.target.value)} />
          )}
          <select className="pm-input" aria-label="Project for the pieces" value={chosenProject} onChange={event => setProjectId(event.target.value)}>
            <option value="">Choose a project</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.label || project.title}</option>)}
          </select>
          {!projects.length && <p className="artworks-hint" role="status">Save a project to the online library first. Each piece plays a project.</p>}
          {plan.problem && <p className="artworks-hint" role="status">{plan.problem}</p>}
        </>
      )}
      {problem && <p className="artworks-hint" role="status">{problem}</p>}
      {fresh.length > 0 && foundKnownSentence(known) && !problem && <p className="artworks-hint">{foundKnownSentence(known)}</p>}
      <div className="artworks-edit-actions">
        {fresh.length > 0 && <button type="submit" className="btn primary ghost-sm" disabled={busy || !ready}>Make these pieces</button>}
        <button type="button" className="btn ghost-sm" disabled={busy} onClick={() => void run()}>Look again</button>
        <button type="button" className="btn ghost-sm" onClick={() => { stopGlow(); onClose(); }}>Cancel</button>
      </div>
    </form>
  );
}

// The prepared form for one card the signed-in person is connected to: a place, a piece
// name, a project, and "Add". Opened from Card Home or from the attach line.
export function AddCardForm({ request, places, artworks, projects, defaultProjectId, busy, onAdd, onClose }) {
  const [placeChoice, setPlaceChoice] = useState(places.length === 1 ? places[0].id : places.length ? '' : NEW_PLACE);
  const [placeName, setPlaceName] = useState('');
  const [name, setName] = useState(request.name || '');
  const [projectId, setProjectId] = useState(defaultProjectId);
  const target = placeChoice === NEW_PLACE ? null : places.find(place => place.id === placeChoice) || null;
  const inPlace = target ? artworks.filter(artwork => artwork.placeId === target.id) : [];
  const position = inPlace.length ? Math.min(Math.max(inPlace.length, ...inPlace.map(artwork => artwork.position + 1)), 999) : 0;
  const chosenProject = projects.some(project => project.id === projectId) ? projectId : '';
  const placeOk = target ? true : placeChoice === NEW_PLACE && Boolean(placeName.trim());
  const ready = placeOk && Boolean(name.trim()) && Boolean(chosenProject);
  return (
    <form className="artworks-edit" data-testid="add-card-form" aria-label="Add this card to a place" onSubmit={event => {
      event.preventDefault();
      if (!ready) return;
      void onAdd({
        placeId: target?.id || null,
        placeName: placeName.trim(),
        projectId: chosenProject,
        piece: {
          name: name.trim(), cardId: request.cardId, position,
          ...(request.cardHostname ? { cardHostname: request.cardHostname } : {}),
          ...(request.cardAddress ? { cardAddress: request.cardAddress } : {}),
        },
      });
    }}>
      <select className="pm-input" aria-label="Place for this card" value={placeChoice} onChange={event => setPlaceChoice(event.target.value)}>
        {!places.length ? null : <option value="">Choose a place</option>}
        {places.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}
        <option value={NEW_PLACE}>New place</option>
      </select>
      {placeChoice === NEW_PLACE && (
        <input className="pm-input" aria-label="New place name" placeholder="Place name" maxLength={80}
          value={placeName} onChange={event => setPlaceName(event.target.value)} />
      )}
      <input className="pm-input" aria-label="Piece name" placeholder="Piece name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <select className="pm-input" aria-label="Project for this piece" value={chosenProject} onChange={event => setProjectId(event.target.value)}>
        <option value="">Choose a project</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.label || project.title}</option>)}
      </select>
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !ready}>Add</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
