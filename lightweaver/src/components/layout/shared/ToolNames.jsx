import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// The name of the tool under the pointer, beside the tool strip: its name and
// its key, nothing more (what a tool does is in the status bar). One label for
// the whole strip, wherever it is docked, drawn on the page so no panel clips
// it. It takes the place of the browser's own slow title while it shows.
const STRIP = '.la-tool-strip';
const FIRST_MS = 250;
const GAP = 8;

function nameOf(button) {
  const label = button.dataset.tip || button.getAttribute('aria-label') || button.title;
  const title = button.title || '';
  const key = title.startsWith(`${label} (`) ? title.slice(label.length + 2, title.indexOf(')', label.length))
    : button.getAttribute('aria-keyshortcuts') || '';
  return { label, key };
}

export function ToolNames() {
  const [tip, setTip] = useState(null);
  const tipRef = useRef(null);
  const [left, setLeft] = useState(null);

  useEffect(() => {
    let button = null;
    let title = null;
    let timer = 0;
    let shown = false;
    const giveBack = () => {
      if (button && title !== null && !button.hasAttribute('title')) button.setAttribute('title', title);
      title = null;
    };
    const leave = () => {
      window.clearTimeout(timer);
      giveBack();
      button = null; shown = false;
      setTip(null);
    };
    const enter = (next, wait) => {
      if (next === button) return;
      const at = shown ? 0 : wait;
      window.clearTimeout(timer);
      giveBack();
      button = next;
      const name = nameOf(next);
      title = next.getAttribute('title');
      next.removeAttribute('title');
      const show = () => {
        // A tool whose menu is open already says what it is.
        if (!next.isConnected || next.getAttribute('aria-expanded') === 'true') { setTip(null); return; }
        const box = next.getBoundingClientRect();
        shown = true;
        setTip({ ...name, right: box.right, leftEdge: box.left, y: box.top + box.height / 2 });
      };
      if (at) timer = window.setTimeout(show, at); else show();
    };
    const buttonAt = target => (target instanceof Element ? target.closest(`${STRIP} button`) : null);
    const over = event => {
      if (event.pointerType === 'touch') return;
      const next = event.buttons ? null : buttonAt(event.target);
      if (next) enter(next, FIRST_MS);
      else if (button) leave();
    };
    const focus = event => {
      const next = buttonAt(event.target);
      if (next?.matches(':focus-visible')) enter(next, 0);
    };
    const out = () => { if (button) leave(); };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', out, true);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', out);
    document.addEventListener('scroll', out, true);
    document.documentElement.addEventListener('pointerleave', out);
    return () => {
      window.clearTimeout(timer);
      giveBack();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', out, true);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', out);
      document.removeEventListener('scroll', out, true);
      document.documentElement.removeEventListener('pointerleave', out);
    };
  }, []);

  // To the right of the tool, or to its left when a floating strip is at the right edge.
  useLayoutEffect(() => {
    if (!tip) { setLeft(null); return; }
    const width = tipRef.current?.offsetWidth || 0;
    setLeft(tip.right + GAP + width <= window.innerWidth ? tip.right + GAP : Math.max(GAP, tip.leftEdge - GAP - width));
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div ref={tipRef} className="lw-tool-name" role="tooltip" data-testid="tool-name"
         style={{ top: tip.y, left: left ?? 0, visibility: left === null ? 'hidden' : undefined }}>
      {tip.label}{tip.key && <kbd>{tip.key}</kbd>}
    </div>, document.body);
}
