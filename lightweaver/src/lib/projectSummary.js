// A small, fixed-size description of a project for library lists: how many
// LEDs, which GPIO pins, how many strips, and a preview of where the lights
// sit. The library server stores it with every saved revision, and Studio
// computes the same thing for browser copies, so both lists read alike.
//
// The preview is a set of points on a PREVIEW_W x PREVIEW_H grid, grouped by
// GPIO pin, at most MAX_POINTS in all. It never carries artwork or paths, so
// it stays well under a kilobyte whatever the project holds.

import { projectCopyKind } from './projectCopyLabel.js';
import { isTwin, physicalStrips } from './stripTwins.js';

export const PROJECT_SUMMARY_VERSION = 1;
const PREVIEW_W = 56;
const PREVIEW_H = 40;
const MAX_POINTS = 360;
const MAX_GROUPS = 8;

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function viewBoxOf(layout) {
  const parts = String(layout?.viewBox || '').trim().split(/[\s,]+/).map(Number);
  if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) return parts;
  return null;
}

function lightCounts(drawing) {
  const strips = physicalStrips(drawing);
  let leds = 0;
  for (const strip of strips) {
    leds += Math.max(0, Math.floor(finite(strip?.pixelCount) ?? (Array.isArray(strip?.pixels) ? strip.pixels.length : 0)));
  }
  return { leds, strips: strips.length };
}

// An older library row can include parallel strips in both counts. Only a
// saved document identifies those strips. Never infer them from a thumbnail,
// a card's current wiring or the project being edited.
export function savedTwinCounts(saved) {
  const strips = saved?.document?.layout?.strips;
  if (!Array.isArray(strips) || !strips.some(isTwin) || !saved.id || !saved.embeddedProjectId
    || saved.document.id !== saved.embeddedProjectId || !Number.isSafeInteger(saved.revision) || saved.revision < 1) return null;
  const { id, revision, embeddedProjectId, hash } = saved;
  return { id, revision, embeddedProjectId, hash, ...lightCounts(strips) };
}

export function withSavedTwinCounts(rows, loaded) {
  if (!loaded.size) return rows;
  return rows.map(row => {
    const known = loaded.get(row.id);
    if (!known || known.revision !== row.revision || known.hash !== row.hash
      || known.embeddedProjectId !== row.embeddedProjectId || row.summary?.v !== PROJECT_SUMMARY_VERSION
      || (row.summary.leds === known.leds && row.summary.strips === known.strips)) return row;
    return { ...row, summary: { ...row.summary, leds: known.leds, strips: known.strips } };
  });
}

// Which GPIO each strip plays on: wiring outputs list run ids, runs name strips.
function stripPins(layout) {
  const wiring = layout?.wiring;
  const pins = new Map();
  if (!wiring || !Array.isArray(wiring.outputs) || !Array.isArray(wiring.runs)) return pins;
  const runStrip = new Map(wiring.runs
    .filter(run => run?.source?.stripId)
    .map(run => [run.id, run.source.stripId]));
  for (const output of wiring.outputs) {
    const pin = finite(output?.pin);
    if (pin === null || pin < 0) continue;
    for (const runId of output.runIds || []) {
      const stripId = runStrip.get(runId);
      if (stripId && !pins.has(stripId)) pins.set(stripId, pin);
    }
  }
  return pins;
}

