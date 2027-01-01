import { drawPreviewGlow, resizePreview, shouldPaintPreview } from '../lib/previewGlow.js';
import { evolvePace } from '../lib/evolve.js';
import { useEffect, useRef, useMemo, useState } from 'react';
import {
  buildGammaLut,
  compilePattern,
  normalizePalette,
  renderPixelFrame,
  resolvePatternParams,
  getNormBounds,
} from '../lib/frameEngine.js';
import { createPatternFrameService } from '../lib/patternFrameIsolation.js';
import { createPreviewFrameRenderer } from '../lib/isolatedFrameEngine.js';
import { getPatternById } from '../lib/patternRegistry.js';
import { createPreviewRecovery } from '../lib/previewRecovery.js';
import { mixCompPreviewPixels } from '../lib/compOverlayPreview.js';
import { createOverlayTrails } from '../lib/overlays.js';
import { CUSTOM_PATTERNS_EVENT, WORKSPACE_ASSETS_EVENT } from '../lib/customPatterns.js';
import { smoothPixelFrame } from '../lib/motionSmoothing.js';
import { applyPatternPreviewSegmentLooks } from '../lib/patternPiecePreview.js';
import { sampleSound } from '../lib/soundLevelStore.js';
import {
  activeLedCoreAlpha,
  activeLedCoronaAlpha,
  restingLedColor,
  visiblePreviewStrips,
} from '../lib/previewVisuals.js';
import { carvedGeometry, drawCarvedPiece } from '../lib/carvedPiece.js';
import { DEMO_STRIPS, PALETTE_DEFAULT } from '../data.js';
import { normalizeProjectRenderStrips } from '../lib/renderGeometry.js';
import { lineLights, twinRuns } from '../lib/stripTwins.js';

function hexToNorm(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}
const PALETTE_NORM = PALETTE_DEFAULT.map(hexToNorm);

function parseViewBox(vb) {
  const parts = (vb || '0 0 640 400').trim().split(/[\s,]+/).map(Number);
  return { x: parts[0] || 0, y: parts[1] || 0, w: parts[2] || 640, h: parts[3] || 400 };
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;
  if (max === min) { h = s = 0; } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      default: h = ((r - g) / d + 4) / 6;
    }
  }
  return [h * 360, s, l];
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  return [hue2rgb(p,q,h+1/3), hue2rgb(p,q,h), hue2rgb(p,q,h-1/3)].map(v => Math.round(v * 255));
}

