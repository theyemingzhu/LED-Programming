import { findLayer, stripIdsIn } from '../../../lib/groupings.js';
import { schematicStripColor } from '../shared/gpioColors.js';
import { outputNumbers } from '../layers/WiringPanel.jsx';

/**
 * The Layers panel's chip for each layer id of an arrangement, for the
 * Timeline's gutter: { name, number, colour, mix }. A layer whose strips sit on
 * one GPIO shows that GPIO's number and colour; several GPIOs show "mix".
 */
export function layerChips(grouping, strips, gpioColors) {
  const chips = new Map();
  if (!grouping) return chips;
  const stripById = new Map((strips || []).map(strip => [strip.id, strip]));
  const pinOf = new Map();
  for (const group of gpioColors?.groups || []) for (const strip of group.strips) if (strip) pinOf.set(strip.id, group.output.pin);
  const numbers = outputNumbers(gpioColors);
  const walk = layers => {
    for (const layer of layers || []) {
      const found = findLayer(grouping, layer.id) || layer;
      const ids = stripIdsIn(found);
      const pins = new Set(ids.map(id => pinOf.get(id)));
      const first = ids.length ? stripById.get(ids[0]) : null;
      const onePin = ids.length > 0 && pins.size === 1;
      chips.set(layer.id, {
        name: layer.name,
        number: onePin ? (numbers.get(pinOf.get(ids[0])) ?? pinOf.get(ids[0])) : (ids.length ? 'mix' : ''),
        colour: onePin && first && gpioColors ? schematicStripColor(first, gpioColors) : undefined,
        mix: !onePin && ids.length > 0,
      });
      walk(layer.children?.filter(node => !node.stripId));
    }
  };
  walk(grouping.layers);
  return chips;
}
