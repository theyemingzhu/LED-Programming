// A soft ring around one real control and a small bubble that says what to do.
// The step comes from lib/guidePointer.js (kept in sessionStorage). A screen
// mounts one of these with the steps it can show; it draws nothing when the
// current step is not one of them. The ring ignores the pointer and the bubble
// sits beside the control, so the control is always free to press. Nothing
// here takes focus. It ends when the control is used, when "Got it" is pressed,
// or when the screen goes away.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { GUIDE_POINTER_STEPS, guidePointer, placeBubble, visiblePart } from '../../lib/guidePointer.js';
import './guide.css';

// Which mounted pointers serve which steps, so a screen that is replaced by
// another one serving the same step does not end it.
const mounted = new Map();

// The ring stands this far outside the control (the --space-1 token, 4px), so a control
// that fills the screen is pointed at 4px inside its edge and the ring still fits.
const RING_ROOM = 4;

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
const findTarget = id => document.querySelector(`[data-testid="${id}"]`);
const sameBox = (a, b) => (!a && !b) || (a && b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

export function GuidePointer({ steps, enabled = true, inline = false, store = guidePointer }) {
  const current = useSyncExternalStore(store.subscribe, store.read, () => '');
  const step = steps.includes(current) && enabled ? GUIDE_POINTER_STEPS[current] : null;
  const stepId = step ? current : '';
  const bubbleRef = useRef(null);
  const [box, setBox] = useState(null);
  const [place, setPlace] = useState(null);

  // Leaving the screen ends the pointer, unless another screen took over its step.
  const stepsKey = steps.join(',');
  useEffect(() => {
    const me = Symbol('guide-pointer');
    mounted.set(me, steps);
    return () => {
      mounted.delete(me);
      globalThis.setTimeout(() => {
        const now = store.read();
        if (!now || !steps.includes(now)) return;
        if ([...mounted.values()].some(other => other.includes(now))) return;
        store.end(steps);
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepsKey, store]);

  // The person used the control: its own event, seen on the way down.
  useEffect(() => {
    if (!stepId) return undefined;
    const { target, use, inside = '', only = false } = GUIDE_POINTER_STEPS[stepId];
    const onUse = event => {
      const element = only ? null : findTarget(target);
      if (!(event.target instanceof Element)) return;
      if (element?.contains(event.target) || (inside && event.target.closest(inside))) store.advance(stepId);
    };
    document.addEventListener(use, onUse, true);
    return () => document.removeEventListener(use, onUse, true);
  }, [stepId, store]);

  // Follow the control: measure now, and again when anything moves it.
  useLayoutEffect(() => {
    if (!stepId) { setBox(null); setPlace(null); return undefined; }
    const { target } = GUIDE_POINTER_STEPS[stepId];
    let frame = 0;
    let scrolled = false;
    const measure = () => {
      frame = 0;
      const element = findTarget(target);
      const view = { width: window.innerWidth, height: window.innerHeight };
      if (!element) { setBox(null); setPlace(null); return; }
      if (!scrolled) {
        scrolled = true;
        element.scrollIntoView?.({ block: GUIDE_POINTER_STEPS[stepId].of ? 'center' : 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
      const raw = element.getBoundingClientRect();
      const seen = visiblePart({ top: raw.top, left: raw.left, width: raw.width, height: raw.height }, view, RING_ROOM);
      if (!seen) { setBox(null); setPlace(null); return; }
      const bubble = bubbleRef.current;
      const size = { width: bubble?.offsetWidth || 240, height: bubble?.offsetHeight || 64 };
      const next = placeBubble({ target: seen, bubble: size, view });
      setBox(previous => (sameBox(previous, seen) ? previous : seen));
      setPlace(previous => (previous && previous.top === next.top && previous.left === next.left ? previous : next));
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    const watcher = new MutationObserver(schedule);
    watcher.observe(document.body, { childList: true, subtree: true });
    const element = findTarget(target);
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    if (element) sizes?.observe(element);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      watcher.disconnect();
      sizes?.disconnect();
    };
  }, [stepId]);

  if (!step) return null;
  const style = box ? {
    '--gp-top': `${box.top}px`, '--gp-left': `${box.left}px`, '--gp-w': `${box.width}px`, '--gp-h': `${box.height}px`,
    '--gp-bubble-top': `${place?.top ?? 0}px`, '--gp-bubble-left': `${place?.left ?? 0}px`,
  } : undefined;
  const drawn = (
    <div className="guide-pointer" data-testid="guide-pointer" data-step={stepId} data-side={place?.side || ''}
      data-ready={box ? 'yes' : 'no'} style={style}>
      <span className="guide-pointer-ring" aria-hidden="true" data-testid="guide-pointer-ring" />
      <div className="guide-pointer-bubble" ref={bubbleRef} data-testid="guide-pointer-bubble">
        <p role="status" aria-live="polite">{step.of && <span className="guide-pointer-count">{`${step.at} of ${step.of}`}</span>}{step.text}</p>
        {step.of && step.next && <button type="button" className="guide-pointer-got" data-testid="guide-pointer-next" onClick={() => store.skip()}>Next</button>}
        <button type="button" className="guide-pointer-got" onClick={() => store.end()}>{step.of && step.next ? 'Stop' : 'Got it'}</button>
      </div>
    </div>
  );
  return inline || typeof document === 'undefined' ? drawn : createPortal(drawn, document.body);
}
