// A music or video file as an input: Studio plays it on a loop, out loud, and
// the same analyser the microphone uses (liveAudioBands.js) follows its sound.
// The file stays on this computer; nothing is uploaded or kept in the project.

import { createLiveAudioBands } from './liveAudioBands.js';

export const MEDIA_WORDS = Object.freeze({
  unreadable: 'This browser could not play that file. Choose an MP3, M4A, WAV, MP4, WebM or MOV.',
  noAudio: "This browser can't play sound for the lights.",
});

export const isVideoFile = file => /^video\//.test(String(file?.type || '')) || /\.(mp4|mov|webm|m4v)$/i.test(String(file?.name || ''));

/**
 * `file` a File or Blob. `onMedia` receives the playing element (or null when
 * it stops) so a screen can show what is playing and offer pause.
 */
export function createMediaFileInput({
  file,
  onBands = () => {},
  onMedia = () => {},
  doc = typeof document !== 'undefined' ? document : null,
  AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
  createObjectURL = blob => URL.createObjectURL(blob),
  revokeObjectURL = url => URL.revokeObjectURL(url),
  createBands = createLiveAudioBands,
} = {}) {
  let engine = null;
  async function openInput(context) {
    if (!doc?.createElement || !file) throw new Error('unreadable');
    const element = doc.createElement(isVideoFile(file) ? 'video' : 'audio');
    const url = createObjectURL(file);
    element.src = url;
    element.loop = true;
    element.playsInline = true;
    element.setAttribute?.('playsinline', '');
    const source = context.createMediaElementSource(element);
    // Heard in the room as well as by the analyser.
    source.connect(context.destination);
    const release = () => {
      try { element.pause(); } catch { /* gone */ }
      try { element.removeAttribute('src'); element.load?.(); } catch { /* gone */ }
      try { revokeObjectURL(url); } catch { /* gone */ }
      onMedia(null);
    };
    try {
      await element.play();
    } catch (error) {
      release();
      throw error;
    }
    onMedia(element);
    return { source, release };
  }
  return {
    async start() {
      if (engine) return { ok: true };
      if (typeof AudioContextCtor !== 'function') return { ok: false, message: MEDIA_WORDS.noAudio };
      engine = createBands({ AudioContextCtor, openInput, onBands });
      const result = await engine.start();
      if (!result?.ok) {
        engine = null;
        return { ok: false, message: result?.reason === 'cancelled' ? '' : MEDIA_WORDS.unreadable };
      }
      return { ok: true };
    },
    stop() { const old = engine; engine = null; old?.stop(); },
    isActive: () => engine !== null,
  };
}
