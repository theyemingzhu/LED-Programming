import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { hasOuterEdge, lightPool } from '../../../lib/wallView.js';
import { stackPicture } from '../../../lib/woodStack.js';
import { ledIntensity, ledRgb } from '../../../lib/previewVisuals.js';

const LIGHT_SCALE = 0.25; // light has no hard edges, so it is painted small and stretched
const WALL_REACH = 2.6;   // the light on the wall spreads further than behind the wood
const DARK = 0.015;

function pathBoxes(paths) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  document.body.appendChild(svg);
  const boxes = paths.map(d => {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    const { x, y, width, height } = path.getBBox();
    return { x, y, width, height };
  });
  svg.remove();
  return boxes;
}

const area = box => box.width * box.height;

// The wood: every cut line filled by the even-odd rule, so an outline is wood, a
// shape inside it is a hole, and a shape inside the hole is wood again.
function buildWood(paths) {
  if (!paths.length) return null;
  const boxes = pathBoxes(paths);
  const wood = new Path2D();
  paths.forEach(d => wood.addPath(new Path2D(d)));
  const x = Math.min(...boxes.map(box => box.x));
  const y = Math.min(...boxes.map(box => box.y));
  const w = Math.max(...boxes.map(box => box.x + box.width)) - x;
  const h = Math.max(...boxes.map(box => box.y + box.height)) - y;
  // One shape on its own is the wood itself.
  if (boxes.length === 1 || hasOuterEdge(boxes)) {
    const outer = boxes.reduce((best, box, i) => (area(box) > area(boxes[best]) ? i : best), 0);
    return { wood, edge: new Path2D(paths[outer]), box: { x, y, w, h } };
  }
  const pad = Math.max(w, h) * 0.05;
  const box = { x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 };
  const edge = new Path2D();
  edge.roundRect(box.x, box.y, box.w, box.h, pad * 0.6);
  wood.addPath(edge);
  return { wood, edge, box };
}

const seeded = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function paintWood(ctx, { wood, box }, tone) {
  ctx.save();
  ctx.fillStyle = tone('--wall-wood');
  ctx.fill(wood, 'evenodd');
  ctx.globalCompositeOperation = 'source-atop';
  const next = seeded(11);
  const lines = 130;
  for (let i = 0; i < lines; i++) {
    const y = box.y + (i + next()) * box.h / lines;
    const bend = () => y + (next() - 0.5) * box.h * 0.022;
    ctx.strokeStyle = tone(next() > 0.5 ? '--wall-grain-light' : '--wall-grain-dark');
    ctx.lineWidth = box.h * (0.0012 + next() * 0.0028);
    ctx.beginPath();
    ctx.moveTo(box.x, bend());
    ctx.bezierCurveTo(box.x + box.w * 0.3, bend(), box.x + box.w * 0.7, bend(), box.x + box.w, bend());
    ctx.stroke();
  }
  ctx.restore();
}

// What the LEDs of one light are showing now.
function litLeds(strips, hidden, frame) {
  const leds = [];
  for (const strip of strips) {
    if (hidden[strip.id]) continue;
    const pixels = strip.pixels || [];
    const colours = frame?.get(strip.id)?.leds;
    if (!colours || !pixels.length) continue;
    const far = pixels[Math.min(1, pixels.length - 1)];
    const pitch = Math.hypot(far.x - pixels[0].x, far.y - pixels[0].y);
    pixels.forEach((pixel, i) => {
      if (ledIntensity(colours[i]) > DARK) leds.push({ x: pixel.x, y: pixel.y, pitch, ...ledRgb(colours[i]) });
    });
  }
  return leds;
}

function paintLight(ctx, leds, pxPerMm, spread, amount) {
  ctx.globalCompositeOperation = 'lighter';
  for (const { x, y, r, g, b, pitch } of leds) {
    const pool = lightPool(pitch, pxPerMm);
    const reach = pool.reach * spread;
    const light = ctx.createRadialGradient(x, y, 0, x, y, reach);
    const at = share => `rgb(${r} ${g} ${b} / ${(pool.strength * amount * share).toFixed(4)})`;
    light.addColorStop(0, at(1));
    light.addColorStop(0.35, at(0.55));
    light.addColorStop(0.7, at(0.14));
    light.addColorStop(1, at(0));
    ctx.fillStyle = light;
    ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  }
}

