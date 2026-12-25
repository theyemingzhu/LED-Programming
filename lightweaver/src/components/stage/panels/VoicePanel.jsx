// Stage's Voice panel, "Hum to it": hold the button and hum, and the voice
// becomes a look on the piece that can be kept. Props: { active, strips, projectId }.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { HUM_MAX_MS, HUM_MIN_MS, humLook, humRender, keepHumLook } from '../../../lib/stageHum.js';
import { openStageMic } from '../../../lib/stageMic.js';
import { detectPitch } from '../../../lib/stageVoice.js';
import { setStageLight } from '../../../lib/stageLight.js';
import { activeColumnId } from '../../../lib/compColumns.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { useGroupings } from '../../layout/hooks/useGroupings.js';
import { releaseTimeline } from '../../layout/timeline/timelineEngagement.js';
import './stage-panels.css';
import './voice-room.css';

const FRAME_MS = 33;

export default function VoicePanel({ active, strips, projectId }) {
  // Every strip of the piece, hidden ones too: a change made from the shown ones alone would drop them.
  const { strips: allStrips } = useProject();
  const [groupings, update] = useGroupings(projectId, allStrips);
  const open = activeGrouping(groupings);
  const playing = `${open?.id}/${activeColumnId(open)}`;
  const [who, setWho] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | listening | made | kept
  const [look, setLook] = useState(null);
  const [say, setSay] = useState('');
  const run = useRef(null);
  const meterRef = useRef(null);
  const lineRef = useRef(null);
  const toggledAt = useRef(0);

  const level = value => meterRef.current?.style.setProperty('--v', String(value));
  const progress = value => lineRef.current?.style.setProperty('--v', String(value));

  const quiet = useCallback(() => {
    const held = run.current;
    run.current = null;
    if (held) { clearInterval(held.timer); clearTimeout(held.limit); held.mic?.stop(); }
    level(0); progress(0);
  }, []);
  const clear = useCallback(() => { quiet(); setStageLight('voice', null); }, [quiet]);

  useEffect(() => {
    if (!active) { clear(); setPhase('idle'); setLook(null); setSay(''); }
  }, [active, clear]);
  useEffect(() => clear, [clear]);
  // Another comp was played (a pad): the pads must win over a look not yet kept.
  const wasPlaying = useRef(playing);
  useEffect(() => {
    if (wasPlaying.current === playing) return;
    wasPlaying.current = playing;
    if (phase === 'made') { setStageLight('voice', null); setLook(null); setSay(''); setPhase('idle'); }
  }, [playing, phase]);

  const end = () => {
    const held = run.current;
    if (!held) return;
    if (!held.mic) {
      // Let go before the microphone opened (the browser was still asking).
      quiet(); setPhase('idle'); setSay('Hold the button and hum for a few seconds.');
      return;
    }
    const long = performance.now() - held.began;
    const frames = held.frames;
    quiet();
    if (long < HUM_MIN_MS) { setPhase('idle'); setSay('Hold a little longer while you hum.'); return; }
    const made = humLook(frames, { fps: frames.length / (long / 1000) });
    setSay(made.sentence);
    if (!made.recipe) { setPhase('idle'); return; }
    setLook(made);
    setPhase('made');
    const counts = strips.map(strip => strip.pixels?.length || 0);
    setStageLight('voice', humRender(made.recipe, counts, performance.now()), { mode: 'replace' });
  };
  const endRef = useRef(end);
  endRef.current = end;

  const begin = async () => {
    if (run.current) return;
    clear();
    setLook(null); setSay(''); setPhase('listening');
    const mine = { mic: null, frames: [], timer: 0, limit: 0, began: 0 };
    run.current = mine;
    const mic = await openStageMic();
    if (run.current !== mine) { mic.stop(); return; }
    if (!mic.ok) { run.current = null; setPhase('idle'); setSay(mic.message); return; }
    mine.mic = mic;
    mine.began = performance.now();
    mine.timer = setInterval(() => {
      const heard = mic.read();
      if (!heard) return;
      mine.frames.push({ level: heard.level, pitchHz: detectPitch(heard.samples, heard.sampleRate) });
      level(heard.level);
      progress(Math.min(1, (performance.now() - mine.began) / HUM_MAX_MS));
    }, FRAME_MS);
    mine.limit = setTimeout(() => endRef.current(), HUM_MAX_MS);
  };

  const keep = () => {
    let kept = null;
    releaseTimeline();
    update(current => {
      kept = keepHumLook(current, look.recipe, { typed: who, make: look.make, strips: allStrips });
      return kept.state;
    });
    if (!kept?.swatchId) { setSay('This look could not be kept.'); return; }
    setStageLight('voice', null);
    setPhase('kept');
    setSay(kept.columnId ? 'Kept. It is in the row below.' : 'Kept as a swatch in Layout.');
  };

  const listening = phase === 'listening';
  return (
    <>
      <h2 className="stg-panel-title">Voice</h2>
      <div className="stg-panel-card">
        <label className="stg-cap" htmlFor="stg-voice-who">Whose voice?</label>
        <input id="stg-voice-who" className="stg-field" type="text" placeholder="A name" maxLength={40} autoComplete="off"
               value={who} onChange={event => setWho(event.target.value)} data-testid="stage-voice-name"/>
        <button type="button" className="stg-btn stg-big vr-hold" aria-pressed={listening} data-testid="stage-voice-hold"
                title="Hold while you hum or say your name, up to 6 seconds. With a keyboard, press to start and again to stop."
                onPointerDown={event => {
                  if (event.button > 0) return;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  void begin();
                }}
                onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
                onContextMenu={event => event.preventDefault()}
                onClick={event => {
                  // Keys and screen readers click with no pointer: one press starts, the next stops.
                  if (event.detail !== 0 || event.timeStamp - toggledAt.current < 400) return;
                  toggledAt.current = event.timeStamp;
                  if (run.current) end(); else void begin();
                }}>
          {listening ? 'Listening…' : 'Hold and hum'}
        </button>
        <span ref={meterRef} className="stg-meter vr-meter" aria-hidden="true" data-testid="stage-voice-meter"/>
        <span ref={lineRef} className="vr-line" aria-hidden="true"/>
      </div>
      {say && (
        <div className="stg-panel-card">
          <p className="vr-say" role="status" data-testid="stage-voice-say">{say}</p>
          {phase === 'made' && (
            <>
              <button type="button" className="stg-btn stg-big" data-testid="stage-voice-keep" title="Keep this look as a new comp in the row below" onClick={keep}>Keep this look</button>
              <button type="button" className="stg-btn stg-big" data-testid="stage-voice-again" title="Put this look away and hum again"
                      onClick={() => { clear(); setLook(null); setSay(''); setPhase('idle'); }}>Try again</button>
            </>
          )}
        </div>
      )}
      <p className="stg-note">It listens only while you hold the button. Nothing is recorded.</p>
    </>
  );
}
