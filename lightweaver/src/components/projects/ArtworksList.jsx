import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { IconRefresh, IconTogether } from '../card/CardIcons.jsx';
import { HandoffCard } from './HandoffCard.jsx';
import { PlacePanel } from './PlacePanel.jsx';
import { PLATE_HELP, PlatePicker } from './PlatePicker.jsx';
import { artworkStatus } from '../../lib/artworkStatus.js';
import { CHECK_OFFLINE_SENTENCE } from '../../lib/versionCheck.js';
import { NOTHING_SENT_SENTENCE, nothingSentError, sendActionFor } from '../../lib/artworkSend.js';
import { PRIVATE_LINK_WARNING, artworkPlayerLink } from '../../lib/artworkPlayerLink.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';

// Plain sentences for the two refusals an owner can meet here.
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

function CardSelect({ id, label, value, cards, onChange }) {
  const known = cards.some(card => card.cardId === value);
  return (
    <select id={id} className="pm-input" aria-label={label} value={value || ''} onChange={event => onChange(event.target.value || null)}>
      <option value="">No card</option>
      {value && !known && <option value={value}>{value}</option>}
      {cards.map(card => <option key={card.cardId} value={card.cardId}>{card.name || card.cardId}</option>)}
    </select>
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
  const openCard = async () => {
    if (fresh) { setCard(true); return; }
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
      {card && fresh && <HandoffCard artwork={artwork} placeName={placeName} link={fresh} onClose={() => setCard(false)} />}
    </div>
  );
}

function ArtworkEditor({ search, artwork, siblings, places, cards, projects, busy, onSave, onRemove, onClose }) {
  const [name, setName] = useState(artwork.name);
  const [placeId, setPlaceId] = useState(artwork.placeId);
  const [index, setIndex] = useState(Math.max(0, siblings.findIndex(item => item.id === artwork.id)));
  const [cardId, setCardId] = useState(artwork.cardId);
  const [projectId, setProjectId] = useState(artwork.projectId);
  const [plate, setPlate] = useState(artwork.registryCode || '');
  const samePlace = placeId === artwork.placeId;
  const count = samePlace ? siblings.length : 0;
  return (
    <form className="artworks-edit" aria-label={`Edit ${artwork.name}`} onSubmit={event => {
      event.preventDefault();
      onSave({ name: name.trim(), placeId, index: samePlace ? index : null, cardId, projectId, registryCode: plate || null });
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
      <CardSelect label="Card" value={cardId} cards={cards} onChange={setCardId} />
      <PlatePicker label="Plate code" value={plate} onChange={setPlate} search={search} />
      <p className="artworks-hint">{PLATE_HELP}</p>
      <PrivateLinkRow artwork={artwork} cards={cards} placeName={places.find(place => place.id === artwork.placeId)?.name || ''} />
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim()}>Save</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Cancel</button>
        <button type="button" className="btn ghost-sm danger" disabled={busy} onClick={onRemove}>Remove</button>
      </div>
    </form>
  );
}

function AddArtwork({ search, place, count, cards, projects, busy, onAdd, onClose }) {
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [cardId, setCardId] = useState(null);
  const [plate, setPlate] = useState('');
  return (
    <form className="artworks-edit" aria-label={`Add artwork to ${place.name}`} onSubmit={event => {
      event.preventDefault();
      onAdd({
        name: name.trim(), placeId: place.id, projectId, cardId, position: Math.min(count, 999),
        ...(plate ? { registryCode: plate } : {}),
      });
    }}>
      <input className="pm-input" aria-label="New artwork name" placeholder="Artwork name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <select className="pm-input" aria-label="New artwork project" value={projectId} onChange={event => setProjectId(event.target.value)}>
        <option value="">Choose a project</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select>
      <CardSelect label="New artwork card" value={cardId} cards={cards} onChange={setCardId} />
      <PlatePicker label="New artwork plate code" value={plate} onChange={setPlate} search={search} />
      <p className="artworks-hint">{PLATE_HELP}</p>
      <div className="artworks-edit-actions">
        <button type="submit" className="btn primary ghost-sm" disabled={busy || !name.trim() || !projectId}>Add artwork</button>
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

export function ArtworksList({ onProjectOpened }) {
  const library = useCloudLibrary();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connectedCardId = isCardLinkConnected(cardLink) ? String(cardLink?.card?.id || cardLink?.readiness?.cardId || '') : '';
  const [editing, setEditing] = useState(false);
  // One open form at a time: { kind: 'place' | 'rename-place' | 'add' | 'artwork', id }
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState('');
  // The place whose "All together" panel is open, if any.
  const [together, setTogether] = useState(null);
  const [notice, setNotice] = useState('');
  const [now] = useState(() => Date.now());

  const signedIn = library.session.status === 'authenticated' && !library.session.mustChangePassword;
  const role = library.session.role;
  const isOwner = signedIn && role === 'owner';
  const isCustomer = role === 'customer';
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
  const hasAny = places.length > 0 || artworks.length > 0;
  if (!hasAny && !isOwner) return null;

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
        {isOwner && (!hasAny || editing) && form?.kind !== 'place' && (
          <button type="button" className="btn ghost-sm" onClick={() => setForm({ kind: 'place' })}>New place</button>
        )}
      </div>
      {form?.kind === 'place' && (
        <PlaceNameForm label="New place" busy={busy === 'new-place'} onClose={() => setForm(null)}
          onSubmit={name => act('new-place', () => library.createPlace(name))} />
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
                  onClick={() => setTogether(place.id)}>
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
          {form?.kind === 'add' && form.id === place.id && (
            <AddArtwork search={library.searchPlates} place={place} count={inPlace.length} cards={cards} projects={projects}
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
            onClose={() => setTogether(null)} />
        ) : null;
      })()}
    </section>
  );
}
