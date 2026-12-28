import { useLayoutEffect, useRef, useState } from 'react';
import { getCardLinkState } from '../../../lib/cardLink.js';
import { getFrameEvidence, getLightsDirector } from '../../../lib/lightsDirector.js';
import { correctColorOrder, readColorOrder, verifyColorOrder } from '../../../lib/wireColorCheck.js';
import { colorOrderAnswers, solveColorOrder } from '../../../lib/usbLedColorOrder.js';

const NAME = { R: 'Red', G: 'Green', B: 'Blue' };
const PARTS = ['R', 'G', 'B'];

// Layout can preview one strip or GPIO, but color order is shared by all
// outputs. Only a full-piece check can correct it or confirm it in the design.
export function WireColorCheck({ cardId, projectId, wholePiece, scopeLabel, setController, connected, sending, onDone }) {
  const [step, setStep] = useState('look');
  const [seenFirst, setSeenFirst] = useState('');
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(null);
  const frameCurrent = () => {
    const frame = getFrameEvidence(cardId);
    return frame?.source === 'Check colors' && frame.level === 'test' && frame.screen === 'layout'
      && frame.bootId === getCardLinkState().validatedBootId && frame.projectId === projectId && getLightsDirector().isFollowing(cardId);
  };
  const ready = wholePiece && connected && sending && frameCurrent();

  useLayoutEffect(() => () => { active.current = null; }, []);
  useLayoutEffect(() => {
    if (error) return;
    if (!ready) {
      if (active.current) {
        active.current = null;
        setError('The test stopped. Start Check colors again.');
      }
      return;
    }
    if (active.current || !frameCurrent()) return;
    const token = {};
    active.current = token;
    const stillCurrent = () => active.current === token && frameCurrent();
    void readColorOrder({ cardId, projectId, stillCurrent }).then(
      result => { if (stillCurrent()) setCheck(result); },
      failure => { if (active.current === token) setError(failure.message); },
    );
  }, [ready, cardId, projectId, error]);

  const answer = async action => {
    if (!ready || !check || !active.current || busy || error) return;
    const token = active.current;
    setBusy(true);
    try {
      if (action === 'match') {
        await verifyColorOrder(check);
        if (active.current !== token) return;
        setController(previous => ({
          ...previous,
          led: { ...previous?.led, colorOrder: check.order, colorOrderConfirmed: true, confirmedColorOrder: check.order },
        }));
        onDone?.();
      } else {
        const solved = solveColorOrder(check.order, { R: seenFirst, G: action });
        const next = await correctColorOrder(check, solved);
        if (active.current !== token) return;
        setCheck(next);
        setStep(solved === check.order ? 'look' : 'fixed');
      }
    } catch (failure) {
      if (active.current === token) setError(failure.message);
    } finally {
      if (active.current === token) setBusy(false);
    }
  };

  const asking = step === 'first' || step === 'second';
  const answers = !check ? [] : step === 'first' ? colorOrderAnswers(check.order, {}, 'R') : colorOrderAnswers(check.order, { R: seenFirst }, 'G');
  return (
    <section className="lyr-wire-colors" data-testid="wire-colors" aria-label="Check colors">
      <div className="lyr-wire-colorbar" aria-hidden="true">
        {PARTS.map((part, index) => <i key={part} className={`is-${part.toLowerCase()}${asking && index !== (step === 'first' ? 0 : 1) ? ' is-quiet' : ''}`}/>)}
      </div>
      {error ? <p className="lyr-wire-colors-error" role="alert">{error}</p>
        : !connected ? <p>Connect the card to see these colors on the piece.</p>
        : !wholePiece ? <>
          <p>Check <b>{scopeLabel}</b> for red, then green, then blue.</p>
          <p>Clear the selection to correct the color order for all outputs.</p>
          <button type="button" className="btn" title="Finish the color check." data-tooltip="Finish the color check." onClick={onDone}>Done</button>
        </>
        : !check || !ready ? <p role="status">Checking the card’s color order…</p>
        : <>
          {asking ? <p>What color is the <b>{step === 'first' ? 'first' : 'middle'} part</b> of a strip? The correction affects all outputs.</p>
            : <p>{step === 'fixed' ? 'Fixed the order on the card. ' : ''}Look for <b>red, then green, then blue</b> on each strip. Does the piece look the same?</p>}
          <div className="lyr-wire-colors-row">
            {asking ? answers.map(channel => (
              <button key={channel} type="button" className="btn" disabled={busy} title={`The piece shows ${NAME[channel].toLowerCase()}`} data-tooltip={`The piece shows ${NAME[channel].toLowerCase()}`} data-testid={`wire-colors-${channel}`}
                      onClick={() => { if (step === 'first') { setSeenFirst(channel); setStep('second'); } else void answer(channel); }}>
                <i className={`is-${channel.toLowerCase()}`} aria-hidden="true"/>{NAME[channel]}
              </button>
            )) : <>
              <button type="button" className="btn primary" disabled={busy} title="Confirm this color order for every strip" data-tooltip="Confirm this color order for every strip" data-testid="wire-colors-yes" onClick={() => void answer('match')}>Yes, it matches</button>
              <button type="button" className="btn" disabled={busy} title="Answer two questions to correct the color order on all outputs" data-tooltip="Answer two questions to correct the color order on all outputs" data-testid="wire-colors-no" onClick={() => { setSeenFirst(''); setStep('first'); }}>No, fix all outputs</button>
            </>}
          </div>
        </>}
    </section>
  );
}
