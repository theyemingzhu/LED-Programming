// Playlists: looks in an order, each for a while. The card keeps the one that
// plays and goes on by itself with no phone near. docs/owner-looks.md
import { useState } from 'react';
import { OWNER_LIMITS, changePlaylist, durationWords, newPlaylist, ownerLooks, playlistSeconds, removePlaylist } from '../../lib/ownerSet.js';
import { DEFAULT_ENTRY_SECONDS } from '../../lib/ownerSetShape.js';
import { ownerHash } from '../../lib/studioRoute.js';
import GlowTile from './GlowTile.jsx';
import { Back, Check, GripButton, NameField, Plus, Shuffle, SliderField } from './ownerParts.jsx';
import { useDragOrder } from './useDragOrder.js';

const TIMES = [30, 60, 120, 300, 600, 900, 1800, 3600];
const STARTER = 5;

function mix(entries) {
  const next = [...entries];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}
const shortTime = seconds => {
  if (seconds < 60) return `${seconds} sec`;
  if (seconds < 3600) return seconds % 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60}` : `${seconds / 60} min`;
  return durationWords(seconds);
};
const summary = list => (list.entries.length ? `${list.entries.length === 1 ? '1 look' : `${list.entries.length} looks`} · ${durationWords(playlistSeconds(list))}` : 'No looks yet');

// The whole list as one strip of light: each look as wide as it is long.
function Ribbon({ list, looks, drawOf, points }) {
  return (
    <span className="owner-ribbon" aria-hidden="true">
      {list.entries.map((entry, index) => {
        const look = looks.find(item => item.id === entry.lookId);
        return look && <span key={`${entry.lookId}-${index}`} style={{ flexGrow: entry.seconds }}><GlowTile look={drawOf(look)} points={points} margin={0.02} /></span>;
      })}
    </span>
  );
}

export default function OwnerPlaylists({ project, set, change, points, drawOf, itemId, playingId, pieceName, onPlay, busy }) {
  const looks = ownerLooks(project, set);
  const open = set.playlists.find(item => item.id === itemId);
  const make = () => {
    const starter = { lookIds: looks.slice(0, STARTER).map(look => look.id) };
    window.location.hash = ownerHash('playlists', newPlaylist(set, starter).id);
    change(current => newPlaylist(current, starter).set);
  };
  if (open) return <Playlist key={open.id} {...{ list: open, looks, change, points, drawOf, playing: playingId === open.id, pieceName, onPlay, busy }} />;
  const full = set.playlists.length >= OWNER_LIMITS.playlists;
  return (
    <div className="owner-body" data-testid="owner-playlists">
      <div className="owner-head">
        <h2>Playlists</h2>
        {set.playlists.length > 0 && <button type="button" className="btn" disabled={full} data-testid="playlist-new" onClick={make}><Plus />New playlist</button>}
      </div>
      {set.playlists.length === 0 && (
        <section className="owner-box owner-empty">
          <h3>Looks, one after another</h3>
          <p>Choose an order and how long each one stays. Your piece keeps playing it with no phone near.</p>
          <div className="owner-actions"><button type="button" className="btn primary" data-testid="playlist-new" onClick={make}>Make a playlist</button></div>
        </section>
      )}
      <ul className="owner-lists">
        {set.playlists.map(list => (
          <li key={list.id} className="owner-list" data-playing={playingId === list.id ? 'yes' : undefined}>
            <a className="owner-list-open" href={ownerHash('playlists', list.id)} aria-label={`Open ${list.name}`}>
              <Ribbon {...{ list, looks, drawOf, points }} />
              <strong>{list.name}</strong>
              <span>{summary(list)}</span>
            </a>
            {playingId === list.id
              ? <span className="owner-live">Playing</span>
              : <button type="button" className="btn" disabled={busy || !list.entries.length} aria-label={`Play ${list.name}`} onClick={() => onPlay(list)}>Play</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Playlist({ list, looks, change, points, drawOf, playing, pieceName, onPlay, busy }) {
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false);
  const edit = patch => change(current => changePlaylist(current, list.id, typeof patch === 'function' ? patch(current.playlists.find(item => item.id === list.id) || list) : patch));
  const keys = list.entries.map((_, index) => String(index));
  const { shown, listRef, grip, heldId } = useDragOrder(keys, order => edit({ entries: order.map(key => list.entries[Number(key)]) }));
  const full = list.entries.length >= OWNER_LIMITS.entries;
  return (
    <div className="owner-body" data-testid="owner-playlist">
      <div className="owner-head">
        <a className="piece-icon" href={ownerHash('playlists')} aria-label="Back to playlists" title="Playlists"><Back /></a>
        <NameField value={list.name} label="Name" testId="playlist-name" onSave={name => edit({ name })} />
        <button type="button" className="btn primary" data-testid="playlist-play" disabled={busy || !list.entries.length} aria-label={playing ? `Play it again on ${pieceName}` : `Play on ${pieceName}`} onClick={() => onPlay(list)}>{playing ? 'Play again' : 'Play'}</button>
      </div>
      <section className="owner-sheet">
        {list.entries.length > 0 && <Ribbon {...{ list, looks, drawOf, points }} />}
        <div className="owner-line">
          <span className="owner-line-word">{summary(list)}</span>
          <button type="button" className="owner-quiet" disabled={list.entries.length < 2} onClick={() => edit(current => ({ entries: mix(current.entries) }))}><Shuffle />Mix</button>
        </div>
        <ol className="owner-rows" ref={listRef}>
          {shown.map(key => {
            const index = Number(key);
            const entry = list.entries[index];
            const look = looks.find(item => item.id === entry?.lookId);
            if (!entry) return null;
            const name = look?.name || 'A look that is gone';
            return (
              <li key={key} className="owner-row" data-order-row={key} data-held={heldId === key ? 'yes' : undefined} data-testid={`playlist-row-${index}`}>
                <GripButton name={name} data-testid={`playlist-grip-${index}`} {...grip(key)} />
                {look ? <GlowTile look={drawOf(look)} points={points} className="owner-row-art" /> : <span className="owner-row-art" />}
                <span className="owner-row-name">{name}</span>
                <span className="owner-row-actions">
                  <select className="owner-field owner-time" data-testid={`playlist-time-${index}`} aria-label={`How long ${name} plays`} value={entry.seconds}
                    onChange={event => edit(current => ({ entries: current.entries.map((item, at) => (at === index ? { ...item, seconds: Number(event.target.value) } : item)) }))}>
                    {[...new Set([...TIMES, entry.seconds])].sort((a, b) => a - b).map(seconds => <option key={seconds} value={seconds}>{shortTime(seconds)}</option>)}
                  </select>
                  <button type="button" className="owner-quiet" aria-label={`Remove ${name}`} onClick={() => edit(current => ({ entries: current.entries.filter((_, at) => at !== index) }))}>Remove</button>
                </span>
              </li>
            );
          })}
        </ol>
        <button type="button" className="owner-add-row" aria-expanded={adding} disabled={full} data-testid="playlist-add" onClick={() => setAdding(!adding)}>{adding ? <><Check />Done adding</> : <><Plus />{full ? `Full at ${OWNER_LIMITS.entries} looks` : 'Add a look'}</>}</button>
        {adding && (
          <ul className="piece-look-grid owner-picker">
            {looks.map(look => {
              const times = list.entries.filter(entry => entry.lookId === look.id).length;
              return (
                <li key={look.id}>
                  <button type="button" className="piece-look" disabled={full} aria-label={`Add ${look.name}`} data-testid={`playlist-pick-${look.id}`}
                    onClick={() => edit(current => ({ entries: [...current.entries, { lookId: look.id, seconds: DEFAULT_ENTRY_SECONDS }] }))}>
                    <GlowTile look={drawOf(look)} points={points} />
                    <span className="piece-look-name">{look.name}</span>
                    {times > 0 && <span className="owner-pick-count" title="In this list">{times > 1 ? times : <Check />}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="owner-line">
          <SliderField label="Crossfade" word={list.fadeMs ? shortTime(list.fadeMs / 1000) : 'None'} value={list.fadeMs / 1000} max={OWNER_LIMITS.fadeMs / 1000}
            onChange={seconds => edit({ fadeMs: seconds * 1000 })} testId="playlist-fade" />
        </div>
      </section>
      <div className="owner-line owner-line-end">
        {asking
          ? <><span className="owner-line-word">Delete {list.name}?</span><button type="button" className="btn" data-testid="playlist-delete-yes" onClick={() => { window.location.hash = ownerHash('playlists'); change(current => removePlaylist(current, list.id)); }}>Yes, delete it</button><button type="button" className="btn" onClick={() => setAsking(false)}>Keep it</button></>
          : <button type="button" className="owner-quiet" data-testid="playlist-delete" onClick={() => setAsking(true)}>Delete playlist</button>}
      </div>
    </div>
  );
}
