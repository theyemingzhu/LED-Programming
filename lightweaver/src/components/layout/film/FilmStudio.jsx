import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useTimelineStore } from '../timeline/useTimelineStore.js';
import { resolvedActiveGrouping } from '../../../lib/groupings.js';
import { stackPicture } from '../../../lib/woodStack.js';
import { buildWood } from '../../../lib/woodShape.js';
import { downloadBlobFile } from '../../../lib/downloadFile.js';
import { buildFilmScene, MAX_SHEETS } from '../../../lib/film/filmScene.js';
import { createFilmLights } from '../../../lib/film/filmLights.js';
import { findEncoder } from '../../../lib/film/filmEncoder.js';
import { timelineParts } from '../../../lib/film/filmParts.js';
import { CAMERAS } from '../../../lib/film/filmShots.js';
import {
  LENGTHS, SHAPES, TITLE_MAX, WALLS, WOODS, filmBytes, filmShape, filmSize, readFilm, writeFilm,
} from '../../../lib/film/filmPlan.js';
import { useFilmPlayer } from './useFilmPlayer.js';
import './film.css';

const WHOLE_MAX = 300; // seconds: a longer Timeline shows a part of each Moment instead

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const inWords = seconds => (seconds < 90 ? `${Math.round(seconds)} s` : clock(seconds));
const megabytes = bytes => (bytes < 1e7 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e6)} MB`);
const leftOver = seconds => (seconds < 50 ? `${Math.max(5, Math.ceil(seconds / 5) * 5)} seconds left` : `${Math.ceil(seconds / 60)} min left`);
// Paint is stored as the light it gives back; a screen wants it brightened the usual way.
const swatch = paint => `rgb(${paint.map(value => Math.round(255 * value ** (1 / 2.2))).join(' ')})`;
const fileName = name => (name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Lightweaver');

function Choice({ label, value, options, onChange, testId, disabled }) {
  return (
    <div className="flm-field">
      <span className="flm-label" id={`${testId}-label`}>{label}</span>
      <span className="flm-choice" role="radiogroup" aria-labelledby={`${testId}-label`} data-testid={testId}>
        {options.map(option => (
          <button key={option.id} type="button" role="radio" aria-checked={option.id === value} disabled={disabled || option.disabled} title={option.title}
                  data-value={option.id} onClick={() => onChange(option.id)}>{option.icon}{option.name}</button>
        ))}
      </span>
    </div>
  );
}

function Swatches({ label, value, options, colour, onChange, testId, disabled }) {
  return (
    <div className="flm-field">
      <span className="flm-label" id={`${testId}-label`}>{label}</span>
      <span className="flm-swatches" role="radiogroup" aria-labelledby={`${testId}-label`} data-testid={testId}>
        {options.map(option => (
          <button key={option.id} type="button" role="radio" aria-checked={option.id === value} disabled={disabled} data-value={option.id} onClick={() => onChange(option.id)}>
            <span className="flm-paint" style={{ background: colour(option) }}/>{option.name}
          </button>
        ))}
      </span>
    </div>
  );
}

function Slider({ label, value, min = 0, max = 100, low, high, onChange, onDone, testId, disabled }) {
  return (
    <label className="flm-field">
      <span className="flm-label">{label}</span>
      <span className="flm-slide">
        <input type="range" className="lw" min={min} max={max} value={value} disabled={disabled} data-testid={testId}
               style={{ '--fill': `${(value - min) / (max - min) * 100}%` }}
               onChange={event => onChange(Number(event.target.value))} onPointerUp={onDone} onKeyUp={onDone} onBlur={onDone}/>
        <span className="flm-ends" aria-hidden="true"><span>{low}</span><span>{high}</span></span>
      </span>
    </label>
  );
}

const Frame = ({ ratio }) => {
  const [w, h] = ratio >= 1 ? [14, 14 / ratio] : [14 * ratio, 14];
  return <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect x={8 - w / 2} y={8 - h / 2} width={w} height={h} rx="1"/></svg>;
};
const PlayIcon = <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4.500 2.800v10.400L13 8z"/></svg>;
const PauseIcon = <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>;

/**
 * Make a film: the piece as it hangs on a wall, playing, saved as a video or a picture to
 * send to someone. It reads the project and changes nothing in it; what is chosen here is
 * kept for the project on this computer.
 */
export default function FilmStudio({ state, stack, onClose, onOpenBuild = null }) {
  const { projectId, projectName, compiledWiring, layoutSymmetry } = useProject();
  const { arrangements, savedLooks, timeline, timing } = useTimelineStore();
  const { strips, layers, hidden, pxPerMm, buildFrameInputsFor, woodStack, starterLayoutActive } = state;
  const { moments } = timeline;
  const hasTimeline = moments.length > 0;
  const [film, setFilm] = useState(() => readFilm(projectId, { cameras: CAMERAS, hasTimeline }));
  const change = patch => setFilm(was => { const next = { ...was, ...patch }; writeFilm(projectId, next); return next; });

  const total = moments.reduce((sum, moment) => sum + moment.lengthMs, 0) / 1000;
  const play = hasTimeline ? film.play : 'look';
  const seconds = film.length === 'whole' ? (play === 'timeline' ? Math.max(3, Math.min(WHOLE_MAX, total)) : 15) : film.length;
  const named = /^untitled( project)?$/i.test(projectName || '') ? '' : (projectName || '');
  const title = film.title ?? named;
  const words = title.trim();

  // --- the piece -------------------------------------------------------------------
  // The distance from the wall moves the wood, so it is used once the slider is let go.
  const [gap, setGap] = useState(film.gap);
  // A new project holds one placeholder strip until something is drawn: that is not a piece yet.
  const shown = useMemo(() => (starterLayoutActive ? [] : strips).filter(strip => !hidden[strip.id] && !(strip.twinOf && hidden[strip.twinOf])), [strips, hidden, starterLayoutActive]);
  const cut = useMemo(() => {
    const picture = stackPicture(stack.filter(item => !hidden[item.id]), layers);
    return { picture, woods: picture.sheets.map(sheet => buildWood(sheet.paths)) };
  }, [stack, layers, hidden]);
  const piece = useMemo(() => {
    const scene = buildFilmScene({ picture: cut.picture, boxes: cut.woods.map(wood => wood.box), strips: shown, pxPerMm, wallGap: gap, stacked: Boolean(woodStack?.length) });
    return scene && scene.leds.length ? { scene, woods: cut.woods.slice(scene.skip) } : null;
  }, [cut, shown, pxPerMm, gap, woodStack]);
  const hasWood = Boolean(piece?.scene.sheets.length);
  const lightBehind = hasWood && piece.scene.leds.some(led => led.depth === 0 && led.aim < 2);

  // --- what it plays -----------------------------------------------------------------
  const makeLights = useCallback(() => createFilmLights({
    source: play === 'timeline'
      ? { kind: 'timeline', moments, end: timing.end || 'repeat', parts: timelineParts(moments, seconds) }
      : { kind: 'look', grouping: resolvedActiveGrouping(arrangements) },
    buildInputs: buildFrameInputsFor, groupings: arrangements, savedLooks, strips, hidden, symmetry: layoutSymmetry || null,
    wiringOrder: [...new Set((compiledWiring?.runs || []).map(run => run.source?.stripId).filter(Boolean))],
  }), [play, play === 'timeline' ? seconds : 0, moments, timing.end, arrangements, savedLooks, buildFrameInputsFor, strips, hidden, layoutSymmetry, compiledWiring]); // eslint-disable-line react-hooks/exhaustive-deps

  const [playing, setPlaying] = useState(true);
  const hostRef = useRef(null);
  const stageRef = useRef(null);
  const scrubRef = useRef(null);
  const clockRef = useRef(null);
  const onTime = useCallback(t => {
    const bar = scrubRef.current;
    if (bar) { bar.value = String(t); bar.style.setProperty('--fill', `${t / Number(bar.max) * 100}%`); }
    if (clockRef.current) clockRef.current.textContent = clock(t);
  }, []);
  const player = useFilmPlayer({ hostRef, piece, makeLights, film, seconds, words, playing, onTime });

  // The picture is as large as the space allows, in the film's own shape.
  const shape = filmShape(film);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const fit = () => {
      const { width, height } = stage.getBoundingClientRect();
      const wide = Math.floor(Math.min(width, height * shape));
      const next = { width: wide, height: Math.floor(wide / shape) };
      setBox(next);
      player.setBox(next);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(stage);
    return () => watch.disconnect();
  }, [shape, player.setBox]);

  // --- saving -------------------------------------------------------------------------
  const size = filmSize(film);
  const [encoder, setEncoder] = useState(undefined); // undefined while asking, null when there is none
  useEffect(() => {
    let current = true;
    findEncoder(size).then(found => { if (current) setEncoder(found); });
    return () => { current = false; };
  }, [size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const [job, setJob] = useState(null);     // { kind, share, left } while saving
  const [saved, setSaved] = useState(null); // { kind, file } or { error }
  const stopRef = useRef(null);
  const saving = Boolean(job);

  const finish = (kind, blob, ending) => {
    const file = new File([blob], `${fileName(named)} ${kind === 'film' ? 'film' : 'picture'}.${ending}`, { type: blob.type });
    downloadBlobFile(file.name, file);
    setSaved({ kind, file });
  };
  const run = async (kind, work) => {
    if (saving) return;
    const stop = new AbortController();
    stopRef.current = stop;
    setSaved(null);
    setPlaying(false);
    setJob({ kind, share: 0, left: null });
    try { await work(stop.signal); } catch (error) {
      if (error?.name !== 'AbortError') { console.warn('film', error); setSaved({ kind, error: kind === 'film' ? 'The film could not be saved. Try Full HD, or a shorter film.' : 'The picture could not be saved. Try again.' }); }
    } finally { stopRef.current = null; setJob(null); }
  };
  const saveFilm = () => run('film', async signal => {
    const began = performance.now();
    let told = 0;
    const blob = await player.saveFilm(encoder.config, { signal, onProgress: share => {
      const now = performance.now();
      if (now - told < 250 && share < 1) return;
      told = now;
      setJob({ kind: 'film', share, left: now - began > 3000 ? (now - began) / share * (1 - share) / 1000 : null });
    } });
    finish('film', blob, 'mp4');
  });
  const savePicture = () => run('picture', async () => finish('picture', await player.savePicture(), 'jpg'));
  const canShare = Boolean(saved?.file && navigator.canShare?.({ files: [saved.file] }));
  const share = () => { navigator.share({ files: [saved.file], title: named || 'Lightweaver' }).catch(() => {}); };

  useEffect(() => () => stopRef.current?.abort(), []);
  useEffect(() => {
    if (!saving) return undefined;
    const ask = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [saving]);

  // --- the window -----------------------------------------------------------------------
  const rootRef = useRef(null);
  const closeRef = useRef(null);
  closeRef.current = () => { if (saving) stopRef.current?.abort(); else onClose(); };
  useEffect(() => {
    const root = rootRef.current;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.focus();
    // Keys pressed here never reach the canvas behind, where Delete removes strips.
    const onKey = event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const stops = [...root.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(node => node.offsetParent !== null);
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === root)) return;
      event.preventDefault();
      (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
    };
    root.addEventListener('keydown', onKey);
    return () => { root.removeEventListener('keydown', onKey); if (back?.isConnected) back.focus(); };
  }, []);

  const ready = player.status === 'ready' && piece;
  const tooLarge = film.sharp && Math.max(size.width, size.height) > player.largest();
  const camera = CAMERAS.find(item => item.id === film.camera);
  const lengths = [...LENGTHS.map(value => ({ id: value, name: `${value} s` })), ...(play === 'timeline' ? [{ id: 'whole', name: 'Whole', title: `The whole Timeline, ${inWords(total)}` }] : [])];

  return createPortal(
    <div ref={rootRef} className="flm" role="dialog" aria-modal="true" aria-labelledby="flm-title" tabIndex={-1} data-testid="film-studio">
      <header className="flm-head">
        <h2 id="flm-title">Make a film</h2>
        {named && <span className="flm-name">{named}</span>}
        <button type="button" className="btn" data-testid="film-close" onClick={() => closeRef.current()}>Close</button>
      </header>

      <div className="flm-main">
        <div className="flm-stage" ref={stageRef}>
          <div className="flm-picture" ref={hostRef} data-testid="film-picture" data-status={piece ? player.status : 'empty'} style={{ width: box.width, height: box.height }}/>
          {piece && player.status === 'preparing' && <p className="flm-note" role="status">Hanging the piece…</p>}
          {player.status === 'error' && <p className="flm-note" role="alert">{player.problem}</p>}
          {!piece && <p className="flm-note" data-testid="film-empty">There are no lights to film yet. Place artwork or add a strip in Layout first.</p>}
        </div>
        <div className="flm-transport">
          <button type="button" className="flm-play" data-testid="film-play" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} disabled={!ready || saving}
                  onClick={() => setPlaying(on => !on)}>{playing ? PauseIcon : PlayIcon}</button>
          <span className="flm-clock" ref={clockRef}>0:00</span>
          <input ref={scrubRef} type="range" className="lw" min={0} max={seconds} step={0.01} defaultValue={0} aria-label="Place in the film" data-testid="film-scrub" disabled={!ready || saving}
                 onChange={event => { setPlaying(false); player.seek(Number(event.target.value)); }}/>
          <span className="flm-clock">{clock(seconds)}</span>
        </div>
      </div>

      <aside className="flm-side" aria-label="Film settings">
        <div className="flm-sections">
          <section className="flm-card" aria-label="Film">
            <h3>Film</h3>
            <Choice label="Plays" testId="film-play-source" value={play} disabled={saving} onChange={value => change({ play: value, ...(value === 'look' && film.length === 'whole' ? { length: 15 } : {}) })}
                    options={[{ id: 'look', name: 'This look' }, { id: 'timeline', name: 'Timeline', disabled: !hasTimeline, title: hasTimeline ? undefined : 'The Timeline is empty' }]}/>
            <Choice label="Length" testId="film-length" value={film.length} disabled={saving} onChange={length => change({ length })} options={lengths}/>
            <Choice label="Shape" testId="film-shape" value={film.shape} disabled={saving} onChange={value => change({ shape: value })}
                    options={SHAPES.map(item => ({ id: item.id, name: item.name, title: `${item.ratio}. ${item.use}`, icon: <Frame ratio={item.size[0] / item.size[1]}/> }))}/>
          </section>

          <section className="flm-card" aria-label="Camera">
            <h3>Camera</h3>
            <span className="flm-choice is-wrap" role="radiogroup" aria-label="Camera" data-testid="film-camera">
              {CAMERAS.map(item => (
                <button key={item.id} type="button" role="radio" aria-checked={item.id === film.camera} data-value={item.id} disabled={saving} onClick={() => change({ camera: item.id })}>{item.name}</button>
              ))}
            </span>
            <p className="flm-hint">{camera.note}</p>
          </section>

          <section className="flm-card" aria-label="Room">
            <h3>Room</h3>
            <Swatches label="Wall" testId="film-wall" value={film.wall} options={WALLS} colour={item => swatch(item.paint)} disabled={saving} onChange={wall => change({ wall })}/>
            {hasWood && <Swatches label="Wood" testId="film-wood" value={film.wood} options={WOODS} colour={item => swatch(item.light.map((value, i) => value * 0.65 + item.dark[i] * 0.35))} disabled={saving} onChange={wood => change({ wood })}/>}
            <Slider label="Daylight" testId="film-room" low="Night" high="Day" value={film.room} disabled={saving} onChange={room => change({ room })}/>
            <Slider label="Glow" testId="film-glow" low="Soft" high="Strong" value={film.glow} disabled={saving} onChange={glow => change({ glow })}/>
            {lightBehind && <Slider label="Off the wall" testId="film-gap" min={10} max={80} low="10 mm" high="80 mm" value={film.gap} disabled={saving} onChange={value => change({ gap: value })} onDone={() => setGap(film.gap)}/>}
            {piece && !hasWood && (
              <p className="flm-hint" data-testid="film-no-wood">
                No layer is wood yet, so you see the LED strips on the wall.{' '}
                {onOpenBuild && <button type="button" className="flm-link" onClick={onOpenBuild}>Choose the wood in Build</button>}
              </p>
            )}
            {piece?.scene.skip > 0 && <p className="flm-hint">The film shows the front {MAX_SHEETS} sheets of wood.</p>}
          </section>

          <section className="flm-card" aria-label="Start and end">
            <h3>Start and end</h3>
            <label className="flm-check"><input type="checkbox" checked={film.lightsUp} disabled={saving} data-testid="film-lights-up" onChange={event => change({ lightsUp: event.target.checked })}/>The lights come up at the start</label>
            <label className="flm-field">
              <span className="flm-label">Name</span>
              <input type="text" className="flm-text" value={title} maxLength={TITLE_MAX} placeholder="No name at the end" title="Shown on the dark picture at the end" disabled={saving} data-testid="film-title" onChange={event => change({ title: event.target.value })}/>
            </label>
          </section>
        </div>

        <div className="flm-foot">
          {!saving && (
            <Choice label="Size" testId="film-size" value={film.sharp ? '4k' : 'hd'} onChange={value => change({ sharp: value === '4k' })}
                    options={[{ id: 'hd', name: 'Full HD', title: 'For messages, the web and phones' }, { id: '4k', name: '4K', title: 'Four times the detail, for large screens. Takes longer.' }]}/>
          )}
          {saving && (
            <div className="flm-progress" role="status" data-testid="film-progress">
              <span className="flm-progress-words">{job.kind === 'picture' ? 'Taking the picture…' : `Making the film, ${Math.floor(job.share * 100)}%`}{job.left !== null && <span>{leftOver(job.left)}</span>}</span>
              {job.kind === 'film' && <progress max={1} value={job.share} aria-label="Film made so far"/>}
            </div>
          )}
          {!saving && saved?.error && <p className="flm-hint is-problem" role="alert">{saved.error}</p>}
          {!saving && saved?.file && (
            <p className="flm-saved" role="status" data-testid="film-saved">
              <span>{saved.kind === 'film' ? 'Film' : 'Picture'} saved to your downloads, {megabytes(saved.file.size)}</span>
              {canShare && <button type="button" className="btn" data-testid="film-share" onClick={share}>Share…</button>}
            </p>
          )}
          {encoder === null && !saving && <p className="flm-hint is-problem" data-testid="film-no-encoder">This browser cannot make a video. Chrome, Edge and Safari can. You can still save a picture.</p>}
          {encoder && !encoder.everywhere && !saving && <p className="flm-hint" data-testid="film-not-everywhere">Some phones cannot play a video made in this browser. One made in Chrome or Safari on a Mac plays everywhere.</p>}
          {tooLarge && !saving && <p className="flm-hint is-problem">This computer cannot draw 4K. Choose Full HD.</p>}
          {saving
            ? job.kind === 'film' && <button type="button" className="btn flm-wide" data-testid="film-stop" onClick={() => stopRef.current?.abort()}>Stop</button>
            : (
              <div className="flm-actions">
                <button type="button" className="btn" data-testid="film-save-picture" disabled={!ready || tooLarge} title="Save the picture you see now" onClick={savePicture}>Save a picture</button>
                <button type="button" className="btn primary" data-testid="film-save" disabled={!ready || !encoder || tooLarge} onClick={saveFilm}>Save film<span className="flm-size">about {megabytes(filmBytes(size, seconds))}</span></button>
              </div>
            )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
