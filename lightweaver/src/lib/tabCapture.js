// Sharing a browser tab with Studio: whatever plays in it (Strudel and Hydra, a
// music visualiser, YouTube, a video) becomes light. The browser asks which tab
// to share, and can send the tab's sound along with its picture.
//
//   picture  shrunk to a small grid about 30 times a second and written to
//            lib/liveTabFrame.js, where a Live tab overlay reads it, so each LED
//            takes the tab's colour at its spot in the artwork.
//   sound    offered to the "A browser tab" input (lib/inputTab.js), which
//            follows it with the same analyser the microphone uses.
//
// One share serves both. Each user says it holds the share ('overlay',
// 'sound'); the share ends when the last one lets go, when the person presses
// Stop sharing, or when the tab closes. Nothing is recorded or sent anywhere
// unless Record is pressed, and then only the small grid is kept, as an
// ordinary overlay clip (lib/overlayMedia.js), which the card plays as part of
// the comp's recording.
//
// Everything the browser provides is injected, so this is testable without one.

import { buildOverlayMedia, overlayMediaGrid, overlayMediaMaxFrames } from './overlayMedia.js';
import { PICTURE_GRID } from './inputPicture.js';
import { setLiveTabFrame } from './liveTabFrame.js';

export const TAB_RECORD_FPS = 10;
export const TAB_FRAME_INTERVAL_MS = 31;

export const TAB_WORDS = Object.freeze({
  refused: '',
  unavailable: "This browser can't share a tab. Use Chrome or Edge on a computer.",
  failed: 'The tab could not be shared.',
  ended: 'The tab stopped sharing.',
  noAudio: 'Sharing the picture only. To follow its sound too, share again and turn on "Also share tab audio".',
  recordName: 'Tab recording',
});

const SURFACE_LABEL = { browser: 'Shared tab', window: 'Shared window', monitor: 'Shared screen' };

function failureFor(error) {
  const name = String(error?.name || '');
  // Cancelling the browser's chooser is a choice, not an error.
  if (name === 'NotAllowedError' || name === 'AbortError') return TAB_WORDS.refused;
  if (name === 'NotSupportedError' || name === 'TypeError' || name === 'NotFoundError') return TAB_WORDS.unavailable;
  return TAB_WORDS.failed;
}

