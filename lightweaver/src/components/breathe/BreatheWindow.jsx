import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../../state/ProjectContext.jsx';
import { useCardStatus } from '../../hooks/useCardStatus.js';
import { breathePoints } from '../../lib/breathe/breatheLight.js';
import { wirePlaces } from '../../lib/breathe/pieceLights.js';
import { liveStreamProblem } from '../../lib/lightsStateLine.js';
import { glowShapes } from '../../lib/ownerDraw.js';
import { CardWiringDiffersLine, useCardWiringGuard } from '../layout/layers/CardWiringGuard.jsx';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from '../layout/hooks/useLiveFrameStream.js';
import { captureToolPress } from '../layout/hooks/layoutToolPress.js';
import { useWindowKeys } from '../layout/film/useWindowKeys.js';
import BreatheStage from './BreatheStage.jsx';
import { BreatheChoices, BreatheNow, useBreatheChoices } from './BreatheParts.jsx';
import { START_CHOICES, useBreathe } from './useBreathe.js';
import '../layout/film/film.css';

const hex = colours => colours.map(colour => colour.map(value => value.toString(16).padStart(2, '0')).join(''));

/**
 * File, Breathe with the piece: the piece guides a breath, and its colours follow a
 * mind (a Muse headband) or the session itself. It changes nothing in the project,
 * and the card keeps nothing: its own look comes back at the end. docs/breathe.md
 */
export default function BreatheWindow({ strips, onClose }) {
  const { compiledWiring, projectId } = useProject();
  const [choices, setChoices] = useBreatheChoices(START_CHOICES, { pretend: true });
  const breathe = useBreathe(choices);
  const running = breathe.state === 'on';
  const points = useMemo(() => glowShapes(strips).stage, [strips]);
  const wired = useMemo(() => breathePoints(compiledWiring?.ok ? wirePlaces(compiledWiring, strips) : []), [compiledWiring, strips]);

  // ---- on the piece ----
  const card = useCardStatus({ enabled: true });
  const guard = useCardWiringGuard(card);
  const [onPiece, setOnPiece] = useState(true);
  const [refused, setRefused] = useState('');
  const press = useRef(null);
  const owner = useLiveStreamOwner();
  const previousOwner = useRef(owner);
  const can = card.connected && wired.length > 0 && !guard.blocked;
  const onLost = () => {
    setOnPiece(false);
    setRefused('On this screen only. Check the selected card and who has control, then choose Show it on the piece.');
  };
  const ask = event => {
    setRefused('');
    press.current = can ? captureToolPress(event, card.status?.cardId, projectId) : null;
    if (can && !press.current) onLost();
    else if (!card.connected) setOnPiece(false);
  };
  const wanted = running && onPiece && can;
  const live = useLiveFrameStream({
    running: wanted, testActive: running && onPiece, toolPress: press.current, onTestLost: onLost, source: 'Breathe',
    host: card.host || '', cardId: card.status?.cardId, projectId,
    getFrame: () => { const colours = breathe.frameRef.current(wired); return colours ? hex(colours) : []; },
  });
  useEffect(() => { if (wanted) claimLiveStream('breathe'); else releaseLiveStream('breathe'); }, [wanted]);
  useEffect(() => () => releaseLiveStream('breathe'), []);
  useEffect(() => {
    if (wanted && previousOwner.current === 'breathe' && owner && owner !== 'breathe') setOnPiece(false);
    previousOwner.current = owner;
  }, [owner, wanted]);
  useEffect(() => {
    const problem = liveStreamProblem(live);
    if (problem && wanted) { setRefused(`The piece stopped following: ${problem}.`); setOnPiece(false); }
  }, [live, wanted]);

  const rootRef = useRef(null);
  const close = useWindowKeys(rootRef, onClose);
  // The button that was pressed goes away with each change: keep the keys in this window.
  useEffect(() => { if (document.activeElement === document.body) rootRef.current?.focus(); }, [breathe.state]);
  return createPortal(
    <div ref={rootRef} className="flm brt" role="dialog" aria-modal="true" aria-labelledby="brt-title" tabIndex={-1} data-testid="breathe-window">
      <header className="flm-head">
        <h2 id="brt-title">Breathe with the piece</h2>
        <button type="button" className="btn" data-testid="breathe-close" onClick={close}>Close</button>
      </header>
      <div className="flm-main brt-main"><BreatheStage points={points} frameRef={breathe.frameRef}/></div>
      <aside className="flm-side" aria-label="Session">
        <div className="flm-sections brt-body">
          {running ? <BreatheNow now={breathe.now} choices={choices} onChange={setChoices}/>
            : <BreatheChoices choices={choices} onChange={setChoices} pretend disabled={breathe.state !== 'off'}/>}
        </div>
        <div className="flm-foot">
          {breathe.note && <p className="flm-hint is-problem" role="alert" data-testid="breathe-note">{breathe.note}</p>}
          {refused && <p className="flm-hint is-problem" role="alert">{refused}</p>}
          {guard.showLine(running && onPiece) && <CardWiringDiffersLine guard={guard}/>}
          {card.connected
            ? <label className="flm-check"><input type="checkbox" checked={onPiece} data-testid="breathe-on-piece" onChange={event => {
              setRefused('');
              setOnPiece(event.target.checked);
              if (event.target.checked && breathe.state !== 'off') ask(event);
            }}/>Show it on the piece</label>
            : <p className="flm-hint">On this screen only. Connect the card to see it on the piece.</p>}
          {running
            ? <button type="button" className="btn" data-testid="breathe-end" disabled={breathe.now?.ending} onClick={breathe.finish}>End</button>
            : breathe.state === 'connecting' ? <button type="button" className="btn" data-testid="breathe-cancel" onClick={breathe.stop}>Looking for the headband… Cancel</button>
              : <button type="button" className="btn primary" data-testid="breathe-start" disabled={!points.length} onClick={event => {
                if (onPiece) ask(event);
                void breathe.start();
              }}>Start</button>}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
