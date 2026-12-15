// A Mapper save file (format 'lightweaver.mapper-project') read into Layout:
// its artwork and its drawn paths become Layout strips. Its effects (the old
// pattern code) stay in the file; Patterns and Pattern Lab replace them.
// Shared by Layout's Import and the Mapper screen's "Add to Layout".
import {
  MAPPER_MAX_PROJECT_JSON_BYTES,
  preflightMapperProjectGeometry,
  validateMapperProject,
} from '../../../led-art-mapper/app/src/project-format.js';
import { assignIndices } from './mapper.js';
import { sampleStripPixels } from './layoutGeometry.js';

export const MAPPER_PROJECT_FORMAT = 'lightweaver.mapper-project';
export const LAYOUT_MAX_LEDS = 16384;

export function isMapperProject(value) {
  return Boolean(value && typeof value === 'object' && value.format === MAPPER_PROJECT_FORMAT);
}

// Parse, check and preflight a Mapper save. Returns { ok, project } or { ok: false, reason }.
export function readMapperProject(value, documentImpl) {
  let parsed = value;
  try {
    if (typeof value === 'string') {
      if (new TextEncoder().encode(value).length > MAPPER_MAX_PROJECT_JSON_BYTES) return { ok: false, reason: 'This Mapper file is larger than the import limit.' };
      parsed = JSON.parse(value);
    } else if (new TextEncoder().encode(JSON.stringify(value)).length > MAPPER_MAX_PROJECT_JSON_BYTES) {
      return { ok: false, reason: 'This Mapper file is larger than the import limit.' };
    }
  } catch {
    return { ok: false, reason: 'This file is not valid JSON.' };
  }
  if (!isMapperProject(parsed)) return { ok: false, reason: 'This is not a Mapper save file.' };
  const valid = validateMapperProject(parsed);
  if (!valid.ok) return { ok: false, reason: valid.reason };
  const geometry = preflightMapperProjectGeometry(valid.project, documentImpl);
  if (!geometry.ok) return { ok: false, reason: geometry.reason };
  if (!geometry.project.strips.length) return { ok: false, reason: 'This Mapper file has no paths.' };
  return { ok: true, project: geometry.project };
}

// The Mapper's paths as Layout strips, numbered after `existing`. Ids that
// clash with an existing strip get a "mapper-" prefix.
export function mapperStripsToLayout(mapperStrips, existing = []) {
  const ids = new Set(existing.map(strip => strip.id));
  const added = mapperStrips.map(strip => {
    let id = strip.id;
    while (ids.has(id)) id = `mapper-${id}`;
    ids.add(id);
    const x = strip.offsetX || 0;
    const y = strip.offsetY || 0;
    return {
      id, name: strip.name || strip.id, pathData: strip.pathData, pixelCount: strip.pixelCount,
      color: strip.color, reversed: strip.reversed === true, x, y,
      pixels: sampleStripPixels(strip.pathData, strip.pixelCount, strip.reversed, x, y),
    };
  });
  const strips = [...existing.map(strip => structuredClone(strip)), ...added];
  assignIndices(strips);
  const total = strips.reduce((sum, strip) => sum + strip.pixels.length, 0);
  if (total > LAYOUT_MAX_LEDS) throw new Error(`Combined layout exceeds ${LAYOUT_MAX_LEDS.toLocaleString('en-US')} LEDs.`);
  return strips;
}
