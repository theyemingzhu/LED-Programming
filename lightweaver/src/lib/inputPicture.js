// A moving picture as an input: a video file played silently, or the
// computer's camera. Each frame is shrunk to a small grid (32 by 18) and read
// for three things, which fill the reaction's three levels:
//
//   low    Light     how bright the picture is overall
//   middle Movement  how much of it changed since the last frame
//   high   Change    how much changed sharply (a cut, a flash, a hand moving fast)
//
// Movement and Change are scaled against the strongest of the last 20 seconds,
// so a still room and a busy one both use the whole range. Every level goes
// through a follower that rises quickly, falls slowly and never rises more than
// 3 times a second. The camera picture never leaves this computer: only the
// three numbers are kept.

import { createAutoGain, createLevelFollower } from './lightInputs.js';

const GRID_ROWS = 18; // a 16:9 picture, 32 across
export const PICTURE_GRID = Object.freeze({ width: 32, height: GRID_ROWS });
const SHARP_CHANGE = 0.16; // a pixel whose brightness moved this much counts as Change

export const PICTURE_WORDS = Object.freeze({
  cameraRefused: "Studio can't see: the camera was not allowed.",
  cameraUnavailable: "Studio can't see: this browser has no camera access.",
  fileUnreadable: 'This browser could not play that video. Choose an MP4, WebM or MOV.',
});

const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Reads RGBA frames of one fixed size and returns the three levels for each. */
export function createPictureLevels() {
  let previous = null;
  const motionGain = createAutoGain({ memoryS: 20, floor: 0.004 });
  const changeGain = createAutoGain({ memoryS: 20, floor: 0.01 });
  const light = createLevelFollower({ riseS: 0.25, fallS: 0.6 });
  const movement = createLevelFollower({ riseS: 0.08, fallS: 0.5 });
  const change = createLevelFollower({ riseS: 0.04, fallS: 0.35 });
  return {
    // `rgba` a Uint8ClampedArray of width*height*4, `t` seconds, `dt` seconds since the last frame.
    step(rgba, t, dt) {
      const count = Math.floor((rgba?.length || 0) / 4);
      if (count === 0) return { bass: light.step(0, t, dt), mid: movement.step(0, t, dt), hi: change.step(0, t, dt) };
      const current = new Float32Array(count);
      let sum = 0;
      for (let i = 0; i < count; i += 1) {
        const value = luma(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
        current[i] = value;
        sum += value;
      }
      let moved = 0;
      let sharp = 0;
      if (previous && previous.length === count) {
        for (let i = 0; i < count; i += 1) {
          const delta = Math.abs(current[i] - previous[i]);
          moved += delta;
          if (delta >= SHARP_CHANGE) sharp += 1;
        }
        moved /= count;
        sharp /= count;
      }
      previous = current;
      return {
        bass: light.step(sum / count, t, dt),
        mid: movement.step(motionGain.step(moved, dt), t, dt),
        hi: change.step(changeGain.step(sharp, dt), t, dt),
      };
    },
  };
}

function cameraFailure(error) {
  const name = String(error?.name || '');
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return PICTURE_WORDS.cameraRefused;
  return PICTURE_WORDS.cameraUnavailable;
}

/**
 * The engine. `file` plays a video file silently on a loop; without one the
 * camera is opened. start() resolves to { ok } or { ok: false, message }.
 * The playing video element is offered through `onVideo` so a screen can show
 * a small preview of what the lights are following.
 */
export function createPictureInput({
  file = null,
  onBands = () => {},
  onVideo = () => {},
  doc = typeof document !== 'undefined' ? document : null,
  getUserMedia = constraints => navigator.mediaDevices.getUserMedia(constraints),
  createObjectURL = blob => URL.createObjectURL(blob),
  revokeObjectURL = url => URL.revokeObjectURL(url),
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  requestFrame = callback => globalThis.requestAnimationFrame(callback),
  cancelFrame = handle => globalThis.cancelAnimationFrame(handle),
} = {}) {
  let session = null;
  let generation = 0;

  function release(active) {
    if (!active) return;
    try { if (active.frame != null) cancelFrame(active.frame); } catch { /* gone */ }
    try { active.stream?.getTracks?.().forEach(track => track.stop()); } catch { /* gone */ }
    try { active.video?.pause?.(); } catch { /* gone */ }
    try { if (active.video) { active.video.removeAttribute?.('src'); active.video.srcObject = null; active.video.load?.(); } } catch { /* gone */ }
    try { if (active.url) revokeObjectURL(active.url); } catch { /* gone */ }
    onVideo(null);
  }

  async function start() {
    if (session) return { ok: true };
    if (!doc?.createElement) return { ok: false, message: file ? PICTURE_WORDS.fileUnreadable : PICTURE_WORDS.cameraUnavailable };
    const mine = ++generation;
    const active = { video: null, stream: null, url: null, frame: null };
    session = active;
    try {
      const video = doc.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.setAttribute?.('playsinline', '');
      video.loop = true;
      active.video = video;
      if (file) {
        active.url = createObjectURL(file);
        video.src = active.url;
      } else {
        try {
          active.stream = await getUserMedia({ video: { width: { ideal: 320 }, height: { ideal: 180 } }, audio: false });
        } catch (error) {
          if (session === active) session = null;
          release(active);
          return { ok: false, message: cameraFailure(error) };
        }
        video.srcObject = active.stream;
      }
      if (generation !== mine || session !== active) { release(active); return { ok: false, message: '' }; }
      await video.play();
      if (generation !== mine || session !== active) { release(active); return { ok: false, message: '' }; }
      onVideo(video);
      const canvas = doc.createElement('canvas');
      canvas.width = PICTURE_GRID.width;
      canvas.height = PICTURE_GRID.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const levels = createPictureLevels();
      const startedAt = now();
      let last = startedAt;
      let lastEmit = Number.NEGATIVE_INFINITY;
      const tick = () => {
        if (session !== active) return;
        const at = now();
        if (at - lastEmit >= 31 && video.readyState >= 2) {
          const dt = Math.max(0.001, Math.min(1, (at - last) / 1000));
          last = at;
          lastEmit = at;
          try {
            context.drawImage(video, 0, 0, PICTURE_GRID.width, PICTURE_GRID.height);
            const frame = context.getImageData(0, 0, PICTURE_GRID.width, PICTURE_GRID.height).data;
            const next = levels.step(frame, (at - startedAt) / 1000, dt);
            onBands({ ...next, energy: (next.bass + next.mid + next.hi) / 3 });
          } catch { /* one unreadable frame is skipped */ }
        }
        if (session === active) active.frame = requestFrame(tick);
      };
      active.frame = requestFrame(tick);
      return { ok: true };
    } catch {
      if (session === active) session = null;
      release(active);
      return { ok: false, message: file ? PICTURE_WORDS.fileUnreadable : PICTURE_WORDS.cameraUnavailable };
    }
  }

  function stop() {
    generation += 1;
    const active = session;
    session = null;
    release(active);
  }

  return { start, stop, isActive: () => session !== null };
}
