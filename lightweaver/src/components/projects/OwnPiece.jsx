import { useCallback, useRef, useState } from 'react';

import { IconPower } from '../card/CardIcons.jsx';
import { PlayToggle } from './WallControls.jsx';

const percent = value => Math.round((value ?? 0) * 100);

// A piece that is not linked to the others, with its own few controls. onSend(action) goes to this piece only.
export function OwnPiece({ piece, disabled, onSend }) {
  // Where the slider is while it is held; the piece's own brightness the rest of the time.
  const [held, setHeld] = useState(null);
  const sendRef = useRef(onSend);
  sendRef.current = onSend;
  const stop = useRef(null);
  // The slider applies on release: the browser's own change event, not input.
  const sliderRef = useCallback(element => {
    stop.current?.();
    stop.current = null;
    if (!element) return;
    const onChange = event => {
      void Promise.resolve(sendRef.current({ kind: 'brightness', value: Number(event.target.value) / 100 })).finally(() => setHeld(null));
    };
    element.addEventListener('change', onChange);
    stop.current = () => element.removeEventListener('change', onChange);
  }, []);
  const level = held ?? percent(piece.brightness);
  const off = piece.blackout === true;
  return (
    <li className="own-piece" data-testid="own-piece">
      <div className="own-piece-top">
        <strong>{piece.name}</strong>
        <PlayToggle pieces={[piece]} name={piece.name} disabled={disabled} onSend={onSend} />
        <button type="button" className="btn ghost-sm" aria-label={`Turn ${off ? 'on' : 'off'} ${piece.name}`} disabled={disabled}
          onClick={() => void onSend({ kind: 'power', on: off })}><IconPower size={16} /> Turn {off ? 'on' : 'off'}</button>
      </div>
      <select className="pm-input" aria-label={`Look for ${piece.name}`} value={piece.currentLookId} disabled={disabled || !piece.looks.length}
        onChange={event => void onSend({ kind: 'look-id', lookId: event.target.value })}>
        {!piece.looks.some(look => look.id === piece.currentLookId) && <option value={piece.currentLookId}>{piece.currentLookId || 'No look'}</option>}
        {piece.looks.map(look => <option key={look.id} value={look.id}>{look.name}</option>)}
      </select>
      <input ref={sliderRef} type="range" className="lw" min="0" max="100" step="1" aria-label={`Brightness of ${piece.name}`} title="Brightness"
        disabled={disabled} style={{ '--fill': `${level}%` }} value={level} onChange={event => setHeld(Number(event.target.value))} />
    </li>
  );
}