// Every LED as its own crisp point, so where the lights sit is never a guess. One with
// wood in front of it, or one that is dark, is a faint ring.
const LED_PX = 3;
function paintLeds(ctx, spots, frame, unit, ring, off) {
  for (const { x, y, stripId, index, covered } of spots) {
    const colour = frame?.get(stripId)?.leds?.[index];
    const circle = radius => { ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); };
    ctx.strokeStyle = off;
    ctx.lineWidth = unit;
    circle(LED_PX * 0.9 * unit);
    ctx.stroke();
    const level = covered || !colour ? 0 : ledIntensity(colour);
    if (!level) continue;
    // The point fades in over the ring, so an LED passing through dark never pops.
    ctx.globalAlpha = Math.sqrt(level);
    const { r, g, b } = ledRgb(colour);
    const hot = channel => Math.round(channel + (255 - channel) * 0.6 * level);
    const dot = (radius, fill) => { ctx.fillStyle = fill; circle(radius); ctx.fill(); };
    dot(LED_PX * 1.35 * unit, ring);
    dot(LED_PX * unit, `rgb(${r} ${g} ${b})`);
    dot(LED_PX * 0.55 * unit, `rgb(${hot(r)} ${hot(g)} ${hot(b)})`);
    ctx.globalAlpha = 1;
  }
}

// How far a light spreads on the wall and on wood, and how strongly, by the way it faces.
// On its side it grazes the surface: a narrow, softer band. Forward it lights nothing behind it.
const THROW = {
  back: { wall: [WALL_REACH, 0.3], wood: [1.9, 0.6] },
  side: { wall: [1.3, 0.22], wood: [0.9, 0.55] },
};

/**
 * The piece as it hangs, from the wall forward. Every sheet of wood stops the light in
 * front of it from reaching what is behind, except through its cuts, and covers whatever
 * is behind it, except at its cuts (lib/woodStack.js).
 */
