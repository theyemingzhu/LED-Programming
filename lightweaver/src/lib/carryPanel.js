// Carrying a panel by its bar with the pointer: it starts after a small move, so a
// click on a button in the bar stays a click; Escape puts the panel back.
const DRAG_PX = 5;

/** `onMove(event)` while it is carried, `onEnd(landed)` once: true when it was let go, false when it was given up. Returns a way to give up. */
export function carryPanel(event, { onMove, onEnd }) {
  const start = { x: event.clientX, y: event.clientY };
  let active = false;
  const move = e => {
    if (e.pointerId !== event.pointerId) return;
    if (!active && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_PX) return;
    active = true;
    document.body.classList.add('is-pane-dragging');
    onMove(e);
  };
  const finish = landed => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    document.body.classList.remove('is-pane-dragging');
    if (active) {
      // The press that carried a panel is not also a click on its tab.
      const swallow = e => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    }
    onEnd(active && landed);
  };
  const up = e => { if (e.pointerId === event.pointerId) finish(true); };
  const cancel = e => { if (e.pointerId === event.pointerId) finish(false); };
  const key = e => { if (active && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
  return () => finish(false);
}
