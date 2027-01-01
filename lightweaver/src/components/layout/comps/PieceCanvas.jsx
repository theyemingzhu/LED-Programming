import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { parsedVb } from '../../../lib/layoutGeometry.js';

// A small drawing of the piece: its backing (a circle when the piece is round,
// else a rectangle) and every LED in the colour `frame` gives it. Used by the
// Comps strip's cards and the All view's boards. `tight` is the thumbnail: only the lights,
// close in, on whatever ground the CSS gives. Colours of the backing come
// from the design tokens, read once per draw.

// The drawing frame: a round piece is a circle just around its lights; a
// rectangular one is the piece's own box, grown to take in any light outside it.
function frameOf(strips, viewBox, round, tight) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const strip of strips || []) for (const px of strip.pixels || []) {
    if (!Number.isFinite(px?.x) || !Number.isFinite(px?.y)) continue;
    x0 = Math.min(x0, px.x); y0 = Math.min(y0, px.y); x1 = Math.max(x1, px.x); y1 = Math.max(y1, px.y);
  }
  const has = Number.isFinite(x0);
  if ((round || tight) && has) {
    const side = Math.max(x1 - x0, y1 - y0) * 1.1 || 1;
    return { x: (x0 + x1) / 2 - side / 2, y: (y0 + y1) / 2 - side / 2, w: side, h: side };
  }
  const vb = parsedVb(viewBox);
  if (has) {
    const pad = Math.max(x1 - x0, y1 - y0) * 0.04;
    const ux0 = Math.min(vb.x, x0 - pad); const uy0 = Math.min(vb.y, y0 - pad);
    const ux1 = Math.max(vb.x + vb.w, x1 + pad); const uy1 = Math.max(vb.y + vb.h, y1 + pad);
    return { x: ux0, y: uy0, w: ux1 - ux0, h: uy1 - uy0 };
  }
  return vb.w > 0 && vb.h > 0 ? vb : null;
}

const css = (node, name) => getComputedStyle(node).getPropertyValue(name).trim() || 'transparent';

export function PieceCanvas({ strips, frame, viewBox, round = false, ring = false, tight = false, className = '', testId, label }) {
  const ref = useRef(null);
  const measured = useRef(null);
  const latest = useRef(null);
  const draw = useCallback(size => {
    const node = ref.current;
    if (!node || !(size.w > 0 && size.h > 0)) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (node.width !== Math.round(size.w * dpr)) node.width = Math.round(size.w * dpr);
    if (node.height !== Math.round(size.h * dpr)) node.height = Math.round(size.h * dpr);
    const g = node.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const box = frameOf(strips, viewBox, round, tight);
    if (!box) return;
    const fit = Math.min(size.w / box.w, size.h / box.h) * 0.94;
    const ox = (size.w - box.w * fit) / 2 - box.x * fit;
    const oy = (size.h - box.h * fit) / 2 - box.y * fit;
    g.globalCompositeOperation = 'source-over';
    if (!tight) {
      g.fillStyle = css(node, '--artboard');
      g.strokeStyle = css(node, '--artboard-edge');
      g.lineWidth = 1;
      g.beginPath();
      if (round) g.ellipse(ox + (box.x + box.w / 2) * fit, oy + (box.y + box.h / 2) * fit, box.w * fit / 2, box.h * fit / 2, 0, 0, Math.PI * 2);
      else g.rect(ox + box.x * fit, oy + box.y * fit, box.w * fit, box.h * fit);
      g.fill();
      g.stroke();
      if (ring) { g.strokeStyle = css(node, '--live'); g.lineWidth = 2.5; g.stroke(); }
    }
    const total = (strips || []).reduce((sum, strip) => sum + (strip.pixels?.length || 0), 0) || 1;
    const dot = Math.max(0.9, Math.min(3.4, Math.sqrt((box.w * box.h * fit * fit) / total) * (tight ? 0.24 : 0.36)));
    g.globalCompositeOperation = 'lighter';
    for (const strip of strips || []) {
      const leds = frame?.get(strip.twinOf || strip.id)?.leds || []; // a twin shows its source's light
      (strip.pixels || []).forEach((px, i) => {
        const led = leds[i];
        if (!led || !(led.r + led.g + led.b > 6)) return;
        const x = ox + px.x * fit; const y = oy + px.y * fit;
        g.fillStyle = `rgba(${Math.round(led.r)},${Math.round(led.g)},${Math.round(led.b)},${tight ? 0.16 : 0.28})`;
        g.beginPath(); g.arc(x, y, dot * 2.3, 0, Math.PI * 2); g.fill();
        g.fillStyle = `rgb(${Math.round(led.r)},${Math.round(led.g)},${Math.round(led.b)})`;
        g.beginPath(); g.arc(x, y, dot, 0, Math.PI * 2); g.fill();
      });
    }
  }, [strips, frame, viewBox, round, ring, tight]);
  useLayoutEffect(() => { latest.current = draw; }, [draw]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    // The observer supplies the first layout before paint. Drawing here avoids
    // a forced page layout on mount and a second render for every thumbnail.
    const observer = new ResizeObserver(([entry]) => {
      if (ref.current !== node) return;
      const { width, height } = entry.contentRect;
      const border = entry.borderBoxSize?.[0];
      // Preserve client dimensions for custom padding and borders.
      const plain = border && border.inlineSize === width && border.blockSize === height;
      const paint = latest.current;
      measured.current = {
        w: plain ? Math.round(width) : node.clientWidth,
        h: plain ? Math.round(height) : node.clientHeight,
        paintedBy: paint,
      };
      paint(measured.current);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const size = measured.current;
    if (size && size.paintedBy !== draw) {
      size.paintedBy = draw;
      draw(size);
    }
  }, [draw]);
  return <canvas ref={ref} className={`cg-piece ${className}`} data-testid={testId} role="img" aria-label={label} style={{ width: '100%', height: '100%', display: 'block' }}/>;
}
