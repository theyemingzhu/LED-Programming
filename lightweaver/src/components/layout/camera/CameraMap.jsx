import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useCardStatus } from '../../../hooks/useCardStatus.js';
import { physicalStrips } from '../../../lib/stripTwins.js';
import { liveStreamProblem } from '../../../lib/lightsStateLine.js';
import { CAMERA_MAX_LIGHTS, cameraPlan } from '../../../lib/cameraMap/cameraCode.js';
import { cameraOrder, cameraWireFrame } from '../../../lib/cameraMap/cameraOrder.js';
import { pathThrough, placeFit } from '../../../lib/cameraMap/cameraFit.js';
import { apply } from '../../../lib/cameraMap/geometry.js';
import { CardWiringDiffersLine, useCardWiringGuard } from '../layers/CardWiringGuard.jsx';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from '../hooks/useLiveFrameStream.js';
import { captureToolPress } from '../hooks/layoutToolPress.js';
import { useWindowKeys } from '../film/useWindowKeys.js';
import { CameraFilmError, readCameraFilm } from './readCameraFilm.js';
import '../film/film.css';
import './camera.css';

const SPARE = 5; // seconds to film on top of one whole turn
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const inWords = seconds => { const s = Math.ceil(seconds / 5) * 5; return s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; };
const lights = n => `${n} ${n === 1 ? 'light' : 'lights'}`;
const PROBLEMS = {
  unreadable: 'This browser cannot open that film. Try Chrome or Safari on a Mac, or set the iPhone to Settings, Camera, Formats, Most Compatible and film again.',
  nothing: 'No light code was found in this film. Play the lights first, keep the whole piece in the picture, and film until the time here is up.',
  few: 'Too few lights were found to trust. A darker room, a steadier phone and the whole piece in the picture help most.',
  failed: 'Something went wrong while reading the film. Try it once more.',
};

// A phone in front of a ring of coloured lights.
function Drawing() {
  const colours = ['var(--film-red)', 'var(--film-green)', 'var(--film-blue)'];
  return (
    <svg className="cam-drawing" viewBox="0 0 220 120" aria-hidden="true">
      {Array.from({ length: 18 }, (_, i) => { const a = i / 18 * 2 * Math.PI; return <circle key={i} cx={62 + 40 * Math.cos(a)} cy={60 + 40 * Math.sin(a)} r="4" style={{ fill: colours[(i * 5 + (i >> 1)) % 3] }}/>; })}
      <path d="M170 24 112 44M170 96 112 76" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" opacity="0.5"/>
      <rect x="170" y="20" width="36" height="80" rx="7" fill="none" stroke="currentColor" strokeWidth="2"/>
      {Array.from({ length: 12 }, (_, i) => { const a = i / 12 * 2 * Math.PI; return <circle key={i} cx={188 + 10 * Math.cos(a)} cy={60 + 10 * Math.sin(a)} r="1.5" style={{ fill: colours[(i * 5 + (i >> 1)) % 3] }}/>; })}
    </svg>
  );
}

// The film's own picture with a mark on every light: a ring where it was seen, a dot where it was worked out.
function Found({ result }) {
  const ref = useRef(null);
  useEffect(() => {
    const { still, strips, onFilm } = result;
    const canvas = ref.current;
    // Drawn larger than a small film, so the marks stay crisp.
    const zoom = Math.max(1, 1920 / Math.max(still.width, still.height));
    canvas.width = still.width * zoom;
    canvas.height = still.height * zoom;
    const pen = canvas.getContext('2d');
    const styles = getComputedStyle(canvas);
    const tone = name => styles.getPropertyValue(name).trim();
    const [seen, workedOut] = [tone('--film-found'), tone('--film-guess')];
    pen.scale(zoom, zoom);
    pen.drawImage(still, 0, 0);
    pen.fillStyle = tone('--film-dim');
    pen.fillRect(0, 0, still.width, still.height);
    for (const { points } of strips) {
      const spots = points.map(p => apply(onFilm, p));
      const gaps = spots.slice(1).map((p, i) => Math.hypot(p.x - spots[i].x, p.y - spots[i].y)).sort((a, b) => a - b);
      const r = Math.min(9, Math.max(2, (gaps[gaps.length >> 1] || 12) * 0.32));
      spots.forEach((p, i) => {
        pen.beginPath();
        pen.arc(p.x, p.y, points[i].found ? r : r * 0.6, 0, 7);
        if (points[i].found) { pen.strokeStyle = seen; pen.lineWidth = Math.max(1.2, r * 0.35); pen.stroke(); } else { pen.fillStyle = workedOut; pen.fill(); }
      });
    }
  }, [result]);
  return <canvas ref={ref} className="cam-found" data-testid="camera-picture" role="img" aria-label="The film with every light marked"/>;
}

