// One sheet of wood as a shape a canvas can fill: every cut line under the even-odd
// rule, so an outline is wood, a shape inside it is a hole, and a shape inside the hole
// is wood again. Used by Wall view and by films, so both show the same wood.
import { hasOuterEdge } from './wallView.js';

function pathBoxes(paths) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  document.body.appendChild(svg);
  const boxes = paths.map(d => {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    const { x, y, width, height } = path.getBBox();
    return { x, y, width, height };
  });
  svg.remove();
  return boxes;
}

const area = box => box.width * box.height;

/** `{ wood, edge, box }`: Path2D of the wood and of its outline, and the box round it. */
export function buildWood(paths) {
  if (!paths.length) return null;
  const boxes = pathBoxes(paths);
  const wood = new Path2D();
  paths.forEach(d => wood.addPath(new Path2D(d)));
  const x = Math.min(...boxes.map(box => box.x));
  const y = Math.min(...boxes.map(box => box.y));
  const w = Math.max(...boxes.map(box => box.x + box.width)) - x;
  const h = Math.max(...boxes.map(box => box.y + box.height)) - y;
  // One shape on its own is the wood itself.
  if (boxes.length === 1 || hasOuterEdge(boxes)) {
    const outer = boxes.reduce((best, box, i) => (area(box) > area(boxes[best]) ? i : best), 0);
    return { wood, edge: new Path2D(paths[outer]), box: { x, y, w, h } };
  }
  const pad = Math.max(w, h) * 0.05;
  const box = { x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 };
  const edge = new Path2D();
  edge.roundRect(box.x, box.y, box.w, box.h, pad * 0.6);
  wood.addPath(edge);
  return { wood, edge, box };
}
