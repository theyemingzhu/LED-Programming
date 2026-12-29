import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { compileCardKaleidoscopeMappings } from './cardKaleidoscope.js';
import { validateWiring } from './wiringModel.js';
import { physicalStrips } from './stripTwins.js';
import { findSymmetryStructureErrors, normalizeSymmetry } from './pieceSymmetry.js';

const stripCount = strip => Math.max(0, Math.trunc(Number(strip?.pixelCount ?? strip?.pixels?.length ?? strip?.leds ?? 0)));

function sourceOrder(run) {
  let values = Array.from({ length: run.source.to - run.source.from + 1 }, (_, index) => run.source.from + index);
  if (run.seamLed != null) {
    const seamIndex = values.indexOf(run.seamLed);
    if (seamIndex >= 0) values = [...values.slice(seamIndex), ...values.slice(0, seamIndex)];
  }
  return values;
}

function rangeSourceStep(range, pixels) {
  if (range.count < 2) return null;
  const start = range.start;
  const step = pixels[start + 1].sourceLed - pixels[start].sourceLed;
  if (step !== 1 && step !== -1) return false;
  for (let offset = 2; offset < range.count; offset += 1) {
    if (pixels[start + offset].sourceLed - pixels[start + offset - 1].sourceLed !== step) {
      return false;
    }
  }
  return step;
}

function canCoalesceZoneRanges(previous, next, pixels, runsById, previousPhysicalRunById) {
  if (previous.start + previous.count !== next.start) return false;
  const previousPixel = pixels[next.start - 1];
  const nextPixel = pixels[next.start];
  if (!previousPixel || !nextPixel
    || previousPixel.outputId !== nextPixel.outputId
    || previousPixel.stripId !== nextPixel.stripId
    || previousPhysicalRunById.get(nextPixel.runId) !== previousPixel.runId) return false;

  const previousRun = runsById.get(previousPixel.runId);
  const nextRun = runsById.get(nextPixel.runId);
  if ((previousRun?.physicalDirection || 'source-forward')
    !== (nextRun?.physicalDirection || 'source-forward')) return false;

  const boundaryStep = nextPixel.sourceLed - previousPixel.sourceLed;
  if (boundaryStep !== 1 && boundaryStep !== -1) return false;
  const previousStep = rangeSourceStep(previous, pixels);
  const nextStep = rangeSourceStep(next, pixels);
  return previousStep !== false
    && nextStep !== false
    && (previousStep == null || previousStep === boundaryStep)
    && (nextStep == null || nextStep === boundaryStep);
}

// The controller may report several neighbouring strips as one range. Only
// reproduce those boundaries while every range is still the exact ordered
// union of whole compiled runs. An edit must never redirect any pixels.
function restoredZoneRanges(ranges, saved) {
  if (!Array.isArray(saved) || !saved.length || saved.length > ranges.length) return ranges;
  let cursor = 0;
  for (const range of saved) {
    if (!Number.isSafeInteger(range?.start) || !Number.isSafeInteger(range?.count) || range.count < 1) return ranges;
    let start = range.start;
    while (start < range.start + range.count) {
      const run = ranges[cursor++];
      if (!run || run.start !== start || run.count <= 0) return ranges;
      start += run.count;
    }
    if (start !== range.start + range.count) return ranges;
  }
  return cursor === ranges.length ? saved.map(({ start, count }) => ({ start, count })) : ranges;
}

function coalesceZoneRanges(zone, pixels, runsById, previousPhysicalRunById) {
  const ranges = [];
  for (const range of zone.ranges) {
    const previous = ranges[ranges.length - 1];
    if (previous && canCoalesceZoneRanges(previous, range, pixels, runsById, previousPhysicalRunById)) {
      previous.count += range.count;
    } else {
      ranges.push({ ...range });
    }
  }
  return { ...zone, ranges };
}

// Each symmetry side compiles to ONE continuous zone: its ranges are the side's
// strips' ranges in stripIds order (the order the pattern flows through the
// side), and `continuous: true` tells the card those ranges are one pattern run
// (pattern index and count span all ranges). Strips in no side compile exactly
// as they always did. A symmetry that breaks a rule is left out (every strip
// then keeps its own zone) and reported as a `symmetry-ignored` warning rather
// than blocking the whole project.
// Indices of the logical samples that will reach each physical LED. Match the
// card's segment copy without changing the compiler's zone/range coordinates.
export const OUTPUT_PLAYBACK_ORDER = 'output-segments-v1';

