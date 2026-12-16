import { stripIdsIn } from '../../../lib/groupings.js';
import { schematicStripColor } from '../shared/gpioColors.js';

/**
 * The output chip of a layer row, one decision for the Layers panel and the
 * Timeline's gutter: { kind: 'empty' | 'pin' | 'mix', number, colour, title }.
 * A layer whose strips share one GPIO shows that output's number and colour;
 * strips on several GPIOs show "mix".
 */
export function layerChipFor(layer, { stripById, pinOf, outputNumberOf, gpioColors }) {
  const ids = stripIdsIn(layer);
  if (!ids.length) return { kind: 'empty', number: '', colour: undefined, title: 'No strips yet' };
  const pins = new Set(ids.map(id => pinOf.get(id)));
  const firstStrip = stripById.get(ids[0]);
  if (pins.size === 1 && pinOf.has(ids[0]) && firstStrip) {
    const pin = pinOf.get(ids[0]);
    return { kind: 'pin', number: outputNumberOf.get(pin) ?? pin, colour: schematicStripColor(firstStrip, gpioColors), title: `GPIO ${pin}` };
  }
  return { kind: 'mix', number: 'mix', colour: undefined, title: 'Strips on several GPIOs' };
}
