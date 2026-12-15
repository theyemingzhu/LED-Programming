// The phone's Listen: the phone's microphone feeds the piece's lights while the
// page stays open. Today's card refuses sound levels from the player page (its
// player allowlist has no 'levels' message and no /api/sound/levels route), so
// the button waits for a card that says `clientSoundLevels`.
import { cardHearsSound, cardLevelsSender, createSoundLevelsPump } from '../lib/cardSoundLevels.js';

export const CLIENT_LISTEN_HELP = 'The lights follow the room while this page stays open.';

// The card must take levels at all (soundLevels) and must say it takes them from
// this page (clientSoundLevels). False for every card today.
export function cardTakesPlayerSound(capabilities) {
  return cardHearsSound(capabilities) && Number(capabilities?.clientSoundLevels) >= 1;
}

// Starts and stops one listening run. Everything the browser provides is
// injected, so the run is testable without a browser.
export function createClientListening({ createEngine, send, transport, requestWakeLock = async () => null, createPump = createSoundLevelsPump, onMeter = () => {} }) {
  let engine = null;
  let pump = null;
  let lock = null;

  const release = () => {
    const old = lock;
    lock = null;
    try { void Promise.resolve(old?.release?.()).catch(() => {}); } catch { /* already released */ }
  };

  return {
    get running() { return engine !== null; },
    // Resolves to { ok: true } or { ok: false, message } (the engine's one plain sentence).
    async start() {
      if (engine) return { ok: true };
      const mine = createEngine({ onBands: bands => { pump?.push(bands); onMeter(bands); } });
      engine = mine;
      pump = createPump({ transport, send });
      let result;
      try { result = await mine.start(); } catch { result = { ok: false, message: "Studio can't hear: the microphone could not be started." }; }
      if (engine !== mine) return { ok: false, message: '' };
      if (!result?.ok) {
        engine = null; pump = null;
        return { ok: false, message: result?.message || '' };
      }
      pump.start();
      let got = null;
      try { got = await requestWakeLock(); } catch { got = null; /* a screen that may sleep is fine */ }
      // Stopped while the lock was on its way: let it go at once.
      if (engine !== mine) {
        try { void Promise.resolve(got?.release?.()).catch(() => {}); } catch { /* already released */ }
        return { ok: false, message: '' };
      }
      lock = got;
      return { ok: true };
    },
    stop() {
      const mine = engine;
      engine = null;
      try { mine?.stop(); } catch { /* already released */ }
      pump?.stop();
      pump = null;
      onMeter({ bass: 0, mid: 0, hi: 0 });
      release();
    },
  };
}

export const sendLevelsFor = ({ transport, host, sendBridge, request }) => cardLevelsSender({ transport, host, sendBridge, request });

export function browserWakeLock() {
  return async () => {
    try { return (await globalThis.navigator?.wakeLock?.request?.('screen')) || null; } catch { return null; }
  };
}
