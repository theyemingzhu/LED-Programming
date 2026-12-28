// "Play with light": the phone paints on the piece with a finger. Everything
// here is pure so it can be tested without a browser or a card: the paint
// model (trails that fade, palette, tilt, brightness cap), the card gate, and
// the thin sender that holds the stream lease.
//
// Nothing here runs by itself. A person pressed Start; leaving, hiding the page
// or losing the card stops it, and the card's own 6 second lease expiry returns
// the lights to the look if the page vanishes without a word.

export const CLIENT_FRAME_STREAM = 'clientFrameStream';
export const NEEDS_CARD_UPDATE_FOR_PLAY = 'This piece needs a card update for Play.';
export const PLAY_NEEDS_WIFI = 'Play works while this phone is on the piece’s Wi-Fi. Join it and reopen the player.';
export const PLAY_LIGHTS_OFF = 'The lights are off. Turn them on to play.';

export const TRAIL_MS = 1500;          // a touch fades out over about this long
export const FRAME_MS = 36;            // about 28 frames a second
export const KEEPALIVE_MS = 800;       // an unchanged frame is resent this often, well inside the card's 6 s lease
export const MAX_POINTS = 160;         // two fingers for 1.5 s at 28 fps is about 85; this is the ceiling
export const AMBIENT_LEVEL = 0.16;     // the soft glow underneath, as a share of full colour
const ASPECT = 1.6;                    // the drawn map is 1.6 times wider than tall
const BRUSH = 0.17;                    // brush radius in map heights (wider on a map of few rows, so a touch always reaches a row)
// LED colours (light, not interface): amber, coral, rose, violet, sky.
const WARM = [[255, 179, 71], [255, 122, 89], [232, 74, 138], [122, 92, 255], [63, 182, 255]]
  .map(rgb => `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('')}`);
export const DEFAULT_PALETTE = WARM;

// ---- the card gate ----

export function cardCanPlay(status) {
  const value = status?.capabilities?.[CLIENT_FRAME_STREAM];
  const version = typeof value === 'number' ? value : Number(value?.version);
  return Number.isFinite(version) && version >= 1;
}

// Play streams over the direct local connection only. A card-page (bridge) session
// cannot hold the lease, so it is told the one thing that fixes it.
export function playGate({ status, authority, blackout = false } = {}) {
  if (!cardCanPlay(status)) return { ok: false, reason: 'card-update', sentence: NEEDS_CARD_UPDATE_FOR_PLAY };
  if (!authority || typeof authority.issueOwnerCapability !== 'function') return { ok: false, reason: 'wifi', sentence: PLAY_NEEDS_WIFI };
  if (blackout) return { ok: false, reason: 'lights-off', sentence: PLAY_LIGHTS_OFF };
  return { ok: true, reason: '', sentence: '' };
}

// ---- brightness ----

// Never above what the owner chose. The number the Brightness slider shows is the
// one used: the lower of the live and the saved value when both are known. Lights
// that are off give 0. Unknown gives a quiet 0.25, never full.
export function brightnessCap({ tuning = null, look = null, blackout = false } = {}) {
  if (blackout) return 0;
  const scale = [tuning?.live?.brightnessScale, tuning?.saved?.brightnessScale].filter(Number.isFinite);
  const pool = scale.length ? scale : [look?.brightness].filter(Number.isFinite);
  if (!pool.length) return 0.25;
  return Math.max(0, Math.min(1, ...pool));
}

export function capRgb(rgb, cap) {
  const k = Math.max(0, Math.min(1, Number.isFinite(cap) ? cap : 0));
  return rgb.map(value => Math.max(0, Math.min(255, Math.round(value * k))));
}

// ---- colour ----

const HEX6 = /^#?([0-9a-f]{6})$/i;
export function hexToRgb(hex) {
  const match = HEX6.exec(String(hex));
  if (!match) return [0, 0, 0];
  const n = parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = rgb => rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

export function cleanPalette(colors) {
  const good = (Array.isArray(colors) ? colors : []).filter(color => HEX6.test(String(color)));
  return good.length >= 2 ? good : good.length === 1 ? [good[0], good[0]] : DEFAULT_PALETTE;
}

// A point along the palette, wrapping, blended between neighbouring colours. t is any number.
export function paletteAt(palette, t) {
  const colors = cleanPalette(palette).map(hexToRgb);
  const wrapped = ((t % 1) + 1) % 1;
  const position = wrapped * colors.length;
  const index = Math.floor(position) % colors.length;
  const mix = position - Math.floor(position);
  const a = colors[index];
  const b = colors[(index + 1) % colors.length];
  return a.map((value, channel) => value + (b[channel] - value) * mix);
}

// Turn a colour around the colour wheel by `degrees`, keeping its strength.
export function rotateHue(rgb, degrees) {
  const [r, g, b] = rgb.map(v => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return rgb.slice();
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = ((h * 60 + degrees) % 360 + 360) % 360;
  const c = d;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = min;
  const sector = Math.floor(h / 60);
  const [rr, gg, bb] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][sector % 6];
  return [(rr + m) * 255, (gg + m) * 255, (bb + m) * 255];
}

// Leaning the phone left or right (DeviceOrientation gamma, -90 to 90) turns the
// colour up to half way round the wheel each way. A dead zone keeps a phone held
// still from drifting.
export function tiltToHue(gamma) {
  if (!Number.isFinite(gamma)) return 0;
  const lean = Math.max(-60, Math.min(60, gamma));
  const dead = Math.abs(lean) < 4 ? 0 : lean - Math.sign(lean) * 4;
  return Math.round(dead * 3.2);
}

// ---- the map ----

// LED positions in a 0..1 box. A short strip is one line; a long one folds back and
// forth in rows so it is big enough to touch. The first LED is top left.
export function ledPositions(count) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  if (!total) return { positions: [], rows: 0 };
  const rows = Math.max(1, Math.min(10, Math.ceil(total / 48)));
  const perRow = Math.ceil(total / rows);
  const positions = [];
  for (let i = 0; i < total; i += 1) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const x = (row % 2 ? perRow - 1 - col : col) + 0.5;
    positions.push({ x: x / perRow, y: (row + 0.5) / rows });
  }
  return { positions, rows };
}

