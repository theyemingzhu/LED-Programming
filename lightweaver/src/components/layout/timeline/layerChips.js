import { findLayer } from '../../../lib/groupings.js';
import { outputNumbers } from '../layers/WiringPanel.jsx';
import { layerChipFor } from '../layers/layerChip.js';

/**
 * The Layers panel's chip for each layer id of an arrangement, for the
 * Timeline's gutter: { name, number, colour, mix }. It asks the same helper
 * (layers/layerChip.js) the Layers panel rows ask.
 */
export function layerChips(grouping, strips, gpioColors) {
  const chips = new Map();
  if (!grouping) return chips;
  const stripById = new Map((strips || []).map(strip => [strip.id, strip]));
  const pinOf = new Map();
  for (const group of gpioColors?.groups || []) for (const strip of group.strips) if (strip) pinOf.set(strip.id, group.output.pin);
  const outputNumberOf = outputNumbers(gpioColors);
  const walk = (layers, depth = 0) => {
    for (const layer of layers || []) {
      const found = findLayer(grouping, layer.id) || layer;
      const chip = layerChipFor(found, { stripById, pinOf, outputNumberOf, gpioColors });
      chips.set(layer.id, { name: layer.name, number: chip.number, colour: chip.colour, mix: chip.kind === 'mix', depth,
        // The output this layer is wired to, when it is exactly one: rows on the same output share a wire line.
        output: chip.kind === 'pin' ? String(chip.number) : null });
      walk(layer.children?.filter(node => !node.stripId), depth + 1);
    }
  };
  walk(grouping.layers);
  return chips;
}

export { wireJoins } from '../../../lib/wireJoins.js';
