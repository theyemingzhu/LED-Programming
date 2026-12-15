import { applyPatternLabLookColor, applyPatternLabSectionMixColor, patternLabBasePalette, patternLabHasSourceLook, patternLabSectionMixFunctions, patternLabSectionMixStrips } from './patternLabLookColor.js';
import { sampleColorJourney } from './colorJourney.js';
import { PALETTE_DEFAULT } from '../data.js';
import {
  blendPatternLabColors,
  finalizePatternLabColors,
} from './patternLabCompositor.js';
import { compilePattern, normalizePalette, renderPixelFrame } from './frameEngine.js';
import { applySymmetrySides } from './mirrorFrame.js';
import { applyPatternLabMotionToStrips } from './patternLabMotion.js';
import { createPatternLabRecipe, normalizePatternLabRecipe } from './patternLabRecipe.js';
import { patternLabLayerBaseSupport } from './patternLabLayers.js';
import { applyPatternLabTransform, samplePatternLabMask } from './patternLabTransforms.js';
import { parseParamsFromCode } from './patternParams.js';
import { getPatternById, isBuiltInPattern } from './patternRegistry.js';
import { normalizeProjectRenderStrips } from './renderGeometry.js';

const RECIPE_OWNED_RENDER_KEYS = [
  'activeFn',
  'blendAmount',
  'blendFn',
  'blendPatternId',
  'blendType',
  'paletteNorm',
  'params',
  'patternId',
];

function requireBuiltInPattern(patternId) {
  const pattern = getPatternById(patternId);
  if (!pattern) throw new RangeError(`Unknown pattern: ${patternId}`);
  if (!isBuiltInPattern(patternId)) {
    throw new RangeError(`Pattern Lab recipes require a built-in pattern: ${patternId}`);
  }
  return pattern;
}

function sourcePalette(palette) {
  const hasColor = Array.isArray(palette)
    && palette.some(color => typeof color === 'string' && color.trim());
  return hasColor ? palette : PALETTE_DEFAULT;
}

function layerTransforms(layer) {
  if (Array.isArray(layer?.transforms)) return layer.transforms;
  return layer?.transform ? [layer.transform] : [];
}

function layerTargetMatches(layer, strip) {
  const target = layer?.target;
  if (!target || target.kind === 'whole-piece' || target.kind === 'all') return true;
  if (target.kind === 'section') {
    // Canonical section IDs are independent of physical strip IDs. A stored
    // membership snapshot lets the frame honor the authored mask; project
    // validation rejects stale snapshots before save or card delivery.
    if (Array.isArray(target.stripIds)) return target.stripIds.some(id => String(id) === String(strip?.id || ''));
    return String(target.id || '') === String(strip?.id || ''); // legacy recipes
  }
  throw new RangeError(`Unsupported Pattern Lab layer target: ${String(target.kind)}`);
}

// New Lab Mandelbrot/Lotus designs opt into centered line sampling. Saved
// legacy recipes and every other renderer retain their original coordinates.
export function patternLabSamplingBounds(strips, declared, recipe) {
  const bounds = geometryBounds(strips, declared);
  if (recipe?.base?.params?.__labSpatialV1 !== true) return bounds;
  const points = (strips || []).flatMap(strip => strip?.pts || []);
  if (!points.length) return bounds;
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  return {
    ...bounds,
    minX: Math.max(...xs) === Math.min(...xs) ? xs[0] - bounds.range / 2 : bounds.minX,
    minY: Math.max(...ys) === Math.min(...ys) ? ys[0] - bounds.range / 2 : bounds.minY,
  };
}

function geometryBounds(strips, declared) {
  if (declared && Number.isFinite(declared.minX) && Number.isFinite(declared.minY)
    && Number.isFinite(declared.range) && declared.range > 0) return declared;
  const points = (strips || []).flatMap(strip => strip?.pts || []);
  if (!points.length) return { minX: 0, minY: 0, range: 1 };
  const xs = points.map(point => Number(point.x) || 0);
  const ys = points.map(point => Number(point.y) || 0);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    range: Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 0.001),
  };
}

