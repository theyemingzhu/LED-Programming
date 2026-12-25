// After the Wi-Fi steps, when the piece still does not answer. Nearly always the
// phone has not gone back to the home Wi-Fi yet, so that is what it asks. Some
// phones and routers cannot find the piece by its name: its own page showed a
// number, and typing that once is enough.
import { useId, useState } from 'react';

import { pieceHostFields } from '../../client/pieceHost.js';
import { GUIDE_NOT_YET } from '../../lib/ownerGuide.js';
import { GuideArt } from './guideArt.jsx';

export function NotFoundYet({ tried = '', checking = false, onLook, onSteps, onAddress, onDark }) {
  const [typing, setTyping] = useState(Boolean(tried));
  const [number, setNumber] = useState(tried);
  const [wrong, setWrong] = useState(false);
  const id = useId();
  const submit = event => {
    event.preventDefault();
    const { address } = pieceHostFields(number);
    setWrong(!address);
    if (address) onAddress(address);
  };
  const steps = <button type="button" className={typing ? 'guide-quiet' : 'btn'} data-testid="piece-steps-again" onClick={onSteps}>{GUIDE_NOT_YET.again}</button>;
  return (
    <section className="guide-card guide-inline piece-card" role="status" data-testid="piece-not-yet">
      <div className="guide-card-art"><GuideArt id={GUIDE_NOT_YET.art} /></div>
      <div className="guide-card-copy"><h2>{GUIDE_NOT_YET.headline}</h2><p>{tried ? `Nothing answered at ${tried}.` : GUIDE_NOT_YET.line}</p></div>
      <div className="guide-card-actions">
        {!typing && <button type="button" className="btn primary" data-testid="piece-look-again" disabled={checking} onClick={onLook}>{GUIDE_NOT_YET.button}</button>}
        {!typing && steps}
        {typing ? (
          <form className="guide-card-actions" onSubmit={submit}>
            <label className="guide-notice" htmlFor={id}>{GUIDE_NOT_YET.numberLabel}</label>
            <input id={id} className="guide-field" inputMode="decimal" autoComplete="off" maxLength={15} placeholder="192.168.1.20" autoFocus
              data-testid="piece-number" value={number} onChange={event => { setNumber(event.target.value); setWrong(false); }} />
            {wrong && <p className="guide-notice" role="alert">{GUIDE_NOT_YET.numberWrong}</p>}
            <button type="submit" className="btn primary" disabled={checking}>{GUIDE_NOT_YET.numberButton}</button>
          </form>
        ) : <button type="button" className="guide-quiet" data-testid="piece-has-number" onClick={() => setTyping(true)}>{GUIDE_NOT_YET.number}</button>}
        {typing && steps}
        {onDark && <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={onDark}>Is it dark?</button>}
      </div>
    </section>
  );
}