function calcSpacing(pts) {
  if (pts.length < 2) return 8;
  let total = 0;
  const n = Math.min(pts.length - 1, 30);
  for (let i = 0; i < n; i++) {
    const dx = pts[i+1].x - pts[i].x, dy = pts[i+1].y - pts[i].y;
    total += Math.sqrt(dx*dx + dy*dy);
  }
  return total / n;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function stripDisplayAlpha(strip, dimmedStripIds) {
  // A mirrored side follows the side it copies: selecting "Both sides" lights both.
  return dimmedStripIds?.has(strip?.mirrorOf ?? strip?.id) ? 0.18 : 1;
}

function whiteHighlightAlpha(r, g, b, brightness) {
  const max = Math.max(r, g, b);
  if (max <= 0) return 0;
  const min = Math.min(r, g, b);
  const saturationProxy = (max - min) / max;
  const nearWhite = clamp((0.42 - saturationProxy) / 0.42, 0, 1);
  return clamp(nearWhite * brightness * 0.18, 0, 0.18);
}

// Pure canvas draw — no React, no DOM elements per LED, offscreen glow
function renderFrame(canvas, t, p) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  if (!W || !H || !p.vb) return [];

  ctx.clearRect(0, 0, W, H);
  const bg = getComputedStyle(canvas).getPropertyValue('--preview-bg').trim();
  if (bg && bg !== 'transparent') {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  } else {
    // Keep the canvas visually transparent over the viewport grid while avoiding
    // fully black transparent pixels that read as dark seams in glow analysis.
    ctx.fillStyle = 'rgba(20, 22, 28, 0.08)';
    ctx.fillRect(0, 0, W, H);
  }

  const {
    visibleStrips, normBounds, medianSpacing, pixelCount,
    activeFn, blendFn, glow, dotSize, dotCeiling, bpm, resolvedParams, patternParamsById, paletteNorm,
    masterSpeed, masterBrightness, masterSaturation, masterHueShift,
    gammaLUT, symSettings, symOverlay, audioBands, blendAmount, blendType,
    perStripFns, perStripPalettes, vb, heat, motionSmoothing, previousPixels, frameDt,
    stripPhases, dimmedStripIds, compactRibbon, symmetry, sidesMirrored, reactToSound,
  } = p;

  // ViewBox → canvas pixel mapping (letterbox, maintain aspect ratio)
  const scale = Math.min(W / vb.w, H / vb.h);
  // Absolute radii are tuned at native resolution. Shrink those limits
  // together with the backing store to keep the same apparent LED sizes.
  const px = canvas._previewScale ?? 1;
  const clampPx = (value, min, max) => clamp(value, min * px, max * px);
  const offX  = (W - vb.w * scale) / 2 - vb.x * scale;
  const offY  = (H - vb.h * scale) / 2 - vb.y * scale;
  const toX = x => x * scale + offX;
  const toY = y => y * scale + offY;

  const frame = p.isolatedFrame || renderPixelFrame({
    t, strips: visibleStrips, patternId: p.patternId, activeFn, blendFn,
    blendAmount, blendType, params: resolvedParams, paletteNorm, bpm,
    masterSpeed, masterBrightness, masterSaturation, masterHueShift,
    gammaLUT, symSettings, audioBands, normBounds, perStripFns, perStripPalettes, patternParamsById,
    stripPhases, symmetry: symmetry || null, sidesMirrored,
  });
  // The mirror pass runs again inside this call, after the looks: a per-strip
  // look would otherwise recolour a twin that already holds its lead's colours.
  const paintedPixels = visibleStrips.some(strip => strip.playbackOrder)
    ? frame.pixels.map(pixel => ({ ...pixel })) : frame.pixels;
  // A reacting look hears the shared sound source only where the caller asked
  // (a live on-screen preview); with no source the reaction rests.
  const sound = reactToSound ? sampleSound(globalThis.performance?.now?.() ?? Date.now()) : null;
  applyPatternPreviewSegmentLooks(paintedPixels, visibleStrips, t * 1000, { symmetry: symmetry || null, sidesMirrored, sound });
  const mixed = mixCompPreviewPixels(paintedPixels, visibleStrips, p.overlayGrouping, t, { trails: p.overlayTrails, symmetry });
  const framePixels = smoothPixelFrame(mixed, previousPixels, {
    mode: motionSmoothing,
    dt: frameDt,
  });
  if (compactRibbon) {
    // A short stage cannot legibly show the piece's spatial layout. Keep every
    // target's LED order and animated colors visible across the full width.
    const count = framePixels.length;
    if (count) {
      const columnWidth = W / count;
      for (let i = 0; i < count; i++) {
        const led = framePixels[i];
        ctx.fillStyle = `rgb(${led.r || 0},${led.g || 0},${led.b || 0})`;
        const x = Math.floor(i * columnWidth);
        ctx.fillRect(x, 0, Math.ceil((i + 1) * columnWidth) - x, H);
      }
    }
    return framePixels;
  }
  const stripMetaById = new Map(visibleStrips.map(s => [s.id, s]));
  let pixelOffset = 0;
  const stripData = frame.stripFrames.map(s => {
    const meta = stripMetaById.get(s.id) || {};
    const sourceLeds = s.leds || [];
    const leds = sourceLeds.map((led, i) => ({
      ...led,
      ...(framePixels[pixelOffset + i] || {}),
    }));
    pixelOffset += sourceLeds.length;
    return {
      ...s,
      leds,
      spacing: s.spacing ?? medianSpacing,
      pathData: meta.pathData || '',
      ...(meta.mirrorOf ? { mirrorOf: meta.mirrorOf } : {}),
      x: meta.x || 0,
      y: meta.y || 0,
    };
  });

  // Twins join the drawing only: the frame handed on stays the card's own lights.
  const drawnById = new Map(stripData.map(sd => [sd.id, sd]));
  for (const run of p.twinLines) {
    const source = drawnById.get(visibleStrips[run.line]?.id);
    if (!source) continue;
    stripData.push({
      id: run.id, mirrorOf: source.mirrorOf ?? source.id, spacing: source.spacing, pathData: '', x: 0, y: 0,
      leds: run.lights.map(({ x, y, from }) => ({ ...source.leds[from], x, y })),
    });
  }

  if (p.carved) {
    if (canvas._carvedStrips !== visibleStrips || canvas._carvedTwins !== p.twinLines) {
      canvas._carvedTwins = p.twinLines;
      canvas._carvedStrips = visibleStrips;
      canvas._carvedGeometry = carvedGeometry(stripData.map(sd => sd.leds));
    }
    if (canvas._carvedGeometry) {
      const colors = stripData.flatMap(sd => {
        const share = stripDisplayAlpha(sd, dimmedStripIds);
        return sd.leds.map(led => ({ r: (led.r || 0) * share, g: (led.g || 0) * share, b: (led.b || 0) * share }));
      });
      drawCarvedPiece(ctx, canvas._carvedGeometry, colors);
      return framePixels;
    }
  }

  // ── Physical strip paths — visible structure, dim enough for patterns to read ─
  if (stripData.length) {
    const lineWidth = clampPx(medianSpacing * scale * 0.17, 1.0, 3.4);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const sd of stripData) {
      ctx.globalAlpha = stripDisplayAlpha(sd, dimmedStripIds);
      const leds = sd.leds || [];
      if (leds.length < 2) continue;
      const strokeRail = () => {
        ctx.strokeStyle = 'rgba(70, 132, 164, 0.13)';
        ctx.lineWidth = lineWidth + 1.2 * px;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(156, 196, 220, 0.18)';
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      };
      if (sd.pathData && typeof Path2D !== 'undefined') {
        let pathContextSaved = false;
        try {
          const path = new Path2D(sd.pathData);
          ctx.save();
          pathContextSaved = true;
          ctx.setTransform(scale, 0, 0, scale, offX + sd.x * scale, offY + sd.y * scale);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(70, 132, 164, 0.13)';
          ctx.lineWidth = (lineWidth + 1.2 * px) / scale;
          ctx.stroke(path);
          ctx.strokeStyle = 'rgba(156, 196, 220, 0.18)';
          ctx.lineWidth = lineWidth / scale;
          ctx.stroke(path);
          ctx.restore();
          continue;
        } catch {
          if (pathContextSaved) ctx.restore();
        }
      }
      ctx.beginPath();
      ctx.moveTo(toX(leds[0].x), toY(leds[0].y));
      for (let i = 1; i < leds.length; i++) ctx.lineTo(toX(leds[i].x), toY(leds[i].y));
      strokeRail();
    }
    ctx.restore();
  }

  // ── Glow — offscreen dots + GPU blur ────────────────────────────────────
  // Draw all LEDs as solid dots onto one offscreen canvas, then composite
  // with blur. Gaussian blur of a solid dot ≈ radial gradient, at a fraction
  // of the cost. Two passes: wide halo + tight corona.
  // Every ceiling below is in absolute pixels, tuned for a preview panel a few
  // hundred pixels wide. On a canvas the size of Pattern Lab's stage the LEDs
  // sit ~50px apart and every one of these clamps saturates, so the piece
  // renders as specks on black — you cannot judge a pattern from it. `ceil`
  // scales the ceilings with the canvas the caller actually has.
  const ceil = Number.isFinite(dotCeiling) && dotCeiling > 0 ? dotCeiling : 1;
  if (glow > 0) {
    const sp    = clampPx(medianSpacing * scale, 2, 18 * ceil);
    const dotPx = clampPx(sp * dotSize * 0.40, 1.8, 6.8 * ceil);
    const wBlur = clampPx(sp * glow * 1.08, 3.0, 22 * ceil);
    const tBlur = clampPx(sp * glow * 0.36, 1.2, 7.2 * ceil);

    drawPreviewGlow(ctx, {
      glow, dotPx, wBlur, tBlur, stripData, toX, toY, stripDisplayAlpha, dimmedStripIds,
    });
  }

  // ── Core dots — individual LED colors ────────────────────────────────────
  if (heat) {
    const heatR = clampPx(medianSpacing * scale * Math.max(0.5, dotSize) * 0.95, 3, 18);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const sd of stripData) {
      ctx.globalAlpha = stripDisplayAlpha(sd, dimmedStripIds);
      for (const l of sd.leds) {
        ctx.fillStyle = 'rgba(255, 180, 70, 0.10)';
        ctx.beginPath();
        ctx.arc(toX(l.x), toY(l.y), heatR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  const sp = clampPx(medianSpacing * scale, 2, 18 * ceil);
  const beadR = clampPx(sp * dotSize * 0.28, 1.2, 4.3 * ceil);
  const coronaR = clampPx(sp * dotSize * 0.42, 2.2, 7.5 * ceil);
  const coreR = clampPx(sp * dotSize * 0.34, 1.25, 6.5 * ceil);
  const centerR = clampPx(coreR * 0.38, 0.55, 2.1);
  const TAU = Math.PI * 2;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (const sd of stripData) {
    ctx.globalAlpha = stripDisplayAlpha(sd, dimmedStripIds);
    for (const l of sd.leds) {
      ctx.fillStyle = restingLedColor(l);
      ctx.beginPath();
      ctx.arc(toX(l.x), toY(l.y), beadR, 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'screen';
  for (const sd of stripData) {
    ctx.globalAlpha = stripDisplayAlpha(sd, dimmedStripIds);
    for (const l of sd.leds) {
      if ((l.r | l.g | l.b) === 0) continue;
      ctx.fillStyle = `rgba(${l.r},${l.g},${l.b},${activeLedCoronaAlpha(l).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(toX(l.x), toY(l.y), coronaR, 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const sd of stripData) {
    ctx.globalAlpha = stripDisplayAlpha(sd, dimmedStripIds);
    for (const l of sd.leds) {
      const coreAlpha = activeLedCoreAlpha(l);
      if (!coreAlpha) continue;
      const brightness = Math.max(l.r, l.g, l.b) / 255;
      ctx.fillStyle = `rgba(${l.r},${l.g},${l.b},${clamp(0.78 + brightness * 0.18, 0.78, 0.96)})`;
      ctx.beginPath();
      ctx.arc(toX(l.x), toY(l.y), coreR, 0, TAU);
      ctx.fill();
      const whiteAlpha = whiteHighlightAlpha(l.r, l.g, l.b, brightness);
      if (whiteAlpha > 0.01) {
        ctx.fillStyle = `rgba(245, 250, 255, ${whiteAlpha})`;
        ctx.beginPath();
        ctx.arc(toX(l.x), toY(l.y), centerR, 0, TAU);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  // ── Symmetry editor overlay — draggable hub + spokes ─────────────────────
  if (symOverlay && symSettings?.enabled && normBounds) {
    const type = symSettings.type;
    const center = symSettings.center || { x: 0.5, y: 0.5 };
    const cvbx = normBounds.minX + center.x * normBounds.range;
    const cvby = normBounds.minY + center.y * normBounds.range;
    const cxp = toX(cvbx), cyp = toY(cvby);
    const rvb = 0.46 * normBounds.range;
    const TAU2 = Math.PI * 2;

    ctx.save();
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = 'rgba(120, 220, 255, 0.6)';

    if (type === 'radial' || type === 'kaleido') {
      const n = Math.max(2, type === 'kaleido' ? (symSettings.slices || 6) : (symSettings.count || 8));
      const base = (symSettings.phase || 0) * TAU2;
      ctx.setLineDash([5 * px, 5 * px]);
      for (let k = 0; k < n; k++) {
        const ang = base + k * TAU2 / n;
        ctx.beginPath();
        ctx.moveTo(cxp, cyp);
        ctx.lineTo(toX(cvbx + Math.cos(ang) * rvb), toY(cvby + Math.sin(ang) * rvb));
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // Rotate handle at the first seam
      const hx = toX(cvbx + Math.cos(base) * rvb), hy = toY(cvby + Math.sin(base) * rvb);
      ctx.fillStyle = 'rgba(120, 220, 255, 0.95)';
      ctx.beginPath(); ctx.arc(hx, hy, 6.5 * px, 0, TAU2); ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.beginPath(); ctx.arc(hx, hy, 6.5 * px, 0, TAU2); ctx.stroke();
    } else if (typeof type === 'string' && type.startsWith('mirror')) {
      ctx.setLineDash([5 * px, 5 * px]);
      if (type === 'mirror-v' || type === 'mirror-hv') {
        ctx.beginPath(); ctx.moveTo(cxp, 0); ctx.lineTo(cxp, H); ctx.stroke();
      }
      if (type === 'mirror-h' || type === 'mirror-hv') {
        ctx.beginPath(); ctx.moveTo(0, cyp); ctx.lineTo(W, cyp); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Hub
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.fillStyle = 'rgba(120, 220, 255, 0.95)';
    ctx.beginPath(); ctx.arc(cxp, cyp, 9 * px, 0, TAU2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cxp, cyp, 3.6 * px, 0, TAU2); ctx.fill();
    ctx.restore();
  }

  return framePixels;
}

// ── Component ─────────────────────────────────────────────────────────────

export function PatternPreview({
  patternId, playing,
  glow = 1, dotSize = 2.5, dotCeiling = 1, speed = 1,
  params = {}, patternParamsById = {}, bpm = 120,
  strips: propStrips, viewBox: propViewBox, svgText,
  masterSpeed = 1, masterBrightness = 1, masterSaturation = 1, masterHueShift = 0,
  gammaEnabled = false, gammaValue = 2.2,
  hidden,
  compiledFn = null, onTick = null, onFrame = null, onPreviewError = null, overlayGrouping = null,
  previewOwner = null, previewRetry = 0,
  blendPatternId = null, blendAmount = 0, blendCompiledFn = null, blendType = 'crossfade',
  symSettings = null, symOverlay = false, onSymChange = null, audioBands = null, onFps = null,
  palette: paletteProp = null,
  motionSmoothing = 'soft',
  targetFps = 60,
  compactRibbon = false,
  // The piece as carved wood with the lights behind it (lib/carvedPiece.js), not as single LEDs.
  carved = false,
  heat = false,
  controlledTime = null,
  ariaLabel = 'LED pattern preview',
  dimmedStripIds = null,
  onStripSelect = null,
  testId = undefined,
  // layout.symmetry + the look's choice: each side plays as one run and mirrored
  // sides show side 1's colours (see lib/mirrorFrame.js). Strips that carry
  // `mirrorOf` (Patterns segments) are mirrored on their own.
  symmetry = null,
  sidesMirrored = true,
  // Twins (lib/stripTwins.js): strips on the same wire as another one. Drawn with
  // its light, and never part of `onFrame`, which holds only what the card plays.
  twins = null,
  // Let looks that react to sound hear the shared sound source (live previews only).
  reactToSound = false,
}) {
  const usesCallbackRenderer = Boolean(compiledFn || blendCompiledFn);
  const [sourceRevision, refreshSources] = useState(0);
  useEffect(() => {
    const refresh = () => refreshSources(value => value + 1);
    window.addEventListener(CUSTOM_PATTERNS_EVENT, refresh);
    window.addEventListener(WORKSPACE_ASSETS_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(CUSTOM_PATTERNS_EVENT, refresh);
      window.removeEventListener(WORKSPACE_ASSETS_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  const canvasRef = useRef(null);
  const generationRef = useRef(0);
  const lastRetry = useRef(previewRetry);
  const [previewError, setPreviewError] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const overlayTrails = useMemo(() => createOverlayTrails(), [overlayGrouping]);
  useEffect(() => { onPreviewError?.(previewError || (waiting ? { waiting: true } : null)); }, [onPreviewError, previewError, waiting]);
  const rafRef    = useRef(0);
  const tRef      = useRef(0);
  const previousPixelsRef = useRef(null);
  const fpsRef    = useRef({ count: 0, last: 0 });
  const staticRenderRef = useRef(0);
  const lastRenderRef = useRef(0);
  const propsRef  = useRef({});
  // Per-strip animation phase in seconds. Advanced by `dt * rate` every frame so
  // the Speed control sets a rate; deriving it as `t * speed` instead makes any
  // change to speed scrub the pattern forward by `t * delta` seconds, a jump
  // that grows with how long the tab has been open.
  const stripPhasesRef = useRef(new Map());

  const paletteNorm = useMemo(
    () => paletteProp ? normalizePalette(paletteProp) : PALETTE_NORM,
    [paletteProp],
  );

  const resolvedParams = useMemo(() => {
    return resolvePatternParams(patternId, params);
  }, [patternId, params, sourceRevision]);

  const activeFn = useMemo(() => {
    if (compiledFn) return compiledFn;
    return blendCompiledFn ? compilePattern(patternId) : null;
  }, [patternId, compiledFn, blendCompiledFn]);

  const blendFn = useMemo(() => {
    if (!blendPatternId) return null;
    if (blendCompiledFn) return blendCompiledFn;
    return compiledFn ? compilePattern(blendPatternId) : null;
  }, [blendPatternId, blendCompiledFn, compiledFn]);

  const gammaLUT = useMemo(() => {
    return buildGammaLut(gammaEnabled, gammaValue);
  }, [gammaEnabled, gammaValue]);

  const useRealStrips = Array.isArray(propStrips);

  // A side arrives as one strip holding every strip's pixels in the side's
  // order, so it already plays as one continuous run; a mirrored side is its own
  // strip with `mirrorOf` naming the side it copies.
  const stripSource = useRealStrips ? propStrips : [];

  const perStripFns = useMemo(() => {
    if (!useRealStrips || (!compiledFn && !blendCompiledFn)) return new Map();
    const map = new Map();
    for (const s of (stripSource || [])) {
      if (s.patternId && !map.has(s.patternId)) {
        const fn = compilePattern(s.patternId);
        if (fn) map.set(s.patternId, fn);
      }
    }
    return map;
  }, [stripSource, useRealStrips, compiledFn, blendCompiledFn]);

  const perStripPalettes = useMemo(() => {
    if (!useRealStrips) return new Map();
    return new Map((stripSource || [])
      .filter(strip => Array.isArray(strip.palette) && strip.palette.length)
      .map(strip => [strip.id, normalizePalette(strip.palette)]));
  }, [stripSource, useRealStrips]);

  const realStripData = useMemo(() => {
    if (!useRealStrips) return [];
    return normalizeProjectRenderStrips(stripSource, { includeHidden: true })
      .map(strip => ({ ...strip, spacing: calcSpacing(strip.pts) }));
  }, [stripSource, useRealStrips]);

  const demoStripData = useMemo(() => {
    if (useRealStrips) return [];
    return DEMO_STRIPS.map(s => {
      const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pathEl.setAttribute('d', s.path);
      const len = pathEl.getTotalLength ? pathEl.getTotalLength() : 100;
      const pts = [];
      for (let i = 0; i < s.leds; i++) {
        const frac = s.leds === 1 ? 0.5 : i / (s.leds - 1);
        const p = pathEl.getPointAtLength(frac * len);
        pts.push({ x: p.x, y: p.y, p: frac, i });
      }
      return { id: s.id, color: '#88aaff', pts, spacing: calcSpacing(pts), pathData: s.path, x: 0, y: 0 };
    });
  }, [useRealStrips]);

  const activeStrips = useMemo(
    () => useRealStrips ? realStripData : demoStripData,
    [useRealStrips, realStripData, demoStripData],
  );

  const artworkViewBox = useMemo(() => {
    if (!svgText) return null;
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    return doc.querySelector('svg')?.getAttribute('viewBox') || null;
  }, [svgText]);

  const svgViewBox = useRealStrips
    ? (propViewBox || artworkViewBox || '0 0 640 400')
    : (artworkViewBox || '0 0 640 400');
  const vb = useMemo(() => parseViewBox(svgViewBox), [svgViewBox]);

  const visibleStrips = useMemo(
    () => visiblePreviewStrips(activeStrips, hidden),
    [activeStrips, hidden],
  );

  const twinLines = useMemo(
    () => (useRealStrips ? twinRuns(visibleStrips, twins, lineLights) : []),
    [useRealStrips, visibleStrips, twins],
  );

  const normBounds = useMemo(() => getNormBounds(activeStrips.flatMap(s => s.pts)), [activeStrips]);

  const medianSpacing = useMemo(() => {
    const vals = activeStrips.map(s => s.spacing).filter(Boolean).sort((a, b) => a - b);
    return vals.length ? vals[Math.floor(vals.length / 2)] : 8;
  }, [activeStrips]);

  const pixelCount = useMemo(
    () => visibleStrips.reduce((sum, s) => sum + s.pts.length, 0),
    [visibleStrips],
  );

  // Source bytes and assignments determine a failed owner's next permitted
  // attempt. Array identity and ordinary phase/clock updates must never retry
  // unchanged hostile source. Same-ID source edits also invalidate stale frames.
  const sourceIdentity = JSON.stringify({
    sources: [...new Set([patternId, blendPatternId,
      ...visibleStrips.map(strip => strip.patternId),
    ].filter(Boolean))].map(id => [id, getPatternById(id)?.code ?? null]),
    strips: visibleStrips.map(strip => [strip.id, strip.patternId ?? null]),
  });

  // Refresh propsRef every render — RAF closure always reads fresh values
  propsRef.current = {
    patternId, playing, speed, glow, dotSize, dotCeiling, bpm, resolvedParams, patternParamsById, paletteNorm, compactRibbon, carved,
    twinLines,
    activeFn, blendFn, blendAmount, blendType, blendPatternId,
    usesCallbackRenderer, previewOwner, waiting,
    perStripFns, perStripPalettes, visibleStrips, normBounds, medianSpacing, pixelCount,
    masterSpeed, masterBrightness, masterSaturation, masterHueShift,
    stripPhases: stripPhasesRef.current,
    gammaLUT, symSettings, symOverlay, audioBands, vb, heat,
    motionSmoothing, targetFps, controlledTime,
    onFrame, onFps, onTick, dimmedStripIds, symmetry, sidesMirrored, reactToSound, overlayGrouping, overlayTrails,
  };

  // DPR-aware canvas sizing (fallback to offsetWidth for headless/zero-layout envs)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const setSize = () => {
      const dprCap = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--preview-dpr')) || 1;
      const w = canvas.clientWidth  || canvas.offsetWidth  || 800;
      const h = canvas.clientHeight || canvas.offsetHeight || 600;
      if (carved && !compactRibbon) {
        // Wood and fine lines need the screen's own sharpness, up to a size that stays quick to paint.
        const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2, 1500 / Math.max(w, h)));
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas._previewScale = Math.min(1, dpr);
      } else resizePreview(canvas, w, h, window.devicePixelRatio || 1, dprCap, compactRibbon);
    };
    setSize();
    const ro = new ResizeObserver(setSize);
    ro.observe(canvas);
    window.addEventListener('lw-preview-settings', setSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('lw-preview-settings', setSize);
    };
  }, [compactRibbon, carved]);

  useEffect(() => {
    generationRef.current++;
    setPreviewError(null);
    setWaiting(lastRetry.current !== previewRetry);
    lastRetry.current = previewRetry;
    previousPixelsRef.current = null;
    staticRenderRef.current = 0;
    lastRenderRef.current = 0;
  }, [patternId, blendPatternId, pixelCount, svgViewBox, motionSmoothing, usesCallbackRenderer, sourceIdentity, previewRetry]);

  // Single persistent RAF loop — never restarts, reads fresh propsRef each tick
  useEffect(() => {
    let last = performance.now();
    let paintedFn;
    let alive = true, busy = false, failedGeneration = null;
    const recovery = createPreviewRecovery();
    const renderIsolatedPixelFrame = createPreviewFrameRenderer();
    let delayed = false, requested = 0, visibility = 0;
    const visibilityChanged = () => { visibility++; service.forgetSandbox(); };
    document.addEventListener('visibilitychange', visibilityChanged);
    const service = createPatternFrameService({ animatedPreview: Boolean(previewOwner),
      getPreviewOwner: () => document.hidden ? null : propsRef.current.previewOwner, onWaiting: () => {
      if (!alive || requested !== generationRef.current) return;
      delayed = true;
      setWaiting(true);
    } });
    const tick = (now) => {
      const p = propsRef.current;
      const dt = Math.min((now - last) / 1000, 0.1); last = now;

      const hasControlledTime = p.controlledTime !== null
        && p.controlledTime !== undefined
        && Number.isFinite(Number(p.controlledTime));
      if (p.playing && !hasControlledTime) {
        tRef.current += dt * (p.speed ?? 1);
        p.onTick?.(tRef.current);
      }
      const renderTime = hasControlledTime ? Number(p.controlledTime) : tRef.current;

      // Advance each strip's own phase. A controlled time is a deterministic
      // scrub (tests, sequence scrubbing), so phases are derived from it
      // directly rather than accumulated.
      const phases = p.stripPhases;
      const live = new Set();
      for (const s of p.visibleStrips || []) {
        const evolving = s.visualLook?.evolve === true || s.look?.evolve === true;
        const rate = (p.masterSpeed ?? 1) * (s.speed ?? 1) * (evolving ? evolvePace(renderTime * 1000) : 1);
        live.add(s.id);
        if (hasControlledTime) {
          phases.set(s.id, renderTime * rate);
          continue;
        }
        let phase = phases.get(s.id);
        if (!Number.isFinite(phase)) {
          // A strip that appears mid-session joins its siblings rather than
          // restarting the pattern from zero underneath them.
          phase = phases.size ? Math.max(...phases.values()) : renderTime;
        }
        phases.set(s.id, p.playing ? phase + dt * rate : phase);
      }
      for (const id of [...phases.keys()]) if (!live.has(id)) phases.delete(id);

      fpsRef.current.count++;
      if (now - fpsRef.current.last >= 500) {
        const elapsed = (now - fpsRef.current.last) / 1000;
        const fps = Math.round(fpsRef.current.count / elapsed);
        fpsRef.current = { count: 0, last: now };
        p.onFps?.(fps);
      }

      const canvas = canvasRef.current;
      const shouldRender = shouldPaintPreview(
        p.playing, now - staticRenderRef.current, p.targetFps, p.activeFn, paintedFn,
      );
      if (canvas?.width && canvas?.height && shouldRender) {
        const renderDt = lastRenderRef.current
          ? Math.min((now - lastRenderRef.current) / 1000, 0.25)
          : dt;
        const paint = isolatedFrame => {
          const pixels = renderFrame(canvas, renderTime, {
            ...p, isolatedFrame,
            previousPixels: previousPixelsRef.current,
            frameDt: renderDt,
          });
          paintedFn = p.activeFn;
          previousPixelsRef.current = pixels;
          staticRenderRef.current = now;
          lastRenderRef.current = now;
          if (p.playing) p.onFrame?.(pixels);
        };
        if (p.usesCallbackRenderer) {
          // Existing externally provided render adapters retain their public
          // contract. They are a separate migration, never a failure fallback.
          paint(null);
        } else if (!busy && !document.hidden && failedGeneration !== generationRef.current
          && recovery.readyToSample(generationRef.current)) {
          busy = true;
          const generation = generationRef.current;
          const visibleAtRequest = visibility;
          const look = { patternId: p.patternId, blendPatternId: p.blendPatternId, strips: p.visibleStrips };
          delayed = false;
          requested = generation;
          renderIsolatedPixelFrame({
            t: renderTime, strips: p.visibleStrips, patternId: p.patternId,
            // Preserve the existing preview's shared blend-param behavior.
            blendSourcePatternId: p.blendPatternId,
            blendAmount: p.blendAmount, blendType: p.blendType,
            params: p.resolvedParams, paletteNorm: p.paletteNorm, bpm: p.bpm,
            masterSpeed: p.masterSpeed, masterBrightness: p.masterBrightness,
            masterSaturation: p.masterSaturation, masterHueShift: p.masterHueShift,
            gammaLUT: p.gammaLUT, symSettings: p.symSettings, audioBands: p.audioBands,
            normBounds: p.normBounds, perStripPalettes: p.perStripPalettes,
            patternParamsById: p.patternParamsById, stripPhases: p.stripPhases,
            symmetry: p.symmetry || null, sidesMirrored: p.sidesMirrored,
          }, recovery.rendererFor(generation, service, p.previewOwner)).then(frame => {
            if (!alive || generation !== generationRef.current) return;
            if (p.previewOwner && !recovery.fresh(generation, {
              owner: p.previewOwner, currentOwner: propsRef.current.previewOwner, delayed, look, retire: service.retirePreview,
              hidden: document.hidden || visibility !== visibleAtRequest,
            })) return;
            paint(frame);
            if (delayed || p.waiting) setWaiting(false);
            recovery.painted(generation, p.previewOwner, look);
          }).catch(error => {
            if (!alive || generation !== generationRef.current) return;
            // A timed-out worker is already gone. Sample at the next eligible
            // tick, keeping the waiting state until a fresh frame paints.
            const context = {
              owner: p.previewOwner, currentOwner: propsRef.current.previewOwner,
              hidden: document.hidden || visibility !== visibleAtRequest,
            };
            if (recovery.takeRetry(generation, error, look, context)) return;
            failedGeneration = generation;
            setPreviewError(recovery.stopMessage(generation, error, context));
          }).finally(() => { busy = false; });
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };
    fpsRef.current.last = performance.now();
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', visibilityChanged);
      cancelAnimationFrame(rafRef.current);
      service.dispose();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Symmetry overlay dragging (hub = center, handle = rotate) ─────────────
  const dragRef = useRef(null);

  const pointerToNorm = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const W = canvas.width, H = canvas.height;
    const scale = Math.min(W / vb.w, H / vb.h);
    const offX = (W - vb.w * scale) / 2 - vb.x * scale;
    const offY = (H - vb.h * scale) / 2 - vb.y * scale;
    const rect = canvas.getBoundingClientRect();
    const dx = (e.clientX - rect.left) * (W / rect.width);
    const dy = (e.clientY - rect.top) * (H / rect.height);
    const vbX = (dx - offX) / scale;
    const vbY = (dy - offY) / scale;
    return {
      x: (vbX - normBounds.minX) / normBounds.range,
      y: (vbY - normBounds.minY) / normBounds.range,
    };
  };

  const pointerToViewBox = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const W = canvas.width, H = canvas.height;
    const scale = Math.min(W / vb.w, H / vb.h);
    const offX = (W - vb.w * scale) / 2 - vb.x * scale;
    const offY = (H - vb.h * scale) / 2 - vb.y * scale;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || !scale) return null;
    const x = (e.clientX - rect.left) * (W / rect.width);
    const y = (e.clientY - rect.top) * (H / rect.height);
    return { x: (x - offX) / scale, y: (y - offY) / scale };
  };

  const selectNearestStrip = (e) => {
    if (typeof onStripSelect !== 'function') return;
    const point = pointerToViewBox(e);
    if (!point) return;
    let nearest = null;
    let nearestDistance = Infinity;
    for (const strip of visibleStrips) {
      for (const pixel of strip.pts || []) {
        const distance = Math.hypot(pixel.x - point.x, pixel.y - point.y);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = strip;
        }
      }
    }
    if (nearest) onStripSelect(nearest.mirrorOf ?? nearest.id);
  };

  const handlePointerDown = (e) => {
    if (!symOverlay || !onSymChange || !symSettings?.enabled) return;
    const n = pointerToNorm(e);
    if (!n) return;
    const center = symSettings.center || { x: 0.5, y: 0.5 };
    const type = symSettings.type;
    const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

    if (type === 'radial' || type === 'kaleido') {
      const base = (symSettings.phase || 0) * Math.PI * 2;
      const hx = center.x + Math.cos(base) * 0.46;
      const hy = center.y + Math.sin(base) * 0.46;
      if (dist(n.x, n.y, hx, hy) < 0.08) {
        dragRef.current = 'rotate';
        e.currentTarget.setPointerCapture?.(e.pointerId);
        return;
      }
    }
    if (dist(n.x, n.y, center.x, center.y) < 0.1) {
      dragRef.current = 'center';
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
  };

  const handlePointerMove = (e) => {
    if (!dragRef.current || !onSymChange) return;
    const n = pointerToNorm(e);
    if (!n) return;
    if (dragRef.current === 'center') {
      onSymChange({ center: { x: clamp(n.x, 0, 1), y: clamp(n.y, 0, 1) } });
    } else if (dragRef.current === 'rotate') {
      const center = symSettings.center || { x: 0.5, y: 0.5 };
      const ang = Math.atan2(n.y - center.y, n.x - center.x);
      const phase = ((ang / (Math.PI * 2)) % 1 + 1) % 1;
      onSymChange({ phase });
    }
  };

  const endDrag = (e) => {
    if (dragRef.current) {
      e.currentTarget?.releasePointerCapture?.(e.pointerId);
      dragRef.current = null;
    }
  };

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0 }}>
    <canvas
      ref={canvasRef}
      aria-label={ariaLabel}
      data-testid={testId}
      onPointerDown={symOverlay ? handlePointerDown : undefined}
      onPointerMove={symOverlay ? handlePointerMove : undefined}
      onPointerUp={symOverlay ? endDrag : (onStripSelect ? selectNearestStrip : undefined)}
      onPointerCancel={symOverlay ? endDrag : undefined}
      style={{
        width: '100%', height: '100%', display: 'block', '--preview-bg': 'transparent',
        touchAction: symOverlay ? 'none' : undefined,
        cursor: symOverlay ? 'grab' : onStripSelect ? 'pointer' : undefined,
      }}
    />
    {previewError && <span role="status" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 16, background: 'var(--surface, #14161c)' }}>{previewError}</span>}
    </div>
  );
}
