import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { cutPaths, hasOuterEdge, lightPool } from '../../../lib/wallView.js';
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
  if (hasOuterEdge(boxes)) {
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

// Every LED as its own crisp point, over the wood too: where the lights sit is never a guess.
// A dark one keeps a faint ring, so a strip that is off is still there to see and pick.
const LED_PX = 3;
function paintLeds(ctx, strips, hidden, frame, unit, ring, off) {
  ctx.globalCompositeOperation = 'source-over';
  for (const strip of strips) {
    if (hidden[strip.id]) continue;
    const colours = frame?.get(strip.id)?.leds;
    (strip.pixels || []).forEach((pixel, i) => {
      const dot = (radius, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(pixel.x, pixel.y, radius, 0, Math.PI * 2); ctx.fill(); };
      dot(LED_PX * 1.35 * unit, ring);
      if (!colours || ledIntensity(colours[i]) <= DARK) {
        ctx.strokeStyle = off;
        ctx.lineWidth = unit;
        ctx.stroke();
        return;
      }
      const { r, g, b } = ledRgb(colours[i]);
      const hot = channel => Math.round(channel + (255 - channel) * 0.6);
      dot(LED_PX * unit, `rgb(${r} ${g} ${b})`);
      dot(LED_PX * 0.55 * unit, `rgb(${hot(r)} ${hot(g)} ${hot(b)})`);
    });
  }
}

export function WallView({ svgRef, camera, size, layers, strips, hidden, frame, pxPerMm, theme }) {
  const canvasRef = useRef(null);
  const cache = useRef({});
  const cuts = useMemo(() => cutPaths(layers, { hidden, strips }), [layers, hidden, strips]);
  const cutKey = cuts.join('|');
  const wood = useMemo(() => buildWood(cuts), [cutKey]); // eslint-disable-line react-hooks/exhaustive-deps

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

    // The wood only changes with the artwork, the camera and the theme.
    const woodKey = [cutKey, screen.a, screen.e, screen.f, rect.left, rect.top, w, h, theme].join(';');
    const board = sheet('board', w, h);
    if (wood && cache.current.woodKey !== woodKey) {
      const ctx = board.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      place(ctx, dpr);
      paintWood(ctx, wood, tone);
      cache.current.woodKey = woodKey;
    }

    const leds = litLeds(strips, hidden, frame);
    const small = [Math.ceil(rect.width * LIGHT_SCALE), Math.ceil(rect.height * LIGHT_SCALE)];
    const lightOf = (name, spread, amount) => {
      const layer = sheet(name, ...small);
      const ctx = layer.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, ...small);
      place(ctx, LIGHT_SCALE);
      paintLight(ctx, leds, pxPerMm, spread, amount);
      return layer;
    };
    const wallLight = lightOf('wall', WALL_REACH, 0.16);
    const backLight = lightOf('back', 1, 1);

    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = tone('--wall');
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(wallLight, 0, 0, w, h);
    const finish = () => {
      place(ctx, dpr);
      paintLeds(ctx, strips, hidden, frame, 1 / Math.abs(screen.a || 1), tone('--wall-shadow'), tone('--wall-led-off'));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };
    if (!wood) { ctx.drawImage(backLight, 0, 0, w, h); finish(); return; }

    // The board throws a shadow, and the light behind it stays behind it.
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    place(ctx, dpr);
    ctx.shadowColor = tone('--wall-shadow');
    ctx.shadowBlur = 26 * dpr;
    ctx.fillStyle = tone('--wall-back');
    ctx.fill(wood.edge);
    ctx.shadowBlur = 0;
    ctx.clip(wood.edge);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(backLight, 0, 0, w, h);
    ctx.globalAlpha = 0.5;
    ctx.drawImage(backLight, 0, 0, w, h);
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(board, 0, 0);
    // A little of it warms the face of the wood.
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.1;
    ctx.drawImage(backLight, 0, 0, w, h);
    ctx.globalAlpha = 1;
    finish();
  }, [svgRef, camera, size.width, size.height, wood, cutKey, strips, hidden, frame, pxPerMm, theme]);

  useEffect(() => () => { cache.current = {}; }, []);

  return <canvas ref={canvasRef} className="lw-wall-view" data-testid="layout-wall-view" data-cuts={cuts.length} aria-hidden="true"/>;
}
