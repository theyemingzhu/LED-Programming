const GAP = 14;
const EDGE = 8;
const clamp = (value, low, high) => Math.max(low, Math.min(value, Math.max(low, high)));

/**
 * Where a small panel goes so the part it belongs to stays in sight: to its
 * right, else its left, else over the side with more room. Low and narrow
 * screens get it along the bottom. All boxes are in screen pixels.
 */
export function besidePart(part, own, bounds) {
  const right = bounds.left + bounds.width;
  const bottom = bounds.top + bounds.height;
  const lowest = bottom - own.height - EDGE;
  if (bounds.width < own.width * 2) {
    // A phone: under the part when there is room, else above it, else at the foot of the screen.
    const left = clamp(bounds.left + (bounds.width - own.width) / 2, EDGE, right - own.width - EDGE);
    const under = part.bottom + GAP;
    if (under <= lowest) return { left, top: under };
    const over = part.top - GAP - own.height;
    return { left, top: over >= bounds.top + EDGE ? over : Math.max(EDGE, lowest) };
  }
  const top = clamp((part.top + part.bottom) / 2 - own.height / 2, bounds.top + EDGE, lowest);
  if (part.right + GAP + own.width + EDGE <= right) return { left: part.right + GAP, top };
  if (part.left - GAP - own.width - EDGE >= bounds.left) return { left: part.left - GAP - own.width, top };
  return { left: right - own.width - EDGE, top };
}