// ---- trails ----

export const trailFade = age => (age < 0 || age >= TRAIL_MS ? 0 : (1 - age / TRAIL_MS) ** 2);

export function createPaint({ count, palette = DEFAULT_PALETTE }) {
  const { positions, rows } = ledPositions(count);
  const colors = cleanPalette(palette);
  let points = [];
  // A single line has no height, so a finger anywhere along it paints at its x.
  const ySquash = rows <= 1 ? 0.15 : 1;
  const brush = Math.max(BRUSH, 0.6 / Math.max(1, rows));
  return {
    positions, rows,
    get pointCount() { return points.length; },
    // A touch at (x, y) in 0..1 of the map box. `finger` offsets the colour so two trails differ.
    touch({ x, y, at, hueDegrees = 0, finger = 0 }) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const phase = at / 14000 + finger * 0.37;
      const rgb = rotateHue(paletteAt(colors, phase), hueDegrees);
      points.push({ x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), at, rgb });
      if (points.length > MAX_POINTS) points = points.slice(points.length - MAX_POINTS);
    },
    prune(at) { points = points.filter(point => at - point.at < TRAIL_MS); },
    clear() { points = []; },
    // Floating-point colours, 0..255, before the brightness cap. `ambient` adds the soft glow.
    render(at, { ambient = true } = {}) {
      this.prune(at);
      return positions.map((position, index) => {
        let r = 0; let g = 0; let b = 0;
        if (ambient) {
          const base = paletteAt(colors, at / 24000 + (index / Math.max(1, positions.length)) * 0.4);
          r = base[0] * AMBIENT_LEVEL; g = base[1] * AMBIENT_LEVEL; b = base[2] * AMBIENT_LEVEL;
        }
        for (const point of points) {
          const fade = trailFade(at - point.at);
          if (!fade) continue;
          const dx = (position.x - point.x) * ASPECT;
          const dy = (position.y - point.y) * ySquash;
          const reach = 1 - Math.hypot(dx, dy) / brush;
          if (reach <= 0) continue;
          const w = fade * reach * reach;
          r += point.rgb[0] * w; g += point.rgb[1] * w; b += point.rgb[2] * w;
        }
        return [Math.min(255, r), Math.min(255, g), Math.min(255, b)];
      });
    },
  };
}

// The frame the card receives: 'rrggbb' per LED, every channel at or under the cap.
export function frameHex(rendered, cap) {
  return rendered.map(rgb => rgbToHex(capRgb(rgb, cap)));
}

export function sameFrame(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

// ---- the sender ----

// Holds the stream for one Play run. `authority` is the player's direct card
// authority; `createTransport` is injected so tests need no network.
export function createPlaySender({ authority, host, createTransport, proof = 'owner-confirmed-physical-control' }) {
  let transport = null;
  let stopped = false;
  let first = true;
  const ensurePermission = async () => {
    const controllerIntent = first ? 'Play' : undefined;
    first = false;
    if (!authority.ownerCapability || authority.readOnlyPermission) {
      await authority.issueOwnerCapability({ commissioningProof: proof, controllerIntent });
    }
  };
  return {
    // One frame; the owner permission (60 s) is asked for again whenever it has lapsed.
    async send(hexFrame) {
      if (stopped) return { ok: true, stopped: true };
      await ensurePermission();
      if (stopped) return { ok: true, stopped: true };
      transport ||= await createTransport(host, { authority });
      return transport.sendFrame(hexFrame);
    },
    // Hands the lights back at once. Failing to say so is harmless: the card lets go within 6 seconds.
    async stop() {
      if (stopped) return;
      stopped = true;
      try { await transport?.sendCancel?.(); } catch { /* the lease expires on the card */ }
      try { transport?.close?.(); } catch { /* already closed */ }
    },
  };
}

export async function defaultCreateTransport(host, { authority }) {
  const { createHttpFrameTransport } = await import('../lib/cardFrameStream.js');
  return createHttpFrameTransport(host, { authority });
}

// Asking for tilt on an iPhone needs a tap and a plain sentence first.
export const TILT_SENTENCE = 'Tilting your phone shifts the color. Your phone will ask once to use its motion sensors.';
export async function requestTilt(Orientation = globalThis.DeviceOrientationEvent) {
  if (!Orientation) return 'unavailable';
  if (typeof Orientation.requestPermission !== 'function') return 'granted';
  try { return (await Orientation.requestPermission()) === 'granted' ? 'granted' : 'denied'; } catch { return 'denied'; }
}
