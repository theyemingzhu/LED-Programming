import { useLayoutEffect, useRef, useState } from 'react';
import { getCardLinkState } from '../../../lib/cardLink.js';
import { getCardController } from '../../../lib/cardController.js';
import { selectedTestTarget } from '../../../lib/lightTestSession.js';
import { getFrameEvidence, getLightsDirector } from '../../../lib/lightsDirector.js';
import { correctColorOrder, readColorOrder, verifyColorOrder } from '../../../lib/wireColorCheck.js';
import { colorOrderAnswers, solveColorOrder } from '../../../lib/usbLedColorOrder.js';

const NAME = { R: 'Red', G: 'Green', B: 'Blue' };
const PARTS = ['R', 'G', 'B'];

// Layout can preview one strip or GPIO, but color order is shared by all
// outputs. Only a full-piece check can correct it or confirm it in the design.
export function WireColorCheck({ cardId, projectId, wholePiece, scopeLabel, setController, connected, sending, testSession, onDone }) {
  const [step, setStep] = useState('look');
  const [seenFirst, setSeenFirst] = useState('');
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [interrupted, setInterrupted] = useState(null);
  const active = useRef(null);
  const frameCurrent = () => {
    const frame = getFrameEvidence(cardId);
    const link = getCardLinkState(), control = getCardController(cardId);
    return testSession && control.state === 'owned' && control.busy && control.generation === testSession.generation
      && testSession.target === selectedTestTarget(link)
      && frame?.source === 'Check colors' && frame.level === 'test' && frame.screen === 'layout'
      && frame.bootId === link.validatedBootId && frame.projectId === projectId && getLightsDirector().isFollowing(cardId);
  };
  const ready = wholePiece && connected && sending && frameCurrent();
  const recovered = () => ready && interrupted?.session === testSession && frameCurrent()
    && getFrameEvidence(cardId)?.ackAt > interrupted.ackAt;
  const retry = () => {
    if (!busy && recovered()) setInterrupted(previous => previous === interrupted ? { ...previous, retry: true } : previous);
  };

  useLayoutEffect(() => () => { active.current = null; }, []);
  useLayoutEffect(() => {
    if (error) return;
    if (interrupted) {
      if (testSession && interrupted.session !== testSession) {
        setError('The test changed. Turn Check colors off and on again.');
        return;
      }
      if (!interrupted.retry) return;
      if (!recovered()) { setInterrupted({ ...interrupted, retry: false }); return; }
      setInterrupted(null);
    }
    if (!ready || (active.current && active.current.session !== testSession)) {
      if (active.current) {
        // The RGB stream can recover on its own. Discard every answer from
        // before the gap and require a new read on a deliberate press.
        setInterrupted({ session: active.current.session, ackAt: getFrameEvidence(cardId)?.ackAt ?? active.current.ackAt });
        active.current = null;
        setCheck(null);
        setSeenFirst('');
        setStep('look');
      }
      return;
    }
    if (active.current || !frameCurrent()) return;
    const token = { session: testSession, ackAt: getFrameEvidence(cardId).ackAt };
    active.current = token;
    const stillCurrent = () => active.current === token && frameCurrent();
    void readColorOrder({ cardId, projectId, stillCurrent }).then(
      result => { if (stillCurrent()) setCheck(result); },
      failure => { if (active.current === token) setError(failure.message); },
    );
  }, [ready, cardId, projectId, error, interrupted, testSession]);

  const question = active.current;
  const answer = async action => {
    const current = () => active.current === question && frameCurrent();
    if (!ready || !check || !question || busy || error || !current()) return;
    if (action === 'different') { setSeenFirst(''); setStep('first'); return; }
    if (step === 'first') { setSeenFirst(action); setStep('second'); return; }
    setBusy(true);
    try {
      if (action === 'match') {
        await verifyColorOrder(check);
        if (!current()) return;
        setController(previous => ({
          ...previous,
          led: { ...previous?.led, colorOrder: check.order, colorOrderConfirmed: true, confirmedColorOrder: check.order },
        }));
        onDone?.();
      } else {
        const solved = solveColorOrder(check.order, { R: seenFirst, G: action });
        const next = await correctColorOrder(check, solved);
        if (!current()) return;
        setCheck(next);
        setStep(solved === check.order ? 'look' : 'fixed');
      }
    } catch (failure) {
      if (active.current === question) setError(failure.message);
    } finally {
      setBusy(false);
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
        : interrupted ? recovered() ? <>
          <p role="status">The test signal is back. Check the colors again.</p>
          <button type="button" className="btn" data-testid="wire-colors-retry" disabled={busy}
            title="Read the current color order and ask the color questions again"
            data-tooltip="Read the current color order and ask the color questions again" onClick={retry}>Check again</button>
        </> : <p role="status">Color check interrupted. Waiting for fresh test colors…</p>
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
                      onClick={() => void answer(channel)}>
                <i className={`is-${channel.toLowerCase()}`} aria-hidden="true"/>{NAME[channel]}
              </button>
            )) : <>
              <button type="button" className="btn primary" disabled={busy} title="Confirm this color order for every strip" data-tooltip="Confirm this color order for every strip" data-testid="wire-colors-yes" onClick={() => void answer('match')}>Yes, it matches</button>
              <button type="button" className="btn" disabled={busy} title="Answer two questions to correct the color order on all outputs" data-tooltip="Answer two questions to correct the color order on all outputs" data-testid="wire-colors-no" onClick={() => void answer('different')}>No, fix all outputs</button>
            </>}
          </div>
        </>}
    </section>
  );
}
