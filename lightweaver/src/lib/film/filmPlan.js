// What a film can be, and what the owner chose: the settings, the sizes and the light in
// the room. Pure, and kept per project on this computer.
import { hangingHeight } from './filmShots.js';

export const SHAPES = [
  { id: 'wide', name: 'Wide', ratio: '16:9', use: 'Websites, YouTube, TVs', size: [1920, 1080] },
  { id: 'tall', name: 'Tall', ratio: '9:16', use: 'Stories and phones', size: [1080, 1920] },
  { id: 'square', name: 'Square', ratio: '1:1', use: 'Messages and posts', size: [1440, 1440] },
];
export const LENGTHS = [10, 15, 30, 60];
export const FPS = 30;

// Colours are paint and timber under white light, as how much of each colour they give
// back (0..1), not interface colours.
export const WALLS = [
  { id: 'plaster', name: 'Warm white', paint: [0.66, 0.59, 0.50] },
  { id: 'clay', name: 'Clay', paint: [0.42, 0.24, 0.155] },
  { id: 'green', name: 'Deep green', paint: [0.105, 0.150, 0.095] },
  { id: 'dark', name: 'Charcoal', paint: [0.082, 0.074, 0.066] },
];
export const WOODS = [
  { id: 'walnut', name: 'Walnut', dark: [0.105, 0.050, 0.026], light: [0.360, 0.196, 0.104], grain: 1 },
  { id: 'oak', name: 'Oak', dark: [0.240, 0.140, 0.066], light: [0.560, 0.380, 0.212], grain: 0.85 },
  { id: 'birch', name: 'Birch', dark: [0.470, 0.330, 0.200], light: [0.740, 0.580, 0.400], grain: 0.4 },
  { id: 'black', name: 'Black', dark: [0.010, 0.009, 0.008], light: [0.030, 0.026, 0.022], grain: 0.7 },
];

export const DEFAULT_FILM = Object.freeze({
  play: 'look', length: 15, shape: 'wide', camera: 'film', wall: 'plaster', wood: 'walnut',
  room: 30, glow: 50, gap: 30, lightsUp: true, title: null, sharp: false,
});
export const TITLE_MAX = 60;

const oneOf = (value, list, fallback) => (list.some(item => (item.id ?? item) === value) ? value : fallback);
const within = (value, low, high, fallback) => (Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback);

export function normalizeFilm(saved, { cameras = [], hasTimeline = true } = {}) {
  const from = saved && typeof saved === 'object' ? saved : {};
  const base = DEFAULT_FILM;
  const play = from.play === 'timeline' && hasTimeline ? 'timeline' : 'look';
  return {
    play,
    length: from.length === 'whole' && play === 'timeline' ? 'whole' : oneOf(from.length, LENGTHS, base.length),
    shape: oneOf(from.shape, SHAPES, base.shape),
    camera: oneOf(from.camera, cameras.length ? cameras : [base.camera], base.camera),
    wall: oneOf(from.wall, WALLS, base.wall),
    wood: oneOf(from.wood, WOODS, base.wood),
    room: within(from.room, 0, 100, base.room),
    glow: within(from.glow, 0, 100, base.glow),
    gap: within(from.gap, 10, 80, base.gap),
    lightsUp: from.lightsUp !== false,
    title: typeof from.title === 'string' ? from.title.slice(0, TITLE_MAX) : null,
    sharp: from.sharp === true,
  };
}

const keyFor = projectId => `lw_film_v1:${projectId || 'default'}`;
export function readFilm(projectId, options) {
  try { return normalizeFilm(JSON.parse(localStorage.getItem(keyFor(projectId)) || 'null'), options); } catch { return normalizeFilm(null, options); }
}
export function writeFilm(projectId, film) {
  try { localStorage.setItem(keyFor(projectId), JSON.stringify(film)); } catch { /* kept while this is open */ }
}

/** The file's picture size: Full HD, or four times as many pixels. */
export function filmSize(film) {
  const [width, height] = SHAPES.find(shape => shape.id === film.shape).size;
  return film.sharp ? { width: width * 2, height: height * 2 } : { width, height };
}
export const filmShape = film => { const [w, h] = SHAPES.find(shape => shape.id === film.shape).size; return w / h; };

// Dark, slow pictures with soft light need more than usual, or the light breaks into steps.
export function filmBitrate({ width, height }) { return Math.round(width * height * FPS * 0.22); }
export const filmBytes = (size, seconds) => filmBitrate(size) * seconds / 8;

export const TITLE_SECONDS = 3;
const UP_FROM = 0.5; const UP_TO = 2.6;
const ease = k => { const x = Math.max(0, Math.min(1, k)); return x * x * (3 - 2 * x); };

/**
 * How the film opens and closes, at `t` of `seconds`: `lights` is how far the LEDs are up,
 * `show` how bright the picture is, `words` how much of the title shows. With a title, the
 * picture sinks into the dark and the name comes up.
 */
export function filmFades({ t, seconds, lightsUp = true, title = false }) {
  const start = ease(t / 0.5);
  const lights = lightsUp ? ease((t - UP_FROM) / (Math.min(UP_TO, seconds * 0.3) - UP_FROM)) : 1;
  if (!title) return { lights, show: start * ease((seconds - t) / 0.7), words: 0 };
  const from = seconds - TITLE_SECONDS;
  const words = ease((t - from - 0.5) / 0.8) * ease((seconds - t) / 0.45);
  return { lights, show: start * (1 - ease((t - from) / 1.2)), words };
}

/**
 * The light in the picture. `measured` is what the renderer read from a few moments of the
 * film: how bright the light is, and the colour it gives the room. One exposure is kept for
 * the whole film, so it never pumps.
 */
export function filmLook(film, scene, measured) {
  const wall = WALLS.find(item => item.id === film.wall);
  const wood = WOODS.find(item => item.id === film.wood);
  const glow = 2 ** ((film.glow - 50) / 50 * 1.6);
  // A dark wall gives little back, so it gets a longer exposure, but not all the way.
  const pale = ([r, g, b]) => (r + g + b) / 3;
  const paint = scene.sheets.length > 1 ? Math.max(pale(wall.paint), pale(wood.light) * 0.8) : pale(wall.paint);
  const bright = Math.max(measured?.bright || 0, 1e-9);
  const room = (film.room / 100) ** 1.7;
  return {
    wall: wall.paint, woodDark: wood.dark, woodLight: wood.light, grain: wood.grain,
    gain: 0.92 * glow / bright / Math.max(0.16, paint) ** 0.62,
    bulb: 16 * glow,
    mean: measured?.mean || [0, 0, 0],
    ambient: 0.006 + room * 0.22,
    lamp: 0.014 + room * 0.95,
    bloom: 0.10 + 0.06 * glow,
    floor: -hangingHeight(scene),
    bench: true,
  };
}
