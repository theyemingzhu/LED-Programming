import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { IconRefresh, IconTogether } from '../card/CardIcons.jsx';
import { DarkReports, useDarkReports } from './DarkReports.jsx';
import { HandoffCard } from './HandoffCard.jsx';
import { PlacePanel } from './PlacePanel.jsx';
import { PLATE_HELP, PlatePicker } from './PlatePicker.jsx';
import { artworkStatus } from '../../lib/artworkStatus.js';
import { PLUG_NOTE_MAX } from '../../lib/darkPiece.js';
import { attachOffer, normalizeCardId, parsePieceNames, seenWhere } from '../../lib/artworkSetup.js';
import { clearAddCardRequest, getAddCardRequest, requestAddCard, subscribeAddCardRequest } from '../../lib/artworkAddRequest.js';
import { AddCardForm, FindCards } from './FindCards.jsx';
import { createPiecesInOrder } from './createPieces.js';
import { CHECK_OFFLINE_SENTENCE } from '../../lib/versionCheck.js';
import { NOTHING_SENT_SENTENCE, nothingSentError, sendActionFor } from '../../lib/artworkSend.js';
import { PRIVATE_LINK_WARNING, artworkPlayerLink } from '../../lib/artworkPlayerLink.js';
import { pieceOpenPlayerUrl } from '../../lib/pieceLinks.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';

// Plain sentences for the refusals an owner or a worker can meet here.
const KNOWN_ERRORS = {
  place_not_empty: 'This place still has artworks. Move or remove them first.',
  card_in_use: 'That card already belongs to another artwork.',
  plate_in_use: 'That plate already belongs to another artwork.',
};

function errorSentence(error, fallback) {
  return KNOWN_ERRORS[error?.code] || error?.message || fallback;
}

function cardLabel(cardId, cards) {
  if (!cardId) return 'No card';
  const known = cards.find(card => card.cardId === cardId);
  return known?.name || cardId;
}

const TYPE_CARD = '__type-a-card-id';

// Pick a card this account has met, or type the id of one it has not.
// onChange gets the card id (or null); onProblem says whether the typed text does not fit.
function CardSelect({ id, label, value, cards, onChange, onProblem }) {
  const known = cards.some(card => card.cardId === value);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const check = next => {
    setText(next);
    const result = normalizeCardId(next);
    onProblem?.(!result.ok);
    if (result.ok) onChange(result.value);
  };
  const problem = typing ? normalizeCardId(text) : { ok: true };
  return (
    <>
      <select id={id} className="pm-input" aria-label={label} value={typing ? TYPE_CARD : value || ''} onChange={event => {
        const next = event.target.value;
        if (next === TYPE_CARD) { setTyping(true); check(text); return; }
        setTyping(false);
        onProblem?.(false);
        onChange(next || null);
      }}>
        <option value="">No card</option>
        {value && !known && !typing && <option value={value}>{value}</option>}
        {cards.map(card => <option key={card.cardId} value={card.cardId}>{card.name || card.cardId}</option>)}
        <option value={TYPE_CARD}>Type a card id</option>
      </select>
      {typing && (
        <>
          <input className="pm-input" aria-label="Card id" autoComplete="off" spellCheck={false} placeholder="lw-b0fe81f61b44"
            value={text} onChange={event => check(event.target.value)} />
          <p className="artworks-hint">
            {problem.ok ? 'It is printed in Studio when the card is connected, for example lw-b0fe81f61b44.' : problem.sentence}
          </p>
        </>
      )}
    </>
  );
}

