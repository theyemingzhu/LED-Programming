// Runs the front door's piece: where it sits for each part of the page, how it
// answers the pointer, and how it stays light. It is a stack of pictures that the
// browser moves by itself; only the light behind the wood is drawn while it moves.
import { startDrawing } from './litPieceLines.js';
import { LIGHT, REACH, ROOM, VERTEX, WOOD } from './litPieceShader.js';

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

const CALM_GAP = 45;     // ms between pictures of the light while it only drifts
const LIGHT_SIZE = 384;  // the light behind the wood; it is soft, so the wood on top gives the detail
const GLOW_SIZE = 96;    // its glow on the wall
const ROOM_SIZE = 1024;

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

// With no graphics chip the drawing holds up the whole page, clicks included.
function drawsInSoftware(gl) {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
}

/**
 * Starts the piece inside `stage`. Returns null when this browser cannot draw it well (the page
 * then keeps its still picture). `onPlaced(count)` hears how many lights are placed.
 */
export function startLitPiece({ stage, scroller, sections, still = false, onPlaced = () => {}, onFailed = () => {}, onTooSlow = () => {} }) {
  const patch = document.createElement('canvas');
  const gl = patch.getContext('webgl2', { antialias: false, alpha: true, depth: false, powerPreference: 'low-power' });
  if (!gl || drawsInSoftware(gl)) return null;
  const programs = build(gl, [WOOD, ROOM, LIGHT]);
  const [wood, room, light] = programs.made;
  let layers = null; // the stack of pictures, once the programs are ready

  let held = still, time = 20, on = still ? 1.3 : 0, last = 0, drawnAt = 0, frame = 0, stopped = false;
  let slow = 0, dirty = true, relit = true, shown = -1, size = [0, 0];
  let state = STAGES.hero, covered = false, view = null, near = 0, nearGoal = 0, level = 1, levelGoal = 1, selected = -1, flare = 0;
  let mouse = [0, 0], mouseGoal = [0, 0];
  let looks = [0, 0, 0, 0];
  const linear = look => PIECE_LOOKS[look].colors.flat().map(v => (v / 255) ** 2.2);
  let colors = looks.flatMap(linear), goal = colors;

  const stacked = window.matchMedia(STACKED);
  const box = () => sections().map(el => {
    const left = scroller.getBoundingClientRect().left, words = el.querySelector('h1, h2');
    const right = Math.max(0, ...[...(words?.parentElement.children || [])].map(child => child.getBoundingClientRect().right - left));
    return { stage: el.dataset.stage, top: el.offsetTop, height: el.offsetHeight, free: words?.offsetTop || 0, right };
  });
  let layout = box();
  const resize = () => { layout = box(); size = [stage.clientWidth, stage.clientHeight]; dirty = true; };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(scroller);
  observer.observe(stage);
  sections().forEach(el => observer.observe(el));

  const place = event => {
    if (!view) return null;
    const rect = stage.getBoundingClientRect();
    return [(event.clientX - rect.left - view.x) / view.scale, -(event.clientY - rect.top - view.y) / view.scale];
  };
  const move = event => {
    if (event.pointerType === 'touch' && event.type === 'pointermove' && !event.isPrimary) return;
    const spot = place(event);
    if (!spot) return;
    mouseGoal = spot; nearGoal = 1; relit = true;
  };
  const leave = () => { nearGoal = 0; relit = true; };
  const touch = () => { dirty = true; };
  scroller.addEventListener('pointermove', move);
  scroller.addEventListener('pointerleave', leave);
  scroller.addEventListener('pointercancel', leave);
  scroller.addEventListener('scroll', touch, { passive: true });
  const lost = event => { event.preventDefault(); stop(); onFailed(); };
  patch.addEventListener('webglcontextlost', lost);

  function paint({ program, u }, side, reach, from = 0) {
    gl.useProgram(program);
    gl.viewport(0, from, side, side);
    gl.uniform2f(u('from'), 0, from);
    gl.uniform1f(u('size'), side);
    gl.uniform1f(u('reach'), reach);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // One picture of the stack, centred on the piece and `reach` wide on each side.
  function layer(name, side, reach) {
    const canvas = document.createElement('canvas');
    canvas.width = side; canvas.height = side;
    canvas.className = `front-layer is-${name}`;
    stage.append(canvas);
    return { canvas, reach, pen: canvas.getContext('2d'), was: '' };
  }

  // Everything that never changes is drawn here, once.
  function prepare() {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5), [w, h] = size;
    const side = Math.min(2048, Math.ceil(Math.min(h * 0.53, w * 0.5) * REACH.wood * 2 * ratio));
    const once = (program, name, pixels, reach) => {
      const made = layer(name, pixels, reach);
      patch.width = pixels; patch.height = pixels;
      paint(program, pixels, reach);
      made.pen.drawImage(patch, 0, 0);
      return made;
    };
    const made = { room: once(room, 'room', ROOM_SIZE, REACH.room), glow: layer('glow', GLOW_SIZE, REACH.glow) };
    // The light and the wood in front of it move and fade as one. The patch of light also
    // holds the glow, in a strip below that the frame cuts off.
    const frameBox = document.createElement('div');
    frameBox.className = 'front-layer is-lit';
    stage.append(frameBox);
    made.lit = { canvas: frameBox, reach: REACH.wood, was: '' };
    const front = once(wood, 'wood', side, REACH.wood).canvas;
    patch.width = LIGHT_SIZE; patch.height = LIGHT_SIZE + GLOW_SIZE;
    frameBox.append(patch, front);
    made.drawing = startDrawing((name, reach, pixels = Math.min(side, 1536)) => layer(name, pixels, reach), REACH.wood);
    layers = made;
  }

  function show(item, opacity, [x, y] = [0, 0]) {
    const { canvas, reach, was } = item;
    const css = opacity > 0.004
      ? `opacity:${opacity.toFixed(3)};transform:translate3d(${(view.x + x * view.scale).toFixed(2)}px,${(view.y + y * view.scale).toFixed(2)}px,0) scale(${(view.scale * reach / 100).toFixed(5)})`
      : 'display:none';
    if (css !== was) { canvas.style.cssText = css; item.was = css; }
  }

  function drawLight(state) {
    const { u } = light;
    gl.useProgram(light.program);
    gl.uniform2f(u('mouse'), ...mouse);
    gl.uniform3fv(u('pal'), colors);
    gl.uniform1fv(u('mode'), looks.map(look => PIECE_LOOKS[look].mode));
    const values = { t: time, on, level, near, wall: state.wall, sel: selected, flare: Math.min(1, flare) * 0.9, glowing: 0 };
    for (const [key, value] of Object.entries(values)) gl.uniform1f(u(key), value);
    paint(light, LIGHT_SIZE, REACH.wood, GLOW_SIZE);
    gl.uniform1f(u('glowing'), 1);
    paint(light, GLOW_SIZE, REACH.glow);
    const { pen } = layers.glow;
    pen.clearRect(0, 0, GLOW_SIZE, GLOW_SIZE);
    pen.drawImage(patch, 0, LIGHT_SIZE, GLOW_SIZE, GLOW_SIZE, 0, 0, GLOW_SIZE, GLOW_SIZE);
  }

  function draw(now) {
    if (stopped) return;
    frame = requestAnimationFrame(draw);
    const [w, h] = size;
    if (!w || !h) return;
    if (!layers) {
      if (!programs.ready()) return;
      if (!programs.linked()) { stop(); onFailed(); return; }
      prepare();
    }
    const gap = now - last;
    last = now;
    const end = layout.at(-1), scroll = dirty ? scroller.scrollTop : 0;
    if (dirty) {
      dirty = false;
      covered = Boolean(end) && scroll > end.top + end.height; // the last part of the page is over it
      if (!covered) {
        const before = state;
        state = pieceStateAt(scroll, h, layout);
        relit ||= state.wall !== before.wall || (state.lit > 0 && !(before.lit > 0));
        // A very short phone shares its first row with the name and Sign in, so lean between them.
        view = stacked.matches
          ? { x: w * (0.5 + 0.025 * clamp((170 - state.free) / 40)), y: state.free * 0.5, scale: Math.min(w * 0.5, state.free * 0.38) * (1 - 0.18 * state.wall) }
          : { x: w * state.x, y: h * state.y, scale: Math.min(Math.min(h, w * 0.62) * state.s, (w * state.x - state.right - 20) / 1.16) };
        arrange();
      }
    }
    if (covered || state.lit <= 0) return;

    const settling = Math.abs(nearGoal - near) + Math.abs(levelGoal - level) + flare > 0.004 || on < 1.3
      || goal.some((v, i) => Math.abs(v - colors[i]) > 0.003);
    const moving = relit || settling;
    if (now - drawnAt < (moving ? 15 : CALM_GAP) || (held && !moving)) return;
    const dt = Math.min(0.05, (now - drawnAt) / 1000);
    drawnAt = now;
    relit = false;
    slow = gap > 40 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 30 && !held) { held = true; on = 1.3; onTooSlow(); }

    if (!held) time += dt;
    on = Math.min(1.3, on + dt * 0.55);
    const quick = still ? 1 : 1 - Math.exp(-dt * 7), calm = still ? 1 : 1 - Math.exp(-dt * 3);
    mouse = mouse.map((v, i) => v + (mouseGoal[i] - v) * quick);
    near += (nearGoal - near) * quick;
    if (level !== levelGoal) { level += (levelGoal - level) * quick; if (Math.abs(levelGoal - level) < 0.002) level = levelGoal; arrange(); }
    flare = Math.max(0, flare - dt * 0.8);
    colors = colors.map((v, i) => v + (goal[i] - v) * calm);
    drawLight(state);
  }

  // Slides, scales and fades the pictures. The browser does this without drawing them again.
  function arrange() {
    const { drawing } = layers;
    show(layers.room, state.wall * (0.45 + 0.55 * level));
    show(layers.glow, state.lit);
    show(layers.lit, state.lit);
    const tip = drawing.update(state);
    show(drawing.lines, state.line ** 0.45);
    show(drawing.lights, state.dots);
    show(drawing.tip, tip ? Math.max(state.line, state.dots) : 0, tip || undefined);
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
    patch.removeEventListener('webglcontextlost', lost);
    stage.replaceChildren();
  }

  return {
    stop,
    setHeld(value) { held = value; relit = true; },
    setLevel(value) { levelGoal = value; relit = true; },
    setLooks(next) { looks = [...next]; goal = looks.flatMap(linear); relit = true; },
    showRing(ring) { selected = ring; flare = 1.6; relit = true; },
    ringAt(event) {
      const spot = place(event);
      if (!spot) return -1;
      const x = Math.abs(spot[0]), y = Math.abs(spot[1]), d = Math.max(x, x * 0.5 + y * 0.8660254);
      return RING_EDGES.findIndex(edge => d < edge);
    },
  };
}
