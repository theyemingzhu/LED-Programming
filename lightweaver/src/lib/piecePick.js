// The piece as it is drawn in a box (fitted and centred, as an SVG or a canvas
// fits it), and which part of it a point on the screen touches.

export function fitView(viewBox, width, height) {
  const [x, y, w, h] = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
  if (![x, y, w, h, width, height].every(Number.isFinite) || !(w > 0) || !(h > 0) || !(width > 0) || !(height > 0)) return null;
  const scale = Math.min(width / w, height / h);
  return { scale, left: (width - w * scale) / 2 - x * scale, top: (height - h * scale) / 2 - y * scale };
}

/**
 * The strips as they are drawn: { stripId, points } for each. A segment is a line
 * that plays, often a whole layer, so one segment holds many strips. The other
 * side of a mirrored strip comes as a line of its own with the same strip id.
 */
export function drawnStrips(segments) {
  const out = [];
  for (const segment of segments || []) {
    const here = new Map();
    for (const pixel of segment?.pixels || []) {
      const stripId = pixel.stripId ?? segment.id;
      if (!here.has(stripId)) { here.set(stripId, { stripId, points: [] }); out.push(here.get(stripId)); }
      here.get(stripId).points.push(pixel);
    }
  }
  return out;
}

const steps = points => points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y)).sort((a, b) => a - b);

/** The usual distance between two lights of a strip, in drawing units. */
export const lightPitch = points => (points.length < 2 ? 0 : steps(points)[Math.floor((points.length - 1) / 2)]);

// A strip that comes back to where it began has an inside, and touching the inside touches the strip.
function closes(points) {
  if (points.length < 5) return false;
  const last = points[points.length - 1];
  return Math.hypot(last.x - points[0].x, last.y - points[0].y) <= lightPitch(points) * 2.5;
}

function holds(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const area = points => Math.abs(points.reduce((sum, a, index) => {
  const b = points[(index + 1) % points.length];
  return sum + a.x * b.y - b.x * a.y;
}, 0)) / 2;

/**
 * The strip a point in the box touches: the nearest within `reach` pixels, else the
 * smallest closed shape around it, unless that shape holds other strips too (the
 * ground inside an outer ring is ground, not the ring). Null for empty ground.
 */
export function stripAt(drawn, view, point, reach) {
  if (!view) return null;
  const x = (point.x - view.left) / view.scale;
  const y = (point.y - view.top) / view.scale;
  let found = null;
  let best = reach / view.scale;
  for (const strip of drawn) {
    for (const light of strip.points) {
      const distance = Math.hypot(light.x - x, light.y - y);
      if (distance <= best) { best = distance; found = strip.stripId; }
    }
  }
  if (found != null) return found;
  const around = drawn.filter(strip => closes(strip.points) && holds(strip.points, x, y)).sort((a, b) => area(a.points) - area(b.points))[0];
  if (!around) return null;
  const busy = drawn.some(strip => strip !== around && holds(around.points, strip.points[0].x, strip.points[0].y));
  return busy ? null : around.stripId;
}

/** The box around a strip's lights, in the same pixels, or null. `near` picks the side of a mirrored strip that was touched. */
export function stripBox(drawn, view, stripId, near = null) {
  const sides = drawn.filter(strip => strip.stripId === stripId && strip.points.length);
  if (!view || !sides.length) return null;
  const boxes = sides.map(({ points }) => {
    const xs = points.map(point => point.x * view.scale + view.left);
    const ys = points.map(point => point.y * view.scale + view.top);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  });
  if (!near) return boxes[0];
  const away = box => Math.hypot(Math.max(box.left - near.x, 0, near.x - box.right), Math.max(box.top - near.y, 0, near.y - box.bottom));
  return boxes.sort((a, b) => away(a) - away(b))[0];
}

/** One line through a strip's lights, for the frame around it. */
export function stripLine(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0].x} ${points[0].y}h.01`;
  return `${points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join('')}${closes(points) ? 'Z' : ''}`;
}
