import { useEffect, useRef, useState } from 'react';

import { directProbingBlocked, searchPickerCards } from '../../lib/cardPicker.js';
import {
  defaultFoundNames, foundKnownSentence, newFoundCards, planFoundPieces, shortCardId,
} from '../../lib/artworkSetup.js';

const NEW_PLACE = '__new-place';

export const NO_CARDS_SENTENCE = 'No cards replied. Check that you are on the cards\' Wi-Fi and that this browser may use the local network.';
export const BLOCKED_SENTENCE = 'This browser cannot look for cards by itself. Try Chrome or Edge on a computer on the cards\' Wi-Fi.';

// Where the library already remembers cards, so the search tries them first.
function rememberedHosts(artworks) {
  return artworks.flatMap(artwork => [artwork.cardAddress, artwork.cardHostname]).filter(Boolean);
}

function foundTitle(card) {
  return card.cardName || card.label || '';
}

// "Find cards on this Wi-Fi": one press runs the card search once, lists the
// cards that answered and are on no artwork, and makes them into pieces.
// `search` is the real card search unless a test hands in another.
export function FindCards({
  places, artworks, projects, defaultProjectId, accountCards, busy, onMake, onClose, search = searchPickerCards,
}) {
  // phase: 'searching' | 'done'
  const [phase, setPhase] = useState('searching');
  const [count, setCount] = useState(0);
  const [found, setFound] = useState([]);
  const [problem, setProblem] = useState('');
  const [checked, setChecked] = useState({});
  const [names, setNames] = useState({});
  const [placeChoice, setPlaceChoice] = useState(NEW_PLACE);
  const [placeName, setPlaceName] = useState('');
  const [projectId, setProjectId] = useState(defaultProjectId);
  const controller = useRef(null);

  const run = async () => {
    controller.current?.abort();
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
    return () => controller.current?.abort();
    // Once per press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { fresh, known } = newFoundCards(found, artworks);
  const target = placeChoice === NEW_PLACE ? null : places.find(place => place.id === placeChoice) || null;
  const inPlace = target ? artworks.filter(artwork => artwork.placeId === target.id) : [];
  const placeCount = inPlace.length ? Math.max(inPlace.length, ...inPlace.map(artwork => artwork.position + 1)) : 0;
  const plan = planFoundPieces({ fresh, checked, names, placeCount });
  const chosenProject = projects.some(project => project.id === projectId) ? projectId : '';
  const ready = plan.pieces.length > 0 && !plan.problem && Boolean(chosenProject)
    && (target ? true : Boolean(placeName.trim()) && placeName.trim().length <= 80);
  const ids = fresh.map(card => card.id);

  if (phase === 'searching') {
    return (
      <div className="artworks-edit artworks-edit-inline" data-testid="find-cards" aria-live="polite">
        <span className="artworks-hint" role="status">{count ? `Looking for cards. ${count} found so far.` : 'Looking for cards on this Wi-Fi.'}</span>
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
          {fresh.map(card => {
            const own = foundTitle(card);
            const short = shortCardId(card.id, ids);
            return (
              <div className="artworks-found-row" key={card.id} data-testid="found-card">
                <label className="artworks-found-pick">
                  <input type="checkbox" checked={checked[card.id] !== false}
                    onChange={event => setChecked(value => ({ ...value, [card.id]: event.target.checked }))} />
                  <span>{own ? `${own} (${short})` : `Card ${short}`}</span>
                </label>
                <input className="pm-input" aria-label={`Piece name for card ${short}`} maxLength={80}
                  value={names[card.id] ?? ''} onChange={event => setNames(value => ({ ...value, [card.id]: event.target.value }))} />
              </div>
            );
          })}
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
            {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select>
          {plan.problem && <p className="artworks-hint" role="status">{plan.problem}</p>}
        </>
      )}
      {problem && <p className="artworks-hint" role="status">{problem}</p>}
      {fresh.length > 0 && foundKnownSentence(known) && !problem && <p className="artworks-hint">{foundKnownSentence(known)}</p>}
      <div className="artworks-edit-actions">
        {fresh.length > 0 && <button type="submit" className="btn primary ghost-sm" disabled={busy || !ready}>Make these pieces</button>}
        <button type="button" className="btn ghost-sm" disabled={busy} onClick={() => void run()}>Look again</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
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
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select>
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !ready}>Add</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
