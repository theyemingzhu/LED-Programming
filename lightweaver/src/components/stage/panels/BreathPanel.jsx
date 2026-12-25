// Stage's Breath panel: the breathing session of "Breathe with the piece"
// (docs/breathe.md), played on the piece in Stage. No headband is needed.
// Props: { active, strips, projectId }.
import { useEffect, useRef } from 'react';
import { setStageLight } from '../../../lib/stageLight.js';
import { BreatheChoices, BreatheNow, useBreatheChoices } from '../../breathe/BreatheParts.jsx';
import { START_CHOICES, useBreathe } from '../../breathe/useBreathe.js';
import './stage-panels.css';
import './voice-room.css';

export default function BreathPanel({ active, strips }) {
  const [choices, setChoices] = useBreatheChoices(START_CHOICES, { pretend: true });
  const breathe = useBreathe(choices);
  const { state, stop, frameRef } = breathe;
  const running = state === 'on';
  const session = useRef(null);
  session.current = stop;

  // Stage's places are already measured from the middle (x, y, r), as the session's light expects.
  useEffect(() => {
    if (!running) return undefined;
    setStageLight('breath', places => frameRef.current(places), { mode: 'replace' });
    return () => setStageLight('breath', null);
  }, [running, frameRef]);
  useEffect(() => { if (!active) session.current(); }, [active]);

  return (
    <>
      <h2 className="stg-panel-title">Breath</h2>
      <div className="brt-body vr-breath">
        {running ? <BreatheNow now={breathe.now} choices={choices} onChange={setChoices}/>
          : <BreatheChoices choices={choices} onChange={setChoices} pretend disabled={state !== 'off'}/>}
      </div>
      {breathe.note && <p className="stg-note" role="alert" data-testid="stage-breath-note">{breathe.note}</p>}
      {running
        ? <button type="button" className="stg-btn stg-big" data-testid="stage-breath-end" title="End the session gently" disabled={breathe.now?.ending} onClick={breathe.finish}>End</button>
        : state === 'connecting'
          ? <button type="button" className="stg-btn stg-big" data-testid="stage-breath-cancel" title="Stop looking for the headband" onClick={breathe.stop}>Looking for the headband… Cancel</button>
          : <button type="button" className="stg-btn stg-big" data-testid="stage-breath-start" title="Begin breathing with the piece" disabled={!strips.length} onClick={() => void breathe.start()}>Start</button>}
    </>
  );
}
