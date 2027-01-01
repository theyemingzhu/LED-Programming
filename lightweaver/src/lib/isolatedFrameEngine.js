import { renderPixelFrame } from './frameEngine.js';
import { getPatternById } from './patternRegistry.js';

// Only these point inputs reach renderPixelFrame and the worker's reflection
// arguments. Compare values too: a live editor can move a point in place.
function samePoint(a, b) {
  return a && b && Object.is(a.x, b.x) && Object.is(a.y, b.y)
    && Object.is(a.patternX, b.patternX) && Object.is(a.patternY, b.patternY)
    && Object.is(a.p, b.p) && a.hasKaleidoscope === b.hasKaleidoscope
    && Object.is(a.reflectionProgress, b.reflectionProgress) && Object.is(a.kaleidoscopeProgress, b.kaleidoscopeProgress)
    && Object.is(a.reflectionDistance, b.reflectionDistance) && Object.is(a.reflectionSegment, b.reflectionSegment)
    && Object.is(a.reflectionPoint, b.reflectionPoint) && a.isReflectionPoint === b.isReflectionPoint;
}

function samePositions(source, snapshot) {
  if (!snapshot || source.length !== snapshot.length) return false;
  for (let i = 0; i < source.length; i++) if (!samePoint(source[i], snapshot[i])) return false;
  return true;
}

function previewSnapshot(options, points) {
  if (!Array.isArray(options.strips) || !options.strips.every(s => Array.isArray(s?.pts))) return structuredClone(options);
  // Normalized pts already include the path flips and reflection inputs.
  // Snapshot the clock, phases, palettes and controls on every request.
  const strips = options.strips.map(({ pts, pixels, kaleidoscopeContext, ...strip }) => strip);
  const snapshot = structuredClone({ ...options, strips });
  snapshot.strips.forEach((strip, i) => {
    const { pts, pixels } = options.strips[i];
    // Re-normalizing a look creates a fresh pts array even for unchanged lights.
    const key = Array.isArray(pixels) ? pixels : pts;
    let previous = points.get(key);
    if (!samePositions(pts, previous)) {
      previous = structuredClone(pts);
      points.set(key, previous);
    }
    strip.pts = previous;
  });
  return snapshot;
}

// Each mounted canvas owns its geometry. Never cache pixels, source code or
// a worker response. The ordinary one-off entry point keeps its full clone.
export function createPreviewFrameRenderer() {
  const points = new WeakMap();
  return (options, service) => render(options, service, points);
}

/** Render existing geometry and postprocessing around one isolated pixel batch.
 * The collection pass never invokes pattern code. Replaying the RGB samples
 * keeps one implementation of all geometry, blends, mirrors and color controls.
 * Deliberately accepts data/source only; callback renderers need separate work.
 */
export function renderIsolatedPixelFrame(options, service) {
  return render(options, service);
}

async function render(options, service, points) {
  if (options.activeFn || options.blendFn || options.perStripFns?.size || options.evaluatePixel || options.patternCompiler) {
    throw new Error('Callback patterns need an isolated frame adapter.');
  }
  const snapshot = points ? previewSnapshot(options, points) : structuredClone(options);
  const sources = [], samples = [], descriptorById = new Map();
  const patternCompiler = id => {
    if (descriptorById.has(id)) return descriptorById.get(id);
    const source = getPatternById(id)?.code;
    if (typeof source !== 'string') { descriptorById.set(id, null); return null; }
    let index = sources.indexOf(source);
    if (index < 0) { index = sources.length; sources.push(source); }
    const descriptor = { source: index };
    descriptorById.set(id, descriptor);
    return descriptor;
  };
  // Strip-specific patterns use the same source resolver, never the native
  // compilePattern path or a user-controlled claim that an ID is trusted.
  const perStripFns = new Map();
  for (const strip of snapshot.strips || []) {
    if (strip.patternId) perStripFns.set(strip.patternId, patternCompiler(strip.patternId));
  }
  const context = { ...snapshot, patternCompiler, perStripFns,
    ...(snapshot.blendSourcePatternId ? { blendFn: patternCompiler(snapshot.blendSourcePatternId) } : {}),
  };
  const blank = { r: 0, g: 0, b: 0 };
  const emptyFrame = renderPixelFrame({ ...context, evaluatePixel: (descriptor, ...args) => {
    if (samples.length >= 32000) throw new Error('Pattern frame exceeds sample budget.');
    samples.push({ source: descriptor.source, args });
    return blank;
  } });
  if (!samples.length) return emptyFrame;
  const descriptors = [...descriptorById].map(([id, descriptor]) => [id, descriptor?.source]);
  const bytes = await service.render({ sources, samples, descriptors });
  let cursor = 0;
  return renderPixelFrame({ ...context, evaluatePixel: () => {
    const color = { r: bytes[cursor], g: bytes[cursor + 1], b: bytes[cursor + 2] };
    cursor += 3; return color;
  } });
}
