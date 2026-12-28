import { useLayoutEffect, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { cardControlBinding } from '../../../lib/cardController.js';
import { useEditorController } from '../../../lib/editorControl.js';
import { createStripColorTest } from '../../../lib/stripColorTest.js';
import { normalizeUsbLedColorOrder } from '../../../lib/usbLedColorOrder.js';
import '../../../styles/lw-bench.css';

const COLORS = { R: 'Red', G: 'Green', B: 'Blue' };
const WAITING = {
  starting: 'Checking this card’s color order…',
  sending: 'Waiting for the card to take the test color…',
  checking: 'Checking the card…',
  applying: 'Verifying the color order…',
};
const consumed = new WeakSet();

export function StripColorOrderCheck({ cardLink, expanded = false, intent = null, onStop }) {
  const { projectId, projectLifecycle, readProjectLifecycle, standaloneController, setStandaloneController } = useProject();
  const job = useRef(null);
  const [view, setView] = useState({ phase: 'idle' });
  const quick = Boolean(intent);
  const open = quick || expanded || view.phase !== 'idle';
  const running = !['idle', 'error', 'done'].includes(view.phase);
  const led = standaloneController?.led;
  const saved = normalizeUsbLedColorOrder(led?.colorOrder, '');
  const confirmed = saved && led.colorOrderConfirmed && normalizeUsbLedColorOrder(led.confirmedColorOrder, '') === saved;
  const control = useEditorController(cardLink?.card?.id);
  const ready = cardControlBinding(cardLink) && cardLink.validatedBootId && cardLink.readiness?.projectId === projectId;
  const unavailable = !ready ? 'Connect the card with this project first.'
    : cardLink.readiness.blackout || cardLink.readiness.currentPatternId === 'blackout' || cardLink.readiness.lwOutput?.blackout
      ? 'Turn the piece on before checking colors.'
    : control.busy ? 'Wait for the current test or save to finish.'
    : !['free', 'owned'].includes(control.state) ? 'Take control of the card to check colors.'
    : '';
  const startHint = unavailable || 'Show two temporary colors on this piece.';
  const applyLabel = view.order === view.solved ? 'Confirm ' + view.solved : 'Apply ' + view.solved + ' to this card';
  const applyHint = view.order === view.solved ? 'Verify the current color order on this card.'
    : 'Change the color order on every strip connected to this card.';

  const start = () => {
    if (job.current) return;
    const session = createStripColorTest({
      link: intent?.link || cardLink, screen: quick ? 'pattern' : 'card', projectId,
      preflight: intent?.preflight,
      onPicture: intent?.onPicture,
      current: () => {
        const now = readProjectLifecycle();
        return job.current === session && now.generation === projectLifecycle.generation
          && now.editedRevision === projectLifecycle.editedRevision && (!intent || intent.current());
      },
      onState: next => {
        if (job.current !== session) return;
        if (next.phase === 'done' || next.phase === 'error') job.current = null;
        setView(next);
      },
      onConfirmed: order => {
        const result = setStandaloneController(previous => ({
          ...previous,
          led: { ...previous.led, colorOrder: order, colorOrderConfirmed: true, confirmedColorOrder: order },
        }), { physicalColorConfirmed: true });
        if (!result.ok) throw new Error('The card confirmed its color order. Studio could not update this project.');
      },
    });
    job.current = session;
    void session.start();
  };
  function stop() {
    job.current?.stop();
    job.current = null;
    setView({ phase: 'idle' });
    onStop?.();
  }
  // A Settings bookmark can only expand the instructions. The Patterns
  // button supplies a single-use gesture, even if the panel is mounted twice.
  useLayoutEffect(() => {
    let mounted = true;
    if (intent) queueMicrotask(() => {
      if (!mounted || consumed.has(intent)) return;
      consumed.add(intent);
      start();
    });
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', hidden);
      job.current?.stop();
      job.current = null;
    };
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps -- only the original press can start a test

  return (
    <section className={'lw-color-order-check lwb-quiz' + (quick ? ' is-quick' : '')} aria-label="LED color order">
      <div className="lwb-quiz-head">
        <div className="lwb-quiz-head-text">
          <strong>{quick ? 'Shift colors' : 'Do the colors look right?'}</strong>
          <span className="lwb-detail">{running ? 'Checking the whole piece' : view.phase === 'error' ? 'Check stopped'
            : confirmed ? 'Colors confirmed for this project' : 'Colors not checked yet'}</span>
        </div>
        {!open && <button type="button" className="btn lwb-quiz-open" disabled={!!unavailable} aria-label="Check colors"
          title={startHint} data-tooltip={startHint} onClick={start}>Check colors</button>}
        {running && <button type="button" className="btn" aria-label="Stop test" title="Stop showing the test colors." data-tooltip="Stop showing the test colors." onClick={stop}>Stop test</button>}
      </div>
      {open && <div className="lwb-quiz-body">
        {WAITING[view.phase] && <p className="lwb-quiz-status" role="status">{WAITING[view.phase]}</p>}
        {view.phase === 'question' && <>
          <p className="lwb-quiz-step">Step {view.channel === 'R' ? 1 : 2} of 2</p>
          <p className="lwb-quiz-q">What color do you see?</p>
          <div className={'lwb-swatch is-' + view.channel.toLowerCase()} role="img"
            aria-label={'Test color sent · ' + COLORS[view.channel]} />
          <p className="lwb-quiz-hint">Choose the color on the piece. Stop if strips show different colors.</p>
          <div className="lwb-quiz-answers" role="group" aria-label="What color do you see?"
            style={{ gridTemplateColumns: 'repeat(' + view.answers.length + ', 1fr)' }}>
            {/* A new answer can land under the pointer. Keep the hover hint out of its name. */}
            {view.answers.map(channel => <button key={channel} type="button" aria-label={COLORS[channel]}
              className={'lwb-quiz-answer is-' + channel.toLowerCase()}
              title={`The piece shows ${COLORS[channel].toLowerCase()}.`} data-tooltip={`The piece shows ${COLORS[channel].toLowerCase()}.`}
              onClick={() => void job.current?.answer(channel)}>{COLORS[channel]}</button>)}
          </div>
        </>}
        {view.phase === 'confirm' && <>
          <p className="lwb-quiz-hint">{view.order === view.solved
            ? 'Your answers match the card’s color order.'
            : 'This changes every strip on this card from ' + view.order + ' to ' + view.solved + '.'}</p>
          <button type="button" className="btn primary" aria-label={applyLabel} title={applyHint} data-tooltip={applyHint} onClick={() => void job.current?.apply()}>
            {applyLabel}
          </button>
        </>}
        {view.phase === 'error' && <p className="lwb-quiz-status is-err" role="alert">{view.message}</p>}
        {view.phase === 'done' && <p role="status" className="lwb-quiz-status is-ok">Order verified on this card.</p>}
        {!running && !quick && <>
          <p className="lwb-quiz-hint">{unavailable || 'Show two temporary colors. You choose whether to change the order.'}</p>
          <button type="button" className="btn" aria-label="Start color check" disabled={!!unavailable} title={startHint} data-tooltip={startHint} onClick={start}>Start color check</button>
        </>}
        {!running && quick && <button type="button" className="btn" aria-label="Close" title="Return to Patterns." data-tooltip="Return to Patterns." onClick={stop}>Close</button>}
        <p className="lwb-detail lwb-quiz-order">Project order · <b data-testid="strip-color-order">{saved || 'Unknown'}</b></p>
      </div>}
    </section>
  );
}