export function hasPlaybackReversal(compiled) {
  return compiled?.runs?.some(run => (run.playbackReversed ?? run.reversed) && run.count > 1) ?? false;
}

export function playbackSourceIndices(compiled, { includePathFlip = true } = {}) {
  const indices = (compiled?.pixels || []).map((_, index) => index);
  for (const run of compiled?.runs || []) {
    if (!(includePathFlip ? run.playbackReversed ?? run.reversed : run.reversed)) continue;
    for (let offset = 0; offset < run.count; offset++) {
      indices[run.start + offset] = run.start + run.count - 1 - offset;
    }
  }
  return indices;
}

export function pixelsInPlaybackOrder(compiled) {
  const pixels = compiled?.pixels || [];
  if (!hasPlaybackReversal(compiled)) return pixels;
  return playbackSourceIndices(compiled).map((source, index) => ({ ...pixels[source], index }));
}

export function playbackSlotsInStripFrame(compiled, strips, hidden = {}) {
  strips = physicalStrips(strips);
  const starts = new Map();
  let start = 0;
  for (const strip of strips) {
    if (hidden[strip.id]) continue;
    starts.set(strip.id, start);
    start += strip.pixels?.length || 0;
  }
  return pixelsInPlaybackOrder(compiled).map(pixel => {
    const source = starts.get(pixel.stripId);
    return !pixel.inactive && source !== undefined && Number.isInteger(pixel.sourceLed) ? source + pixel.sourceLed : -1;
  });
}

// `groupings` (Layout's arrangements, lib/groupings.js) is carried on the
// result untouched, so every install path that receives this compiled wiring
// plays the same arrangement (lib/cardArrangement.js) without each caller
// passing it separately. The wiring itself never depends on it, except for the
// count of card parts: without an arrangement every loose strip is a part of its
// own and the count is held here; with one, its layers are the parts and it
// counts them itself (arrangementCardZones), and a config over the card's limit
// is refused when it is built (cardRuntimeContract). So a drawing of forty paths
// in five layers is five parts, not forty.
export function compileWiring(options = {}) {
  const compiled = compileWiringCore({ ...options, countZones: !options?.groupings });
  return options?.groupings ? { ...compiled, groupings: options.groupings } : compiled;
}