export function WallView({ svgRef, camera, size, layers, strips, stack, hidden, frame, pxPerMm, theme }) {
  const canvasRef = useRef(null);
  const cache = useRef({});
  const picture = useMemo(() => stackPicture(stack.filter(item => !hidden[item.id]), layers), [stack, layers, hidden]);
  const sheetKey = picture.sheets.map(sheet => sheet.paths.join('|')).join('||');
  const sheets = useMemo(() => picture.sheets.map(sheet => buildWood(sheet.paths)), [sheetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const lights = useMemo(() => {
    const byId = new Map(strips.map(strip => [strip.id, strip]));
    return picture.lights.map(light => ({ ...light, strips: light.stripIds.map(id => byId.get(id)).filter(strip => strip && !hidden[strip.id]) }));
  }, [picture, strips, hidden]);
  // Which LEDs have wood in front of them.
  const spots = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    return lights.flatMap(light => light.strips.flatMap(strip => (strip.pixels || []).map(({ x, y }, index) => ({
      x, y, index, stripId: strip.id, covered: sheets.slice(light.depth).some(sheet => ctx.isPointInPath(sheet.wood, x, y, 'evenodd')),
    }))));
  }, [lights, sheets]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const screen = svgRef.current?.getScreenCTM();
    if (!canvas || !screen) return;
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const styles = getComputedStyle(canvas);
    const tone = name => styles.getPropertyValue(name).trim();
    const place = (ctx, scale) => ctx.setTransform(screen.a * scale, screen.b * scale, screen.c * scale, screen.d * scale,
      (screen.e - rect.left) * scale, (screen.f - rect.top) * scale);
    const sheet = (name, width, height) => {
      const layer = cache.current[name] ||= document.createElement('canvas');
      if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height; }
      return layer;
    };
    const clear = layer => {
      const ctx = layer.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, layer.width, layer.height);
      return ctx;
    };

    // The canvas pixels a box in the artwork covers, kept inside the canvas.
    const onScreen = box => {
      const corners = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]];
      const xs = corners.map(([px, py]) => (screen.a * px + screen.c * py + screen.e - rect.left) * dpr);
      const ys = corners.map(([px, py]) => (screen.b * px + screen.d * py + screen.f - rect.top) * dpr);
      const left = Math.max(0, Math.floor(Math.min(...xs)) - 2);
      const top = Math.max(0, Math.floor(Math.min(...ys)) - 2);
      return [left, top, Math.min(w, Math.ceil(Math.max(...xs)) + 2) - left, Math.min(h, Math.ceil(Math.max(...ys)) + 2) - top];
    };

    // The bare wood only changes with the artwork, the camera and the theme.
    const woodKey = [sheetKey, screen.a, screen.e, screen.f, rect.left, rect.top, w, h, theme].join(';');
    if (cache.current.woodKey !== woodKey) {
      sheets.forEach((wood, i) => {
        const ctx = clear(sheet(`board${i}`, w, h));
        place(ctx, dpr);
        paintWood(ctx, wood, tone);
        // Its shadow on whatever is behind it. A blur this wide is too slow to draw every frame.
        const shade = clear(sheet(`shade${i}`, w, h));
        place(shade, dpr);
        shade.shadowColor = tone('--wall-shadow');
        shade.shadowBlur = (i ? 12 : 26) * dpr;
        shade.shadowOffsetY = (i ? 5 : 8) * dpr;
        shade.fillStyle = tone('--wall-back');
        shade.fill(wood.wood, 'evenodd');
        shade.shadowColor = 'transparent';
      });
      cache.current.woodKey = woodKey;
    }

    // The light that lands on each surface: 0 is the wall, i + 1 is sheet i.
    const small = [Math.ceil(rect.width * LIGHT_SCALE), Math.ceil(rect.height * LIGHT_SCALE)];
    const landed = [null, ...sheets].map((_, i) => clear(sheet(`landed${i}`, ...small)));
    lights.forEach(light => {
      const shape = THROW[light.aim];
      const leds = shape && litLeds(light.strips, hidden, frame);
      if (!leds?.length) return;
      for (let at = light.depth; at >= 0; at -= 1) {
        const [spread, amount] = at === 0 ? shape.wall : shape.wood;
        const ctx = clear(sheet('beam', ...small));
        place(ctx, LIGHT_SCALE);
        paintLight(ctx, leds, pxPerMm, spread, amount);
        // Wood between the light and this surface keeps the light off it.
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'black';
        for (let between = at; between < light.depth; between += 1) ctx.fill(sheets[between].wood, 'evenodd');
        landed[at].globalCompositeOperation = 'lighter';
        landed[at].drawImage(cache.current.beam, 0, 0);
      }
    });

    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = tone('--wall');
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(landed[0].canvas, 0, 0, w, h);

    // Light aimed at you glows from its own depth; wood nearer to you still covers it.
    const glow = depth => {
      const leds = lights.filter(light => light.depth === depth && light.aim !== 'back')
        .flatMap(light => litLeds(light.strips, hidden, frame).map(led => ({ ...led, share: light.aim === 'front' ? 1 : 0.35 })));
      if (!leds.length) return;
      const small2 = clear(sheet('beam', ...small));
      place(small2, LIGHT_SCALE);
      [1, 0.35].forEach(share => paintLight(small2, leds.filter(led => led.share === share), pxPerMm, 0.55, share));
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(cache.current.beam, 0, 0, w, h);
    };
    glow(0);

    sheets.forEach((wood, i) => {
      const board = cache.current[`board${i}`];
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(cache.current[`shade${i}`], 0, 0);
      // The wood is as bright as the light on it, over a little daylight. The light is
      // added up small, and only the part of the picture the wood covers is worked out.
      const [x, y, bw, bh] = onScreen(wood.box);
      if (!(bw > 0 && bh > 0)) return;
      const part = [x, y, bw, bh];
      const smallPart = [x * small[0] / w, y * small[1] / h, bw * small[0] / w, bh * small[1] / h];
      const bright = clear(sheet('bright', ...small));
      bright.fillStyle = tone('--wall-daylight');
      bright.fillRect(0, 0, ...small);
      bright.globalCompositeOperation = 'lighter';
      for (let pass = 0; pass < 2; pass += 1) bright.drawImage(landed[i + 1].canvas, 0, 0);
      ctx.save();
      place(ctx, dpr);
      ctx.clip(wood.wood, 'evenodd');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(board, ...part, ...part);
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(cache.current.bright, ...smallPart, ...part);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.28;
      ctx.drawImage(landed[i + 1].canvas, ...smallPart, ...part);
      ctx.restore();
      glow(i + 1);
    });

    ctx.globalCompositeOperation = 'source-over';
    place(ctx, dpr);
    paintLeds(ctx, spots, frame, 1 / Math.abs(screen.a || 1), tone('--wall-shadow'), tone('--wall-led-off'));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }, [svgRef, camera, size.width, size.height, sheets, sheetKey, lights, spots, hidden, frame, pxPerMm, theme]);

  useEffect(() => () => { cache.current = {}; }, []);

  return <canvas ref={canvasRef} className="lw-wall-view" data-testid="layout-wall-view" data-sheets={sheets.length} aria-hidden="true"/>;
}
