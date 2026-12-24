// Turns finished pictures into a video file with the browser's own encoder.
import { FPS, filmBitrate } from './filmPlan.js';
import { mp4Parts } from './mp4.js';

// H.264 plays everywhere, so it comes first. The level is the smallest that fits the size.
const choices = ({ width, height }) => {
  const big = width * height > 1920 * 1088;
  return [
    ...(big ? ['avc1.640033', 'avc1.4d0033'] : ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']).map(codec => ({ codec, avc: { format: 'avc' } })),
    { codec: big ? 'vp09.00.51.08' : 'vp09.00.40.08' },
  ];
};

/** The video type this browser can make at this size, or null. `everywhere` is false for one some players refuse. */
export async function findEncoder(size) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const choice of choices(size)) {
    const config = { ...choice, width: size.width, height: size.height, framerate: FPS, bitrate: filmBitrate(size), bitrateMode: 'variable', latencyMode: 'quality' };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, everywhere: choice.codec.startsWith('avc1') }; } catch { /* the next one */ }
  }
  return null;
}

// A turn for the rest of the page. A timer would run once a second while the owner is on
// another tab, and the film would stop with it.
export const breathe = () => new Promise(done => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); done(); };
  port2.postMessage(0);
});

const stopped = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });

/**
 * Makes the film. `paint(index)` draws picture `index` on `canvas` and resolves when it is
 * there. Returns a Blob. Rejects with an AbortError when `signal` stops it.
 */
export async function encodeFilm({ canvas, config, frames, paint, onProgress = () => {}, signal = null }) {
  const samples = [];
  let setup = null;
  let failure = null;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig) setup = meta.decoderConfig;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key', timestamp: chunk.timestamp });
    },
    error(error) { failure = error; },
  });
  try {
    encoder.configure(config);
    for (let index = 0; index < frames; index += 1) {
      if (signal?.aborted) throw stopped();
      await paint(index);
      if (failure) throw failure;
      const picture = new VideoFrame(canvas, { timestamp: Math.round(index * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      try { encoder.encode(picture, { keyFrame: index % (FPS * 2) === 0 }); } finally { picture.close(); }
      // Do not let pictures pile up in memory. This also lets the page answer clicks.
      do { await breathe(); } while (encoder.encodeQueueSize > 4 && !failure && !signal?.aborted);
      onProgress((index + 1) / frames);
    }
    if (signal?.aborted) throw stopped();
    await encoder.flush();
    if (failure) throw failure;
    if (!setup || samples.length !== frames) throw new Error('The browser did not finish the video.');
    return new Blob(mp4Parts({
      samples, width: config.width, height: config.height, fps: FPS, codec: config.codec,
      description: setup.description ? bytesOf(setup.description) : null, colorSpace: setup.colorSpace,
    }), { type: 'video/mp4' });
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

const bytesOf = source => (ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source));
