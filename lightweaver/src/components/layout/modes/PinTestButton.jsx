import { useEffect, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { isCardLinkConnected } from '../../../lib/cardLink.js';
import { cardConnectionOptionsFor } from '../../../lib/cardConnection.js';
import { beginStudioHardwareOperation } from '../../../lib/studioHardwareOperation.js';
import {
  PIN_TEST_COPY, PIN_TEST_NO_TEXT, pinTestEligibility, pinTestWorksText, runCardPinTest,
} from '../../../lib/cardPinTest.js';
import { useWiringCard } from './useWiringCard.js';

const PHASE_TEXT = {
  preparing: 'Checking the card…',
  restarting: 'Starting the test. The card restarts, about 15 seconds…',
  restoring: 'Putting the card back on its saved setup. It restarts again, about 15 seconds…',
};

// "Test this pin": try a strip on the chosen GPIO before Save to card. The card
// is only touched when the owner presses the button, and it is always put back.
export function PinTestButton({ outputId, chosenPin, cardHost, disabled = false }) {
  const { projectId, serializeProject } = useProject();
  const { link, cardId, profile } = useWiringCard();
  const connected = isCardLinkConnected(link);
  const eligibility = pinTestEligibility({ connected, readiness: link?.readiness, projectId, outputId, chosenPin });
  const [phase, setPhase] = useState('idle');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const answerRef = useRef(null);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);
  const latestProject = useRef(serializeProject);
  latestProject.current = serializeProject;
  const question = useRef(null);
  const target = JSON.stringify([projectId, outputId, chosenPin]);
  question.current = target;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; answerRef.current?.('left'); };
  }, []);
  // A different pin is a different question; forget the last answer.
  useEffect(() => {
    setResult(null);
    setError('');
    return () => { answerRef.current?.('left'); };
  }, [chosenPin, outputId, projectId]);

  if (!eligibility.ok && phase === 'idle') {
    // A blank card is sent to the existing Find my LED wire path instead.
    if (error) return <p className="la-gpio-error" role="alert">{error}</p>;
    return result ? <p className="la-pin-test-result" role="status">{result.text}</p> : null;
  }

  const start = async () => {
    if (runningRef.current || disabled) return;
    runningRef.current = true;
    setError('');
    setResult(null);
    const { host, transport } = cardConnectionOptionsFor(link, cardHost);
    const finish = beginStudioHardwareOperation('activate-wiring');
    const set = value => { if (mountedRef.current) setPhase(value); };
    try {
      const outcome = await runCardPinTest(
        { host, transport, cardId, targetPin: Number(chosenPin), outputId, profile, project: latestProject.current() },
        {
          askLit: () => new Promise(resolve => {
            if (!mountedRef.current || question.current !== target) resolve('left');
            else answerRef.current = resolve;
          }),
          onPhase: set,
        },
      );
      if (!mountedRef.current || question.current !== target) return;
      if (outcome.answer === 'yes') setResult({ ok: true, text: pinTestWorksText(chosenPin) });
      else if (outcome.answer === 'no') setResult({ ok: false, text: PIN_TEST_NO_TEXT });
      else if (outcome.answer === 'timeout') setResult({ ok: false, text: 'No answer, so the card went back to its saved setup. Press Test this pin to try again.' });
    } catch (failure) {
      if (mountedRef.current) setError(failure?.message || 'The pin test could not run. The card was left on its saved setup.');
    } finally {
      finish();
      answerRef.current = null;
      runningRef.current = false;
      set('idle');
    }
  };
  const answer = value => { answerRef.current?.(value); answerRef.current = null; setPhase('restoring'); };

  const busy = phase !== 'idle';
  return (
    <div className="la-pin-test" data-testid="pin-test">
      {phase === 'asking' ? (
        <div className="la-pin-test-question" role="group" aria-label="Is the strip lit?">
          <strong>Is the strip lit?</strong>{' '}
          <span>Check the strip on GPIO {chosenPin}. Other outputs may show the test too.</span>
          <span className="la-pin-test-actions">
            <button type="button" className="btn" onClick={() => answer('yes')}>Yes</button>
            <button type="button" className="btn" onClick={() => answer('no')}>No</button>
          </span>
        </div>
      ) : (
        <button type="button" className="btn" disabled={disabled || busy} onClick={start}
                title="Light this strip on the chosen pin, then put the card back." data-tooltip="Light this strip on the chosen pin, then put the card back.">
          Test this pin
        </button>
      )}
      <p className="la-pin-test-note">{phase === 'asking' ? 'Either answer restores the saved wiring.' : `${PIN_TEST_COPY.note} ${PIN_TEST_COPY.restarts}`}</p>
      {busy && phase !== 'asking' && <p className="la-pin-test-status" role="status">{PHASE_TEXT[phase] || ''}</p>}
      {result && <p className="la-pin-test-result" role="status" data-ok={result.ok ? 'true' : 'false'}>{result.text}</p>}
      {error && <p className="la-gpio-error" role="alert">{error}</p>}
    </div>
  );
}
