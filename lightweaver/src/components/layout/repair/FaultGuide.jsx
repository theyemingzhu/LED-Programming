import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useCardStatus } from '../../../hooks/useCardStatus.js';
import { lightsStateOf, liveStreamProblem } from '../../../lib/lightsStateLine.js';
import { normalizeCardLedType } from '../../../lib/cardHardwareContract.js';
import {
  FAULTS, answerSearch, backSearch, drawnSlots, faultAdvice, faultById, faultFrame, faultMarks, looksLeft, startSearch, testRange, wireStrips,
} from '../../../lib/faultFinder.js';
import { useWindowKeys } from '../film/useWindowKeys.js';
import { CardWiringDiffersLine, useCardWiringGuard } from '../layers/CardWiringGuard.jsx';
import { TakeBackButton } from '../layers/TakeBackButton.jsx';
import { useLiveFrameStream } from '../hooks/useLiveFrameStream.js';
import { captureToolPress } from '../hooks/layoutToolPress.js';
import { PiecePlan, planFrame } from './PiecePlan.jsx';
import './repair.css';

// Find a fault (File, Find a dead light): what do you see, which strip, then one
// question at a time until it is one light. The lights show each question on the
// real piece as live frames only. Nothing is saved on the card or in the project,
// and the card's own look comes back when this closes.
export default function FaultGuide({ state, onClose, onOpenPower }) {
  const { projectId, compiledWiring, standaloneController } = useProject();
  const { strips, layers, viewBox, starterLayoutActive } = state;
  const card = useCardStatus({ enabled: true });
  const guard = useCardWiringGuard(card);
  const list = useMemo(() => (starterLayoutActive ? [] : wireStrips(compiledWiring, strips)), [compiledWiring, strips, starterLayoutActive]);
  const chipset = normalizeCardLedType(standaloneController?.led?.type, 'WS2815');

  const [faultId, setFaultId] = useState(null);
  const [stripId, setStripId] = useState(null);
  const [search, setSearch] = useState(null);
  const [lit, setLit] = useState(false);
  const [refused, setRefused] = useState('');
  const press = useRef(null);
  const fault = faultById(faultId);
  const strip = list.find(item => item.stripId === stripId) || null;
  const step = !fault ? 'see' : fault.scope === 'strip' && !strip ? 'strip' : search && !search.result ? 'look' : 'answer';

  // The wiring changed under the guide: its place on the wire is no longer known.
  const shape = list.map(item => `${item.stripId}:${item.slots.length}`).join('|');
  useEffect(() => { setStripId(null); setSearch(null); }, [shape]);

  const marks = useMemo(() => {
    const total = compiledWiring?.pixels?.length || 0;
    if (step === 'look') return faultMarks(total, strip.slots, { test: testRange(search), rest: { from: search.lo, to: search.hi } });
    if (step === 'answer' && strip && search?.result?.found != null) {
      const at = search.result.found;
      return faultMarks(total, strip.slots, { test: { from: at, to: at }, rest: { from: at - 3, to: at + 3 } });
    }
    return faultMarks(total, step === 'answer' && strip ? strip.slots : null);
  }, [compiledWiring, step, strip, search]);

  const marksRef = useRef(marks);
  marksRef.current = marks;
  const reason = !card.connected ? 'Connect the card to see this on the real lights.' : !compiledWiring?.ok ? 'Finish the wiring in Layout first, so the lights can follow it.' : '';
  const running = lit && !reason && !guard.blocked;
  const live = useLiveFrameStream({
    running, host: card.host || '', cardId: card.status?.cardId, projectId, level: 'test',
    source: 'Find a dead light', toolPress: press.current, testActive: lit,
    onTestLost: () => { setLit(false); setRefused('Check the selected card and who has control, then start the light test again.'); },
    getFrame: () => faultFrame(marksRef.current),
  });
  const problem = running ? liveStreamProblem(live) : '';
  const lights = problem ? { tone: 'refused', text: `The lights are not following: ${problem}.` } : lightsStateOf({ wanted: lit, live, reason: reason || refused });

  const rootRef = useRef(null);
  const close = useWindowKeys(rootRef, onClose);
  const headRef = useRef(null);
  // Each step starts at its own question, for a reader and for the keyboard.
  useEffect(() => { if (faultId) headRef.current?.focus({ preventScroll: true }); }, [step, faultId]);

  const light = event => {
    if (lit) return;
    setRefused('');
    press.current = captureToolPress(event, card.status?.cardId, projectId);
    setLit(true);
  };
  const pickFault = (event, id) => { setFaultId(id); setStripId(null); setSearch(null); light(event); };
  const pickStrip = item => { setStripId(item.stripId); setSearch(fault.search ? startSearch(item.slots.length) : null); };
  const back = () => {
    if (search?.history.length) { setSearch(backSearch(search)); return; }
    if (strip) { setStripId(null); setSearch(null); if (list.length > 1) return; }
    setFaultId(null);
  };
  // With one strip there is nothing to choose.
  useEffect(() => { if (step === 'strip' && list.length === 1) pickStrip(list[0]); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = useMemo(() => drawnSlots(compiledWiring), [compiledWiring]);
  const points = compiledWiring?.pixels || [];
  const frame = useMemo(() => planFrame(viewBox, points.filter(point => !point.inactive)), [viewBox, points]);
  const test = step === 'look' ? testRange(search) : null;
  const single = test && test.from === test.to;
  const found = search?.result?.found ?? null;
  const advice = step === 'answer' ? faultAdvice({ fault: faultId, strip, place: found, chipset }) : null;
  const foundPoint = found !== null && strip ? points[at[strip.slots[found]]] : null;
  const owner = useMemo(() => new Map(list.flatMap(item => item.slots.map(slot => [slot, item]))), [list]);

  return createPortal(
    <div ref={rootRef} className="rpr" role="dialog" aria-modal="true" aria-labelledby="rpr-title" tabIndex={-1} data-testid="fault-guide">
      <header className="rpr-head">
        <h2 id="rpr-title">Find a dead light</h2>
        <button type="button" className="btn" data-testid="fault-close" onClick={close}>Close</button>
      </header>

      <div className="rpr-picture">
        {list.length > 0 && frame ? (
          <PiecePlan frame={frame} layers={layers} label={strip ? `The piece, with ${strip.name} lit` : 'The piece, with every light lit'}>
            {turn => <>
              {marks.map((mark, slot) => {
                const point = points[at[slot]];
                if (!point || point.inactive) return null;
                const { x, y } = turn(point);
                const item = owner.get(slot);
                return <circle key={slot} cx={x} cy={y} r={frame.size * (mark === 'white' ? 0.0075 : 0.006)} className={`rpr-led is-${mark}${step === 'strip' ? ' is-pick' : ''}`}
                               data-mark={mark} onClick={step === 'strip' && item ? () => pickStrip(item) : undefined}/>;
              })}
              {foundPoint && <circle cx={foundPoint.x} cy={foundPoint.y} r={frame.size * 0.03} className="rpr-ring" data-testid="fault-ring"/>}
            </>}
          </PiecePlan>
        ) : <p className="rpr-empty">There are no wired lights yet. Draw the strips in Layout and give them an output first.</p>}
      </div>

      <div className="rpr-side">
        <div className="rpr-step" data-testid={`fault-step-${step}`}>
          {step === 'see' && <>
            <h3 ref={headRef} tabIndex={-1}>What do you see?</h3>
            <div className="rpr-choices">
              {FAULTS.map(item => (
                <button key={item.id} type="button" className="rpr-choice" data-testid={`fault-${item.id}`} disabled={!list.length && item.scope === 'strip'} onClick={event => pickFault(event, item.id)}>
                  <strong>{item.title}</strong><span>{item.detail}</span>
                </button>
              ))}
            </div>
          </>}

          {step === 'strip' && <>
            <h3 ref={headRef} tabIndex={-1}>{faultId === 'after' ? 'On which strip does the dark start?' : 'Which strip is it on?'}</h3>
            <p>Click it in the picture or here.</p>
            <div className="rpr-choices">
              {list.map(item => (
                <button key={item.stripId} type="button" className="rpr-choice" data-testid={`fault-strip-${item.stripId}`} onClick={() => pickStrip(item)}>
                  <strong>{item.name}</strong><span>Output {item.output}, {item.slots.length} {item.slots.length === 1 ? 'light' : 'lights'}</span>
                </button>
              ))}
            </div>
          </>}

          {step === 'look' && <>
            <h3 ref={headRef} tabIndex={-1}>{single ? 'Is the white light on?' : 'Are all the white lights on?'}</h3>
            <p>{single
              ? `Light ${test.from + 1} on ${strip.name} should be plain white.`
              : `Look at ${strip.name}. Lights ${test.from + 1} to ${test.to + 1} should all be plain white. Leave the blue ones for now.`}</p>
            <div className="rpr-answers">
              <button type="button" className="btn" data-testid="fault-yes" onClick={() => setSearch(answerSearch(search, true))}>{single ? 'Yes, it is white' : 'Yes, all of them'}</button>
              <button type="button" className="btn" data-testid="fault-no" onClick={() => setSearch(answerSearch(search, false))}>{single ? 'No, it is dark or wrong' : 'No, one is dark or wrong'}</button>
            </div>
            <p className="rpr-quiet" data-testid="fault-left">{looksLeft(search) === 1 ? 'Last look.' : `${looksLeft(search)} looks left at most.`}</p>
          </>}

          {step === 'answer' && advice && <>
            <h3 ref={headRef} tabIndex={-1} data-testid="fault-answer">{advice.title}</h3>
            <p>{advice.where}</p>
            <ol className="rpr-do">{advice.steps.map(text => <li key={text}>{text}</li>)}</ol>
            <div className="rpr-answers">
              {advice.power && <button type="button" className="btn primary" onClick={onOpenPower}>Open the power sheet</button>}
              <button type="button" className={`btn${advice.power ? '' : ' primary'}`} data-testid="fault-again" onClick={event => pickFault(event, null)}>Look at the whole piece again</button>
            </div>
          </>}
        </div>

        <footer className="rpr-foot">
          {guard.showLine(lit) && <CardWiringDiffersLine guard={guard}/>}
          {!guard.blocked && lights && (
            <p className={`rpr-lights is-${lights.tone}`} role="status" data-testid="fault-lights">{lights.text}{lights.takeBack && <TakeBackButton testId="fault-take-back"/>}</p>
          )}
          <div className="rpr-foot-row">
            {step === 'see'
              ? <button type="button" className="btn" aria-pressed={lit} data-testid="fault-light" disabled={!list.length} onClick={event => lit ? setLit(false) : light(event)}>{lit ? 'Stop the test lights' : 'Light the whole piece white'}</button>
              : <button type="button" className="btn" data-testid="fault-back" onClick={back}>Back</button>}
          </div>
        </footer>
      </div>
    </div>, document.body);
}
