import { useRef } from 'react';
import { SHOW_MOODS } from '../../../lib/showMoods.js';
import { describeParts } from '../../../lib/artworkReading.js';

/** After artwork is dropped in: what Studio sees, and the offer of a show for it. */
export function ShowOffer({ reading, onOpen, onDismiss }) {
  const { parts } = reading.readings.find(item => item.id === reading.recommended);
  return (
    <section className="shw-card" data-testid="show-offer" aria-labelledby="shw-offer-title">
      <div className="shw-card-text">
        <h2 id="shw-offer-title">{describeParts(parts)}</h2>
        <p>Your lights are placed. See six finished shows playing on them.</p>
      </div>
      <button type="button" className="shw-btn" data-testid="show-offer-dismiss" onClick={onDismiss}>Not now</button>
      <button type="button" className="shw-btn is-main" data-testid="show-offer-open" onClick={onOpen}>See the shows</button>
    </section>
  );
}

/** While a show is being tried on the real piece. It is already in the project; this is the way back. */
export function ShowTrying({ name, comps, moments, onAnother, onMoods, onPutBack, onKeep }) {
  return (
    <section className="shw-card is-slim" data-testid="show-trying" aria-label={`Trying ${name}`}>
      <div className="shw-card-text"><strong>{name}</strong><span>{comps} comps, {moments} Moments</span></div>
      <button type="button" className="shw-btn" data-testid="show-another" onClick={onAnother}>Another {name}</button>
      <button type="button" className="shw-btn" data-testid="show-moods" onClick={onMoods}>Other shows</button>
      <button type="button" className="shw-btn" data-testid="show-put-back" onClick={onPutBack}>Put back</button>
      <button type="button" className="shw-btn is-main" data-testid="show-keep" onClick={onKeep}>Keep</button>
    </section>
  );
}

const Arrow = ({ back = false }) => (
  <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d={back ? 'M7.5 2.5 4 6l3.5 3.5' : 'M4.5 2.5 8 6 4.5 9.5'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
);

/** A drawing that has just landed, already playing. Step or swipe through the six shows; Keep, or have none. */
export function ShowArrived({ moodId, onStep, onAll, onNone, onKeep }) {
  const at = Math.max(0, SHOW_MOODS.findIndex(mood => mood.id === moodId));
  const mood = SHOW_MOODS[at];
  const from = useRef(null);
  return (
    <section className="shw-card is-arrived" data-testid="show-arrived" aria-label={`Your piece playing ${mood.name}`}
             onPointerDown={event => { from.current = event.clientX; }}
             onPointerUp={event => {
               const moved = from.current == null ? 0 : event.clientX - from.current;
               from.current = null;
               if (Math.abs(moved) > 40) onStep(moved < 0 ? 1 : -1);
             }}>
      <button type="button" className="shw-btn is-arrow" aria-label="Show before" data-testid="show-before" onClick={() => onStep(-1)}><Arrow back/></button>
      <div className="shw-card-text" aria-live="polite">
        <strong data-testid="show-name">{mood.name}</strong><span>{mood.line}</span>
        <span className="shw-dots" aria-hidden="true">{SHOW_MOODS.map((item, index) => <i key={item.id} className={index === at ? 'is-on' : ''}/>)}</span>
      </div>
      <button type="button" className="shw-btn is-arrow" aria-label="Next show" data-testid="show-next" onClick={() => onStep(1)}><Arrow/></button>
      <div className="shw-arrived-choices">
        <button type="button" className="shw-btn" data-testid="show-all" onClick={onAll}>All six</button>
        <button type="button" className="shw-btn" data-testid="show-none" onClick={onNone}>No show</button>
        <button type="button" className="shw-btn is-main" data-testid="show-keep" onClick={onKeep}>Keep</button>
      </div>
    </section>
  );
}
