import { useEffect, useRef, useState } from 'react';
import { pushLiveHardwareToCard } from '../../../lib/cardLiveControl.js';
import { colorOrderAnswers, normalizeUsbLedColorOrder, solveColorOrder } from '../../../lib/usbLedColorOrder.js';

const NAME = { R: 'Red', G: 'Green', B: 'Blue' };
const PARTS = ['R', 'G', 'B'];

// The red, green, blue check, under Test lights. The Wiring panel lights every
// strip in three equal parts (red, green, blue from its first LED) as live
// frames, so nothing here changes what the card plays. This only asks whether
// the piece looks the same, and when it does not, which color each of the first
// two parts shows: two answers settle the order (lib/usbLedColorOrder.js).
export function WireColorCheck({ cardHost = '', cardLink = null, controller, setController, connected = false, onDone }) {
  const saved = normalizeUsbLedColorOrder(controller?.led?.colorOrder || 'RGB');
  const [step, setStep] = useState('look'); // look | first | second | fixed
  const [seenFirst, setSeenFirst] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The order both questions are asked under: the one the card really uses.
  const under = useRef(saved);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const save = (order, confirmed) => setController(previous => ({
    ...previous,
    led: { ...(previous?.led || {}), colorOrder: order, colorOrderConfirmed: confirmed, confirmedColorOrder: confirmed ? order : '' },
  }));
  const apply = async order => {
    setBusy(true);
    setError('');
    try {
      const response = await pushLiveHardwareToCard({ colorOrder: order }, { host: cardHost, transport: cardLink?.transport, timeoutMs: 2500 });
      return normalizeUsbLedColorOrder(response?.colorOrder || order, order);
    } catch {
      if (alive.current) setError('The card did not take the colors. Try again.');
      return '';
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  // The card may still hold another order than this design, and then an answer
  // would describe the wrong one. So the design's own order goes out first.
  useEffect(() => {
    if (!connected) return;
    void apply(saved).then(applied => { if (applied) under.current = applied; });
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const answerSecond = async seen => {
    const solved = solveColorOrder(under.current, { R: seenFirst, G: seen });
    if (!solved) return;
    const applied = await apply(solved);
    if (!applied || !alive.current) return;
    under.current = applied;
    save(applied, applied === solved);
    setStep('fixed');
  };
  const matches = () => { save(under.current, true); onDone?.(); };
  const again = () => { setSeenFirst(''); setStep('first'); };

  const asking = step === 'first' || step === 'second';
  const answers = step === 'first' ? colorOrderAnswers(under.current, {}, 'R') : step === 'second' ? colorOrderAnswers(under.current, { R: seenFirst }, 'G') : [];
  return (
    <section className="lyr-wire-colors" data-testid="wire-colors" aria-label="Check colors">
      <div className="lyr-wire-colorbar" aria-hidden="true">
        {PARTS.map((part, index) => <i key={part} className={`is-${part.toLowerCase()}${asking && index !== (step === 'first' ? 0 : 1) ? ' is-quiet' : ''}`}/>)}
      </div>
      {!connected ? <p>Connect the card to see these colors on the piece.</p>
        : asking ? <p>Look at the <b>{step === 'first' ? 'first' : 'middle'} part</b> of a strip. What color is it on the piece?</p>
          : <p>{step === 'fixed' ? 'Fixed. ' : ''}Each strip is now <b>red, then green, then blue</b>. Does the piece look the same?</p>}
      {connected && (
        <div className="lyr-wire-colors-row">
          {asking ? answers.map(channel => (
            <button key={channel} type="button" className="btn" disabled={busy} title={`The piece shows ${NAME[channel].toLowerCase()}`} data-tooltip={`The piece shows ${NAME[channel].toLowerCase()}`} data-testid={`wire-colors-${channel}`}
                    onClick={() => { if (step === 'first') { setSeenFirst(channel); setStep('second'); } else void answerSecond(channel); }}>
              <i className={`is-${channel.toLowerCase()}`} aria-hidden="true"/>{NAME[channel]}
            </button>
          )) : <>
            <button type="button" className="btn primary" disabled={busy} title="The piece shows red, green and blue in that order" data-tooltip="The piece shows red, green and blue in that order" data-testid="wire-colors-yes" onClick={matches}>Yes, it matches</button>
            <button type="button" className="btn" disabled={busy} title="Say which color you see, and Studio fixes the order" data-tooltip="Say which color you see, and Studio fixes the order" data-testid="wire-colors-no" onClick={again}>No, fix it</button>
          </>}
        </div>
      )}
      {error && <p className="lyr-wire-colors-error" role="alert">{error}</p>}
    </section>
  );
}
