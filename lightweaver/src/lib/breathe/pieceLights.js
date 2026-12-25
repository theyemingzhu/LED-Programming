// Where each light of the card's wire is, in the card's own order. A light that
// is off in the wiring, or that has no place, is null.
import { physicalStrips } from '../stripTwins.js';
import { pixelsInPlaybackOrder } from '../wiringCompiler.js';

export function wirePlaces(compiledWiring, strips) {
  const places = new Map(physicalStrips(strips || []).map(strip => [strip.id, strip.pixels || []]));
  return pixelsInPlaybackOrder(compiledWiring).map(pixel => {
    const spot = pixel.inactive ? null : places.get(pixel.stripId)?.[pixel.sourceLed];
    return Number.isFinite(spot?.x) && Number.isFinite(spot?.y) ? { x: spot.x, y: spot.y } : null;
  });
}
