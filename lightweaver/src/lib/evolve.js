// Evolve: a look that slowly changes its own pace and leans its colours, so it
// never repeats on a wall. The same numbers as the card
// (firmware/lightweaver-controller/src/LightweaverEvolve.h, capability evolve):
//   pace(t) = 1 + 0.30 sin(2 pi t / 97) + 0.12 sin(2 pi t / 233)   (0.58 .. 1.42, mean 1)
//   hue(t)  = round(10 sin(2 pi t / 311))                          (of 256)
// t in seconds. The card bends its zone speed by the pace before the zone's
// clock advances; a preview that renders straight from `t` uses evolvedTime,
// the exact integral of the pace, which lands on the same pattern position.

const A = 0.3;
const B = 0.12;
const PA = 97;
const PB = 233;
const PH = 311;
const HUE_UNITS = 10;
const TAU = Math.PI * 2;

const phase = (ms, periodSeconds) => (TAU * (((ms % (periodSeconds * 1000)) + periodSeconds * 1000) % (periodSeconds * 1000))) / (periodSeconds * 1000);

/** The pace multiplier at `ms` of the card's uptime. */
export const evolvePace = ms => 1 + A * Math.sin(phase(ms, PA)) + B * Math.sin(phase(ms, PB));

/** The hue lean (in 256ths of the wheel) at `ms`. */
export const evolveHue = ms => Math.round(HUE_UNITS * Math.sin(phase(ms, PH)));

/** Seconds of pattern time after `t` seconds at pace(t): the integral of evolvePace. */
export function evolvedTime(t) {
  const s = Number(t) || 0;
  return s + (A * PA / TAU) * (1 - Math.cos(TAU * s / PA)) + (B * PB / TAU) * (1 - Math.cos(TAU * s / PB));
}

export const EVOLVE_FIELD = 'evolve';

/** Does this card play Evolve? (capability evolve, card update after 1.6.x). */
export const cardPlaysEvolve = capabilities => Number(capabilities?.evolve) >= 1;

/** Zones and looks with `evolve` kept only for a card that plays it. */
export function planCardEvolve({ zones, looks, capabilities }) {
  if (cardPlaysEvolve(capabilities)) return { zones, looks };
  const strip = list => (Array.isArray(list) ? list.map(({ evolve, ...rest }) => rest) : list);
  return { zones: strip(zones), looks: (looks || []).map(look => (Array.isArray(look?.zones) ? { ...look, zones: strip(look.zones) } : look)) };
}