export function createTabCapture({
  getDisplayMedia = typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia
    ? constraints => navigator.mediaDevices.getDisplayMedia(constraints) : null,
  doc = typeof document !== 'undefined' ? document : null,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  requestFrame = callback => globalThis.requestAnimationFrame(callback),
  cancelFrame = handle => globalThis.cancelAnimationFrame(handle),
  publish = setLiveTabFrame,
} = {}) {
  let state = { sharing: false, asking: false, label: '', hasAudio: false, error: '', recording: null };
  let session = null;
  let generation = 0;
  const holders = new Set();
  const listeners = new Set();
  const levelListeners = new Set();
  const set = patch => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };

  function end(active, error = '') {
    if (!active) return;
    try { if (active.frame != null) cancelFrame(active.frame); } catch { /* gone */ }
    try { active.stream?.getTracks?.().forEach(track => track.stop()); } catch { /* gone */ }
    try { active.video?.pause?.(); } catch { /* gone */ }
    try { if (active.video) active.video.srcObject = null; } catch { /* gone */ }
    if (active.record) { const { reject } = active.record; active.record = null; reject?.(new Error(TAB_WORDS.ended)); }
    if (session === active) {
      session = null;
      holders.clear();
      publish(null);
      set({ sharing: false, asking: false, label: '', hasAudio: false, error, recording: null });
    }
  }

  function startFrames(active) {
    const video = active.video;
    const sizeOf = () => overlayMediaGrid(video.videoWidth, video.videoHeight);
    let grid = sizeOf();
    const canvas = doc.createElement('canvas');
    canvas.width = grid.width; canvas.height = grid.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const small = doc.createElement('canvas');
    small.width = PICTURE_GRID.width; small.height = PICTURE_GRID.height;
    const smallContext = small.getContext('2d', { willReadFrequently: true });
    let last = Number.NEGATIVE_INFINITY;
    const tick = () => {
      if (session !== active) return;
      const at = now();
      if (at - last >= TAB_FRAME_INTERVAL_MS && video.readyState >= 2) {
        last = at;
        try {
          const next = sizeOf();
          if (next.width !== grid.width || next.height !== grid.height) {
            grid = next; canvas.width = grid.width; canvas.height = grid.height;
          }
          context.drawImage(video, 0, 0, grid.width, grid.height);
          const rgba = context.getImageData(0, 0, grid.width, grid.height).data;
          const rgb = new Uint8Array(grid.width * grid.height * 3);
          for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; }
          publish({ width: grid.width, height: grid.height, rgb, at });
          if (active.record) keepForRecord(active, { width: grid.width, height: grid.height, rgb }, at);
          if (levelListeners.size) {
            smallContext.drawImage(video, 0, 0, PICTURE_GRID.width, PICTURE_GRID.height);
            const picture = smallContext.getImageData(0, 0, PICTURE_GRID.width, PICTURE_GRID.height).data;
            for (const listener of [...levelListeners]) listener(picture, at);
          }
        } catch { /* one unreadable frame is skipped */ }
      }
      if (session === active) active.frame = requestFrame(tick);
    };
    active.frame = requestFrame(tick);
  }

  function keepForRecord(active, frame, at) {
    const record = active.record;
    const step = 1000 / TAB_RECORD_FPS;
    if (record.frames.length && (frame.width !== record.width || frame.height !== record.height)) { finishRecord(active); return; }
    if (at < record.nextAt) return;
    record.width = frame.width; record.height = frame.height;
    record.frames.push(frame.rgb);
    record.nextAt = Math.max(record.nextAt + step, at + step * 0.5);
    const limit = overlayMediaMaxFrames(frame.width, frame.height);
    set({ recording: { seconds: record.frames.length / TAB_RECORD_FPS, of: limit / TAB_RECORD_FPS } });
    if (record.frames.length >= limit) finishRecord(active);
  }

  function finishRecord(active) {
    const record = active.record;
    if (!record) return;
    active.record = null;
    set({ recording: null });
    try {
      if (!record.frames.length) throw new Error(TAB_WORDS.failed);
      const delays = record.frames.map(() => 1000 / TAB_RECORD_FPS);
      record.resolve(buildOverlayMedia({ name: TAB_WORDS.recordName, width: record.width, height: record.height, delays, frames: record.frames }));
    } catch (error) { record.reject(error); }
  }

  return {
    getState: () => state,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    // Each picture as a 32 by 18 RGBA grid, for the picture levels (Light, Movement, Change).
    subscribePicture(listener) { levelListeners.add(listener); return () => { levelListeners.delete(listener); }; },
    // The tab's sound, or null when it was shared without it.
    audioTrack: () => session?.stream?.getAudioTracks?.()[0] || null,
    isSharing: () => session !== null,

    /** Ask for a tab (or reuse the one shared). Resolves to { ok } or { ok: false, message }. */
    async share(holder = 'overlay') {
      if (session) { holders.add(holder); return { ok: true }; }
      if (typeof getDisplayMedia !== 'function' || !doc?.createElement) {
        set({ error: TAB_WORDS.unavailable });
        return { ok: false, message: TAB_WORDS.unavailable };
      }
      const mine = ++generation;
      set({ asking: true, error: '' });
      let stream;
      try {
        stream = await getDisplayMedia({
          video: { frameRate: { ideal: 30 } },
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
          preferCurrentTab: false,
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'include',
          systemAudio: 'include',
        });
      } catch (error) {
        if (mine === generation) set({ asking: false, error: failureFor(error) });
        return { ok: false, message: failureFor(error) };
      }
      if (mine !== generation || session) {
        try { stream.getTracks().forEach(track => track.stop()); } catch { /* gone */ }
        if (session) { holders.add(holder); return { ok: true }; }
        return { ok: false, message: '' };
      }
      const videoTrack = stream.getVideoTracks?.()[0] || null;
      const active = { stream, video: null, frame: null, record: null };
      session = active;
      holders.add(holder);
      try {
        const video = doc.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        active.video = video;
        await video.play();
      } catch {
        end(active, TAB_WORDS.failed);
        return { ok: false, message: TAB_WORDS.failed };
      }
      if (session !== active) return { ok: false, message: '' };
      // The person pressed the browser's own Stop sharing, or closed the tab.
      videoTrack?.addEventListener?.('ended', () => end(active, TAB_WORDS.ended));
      const surface = videoTrack?.getSettings?.().displaySurface;
      const hasAudio = Boolean(stream.getAudioTracks?.().length);
      set({ sharing: true, asking: false, label: SURFACE_LABEL[surface] || SURFACE_LABEL.browser, hasAudio, error: '' });
      startFrames(active);
      return { ok: true };
    },

    /** One user lets go; the share ends when nobody holds it. */
    release(holder) {
      holders.delete(holder);
      if (!holders.size) end(session);
    },
    holds: holder => holders.has(holder),
    /** End the share for everyone. */
    stop() { generation += 1; end(session); if (state.asking) set({ asking: false }); },
    clearError() { if (state.error) set({ error: '' }); },

    /**
     * Keep the tab's picture as an overlay clip: up to the most frames a clip
     * holds, at TAB_RECORD_FPS. Resolves to the clip (lib/overlayMedia.js).
     */
    record() {
      const active = session;
      if (!active) return Promise.reject(new Error(TAB_WORDS.ended));
      if (active.record) return active.record.promise;
      let resolve, reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      active.record = { frames: [], width: 0, height: 0, nextAt: Number.NEGATIVE_INFINITY, resolve, reject, promise };
      set({ recording: { seconds: 0, of: 0 } });
      return promise;
    },
    /** Stop recording now and keep what was recorded. */
    finishRecording() { if (session?.record) finishRecord(session); },
  };
}

export const tabCapture = createTabCapture();
