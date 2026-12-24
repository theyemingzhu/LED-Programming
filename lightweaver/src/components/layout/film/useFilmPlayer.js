import { useCallback, useEffect, useRef, useState } from 'react';
import { createFilmRenderer } from '../../../lib/film/filmRenderer.js';
import { createFilmLights } from '../../../lib/film/filmLights.js';
import { breathe, encodeFilm } from '../../../lib/film/filmEncoder.js';
import { sceneColours } from '../../../lib/film/filmScene.js';
import { shotList, viewsAt } from '../../../lib/film/filmShots.js';
import { FPS, filmFades, filmLook, filmShape, filmSize } from '../../../lib/film/filmPlan.js';

const LONGEST_PREVIEW = 1920;
const ENOUGH = 48;        // a still view stops getting better after this many passes
const SLOW_MS = 42;       // under 24 pictures a second the preview gets smaller
const MOMENTS = [0.12, 0.3, 0.5, 0.7, 0.9]; // where the film's brightness is read

const nextPicture = () => new Promise(done => { requestAnimationFrame(done); });

function paintWords(words) {
  return (ctx, width, height) => {
    if (!words) return;
    let size = height * 0.074;
    const font = () => { ctx.font = `300 ${size}px "Hanken Grotesk", system-ui, sans-serif`; };
    font();
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${size * 0.045}px`;
    const wide = ctx.measureText(words).width;
    if (wide > width * 0.82) { size *= width * 0.82 / wide; font(); if ('letterSpacing' in ctx) ctx.letterSpacing = `${size * 0.045}px`; }
    ctx.fillStyle = 'white';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(words, width / 2, height / 2);
  };
}

/** The brightest and the usual light of a film, from a few of its moments. */
async function readBrightness(renderer, lights, scene, seconds) {
  const read = [];
  for (const share of MOMENTS) read.push(renderer.measure(sceneColours(scene, await lights.frameAt(share * seconds))));
  const bright = read.map(item => item.bright).sort((a, b) => b - a);
  return {
    bright: (bright[0] + bright[1]) / 2,
    mean: [0, 1, 2].map(c => read.reduce((sum, item) => sum + item.mean[c], 0) / read.length),
  };
}

/**
 * Plays a film in `hostRef` and saves it.
 *   `piece`   { scene, woods } or null
 *   `makeLights()` a fresh source of colours (lib/film/filmLights.js); a new function means a new film
 * `onTime(t)` runs for every picture, so the clock can move without drawing the panel again.
 */
export function useFilmPlayer({ hostRef, piece, makeLights, film, seconds, words, playing, onTime }) {
  const [status, setStatus] = useState('preparing'); // preparing | ready | error
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  const engine = useRef({ renderer: null, lights: null, measured: null, t: 0, dirty: true, hold: false, idle: Promise.resolve(), scale: 1, box: { width: 0, height: 0 } }).current;
  const latest = useRef(null);
  latest.current = { film, seconds, words, playing, onTime, piece, makeLights };

  // The piece: made once, and again when its shape or its distance from the wall changes.
  useEffect(() => {
    if (!piece) { setStatus('ready'); return undefined; }
    const stop = new AbortController();
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-testid', 'film-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'The piece, lit, on a wall');
    let made = null;
    setStatus(was => (engine.renderer && was === 'ready' ? was : 'preparing'));
    createFilmRenderer(canvas, { scene: piece.scene, woods: piece.woods, signal: stop.signal }).then(async renderer => {
      if (stop.signal.aborted) { renderer.dispose(); return; }
      await engine.idle;
      if (stop.signal.aborted) { renderer.dispose(); return; }
      made = renderer;
      renderer.scene = piece.scene;
      engine.renderer?.dispose();
      engine.renderer = renderer;
      engine.measured = null;
      engine.words = null;
      engine.scale = renderer.software ? 0.34 : 1;
      hostRef.current?.replaceChildren(canvas);
      setProblem('');
      setStatus('ready');
    }).catch(error => {
      if (error?.name === 'AbortError' || stop.signal.aborted) return;
      console.warn('film', error);
      setStatus('error');
      setProblem('This browser cannot draw the film. Try Chrome or Safari on a computer.');
    });
    return () => {
      stop.abort();
      if (made && engine.renderer === made) engine.stale = made; // shown until the next one is ready
    };
  }, [piece, round]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { engine.renderer?.dispose(); engine.renderer = null; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!piece) return undefined;
    const lights = makeLights();
    engine.lights = lights;
    engine.measured = null;
    return () => { if (engine.lights === lights) engine.lights = null; lights.dispose(); };
  }, [makeLights, piece]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { engine.measured = null; }, [seconds]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { engine.dirty = true; }, [film, seconds, words]); // eslint-disable-line react-hooks/exhaustive-deps

  // Everything one picture needs, at `t`.
  const picture = useCallback(async (t, lights) => {
    const now = latest.current;
    const { renderer } = engine;
    const { scene } = renderer;
    const shape = filmShape(now.film);
    if (!engine.measured) engine.measured = await readBrightness(renderer, lights, scene, now.seconds);
    const key = `${now.words}|${shape}`;
    if (engine.words !== key) {
      await document.fonts?.load?.('300 40px "Hanken Grotesk"').catch(() => {});
      renderer.setTitle(paintWords(now.words), shape);
      engine.words = key;
    }
    const shots = shotList({ scene, shape, camera: now.film.camera, seconds: now.seconds });
    const fades = filmFades({ t, seconds: now.seconds, lightsUp: now.film.lightsUp, title: Boolean(now.words) });
    const look = filmLook(now.film, scene, engine.measured);
    return {
      ...viewsAt(shots, t), colours: sceneColours(scene, await lights.frameAt(t)),
      look: { ...look, gain: look.gain * fades.lights, bulb: look.bulb * fades.lights },
      show: fades.show, words: fades.words, seed: t,
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The preview: it plays in real time, and gets finer and finer while it stands still.
  useEffect(() => {
    let alive = true;
    let last = performance.now();
    let held = null; // the still picture that is getting better
    let pace = 16;
    const step = async () => {
      const now = latest.current;
      const time = performance.now();
      const past = Math.min(250, time - last);
      last = time;
      const { renderer, lights, box } = engine;
      if (!renderer || !lights || !box.width || engine.hold) { held = null; return; }
      if (renderer.lost) {
        if (engine.lostOnce) { setStatus('error'); setProblem('The picture stopped. Close this window and open it again.'); engine.hold = true; }
        else { engine.lostOnce = true; engine.hold = true; setRound(n => n + 1); setTimeout(() => { engine.hold = false; }, 1500); }
        return;
      }
      if (now.playing) {
        engine.t = (engine.t + past / 1000) % now.seconds;
        pace += (past - pace) * 0.12;
        if (pace > SLOW_MS && engine.scale > 0.36) { engine.scale = Math.max(0.36, engine.scale * 0.8); pace = 24; }
      } else if (engine.t > now.seconds) engine.t = now.seconds;
      const still = !now.playing && !engine.dirty && held;
      if (still && renderer.passes() >= (renderer.software ? 12 : ENOUGH)) return;
      if (still) { renderer.draw({ ...held, passes: renderer.software ? 1 : 3, more: true }); return; }
      engine.dirty = false;
      const made = await picture(engine.t, lights);
      if (!alive || engine.renderer !== renderer || engine.lights !== lights) { engine.dirty = true; return; }
      const dense = Math.min(window.devicePixelRatio || 1, 2) * (now.playing || renderer.software ? engine.scale : 1);
      const fit = Math.min(dense, LONGEST_PREVIEW / Math.max(box.width, box.height));
      const drawn = { ...made, width: Math.max(16, Math.round(box.width * fit)), height: Math.max(16, Math.round(box.height * fit)) };
      renderer.draw({ ...drawn, passes: renderer.software && now.playing ? 1 : 2 });
      held = now.playing ? null : drawn;
      now.onTime(engine.t);
    };
    (async () => {
      while (alive) {
        await nextPicture();
        if (!alive) return;
        engine.idle = step().catch(error => {
          if (!alive || !engine.lights) return;
          console.warn('film', error);
          held = null;
        });
        await engine.idle;
      }
    })();
    return () => { alive = false; };
  }, [picture]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = useCallback(t => {
    engine.t = Math.max(0, Math.min(latest.current.seconds, t));
    engine.dirty = true;
    latest.current.onTime(engine.t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const setBox = useCallback(box => { engine.box = box; engine.dirty = true; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Saving uses the same picture the preview shows, so nothing else draws meanwhile.
  const alone = useCallback(async work => {
    engine.hold = true;
    await engine.idle;
    try { return await work(); } finally { engine.hold = false; engine.dirty = true; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const saveFilm = useCallback((config, { onProgress, signal }) => alone(async () => {
    const { film: chosen, seconds: long, makeLights: fresh } = latest.current;
    const { renderer } = engine;
    const size = filmSize(chosen);
    const passes = renderer.software ? 3 : chosen.sharp ? 6 : 10;
    const lights = fresh(); // its own, from the first picture on, so every save is the same film
    try {
      return await encodeFilm({
        canvas: hostRef.current.querySelector('canvas'), config, frames: Math.round(long * FPS), onProgress, signal,
        paint: async index => { const t = index / FPS; renderer.draw({ ...await picture(t, lights), ...size, passes }); latest.current.onTime(t); },
      });
    } finally { lights.dispose(); }
  }), [alone, picture]); // eslint-disable-line react-hooks/exhaustive-deps

  const savePicture = useCallback(() => alone(async () => {
    const { renderer, lights } = engine;
    const size = filmSize(latest.current.film);
    const made = { ...await picture(engine.t, lights), ...size };
    const rounds = renderer.software ? 4 : 16;
    for (let i = 0; i < rounds; i += 1) { renderer.draw({ ...made, passes: 4, more: i > 0 }); await breathe(); }
    const canvas = hostRef.current.querySelector('canvas');
    const blob = await new Promise(done => { canvas.toBlob(done, 'image/jpeg', 0.95); });
    if (!blob) throw new Error('The picture could not be saved.');
    return blob;
  }), [alone, picture]); // eslint-disable-line react-hooks/exhaustive-deps

  return { status, problem, seek, setBox, saveFilm, savePicture, time: () => engine.t, largest: () => engine.renderer?.largest || Infinity };
}
