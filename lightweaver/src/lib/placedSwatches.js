// The placed look as swatches in the Layout Pattern panel: six small pictures,
// a sweep and rings in each of the three palettes, each drawn from the look it
// would turn on. The live look stays in canvas/mirrorEcho.js.

import { PLACED_LOOK_PALETTES, normalizePlacedLook, placedLookStops } from './placedLook.js';
import { colourEffects } from './overlayEffects.js';
import { isSampledPicture, overlayPictureUrl } from './overlayPicture.js';
import { overlayPictureKey } from './overlayMedia.js';
import { OVERLAY_LOOPS } from './overlayLoops.js';
import { clipName } from './overlayClips.js';
import { takeById, takeList, takePicture, takeThumbnail } from './paintTake.js';

const MODES = ['sweep', 'rings'];
const STOP_COUNT = 16;

const capital = word => word.charAt(0).toUpperCase() + word.slice(1);

// Stills of loops and videos, drawn once each (a moment in, where most have opened up).
const stills = new Map();
const STILL_SECONDS = 6;
const stillKey = (look, effects) => `${overlayPictureKey({ mode: look.mode, loop: look.loop, media: look.media })}|${JSON.stringify(effects || null)}`;
function pictureStill(look, effects) {
  if (look.mode === 'live') return null; // a shared tab has no still of its own
  const key = stillKey(look, effects);
  if (!stills.has(key)) {
    if (stills.size > 200) stills.delete(stills.keys().next().value);
    const url = overlayPictureUrl(look, { t: STILL_SECONDS, effects });
    stills.set(key, url ? `url(${url}) center / 100% 100% no-repeat` : null);
  }
  return stills.get(key);
}

const loopContent = loop => ({ mode: 'loop', loop: loop.id, media: null });

// Only the twelve fixed pictures are eligible. An early drawer open fills the
// same cache synchronously, so the next idle turn has nothing left to draw.
let stopPreparing;
export function prepareLoopStills(visible, host = globalThis) {
  const shown = () => host.document?.visibilityState === 'visible' && !host.document.hidden && visible();
  if (typeof host.requestIdleCallback !== 'function' || typeof host.cancelIdleCallback !== 'function'
    || typeof host.requestAnimationFrame !== 'function' || typeof host.cancelAnimationFrame !== 'function' || !shown()) return;
  let index = 0;
  const next = () => {
    while (index < OVERLAY_LOOPS.length) {
      const picture = normalizePlacedLook(loopContent(OVERLAY_LOOPS[index]));
      if (!stills.has(stillKey(picture))) return picture;
      index++;
    }
    return null;
  };
  if (!next()) return;
  stopPreparing?.();
  let frame, idle;
  let turns = OVERLAY_LOOPS.length * 3; // Stop even on a perpetually busy page.
  const stop = () => {
    if (stopPreparing !== stop) return;
    stopPreparing = null;
    if (frame != null) host.cancelAnimationFrame(frame);
    if (idle != null) host.cancelIdleCallback(idle);
  };
  const step = deadline => {
    if (stopPreparing !== stop) return;
    frame = idle = null;
    if (!shown()) return stop();
    const picture = next();
    if (!picture) return stop();
    try {
      if (deadline && !deadline.didTimeout && deadline.timeRemaining() >= 6
        && !host.navigator?.scheduling?.isInputPending?.({ includeContinuous: true })) {
        if (!pictureStill(picture)) {
          stills.delete(stillKey(picture)); // Let the visible drawer try again.
          return stop();
        }
      }
      if (!turns-- || !next()) return stop();
      idle = host.requestIdleCallback(step);
    } catch { stop(); } // Unavailable idle or canvas APIs must not block the drawer.
  };
  stopPreparing = stop;
  // Yield the initial Layout frame before requesting any idle work.
  frame = host.requestAnimationFrame(() => step());
  return stop;
}

/**
 * One repeat of a placed look as a CSS gradient: a sweep runs left to right,
 * rings run from the centre out. Each stop is the full colour scaled by its
 * brightness, so the dark parts of the picture are dark here too. A loop or a
 * video is a still of itself.
 */
export function placedLookGradient(look, effects = null) {
  // A painted take: its strokes, drawn small (lib/paintTake.js).
  if (look?.mode === 'take') return takeThumbnail(takeById(look.takeId));
  const still = isSampledPicture(look) ? pictureStill(look, effects) : null;
  if (still) return still;
  // An overlay's Hue and Tint show in its thumbnail (lib/overlayEffects.js).
  const recolour = colourEffects(effects) || (sample => sample);
  const stops = placedLookStops(look, 0, STOP_COUNT)
    .map(stop => ({ ...recolour({ rgb: stop.rgb.map(channel => channel * stop.level), level: stop.level }), offset: stop.offset }))
    .map(stop => `rgb(${stop.rgb.map(channel => Math.round(channel)).join(', ')}) ${(stop.offset * 100).toFixed(1)}%`)
    .join(', ');
  return look.mode === 'rings' ? `radial-gradient(circle closest-side, ${stops})` : `linear-gradient(90deg, ${stops})`;
}