export function projectSummary(document) {
  const layout = document?.layout;
  const strips = Array.isArray(layout?.strips) ? layout.strips : [];
  const pins = stripPins(layout);
  const outputs = Array.isArray(layout?.wiring?.outputs) ? layout.wiring.outputs : [];
  // Layout keeps spare pins. Only an explicit empty run list proves a pin is unused.
  const gpios = [...new Set(outputs
    .filter(output => !Array.isArray(output?.runIds) || output.runIds.length > 0)
    .map(output => finite(output?.pin))
    .filter(pin => pin !== null && pin >= 0))].sort((a, b) => a - b);
  const { leds, strips: stripCount } = lightCounts(strips);
  const points = [];
  for (const strip of strips) {
    // Both sides of a parallel strip appear in the artwork on the same output.
    const pin = pins.get(isTwin(strip) ? strip.twinOf : strip?.id) ?? -1;
    for (const pixel of Array.isArray(strip?.pixels) ? strip.pixels : []) {
      const x = finite(pixel?.x);
      const y = finite(pixel?.y);
      if (x !== null && y !== null) points.push({ x, y, pin });
    }
  }

  // `art`: the project carries its artwork drawing (Home's "Has artwork" filter).
  const art = typeof layout?.svgText === 'string' && layout.svgText.trim().length > 0;
  const summary = { v: PROJECT_SUMMARY_VERSION, leds, gpios, strips: stripCount, art, preview: null };
  // A lights-only design may be intentional or a partial card reconstruction.
  // Older summaries lack this field, so readers must not infer a complete copy.
  if (leds && !art) summary.partial = projectCopyKind(document) === 'card-partial';
  if (!points.length) return summary;

  // Fit the lights (not the artboard) so a small piece still fills the tile.
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  const box = viewBoxOf(layout);
  const spanX = Math.max(maxX - minX, box ? box[2] * 0.05 : 1, 1e-6);
  const spanY = Math.max(maxY - minY, box ? box[3] * 0.05 : 1, 1e-6);
  const margin = 3;
  const scale = Math.min((PREVIEW_W - margin * 2) / spanX, (PREVIEW_H - margin * 2) / spanY);
  const offsetX = (PREVIEW_W - spanX * scale) / 2;
  const offsetY = (PREVIEW_H - spanY * scale) / 2;
  const step = Math.max(1, Math.ceil(points.length / MAX_POINTS));
  const groups = new Map();
  const seen = new Set();
  for (let index = 0; index < points.length; index += step) {
    const point = points[index];
    const x = Math.round((offsetX + (point.x - minX) * scale) * 2) / 2;
    const y = Math.round((offsetY + (point.y - minY) * scale) * 2) / 2;
    const key = `${point.pin}:${x}:${y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!groups.has(point.pin)) {
      if (groups.size >= MAX_GROUPS) continue;
      groups.set(point.pin, []);
    }
    groups.get(point.pin).push(`${x},${y}`);
  }
  summary.preview = {
    w: PREVIEW_W,
    h: PREVIEW_H,
    groups: [...groups].map(([pin, pts]) => ({ pin, pts: pts.join(' ') })),
  };
  return summary;
}

// Reads a summary back from storage or the network, keeping only what the
// list draws. Anything malformed reads as "no summary".
export function readProjectSummary(value) {
  let summary = value;
  if (typeof summary === 'string') {
    try { summary = JSON.parse(summary); } catch { return null; }
  }
  if (!summary || typeof summary !== 'object' || summary.v !== PROJECT_SUMMARY_VERSION) return null;
  const leds = Number(summary.leds);
  if (!Number.isSafeInteger(leds) || leds < 0) return null;
  const gpios = Array.isArray(summary.gpios) ? summary.gpios.filter(pin => Number.isInteger(pin) && pin >= 0) : [];
  const strips = Number.isSafeInteger(Number(summary.strips)) ? Number(summary.strips) : 0;
  const preview = summary.preview && Array.isArray(summary.preview.groups)
    ? {
      w: Number(summary.preview.w) || PREVIEW_W,
      h: Number(summary.preview.h) || PREVIEW_H,
      groups: summary.preview.groups
        .filter(group => group && typeof group.pts === 'string' && /^[\d.,\s-]*$/.test(group.pts))
        .slice(0, MAX_GROUPS)
        .map(group => ({ pin: Number.isInteger(group.pin) ? group.pin : -1, pts: group.pts })),
    }
    : null;
  // Summaries saved before `art` existed read as "no artwork known".
  return { v: PROJECT_SUMMARY_VERSION, leds, gpios, strips, art: summary.art === true, preview,
    ...(typeof summary.partial === 'boolean' ? { partial: summary.partial } : {}) };
}

// "41 LEDs · 1 output" or "192 LEDs · 3 outputs" (an output is one wired
// GPIO pin; docs/journeys/GLOSSARY.md keeps pin numbers out of labels).
export function projectSummaryLine(summary) {
  if (!summary) return '';
  const leds = `${summary.leds.toLocaleString()} ${summary.leds === 1 ? 'LED' : 'LEDs'}`;
  if (!summary.gpios.length) return leds;
  const outputs = `${summary.gpios.length} ${summary.gpios.length === 1 ? 'output' : 'outputs'}`;
  return `${leds} · ${outputs}`;
}
