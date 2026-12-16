// One pointer gesture on window: moves, then the end. `onMove(dx, dy, event)`
// is called once the pointer has gone `threshold` px; `onEnd({ dx, dy, moved, event, cancelled })` always follows.
export function trackPointer(event, { onMove, onEnd, threshold = 3 } = {}) {
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  const move = next => {
    const dx = next.clientX - startX;
    const dy = next.clientY - startY;
    if (!moved && Math.hypot(dx, dy) < threshold) return;
    moved = true;
    onMove?.(dx, dy, next);
  };
  const finish = (next, cancelled) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    onEnd?.({ dx: next.clientX - startX, dy: next.clientY - startY, moved, event: next, cancelled });
  };
  const up = next => finish(next, false);
  const cancel = next => finish(next, true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}
