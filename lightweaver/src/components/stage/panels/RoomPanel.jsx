// Stage's Room panel, "It lives with the room": the piece rests when the room is
// quiet, comes up when people talk, and answers a clap or a laugh with one
// ripple. Props: { active, strips, projectId }.
import { useCallback, useEffect, useRef, useState } from 'react';
import { openStageMic } from '../../../lib/stageMic.js';
import { ROOM_SENTENCES, createRoomFollower } from '../../../lib/stageRoom.js';
import { setStageDim } from '../../../lib/stageLight.js';
import { paintTap } from '../../layout/canvas/paintLiveStore.js';
import './stage-panels.css';
import './voice-room.css';

const TICK_MS = 66;

/** The middle of the box round every light. */
function middleOf(strips) {
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const strip of strips) {
    for (const point of strip.pixels || []) {
      if (point.x < minX) minX = point.x; if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y; if (point.y > maxY) maxY = point.y;
    }
  }
  return minX <= maxX ? { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } : null;
}

export default function RoomPanel({ active, strips }) {
  const [on, setOn] = useState(false);
  const [state, setState] = useState(null);
  const [problem, setProblem] = useState('');
  const run = useRef(null);
  const meterRef = useRef(null);
  const stripsRef = useRef(strips);
  stripsRef.current = strips;

  const stop = useCallback(() => {
    const held = run.current;
    run.current = null;
    if (held) { clearInterval(held.timer); held.mic?.stop(); }
    setStageDim('room', null);
    meterRef.current?.style.setProperty('--v', '0');
    setOn(false); setState(null);
  }, []);
  useEffect(() => { if (!active) stop(); }, [active, stop]);
  useEffect(() => stop, [stop]);

  const start = async () => {
    const mine = { mic: null, timer: 0 };
    run.current = mine;
    setOn(true); setProblem('');
    const mic = await openStageMic();
    if (run.current !== mine) { mic.stop(); return; }
    if (!mic.ok) { stop(); setProblem(mic.message); return; }
    mine.mic = mic;
    const follower = createRoomFollower({ now: performance.now() });
    let glow = 1;
    const tick = () => {
      const heard = mic.read();
      if (!heard) return;
      const now = performance.now();
      const next = follower.tick(now, heard.level);
      glow = next.glow;
      setState(next.state);
      meterRef.current?.style.setProperty('--v', String(heard.level));
      const middle = next.ripple && middleOf(stripsRef.current);
      if (middle) paintTap(middle, now, stripsRef.current);
    };
    mine.timer = setInterval(tick, TICK_MS);
    tick();
    setStageDim('room', () => glow);
  };

  const say = problem || (state ? ROOM_SENTENCES[state] : on ? 'Waiting for the microphone.' : 'Not following the room.');
  return (
    <>
      <h2 className="stg-panel-title">Room</h2>
      <button type="button" className="stg-btn stg-big" aria-pressed={on} data-testid="stage-room-follow"
              title={on ? 'Stop following the room' : 'Listen to the room and let the piece live with it'}
              onClick={() => { if (on) stop(); else void start(); }}>
        Follow the room
      </button>
      <div className="stg-panel-card">
        <p className="vr-say" role="status" data-testid="stage-room-say">{say}</p>
        <span ref={meterRef} className="stg-meter vr-meter" aria-hidden="true" data-testid="stage-room-meter"/>
      </div>
      <p className="stg-note">This works while Stage is open on this screen. It hears only how loud the room is. Nothing is recorded.</p>
      <p className="stg-note">Following the room with no screen near needs the small microphone on the card, which is not wired yet.</p>
    </>
  );
}
