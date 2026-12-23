// Runs the front door's piece on a canvas: where it sits for each part of the
// page, how it answers the pointer, and how it stays light on a slow computer.
import { LIGHT, VERTEX, WOOD, show } from './litPieceShader.js';

export const LIGHT_COUNT = 156; // 30 + 36 + 42 + 48 lights on the four rings
export const RINGS = ['Centre', 'Inner', 'Middle', 'Outer'];
const RING_EDGES = [0.37, 0.59, 0.83, 1.12];

// Colours are light on the piece, not interface colours: red, green, blue 0..255.
export const PIECE_LOOKS = [
  { id: 'ember', name: 'Ember', mode: 0, colors: [[255, 138, 31], [255, 182, 72], [217, 72, 15], [242, 106, 27]] },
  { id: 'ocean', name: 'Ocean', mode: 1, colors: [[27, 127, 196], [47, 196, 192], [22, 85, 160], [143, 227, 216]] },
  { id: 'aurora', name: 'Aurora', mode: 2, colors: [[53, 192, 122], [122, 90, 216], [42, 166, 160], [198, 90, 168]] },
  { id: 'moss', name: 'Moss', mode: 3, colors: [[127, 168, 58], [217, 182, 74], [63, 125, 58], [184, 207, 92]] },
];

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = x => x * x * (3 - 2 * x);
const span = (x, a, b) => ease(clamp((x - a) / (b - a)));

const LIT = { wood: 1, lit: 1, line: 0, cut: 1, dots: 0, placed: 1, wall: 0 };
const STAGES = {
  hero: { ...LIT, x: 0.79, y: 0.5, s: 0.52, cut: 0, placed: 0 },
  draw: { ...LIT, x: 0.72, y: 0.5, s: 0.4, wood: 0, lit: 0, line: 1, placed: 0 },
  place: { ...LIT, x: 0.72, y: 0.5, s: 0.4, wood: 0, lit: 0, line: 0.45, dots: 1 },
  color: { ...LIT, x: 0.74, y: 0.5, s: 0.44 },
  wall: { ...LIT, x: 0.69, y: 0.52, s: 0.27, wall: 1 },
};

/** Narrow or upright screens put the piece above the words. front-door.css uses the same query. */
export const STACKED = '(max-width: 560px), (max-width: 1000px) and (orientation: portrait)';

/**
 * What the piece shows at a scroll position. `sections` are { stage, top, height, free, right }
 * in page order; `free` is the room above the words, where a stacked page puts the piece, and
 * `right` is where the words end, which the piece keeps clear of when they sit side by side.
 * A tall section holds the view while it is drawn or placed.
 */
export function pieceStateAt(scroll, view, sections) {
  let state = { ...STAGES[sections[0]?.stage || 'hero'] };
  state.free = sections[0]?.free || 0;
  state.right = sections[0]?.right || 0;
  for (const { stage, top, height, free = 0, right = 0 } of sections.slice(1)) {
    const enter = span((scroll - (top - view)) / view, 0.2, 0.9);
    if (enter <= 0) break;
    const next = { ...STAGES[stage], free, right }, from = state, held = clamp((scroll - top) / Math.max(1, height - view));
    state = {};
    for (const key of Object.keys(next)) state[key] = from[key] + (next[key] - from[key]) * enter;
    if (stage === 'draw') { state.cut = clamp(0.2 * enter + held * 1.05); state.line = clamp(enter * 2); state.placed = 0; }
    if (stage === 'place') { state.placed = clamp(0.12 * enter + held * 1.1); state.dots = clamp(enter * 2); state.cut = 1; }
  }
  return state;
}

const MOST_PIXELS = 2.1e6;  // a large screen is drawn a little softer, not slower
const BUSY_GAP = 15;        // ms between frames while something is being moved
const CALM_GAP = 40;        // ms between frames while only the light drifts
const LIGHT_SIZE = 192;     // the grid the moving light is worked out on

// Compiling can take a while, so nothing here waits for it: ask `ready()` each frame.
function build(gl, sources) {
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vertex, VERTEX);
  gl.compileShader(vertex);
  const made = sources.map(source => {
    const program = gl.createProgram(), shader = gl.createShader(gl.FRAGMENT_SHADER), at = new Map();
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, vertex);
    gl.attachShader(program, shader);
    gl.bindAttribLocation(program, 0, 'a');
    gl.linkProgram(program);
    return { program, u: name => { if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name)); return at.get(name); } };
  });
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  return {
    made,
    ready: () => !parallel || made.every(({ program }) => gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)),
    linked: () => made.every(({ program }) => gl.getProgramParameter(program, gl.LINK_STATUS)),
  };
}

