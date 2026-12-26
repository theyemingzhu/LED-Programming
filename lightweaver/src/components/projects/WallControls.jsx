import { useRef } from 'react';

import { IconPause, IconPlay } from '../card/CardIcons.jsx';
import { ALL_PIECES, pieceSpot } from '../../lib/placeSet.js';

// Who the next press is for: every piece, or one of them. One choice in one row;
// the arrow keys move it. It sends nothing by itself.
export function PieceChooser({ artworks, target, onChange }) {
  const ref = useRef(null);
  const options = [
    { id: ALL_PIECES, text: 'All', name: 'All', title: 'These pieces together' },
    ...artworks.map((artwork, index) => {
      const { number, label } = pieceSpot(index, artworks.length);
      return { id: artwork.id, text: number, label, name: [number, label, artwork.name].filter(Boolean).join(', '), title: artwork.name };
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
  return (
    <div className="place-chooser" role="radiogroup" aria-label="Which pieces" data-testid="place-chooser" ref={ref} onKeyDown={onKeyDown}>
      {options.map(option => (
        <button key={option.id} type="button" role="radio" aria-checked={option.id === target} aria-label={option.name} title={option.title}
          tabIndex={option.id === target ? 0 : -1} onClick={() => onChange(option.id)}>
          <b>{option.text}</b>{option.label && <span>{option.label}</span>}
        </button>
      ))}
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
