import { updateSwatch } from '../../../lib/groupings.js';
import { normalizeReact, reactRecipe } from '../../../lib/soundReaction.js';
import './flow-row.css';

// Swatch options, Sound section: which part of the sound does what. Bass, Mid
// and High each go to Nothing, Glow (brightness), Colour (hue turns) or White
// (glints toward white), with one amount. Any edit stores a custom reaction
// that starts from whatever the swatch plays now.

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
const TO_CHOICES = [
  { id: 'none', name: 'Nothing', icon: svg(<path d="M3 8h10"/>) },
  { id: 'glow', name: 'Glow', icon: svg(<><circle cx="8" cy="8" r="2.500"/><path d="M8 1.800v1.700M8 12.500v1.700M1.800 8h1.700M12.500 8h1.700"/></>) },
  { id: 'colour', name: 'Colour', icon: svg(<path d="M2.500 11A5.500 5.500 0 0 1 13.500 11M5 11a3 3 0 0 1 6 0"/>) },
  { id: 'white', name: 'White', icon: svg(<circle cx="8" cy="8" r="4.500"/>) },
];
const BANDS = [
  { id: 'bass', name: 'Bass' },
  { id: 'mid', name: 'Mid' },
  { id: 'high', name: 'High' },
];
const DEFAULT_AMOUNT = 100;

export function SoundLinks({ swatch, update }) {
  const recipe = reactRecipe(swatch?.react);
  if (!swatch || !recipe) return null;
  const write = next => update(state => updateSwatch(state, swatch.id, { react: next }));
  const edit = change => write({ ...recipe, ...change });
  const setTo = (band, to) => {
    const amount = to === 'none' ? 0 : (recipe[band].amount > 0 ? recipe[band].amount : DEFAULT_AMOUNT);
    edit({ [band]: { to, amount } });
  };
  const setAmount = (band, amount) => edit({ [band]: { to: recipe[band].to, amount } });
  return (
    <div className="lopt-sound" data-testid="sound-links" role="group" aria-label="Sound links">
      {BANDS.map(band => {
        const link = recipe[band.id];
        return (
          <div key={band.id} className="lopt-sound-row" data-testid={`sound-link-${band.id}`}>
            <span className="lopt-sound-label">{band.name}</span>
            <div className="ptn-flow-choices ptn-sound-choices" role="group" aria-label={`${band.name} does`}>
              {TO_CHOICES.map(choice => (
                <button key={choice.id} type="button" className="ptn-flow-choice" aria-pressed={link.to === choice.id}
                        data-testid={`sound-to-${band.id}-${choice.id}`} title={`${band.name}: ${choice.name}`} aria-label={`${band.name}: ${choice.name}`}
                        onClick={() => { if (link.to !== choice.id) setTo(band.id, choice.id); }}>
                  {choice.icon}
                </button>
              ))}
            </div>
            <input type="range" className="lopt-sound-amount" min="0" max="100" step="1" value={link.amount} disabled={link.to === 'none'}
                   data-testid={`sound-amount-${band.id}`} aria-label={`${band.name} amount`} onChange={event => setAmount(band.id, Number(event.target.value))}/>
          </div>
        );
      })}
      <div className="lopt-sound-row">
        <label className="lopt-sound-label lopt-sound-quiet-label" htmlFor="swopt-sound-quiet">Quiet</label>
        <input id="swopt-sound-quiet" type="range" className="lopt-sound-amount lopt-sound-quiet" min="0" max="100" step="1" value={recipe.quiet}
               data-testid="sound-quiet" aria-label="Quiet level" title="How bright the lights stay when it is quiet"
               onChange={event => edit({ quiet: Number(event.target.value) })}/>
        <span className="lopt-slider-value">{recipe.quiet}%</span>
      </div>
      <div className="lopt-sound-row">
        <span className="lopt-sound-label">Follows</span>
        <div className="ptn-flow-choices lopt-sound-response" role="group" aria-label="Response">
          {[{ id: 'quick', name: 'Quickly', slow: false }, { id: 'slow', name: 'Slowly', slow: true }].map(choice => (
            <button key={choice.id} type="button" className="ptn-flow-choice lopt-sound-word" aria-pressed={recipe.slow === choice.slow}
                    data-testid={`sound-response-${choice.id}`} onClick={() => { if (recipe.slow !== choice.slow) edit({ slow: choice.slow }); }}>
              {choice.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export const hasSoundReaction = swatch => normalizeReact(swatch?.react) !== null;