function prepareLayerGeometry(strips, layer, declaredBounds) {
  const transforms = layerTransforms(layer);
  const bounds = geometryBounds(strips, declaredBounds);
  const coordinates = [];
  const transformed = (strips || []).map(strip => ({
    ...strip,
    pts: (strip.pts || []).map(point => {
      const normalized = {
        ...point,
        x: ((point.patternX ?? point.x) - bounds.minX) / bounds.range,
        y: ((point.patternY ?? point.y) - bounds.minY) / bounds.range,
      };
      coordinates.push({
        ...normalized,
        stripId: strip.id,
        stripProgress: point.stripProgress ?? point.p,
        targetMatched: layerTargetMatches(layer, strip),
      });
      const changed = applyPatternLabTransform(normalized, transforms);
      const x = bounds.minX + changed.x * bounds.range;
      const y = bounds.minY + changed.y * bounds.range;
      return point.patternX === undefined
        ? { ...point, x, y }
        : { ...point, patternX: x, patternY: y };
    }),
  }));
  return { strips: transformed, coordinates, bounds };
}

function renderRecipeLayer(layer, renderContext, fallbackPalette) {
  const generator = layer?.generator;
  if (generator?.kind !== 'lightweaver-pattern') {
    throw new RangeError(`Unsupported Pattern Lab layer generator: ${String(generator?.kind)}`);
  }
  requireBuiltInPattern(generator.patternId);
  const geometry = prepareLayerGeometry(renderContext.strips, layer, renderContext.normBounds);
  const frame = renderPixelFrame({
    ...renderContext,
    strips: geometry.strips,
    patternId: generator.patternId,
    params: generator.params || {},
    paletteNorm: normalizePalette(sourcePalette(layer.palette || fallbackPalette)),
    normBounds: geometry.bounds,
  });
  return { ...geometry, frame };
}

function finalizeFrame(frame, options) {
  const pixels = finalizePatternLabColors(frame.pixels, options);
  let offset = 0;
  const stripFrames = frame.stripFrames.map(strip => {
    const leds = strip.leds.map(led => ({ ...led, ...pixels[offset++] }));
    const totals = leds.reduce((sum, color) => ({
      r: sum.r + color.r,
      g: sum.g + color.g,
      b: sum.b + color.b,
    }), { r: 0, g: 0, b: 0 });
    return {
      ...strip,
      leds,
      avgR: leds.length ? Math.round(totals.r / leds.length) : 0,
      avgG: leds.length ? Math.round(totals.g / leds.length) : 0,
      avgB: leds.length ? Math.round(totals.b / leds.length) : 0,
    };
  });
  return { ...frame, pixels, stripFrames };
}

// Journey timing stays in literal seconds, independently of the legacy pattern
// clock. Movement changes only luminance, retaining the authored RGB hue.
export function createColorJourneyPattern(journey, elapsedSeconds = 0, sourcePhase16 = '') {
  const elapsed = Math.max(0, Number(elapsedSeconds) || 0);
  const { rgb } = sampleColorJourney(journey, elapsed * 1000);
  const depth = { restrained: 0.12, balanced: 0.25, expressive: 0.42 }[journey?.character] ?? 0.12;
  const period = Math.max(1, Number(journey?.motionSpeedSeconds) || 18);
  return (index, x, y) => {
    const phaseHex = String(sourcePhase16).slice(index * 4, index * 4 + 4);
    const phase = /^[0-9a-f]{4}$/.test(phaseHex) ? Number.parseInt(phaseHex, 16) / 0x10000 : x + y * 0.35;
    const movement = 1 - depth * (0.5 + 0.5 * Math.sin((phase - (elapsed % period) / period) * Math.PI * 2));
    return { r: rgb[0] * movement, g: rgb[1] * movement, b: rgb[2] * movement };
  };
}

export function recipeFromPattern(patternId, context = {}) {
  const pattern = requireBuiltInPattern(patternId);

  return createPatternLabRecipe({
    name: pattern.name,
    base: {
      kind: 'lightweaver-pattern',
      patternId,
      params: {
        ...Object.fromEntries(parseParamsFromCode(pattern.code).map(param => [param.name, param.value])),
        ...(['mandelbrot', 'lotus'].includes(patternId) ? { __labSpatialV1: true } : {}),
      },
    },
    palette: sourcePalette(context.palette),
    provenance: [{ source: 'lightweaver', patternId }],
  });
}