// The private link for the phone player: the owner of a piece loads a new
// version from the phone with it, with no account. It is shown once, when made.
// Read when the editor opens and after a press, never on a timer.
function PrivateLinkRow({ artwork, cards, placeName }) {
  const library = useCloudLibrary();
  const [link, setLink] = useState(undefined);
  const [fresh, setFresh] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [card, setCard] = useState(false);
  const field = useRef(null);
  const role = library.session.role;
  const allowed = role === 'owner' || role === 'worker';

  useEffect(() => {
    let current = true;
    setLink(undefined);
    setFresh(null);
    setMessage('');
    if (!allowed) return undefined;
    library.readArtworkLink(artwork.id).then(result => {
      if (!current) return;
      if (result.ok) setLink(result.value);
      else if (result.reason !== 'stale-session') { setLink(null); setMessage('The private link could not be read. Try again.'); }
    });
    return () => { current = false; };
    // The artwork decides a read. The library object changes with every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artwork.id, allowed]);

  if (!allowed) return null;

  const make = async () => {
    if (link && !window.confirm('The old link will stop working. Make a new one?')) return null;
    setBusy(true);
    setMessage('');
    const result = await library.makeArtworkLink(artwork.id);
    setBusy(false);
    if (!result.ok) {
      if (result.reason !== 'stale-session') setMessage(errorSentence(result.error, 'The link could not be made. Try again.'));
      return null;
    }
    setLink(result.value.link);
    const made = artworkPlayerLink({ artwork, cards, token: result.value.token });
    setFresh(made);
    return made;
  };

  // The code on the card carries the private link, which is only known when it
  // is made. An existing link is replaced, after the same confirmation.
  // With no fresh link on screen, a card can still be reprinted when the
  // player's token-free link is known: it opens the player but cannot load.
  const reprintLink = fresh ? '' : pieceOpenPlayerUrl(artwork);
  const openCard = async () => {
    if (fresh || reprintLink) { setCard(true); return; }
    const made = await make();
    if (made) setCard(true);
  };

  const turnOff = async () => {
    setBusy(true);
    setMessage('');
    const result = await library.turnOffArtworkLink(artwork.id);
    setBusy(false);
    if (!result.ok) {
      if (result.reason !== 'stale-session') setMessage(errorSentence(result.error, 'The link could not be turned off. Try again.'));
      return;
    }
    setLink(result.value);
    setFresh(null);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fresh);
      setMessage('Copied.');
    } catch {
      field.current?.select();
      setMessage('Select the link and copy it.');
    }
  };

  const made = link?.createdAt ? new Date(link.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  return (
    <div className="artworks-link" data-testid="private-link" role="group" aria-label="Private link for the phone">
      <strong>Private link for the phone</strong>
      {link === undefined && !message && <p className="artworks-hint">Reading…</p>}
      {link === null && !fresh && (
        <div className="artworks-edit-actions">
          <span className="artworks-hint">No private link yet.</span>
          <button type="button" className="btn ghost-sm" disabled={busy} onClick={make}>Make link</button>
        </div>
      )}
      {fresh && (
        <>
          <div className="artworks-edit-actions">
            <input ref={field} className="pm-input" aria-label="Private link" readOnly value={fresh} onFocus={event => event.target.select()} />
            <button type="button" className="btn ghost-sm" onClick={copy}>Copy</button>
          </div>
          <p className="artworks-hint">{PRIVATE_LINK_WARNING}</p>
        </>
      )}
      {link && !fresh && <p className="artworks-hint">Made on {made}</p>}
      {link && (
        <div className="artworks-edit-actions">
          {!fresh && <button type="button" className="btn ghost-sm" disabled={busy} onClick={make}>Make a new one</button>}
          <button type="button" className="btn ghost-sm danger" disabled={busy} onClick={turnOff}>Turn off</button>
        </div>
      )}
      <div className="artworks-edit-actions">
        <button type="button" className="btn ghost-sm" disabled={busy || link === undefined} onClick={openCard}>Handoff card</button>
      </div>
      {message && <p className="artworks-hint" role="status">{message}</p>}
      {card && (fresh || reprintLink) && <HandoffCard artwork={artwork} placeName={placeName} link={fresh || reprintLink} reprint={!fresh} onClose={() => setCard(false)} />}
    </div>
  );
}

// Shown to the owner of a piece that went dark: "Its plug is low on the right."
function PlugField({ name, value, onChange }) {
  return (
    <label className="artworks-plug">Where is {name || 'this piece'}’s plug?
      <input className="pm-input" maxLength={PLUG_NOTE_MAX} placeholder="Low on the right" value={value} data-testid="artwork-plug" onChange={event => onChange(event.target.value)} />
    </label>
  );
}

function ArtworkEditor({ search, artwork, siblings, places, cards, projects, busy, onSave, onRemove, onClose }) {
  const [name, setName] = useState(artwork.name);
  const [placeId, setPlaceId] = useState(artwork.placeId);
  const [index, setIndex] = useState(Math.max(0, siblings.findIndex(item => item.id === artwork.id)));
  const [cardId, setCardId] = useState(artwork.cardId);
  const [projectId, setProjectId] = useState(artwork.projectId);
  const [plate, setPlate] = useState(artwork.registryCode || '');
  const [plug, setPlug] = useState(artwork.plugNote || '');
  const [cardBad, setCardBad] = useState(false);
  const samePlace = placeId === artwork.placeId;
  const count = samePlace ? siblings.length : 0;
  return (
    <form className="artworks-edit" aria-label={`Edit ${artwork.name}`} onSubmit={event => {
      event.preventDefault();
      onSave({ name: name.trim(), placeId, index: samePlace ? index : null, cardId, projectId, registryCode: plate || null, plugNote: plug.trim() || null });
    }}>
      <input className="pm-input" aria-label="Artwork name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <select className="pm-input" aria-label="Place" value={placeId} onChange={event => setPlaceId(event.target.value)}>
        {places.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}
      </select>
      {samePlace && (
        <select className="pm-input" aria-label="Position" value={index} onChange={event => setIndex(Number(event.target.value))}>
          {Array.from({ length: count }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
        </select>
      )}
      <select className="pm-input" aria-label="Project" value={projectId} onChange={event => setProjectId(event.target.value)}>
        {!projects.some(project => project.id === projectId) && <option value={projectId}>{artwork.projectTitle || projectId}</option>}
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select>
      <CardSelect label="Card" value={cardId} cards={cards} onChange={setCardId} onProblem={setCardBad} />
      <PlatePicker label="Plate code" value={plate} onChange={setPlate} search={search} />
      <p className="artworks-hint">{PLATE_HELP}</p>
      <PlugField name={artwork.name} value={plug} onChange={setPlug} />
      <PrivateLinkRow artwork={artwork} cards={cards} placeName={places.find(place => place.id === artwork.placeId)?.name || ''} />
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim() || cardBad}>Save</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
        <button type="button" className="btn ghost-sm danger" disabled={busy} onClick={onRemove}>Remove</button>
      </div>
    </form>
  );
}

function AddArtwork({ search, canPlate = true, place, count, cards, projects, busy, onAdd, onClose }) {
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [cardId, setCardId] = useState(null);
  const [plate, setPlate] = useState('');
  const [plug, setPlug] = useState('');
  const [cardBad, setCardBad] = useState(false);
  return (
    <form className="artworks-edit" aria-label={`Add artwork to ${place.name}`} onSubmit={event => {
      event.preventDefault();
      onAdd({
        name: name.trim(), placeId: place.id, projectId, cardId, position: Math.min(count, 999),
        ...(plate && canPlate ? { registryCode: plate } : {}),
        ...(plug.trim() ? { plugNote: plug.trim() } : {}),
      });
    }}>
      <input className="pm-input" aria-label="New artwork name" placeholder="Artwork name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <select className="pm-input" aria-label="New artwork project" value={projectId} onChange={event => setProjectId(event.target.value)}>
        <option value="">Choose a project</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select>
      <CardSelect label="New artwork card" value={cardId} cards={cards} onChange={setCardId} onProblem={setCardBad} />
      {canPlate && <PlatePicker label="New artwork plate code" value={plate} onChange={setPlate} search={search} />}
      {canPlate && <p className="artworks-hint">{PLATE_HELP}</p>}
      <PlugField name={name.trim()} value={plug} onChange={setPlug} />
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim() || !projectId || cardBad}>Add artwork</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function PlaceNameForm({ label, initial = '', busy, onSubmit, onClose }) {
  const [name, setName] = useState(initial);
  return (
    <form className="artworks-edit artworks-edit-inline" aria-label={label} onSubmit={event => {
      event.preventDefault();
      onSubmit(name.trim());
    }}>
      <input autoFocus className="pm-input" aria-label="Place name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim()}>Save</button>
      <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
    </form>
  );
}

// A new place, with its pieces if the owner lists them. All pieces start on one project.
function NewPlaceForm({ projects, defaultProjectId, busy, onSubmit, onClose }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [projectId, setProjectId] = useState(defaultProjectId);
  const { names, problem } = parsePieceNames(text);
  const chosen = projects.some(project => project.id === projectId) ? projectId : '';
  const needsProject = names.length > 0 && !chosen;
  return (
    <form className="artworks-edit artworks-edit-inline" aria-label="New place" onSubmit={event => {
      event.preventDefault();
      onSubmit(name.trim(), names, chosen);
    }}>
      <input autoFocus className="pm-input" aria-label="Place name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <textarea className="pm-input artworks-pieces" aria-label="Pieces, one name per line" placeholder={'Pieces, one name per line'}
        rows={3} value={text} onChange={event => setText(event.target.value)} />
      {names.length > 0 && (
        <select className="pm-input" aria-label="Project for the pieces" value={chosen} onChange={event => setProjectId(event.target.value)}>
          <option value="">Choose a project</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
        </select>
      )}
      {problem && <p className="artworks-hint" role="status">{problem}</p>}
      <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim() || Boolean(problem) || needsProject}>Save</button>
      <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
    </form>
  );
}

export function ArtworksList({ onProjectOpened, startForm = null }) {
  const library = useCloudLibrary();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connectedCardId = isCardLinkConnected(cardLink) ? String(cardLink?.card?.id || cardLink?.readiness?.cardId || '') : '';
  const [editing, setEditing] = useState(false);
  // One open form at a time: { kind: 'place' | 'rename-place' | 'add' | 'artwork', id }
  const [form, setForm] = useState(() => (startForm === 'find' ? { kind: 'find' } : null));
  const [busy, setBusy] = useState('');
  // The place whose "All together" panel is open, if any.
  const [together, setTogether] = useState(null);
  // The place that was just filled from found cards, offered "Try them together".
  const [justMade, setJustMade] = useState(null);
  const openTogether = placeId => { setTogether(placeId); setJustMade(null); };
  const [notice, setNotice] = useState('');
  const [attachId, setAttachId] = useState('');
  const addRequest = useSyncExternalStore(subscribeAddCardRequest, getAddCardRequest, getAddCardRequest);
  const [now] = useState(() => Date.now());

  const signedIn = library.session.status === 'authenticated' && !library.session.mustChangePassword;
  const role = library.session.role;
  const isOwner = signedIn && role === 'owner';
  // A worker may add places and pieces; only an owner changes or removes them.
  const canAdd = signedIn && (role === 'owner' || role === 'worker');
  const isCustomer = role === 'customer';
  const dark = useDarkReports(library, canAdd);
  const { places, artworks, currentArtwork } = library;
  const cards = library.cards || [];
  const projects = library.activeProjects || [];

  const grouped = useMemo(() => places.map(place => ({
    place,
    artworks: artworks
      .filter(artwork => artwork.placeId === place.id)
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
  })), [artworks, places]);

  if (!signedIn) return null;
  const offer = attachOffer({ role, connectedCardId, artworks, places });
  const connectedSeen = seenWhere({ host: cardLink?.host, hostname: cardLink?.card?.hostname, address: cardLink?.card?.address });
  const connectedUnattached = canAdd && Boolean(connectedCardId) && !artworks.some(artwork => artwork.cardId === connectedCardId.toLowerCase());
  const connectedName = String(cardLink?.readiness?.cardNameSupported === true ? cardLink.readiness.cardName || '' : '').trim();
  const hasAny = places.length > 0 || artworks.length > 0;
  if (!hasAny && !canAdd) return null;

  const act = async (key, action, { closeForm = true } = {}) => {
    setBusy(key);
    setNotice('');
    const result = await action();
    setBusy('');
    if (result && result.ok === false) {
      if (result.reason !== 'stale-session') setNotice(errorSentence(result.error, 'That could not be done. Try again.'));
      return result;
    }
    if (closeForm) setForm(null);
    return result;
  };

  const pick = async artwork => {
    setNotice('');
    if (isCustomer) {
      // A customer holds the version the owner sent, to run it and nothing more.
      library.selectArtwork(artwork.id);
      setBusy(`open-${artwork.id}`);
      const opened = await library.openArtworkReadOnly(artwork);
      setBusy('');
      if (opened?.ok) {
        onProjectOpened?.(opened);
        window.location.hash = '#screen=card&section=overview';
      } else if (nothingSentError(opened?.error)) {
        setNotice(NOTHING_SENT_SENTENCE);
      } else if (!['cancelled', 'superseded', 'stale-session'].includes(opened?.reason)) {
        setNotice(opened?.error?.message || 'The artwork could not be opened.');
      }
      return;
    }
    setBusy(`open-${artwork.id}`);
    const result = await library.openProject(artwork.projectId);
    setBusy('');
    if (result?.ok) {
      library.selectArtwork(artwork.id);
      onProjectOpened?.(result);
    } else if (!['cancelled', 'superseded'].includes(result?.reason)) {
      setNotice(result?.error?.message || 'The artwork could not be opened.');
    }
  };

  const saveArtwork = async (artwork, siblings, edit) => {
    const changes = {};
    if (edit.name !== artwork.name) changes.name = edit.name;
    if (edit.projectId !== artwork.projectId) changes.projectId = edit.projectId;
    if (edit.cardId !== artwork.cardId) changes.cardId = edit.cardId;
    if (edit.registryCode !== (artwork.registryCode ?? null)) changes.registryCode = edit.registryCode;
    if (edit.plugNote !== (artwork.plugNote ?? null)) changes.plugNote = edit.plugNote;
    if (edit.placeId !== artwork.placeId) {
      changes.placeId = edit.placeId;
      // Moving to another place puts the artwork last there.
      changes.position = Math.min(artworks.filter(item => item.placeId === edit.placeId).length, 999);
    }
    const result = await act(`edit-${artwork.id}`, async () => {
      if (Object.keys(changes).length) {
        const first = await library.updateArtwork(artwork.id, changes);
        if (!first.ok) return first;
      }
      if (edit.index !== null) {
        // Number the whole place again so the order is exact, not tied.
        const order = siblings.filter(item => item.id !== artwork.id);
        order.splice(edit.index, 0, artwork);
        for (let i = 0; i < order.length; i += 1) {
          const wanted = order[i].position;
          if (wanted === i) continue;
          const moved = await library.updateArtwork(order[i].id, { position: i });
          if (!moved.ok) return moved;
        }
      }
      return { ok: true };
    });
    return result;
  };

  // Send the project's latest version without being near the card. The online
  // copy is already saved: an open artwork project is saved first so the
  // version named is the one on screen.
  const sendVersion = async (artwork, version) => {
    setBusy(`send-${artwork.id}`);
    setNotice('');
    let revision = version;
    if (library.activeRemoteProject?.id === artwork.projectId) {
      const settled = await library.settleOnlineSave({ expectedRemoteId: artwork.projectId, marker: null });
      if (settled.ok) revision = settled.project?.revision ?? version;
      else {
        setBusy('');
        setNotice('The latest changes are not saved online yet. Try again in a moment.');
        return;
      }
    }
    const result = await library.publishArtwork(artwork.id, revision);
    setBusy('');
    if (!result.ok && result.reason !== 'stale-session') {
      setNotice(errorSentence(result.error, 'The version could not be sent. Try again.'));
    }
  };

  // Make a place, then its pieces in order. If a piece is refused, keep what was
  // made, say which piece, and read the list again.
  const makePlace = async (name, pieces, projectId) => {
    if (!pieces.length) return act('new-place', () => library.createPlace(name));
    setBusy('new-place');
    setNotice('');
    const made = await library.createPlace(name);
    if (!made.ok) {
      setBusy('');
      if (made.reason !== 'stale-session') setNotice(errorSentence(made.error, 'That could not be done. Try again.'));
      return;
    }
    const placeId = made.value?.id;
    await finishPieces(placeId, projectId, pieces.map((piece, index) => ({ name: piece, position: index })));
  };

  // Make pieces in order. If one is refused, keep what was made, say which piece,
  // and read the list again.
  const finishPieces = async (placeId, projectId, pieces) => {
    const made = await createPiecesInOrder(library, { placeId, projectId, pieces });
    setBusy('');
    setForm(null);
    if (made.ok) return true;
    await library.refreshArtworks();
    if (made.result.reason !== 'stale-session') {
      setNotice(`${made.failed} was not made. ${errorSentence(made.result.error, 'Try again.')}`);
    }
    return false;
  };

  // Pieces from cards found on the Wi-Fi, or the one connected card: into an
  // existing place, or into a new one made first.
  const makeFromCards = async ({ placeId, placeName, projectId, pieces }) => {
    setBusy('found');
    setNotice('');
    let into = placeId;
    if (!into) {
      const made = await library.createPlace(placeName);
      if (!made.ok) {
        setBusy('');
        if (made.reason !== 'stale-session') setNotice(errorSentence(made.error, 'That could not be done. Try again.'));
        return;
      }
      into = made.value?.id;
    }
    const ok = await finishPieces(into, projectId, pieces);
    if (ok) { clearAddCardRequest(); setJustMade(into); }
  };

  const attachCard = async () => {
    const offer = attachOffer({ role, connectedCardId, artworks, places });
    if (!offer || !attachId) return;
    // Where the card is reached right now goes with it, so All together can find the piece from any browser.
    const result = await act('attach', () => library.updateArtwork(attachId, { cardId: offer.cardId, ...connectedSeen }), { closeForm: false });
    if (result?.ok) setAttachId('');
  };

  // A person pressed refresh: read the list from the website once.
  const checkForVersions = async () => {
    setBusy('check');
    setNotice('');
    const result = await library.refreshArtworks();
    setBusy('');
    if (!result?.ok && result?.reason !== 'stale-session') setNotice(CHECK_OFFLINE_SENTENCE);
  };

  const removeArtwork = artwork => {
    if (!window.confirm(`Remove ${artwork.name}? Its project and card are not changed.`)) return;
    void act(`remove-${artwork.id}`, () => library.deleteArtwork(artwork.id));
  };

  const removePlace = place => {
    if (!window.confirm(`Remove the place ${place.name}?`)) return;
    void act(`remove-place-${place.id}`, () => library.deletePlace(place.id));
  };

  return (
    <section className="artworks-list" data-testid="artworks-list" aria-label="Artworks">
      <div className="artworks-head">
        <h3>Artworks</h3>
        {isOwner && hasAny && (
          <button type="button" className="btn ghost-sm" aria-pressed={editing} onClick={() => { setEditing(value => !value); setForm(null); }}>
            {editing ? 'Done' : 'Edit'}
          </button>
        )}
        {canAdd && (!hasAny || editing || !isOwner) && form?.kind !== 'place' && (
          <button type="button" className="btn ghost-sm" onClick={() => setForm({ kind: 'place' })}>New place</button>
        )}
        {canAdd && (!hasAny || editing || !isOwner) && form?.kind !== 'find' && (
          <button type="button" className="btn ghost-sm" onClick={() => setForm({ kind: 'find' })}>Find cards on this Wi-Fi</button>
        )}
      </div>
      <DarkReports reports={dark.reports} problem={dark.problem} onAnswer={dark.answer} />
      {form?.kind === 'find' && (
        <FindCards places={places} artworks={artworks} projects={projects} accountCards={cards}
          defaultProjectId={library.activeRemoteProject?.id || projects[0]?.id || ''}
          busy={busy === 'found'} onClose={() => setForm(null)} onMake={makeFromCards} />
      )}
      {canAdd && addRequest && connectedUnattached && addRequest.cardId === connectedCardId.toLowerCase() && (
        <AddCardForm request={addRequest} places={places} artworks={artworks} projects={projects}
          defaultProjectId={library.activeRemoteProject?.id || projects[0]?.id || ''}
          busy={busy === 'found'} onClose={clearAddCardRequest}
          onAdd={({ placeId, placeName, projectId, piece }) => makeFromCards({ placeId, placeName, projectId, pieces: [piece] })} />
      )}
      {connectedUnattached && !offer && !addRequest && (
        <div className="artworks-edit artworks-edit-inline" data-testid="attach-card">
          <span className="artworks-hint">The connected card is not one of your pieces yet.</span>
          <button type="button" className="btn primary ghost-sm" onClick={() => requestAddCard({ cardId: connectedCardId.toLowerCase(), name: connectedName, ...connectedSeen })}>
            New piece for this card
          </button>
        </div>
      )}
      {offer && (
        <div className="artworks-edit artworks-edit-inline" data-testid="attach-card">
          <span className="artworks-hint">The connected card is not one of your pieces yet.</span>
          <select className="pm-input" aria-label="Artwork for the connected card" value={attachId} onChange={event => setAttachId(event.target.value)}>
            <option value="">Choose an artwork</option>
            {offer.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
          <button type="button" className="btn primary ghost-sm" disabled={!attachId || busy === 'attach'} onClick={() => void attachCard()}>Attach</button>
          {!addRequest && (
            <button type="button" className="btn ghost-sm" onClick={() => requestAddCard({ cardId: offer.cardId, name: connectedName, ...connectedSeen })}>New piece for this card</button>
          )}
        </div>
      )}
      {form?.kind === 'place' && (
        <NewPlaceForm projects={projects} busy={busy === 'new-place'} onClose={() => setForm(null)}
          defaultProjectId={library.activeRemoteProject?.id || projects[0]?.id || ''}
          onSubmit={makePlace} />
      )}
      {grouped.map(({ place, artworks: inPlace }) => (
        <div className="artworks-place" key={place.id} data-testid="artworks-place">
          {form?.kind === 'rename-place' && form.id === place.id ? (
            <PlaceNameForm label={`Rename ${place.name}`} initial={place.name} busy={busy === `rename-${place.id}`}
              onClose={() => setForm(null)}
              onSubmit={name => act(`rename-${place.id}`, () => library.renamePlace(place.id, name))} />
          ) : (
            <div className="artworks-place-head">
              <strong>{place.name}</strong>
              {inPlace.filter(artwork => artwork.cardId).length >= (isCustomer ? 1 : 2) && (
                <button type="button" className="btn ghost-sm artworks-icon" aria-label="All together" title="All together"
                  onClick={() => openTogether(place.id)}>
                  <IconTogether size={14} />
                </button>
              )}
              <button type="button" className="btn ghost-sm artworks-icon" aria-label="Check for new versions"
                title="Check for new versions" disabled={busy === 'check'} onClick={() => void checkForVersions()}>
                <IconRefresh size={14} />
              </button>
              {isOwner && editing && (
                <span className="artworks-place-actions">
                  <button type="button" className="btn ghost-sm" onClick={() => setForm({ kind: 'add', id: place.id })}>Add artwork</button>
                  <button type="button" className="btn ghost-sm" aria-label={`Rename ${place.name}`} onClick={() => setForm({ kind: 'rename-place', id: place.id })}>Rename</button>
                  {inPlace.length === 0 && (
                    <button type="button" className="btn ghost-sm danger" aria-label={`Remove ${place.name}`} onClick={() => removePlace(place)}>Remove</button>
                  )}
                </span>
              )}
            </div>
          )}
          {justMade === place.id && inPlace.filter(artwork => artwork.cardId).length >= 2 && (
            <div className="artworks-together-line" data-testid="try-together">
              <span>{place.name} has {inPlace.filter(artwork => artwork.cardId).length} pieces.</span>
              <button type="button" className="btn primary ghost-sm" onClick={() => openTogether(place.id)}>Try them together</button>
              <button type="button" className="btn ghost-sm" onClick={() => setJustMade(null)}>Dismiss</button>
            </div>
          )}
          {form?.kind === 'add' && form.id === place.id && (
            <AddArtwork search={library.searchPlates} canPlate={isOwner} place={place} count={inPlace.length} cards={cards} projects={projects}
              busy={busy === 'add'} onClose={() => setForm(null)}
              onAdd={artwork => act('add', () => library.createArtwork(artwork))} />
          )}
          {inPlace.map(artwork => {
            const current = currentArtwork?.id === artwork.id;
            const editingThis = form?.kind === 'artwork' && form.id === artwork.id;
            // The open project's own revision is newer than the list's until it is refreshed.
            const openHere = library.activeRemoteProject?.id === artwork.projectId ? library.activeRemoteProject.revision : null;
            const send = sendActionFor(
              openHere > (artwork.latestRevision || 0) ? { ...artwork, latestRevision: openHere } : artwork,
              { role, connectedCardId },
            );
            return (
              <div className={`artworks-row${current ? ' is-current' : ''}`} key={artwork.id} data-testid="artwork-row">
                <button type="button" className="artworks-pick" aria-current={current ? 'true' : undefined}
                  disabled={busy === `open-${artwork.id}`} onClick={() => void pick(artwork)}>
                  <strong>{artwork.name}</strong>
                  <span data-testid="artwork-status">{artworkStatus(artwork, now)}</span>
                  {dark.reports?.some(report => report.artworkId === artwork.id) && <span className="artworks-told" data-testid="artwork-told">Told you it’s dark</span>}
                  {artwork.registryCode && <span data-testid="artwork-plate">{artwork.registryCode}</span>}
                  {current && <em className="artworks-current">Current</em>}
                </button>
                {send && (
                  <button type="button" className="btn ghost-sm" data-testid="artwork-send"
                    disabled={busy === `send-${artwork.id}`} onClick={() => void sendVersion(artwork, send.version)}>{send.label}</button>
                )}
                {isOwner && editing && !editingThis && (
                  <button type="button" className="btn ghost-sm" aria-label={`Edit ${artwork.name}`}
                    title={cardLabel(artwork.cardId, cards)} onClick={() => setForm({ kind: 'artwork', id: artwork.id })}>Edit</button>
                )}
                {editingThis && (
                  <ArtworkEditor search={library.searchPlates} artwork={artwork} siblings={inPlace} places={places} cards={cards} projects={projects}
                    busy={busy === `edit-${artwork.id}`} onClose={() => setForm(null)}
                    onSave={edit => saveArtwork(artwork, inPlace, edit)} onRemove={() => removeArtwork(artwork)} />
                )}
              </div>
            );
          })}
        </div>
      ))}
      {notice && <p className="cloud-library-notice" role="alert">{notice}</p>}
      {together && (() => {
        const place = places.find(item => item.id === together);
        const inPlace = grouped.find(group => group.place.id === together)?.artworks.filter(artwork => artwork.cardId) || [];
        return place ? (
          <PlacePanel place={place} artworks={inPlace} cards={cards}
            connected={connectedCardId ? { cardId: connectedCardId, host: cardLink?.host || '' } : null}
            scenes={signedIn ? {
              list: library.listPlaceScenes, create: library.createPlaceScene, update: library.updatePlaceScene, remove: library.deletePlaceScene,
            } : null}
            canEditScenes={signedIn && (role === 'owner' || role === 'worker')}
            onRemember={signedIn ? library.reportArtwork : null}
            onClose={() => setTogether(null)} />
        ) : null;
      })()}
    </section>
  );
}