/**
 * Map lights with a camera: the card plays a code in light, a phone films it, and the film shows
 * where every light of the piece really is. Only "Place in Layout" changes the project, in one
 * step that Undo takes back; the card keeps nothing.
 */
export default function CameraMap({ state, onClose, onPlaced }) {
  const { compiledWiring, projectId, layoutStripDensities } = useProject();
  const { strips, starterLayoutActive, density, pxPerMm, viewBox, placeStripsOnFilm } = state;
  const real = useMemo(() => (starterLayoutActive ? [] : physicalStrips(strips)), [strips, starterLayoutActive]);
  const order = useMemo(() => (compiledWiring?.ok ? cameraOrder(compiledWiring, real) : null), [compiledWiring, real]);
  const count = order?.count || 0;
  const plan = useMemo(() => (count > 0 && count <= CAMERA_MAX_LIGHTS ? cameraPlan(count) : null), [count]);
  const filmFor = plan ? plan.seconds + SPARE : 0;

  // --- playing the code on the piece ------------------------------------------------------
  const card = useCardStatus({ enabled: true });
  const guard = useCardWiringGuard(card);
  const [wanted, setWanted] = useState(false);
  const [refused, setRefused] = useState('');
  const press = useRef(null);
  const owner = useLiveStreamOwner();
  const live = useLiveFrameStream({
    running: wanted && card.connected && Boolean(plan) && !guard.blocked,
    host: card.host || '', cardId: card.status?.cardId, projectId, level: 'test', immediateStop: true,
    source: 'Camera map', toolPress: press.current, testActive: wanted,
    onTestLost: () => { setWanted(false); setRefused('Check the selected card and who has control, then press Play the lights again.'); },
    getFrame: seconds => cameraWireFrame(order, plan, seconds),
  });
  const playing = wanted && live?.state === 'live' && live.delivered === true;
  useEffect(() => { if (owner && owner !== 'camera') setWanted(false); }, [owner]);
  useEffect(() => { if (!wanted) releaseLiveStream('camera'); }, [wanted]);
  useEffect(() => () => releaseLiveStream('camera'), []);
  useEffect(() => {
    const problem = liveStreamProblem(live);
    if (problem && wanted) { setRefused(`The lights stopped: ${problem}.`); setWanted(false); }
  }, [live, wanted]);
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!playing) { setSince(0); return undefined; }
    const began = performance.now();
    const timer = setInterval(() => setSince((performance.now() - began) / 1000), 500);
    return () => clearInterval(timer);
  }, [playing]);
  const play = event => {
    setRefused('');
    if (guard.blocked) { guard.noteTry(); return; }
    press.current = captureToolPress(event, card.status?.cardId, projectId);
    if (!press.current) { setRefused('Check the selected card and who has control, then press Play the lights again.'); return; }
    claimLiveStream('camera');
    setWanted(true);
  };

  // --- reading the film ---------------------------------------------------------------------
  const [job, setJob] = useState(null); // 0 to 1 while a film is read
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState(null);
  const [fromBack, setFromBack] = useState(false);
  const [over, setOver] = useState(false);
  const stopRef = useRef(null);
  const fileRef = useRef(null);
  const reading = job !== null;
  useEffect(() => () => stopRef.current?.abort(), []);

  const read = async file => {
    if (!file || !plan || reading) return;
    const stop = new AbortController();
    stopRef.current = stop;
    setWanted(false);
    setProblem('');
    setResult(null);
    setFromBack(false);
    setJob(0);
    try {
      const pitchOf = id => 1000 / (layoutStripDensities?.[id] > 0 ? layoutStripDensities[id] : density) * pxPerMm;
      let told = 0;
      const found = await readCameraFilm(file, { count, strips: order.strips.map(strip => ({ ...strip, pitch: pitchOf(strip.id) })) }, {
        signal: stop.signal,
        onProgress: share => { if (share - told > 0.005) { told = share; setJob(share); } },
      });
      if (stop.signal.aborted) return;
      if (!found.found) setProblem('nothing');
      else if (found.found < Math.max(2, found.total * 0.2)) setProblem('few');
      else setResult({ ...found, forStrips: order.strips });
    } catch (error) {
      if (stop.signal.aborted) return;
      console.warn('camera map', error);
      setProblem(error instanceof CameraFilmError ? error.message : 'failed');
    } finally {
      if (stopRef.current === stop) { stopRef.current = null; setJob(null); }
    }
  };
  const stopReading = () => { stopRef.current?.abort(); stopRef.current = null; setJob(null); };

  // --- into the layout ------------------------------------------------------------------------
  const placed = useMemo(() => {
    if (!result) return null;
    const now = Object.fromEntries(real.map(strip => [strip.id, strip.pixels || []]));
    const all = Object.values(now).flat();
    const [x, y, w, h] = String(viewBox || '').split(/[\s,]+/).map(Number);
    const mid = key => (Math.min(...all.map(p => p[key])) + Math.max(...all.map(p => p[key]))) / 2;
    const centre = w > 0 && h > 0 ? { x: x + w / 2, y: y + h / 2 } : { x: mid('x'), y: mid('y') };
    return placeFit(result, now, centre, { fromBack });
  }, [result, real, viewBox, fromBack]);
  const guessed = result ? result.strips.reduce((sum, strip) => sum + strip.points.filter(p => !p.found).length, 0) : 0;
  const unseen = result ? real.filter(strip => !result.strips.find(item => item.id === strip.id)?.points.length) : [];

  const place = () => {
    placeStripsOnFilm(Object.fromEntries(real.flatMap(strip => {
      const found = placed.strips.find(item => item.id === strip.id);
      if (!found || found.points.length !== strip.pixelCount) return [];
      const last = found.points.length - 1;
      return [[strip.id, strip.reversed
        ? pathThrough([...found.points].reverse(), found.breaks.map(k => last - 1 - k).reverse())
        : pathThrough(found.points, found.breaks)]];
    })));
    onClose();
    onPlaced?.();
  };

  const rootRef = useRef(null);
  const close = useWindowKeys(rootRef, () => { if (reading) stopReading(); else onClose(); });

  const noCode = !real.length ? 'Add your strips and their LED counts in Layout first. The film then shows where each light is.'
    : !compiledWiring?.ok ? 'The wiring is not complete yet. Finish it in Layout, Wiring, and come back.'
    : count > CAMERA_MAX_LIGHTS ? `A film can map up to ${CAMERA_MAX_LIGHTS} lights. This piece has ${count}.` : '';
  const left = Math.max(0, filmFor - since);

  return createPortal(
    <div ref={rootRef} className="flm cam" role="dialog" aria-modal="true" aria-labelledby="cam-title" tabIndex={-1} data-testid="camera-map">
      <header className="flm-head">
        <h2 id="cam-title">Map lights with a camera</h2>
        <button type="button" className="btn" data-testid="camera-close" onClick={close}>Close</button>
      </header>

      <div className="flm-main">
        <div className="flm-stage cam-stage"
             onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
             onDrop={event => { event.preventDefault(); setOver(false); void read(event.dataTransfer.files?.[0]); }}>
          {result ? <Found result={result}/> : (
            <div className="cam-drop" data-over={over || undefined}>
              <Drawing/>
              {reading ? (
                <div className="flm-progress cam-progress" role="status" data-testid="camera-progress">
                  <span className="flm-progress-words">{job >= 0.97 ? 'Working out which light is which…' : `Looking at the film, ${Math.floor(job * 100)}%`}</span>
                  <progress max={1} value={job} aria-label="Film read so far"/>
                  <button type="button" className="btn" data-testid="camera-stop" onClick={stopReading}>Stop</button>
                </div>
              ) : noCode ? <p className="cam-words" data-testid="camera-not-ready">{noCode}</p> : (
                <>
                  <p className="cam-words">Drop the film here</p>
                  <button type="button" className="btn" data-testid="camera-choose" onClick={() => fileRef.current?.click()}>Choose a film…</button>
                </>
              )}
              {problem && !reading && <p className="flm-hint is-problem cam-problem" role="alert" data-testid="camera-problem">{PROBLEMS[problem] || PROBLEMS.failed}</p>}
            </div>
          )}
          <input ref={fileRef} type="file" accept="video/*,.mov,.mp4,.m4v,.webm" hidden data-testid="camera-file" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void read(file); }}/>
        </div>
      </div>

      <aside className="flm-side" aria-label="Steps">
        <div className="flm-sections">
          <section className="flm-card" aria-label="Play the lights">
            <h3><span className="cam-step">1</span>Play the lights</h3>
            <p className="flm-hint">Every light plays its own row of red, green and blue. Nothing is saved on the card.</p>
            {guard.showLine(wanted) && <CardWiringDiffersLine guard={guard}/>}
            {!wanted
              ? <button type="button" className="btn primary" data-testid="camera-play" disabled={!plan || !card.connected || reading} onClick={play}>Play the lights</button>
              : <button type="button" className="btn" data-testid="camera-play-stop" onClick={() => setWanted(false)}>Stop the lights</button>}
            {plan && !card.connected && <p className="flm-hint" data-testid="camera-no-card">Connect the card to play them.</p>}
            {refused && <p className="flm-hint is-problem" role="alert">{refused}</p>}
          </section>

          <section className="flm-card" aria-label="Film the piece">
            <h3><span className="cam-step">2</span>Film the piece{plan && <span className="cam-time">{inWords(filmFor)}</span>}</h3>
            {playing ? (
              <p className={`cam-clock${left ? '' : ' is-done'}`} role="status" data-testid="camera-clock">
                {left ? <><strong>{clock(Math.ceil(left))}</strong> Film now, until this reaches zero</> : <><strong>Done</strong> You can stop filming</>}
              </p>
            ) : wanted ? <p className="flm-hint" role="status">Starting the lights…</p> : null}
            <ul className="cam-tips">
              <li>Use the phone&apos;s own camera, on video.</li>
              <li>Dim the room and stand straight in front, with the whole piece in the picture.</li>
              <li>Hold the phone still, or lean it on something.</li>
            </ul>
          </section>

          <section className="flm-card" aria-label="Find the lights">
            <h3><span className="cam-step">3</span>Drop the film in</h3>
            {result ? (
              <>
                <p className="cam-count" role="status" data-testid="camera-result"><strong>{result.found}</strong> of {lights(result.total)} seen</p>
                {guessed > 0 && <p className="flm-hint"><span className="cam-dot"/>{lights(guessed)} hidden from the camera, placed between their neighbours.</p>}
                {unseen.length > 0 && <p className="flm-hint is-problem" data-testid="camera-unseen">{unseen.map(strip => strip.name).join(', ')} {unseen.length === 1 ? 'was not seen and stays where it is.' : 'were not seen and stay where they are.'}</p>}
                {result.angle >= 8 && <p className="flm-hint">Filmed from about {result.angle}° to the side, now straightened.</p>}
                {placed.onArtwork
                  ? <p className="flm-hint" data-testid="camera-on-artwork">It matches your layout and goes right on top of it{placed.flip ? ', turned over because you filmed the back' : ''}.</p>
                  : <label className="flm-check"><input type="checkbox" checked={fromBack} data-testid="camera-from-back" onChange={event => setFromBack(event.target.checked)}/>I filmed the back of the piece</label>}
              </>
            ) : <p className="flm-hint">AirDrop or copy it to this computer, then drop it in or choose it. The film stays here.</p>}
          </section>
        </div>

        {result && (
          <div className="flm-foot">
            <p className="flm-hint">Names, wiring and patterns stay. Undo takes it back.</p>
            <div className="flm-actions">
              <button type="button" className="btn" data-testid="camera-again" onClick={() => setResult(null)}>Another film</button>
              <button type="button" className="btn primary" data-testid="camera-place" onClick={place}>Place in Layout</button>
            </div>
          </div>
        )}
      </aside>
    </div>,
    document.body,
  );
}
