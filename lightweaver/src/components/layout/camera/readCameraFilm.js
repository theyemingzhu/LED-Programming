// Plays a film quietly, hands its pictures to workers and gives back where the lights are.
// The film never leaves this computer.

const LONG_SIDE = 1280;
const PACE = 0.06;      // seconds of film between two pictures; about 15 a second is enough
const WORKERS = 2;
const WAITING_MAX = 6;  // pictures waiting for a worker before the film pauses
const HOLE = 0.13;      // a stretch without a picture that is worth going back for

export class CameraFilmError extends Error {}

const once = (video, name, ms) => new Promise((resolve, reject) => {
  const done = fail => { clearTimeout(timer); video.removeEventListener(name, good); video.removeEventListener('error', bad); if (fail) reject(new CameraFilmError('unreadable')); else resolve(); };
  const good = () => done(false), bad = () => done(true);
  const timer = setTimeout(bad, ms);
  video.addEventListener(name, good);
  video.addEventListener('error', bad);
});

// Shows the picture at `t` and gives back that picture's own time.
async function seek(video, t) {
  let own = t;
  const drawn = video.requestVideoFrameCallback
    ? new Promise(resolve => { const id = video.requestVideoFrameCallback((_, { mediaTime }) => { own = mediaTime; resolve(); }); setTimeout(() => { video.cancelVideoFrameCallback(id); resolve(); }, 1000); })
    : null;
  const there = once(video, 'seeked', 10000);
  video.currentTime = t + 0.001;
  await there;
  await drawn;
  return own;
}

function startWorkers() {
  return Array.from({ length: WORKERS }, () => ({
    worker: new Worker(new URL('./cameraMap.worker.js', import.meta.url), { type: 'module' }), busy: 0,
  }));
}

// Set on the worker itself. Kept as `answer: null` on our own object and filled in later, the
// production build took them for always empty and removed the calls, so no film was ever read.
function listen({ worker }, answer, fail) {
  worker.onmessage = ({ data }) => { if (data.type === 'error') fail(new Error(data.message)); else answer(data); };
  worker.onerror = event => fail(new Error(event.message || 'worker'));
}

/**
 * `ask` is { count, strips }, see fitPlaces. `onProgress` gets 0 to 1. Resolves to the fit, with
 * `still`: a canvas with the film's picture that `onFilm` belongs to.
 */
export async function readCameraFilm(file, ask, { signal, onProgress } = {}) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  let workers = [];
  let timer = 0;
  try {
    const opened = once(video, 'loadeddata', 20000);
    video.src = url;
    await opened;
    signal?.throwIfAborted();
    if (!video.videoWidth) throw new CameraFilmError('unreadable');
    const scale = Math.min(1, LONG_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const length = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;

    workers = startWorkers();
    const frames = [];
    let failed = null, wake = null;
    const busy = () => workers.reduce((sum, item) => sum + item.busy, 0);
    const fail = error => { failed ??= error; wake?.(); };
    signal?.addEventListener('abort', () => fail(signal.reason), { once: true });
    const until = ready => new Promise((resolve, reject) => {
      wake = () => { if (failed) reject(failed); else if (ready()) { wake = null; resolve(); } };
      wake();
    });
    for (const item of workers) {
      listen(item, ({ t, spots }) => { item.busy -= 1; frames.push({ t, spots }); wake?.(); }, fail);
      item.worker.postMessage({ type: 'start', width, height });
    }
    // A playing video may already be a picture further than the time it reports. A VideoFrame
    // carries its own time, so the colours always go with the right moment.
    const draw = t => {
      if (typeof VideoFrame !== 'function') { context.drawImage(video, 0, 0, width, height); return t; }
      const frame = new VideoFrame(video);
      try { context.drawImage(frame, 0, 0, width, height); return frame.timestamp / 1e6; } finally { frame.close(); }
    };
    const take = reported => {
      const t = draw(reported);
      const { data } = context.getImageData(0, 0, width, height);
      const item = workers.reduce((one, other) => (other.busy < one.busy ? other : one));
      item.busy += 1;
      item.worker.postMessage({ type: 'picture', t, rgba: data.buffer }, [data.buffer]);
      return t;
    };

    // First the film simply plays, which is the quickest way through it.
    const times = [];
    let ended = false, held = false, rate = 2;
    const shown = t => {
      const gap = times.length ? t - times[times.length - 1] : PACE;
      if (gap < PACE * 0.8) return;
      // A slow computer plays the film slower instead of missing pictures.
      if (gap > HOLE) rate = Math.max(0.5, rate * 0.8); else rate = Math.min(4, rate * 1.01);
      if (Math.abs(video.playbackRate - rate) > 0.15) video.playbackRate = rate;
      times.push(take(t));
      if (length) onProgress?.(Math.min(0.9, t / length * 0.9));
      if (busy() >= WAITING_MAX && !held) {
        held = true;
        video.pause();
        until(() => busy() <= 2).then(() => { held = false; if (!ended) return video.play(); return undefined; }).catch(fail).finally(() => finished());
      }
    };
    let finished = () => {};
    const played = new Promise(resolve => { finished = () => { if (ended && !held) resolve(); if (failed) resolve(); }; });
    const stopped = () => { ended = true; finished(); };
    video.addEventListener('ended', stopped);
    video.addEventListener('error', () => { fail(new CameraFilmError('unreadable')); finished(); });
    signal?.addEventListener('abort', () => finished(), { once: true });
    if (video.requestVideoFrameCallback) {
      const next = (_, { mediaTime }) => { if (ended || failed) return; shown(mediaTime); video.requestVideoFrameCallback(next); };
      video.requestVideoFrameCallback(next);
    } else {
      timer = setInterval(() => { if (!ended && !failed && !held && !video.paused) shown(video.currentTime); }, 25);
    }
    video.playbackRate = rate;
    await video.play();
    await played;
    clearInterval(timer);
    await until(() => !busy());

    // Then it goes back for the pictures it missed.
    const holes = [];
    times.sort((x, y) => x - y);
    for (let i = 1; i < times.length; i += 1) for (let t = times[i - 1] + 0.1; t < times[i] - 0.05; t += 0.1) holes.push(t);
    for (let i = 0; i < holes.length; i += 1) {
      const t = await seek(video, holes[i]);
      if (failed) throw failed;
      take(t);
      await until(() => busy() < WAITING_MAX);
      onProgress?.(0.9 + 0.07 * (i + 1) / holes.length);
    }
    await until(() => !busy());
    const film = { width, height, frames: frames.sort((one, other) => one.t - other.t).filter((frame, i) => !i || frame.t - frames[i - 1].t > 0.001) };

    const reader = workers[0];
    const result = await new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      listen(reader, data => resolve(data.result), reject);
      reader.worker.postMessage({ type: 'read', film, ...ask });
    });
    signal?.throwIfAborted();
    if (result.at !== null) {
      video.pause();
      await seek(video, result.at);
      context.drawImage(video, 0, 0, width, height);
    }
    onProgress?.(1);
    return { ...result, still: canvas, seconds: length };
  } finally {
    clearInterval(timer);
    workers.forEach(item => item.worker.terminate());
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
