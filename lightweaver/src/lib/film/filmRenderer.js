// Draws a film's pictures with the graphics chip. One renderer holds one piece:
//   const film = await createFilmRenderer(canvas, { scene, woods });
//   film.draw({ camera, colours, look, passes });
// `woods` are the sheets as lib/woodShape.js builds them, wall first. Nothing here knows
// about React, patterns or video.
import { distanceField } from './distanceField.js';
import {
  BULB, BULB_VERTEX, COPY, COPY_LAYER, COVER_VERTEX, FINISH, GROW, LAMP, LAMP_VERTEX, RIBBON, RIBBON_VERTEX, ROOM, SCENE, SHRINK,
} from './filmShaders.js';

const FIELD = 2048;  // the wood map: under a millimetre a pixel for a metre-wide piece
const MASK = 1024;
const ROOM_MAP = 512;
const FAR_MAP = 128;   // the wide, faint light of the LEDs
const BLOOM_STEPS = 6;
const [TITLE_W, TITLE_H] = [1600, 900];

const halton = (index, base) => { let f = 1; let r = 0; for (let i = index; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };
const rest = () => new Promise(done => { setTimeout(done, 0); });

export class FilmUnavailable extends Error {}

function makeProgram(gl, vertex, fragment) {
  const program = gl.createProgram();
  const parts = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  ['corner', 'aSpot', 'aKind', 'aRun', 'aPitch', 'aColour'].forEach((name, at) => gl.bindAttribLocation(program, at, name));
  gl.linkProgram(program);
  const places = new Map();
  return {
    program,
    check() {
      if (gl.getProgramParameter(program, gl.LINK_STATUS) || gl.isContextLost()) return;
      throw new FilmUnavailable([...parts.map(part => gl.getShaderInfoLog(part)), gl.getProgramInfoLog(program)].filter(Boolean).join('\n').trim() || 'A film shader did not link.');
    },
    at(name) { if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name)); return places.get(name); },
  };
}

