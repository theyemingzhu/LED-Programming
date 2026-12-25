// Stage's microphone, shared by "Hum to it" and "Follow the room". It gives a
// level and the raw samples; nothing is recorded or sent anywhere. The browser
// pieces can be handed in, so the parts that matter are testable.
import { MIC_FAILED_MESSAGE, MIC_REFUSED_MESSAGE, MIC_UNAVAILABLE_MESSAGE } from './liveAudioBands.js';

const FFT_SIZE = 2048;
// Speech sits around 0.06 to 0.12 RMS with the browser's own gain off.
const LEVEL_GAIN = 5;

/** 0..1 loudness of one buffer of samples (-1..1). */
export function levelOfSamples(samples) {
  const n = samples?.length || 0;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += samples[i] * samples[i];
  const level = Math.sqrt(sum / n) * LEVEL_GAIN;
  return Number.isFinite(level) ? Math.min(1, level) : 0;
}

function sentenceFor(error) {
  const name = String(error?.name || '');
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return MIC_REFUSED_MESSAGE;
  if (name === 'NotFoundError' || name === 'NotSupportedError' || name === 'TypeError') return MIC_UNAVAILABLE_MESSAGE;
  return MIC_FAILED_MESSAGE;
}

/** { ok, message, read(), stop() }. A refusal comes back with ok false and a plain sentence. */
export async function openStageMic({
  getUserMedia = globalThis.navigator?.mediaDevices?.getUserMedia?.bind(globalThis.navigator.mediaDevices),
  AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
} = {}) {
  let context = null;
  let stream = null;
  let source = null;
  let analyser = null;
  const stop = () => {
    try { source?.disconnect?.(); } catch { /* already gone */ }
    try { stream?.getTracks?.().forEach(track => track.stop()); } catch { /* already gone */ }
    try { context?.close?.()?.catch?.(() => {}); } catch { /* already closed */ }
    source = null; stream = null; context = null; analyser = null;
  };
  const failed = error => {
    stop();
    return { ok: false, message: sentenceFor(error), read: () => null, stop };
  };
  if (typeof getUserMedia !== 'function' || typeof AudioContextCtor !== 'function') return failed({ name: 'NotSupportedError' });
  try {
    // Made before the permission prompt: on iOS a context made after an await stays asleep.
    context = new AudioContextCtor();
    Promise.resolve(context.resume?.()).catch(() => {});
    stream = await getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    source.connect(analyser);
  } catch (error) {
    return failed(error);
  }
  const samples = new Float32Array(FFT_SIZE);
  const { sampleRate } = context;
  return {
    ok: true,
    message: '',
    read() {
      if (!analyser) return null;
      analyser.getFloatTimeDomainData(samples);
      return { level: levelOfSamples(samples), samples, sampleRate };
    },
    stop,
  };
}
