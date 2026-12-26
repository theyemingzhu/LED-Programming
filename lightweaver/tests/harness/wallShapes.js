// Two pieces that are nothing alike, for anything that must work with any pieces
// of a place: a tree of branching strips (554 lights, 900 x 1200 mm) and a round
// mandala of three rings (300 lights, 600 mm across). They are drawn at different
// scales on purpose, as two artworks from two files are.
import { createDefaultProject } from '../../src/lib/projectModel.js';

const strip = (id, name, pixels) => ({ id, name, pixels, pts: pixels, pixelCount: pixels.length });
const line = (from, to, count) => Array.from({ length: count }, (_, index) => {
  const part = index / (count - 1);
  return { x: from[0] + (to[0] - from[0]) * part, y: from[1] + (to[1] - from[1]) * part };
});
const ring = (radius, count, middle) => Array.from({ length: count }, (_, index) => {
  const turn = (index / count) * Math.PI * 2;
  return { x: middle + radius * Math.cos(turn), y: middle + radius * Math.sin(turn) };
});

function project(name, pxPerMm, strips) {
  const made = createDefaultProject();
  made.name = name;
  made.layout.pxPerMm = pxPerMm;
  made.layout.strips = strips;
  return made;
}

// Drawn at 1 unit to the millimeter.
export function treeProject(name = 'Tree') {
  return project(name, 1, [
    strip('trunk', 'Trunk', line([450, 1200], [450, 0], 154)),
    strip('low-left', 'Low left branch', line([450, 800], [0, 480], 100)),
    strip('low-right', 'Low right branch', line([450, 800], [900, 480], 100)),
    strip('high-left', 'High left branch', line([450, 450], [120, 120], 100)),
    strip('high-right', 'High right branch', line([450, 450], [780, 120], 100)),
  ]);
}

// Drawn at 2 units to the millimeter, so it looks larger than the tree in its own file.
export function mandalaProject(name = 'Mandala') {
  return project(name, 2, [
    strip('inner', 'Inner ring', ring(200, 60, 600)),
    strip('middle', 'Middle ring', ring(400, 100, 600)),
    strip('outer', 'Outer ring', ring(600, 140, 600)),
  ]);
}
