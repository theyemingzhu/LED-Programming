// The thin line that marks a selected strip while the pointer is away from the canvas: the strip's own path,
// moved a few pixels to one side (the left of the way the strip runs), so nothing is drawn over its lights.
// `pixels` are the strip's points in drawing units and `distance` is the sideways move in the same units.
// Returns an SVG path, or '' when there is no line to draw.
export function offsetOutlinePath(pixels, distance) {
  const points = [];
  for (const pixel of pixels || []) {
    if (!Number.isFinite(pixel?.x) || !Number.isFinite(pixel?.y)) continue;
    const last = points[points.length - 1];
    if (last && last.x === pixel.x && last.y === pixel.y) continue;
    points.push(pixel);
  }
  if (points.length < 2 || !(distance > 0)) return '';
  return points.map((point, index) => {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(points.length - 1, index + 1)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const length = Math.hypot(dx, dy) || 1;
    const x = point.x + (dy / length) * distance;
    const y = point.y - (dx / length) * distance;
    return `${index ? 'L' : 'M'} ${Number(x.toFixed(3))} ${Number(y.toFixed(3))}`;
  }).join(' ');
}
