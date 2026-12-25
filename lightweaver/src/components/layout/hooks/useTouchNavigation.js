import { useEffect, useRef } from 'react';
import { parsedVb, svgPt, zoomBy } from '../../../lib/layoutGeometry.js';
import { twoFingerView } from '../../../lib/twoFingerView.js';

// Two fingers on the canvas move and zoom it together, whatever tool is chosen.
// One finger keeps doing what the tool does. The listeners sit on window in the
// capture phase, ahead of React and of every canvas tool, so the second finger
// never starts a tool of its own. What the first finger had begun is let go
// through a pointercancel, the same event the system sends when it takes over.
export function useTouchNavigation({ vpRef, svgRef, viewBox, viewRef, applyView, cancelGlide, onBegin }) {
  const latest = useRef(null);
  latest.current = { viewBox, applyView, cancelGlide, onBegin };

  useEffect(() => {
    const fingers = new Map();
    let gesture = null;
    let frame = 0;
    let quietUntil = 0;

    const pair = () => {
      const [a, b] = [...fingers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    const begin = () => {
      const svg = svgRef.current;
      const matrix = svg?.getScreenCTM();
      if (!svg || !matrix?.a) return;
      const now = latest.current;
      now.cancelGlide();
      const start = pair();
      const box = svg.getBoundingClientRect();
      gesture = {
        start,
        view: { ...viewRef.current },
        scale: matrix.a,
        scaleY: matrix.d,
        point: svgPt(svg, start.x, start.y),
        middle: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
      };
      vpRef.current?.setAttribute('data-two-fingers', '');
    };
    const draw = () => {
      frame = 0;
      if (!gesture || fingers.size < 2) return;
      const now = latest.current;
      now.applyView(twoFingerView(gesture, pair(), parsedVb(now.viewBox), zoomBy));
    };
    const down = event => {
      if (event.pointerType !== 'touch' || !vpRef.current?.contains(event.target)) return;
      if (fingers.size && event.target.closest?.('input, textarea, select')) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.size < 2) return;
      event.preventDefault();
      event.stopPropagation();
      if (gesture || fingers.size > 2) return;
      const [first] = fingers.keys();
      const at = fingers.get(first);
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: first, pointerType: 'touch', clientX: at.x, clientY: at.y }));
      latest.current.onBegin?.();
      begin();
    };
    const move = event => {
      const finger = fingers.get(event.pointerId);
      if (!finger) return;
      finger.x = event.clientX;
      finger.y = event.clientY;
      if (!gesture) return;
      event.stopPropagation();
      if (!frame) frame = window.requestAnimationFrame(draw);
    };
    const end = event => {
      // The cancel sent above ends the tools, not the finger.
      if (!event.isTrusted && event.type === 'pointercancel' && event.target === window) return;
      if (!fingers.delete(event.pointerId) || !gesture) return;
      quietUntil = event.timeStamp + 400;
      event.stopPropagation();
      if (fingers.size >= 2) begin();
      else if (!fingers.size) {
        gesture = null;
        vpRef.current?.removeAttribute('data-two-fingers');
      }
    };
    // Lifting the fingers is not a click on what is under them.
    const click = event => {
      if (event.timeStamp > quietUntil || !vpRef.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const listeners = [['pointerdown', down], ['pointermove', move], ['pointerup', end], ['pointercancel', end], ['click', click]];
    listeners.forEach(([name, handler]) => window.addEventListener(name, handler, true));
    return () => {
      listeners.forEach(([name, handler]) => window.removeEventListener(name, handler, true));
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [vpRef, svgRef, viewRef]);
}
