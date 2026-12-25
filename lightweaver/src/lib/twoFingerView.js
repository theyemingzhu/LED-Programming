// Where the Layout camera stands while two fingers hold the artwork: the point
// that was between them when they landed stays between them.
// gesture: { start: { x, y, distance }, view: { zoom, panX, panY }, point, middle,
// scale, scaleY } with `point` in drawing units, `middle` the canvas centre on
// screen, and the scales in pixels per unit (negative when the view is mirrored).
export function twoFingerView(gesture, now, vb, zoomBy) {
  const { start, view, point, middle } = gesture;
  const zoom = zoomBy(view.zoom, now.distance / start.distance);
  const grown = zoom / view.zoom;
  return {
    zoom,
    panX: point.x - (now.x - middle.x) / (gesture.scale * grown) - (vb.x + vb.w / 2),
    panY: point.y - (now.y - middle.y) / (gesture.scaleY * grown) - (vb.y + vb.h / 2),
  };
}