export function renderPatternLabRecipeFrame(recipe, context = {}) {
  const normalized = normalizePatternLabRecipe(recipe);
  if (normalized.layers.length) {
    const support = patternLabLayerBaseSupport(normalized);
    if (!support.supported) throw new TypeError(support.message);
  }
  const isColorJourney = normalized.base.kind === 'color-journey';
  // A built base was registered when the recipe normalised; its patternId is built:<hash>.
  if (!isColorJourney && normalized.base.kind !== 'built') requireBuiltInPattern(normalized.base.patternId);

  const finalOptions = {
    masterBrightness: context.masterBrightness ?? 1,
    gammaLUT: context.gammaLUT ?? null,
  };
  const renderContext = {
    ...context,
    masterBrightness: 1,
    gammaLUT: null,
    ...(patternLabHasSourceLook(normalized) ? { masterSaturation: 1, masterHueShift: 0 } : {}),
  };
  if ((renderContext.strips || []).some(strip => Array.isArray(strip?.pixels))) {
    renderContext.strips = normalizeProjectRenderStrips(renderContext.strips, {
      hidden: context.hidden || {},
    });
  }
  for (const key of RECIPE_OWNED_RENDER_KEYS) delete renderContext[key];
  // Sides keep their continuous run in every render (the symmetry stays in the
  // context), but the mirror copy is applied once, after every layer has been
  // composited, so a mirrored side ends up with exactly side 1's final colours.
  // Copying inside the per-layer renders would let a layer mask sampled at the
  // twin's own coordinates make the twin differ from the lead.
  const symmetry = context.symmetry || null;
  const sidesMirrored = context.sidesMirrored !== false;
  renderContext.sidesMirrored = false;
  const bounds = patternLabSamplingBounds(renderContext.strips, renderContext.normBounds, normalized);
  renderContext.normBounds = bounds;
  renderContext.strips = isColorJourney ? renderContext.strips : applyPatternLabMotionToStrips(renderContext.strips, {
    elapsedSeconds: renderContext.t,
    seed: normalized.seed,
    motionWeights: context.motionWeights,
    bounds,
  });
  const baseStrips = patternLabSectionMixStrips(renderContext.strips, normalized);
  const perStripFns = normalized.base.sectionMix
    ? patternLabSectionMixFunctions(renderContext.strips, normalized, compilePattern)
    : renderContext.perStripFns;

  // The legacy stateless renderer has no seed input. Ignoring recipe.seed here
  // preserves its exact output; Pattern Lab evolution consumes seed separately.
  let frame = renderPixelFrame({
    ...renderContext,
    strips: baseStrips,
    perStripFns,
    patternId: normalized.base.patternId,
    ...(isColorJourney ? {
      activeFn: createColorJourneyPattern(normalized.journey, context.t, normalized.sourceLook?.nativeSourcePhase16),
      masterSaturation: 1, masterHueShift: 0,
    } : {}),
    params: normalized.base.params,
    paletteNorm: normalizePalette(patternLabBasePalette(normalized)),
  });
  applyPatternLabSectionMixColor(frame.pixels, baseStrips, normalized, context.t);
  for (const layer of normalized.layers) {
    if (layer.enabled === false || Number(layer.opacity) === 0) continue;
    const rendered = renderRecipeLayer(layer, renderContext, normalized.palette);
    if (rendered.frame.pixels.length !== frame.pixels.length
      || rendered.coordinates.length !== frame.pixels.length) {
      throw new RangeError('Pattern Lab layer output does not match the base geometry');
    }
    frame = {
      ...frame,
      pixels: frame.pixels.map((backdrop, index) => {
        const coordinate = rendered.coordinates[index];
        const mask = coordinate.targetMatched
          ? samplePatternLabMask(layer.mask || { kind: 'none' }, coordinate)
          : 0;
        return blendPatternLabColors(
          backdrop,
          rendered.frame.pixels[index],
          layer.blendMode || 'normal',
          (layer.opacity ?? 1) * mask,
        );
      }),
    };
  }
  if (symmetry && sidesMirrored) {
    // Same visible-strip order renderPixelFrame laid the pixels out in.
    applySymmetrySides({
      framePixels: frame.pixels,
      stripFrames: frame.stripFrames,
      strips: baseStrips.filter(strip => strip && !strip.hidden),
      symmetry,
      sidesMirrored,
    });
  }
  applyPatternLabLookColor(frame.pixels, normalized, context.t);
  return finalizeFrame(frame, finalOptions);
}
