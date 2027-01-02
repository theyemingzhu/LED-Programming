import { getPxPerMm, measureLayers, STRIP_COLORS } from './layoutGeometry.js';
import { prepareSvgDocumentForImport } from './svgImportGeometry.js';

// Measure from the SVG itself on import and recovery. A saved project's
// derived layers and settings never stand in for the supplied artwork.
export function parseLayoutSvg(text) {
  if (!text.includes('<svg') && !text.includes('<SVG')) return { error: 'This does not appear to be a valid SVG file.' };
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const srcSvg = doc.querySelector('svg');
  if (!srcSvg) return { error: 'Could not parse SVG.' };
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) return { error: 'SVG parse error: ' + parseErr.textContent.slice(0, 120) };

  const vb = srcSvg.getAttribute('viewBox') || '0 0 640 400';
  const newPxPerMm = getPxPerMm(srcSvg);
  // Bake `<g transform>` and expand `<use>` instancing into plain absolute
  // path geometry BEFORE measuring. `measureLayers`/`shapeToD` read raw
  // geometry attributes and match no `<use>`, so without this a mandala
  // drawn as one wedge plus rotated copies — the normal way a vector editor
  // builds one — imports as a fraction of itself, and any transformed group
  // lands at the wrong coordinates. Mutates `doc` in place; a failure here
  // is non-fatal and simply measures the document exactly as before.
  const prepared = prepareSvgDocumentForImport(doc);
  if (!prepared.ok && prepared.reason) {
    console.warn('[layout import] falling back to unflattened SVG geometry:', prepared.reason);
  }
  if (prepared.warnings?.length) {
    console.warn('[layout import] SVG notes:', prepared.warnings.join(' '));
  }
  // `vb`/`newPxPerMm` were read off the root above and are unaffected by
  // flattening (it never touches viewBox/width/height).
  const parsed = measureLayers(doc);
  if (!parsed.length) return { error: 'No layers found. In Illustrator use File → Export As → SVG (not Save As).' };
  const layers = parsed.map((layer, index) => ({
    ...layer, _color: STRIP_COLORS[index % STRIP_COLORS.length], _emit: 'dir', _angle: 0,
  }));
  return { svgText: text, viewBox: vb, pxPerMm: newPxPerMm, layers,
    layerOrder: layers.map(layer => ({ type: 'layer', id: layer.layerId })) };
}
