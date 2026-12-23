// The colours of an overlay on a real strip.
//
// A colour picked on screen is not linear light: half way up the scale looks
// about half as bright, and an LED told "half" gives half its POWER, which
// looks far brighter. So screen values sent straight to LEDs come out pale:
// Ember's gold and any brown read as white (2026-12-04, 2026-12-23).
//
// The card converts them itself when the project's Strip colour is Screen
// (led.outputGammaEnabled). A project on Raw keeps its patterns exactly as they
// are, because an owner may have tuned them by eye on the wall. Its overlays
// come from pictures and videos made for a screen, so Studio converts those
// before it streams or records them, with the same curve the card uses.
//
// Only the overlay's own light is converted; the patterns under it are not
// touched. With Screen on there is nothing to do here (the card does it), so
// colour is never converted twice.

export const OVERLAY_STRIP_GAMMA = 2.2;

const curves = new Map();

/** The exponent overlays are converted with on this project's strip, or null when the card does it. */
export function overlayStripGamma(led) {
  if (!led || typeof led !== 'object' || led.outputGammaEnabled === true) return null;
  const asked = Number(led.outputGammaValue);
  return asked >= 1 && asked <= 3 ? asked : OVERLAY_STRIP_GAMMA;
}

/**
 * The curve overlays need on this project's strip, as a 256 entry table, or
 * null when the card converts colour itself. `led` is
 * standaloneController.led; without one nothing is known, so nothing changes.
 */
export function overlayStripCurve(led) {
  const gamma = overlayStripGamma(led);
  if (gamma === null) return null;
  if (!curves.has(gamma)) {
    // FastLED's applyGamma_video: a lit channel never drops to nothing.
    curves.set(gamma, Object.freeze(Array.from({ length: 256 }, (_, value) => (value === 0 ? 0 : Math.max(1, Math.floor((value / 255) ** gamma * 255))))));
  }
  return curves.get(gamma);
}

/** `rgb` (0..255, may be fractional) through the curve; unchanged without one. */
export function throughStripCurve(rgb, curve) {
  return curve ? rgb.map(value => curve[Math.max(0, Math.min(255, Math.round(value)))]) : rgb;
}
