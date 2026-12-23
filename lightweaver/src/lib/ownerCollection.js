// The looks an owner may add to their piece: a small chosen collection, never
// the whole library. Each one is slow, plays as its own pattern on the card and
// looks different from the others. To change the collection, change this list.
import { cardPlaysOwnPattern, getCardPatternById } from './cardPatternBank.js';

export const OWNER_FEELINGS = Object.freeze([
  { id: 'candle', name: 'Candlelight', looks: ['candle-cluster', 'paper-lantern', 'hearth', 'fairy-lights', 'liquid-amber'] },
  { id: 'sunset', name: 'Sunset', looks: ['afterglow', 'golden-hour', 'sunrise', 'moroccan-lantern'] },
  { id: 'water', name: 'Water', looks: ['deep-sea', 'tide', 'jellyfish', 'bioluminescence'] },
  { id: 'night', name: 'Night sky', looks: ['northern', 'galaxy', 'starfield', 'constellation'] },
  { id: 'garden', name: 'Garden', looks: ['lotus', 'autumn-leaves', 'watercolor'] },
  { id: 'color', name: 'Full color', looks: ['lava-lamp', 'kaleido', 'ribbons', 'mandala'] },
]);

// Shorter or plainer names than the maker's library uses.
const NAMES = Object.freeze({
  'lava-lamp': 'Lava lamp', northern: 'Northern lights', kaleido: 'Kaleidoscope', 'deep-sea': 'Deep sea', 'candle-cluster': 'Candles',
});

/**
 * The collection for one card, in order: [{ patternId, name, feeling }]. A card
 * that would play an older stand-in for a name is not offered it. With no
 * capabilities known (the piece is not reachable) everything is shown.
 */
export function ownerCollection(capabilities = null) {
  return OWNER_FEELINGS.flatMap(feeling => feeling.looks.map(patternId => {
    const pattern = getCardPatternById(patternId);
    if (!pattern || (capabilities && !cardPlaysOwnPattern(pattern, capabilities))) return null;
    return { patternId, name: NAMES[patternId] || pattern.label, feeling: feeling.id };
  }).filter(Boolean));
}

export const collectionName = patternId => NAMES[patternId] || getCardPatternById(patternId)?.label || patternId;
