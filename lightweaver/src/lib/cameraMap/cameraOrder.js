import { pixelsInPlaybackOrder } from '../wiringCompiler.js';
import { cameraFrame } from './cameraCode.js';

/**
 * Which light of the film is which LED of the project. Lights are numbered along the card's own
 * wire order. `strips` is [{ id, lights }] with a light number for each LED of the strip (or -1).
 */
export function cameraOrder(compiledWiring, strips) {
  const numbers = new Map(strips.map(strip => [strip.id, new Array(strip.pixelCount || 0).fill(-1)]));
  let count = 0;
  const wire = pixelsInPlaybackOrder(compiledWiring).map(pixel => {
    const strip = pixel.inactive ? null : numbers.get(pixel.stripId);
    if (!strip || !(pixel.sourceLed >= 0 && pixel.sourceLed < strip.length)) return -1;
    strip[pixel.sourceLed] = count;
    count += 1;
    return count - 1;
  });
  return { count, wire, strips: strips.map(strip => ({ id: strip.id, lights: numbers.get(strip.id) })) };
}

/** One frame for the card, in its wire order. */
export function cameraWireFrame(order, plan, seconds) {
  const lights = cameraFrame(plan, seconds);
  return order.wire.map(light => (light < 0 ? '000000' : lights[light]));
}
