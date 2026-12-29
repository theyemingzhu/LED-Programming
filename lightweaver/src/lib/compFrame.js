// A quick picture of what one comp plays, for the Comps strip's thumbnails,
// the All view's boards and auditioning on the canvas. It is a drawing, not
// the card's engine: each strip is painted along its look's palette (drifting
// slowly with `t`), then the comp's overlays are mixed over it exactly as the
// canvas mixes them. The playing comp on the canvas still uses the real frame.
//
//   compFrame({ view, strips, colours, t }) -> Map(stripId -> { leds: [{ r, g, b }] })
//     view     a comp as columnView gives it (layers, stripLooks, overlays)
//     colours  swatchId -> ['#rrggbb', ...] (the look's palette)
//     level    swatchId -> 0..1 (the look's brightness; a faint part looks faint)

import { playedGrouping } from './groupings.js';
import { lookForStrip } from './canvasChrome.js';
import { mixOverlays } from './overlays.js';

const hexRgb = value => {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};

function paletteAt(palette, at) {
  if (palette.length === 1) return palette[0];
  const scaled = at * (palette.length - 1);
  const index = Math.min(palette.length - 2, Math.floor(scaled));
  const k = scaled - index;
  const [a, b] = [palette[index], palette[index + 1]];
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

const DARK = { r: 14, g: 11, b: 9 };

// The layer holding a strip, to read whether its look is switched off.
function layerOffFor(view, stripId) {
  let off = false;
  const walk = layers => {
    for (const layer of layers || []) {
      if (layer.children?.some(node => node?.stripId === stripId) && layer.lookOn === false) off = true;
      walk(layer.children?.filter(node => node && !node.stripId));
    }
  };
  walk(view?.layers);
  return off;
}

export function compFrame({ view: stored, strips = [], colours = () => [], level = () => 1, t = 0 } = {}) {
  const view = playedGrouping(stored, strips.map(strip => strip.id));
  const base = new Map();
  for (const strip of strips) {
    const count = strip.pixels?.length || 0;
    const look = lookForStrip(view, strip.id);
    const palette = look?.swatchId && !layerOffFor(view, strip.id) ? (colours(look.swatchId) || []).map(hexRgb).filter(Boolean) : [];
    const lit = 0.9 * Math.min(1, Math.max(0.05, Number(look?.swatchId ? level(look.swatchId) : 1) || 0));
    const leds = [];
    for (let i = 0; i < count; i += 1) {
      if (!palette.length) { leds.push(DARK); continue; }
      // A triangle wave along the strip so the palette never jumps at the seam.
      const phase = ((count > 1 ? i / (count - 1) : 0) * 0.9 + t * 0.06) % 1;
      const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2;
      const c = paletteAt(palette, tri);
      leds.push({ r: c.r * lit, g: c.g * lit, b: c.b * lit });
    }
    base.set(strip.id, { leds });
  }
  const overlays = view?.overlays || [];
  if (!overlays.length) return base;
  return mixOverlays({ baseByStrip: base, overlays, strips, t, grouping: view });
}

// A hover previews another column on the canvas only. A click transitions the
// playing picture, even if the pointer moves again before the fade finishes.
export function compStageFrames(base, auditioning, fading, render, now = Date.now()) {
  const hover = auditioning ? render(auditioning) : null;
  const k = fading ? (now - fading.at) / fading.ms : 1;
  if (k >= 1) return hover ? { hover, playing: base } : null;
  const eased = k * k * (3 - 2 * k);
  const from = auditioning === fading.from ? hover : render(fading.from);
  return { hover, playing: mixFrames(from, base, eased) };
}

/** A frame between two: `k` 0 gives `a`, 1 gives `b`. Strips missing from one use the other. */
export function mixFrames(a, b, k) {
  if (!a || k >= 1) return b;
  if (!b || k <= 0) return a;
  const out = new Map();
  for (const [id, frame] of b) {
    const from = a.get(id)?.leds;
    const to = frame.leds || [];
    const leds = to.map((led, i) => {
      const x = from?.[i] || DARK; const y = led || DARK;
      return { r: x.r + (y.r - x.r) * k, g: x.g + (y.g - x.g) * k, b: x.b + (y.b - x.b) * k };
    });
    out.set(id, { ...frame, leds });
  }
  return out;
}

