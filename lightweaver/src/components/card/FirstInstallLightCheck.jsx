import { useEffect, useMemo, useRef, useState } from 'react';
import { createCardFrameStream } from '../../lib/cardFrameStream.js';
import { activeCardRequiresExactWrites } from '../../lib/cardIdentity.js';
import { getActiveCardTransportAuthority } from '../../lib/cardTransport.js';
import { ensureLiveStreamPermission } from '../../lib/lightsDirector.js';
import { isPermissionRefusal } from '../../lib/lightsDirectorSession.js';
import { suspendLights } from '../../lib/lightsHold.js';
import { correctFrameForChannelMap } from '../../lib/stripDiscovery.js';
import { buildFirstCheckColourFrame, buildFirstCheckEndsFrame, colourRowVerdict } from '../../lib/firstInstallCheck.js';
import { useProject } from '../../state/ProjectContext.jsx';
import './strip-discovery.css';

// Way in 1 of Find my strips (todo/plans/find-strips-redesign.md §7): a blank
// card took the whole project in one save. Find my strips is now a check, not
// a gate: one colour question, then every strip's end at once. Frames only;
// nothing is written to the card here. A colour fix changes the project and is
// sent by the next Save to card, which says so.
const COLOUR_ROWS = Object.freeze([
  ['red', 'green', 'blue'], ['green', 'red', 'blue'], ['blue', 'red', 'green'],
  ['red', 'blue', 'green'], ['green', 'blue', 'red'], ['blue', 'green', 'red'],
]);
const WAIT_EXIT_MS = 5000;

// The question's picture: a short strip, with the lights to look at marked.
function CheckStrip({ look = [], purpleLast = false, rows = 1, testId }) {
  const count = 12;
  return (
    <svg className="strip-discovery-strip" data-testid={testId} viewBox={`0 0 ${count * 20} ${rows * 28}`} aria-hidden="true">
      {Array.from({ length: rows }, (_, row) => {
        const lit = purpleLast ? count - 2 - (row % 3) * 2 : 0;
        return (
          <g key={row} transform={`translate(0 ${row * 28})`}>
            <rect className="strip-discovery-strip-tape" x="0" y="4" width={count * 20} height="16" rx="3" />
            {Array.from({ length: count }, (__, index) => {
              const cls = look.includes(index) ? 'is-look' : purpleLast && index === lit - 1 ? 'is-purple' : purpleLast && index < lit ? 'is-on' : 'is-off';
              return <circle key={index} cx={index * 20 + 10} cy="12" r="5" className={cls} />;
            })}
          </g>
        );
      })}
    </svg>
  );
}

