// A GIF or a short video as the picture of an overlay (lib/overlays.js).
//
// The file itself is never kept. When the owner picks one, the browser reads
// it once (lib/overlayMediaLoad.js) and the project keeps a small strip of
// frames at the overlay's resolution:
//
//   picture = { kind: 'placed', mode: 'media', ..., media: {
//     name, width, height,          // the grid every frame is drawn on (at most 24 by 24)
//     delays: [ms, ...],            // how long each frame shows
//     data } }                      // base64 of RGB bytes, frame after frame, row after row
//
// Because the strip is what is stored, what the preview shows and what the 20
// second card recording is made from are the same pixels, and any time `t`
// picks the same frame every time: the clip loops on its own length, and the
// frame at `t` is found by adding up the delays (mediaFrameIndexAt). Nothing
// here depends on a clock, a decoder or a video element, so a recording made
// twice is identical.
//
// The frame is stretched over the overlay's frame (u and v run 0..1 across it),
// so a clip fits the box the owner drags and sizes. Inside a frame the colour
// is the clip's own; the picture's "brightness" (used by the Shape blend) is
// its luma.
//
// Every function here is pure; the decoded bytes are cached by the stored text.

export const OVERLAY_MEDIA_MAX_SIDE = 24;
export const OVERLAY_MEDIA_MAX_FRAMES = 96;
export const OVERLAY_MEDIA_MAX_BYTES = 160 * 1024; // raw RGB, all frames
export const OVERLAY_MEDIA_MAX_SECONDS = 20; // the card's recording loop
// A video is read on this computer and only its small strip is kept, so a big file
// is fine; a GIF is decoded whole, so it has a lower limit.
export const OVERLAY_MEDIA_MAX_FILE_BYTES = 1024 * 1024 * 1024;
export const OVERLAY_MEDIA_MAX_GIF_BYTES = 50 * 1024 * 1024;
export const OVERLAY_MEDIA_GRID_FPS = 10;
const MIN_DELAY_MS = 20;
const DEFAULT_DELAY_MS = 100;

const int = value => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : NaN);
const base64Length = bytes => 4 * Math.ceil(bytes / 3);

/** The sentences the owner sees when a file is refused. */
export const OVERLAY_MEDIA_WORDS = Object.freeze({
  notSupported: 'Choose a GIF, or a video (MP4, WebM or MOV) this browser can play.',
  tooBigFile: 'That video is over 1 GB. Choose a shorter or smaller one.',
  tooBigGif: 'That GIF is over 50 MB. Choose a smaller one, or a video.',
  unreadable: 'This browser could not read that file.',
  empty: 'That file has no pictures in it.',
  noDecoder: 'This browser cannot read GIF files. Choose a video instead.',
});
/** Said when a longer clip was loaded: it plays its beginning. */
export const overlayMediaTrimmedSentence = seconds => `That clip is ${Math.round(seconds)} seconds long. Its first ${OVERLAY_MEDIA_MAX_SECONDS} seconds play, the length of the card's recording.`;

/** The grid a clip is drawn on: its longer side is OVERLAY_MEDIA_MAX_SIDE. */
export function overlayMediaGrid(sourceWidth, sourceHeight) {
  const w = Number(sourceWidth), h = Number(sourceHeight);
  if (!(w > 0) || !(h > 0)) return { width: OVERLAY_MEDIA_MAX_SIDE, height: OVERLAY_MEDIA_MAX_SIDE };
  const long = OVERLAY_MEDIA_MAX_SIDE;
  return w >= h
    ? { width: long, height: Math.max(1, Math.round(long * h / w)) }
    : { width: Math.max(1, Math.round(long * w / h)), height: long };
}

/** A frame's delay as the browser plays it: a missing or tiny delay is 100 ms. */
export const cleanDelayMs = value => {
  const ms = int(value);
  return Number.isFinite(ms) && ms >= MIN_DELAY_MS ? Math.min(ms, 60000) : DEFAULT_DELAY_MS;
};

/** How many frames fit: the frame cap and the byte budget. */
export const overlayMediaMaxFrames = (width, height) => Math.max(1,
  Math.min(OVERLAY_MEDIA_MAX_FRAMES, Math.floor(OVERLAY_MEDIA_MAX_BYTES / Math.max(1, width * height * 3))));

/**
 * The frame showing at `seconds`, for frames lasting `delays` (ms) that loop.
 * Adding up the delays: a frame owns [start, start + delay). Deterministic.
 */
export function mediaFrameIndexAt(delays, seconds) {
  const list = Array.isArray(delays) ? delays : [];
  if (list.length <= 1) return 0;
  let total = 0;
  for (const delay of list) total += delay;
  if (!(total > 0)) return 0;
  const ms = Number.isFinite(seconds) ? (((seconds * 1000) % total) + total) % total : 0;
  let edge = 0;
  for (let index = 0; index < list.length; index += 1) {
    edge += list[index];
    if (ms < edge) return index;
  }
  return list.length - 1;
}

/** The clip's length in seconds. */
export const mediaDurationSeconds = media => (media?.delays || []).reduce((sum, delay) => sum + delay, 0) / 1000;

/**
 * Which times of a clip to keep. `delays` are the source's frame delays (a GIF);
 * the result is `[{ source, delay }]`: the source frame to take and how long it
 * shows. A source with no more frames than `maxFrames` is kept exactly. A
 * longer one is sampled on an even grid (at most OVERLAY_MEDIA_GRID_FPS a
 * second, at most `maxFrames` in all), each grid time taking the source frame
 * showing then (mediaFrameIndexAt).
 */