export async function createFilmRenderer(canvas, { scene, woods, signal = null } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  if (!gl || !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
    throw new FilmUnavailable('This browser cannot draw the film.');
  }
  gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('EXT_float_blend');
  const sheets = scene.sheets.length;
  const surfaces = sheets + 1;
  const woodSide = scene.side * 1.06;
  const reach = scene.leds.reduce((most, led) => Math.max(most, led.z), 20);
  const lightSide = scene.side + Math.max(scene.side * 0.9, reach * 16);
  const lightSize = scene.side > 900 ? 768 : 512;

  const programs = {
    room: makeProgram(gl, COVER_VERTEX, ROOM), lamp: makeProgram(gl, LAMP_VERTEX, LAMP), scene: makeProgram(gl, COVER_VERTEX, SCENE),
    ribbon: makeProgram(gl, RIBBON_VERTEX, RIBBON), bulb: makeProgram(gl, BULB_VERTEX, BULB),
    shrink: makeProgram(gl, COVER_VERTEX, SHRINK), grow: makeProgram(gl, COVER_VERTEX, GROW), finish: makeProgram(gl, COVER_VERTEX, FINISH),
    copy: makeProgram(gl, COVER_VERTEX, COPY), layer: makeProgram(gl, COVER_VERTEX, COPY_LAYER),
  };

  const buffer = data => { const made = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, made); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); return made; };
  const n = scene.leds.length;
  const flat = (size, read) => { const out = new Float32Array(Math.max(1, n) * size); scene.leds.forEach((led, i) => out.set(read(led), i * size)); return out; };
  gl.bindVertexArray(gl.createVertexArray());
  const attribute = (at, data, size, type = gl.FLOAT, each = 1) => {
    const made = buffer(data);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, type, type !== gl.FLOAT, 0, 0);
    gl.vertexAttribDivisor(at, each);
    return made;
  };
  attribute(0, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2, gl.FLOAT, 0);
  attribute(1, flat(3, led => [led.x, led.y, led.z]), 3);
  attribute(2, flat(4, led => [led.aim, led.depth, led.throwX, led.throwY]), 4);
  attribute(3, flat(2, led => [led.dir.x, led.dir.y]), 2);
  attribute(4, flat(1, led => [led.pitch]), 1);
  const colourBuffer = attribute(5, new Uint8Array(Math.max(1, n) * 4), 4, gl.UNSIGNED_BYTE);

  const frameBuffer = gl.createFramebuffer();
  const options = (target, { min = gl.LINEAR, mag = gl.LINEAR } = {}) => {
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, mag);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const stackOf = (format, size, layers, { mips = false } = {}) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, mips ? Math.floor(Math.log2(size)) + 1 : 1, format, size, size, layers);
    options(gl.TEXTURE_2D_ARRAY, { min: mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR });
    return texture;
  };
  const flatTexture = (width, height) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
    options(gl.TEXTURE_2D);
    return { texture, width, height };
  };

  const field = stackOf(gl.R16F, FIELD, Math.max(1, sheets));
  const mask = stackOf(gl.R8, MASK, Math.max(1, sheets), { mips: true });
  const room = stackOf(gl.RGBA8, ROOM_MAP, surfaces);
  const light = stackOf(gl.RGBA16F, lightSize, surfaces, { mips: true });
  const farLight = stackOf(gl.RGBA16F, FAR_MAP, surfaces);
  const title = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, title);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, TITLE_W, TITLE_H);
  options(gl.TEXTURE_2D);

  const seen = scene.leds.some(led => led.aim > 0); // strips a person can see from the front
  let targets = null;
  let lost = false;
  const onLost = event => { event.preventDefault(); lost = true; };
  canvas.addEventListener('webglcontextlost', onLost);

  const stopIfAsked = () => { if (signal?.aborted) { dispose(); throw Object.assign(new Error('Stopped.'), { name: 'AbortError' }); } };

  // --- helpers for drawing ------------------------------------------------------
  let active = null;
  const use = program => { active = program; gl.useProgram(program.program); };
  const f = (name, ...values) => { const at = active.at(name); if (at !== null) gl[`uniform${values.length}f`](at, ...values); };
  const i = (name, value) => { const at = active.at(name); if (at !== null) gl.uniform1i(at, value); };
  const bind = (name, unit, target, texture) => {
    if (active.at(name) === null) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, texture);
    i(name, unit);
  };
  const into = (texture, width, height, layer = null) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, texture ? frameBuffer : null);
    if (texture && layer === null) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    else if (texture) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, layer);
    gl.viewport(0, 0, width, height);
  };
  const cover = () => gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
  const every = () => { if (n) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); };
  const maps = () => {
    bind('uField', 0, gl.TEXTURE_2D_ARRAY, field);
    bind('uMask', 1, gl.TEXTURE_2D_ARRAY, mask);
    f('uWoodSide', woodSide);
    f('uLightSide', lightSide);
    i('uSheets', sheets);
    if (sheets && active.at('uBack[0]') !== null) gl.uniform1fv(active.at('uBack[0]'), scene.sheets.map(sheet => sheet.back));
    if (sheets && active.at('uFront[0]') !== null) gl.uniform1fv(active.at('uFront[0]'), scene.sheets.map(sheet => sheet.front));
  };

  function dispose() {
    canvas.removeEventListener('webglcontextlost', onLost);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // --- the wood, once ---------------------------------------------------------------
  const pen = document.createElement('canvas');
  pen.width = FIELD; pen.height = FIELD;
  const ctx = pen.getContext('2d', { willReadFrequently: true });
  const small = document.createElement('canvas');
  small.width = MASK; small.height = MASK;
  const smallCtx = small.getContext('2d', { willReadFrequently: true });
  const perPixel = woodSide / FIELD;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  for (let layer = 0; layer < sheets; layer += 1) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, FIELD, FIELD);
    const scale = 1 / (scene.px * perPixel);
    ctx.setTransform(scale, 0, 0, scale, FIELD / 2 - scene.centre.x * scale, FIELD / 2 - scene.centre.y * scale);
    ctx.fill(woods[layer].wood, 'evenodd');
    const pixels = ctx.getImageData(0, 0, FIELD, FIELD).data;
    const alpha = new Uint8Array(FIELD * FIELD);
    for (let at = 0; at < alpha.length; at += 1) alpha[at] = pixels[at * 4 + 3];
    await rest(); stopIfAsked();
    const distances = distanceField(alpha, FIELD, perPixel);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, field);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, FIELD, FIELD, 1, gl.RED, gl.FLOAT, distances);
    smallCtx.clearRect(0, 0, MASK, MASK);
    smallCtx.drawImage(pen, 0, 0, MASK, MASK);
    const less = smallCtx.getImageData(0, 0, MASK, MASK).data;
    const cover8 = new Uint8Array(MASK * MASK);
    for (let at = 0; at < cover8.length; at += 1) cover8[at] = less[at * 4 + 3];
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, mask);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, MASK, MASK, 1, gl.RED, gl.UNSIGNED_BYTE, cover8);
    await rest(); stopIfAsked();
  }
  pen.width = 0; small.width = 0;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, mask);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);

  try { Object.values(programs).forEach(program => program.check()); } catch (error) { dispose(); throw error; }

  gl.disable(gl.BLEND);
  use(programs.room);
  maps();
  f('uSize', ROOM_MAP);
  for (let layer = 0; layer < surfaces; layer += 1) { into(room, ROOM_MAP, ROOM_MAP, layer); i('uSurface', layer); cover(); }

  // --- every frame ----------------------------------------------------------------------
  function drawLamps(colours) {
    if (colours && n) {
      gl.bindBuffer(gl.ARRAY_BUFFER, colourBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, colours);
    }
    const lamps = (layer, far) => {
      use(programs.lamp);
      f('uFar', far); f('uSurfaceZ', layer ? scene.sheets[layer - 1].front : 0);
      i('uSurface', layer);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      every();
    };
    use(programs.lamp);
    maps();
    for (let layer = 0; layer < surfaces; layer += 1) {
      into(farLight, FAR_MAP, FAR_MAP, layer);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      lamps(layer, 1);
    }
    use(programs.layer);
    gl.disable(gl.BLEND);
    f('uSize', lightSize);
    bind('uLayers', 3, gl.TEXTURE_2D_ARRAY, farLight);
    for (let layer = 0; layer < surfaces; layer += 1) { into(light, lightSize, lightSize, layer); f('uLayer', layer); cover(); }
    for (let layer = 0; layer < surfaces; layer += 1) { into(light, lightSize, lightSize, layer); lamps(layer, 0); }
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, light);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  // Reads one small copy of a surface's light back: 32 x 32 values.
  const readSide = 32;
  const readLevel = Math.log2(lightSize / readSide) | 0;
  const readActual = lightSize >> readLevel;
  function readLight(layer) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuffer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, light, readLevel, layer);
    const out = new Float32Array(readActual * readActual * 4);
    gl.readPixels(0, 0, readActual, readActual, gl.RGBA, gl.FLOAT, out);
    return out;
  }

  /**
   * How bright these colours make the piece: the light at its bright places, and the mean
   * colour the room gets from it. The film's exposure is set from a few of these, once.
   */
  function measure(colours) {
    drawLamps(colours);
    const bright = [];
    const mean = [0, 0, 0];
    for (let layer = 0; layer < surfaces; layer += 1) {
      const light32 = readLight(layer);
      for (let at = 0; at < light32.length; at += 4) {
        const value = light32[at] * 0.3 + light32[at + 1] * 0.5 + light32[at + 2] * 0.2;
        if (value > 0) bright.push(value);
        if (layer === 0) for (let c = 0; c < 3; c += 1) mean[c] += light32[at + c];
      }
    }
    bright.sort((a, b) => a - b);
    return { bright: bright[Math.floor(bright.length * 0.97)] || 0, mean: mean.map(value => value / (readActual * readActual)) };
  }

  function sized(width, height) {
    if (targets?.width === width && targets.height === height) return targets;
    const old = targets ? [targets.scene, targets.pass, ...targets.down, ...targets.up].filter(Boolean) : [];
    old.forEach(target => gl.deleteTexture(target.texture));
    canvas.width = width; canvas.height = height;
    const down = [];
    for (let step = 1; step <= BLOOM_STEPS; step += 1) down.push(flatTexture(Math.max(2, width >> step), Math.max(2, height >> step)));
    targets = { width, height, scene: flatTexture(width, height), down, up: down.slice(0, -1).map(target => flatTexture(target.width, target.height)), passes: 0, weight: 0 };
    return targets;
  }

  function cameraUniforms(camera, view, nudge, iris) {
    const tall = Math.tan(camera.fov / 2);
    f('uEye', ...camera.eye); f('uRight', ...camera.right); f('uUp', ...camera.up); f('uAhead', ...camera.ahead);
    f('uLens', tall * view[0] / view[1], tall);
    f('uFocus', camera.focus); f('uPixel', tall * 2 / view[1]);
    f('uNudge', ...nudge); f('uIris', ...iris); f('uView', ...view);
  }

  // One look through the camera, laid over the picture so far with `share` of the say.
  function expose({ target, camera, look, share, nudge, iris, turn }) {
    const { width, height } = target;
    const view = [width, height];
    const fill = look.mean.map(value => value * look.gain * 0.028);
    const lit = () => {
      f('uGain', look.gain); f('uAmbient', look.ambient); f('uLamp', look.lamp);
      bind('uLight', 3, gl.TEXTURE_2D_ARRAY, light);
    };
    const blendShare = () => {
      if (share >= 1) { gl.disable(gl.BLEND); return; }
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, share);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    };
    // Strips and LEDs are laid over their own view, so a shared view is finished on its own first.
    const alone = seen && share < 1;
    if (alone) target.pass ||= flatTexture(width, height);
    into(alone ? target.pass.texture : target.scene.texture, width, height);
    if (alone) gl.disable(gl.BLEND); else blendShare();
    use(programs.scene);
    maps();
    bind('uRoom', 2, gl.TEXTURE_2D_ARRAY, room);
    lit();
    cameraUniforms(camera, view, nudge, iris);
    f('uFloor', look.floor); f('uBench', look.bench ? 1 : 0); f('uPass', turn); f('uGrain', look.grain);
    f('uWall', ...look.wall); f('uWoodDark', ...look.woodDark); f('uWoodLight', ...look.woodLight);
    f('uPiece', scene.side / 2, scene.width, scene.height); f('uFill', ...fill);
    cover();
    if (!seen) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const program of [programs.ribbon, programs.bulb]) {
      use(program);
      maps();
      lit();
      f('uBulb', look.bulb);
      cameraUniforms(camera, view, nudge, iris);
      every();
    }
    if (!alone) return;
    use(programs.copy);
    into(target.scene.texture, width, height);
    blendShare();
    bind('uFrom', 0, gl.TEXTURE_2D, target.pass.texture);
    cover();
  }

  /**
   * One picture. `passes` are how many slightly different views are averaged: they smooth
   * the edges and blur what the lens is not focused on. With `more`, they are added to the
   * picture already there, so a still view keeps getting better. `next` and `mix` fade the
   * end of one shot into the start of another. `show` is the picture's brightness, `words`
   * how much of the title shows.
   */
  function draw({ camera, next = null, mix = 0, colours = null, look, width, height, passes = 1, more = false, show = 1, words = 0, seed = 0 }) {
    if (lost) throw new FilmUnavailable('The graphics chip let go of the film.');
    const target = sized(width, height);
    if (!more) { target.passes = 0; target.weight = 0; drawLamps(colours); }
    const steady = passes === 1 && !more; // a single view goes through the middle of the lens
    const views = next && mix > 0 ? [[camera, 1 - mix], [next, mix]] : [[camera, 1]];
    for (const [view, weight] of views) {
      if (!(weight > 0)) continue;
      const before = target.passes;
      for (let pass = 1; pass <= passes; pass += 1) {
        const count = (more ? before : 0) + pass;
        const turn = halton(count, 5) * Math.PI * 2;
        const wide = steady ? 0 : Math.sqrt(halton(count, 7)) * (view.iris || 0);
        const share = weight / passes;
        target.weight += more ? 1 : share;
        expose({
          target, camera: view, look, share: (more ? 1 : share) / target.weight, turn: count % 64,
          nudge: steady ? [0, 0] : [halton(count, 2) - 0.5, halton(count, 3) - 0.5],
          iris: [Math.cos(turn) * wide, Math.sin(turn) * wide],
        });
        target.passes = more ? count : Math.max(target.passes, pass);
      }
    }
    // Views added later count the same as the ones already there.
    if (!more) target.weight = target.passes;
    gl.disable(gl.BLEND);

    // The lens: bright light spreads a little, in ever wider circles.
    use(programs.shrink);
    let from = target.scene;
    target.down.forEach((to, step) => {
      into(to.texture, to.width, to.height);
      bind('uFrom', 0, gl.TEXTURE_2D, from.texture);
      f('uTo', to.width, to.height); f('uFirst', step === 0 ? 1 : 0);
      cover();
      from = to;
    });
    use(programs.grow);
    for (let step = target.up.length - 1; step >= 0; step -= 1) {
      const to = target.up[step];
      into(to.texture, to.width, to.height);
      gl.disable(gl.BLEND);
      f('uTo', to.width, to.height); f('uShare', 0.62);
      bind('uFrom', 0, gl.TEXTURE_2D, from.texture);
      cover();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      f('uShare', 0.38);
      bind('uFrom', 0, gl.TEXTURE_2D, target.down[step].texture);
      cover();
      from = to;
    }
    gl.disable(gl.BLEND);
    use(programs.finish);
    into(null, width, height);
    bind('uScene', 0, gl.TEXTURE_2D, target.scene.texture);
    bind('uBloom', 1, gl.TEXTURE_2D, from.texture);
    bind('uTitle', 2, gl.TEXTURE_2D, title);
    f('uTo', width, height); f('uBlend', look.bloom); f('uShow', show); f('uWords', words); f('uSeed', seed);
    cover();
  }

  /** `paint(ctx, width, height)` writes the words of the title on a clear picture. */
  function setTitle(paint, shape = 16 / 9) {
    const sheet = document.createElement('canvas');
    sheet.width = TITLE_W; sheet.height = TITLE_H;
    const words = sheet.getContext('2d');
    // The picture is stretched over the whole film, so the words are drawn squeezed to match.
    words.scale(TITLE_W / (TITLE_H * shape), 1);
    paint(words, TITLE_H * shape, TITLE_H);
    gl.bindTexture(gl.TEXTURE_2D, title);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
  }

  return {
    draw, measure, setTitle, dispose,
    largest: Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS)),
    passes: () => targets?.passes || 0,
    get lost() { return lost; },
    software: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || gl.RENDERER) || ''),
  };
}
