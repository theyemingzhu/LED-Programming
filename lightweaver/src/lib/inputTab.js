// A shared browser tab as an input (lib/tabCapture.js). With its sound shared,
// the same analyser the microphone uses follows it, so bass, mids and highs and
// the kick all come from what the tab plays; the tab already plays its own
// sound aloud, so nothing is routed to the speakers here. Shared without sound,
// the tab's picture fills the three levels instead, as a video does (Light,
// Movement, Change), so the lights still follow it.

import { createLiveAudioBands } from './liveAudioBands.js';
import { createPictureLevels } from './inputPicture.js';
import { TAB_WORDS, tabCapture as sharedCapture } from './tabCapture.js';

export function createTabInput({
  onBands = () => {},
  onLost = () => {},
  capture = sharedCapture,
  AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
  MediaStreamCtor = globalThis.MediaStream,
  createBands = createLiveAudioBands,
} = {}) {
  let bands = null;
  let unPicture = null;
  let unState = null;
  let active = false;

  const quiet = () => {
    try { bands?.stop(); } catch { /* gone */ }
    bands = null;
    try { unPicture?.(); } catch { /* gone */ }
    unPicture = null;
    try { unState?.(); } catch { /* gone */ }
    unState = null;
  };

  return {
    async start() {
      if (active) return { ok: true };
      active = true;
      const shared = await capture.share('sound');
      if (!active) { if (shared?.ok) capture.release('sound'); return { ok: false, message: '' }; }
      if (!shared?.ok) { active = false; return { ok: false, message: shared?.message || '' }; }
      unState = capture.subscribe(() => {
        if (active && !capture.isSharing()) { active = false; quiet(); onLost(TAB_WORDS.ended); }
      });
      const track = capture.audioTrack();
      if (track && typeof AudioContextCtor === 'function' && typeof MediaStreamCtor === 'function') {
        bands = createBands({
          AudioContextCtor,
          onBands,
          openInput: async context => ({ source: context.createMediaStreamSource(new MediaStreamCtor([track])), release() {} }),
        });
        const result = await bands.start();
        if (result?.ok) return { ok: true };
        bands = null;
      }
      // No sound: follow the picture.
      const levels = createPictureLevels();
      let startedAt = null;
      let last = null;
      unPicture = capture.subscribePicture((rgba, at) => {
        if (startedAt === null) { startedAt = at; last = at; }
        const dt = Math.max(0.001, Math.min(1, (at - last) / 1000));
        last = at;
        const next = levels.step(rgba, (at - startedAt) / 1000, dt);
        onBands({ ...next, energy: (next.bass + next.mid + next.hi) / 3 });
      });
      return { ok: true, note: TAB_WORDS.noAudio };
    },
    stop() {
      const was = active;
      active = false;
      quiet();
      if (was) capture.release('sound');
    },
    hasSound: () => bands !== null,
    isActive: () => active,
  };
}
