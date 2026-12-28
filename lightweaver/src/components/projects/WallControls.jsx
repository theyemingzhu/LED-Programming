import { useRef } from 'react';

import { IconPause, IconPlay } from '../card/CardIcons.jsx';
import { pieceCheckHint } from '../../lib/placeSession.js';
import { ALL_PIECES, pieceSpot } from '../../lib/placeSet.js';
import './wall.css';

export function groupTarget(heard, total, everyone = 'every piece') {
  if (heard.length === total) return everyone;
  return heard.length === 1 ? heard[0].name : `${heard.length} of ${total} pieces`;
}

// From this many pieces the row of words becomes numbered tiles, six in a row.
const TILES_FROM = 4;
export const choosesByTile = count => count >= TILES_FROM;

// Who the next press is for: every piece, or one of them. One choice; the arrow
// keys move it. It sends nothing by itself. `pieces` says which ones were found.
export function PieceChooser({ artworks, pieces = null, target, onChange }) {
  const ref = useRef(null);
  const tiles = choosesByTile(artworks.length);
  const all = target === ALL_PIECES;
  const missing = artwork => Boolean(pieces) && !pieces.find(piece => piece.artworkId === artwork.id)?.reachable;
  const reason = id => pieces?.find(piece => piece.artworkId === id)?.reason;
  const missingLabel = id => pieceCheckHint(reason(id)) || 'not found on this network';
  const options = tiles ? [
    { id: ALL_PIECES, text: `All ${artworks.length}`, title: 'These pieces together' },
    ...artworks.map((artwork, index) => ({
      id: artwork.id, text: index + 1, title: artwork.name, missing: missing(artwork),
      name: `Piece ${index + 1}, ${artwork.name}${missing(artwork) ? ', ' + missingLabel(artwork.id) : ''}`,
    })),
  ] : [
    { id: ALL_PIECES, text: 'All', name: 'All', title: 'These pieces together' },
    ...artworks.map((artwork, index) => {
      const { number, label } = pieceSpot(index, artworks.length);
      return { id: artwork.id, text: number, label, name: [number, label, artwork.name].filter(Boolean).join(', '), title: artwork.name, missing: missing(artwork) };
    }),
  ];
  const onKeyDown = event => {
    const at = options.findIndex(option => option.id === target);
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = (to + options.length) % options.length;
    onChange(options[next].id);
    ref.current.querySelectorAll('[role="radio"]')[next].focus();
  };
  const button = option => (
    <button key={option.id} type="button" role="radio" aria-checked={option.id === target} aria-label={option.name} title={option.title}
      data-found={option.missing ? 'no' : undefined} aria-description={!tiles && option.missing ? missingLabel(option.id).replace(/^./, first => first.toUpperCase()) : undefined}
      tabIndex={option.id === target ? 0 : -1} onClick={() => onChange(option.id)}>
      <b>{option.text}</b>{option.label && <span>{option.label}</span>}
    </button>
  );
  const group = { role: 'radiogroup', 'aria-label': 'Which pieces', 'data-testid': 'place-chooser', ref, onKeyDown };
  if (!tiles) return <div className="place-chooser" {...group}>{options.map(button)}</div>;
  const at = artworks.findIndex(artwork => artwork.id === target);
  const which = all ? `all ${artworks.length}` : `${at + 1} · ${artworks[at]?.name}`;
  const heard = pieces?.filter(piece => piece.reachable && (all || piece.artworkId === target));
  const unavailable = reason(target);
  const who = !heard ? 'Looking for the pieces'
    : all && heard.length < artworks.length ? `${heard.length} of ${artworks.length} found`
    : unavailable === 'wifi-pending' ? `${which} is still joining Wi-Fi`
    : pieceCheckHint(unavailable) ? `${which} · ${pieceCheckHint(unavailable)}`
    : !heard.length ? `${which} was not found`
    : heard.some(piece => piece.blackout || piece.stream || piece.lookConflict) ? `Selected: ${which}` : `Playing on ${which}`;
  return (
    <div className="place-tiles">
      <div className="place-tiles-set" data-all={all || undefined} {...group}>{options.map(button)}</div>
      <p className="place-tiles-who" data-testid="place-who">{who}</p>
    </div>
  );
}

// One button: Pause while any of the pieces plays through its looks, else Play.
// `name` is what it is for, "every piece" or a piece's own name.
export function PlayToggle({ pieces, name, disabled, onSend }) {
  const playing = pieces.some(piece => piece.playing);
  const label = `${playing ? 'Pause' : 'Play'} ${name}`;
  return (
    <button type="button" className="btn ghost-sm place-icon" data-testid="place-play" aria-label={label} title={label} disabled={disabled}
      onClick={() => void onSend({ kind: 'playlist', verb: playing ? 'pause' : 'play' })}>{playing ? <IconPause size={16} /> : <IconPlay size={16} />}</button>
  );
}