// Pictures the other programs can read, one texture unit each. Returns how to draw into them.
function pictures(gl, unit, size, formats, { smaller = false, wrap = gl.CLAMP_TO_EDGE } = {}) {
  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  formats.forEach((format, i) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit + i);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, smaller ? Math.log2(size) + 1 : 1, format, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smaller ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0);
  });
  gl.drawBuffers(formats.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, size, size);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (smaller) formats.forEach((_, i) => { gl.activeTexture(gl.TEXTURE0 + unit + i); gl.generateMipmap(gl.TEXTURE_2D); });
  };
}

// With no graphics chip the drawing holds up the whole page, clicks included.
function drawsInSoftware(gl) {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
}

/**
 * Starts the piece. Returns null when this browser cannot draw it well (the page then
 * keeps its still picture). `onPlaced(count)` hears how many lights are placed.
 */
export function startLitPiece({ canvas, scroller, sections, still = false, onPlaced = () => {}, onFailed = () => {}, onTooSlow = () => {} }) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, depth: false, powerPreference: 'low-power' });
  if (!gl || drawsInSoftware(gl)) return null;
  const programs = build(gl, [WOOD, LIGHT, show(false), show(true)]);
  const [wood, light, plain, withLines] = programs.made;
  let drawLight = null; // set once the programs are ready and the wood is drawn

  let held = still, time = 20, on = still ? 1.3 : 0, last = 0, drawnAt = 0, frame = 0, stopped = false;
  let quality = Math.min(window.devicePixelRatio || 1, 1.5), slow = 0, seen = 0, dirty = true, shown = -1;
  let view = null, state = STAGES.hero, near = 0, nearGoal = 0, level = 1, levelGoal = 1, selected = -1, glow = 0;
  let mouse = [0, 0], mouseGoal = [0, 0];
  let looks = [0, 0, 0, 0];
  const linear = look => PIECE_LOOKS[look].colors.flat().map(v => (v / 255) ** 2.2);
  let colors = looks.flatMap(linear);

  const stacked = window.matchMedia(STACKED);
  const box = () => sections().map(el => {
    const left = scroller.getBoundingClientRect().left, words = el.querySelector('h1, h2');
    const right = Math.max(0, ...[...(words?.parentElement.children || [])].map(child => child.getBoundingClientRect().right - left));
    return { stage: el.dataset.stage, top: el.offsetTop, height: el.offsetHeight, free: words?.offsetTop || 0, right };
  });
  let layout = box();
  const resize = () => { layout = box(); dirty = true; };
  const observer = new ResizeObserver(resize);
  observer.observe(scroller);
  sections().forEach(el => observer.observe(el));

  const place = event => {
    if (!view) return null;
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left - view.x) / view.scale, -(event.clientY - rect.top - view.y) / view.scale];
  };
  const move = event => {
    if (event.pointerType === 'touch' && event.type === 'pointermove' && !event.isPrimary) return;
    const spot = place(event);
    if (!spot) return;
    mouseGoal = spot; nearGoal = 1;
    dirty = true;
  };
  const leave = () => { nearGoal = 0; dirty = true; };
  const touch = () => { dirty = true; };
  scroller.addEventListener('pointermove', move);
  scroller.addEventListener('pointerleave', leave);
  scroller.addEventListener('pointercancel', leave);
  scroller.addEventListener('scroll', touch, { passive: true });
  const lost = event => { event.preventDefault(); stop(); onFailed(); };
  canvas.addEventListener('webglcontextlost', lost);

  // The wood never changes, so it is drawn once, about as fine as it will ever be shown.
  function prepare(w, h) {
    const size = Math.min(h, w) * quality > 800 ? 2048 : 1024;
    gl.useProgram(wood.program);
    gl.uniform1f(wood.u('size'), size);
    pictures(gl, 0, size, [gl.RGBA8, gl.RGBA8], { smaller: true, wrap: gl.REPEAT })();
    drawLight = pictures(gl, 2, LIGHT_SIZE, [gl.RGB10_A2]);
    gl.useProgram(light.program);
    gl.uniform1f(light.u('size'), LIGHT_SIZE);
    for (const { program, u } of [plain, withLines]) {
      gl.useProgram(program);
      ['takes_', 'marks_', 'light_'].forEach((name, i) => gl.uniform1i(u(name), i));
    }
  }

  function draw(now) {
    if (stopped) return;
    frame = requestAnimationFrame(draw);
    const gap = now - last;
    last = now;
    const w = canvas.clientWidth, h = canvas.clientHeight, scroll = scroller.scrollTop;
    if (!w || !h) return;
    if (!drawLight) {
      if (!programs.ready()) return;
      if (!programs.linked()) { stop(); onFailed(); return; }
      prepare(w, h);
    }
    const end = layout.at(-1);
    if (end && scroll > end.top + end.height) return; // covered by the last part of the page
    const settling = Math.abs(nearGoal - near) + Math.abs(levelGoal - level) + glow > 0.004
      || on < 1.3
      || looks.flatMap(linear).some((v, i) => Math.abs(v - colors[i]) > 0.003);
    // Answer a scroll or the pointer at once. Light that only drifts needs far fewer.
    const moving = dirty || settling;
    if (now - drawnAt < (moving ? BUSY_GAP : CALM_GAP) || (held && !moving)) return;
    const dt = Math.min(0.05, (now - drawnAt) / 1000);
    drawnAt = now;
    dirty = false;

    // Keep it smooth: fewer pixels first, then hold still.
    if (++seen > 6) {
      slow = gap > 26 ? slow + gap / 26 : Math.max(0, slow - 1);
      if (slow > 12) {
        slow = 0; seen = 0;
        if (quality > 0.55) quality *= 0.72;
        else if (!held) { held = true; on = 1.3; onTooSlow(); }
      }
    }
    const sharp = Math.min(quality, Math.sqrt(MOST_PIXELS / (w * h)));
    const W = Math.round(w * sharp), H = Math.round(h * sharp);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }

    if (!held) time += dt;
    on = Math.min(1.3, on + dt * 0.55);
    state = pieceStateAt(scroll, h, layout);
    // A very short phone shares its first row with the name and Sign in, so lean between them.
    view = stacked.matches
      ? { x: w * (0.5 + 0.025 * clamp((170 - state.free) / 40)), y: state.free * 0.5, scale: Math.min(w * 0.5, state.free * 0.38) * (1 - 0.18 * state.wall) }
      : { x: w * state.x, y: h * state.y, scale: Math.min(Math.min(h, w * 0.62) * state.s, (w * state.x - state.right - 20) / 1.16) };
    const quick = still ? 1 : 1 - Math.exp(-dt * 7), calm = still ? 1 : 1 - Math.exp(-dt * 3);
    mouse = mouse.map((v, i) => v + (mouseGoal[i] - v) * quick);
    near += (nearGoal - near) * quick;
    level += (levelGoal - level) * quick;
    glow = Math.max(0, glow - dt * 0.8);
    const goal = looks.flatMap(linear);
    colors = colors.map((v, i) => v + (goal[i] - v) * calm);

    gl.useProgram(light.program);
    gl.uniform2f(light.u('mouse'), ...mouse);
    gl.uniform3fv(light.u('pal'), colors);
    gl.uniform1fv(light.u('mode'), looks.map(look => PIECE_LOOKS[look].mode));
    for (const [key, value] of Object.entries({ t: time, on, level, near: near * state.lit, dots: state.dots })) gl.uniform1f(light.u(key), value);
    drawLight();

    const { program, u } = state.line > 0 || state.dots > 0 ? withLines : plain;
    gl.useProgram(program);
    gl.viewport(0, 0, W, H);
    gl.uniform2f(u('ctr'), view.x * sharp, (h - view.y) * sharp);
    const values = { scl: view.scale * sharp, t: time, on, level, sel: selected, selGlow: Math.min(1, glow) * state.lit };
    for (const key of ['wood', 'lit', 'line', 'cut', 'dots', 'placed', 'wall']) values[key] = state[key];
    for (const [key, value] of Object.entries(values)) gl.uniform1f(u(key), value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const count = Math.round(state.placed * LIGHT_COUNT);
    if (count !== shown) { shown = count; onPlaced(count); }
  }
  frame = requestAnimationFrame(draw);

  function stop() {
    stopped = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    scroller.removeEventListener('pointermove', move);
    scroller.removeEventListener('pointerleave', leave);
    scroller.removeEventListener('pointercancel', leave);
    scroller.removeEventListener('scroll', touch);
    canvas.removeEventListener('webglcontextlost', lost);
  }

  return {
    stop,
    setHeld(value) { held = value; dirty = true; },
    setLevel(value) { levelGoal = value; dirty = true; },
    setLooks(next) { looks = [...next]; dirty = true; },
    showRing(ring) { selected = ring; glow = 1.6; dirty = true; },
    ringAt(event) {
      const spot = place(event);
      if (!spot) return -1;
      const x = Math.abs(spot[0]), y = Math.abs(spot[1]), d = Math.max(x, x * 0.5 + y * 0.8660254);
      return RING_EDGES.findIndex(edge => d < edge);
    },
  };
}
