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
