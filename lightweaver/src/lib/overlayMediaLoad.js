// Reading a GIF or a video file into the strip an overlay keeps (lib/overlayMedia.js).
// This is the only part that touches the browser; the strip it returns is
// plain data, and everything after it is deterministic.
//
// GIF: ImageDecoder gives every frame and its delay. Where a browser has no
// ImageDecoder, a GIF's delays are read from the file itself and an <img>,
// which animates natively, is drawn to a canvas at those times.
// Video: a muted, hidden <video> is sought to an even grid of times and each
// picture is drawn to a canvas. Nothing is played in real time.

import {
  OVERLAY_MEDIA_MAX_FILE_BYTES, OVERLAY_MEDIA_MAX_GIF_BYTES, OVERLAY_MEDIA_MAX_SECONDS, OVERLAY_MEDIA_WORDS, buildOverlayMedia, cleanDelayMs,
  overlayMediaGrid, overlayMediaMaxFrames, overlayMediaTrimmedSentence, planMediaFrames, planVideoTimes,
} from './overlayMedia.js';

const isGif = file => file.type === 'image/gif' || /\.gif$/i.test(file.name || '');
const isVideo = file => /^video\//.test(file.type || '') || /\.(mp4|m4v|webm|mov)$/i.test(file.name || '');

export const OVERLAY_MEDIA_ACCEPT = 'image/gif,video/mp4,video/webm,video/quicktime,.gif,.mp4,.m4v,.webm,.mov';
/** Whether a file is one an overlay can play, by its type or name. */
export const isOverlayMediaFile = file => Boolean(file) && (isGif(file) || isVideo(file));

/** The delays (ms) of a GIF's frames, read from its bytes; [] when it is not a GIF. */
export function gifFrameDelays(bytes) {
  const out = [];
  if (!bytes || bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 3)) !== 'GIF') return out;
  let i = 13;
  if (bytes[10] & 0x80) i += 3 * (1 << ((bytes[10] & 7) + 1));
  let pending = 0;
  while (i < bytes.length) {
    const block = bytes[i];
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[i + 1];
      if (label === 0xf9 && bytes[i + 2] >= 4) pending = (bytes[i + 4] | (bytes[i + 5] << 8)) * 10;
      i += 2;
      while (i < bytes.length && bytes[i] !== 0) i += bytes[i] + 1;
      i += 1;
    } else if (block === 0x2c) {
      out.push(pending);
      pending = 0;
      const flags = bytes[i + 9];
      i += 10;
      if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
      i += 1;
      while (i < bytes.length && bytes[i] !== 0) i += bytes[i] + 1;
      i += 1;
    } else break;
  }
  return out;
}

function gridCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  return { canvas, context };
}

function readRgb(context, draw, width, height) {
  context.fillStyle = 'black';
  context.fillRect(0, 0, width, height);
  draw(context, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; }
  return rgb;
}

async function readGifWithDecoder(file) {
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type: 'image/gif' });
  await decoder.tracks.ready;
  const count = decoder.tracks.selectedTrack.frameCount;
  const frames = [];
  const delays = [];
  let grid = null;
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    const { image } = await decoder.decode({ frameIndex: index });
    const delay = cleanDelayMs((image.duration || 0) / 1000);
    total += delay;
    // Past the length an overlay plays, only the clip's own length still matters.
    if (total > OVERLAY_MEDIA_MAX_SECONDS * 1000 && frames.length) { image.close(); continue; }
    grid = grid || { ...overlayMediaGrid(image.displayWidth, image.displayHeight) };
    grid.surface = grid.surface || gridCanvas(grid.width, grid.height);
    frames.push(readRgb(grid.surface.context, (context, w, h) => context.drawImage(image, 0, 0, w, h), grid.width, grid.height));
    delays.push(delay);
    image.close();
  }
  decoder.close();
  return { grid, frames, delays, seconds: total / 1000 };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(OVERLAY_MEDIA_WORDS.unreadable));
    image.src = url;
  });
}