// `sideReflections`: the card folds a strip with reflection points inside a
// symmetry side (capability `sideReflections`), so such a strip may join a side.
function compileWiringCore({ wiring, strips: allStrips = [], groups = [], symmetry = null, capabilities = CARD_HARDWARE_CAPABILITIES, sideReflections = false, countZones = true } = {}) {
  // A twin is a drawing of a strip wired in parallel: no LEDs, no run, no zone.
  const strips = physicalStrips(allStrips);
  const validation = validateWiring(wiring, strips, capabilities);
  const model = validation.wiring;
  const errors = [...validation.errors];
  const warnings = [...validation.warnings];
  const empty = { ok: false, sendReady: false, errors, warnings, totalPixels: 0, physicalOutputCount: 0, outputs: [], runs: [], pixels: [], zones: [], kaleidoscopeMappings: [] };
  if (errors.length) return empty;
  const runsById = new Map(model.runs.map(run => [run.id, run]));
  const previousPhysicalRunById = new Map();
  for (const output of model.outputs) {
    for (let index = 1; index < output.runIds.length; index += 1) {
      previousPhysicalRunById.set(output.runIds[index], output.runIds[index - 1]);
    }
  }
  const stripsById = new Map(strips.map(strip => [strip.id, strip]));
  const zoneByStripId = new Map();
  const recovered = new Map();
  const requestedSymmetry = normalizeSymmetry(symmetry);
  const groupedStripIds = new Set();
  for (const group of groups || []) {
    for (const member of group.members || []) {
      const stripId = typeof member === 'string' ? member : member?.stripId;
      if (stripId) groupedStripIds.add(String(stripId));
    }
  }
  let symmetryRejection = null;
  if (symmetry) {
    const structure = findSymmetryStructureErrors(symmetry, strips, { sideReflections });
    const grouped = (symmetry.sides || []).flatMap(side => side.stripIds || []).find(id => groupedStripIds.has(String(id)));
    if (structure.length) symmetryRejection = structure[0].message;
    else if (!requestedSymmetry) symmetryRejection = 'Choose 2 sides or 4 sides.';
    else if (grouped) symmetryRejection = `Ungroup ${stripsById.get(grouped)?.name || grouped} first.`;
  }
  const appliedSymmetry = symmetryRejection ? null : requestedSymmetry;
  const sideOrderByStripId = new Map();
  for (const group of groups || []) {
    const id = String(group.groupId || group.id || '');
    if (!id) continue;
    if (Array.isArray(group.cardRanges)) recovered.set(id, group);
    for (const member of group.members || []) {
      const stripId = typeof member === 'string' ? member : member?.stripId;
      if (stripId) zoneByStripId.set(stripId, { id, label: String(group.name || group.label || id) });
    }
  }
  // Sides claim their strips after layer groups; validation already refused any
  // strip that is also in a group.
  for (const side of appliedSymmetry?.sides || []) {
    const identity = { id: side.id, label: side.label, continuous: true };
    side.stripIds.forEach((stripId, index) => {
      zoneByStripId.set(stripId, identity);
      sideOrderByStripId.set(stripId, index);
    });
  }
  const outputs = [];
  const runs = [];
  const pixels = [];
  const zoneMap = new Map();

  for (const output of model.outputs) {
    const outputStart = pixels.length;
    let previousWasStrip = false;
    let previousRun = null;
    for (const runId of output.runIds) {
      const run = runsById.get(runId);
      const start = pixels.length;
      if (run.type === 'cable') {
        runs.push({ ...run, outputId: output.id, start, count: 0 });
        previousWasStrip = false;
        previousRun = null;
        continue;
      }
      if (run.type === 'inactive') {
        for (let index = 0; index < run.count; index++) pixels.push({ index: pixels.length, runId, outputId: output.id, stripId: null, sourceLed: null, x: 0, y: 0, inactive: true });
        runs.push({ ...run, outputId: output.id, start, count: run.count });
        previousWasStrip = false;
        previousRun = null;
        continue;
      }
      if (previousWasStrip && !(model.verified && previousRun?.verified && run.verified)) warnings.push({ code: 'boundary-unverified', runId, message: `Boundary before ${runId} has not been verified.` });
      previousWasStrip = true;
      previousRun = run;
      const strip = stripsById.get(run.source.stripId);
      const order = sourceOrder(run);
      for (const sourceLed of order) {
        const sourcePixel = strip.pixels?.[sourceLed] || {};
        pixels.push({
          index: pixels.length,
          runId,
          outputId: output.id,
          stripId: strip.id,
          sourceLed,
          x: Number(sourcePixel.x || 0) + Number(strip.offsetX || strip.x || 0),
          y: Number(sourcePixel.y || 0) + Number(strip.offsetY || strip.y || 0),
          inactive: false,
        });
      }
      const reversed = run.physicalDirection === 'source-reverse';
      // A flipped drawing already reorders Studio coordinates. Native effects
      // only see section indices, so carry that flip into their output mapping.
      const compiledRun = {
        ...run, outputId: output.id, start, count: order.length, reversed,
        ...(strip.pathPlaybackFlipped === true ? { playbackReversed: !reversed } : {}),
      };
      runs.push(compiledRun);
      const zoneIdentity = zoneByStripId.get(run.source.stripId) || { id: run.source.stripId, label: strip.name || run.source.stripId };
      const zoneId = zoneIdentity.id;
      const zone = zoneMap.get(zoneId) || { ...zoneIdentity, ranges: [] };
      zone.ranges.push({ start, count: order.length });
      zoneMap.set(zoneId, zone);
    }
    const count = pixels.length - outputStart;
    const outputRuns = runs.filter(run => run.outputId === output.id && run.count > 0 && run.type !== 'cable');
    const segments = outputRuns.map(run => ({ id: run.id, count: run.count, direction: (run.playbackReversed ?? run.reversed) ? 'reverse' : 'forward' }));
    const stripDirections = new Set(outputRuns.filter(run => run.type === 'strip').map(run => (run.playbackReversed ?? run.reversed) ? 'reverse' : 'forward'));
    const direction = stripDirections.size === 1 ? [...stripDirections][0] : stripDirections.size > 1 ? 'mixed' : 'forward';
    outputs.push({ id: output.id, name: output.name || output.id, pin: output.pin, start: outputStart, count, pixels: count, direction, segments });
  }

  if (pixels.length > capabilities.maxPixels) errors.push({ code: 'pixel-limit', message: `Compiled wiring uses ${pixels.length} pixels; hardware supports ${capabilities.maxPixels}.` });
  // Side zones list their ranges in stripIds order, whatever order the wiring
  // visits the strips in. Coalescing only ever joins ranges of the same strip,
  // so two neighbouring strips in one side stay two ranges.
  const sideIds = new Set((appliedSymmetry?.sides || []).map(side => side.id));
  for (const zone of zoneMap.values()) {
    if (!sideIds.has(zone.id)) continue;
    const orderOf = range => sideOrderByStripId.get(pixels[range.start]?.stripId) ?? Number.MAX_SAFE_INTEGER;
    zone.ranges = zone.ranges
      .map((range, index) => ({ range, index }))
      .sort((x, y) => orderOf(x.range) - orderOf(y.range) || x.index - y.index)
      .map(entry => entry.range);
  }
  const zoneOrder = recovered.size === zoneMap.size && [...zoneMap.keys()].every(id => recovered.has(id))
    ? [...recovered.keys()].map(id => zoneMap.get(id)) : [...zoneMap.values()];
  const zones = zoneOrder.map(zone => {
    const result = coalesceZoneRanges(zone, pixels, runsById, previousPhysicalRunById);
    if (recovered.has(zone.id) && !sideIds.has(zone.id)) {
      const group = recovered.get(zone.id);
      const ranges = restoredZoneRanges(result.ranges, group.cardRanges);
      if (ranges !== result.ranges && group.cardContinuous === true) result.continuous = true;
      result.ranges = ranges;
    }
    return result;
  });
  let brokenSymmetry = null;
  for (const side of appliedSymmetry?.sides || []) {
    const zone = zones.find(candidate => candidate.id === side.id);
    const rangesByStrip = new Map(side.stripIds.map(stripId => [stripId, 0]));
    for (const range of zone?.ranges || []) {
      const stripId = pixels[range.start]?.stripId;
      if (rangesByStrip.has(stripId)) rangesByStrip.set(stripId, rangesByStrip.get(stripId) + 1);
    }
    const split = [...rangesByStrip.entries()].find(([, count]) => count !== 1);
    if (split) {
      const name = stripsById.get(split[0])?.name || split[0];
      brokenSymmetry = `Join ${name}'s wiring into one run first.`;
    } else if ((zone?.ranges || []).length > capabilities.maxRangesPerZone) {
      brokenSymmetry = `${side.label} needs more wiring runs than one card section holds.`;
    }
    if (brokenSymmetry) break;
  }
  if (brokenSymmetry) {
    const retry = compileWiringCore({ wiring, strips, groups, capabilities, countZones });
    retry.warnings.push({ code: 'symmetry-ignored', message: brokenSymmetry });
    return retry;
  }
  if (symmetryRejection) warnings.push({ code: 'symmetry-ignored', message: symmetryRejection });
  if (countZones && zones.length > capabilities.maxZones) errors.push({ code: 'zone-limit', over: zones.length - capabilities.maxZones, message: `This piece has ${zones.length} separate parts and a card plays up to ${capabilities.maxZones}. Put some strips together in one layer.` });
  for (const zone of zones) if (zone.ranges.length > capabilities.maxRangesPerZone) errors.push({ code: 'zone-range-limit', zoneId: zone.id, message: `Zone ${zone.id} has too many ranges.` });
  const kaleidoscope = compileCardKaleidoscopeMappings({ strips, pixels, zones });
  errors.push(...kaleidoscope.errors);
  const ok = errors.length === 0;
  const sendReady = ok && model.locked && model.verified && model.runs.every(run => run.verified) && model.migrationWarnings.length === 0;
  return { ok, sendReady, errors, warnings, totalPixels: pixels.length, physicalOutputCount: outputs.length, outputs, runs, pixels, zones, groups, symmetry: appliedSymmetry, kaleidoscopeMappings: kaleidoscope.mappings };
}
