import { useEffect, useMemo, useRef, useState } from 'react';
import { createCardFrameStream } from '../../lib/cardFrameStream.js';
import { activeCardRequiresExactWrites } from '../../lib/cardIdentity.js';
import { getCardLinkState, isCardTransportConnected } from '../../lib/cardLink.js';
import { beginControllerTest } from '../../lib/cardController.js';
import { getActiveCardTransportAuthority } from '../../lib/cardTransport.js';
import { bindRestartPreview } from '../../lib/restartPatternPreview.js';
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
  const { projectId, compiledWiring, standaloneController, setStandaloneController } = useProject();
  const outputs = compiledWiring?.outputs || [];
  const outputKey = outputs.map(output => `${output.pin}:${output.start}:${output.count}`).join('|');
  const savedOrder = standaloneController?.led?.colorOrder || 'GRB';
  const [step, setStep] = useState('colour');
  const [colourFix, setColourFix] = useState(null);
  const [lit, setLit] = useState({ sent: 0, failing: false, reason: '' });
  const connection = useMemo(() => ({ host, transport, cardId, bootId }), [host, transport, cardId, bootId]);
  const frameRef = useRef(null);
  const streamRef = useRef(null);
  const checkedTarget = useRef(null);
  const stopRef = useRef(null);
  const leaving = useRef(false);
  const [closing, setClosing] = useState(false);
  useEffect(() => () => { leaving.current = false; }, []);

  // A worker may restart the card as soon as this sheet goes away. Drain the
  // stream and its own test reservation first, without trapping them offline.
  const leave = async next => {
    if (leaving.current || !next) return;
    leaving.current = true;
    setClosing(true);
    let timer;
    try {
      await Promise.race([stopRef.current?.(), new Promise(resolve => { timer = setTimeout(resolve, 6000); })]);
    } finally { clearTimeout(timer); }
    if (leaving.current) next();
  };

  const frame = useMemo(() => {
    if (step === 'colour') return buildFirstCheckColourFrame(outputs);
    if (step === 'ends') return correctFrameForChannelMap(buildFirstCheckEndsFrame(outputs), colourFix?.map || null);
    return null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, outputKey, colourFix]);

  // First install restarts the card. Wait for the new boot and its own
  // permission before selecting the stream transport, even on local HTTP.
  useEffect(() => {
    if (leaving.current) return;
    const { host, transport, cardId, bootId } = connection;
    let ended = false;
    let stream = null;
    let retry = null;
    let deadline = null;
    let preparing = false;
    let retryAfter = 0;
    let attempts = 0;
    let needsPermission = false;
    let test;
    let grant;
    let drained;
    let shutdown;
    const ownsTest = () => test?.current?.() && getCardLinkState().readiness?.bootId === bootId;
    const matches = target => target?.cardId === cardId && target.bootId === bootId;
    const selected = () => {
      const link = getCardLinkState();
      return isCardTransportConnected(link) && !link.requiresStableRevalidation
        && link.host === host && link.card?.id === cardId && (!link.expectedCard?.id || link.expectedCard.id === cardId)
        && link.validatedBootId === bootId && matches(link.readiness) && link.readiness.projectId === projectId;
    };
    const retire = () => {
      const old = stream;
      stream = null;
      if (streamRef.current === old) streamRef.current = null;
      if (old) drained = old.stop().catch(() => {});
      return drained;
    };
    const stop = () => {
      if (shutdown) return shutdown;
      ended = true;
      clearTimeout(retry);
      clearTimeout(deadline);
      shutdown = Promise.all([retire(), grant]).then(([, check]) => check?.end?.()).catch(() => {});
      return shutdown;
    };
    stopRef.current = stop;
    const fail = reason => {
      if (ended) return;
      stop();
      setLit({ connection, sent: 0, failing: true, reason, stopped: true });
    };
    const waitForDelivery = () => {
      deadline ??= setTimeout(() => fail('delivery-timeout'), checkedTarget.current ? 30_000 : 60_000);
    };
    const waitForLink = () => {
      const link = getCardLinkState();
      if ([link.card?.id, link.expectedCard?.id, link.readiness?.cardId].some(id => id && id !== cardId)) return fail('card-changed');
      setLit({ connection, sent: 0, failing: true, reason: 'waiting-for-card' });
      retry = setTimeout(() => { preparing = false; void prepare(); }, 1500);
    };
    const onHealth = (source, health) => {
      if (ended || stream !== source) return;
      const failing = !health.delivered || health.truncated;
      const sent = source.getStats().sentFrames;
      setLit({ connection, frame: health.frameTag, sent, failing, reason: health.reason || '' });
      if (!failing) {
        checkedTarget.current = connection;
        clearTimeout(deadline);
        deadline = null;
        attempts = 0;
        return;
      }
      waitForDelivery();
      retryAfter = Date.now() + 500;
      const refused = isPermissionRefusal(health.lastError) || health.reason === 'owner-capability-expired';
      if (refused || health.reason === 'authority-revoked' || health.reason === 'transport-revoked') {
        void prepare(refused);
      }
    };
    const prepare = async (renew = false) => {
      if (ended || preparing) return;
      preparing = true;
      // The HTTP stream captures one authority at creation. Drain its last
      // frame before using a fresh authority, even on the same card and boot.
      if (stream) await retire();
      if (ended) return;
      if (!selected()) return waitForLink();
      // One, deliberate light check for this installation. Never reacquire
      // a test after this window has lost its grant, even on the same boot.
      if (!test) {
        grant = beginControllerTest(getCardLinkState(), 'Check the lights');
        test = await grant;
        if (ended) return;
        if (!test.ok) return fail(test.reason);
      }
      if (!ownsTest() || !selected()) return fail('controller-changed');
      let authority = getActiveCardTransportAuthority(host);
      // Save verification can finish before the shared transport catches up.
      // Only before the first delivered frame, bind the old card's transport
      // to its newly verified live boot. Never adopt an identity from a retry.
      if (authority && !matches(authority)) {
        if (checkedTarget.current || authority.cardId !== cardId) return fail('card-changed');
        authority = bindRestartPreview(getCardLinkState(), host);
        if (!authority || !matches(authority)) return waitForLink();
      }
      if (++attempts > 6) return fail('permission-unavailable');
      needsPermission ||= renew || activeCardRequiresExactWrites() || authority?.exactWritesRequired || Boolean(authority?.ownerCapability);
      if (needsPermission) {
        const reuse = !renew && authority?.ownerCapability;
        const ready = reuse || await ensureLiveStreamPermission(host, {
          socketOpen: false, expectedCardId: cardId, expectedBootId: bootId,
        }).catch(() => false);
        if (ended) return;
        const current = getActiveCardTransportAuthority(host);
        if (!selected()) return waitForLink();
        if (current && !matches(current)) return fail('card-changed');
        if (!ready || !current?.ownerCapability) return waitForLink();
      }
      if (!ownsTest()) return fail('controller-changed');
      preparing = false;
      const next = createCardFrameStream({
        host, transport, authority: getActiveCardTransportAuthority(host),
        onHealth: health => onHealth(next, health),
        canRelease: ownsTest,
        canSendFrame: () => !ended && stream === next && !preparing && Date.now() >= retryAfter && selected() && ownsTest(),
      });
      stream = next;
      streamRef.current = stream;
      stream.start();
      if (frameRef.current) stream.push(frameRef.current, frameRef.current);
    };
    waitForDelivery();
    if (checkedTarget.current && (!matches(checkedTarget.current) || checkedTarget.current.host !== host)) fail('card-changed');
    else if (host && transport && cardId && bootId) void suspendLights('install-check').then(() => prepare());
    return () => { void stop(); };
  }, [connection, projectId]);

  useEffect(() => {
    frameRef.current = frame;
    if (frame) streamRef.current?.push(frame, frame);
  }, [frame]);

  // Nothing to answer until the strip shows what the question is about.
  const waiting = closing || lit.connection !== connection || lit.frame !== frame || !lit.sent || lit.failing;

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
          <div role="group" aria-label="The colors of lights 1, 2 and 3" className="strip-discovery-colour-rows">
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
            <button type="button" className="btn primary" data-testid="first-install-open-layout" disabled={closing} onClick={() => void leave(onOpenLayout)}>Open Layout</button>
            <button type="button" className="btn btn-ghost" data-testid="first-install-ends-back" disabled={closing} onClick={() => setStep('ends')}>Look again</button>
          </div>
        </>
      )}
      {step === 'done' && (
        <>
          <h3>{colourFix ? 'Colors fixed in your project.' : 'Lights checked.'}</h3>
          {colourFix && <p className="strip-discovery-note" data-testid="first-install-colour-fixed">Save to card to send the fix.</p>}
          <div className="strip-discovery-actions">
            <button type="button" className="btn primary" data-testid="first-install-check-done" disabled={closing} onClick={() => void leave(() => onDone?.({ colourFixed: Boolean(colourFix) }))}>
              {colourFix ? 'Save to card' : 'Open Patterns'}
            </button>
          </div>
        </>
      )}
      {closing && <p className="strip-discovery-note" role="status">Ending the light check…</p>}
      {!closing && waiting && step !== 'done' && step !== 'fix' && (
        <p className="strip-discovery-note" role="status" data-testid="first-install-check-wait" data-reason={lit.reason} data-sent={lit.sent}>
          {lit.connection === connection && lit.stopped
            ? lit.reason?.startsWith('controller-')
              ? 'This window does not have control. Return to Card and check who has the lights.'
              : 'Studio could not keep this connection. Return to Card and reconnect to check the lights.'
            : lit.failing ? 'Waiting for the card to take the lights. It may still be restarting.' : 'Waiting for the card to light up.'}
        </p>
      )}
      {/* A delivered frame is not a visual check. Leave without claiming
          colours or strip lengths even when the card is responding. */}
      {(step === 'colour' || step === 'ends') && onClose && (
        <button type="button" className="btn btn-ghost" data-testid="first-install-check-close" disabled={closing} onClick={() => void leave(onClose)}>Return to Card</button>
      )}
    </section>
  );
}

export default FirstInstallLightCheck;
