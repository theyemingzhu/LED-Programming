// Breathe: the piece guides a slow breath, on its own or with a Muse headband.
// The light is streamed; the piece goes back to its look at the end. docs/breathe.md
import { useEffect, useMemo, useRef, useState } from 'react';
import { breathePoints } from '../../lib/breathe/breatheLight.js';
import { wirePlaces } from '../../lib/breathe/pieceLights.js';
import { pieceSentence, streamToPiece } from '../../lib/ownerPiece.js';
import { BreatheChoices, BreatheNow } from '../breathe/BreatheParts.jsx';

export default function OwnerBreathe({ breathe, choices, onChoices, piece, project, compiledWiring, strips, name, busy, onTrying }) {
  const wired = useMemo(() => breathePoints(compiledWiring?.ok ? wirePlaces(compiledWiring, strips) : []), [compiledWiring, strips]);
  const [note, setNote] = useState('');
  const held = useRef(null);
  const latest = useRef(null);
  latest.current = { piece, project, wired, onTrying };
  const { state, frameRef, stop } = breathe;
  const running = state === 'on';

  // The piece follows for as long as the session runs, and lets go with it.
  useEffect(() => {
    if (!running) return undefined;
    let over = false;
    const { piece: to, project: from, wired: lights } = latest.current;
    setNote('');
    streamToPiece({
      piece: to, project: from, getPixels: () => frameRef.current(lights) || [], getBrightness: () => latest.current.piece.brightness,
      onStop: sentence => { held.current = null; if (!over) { latest.current.onTrying(false); setNote(sentence); } },
    }).then(stream => {
      if (over) { void stream.stop(); return; }
      held.current = stream;
      latest.current.onTrying(true);
    }).catch(cause => { if (!over) setNote(pieceSentence(cause)); });
    return () => { over = true; latest.current.onTrying(false); void held.current?.stop(); held.current = null; };
  }, [running, frameRef]);
  useEffect(() => stop, [stop]);
  // Turning the lights off, or losing the piece, ends the session.
  const dark = piece.blackout === true;
  useEffect(() => { if (dark) stop(); }, [dark, stop]);

  const say = note || breathe.note;
  return (
    <div className="owner-body brt-body" data-testid="owner-breathe">
      {running && <BreatheNow now={breathe.now} choices={choices} onChange={onChoices}/>}
      {say && <p className="owner-note" role="status" data-testid="breathe-note">{say}</p>}
      <div className="owner-actions">
        {running ? <button type="button" className="btn" data-testid="breathe-end" disabled={breathe.now?.ending} onClick={breathe.finish}>End</button>
          : state === 'connecting' ? <button type="button" className="btn" data-testid="breathe-cancel" onClick={stop}>Looking for the headband… Cancel</button>
            : <button type="button" className="btn primary" data-testid="breathe-start" disabled={busy} onClick={() => void breathe.start()}>{`Breathe with ${name}`}</button>}
      </div>
      {!running && <BreatheChoices choices={choices} onChange={onChoices} disabled={state !== 'off'}/>}
    </div>
  );
}
