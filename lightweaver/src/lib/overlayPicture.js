// An overlay's picture as pixels, for drawing it (the artwork, thumbnails).
// Loops, videos and GIFs, and a shared tab are pictures of their own: they are
// sampled exactly as the lights sample them, so what is drawn behind the
// strips is what the lights show. Sweeps and rings are drawn as gradients
// (placedLookStops) and do not need this.
import { placedLookSample } from './placedLook.js';
import { colourEffects } from './overlayEffects.js';

const FLAT_FRAME = Object.freeze({ x: 0.5, y: 0.5, halfWidth: 0.5, halfHeight: 0.5, turn: 0 });

export const isSampledPicture = picture => picture?.mode === 'loop' || picture?.mode === 'media' || picture?.mode === 'live';

/** The picture at `t` seconds as `{ width, height, data }` RGBA bytes, its colour effects in it. */
export function overlayPicturePixels(picture, { width = 40, height = 26, t = 0, effects = null } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  const flat = { ...picture, frame: FLAT_FRAME };
  const recolour = colourEffects(effects);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const found = placedLookSample(flat, { x: (x + 0.5) / width, y: (y + 0.5) / height }, t);
      const sample = recolour ? recolour(found) : found;
      if (sample) { data[at] = sample.rgb[0]; data[at + 1] = sample.rgb[1]; data[at + 2] = sample.rgb[2]; }
      data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

/** The picture as an image address, or '' where there is no canvas. */
export function overlayPictureUrl(picture, options = {}) {
  if (typeof document === 'undefined') return '';
  const pixels = overlayPicturePixels(picture, options);
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  return canvas.toDataURL();
}
