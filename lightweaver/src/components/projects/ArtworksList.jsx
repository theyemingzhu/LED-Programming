import { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { IconRefresh, IconTogether } from '../card/CardIcons.jsx';
import { DailyCheck } from '../pieces/DailyCheck.jsx';
import { cardSoftwareToSend, customerCheckLine, dailyCheckRowLine, softwareQuestion } from '../../lib/dailyCheckWords.js';
import { DarkReports, DarkReportsButton, useDarkReports } from './DarkReports.jsx';
import { HandoffCard } from './HandoffCard.jsx';
import { PlacePanel } from './PlacePanel.jsx';
import { clearPlaceTogetherRequest, getPlaceTogetherRequest, subscribePlaceTogetherRequest } from '../../lib/placeTogetherRequest.js';
import { usePlaceLinks } from './usePlaceLinks.js';
import { placeMembers } from '../../lib/placeSet.js';
import { PLATE_HELP, PlatePicker } from './PlatePicker.jsx';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { artworkStatus } from '../../lib/artworkStatus.js';
import { canManageStudio } from '../../lib/studioAccess.js';
import { onlineProjectLabels } from '../../lib/onlineProjectLabels.js';
import { PLUG_NOTE_MAX } from '../../lib/darkPiece.js';
import { attachOffer, normalizeCardId, parsePieceNames, seenWhere } from '../../lib/artworkSetup.js';
import { clearAddCardRequest, getAddCardRequest, requestAddCard, subscribeAddCardRequest } from '../../lib/artworkAddRequest.js';
import { AddCardForm, FindCards } from './FindCards.jsx';
import { createPiecesInOrder } from './createPieces.js';
import { usePieceProjects } from './PieceProjects.jsx';
import { useOpenArtwork } from './useOpenArtwork.js';
import { CHECK_OFFLINE_SENTENCE } from '../../lib/versionCheck.js';
import { NOTHING_SENT_SENTENCE, nothingSentError, sendActionFor } from '../../lib/artworkSend.js';
import { PRIVATE_LINK_WARNING } from '../../lib/artworkPlayerLink.js';
import { pieceCheckGroups, printedDetail } from '../../lib/pieceChecks.js';
import { readProjectSummary } from '../../lib/projectSummary.js';
import { cardIdAtHand, getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { PieceBar, PiecePicture } from '../pieces/PieceProgress.jsx';
import { usePieceChecks } from '../pieces/usePieceChecks.js';
import { usePrivateLink } from '../pieces/usePrivateLink.js';
import { wallPlaceFromHash, withWall, withoutWall } from '../../lib/homeRoute.js';
import { createStudioRouteStore } from '../../lib/studioRoute.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';

// One place is open at a time, so its list of linked pieces is read when it opens.
const NO_PLACES = [];
// A place as one wall, full screen. Web app only.
const WallView = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./WallView.jsx'));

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
  return cardDisplayName(cardId, undefined, { accountName: known?.name || '' });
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
        {value && !known && !typing && <option value={value}>{cardLabel(value, cards)}</option>}
        {cards.map(card => <option key={card.cardId} value={card.cardId}>{cardLabel(card.cardId, cards)}</option>)}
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
function PrivateLinkRow({ artwork, cards, placeName, onPrinted }) {
  const library = useCloudLibrary();
  const field = useRef(null);
  const role = library.session.role;
  const allowed = role === 'owner' || role === 'worker';
  const { link, fresh, busy, message, setMessage, make, turnOff, openCard, card, closeCard } = usePrivateLink({ library, artwork, cards, allowed });
  if (!allowed) return null;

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
        <button type="button" className="btn ghost-sm" disabled={busy || link === undefined} onClick={() => void openCard()}>Handoff card</button>
      </div>
      {message && <p className="artworks-hint" role="status">{message}</p>}
      {card && <HandoffCard artwork={artwork} placeName={placeName} link={card.link} reprint={card.reprint} onPrinted={onPrinted} onClose={closeCard} />}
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

function ArtworkEditor({ library, release, onPrinted, search, canPlate, artwork, siblings, places, cards, projects, busy, onSave, onRemove, onClose }) {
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
        {projects.map(project => <option key={project.id} value={project.id}>{project.label}</option>)}
      </select>
      <CardSelect label="Card" value={cardId} cards={cards} onChange={setCardId} onProblem={setCardBad} />
      {cardId && <p className="artworks-hint">Linking a card does not copy the design from it.</p>}
      {canPlate && <PlatePicker label="Plate code" value={plate} onChange={setPlate} search={search} />}
      {canPlate && <p className="artworks-hint">{PLATE_HELP}</p>}
      <PlugField name={artwork.name} value={plug} onChange={setPlug} />
      <PrivateLinkRow artwork={artwork} cards={cards} placeName={places.find(place => place.id === artwork.placeId)?.name || ''} onPrinted={onPrinted} />
      <DailyCheck library={library} artwork={artwork} release={release} />
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim() || cardBad}>Save</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
        {(canPlate || !artwork.registryCode) && <button type="button" className="btn ghost-sm danger" disabled={busy} onClick={onRemove}>Remove</button>}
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
        {projects.map(project => <option key={project.id} value={project.id}>{project.label}</option>)}
      </select>
      <CardSelect label="New artwork card" value={cardId} cards={cards} onChange={setCardId} onProblem={setCardBad} />
      {cardId && <p className="artworks-hint">Linking a card does not copy the design from it.</p>}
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
function NewPlaceForm({ projects, busy, onSubmit, onClose }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const { names, problem } = parsePieceNames(text);
  const plan = usePieceProjects(problem ? [] : names.map((piece, position) => ({ name: piece, position })), projects);
  const ready = !busy && Boolean(name.trim()) && !problem && plan.ready;
  return (
    <form className="artworks-edit artworks-edit-inline" aria-label="New place" onSubmit={event => {
      event.preventDefault();
      if (ready) onSubmit(name.trim(), plan.assigned);
    }}>
      <input autoFocus className="pm-input" aria-label="Place name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <textarea className="pm-input artworks-pieces" aria-label="Pieces, one name per line" placeholder={'Pieces, one name per line'}
        rows={3} value={text} onChange={event => setText(event.target.value)} />
      {plan.fields}
      {problem && <p className="artworks-hint" role="status">{problem}</p>}
      <button type="submit" className="btn primary ghost-sm" disabled={!ready}>Save</button>
      <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
    </form>
  );
}

export function ArtworksList({ onProjectOpened, onOpenPiece = null, firmwareRelease = null, startForm = null }) {
  const library = useCloudLibrary();
  const openArtwork = useOpenArtwork(library);
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connectedCardId = isCardLinkConnected(cardLink) ? String(cardLink?.card?.id || cardLink?.readiness?.cardId || '') : '';
  // A blank card can be given to a piece too, so a lost card has a replacement.
  const attachableCardId = cardIdAtHand(cardLink);
  const [editing, setEditing] = useState(false);
  // One open form at a time: { kind: 'place' | 'rename-place' | 'add' | 'artwork', id }
  const [form, setForm] = useState(() => (startForm === 'find' ? { kind: 'find' } : null));
  const [busy, setBusy] = useState('');
  // The place whose "All together" panel is open, if any.
  const [together, setTogether] = useState(null);
  // The place that was just filled from found cards, offered "Try them together".
  const [justMade, setJustMade] = useState(null);
  // The wall of a place is in the address (`wall=<place id>`), so Back closes it.
  const routeStore = useMemo(() => createStudioRouteStore(window), []);
  const wallHash = useSyncExternalStore(routeStore.subscribe, routeStore.read, () => '');
  const wallPushed = useRef(false);
  const openWall = placeId => { wallPushed.current = routeStore.push(withWall(routeStore.read(), placeId)); };
  const closeWall = () => {
    // Closing lands on the same place's All together panel.
    setTogether(wallPlaceFromHash(routeStore.read()) || together);
    if (wallPushed.current) { wallPushed.current = false; window.history.back(); } else routeStore.replace(withoutWall(routeStore.read()));
  };
  const openTogether = placeId => { setTogether(placeId); setJustMade(null); };
  // "Play them together" after setting up cards asks for one place's panel.
  const wantedTogether = useSyncExternalStore(subscribePlaceTogetherRequest, getPlaceTogetherRequest, getPlaceTogetherRequest);
  useEffect(() => {
    if (!wantedTogether) return;
    setTogether(wantedTogether);
    clearPlaceTogetherRequest();
  }, [wantedTogether]);
  const [notice, setNotice] = useState('');
  const noticeRef = useRef(null);
  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [notice]);
  const [attachId, setAttachId] = useState('');
  const addRequest = useSyncExternalStore(subscribeAddCardRequest, getAddCardRequest, getAddCardRequest);
  const [now] = useState(() => Date.now());

  const signedIn = library.session.status === 'authenticated' && !library.session.mustChangePassword;
  const role = library.session.role;
  const isOwner = signedIn && role === 'owner';
  const canManage = signedIn && canManageStudio(library.session);
  const canAdd = signedIn && (role === 'owner' || role === 'worker');
  const isCustomer = role === 'customer';
  const wallId = canAdd && WallView ? wallPlaceFromHash(wallHash) : '';
  const links = usePlaceLinks(library, NO_PLACES, signedIn ? wallId || together || '' : '');
  // Build, test and hand over: the maker's own view of each piece.
  const { checks, record } = usePieceChecks(library, canAdd);
  const dark = useDarkReports(library, canAdd);
  const reportsRef = useRef(null);
  const { places, artworks, currentArtwork } = library;
  const cards = library.cards || [];
  const projects = useMemo(() => {
    const active = library.activeProjects || [];
    const labels = onlineProjectLabels([...active, ...(library.archivedProjects || [])]);
    return active.map(project => ({ ...project, label: labels.get(project.id) }));
  }, [library.activeProjects, library.archivedProjects]);

  const grouped = useMemo(() => places.map(place => ({
    place,
    artworks: artworks
      .filter(artwork => artwork.placeId === place.id)
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
  })), [artworks, places]);

  if (!signedIn) return null;
  const offer = attachOffer({ canManage, connectedCardId: attachableCardId, artworks, places });
  const connectedSeen = seenWhere({ host: cardLink?.host, hostname: cardLink?.card?.hostname, address: cardLink?.card?.address });
  const connectedUnattached = canAdd && Boolean(attachableCardId) && !artworks.some(artwork => artwork.cardId === attachableCardId.toLowerCase());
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
    const result = await openArtwork(artwork);
    setBusy('');
    if (result?.ok) {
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
      setNotice(errorSentence(result.error, 'The version could not be sent online. Try again.'));
    }
  };

  const sendSoftware = (artwork, build) => {
    if (!window.confirm(softwareQuestion(artwork.name, build))) return;
    void act(`software-${artwork.id}`, () => library.sendCardSoftware(artwork.id, build), { closeForm: false });
  };

  // Make a place, then its pieces in order. If a piece is refused, keep what was
  // made, say which piece, and read the list again.
  const makePlace = async (name, pieces) => {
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
    await finishPieces(placeId, pieces);
  };

  // Make pieces in order. If one is refused, keep what was made, say which piece,
  // and read the list again.
  const finishPieces = async (placeId, pieces) => {
    const made = await createPiecesInOrder(library, { placeId, pieces });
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
  const makeFromCards = async ({ placeId, placeName, pieces }) => {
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
    const ok = await finishPieces(into, pieces);
    if (ok) { clearAddCardRequest(); setJustMade(into); }
  };

  const attachCard = async () => {
    const offer = attachOffer({ canManage, connectedCardId: attachableCardId, artworks, places });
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
        {canAdd && <DarkReportsButton reports={dark.reports} problem={dark.problem} panelRef={reportsRef} />}
        {canManage && hasAny && (
          <button type="button" className="btn ghost-sm" aria-pressed={editing} onClick={() => { setEditing(value => !value); setForm(null); }}>
            {editing ? 'Done' : 'Edit'}
          </button>
        )}
        {canAdd && (!hasAny || editing || !canManage) && form?.kind !== 'place' && (
          <button type="button" className="btn ghost-sm" onClick={() => setForm({ kind: 'place' })}>New place</button>
        )}
        {canAdd && (!hasAny || editing || !canManage) && form?.kind !== 'find' && (
          <button type="button" className="btn ghost-sm" onClick={() => setForm({ kind: 'find' })}>Find cards on this Wi-Fi</button>
        )}
      </div>
      {form?.kind === 'find' && (
        <FindCards places={places} artworks={artworks} projects={projects} accountCards={cards}
          busy={busy === 'found'} onClose={() => setForm(null)} onMake={makeFromCards} />
      )}
      {canAdd && addRequest && connectedUnattached && addRequest.cardId === attachableCardId.toLowerCase() && (
        <AddCardForm request={addRequest} places={places} artworks={artworks} projects={projects}
          busy={busy === 'found'} onClose={clearAddCardRequest}
          onAdd={({ placeId, placeName, projectId, piece }) => makeFromCards({ placeId, placeName, pieces: [{ ...piece, projectId }] })} />
      )}
      {connectedUnattached && !offer && !addRequest && (
        <div className="artworks-edit artworks-edit-inline" data-testid="attach-card">
          <span className="artworks-hint">The connected card is not one of your pieces yet.</span>
          <button type="button" className="btn primary ghost-sm" onClick={() => requestAddCard({ cardId: attachableCardId.toLowerCase(), name: connectedName, ...connectedSeen })}>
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
          <button type="button" className="btn primary ghost-sm" disabled={!attachId || busy === 'attach'} onClick={() => void attachCard()}>{offer.options.find(option => option.id === attachId)?.replaces ? 'Replace card' : 'Attach'}</button>
          {!addRequest && (
            <button type="button" className="btn ghost-sm" onClick={() => requestAddCard({ cardId: offer.cardId, name: connectedName, ...connectedSeen })}>New piece for this card</button>
          )}
        </div>
      )}
      {form?.kind === 'place' && (
        <NewPlaceForm projects={projects} busy={busy === 'new-place'} onClose={() => setForm(null)}
          onSubmit={makePlace} />
      )}
      {canAdd && !hasAny && !form && (
        <div className="home-empty" data-testid="artworks-empty">
          <p>No artworks yet. Make a place first, such as a home or a gallery, then add the pieces that hang there.</p>
        </div>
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
              {canManage && editing && (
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
          <div className={canAdd ? 'artworks-cards' : undefined}>
          {inPlace.map(artwork => {
            const current = currentArtwork?.id === artwork.id && (isCustomer || (
              (!attachableCardId || attachableCardId === artwork.cardId)
              && (!library.activeRemoteProject?.id || library.activeRemoteProject.id === artwork.projectId)
            ));
            const editingThis = form?.kind === 'artwork' && form.id === artwork.id;
            // The open project's own revision is newer than the list's until it is refreshed.
            const openHere = library.activeRemoteProject?.id === artwork.projectId ? library.activeRemoteProject.revision : null;
            const assigned = projects.find(project => project.id === artwork.projectId);
            const send = sendActionFor(
              openHere > (artwork.latestRevision || 0) ? { ...artwork, latestRevision: openHere } : artwork,
              { role, connectedCardId, projectTitle: assigned?.title || assigned?.name },
            );
            const summary = readProjectSummary(assigned?.summary);
            const title = assigned?.label || artwork.projectTitle;
            const groups = canAdd && onOpenPiece && checks
              ? pieceCheckGroups({ artwork, summary, checks, release: firmwareRelease, now }) : null;
            const nightly = canAdd
              ? dailyCheckRowLine(artwork.dailyCheck, { published: artwork.publishedRevision, now, preparing: library.preparingArtwork === artwork.id })
              : customerCheckLine(artwork.dailyCheck);
            const software = isOwner ? cardSoftwareToSend(artwork.dailyCheck, firmwareRelease) : 0;
            return (
              <div className={`artworks-row${canAdd ? ' is-card' : ''}${editingThis ? ' is-editing' : ''}${current ? ' is-current' : ''}`} key={artwork.id} data-testid="artwork-row">
                <button type="button" className="artworks-pick" aria-current={current ? 'true' : undefined}
                  disabled={busy.startsWith('open-')} onClick={() => void pick(artwork)}>
                  {canAdd && <PiecePicture summary={summary} />}
                  <strong>{artwork.name}</strong>
                  {canAdd && title && title !== artwork.name && <span>Uses {title}</span>}
                  <span data-testid="artwork-status">{artworkStatus(artwork, now)}</span>
                  {nightly && <span data-testid="artwork-daily">{nightly}</span>}
                  {canAdd && dark.reports?.some(report => report.artworkId === artwork.id) && <span className="artworks-told" data-testid="artwork-told">Told you it’s dark</span>}
                  {artwork.registryCode && <span data-testid="artwork-plate">{artwork.registryCode}</span>}
                  {current && <em className="artworks-current">Current</em>}
                </button>
                {groups && <PieceBar groups={groups} onOpen={() => onOpenPiece(artwork.id)} />}
                {send && (
                  <button type="button" className="btn ghost-sm artwork-send" data-testid="artwork-send"
                    title="Make this version available online. This leaves the card unchanged."
                    disabled={busy === `send-${artwork.id}`} onClick={() => void sendVersion(artwork, send.version)}>{send.label}</button>
                )}
                {software > 0 && (
                  <button type="button" className="btn ghost-sm" data-testid="artwork-send-software"
                    disabled={busy === `software-${artwork.id}`} onClick={() => sendSoftware(artwork, software)}>Send card software {software}</button>
                )}
                {canManage && editing && !editingThis && (
                  <button type="button" className="btn ghost-sm" aria-label={`Edit ${artwork.name}`}
                    title={cardLabel(artwork.cardId, cards)} onClick={() => setForm({ kind: 'artwork', id: artwork.id })}>Edit</button>
                )}
                {canManage && editingThis && (
                  <ArtworkEditor library={library} release={firmwareRelease} canPlate={isOwner} onPrinted={() => void record(artwork.id, 'card', true, printedDetail(artwork))} search={library.searchPlates} artwork={artwork} siblings={inPlace} places={places} cards={cards} projects={projects}
                    busy={busy === `edit-${artwork.id}`} onClose={() => setForm(null)}
                    onSave={edit => saveArtwork(artwork, inPlace, edit)} onRemove={() => removeArtwork(artwork)} />
                )}
              </div>
            );
          })}
          </div>
        </div>
      ))}
      {notice && <p ref={noticeRef} className="cloud-library-notice" role="alert">{notice}</p>}
      {canAdd && <DarkReports panelRef={reportsRef} reports={dark.reports} problem={dark.problem} onAnswer={dark.answer} />}
      {(together || wallId) && (() => {
        const place = places.find(item => item.id === (wallId || together));
        const inPlace = grouped.find(group => group.place.id === place?.id)?.artworks.filter(artwork => artwork.cardId) || [];
        const link = links.linkOf(place?.id);
        if (!place || (signedIn && !link)) return null;
        const { linked } = placeMembers(inPlace, link);
        const session = {
          place, artworks: inPlace, cards,
          connected: connectedCardId ? { cardId: connectedCardId, host: cardLink?.host || '' } : null,
          onRemember: signedIn ? library.reportArtwork : null,
          readProject: signedIn ? library.readArtworkProject : null,
          memory: signedIn ? links.memoryOf(place.id) : null,
        };
        // One of the two at a time, so a place is never talked to twice.
        if (wallId && linked.length) {
          return (
            <Suspense fallback={null}>
              <WallView {...session} artworks={linked} onClose={closeWall}
                onOrder={link?.linked ? ids => links.save(place.id, ids) : null}
                lightsOf={artwork => readProjectSummary(projects.find(project => project.id === artwork.projectId)?.summary)?.leds ?? null}
                onMove={isOwner ? (id, position) => library.updateArtwork(id, { position }) : null} />
            </Suspense>
          );
        }
        // Also what the wall's address opens when every piece of the place is on its own.
        return (
          <PlacePanel {...session}
            scenes={signedIn ? {
              list: library.listPlaceScenes, create: library.createPlaceScene, update: library.updatePlaceScene, remove: library.deletePlaceScene,
            } : null}
            canEditScenes={signedIn && (role === 'owner' || role === 'worker')}
            onOpenWall={canAdd && WallView ? () => openWall(place.id) : null}
            link={link} onSaveLink={signedIn ? ids => links.save(place.id, ids) : null}
            onClose={() => { setTogether(null); if (wallId) routeStore.replace(withoutWall(routeStore.read())); }} />
        );
      })()}
    </section>
  );
}
