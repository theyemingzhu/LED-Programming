import { IconLock, IconPause, IconPlay, IconUnlock } from '../card/CardIcons.jsx';

// The lock of a place: pieces together, or each on its own.
export function LockButton({ locked, onChange }) {
  return (
    <button type="button" className="btn ghost-sm place-lock" data-testid="place-lock" aria-pressed={locked}
      title={locked ? 'The pieces play as one wall. Press to let each play on its own' : 'Each piece plays on its own. Press to lock them together'}
      onClick={() => onChange(!locked)}>
      {locked ? <IconLock size={14} /> : <IconUnlock size={14} />} {locked ? 'Together' : 'On their own'}
    </button>
  );
}

// One button for the whole wall: Pause while any piece plays through its looks, else Play.
export function PlayToggle({ reachable, disabled, sendAll }) {
  const playing = reachable.some(piece => piece.playing);
  const label = playing ? 'Pause all' : 'Play all';
  return (
    <button type="button" className="btn ghost-sm place-icon" data-testid="place-play" aria-label={label} title={label} disabled={disabled}
      onClick={() => void sendAll({ kind: 'playlist', verb: playing ? 'pause' : 'play' })}>{playing ? <IconPause size={16} /> : <IconPlay size={16} />}</button>
  );
}