// No ImageDecoder: read the delays from the file, then draw the animating
// <img> at those times. It takes as long as the GIF does.
async function readGifByImage(file) {
  const all = gifFrameDelays(new Uint8Array(await file.arrayBuffer())).map(cleanDelayMs);
  const total = all.reduce((sum, delay) => sum + delay, 0);
  if (!all.length) throw new Error(OVERLAY_MEDIA_WORDS.unreadable);
  let kept = 0;
  const delays = all.filter((delay, index) => { kept += delay; return index === 0 || kept <= OVERLAY_MEDIA_MAX_SECONDS * 1000; });
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const grid = overlayMediaGrid(image.naturalWidth, image.naturalHeight);
    const surface = gridCanvas(grid.width, grid.height);
    document.body.appendChild(image);
    image.hidden = true;
    const frames = [];
    const started = performance.now();
    let edge = 0;
    for (const delay of delays) {
      const wait = started + edge + delay / 2 - performance.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      frames.push(readRgb(surface.context, (context, w, h) => context.drawImage(image, 0, 0, w, h), grid.width, grid.height));
      edge += delay;
    }
    image.remove();
    return { grid, frames, delays, seconds: total / 1000 };
  } finally { URL.revokeObjectURL(url); }
}

async function readVideo(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.hidden = true;
  const once = (name) => new Promise((resolve, reject) => {
    const done = () => { video.removeEventListener(name, done); video.removeEventListener('error', fail); resolve(); };
    const fail = () => { video.removeEventListener(name, done); video.removeEventListener('error', fail); reject(new Error(OVERLAY_MEDIA_WORDS.notSupported)); };
    video.addEventListener(name, done);
    video.addEventListener('error', fail);
  });
  try {
    document.body.appendChild(video);
    const ready = once('loadeddata');
    video.src = url;
    await ready;
    const whole = Number.isFinite(video.duration) ? video.duration : 0;
    const length = Math.min(whole, OVERLAY_MEDIA_MAX_SECONDS);
    const grid = overlayMediaGrid(video.videoWidth, video.videoHeight);
    const surface = gridCanvas(grid.width, grid.height);
    const plan = planVideoTimes(length, overlayMediaMaxFrames(grid.width, grid.height));
    const frames = [];
    for (const time of plan.times) {
      const seeked = once('seeked');
      video.currentTime = time;
      await seeked;
      frames.push(readRgb(surface.context, (context, w, h) => context.drawImage(video, 0, 0, w, h), grid.width, grid.height));
    }
    return { grid, frames, delays: frames.map(() => plan.delay), seconds: whole };
  } finally { video.remove(); URL.revokeObjectURL(url); }
}

/**
 * Read a file the owner chose into the stored strip (a `media` record).
 * Rejects with an Error whose message is the sentence to show. `onNote` gets a
 * sentence when the clip loaded but only its beginning plays.
 */
export async function readOverlayMediaFile(file, { onNote = null } = {}) {
  if (!file) throw new Error(OVERLAY_MEDIA_WORDS.notSupported);
  if (file.size > OVERLAY_MEDIA_MAX_FILE_BYTES) throw new Error(OVERLAY_MEDIA_WORDS.tooBigFile);
  if (isGif(file) && file.size > OVERLAY_MEDIA_MAX_GIF_BYTES) throw new Error(OVERLAY_MEDIA_WORDS.tooBigGif);
  let read;
  if (isGif(file)) read = typeof ImageDecoder === 'function' ? await readGifWithDecoder(file) : await readGifByImage(file);
  else if (isVideo(file)) read = await readVideo(file);
  else throw new Error(OVERLAY_MEDIA_WORDS.notSupported);
  if (!read.frames.length) throw new Error(OVERLAY_MEDIA_WORDS.empty);
  const { grid } = read;
  if (read.seconds > OVERLAY_MEDIA_MAX_SECONDS + 0.05) onNote?.(overlayMediaTrimmedSentence(read.seconds));
  // Keep every frame of a short GIF; thin a long one to the room the project has.
  const keep = planMediaFrames(read.delays, overlayMediaMaxFrames(grid.width, grid.height));
  return buildOverlayMedia({
    name: file.name, width: grid.width, height: grid.height,
    delays: keep.map(item => item.delay), frames: keep.map(item => read.frames[item.source]),
  });
}