// Sweep then rings for each palette: sweep-ember, rings-ember, sweep-tide, ...
export const PLACED_SWATCHES = Object.freeze(Object.keys(PLACED_LOOK_PALETTES).flatMap(palette => MODES.map(mode => {
  const colours = PLACED_LOOK_PALETTES[palette];
  return Object.freeze({
    id: `${mode}-${palette}`,
    // What a drag carries, so a lifted pattern swatch and a lifted placed swatch never share an id.
    dragId: `placed-${mode}-${palette}`,
    mode,
    palette,
    colours,
    label: `Placed ${mode}, ${palette}`,
    title: `${capital(mode)}, ${palette}. Click to play it over the artwork, or drag it onto a layer.`,
    gradient: placedLookGradient(normalizePlacedLook({ mode, colours })),
  });
})));

/**
 * The strips a placed look is fitted to. `targetIds` names them (a layer's
 * strips, the selected strips, a drop target); with none, or none that exist,
 * it is every strip that is showing.
 */
export function placedFitStrips({ strips = [], hidden = {}, targetIds = null } = {}) {
  if (targetIds?.length) {
    const wanted = new Set(targetIds);
    const picked = strips.filter(strip => wanted.has(strip.id));
    if (picked.length) return picked;
  }
  return strips.filter(strip => !hidden[strip.id]);
}

/**
 * The placed look a swatch makes. With one already on, only its mode and
 * colours (or its loop or video) change and the frame and dials stay, unless `refit` asks for a frame
 * fitted to `fitStrips` again (a drop on a layer or a strip).
 */
export function placedLookFromSwatch(current, swatch, fitStrips = [], { refit = false } = {}) {
  const base = swatch.content || { mode: swatch.mode, colours: swatch.colours.map(colour => [...colour]) };
  if (current && !refit) return normalizePlacedLook({ ...current, ...base });
  if (current) return normalizePlacedLook({ ...current, ...base, frame: undefined }, { strips: fitStrips });
  return normalizePlacedLook(base, { strips: fitStrips });
}

/**
 * The owner's saved overlay presets (lib/overlayPresets.js) as placed
 * swatches, after the six built-in ones. Each carries its `preset`; its
 * picture shows with its Hue and Tint.
 */
export function presetSwatches(presets = []) {
  return (presets || []).map(preset => {
    const look = normalizePlacedLook(preset.picture || {});
    return Object.freeze({
      id: `preset-${preset.id}`,
      dragId: `placed-preset-${preset.id}`,
      mode: look.mode,
      colours: look.colours,
      label: preset.name,
      title: `${preset.name}. Click to play it over the artwork, or drag it onto a layer.`,
      gradient: placedLookGradient(look, preset.effects || null),
      preset,
    });
  });
}

// A tile that is a whole picture (a loop or a video): `content` is what it puts
// in the overlay. Dropped on an overlay, only the picture changes; its frame,
// blend, amount, colour tones and effects stay.
const contentSwatch = (id, label, title, content, more = {}) => Object.freeze({
  id, dragId: `placed-${id}`, mode: content.mode, colours: [], label, title, content,
  gradient: placedLookGradient(normalizePlacedLook(content)), ...more,
});

/** The ready loops as tiles, in shelf order. */
export const loopTileSwatches = () => OVERLAY_LOOPS.map(loop => contentSwatch(`loop-${loop.id}`, loop.name,
  `${loop.name}. ${loop.note}. Click to play it over the artwork, or drag it onto a layer.`, loopContent(loop)));

/** The owner's videos and GIFs (lib/overlayClips.js) as tiles. */
export const clipTileSwatches = clips => clips.map(clip => contentSwatch(`clip-${clip.id}`, clipName(clip.media),
  `${clip.media.name || 'Clip'}. Click to play it over the artwork, or drag it onto a layer. Right-click for more.`,
  { mode: 'media', media: clip.media, loop: null }, { clipId: clip.id, used: clip.used === true }));

/**
 * The owner's takes (lib/paintTake.js) as placed swatches, newest first, for
 * the Overlays tab's "Yours". Each one is a preset: a click or a drop makes an
 * overlay of Add light playing that take.
 */
export function takeTileSwatches(state) {
  return takeList(state).reverse().map(take => Object.freeze({
    id: `take-${take.id}`,
    dragId: `placed-take-${take.id}`,
    mode: 'take',
    colours: [take.colour, take.colour],
    label: take.name,
    title: `${take.name}. Click to play it on the artwork, or drag it onto a layer.`,
    gradient: takeThumbnail(take),
    preset: { id: take.id, name: take.name, picture: takePicture(take.id, take.fold, 0), amount: 1, blend: 'add' },
  }));
}