export function FirstInstallLightCheck({ host, transport, cardId, bootId = '', onDone, onOpenLayout, onClose }) {
  const { compiledWiring, standaloneController, setStandaloneController } = useProject();
  const outputs = compiledWiring?.outputs || [];
  const outputKey = outputs.map(output => `${output.pin}:${output.start}:${output.count}`).join('|');
  const savedOrder = standaloneController?.led?.colorOrder || 'GRB';
  const [step, setStep] = useState('colour');
  const [colourFix, setColourFix] = useState(null);
  const [lit, setLit] = useState({ sent: 0, failing: false, reason: '' });
  const [slow, setSlow] = useState(false);
  const connection = useMemo(() => ({ host, transport, cardId, bootId }), [host, transport, cardId, bootId]);
  const frameRef = useRef(null);
  const streamRef = useRef(null);

  const frame = useMemo(() => {
    if (step === 'colour') return buildFirstCheckColourFrame(outputs);
    if (step === 'ends') return correctFrameForChannelMap(buildFirstCheckEndsFrame(outputs), colourFix?.map || null);
    return null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, outputKey, colourFix]);

  // First install restarts the card. Wait for the new boot and its own
  // permission before selecting the stream transport, even on local HTTP.
  useEffect(() => {
    const { host, transport, cardId, bootId } = connection;
    if (!host || !transport || !cardId || !bootId) return undefined;
    let ended = false;
    let stream = null;
    let retry = null;
    let preparing = false;
    let retryAfter = 0;
    const onHealth = health => {
      if (ended) return;
      const failing = !health.delivered || health.truncated;
      const sent = stream.getStats().sentFrames;
      setLit({ connection, frame: health.frameTag, sent, failing, reason: health.reason || '' });
      if (isPermissionRefusal(health.lastError)) void prepare(true);
      else if (failing) retryAfter = Date.now() + 500;
    };
    const prepare = async (renew = false) => {
      if (ended || preparing) return;
      preparing = true;
      const authority = getActiveCardTransportAuthority(host);
      const needsPermission = renew || activeCardRequiresExactWrites() || authority?.exactWritesRequired;
      if (needsPermission) {
        const reuse = !renew && authority?.cardId === cardId && authority.bootId === bootId && authority.ownerCapability;
        const ready = reuse || await ensureLiveStreamPermission(host, {
          socketOpen: false, expectedCardId: cardId, expectedBootId: bootId,
        }).catch(() => false);
        if (ended) return;
        const current = getActiveCardTransportAuthority(host);
        if (!ready || current?.cardId !== cardId || current.bootId !== bootId || !current.ownerCapability) {
          setLit({ connection, sent: 0, failing: true, reason: 'waiting-for-card' });
          retry = setTimeout(() => { preparing = false; void prepare(renew); }, 1500);
          return;
        }
      }
      preparing = false;
      if (stream) return;
      stream = createCardFrameStream({
        host, transport, onHealth,
        canSendFrame: () => !ended && !preparing && Date.now() >= retryAfter,
      });
      streamRef.current = stream;
      stream.start();
      if (frameRef.current) stream.push(frameRef.current, frameRef.current);
    };
    void suspendLights('install-check').then(() => prepare());
    return () => {
      ended = true;
      clearTimeout(retry);
      streamRef.current = null;
      void stream?.stop().catch(() => {});
    };
  }, [connection]);

  useEffect(() => {
    frameRef.current = frame;
    if (frame) streamRef.current?.push(frame, frame);
  }, [frame]);

  // Nothing to answer until the strip shows what the question is about.
  const waiting = lit.connection !== connection || lit.frame !== frame || !lit.sent || lit.failing;
  useEffect(() => {
    if (!waiting) { setSlow(false); return undefined; }
    const timer = setTimeout(() => setSlow(true), WAIT_EXIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const answerColour = row => {
    const verdict = colourRowVerdict(row, savedOrder);
    if (!verdict.valid) return;
    if (!verdict.ok && verdict.colorOrder) {
      setColourFix(verdict);
      setStandaloneController(previous => ({
        ...previous,
        led: {
          ...(previous?.led || {}),
          colorOrder: verdict.colorOrder,
          colorOrderConfirmed: true,
          confirmedColorOrder: verdict.colorOrder,
        },
      }), { physicalColorConfirmed: true });
    }
    setStep('ends');
  };

  return (
    <section className="strip-discovery-step" data-testid="first-install-check" data-step={step}>
      {step === 'colour' && (
        <>
          <h3>Tap what you see.</h3>
          <CheckStrip look={[0, 1, 2]} testId="first-install-colour-strip" />
          <p className="strip-discovery-note" data-testid="first-install-check-hint">Lights 1, 2 and 3 of the first strip.</p>
          <div role="group" aria-label="The colours of lights 1, 2 and 3" className="strip-discovery-colour-rows">
            {COLOUR_ROWS.map(row => (
              <button
                key={row.join('-')}
                type="button"
                className="strip-discovery-colour-row"
                data-testid={`first-install-colour-row-${row.map(name => name[0]).join('')}`}
                aria-label={row.join(', ')}
                disabled={waiting}
                onClick={() => answerColour(row)}
              >
                {row.map(name => <i key={name} className={`is-${name}`} />)}
              </button>
            ))}
          </div>
        </>
      )}
      {step === 'ends' && (
        <>
          <h3>Is purple the last light on every strip?</h3>
          <CheckStrip purpleLast rows={Math.min(4, Math.max(1, outputs.length))} testId="first-install-ends-strip" />
          <div className="strip-discovery-actions">
            <button type="button" className="btn primary" data-testid="first-install-ends-yes" disabled={waiting} onClick={() => setStep('done')}>Yes</button>
            <button type="button" className="btn btn-ghost" data-testid="first-install-ends-no" disabled={waiting} onClick={() => setStep('fix')}>One isn&rsquo;t</button>
          </div>
        </>
      )}
      {step === 'fix' && (
        <>
          <h3>Change that strip&rsquo;s count in Layout.</h3>
          <p className="strip-discovery-note">Then save to card again.</p>
          <div className="strip-discovery-actions">
            <button type="button" className="btn primary" data-testid="first-install-open-layout" onClick={() => onOpenLayout?.()}>Open Layout</button>
            <button type="button" className="btn btn-ghost" data-testid="first-install-ends-back" onClick={() => setStep('ends')}>Look again</button>
          </div>
        </>
      )}
      {step === 'done' && (
        <>
          <h3>{colourFix ? 'Colours fixed in your project.' : 'Lights checked.'}</h3>
          {colourFix && <p className="strip-discovery-note" data-testid="first-install-colour-fixed">Save to card to send the fix.</p>}
          <div className="strip-discovery-actions">
            <button type="button" className="btn primary" data-testid="first-install-check-done" onClick={() => onDone?.({ colourFixed: Boolean(colourFix) })}>
              {colourFix ? 'Save to card' : 'Open Patterns'}
            </button>
          </div>
        </>
      )}
      {waiting && step !== 'done' && step !== 'fix' && (
        <p className="strip-discovery-note" role="status" data-testid="first-install-check-wait" data-reason={lit.reason} data-sent={lit.sent}>
          {lit.failing ? 'Waiting for the card to take the lights. It may still be restarting.' : 'Waiting for the card to light up.'}
        </p>
      )}
      {waiting && slow && frame && onClose && (
        <button type="button" className="btn btn-ghost" data-testid="first-install-check-close" onClick={onClose}>Return to Card</button>
      )}
    </section>
  );
}

export default FirstInstallLightCheck;
