const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function buffer(canvas, key, width, height) {
  const layer = canvas[key] ??= canvas.ownerDocument.createElement('canvas');
  if (layer.width !== width) layer.width = width;
  if (layer.height !== height) layer.height = height;
  const ctx = layer.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

export function drawPreviewGlow(ctx, {
  glow, dotPx, wBlur, tBlur, stripData, toX, toY, stripDisplayAlpha, dimmedStripIds,
}) {
  const { canvas } = ctx;
  const { width, height } = canvas;
  // Only the diffuse light needs filtering. Keep thumbnails at native size
  // and reduce downsampling for closely spaced LEDs.
  const divisor = width * height < 100000 ? 1 : Math.max(2, Math.min(4, Math.floor(Math.min(dotPx, tBlur))));
  const w = Math.ceil(width / divisor);
  const h = Math.ceil(height / divisor);
  const dots = buffer(canvas, '_glow', w, h);
  dots.setTransform(w / width, 0, 0, h / height, 0, 0);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sd of stripData) {
    dots.globalAlpha = stripDisplayAlpha(sd, dimmedStripIds);
    for (const l of sd.leds) {
      if ((l.r | l.g | l.b) === 0) continue;
      dots.fillStyle = `rgb(${l.r},${l.g},${l.b})`;
      dots.beginPath();
      const x = toX(l.x), y = toY(l.y);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      dots.arc(x, y, dotPx, 0, Math.PI * 2);
      dots.fill();
    }
  }
  if (minX === Infinity) return;
  // Canvas filters run at destination resolution. Combine both passes on
  // the small surface first, then expand the result once without a filter.
  const light = divisor === 1 ? ctx : buffer(canvas, '_previewBloom', w, h);
  light.save();
  light.globalCompositeOperation = 'lighter';
  light.globalAlpha = clamp(glow * 0.14, 0.04, 0.20);
  light.filter = `blur(${(wBlur / divisor).toFixed(2)}px)`;
  light.drawImage(dots.canvas, 0, 0);
  light.globalAlpha = clamp(0.24 + glow * 0.14, 0.26, 0.44);
  light.filter = `blur(${(tBlur / divisor).toFixed(2)}px)`;
  light.drawImage(dots.canvas, 0, 0);
  light.restore();

  if (light !== ctx) {
    // Snap outwards in the filtered image, then map the identical rectangle
    // back to the stage. This also preserves alignment for odd canvas sizes.
    const px = width / w, py = height / h;
    const pad = dotPx + 3.5 * wBlur + divisor;
    const x = Math.max(0, Math.floor((minX - pad) / px));
    const y = Math.max(0, Math.floor((minY - pad) / py));
    const dw = Math.min(w, Math.ceil((maxX + pad) / px)) - x;
    const dh = Math.min(h, Math.ceil((maxY + pad) / py)) - y;
    if (dw <= 0 || dh <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(light.canvas, x, y, dw, dh, x * px, y * py, dw * px, dh * py);
    ctx.restore();
  }
}

export function resizePreview(canvas, width, height, deviceDpr, dprCap, compactRibbon = false) {
  // A higher quality setting opts out of automatic stage downsampling.
  const budget = compactRibbon || dprCap > 1 ? Infinity : Math.sqrt(320000 / (width * height));
  const dpr = Math.max(0.5, Math.min(deviceDpr, dprCap, budget));
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const scale = Math.min(1, dpr);
  if (canvas._previewScale !== scale) canvas._previewScale = scale;
}

export function shouldPaintPreview(playing, elapsed, targetFps, activeFn, paintedFn) {
  const minFrameMs = targetFps > 0 ? 1000 / targetFps : 0;
  return playing ? elapsed >= minFrameMs : activeFn !== paintedFn || elapsed > 250;
}