export function planMediaFrames(delays, maxFrames = OVERLAY_MEDIA_MAX_FRAMES) {
  const clean = (delays || []).map(cleanDelayMs);
  if (!clean.length) return [];
  if (clean.length <= maxFrames) return clean.map((delay, source) => ({ source, delay }));
  const total = clean.reduce((sum, delay) => sum + delay, 0);
  const count = Math.max(1, Math.min(maxFrames, Math.ceil(total / 1000 * OVERLAY_MEDIA_GRID_FPS)));
  const step = total / count;
  return Array.from({ length: count }, (_, k) => ({ source: mediaFrameIndexAt(clean, (k * step + step / 2) / 1000), delay: Math.max(MIN_DELAY_MS, Math.round(step)) }));
}

/** The times (seconds) a video is read at: an even grid over its length. */
export function planVideoTimes(durationSeconds, maxFrames = OVERLAY_MEDIA_MAX_FRAMES) {
  const length = Math.max(0, Number(durationSeconds) || 0);
  if (!(length > 0)) return { times: [0], delay: DEFAULT_DELAY_MS };
  const count = Math.max(1, Math.min(maxFrames, Math.ceil(length * OVERLAY_MEDIA_GRID_FPS)));
  const step = length / count;
  return { times: Array.from({ length: count }, (_, k) => (k + 0.5) * step), delay: Math.max(MIN_DELAY_MS, Math.round(step * 1000)) };
}

const toBase64 = bytes => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/**
 * The stored form of a clip. `frames` are `Uint8Array`s of RGB (width * height
 * * 3 each) with `delays` (ms). Throws a sentence-sized Error when it will not fit.
 */
export function buildOverlayMedia({ name = '', width, height, delays, frames }) {
  const frameBytes = width * height * 3;
  if (!frames?.length || frames.length !== delays?.length) throw new Error(OVERLAY_MEDIA_WORDS.empty);
  if (frames.length > overlayMediaMaxFrames(width, height)) throw new Error(OVERLAY_MEDIA_WORDS.unreadable);
  const all = new Uint8Array(frames.length * frameBytes);
  frames.forEach((frame, index) => all.set(frame.subarray(0, frameBytes), index * frameBytes));
  return normalizeOverlayMedia({
    name, width, height, delays: delays.map(cleanDelayMs), data: toBase64(all),
  });
}

/** A clip as stored, or null when it is not a whole clip. Cheap: the bytes are not read. */
export function normalizeOverlayMedia(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const width = int(raw.width), height = int(raw.height);
  const side = OVERLAY_MEDIA_MAX_SIDE;
  if (!(width >= 1 && width <= side && height >= 1 && height <= side)) return null;
  if (!Array.isArray(raw.delays) || !raw.delays.length || raw.delays.length > OVERLAY_MEDIA_MAX_FRAMES) return null;
  if (typeof raw.data !== 'string') return null;
  const bytes = raw.delays.length * width * height * 3;
  if (bytes > OVERLAY_MEDIA_MAX_BYTES || raw.data.length !== base64Length(bytes)) return null;
  return {
    name: String(raw.name || '').trim().slice(0, 60),
    width, height,
    delays: raw.delays.map(cleanDelayMs),
    data: raw.data,
  };
}

const cache = new Map();
const CACHE_LIMIT = 8;

/** The clip's bytes (RGB, frame after frame), or null when its text is damaged. Cached. */
export function decodeOverlayMedia(media) {
  if (!media) return null;
  const hit = cache.get(media.data);
  if (hit) return hit;
  let bytes = null;
  try {
    const text = atob(media.data);
    bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  } catch { return null; }
  if (bytes.length !== media.delays.length * media.width * media.height * 3) return null;
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(media.data, bytes);
  return bytes;
}

/**
 * The clip under frame position `u`, `v` (0..1) at `seconds`: `{ rgb, level }`
 * with `level` the luma 0..1, or null when the clip cannot be read. The pixel
 * is mixed from its four neighbours so a 24 pixel grid is not blocky.
 */
export function overlayMediaSample(media, u, v, seconds = 0) {
  const bytes = decodeOverlayMedia(media);
  if (!bytes) return null;
  const { width, height } = media;
  const base = mediaFrameIndexAt(media.delays, seconds) * width * height * 3;
  const x = Math.max(0, Math.min(width - 1, u * width - 0.5));
  const y = Math.max(0, Math.min(height - 1, v * height - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const at = (px, py, c) => bytes[base + (py * width + px) * 3 + c];
  const rgb = [0, 1, 2].map(c => Math.round(
    (at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx) * (1 - fy) + (at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx) * fy));
  return { rgb, level: (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 };
}

import { takeById } from './paintTake.js';
const takeKey = id => { const take = takeById(id); return take ? [take.durationMs, take.events.length] : null; };

/** A short stand-in for a picture's text, for keys that must not hold the whole strip. */
export function overlayPictureKey(picture) {
  const media = picture?.media;
  // A take's light is its content, which a re-recorded take under one id changes.
  if (picture?.mode === 'take') return JSON.stringify([picture, takeKey(picture.takeId)]);
  if (!media) return JSON.stringify(picture);
  const { media: _strip, ...rest } = picture;
  const d = media.data;
  return JSON.stringify([rest, media.name, media.width, media.height, media.delays, d.length, d.slice(0, 48), d.slice(d.length >> 1, (d.length >> 1) + 48), d.slice(-48)]);
}
