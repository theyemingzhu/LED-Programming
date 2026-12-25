import { useCallback, useEffect, useRef, useState } from 'react';
import { createBrainInput } from '../../lib/inputBrain.js';
import { createBreatheSession } from '../../lib/breathe/breatheSession.js';
import { createPracticeBrain } from '../../lib/breathe/practiceBrain.js';

export const START_CHOICES = Object.freeze({ follow: 'breath', breath: 'calm', minutes: 5, practice: 'wander' });
// "By itself": what the practice headband plays, and for how many seconds.
const WANDER = [['focus', 28], ['calm', 32], ['deep', 32], ['calm', 24]];
function wander(seconds) {
  let at = seconds % WANDER.reduce((sum, [, long]) => sum + long, 0);
  for (const [mind, long] of WANDER) { if (at < long) return mind; at -= long; }
  return 'focus';
}
const SCREEN_MS = 100;

/**
 * A breathing session for a screen. `choices` is { follow: 'breath' | 'muse' |
 * 'practice', breath: an id or 'none', minutes, practice }. `frameRef.current(points)`
 * gives the colours of this moment, or null when nothing runs.
 */
export function useBreathe(choices) {
  const [state, setState] = useState('off'); // off | connecting | on
  const [now, setNow] = useState(null);
  const [note, setNote] = useState('');
  const run = useRef(null);
  const latest = useRef(choices);
  latest.current = choices;
  const frameRef = useRef(null);
  frameRef.current ||= points => { const held = run.current; return held?.session ? held.session.frame(held.clock(), points) : null; };

  const stop = useCallback(() => {
    const held = run.current;
    run.current = null;
    clearInterval(held?.timer);
    held?.brain?.stop();
    void held?.awake?.release?.().catch?.(() => {});
    setState('off'); setNow(null);
  }, []);
  useEffect(() => stop, [stop]);

  const start = useCallback(async () => {
    if (run.current) return false;
    const { follow, breath, minutes } = latest.current;
    const mine = { session: null, timer: 0, brain: null, awake: null, clock: null };
    run.current = mine;
    setNote('');
    const onReading = reading => { mine.session?.read(reading, mine.clock()); };
    if (follow === 'muse') {
      setState('connecting');
      mine.brain = createBrainInput({ onReading, onLost: message => { if (run.current === mine) setNote(`${message} The colours stay where they are.`); } });
      const joined = await mine.brain.start();
      if (run.current !== mine) return false;
      if (!joined.ok) { run.current = null; setState('off'); setNote(joined.message); return false; }
    }
    const began = performance.now();
    mine.clock = () => (performance.now() - began) / 1000;
    mine.session = createBreatheSession({ breath, minutes, follow: follow === 'breath' ? 'breath' : 'mind', guide: breath !== 'none' });
    if (follow === 'practice') {
      mine.brain = createPracticeBrain({ onReading, getMind: () => (latest.current.practice === 'wander' ? wander(mine.clock()) : latest.current.practice) });
      await mine.brain.start();
    }
    const tell = () => {
      const moment = mine.session.now(mine.clock());
      if (moment.ended) stop(); else setNow(moment);
    };
    mine.timer = setInterval(tell, SCREEN_MS);
    tell();
    setState('on');
    // The person is looking at the piece, not touching the phone: keep it awake.
    globalThis.navigator?.wakeLock?.request?.('screen').then(lock => { if (run.current === mine) mine.awake = lock; else void lock.release(); }).catch(() => {});
    return true;
  }, [stop]);
  const finish = useCallback(() => {
    const held = run.current;
    if (held?.session) held.session.finish(held.clock()); else stop();
  }, [stop]);

  return { state, now, note, start, finish, stop, frameRef };
}
