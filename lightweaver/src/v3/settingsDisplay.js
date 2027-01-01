// User-facing choices are independent of the values stored on the card.
export const DIAL_VALUE = { Brighten: 'clockwise-brighter', Dim: 'clockwise-dimmer' };
export const RUNTIME_VALUE = { Timeline: 'sequence', Single: 'procedural', Sequence: 'preset' };

export function routingTotals(outputs) {
  const routed = outputs.filter(output => output.pixels > 0);
  return { count: routed.length, pixels: routed.reduce((sum, output) => sum + output.pixels, 0) };
}
