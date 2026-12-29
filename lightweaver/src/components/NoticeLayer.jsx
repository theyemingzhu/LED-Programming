import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  MAX_VISIBLE_NOTICES,
  dismissNotice,
  noticeIsDismissible,
  readNotices,
  subscribeToNotices,
} from '../lib/noticeLayer.js';

// The floating stack. Mounted once, in app.jsx, as a sibling of the screen —
// so it is outside every screen's document flow and no notice can move a
// pixel of interface.
//
// It docks bottom-left, and the reason is the button rows: every Studio
// screen clusters its actions top-right (`.pm-actions`), so a notice docked
// bottom-left can never cover the control that produced it. It rises out of
// the status bar, which already reads as the machine reporting on itself.
//
// The newest notice renders LAST so it sits nearest the status bar, with
// older ones riding up above it and the overflow count at the top. New
// information therefore always arrives at the same spot on screen.

function NoticeCard({ notice }) {
  const dismissible = noticeIsDismissible(notice);
  // One quiet line: what is wrong, and the button that puts it right. The rest
  // of the words wait behind "More" when they do not fit beside it.
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const words = useRef(null);
  const short = Boolean(notice.title && notice.body);
  useLayoutEffect(() => {
    const node = words.current;
    if (!node || !short || open) return;
    setCut(node.scrollWidth > node.clientWidth + 1);
  }, [short, open, notice.body, notice.actions.length]);
  return (
    <div
      className={`lw-notice is-${notice.tone}${short && !open ? ' is-short' : ''}`}
      data-testid={notice.testId || undefined}
      data-notice-tone={notice.tone}
      data-notice-source={notice.source || undefined}
      role={notice.tone === 'error' || notice.tone === 'warning' ? 'alert' : 'status'}
      aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
    >
      {notice.tone === 'progress' && <span className="lw-notice-spinner" aria-hidden="true" />}
      {/* Copy and actions share one wrapping row. With one short action the
          button sits beside the text; with two or three it wraps onto its own
          line rather than forcing the card wider than the layer — which is
          what happened the first time this was built, and put a notice past
          the right edge of its own stack. */}
      <div className="lw-notice-main">
        <div className="lw-notice-copy">
          {notice.title && <strong>{notice.title}</strong>}
          {notice.body && <span ref={words}>{notice.body}</span>}
          {short && (cut || open) && <button type="button" className="lw-notice-more" data-testid="notice-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Less' : 'More'}</button>}
        </div>
        {notice.actions.length > 0 && (
          <div className="lw-notice-actions">
            {notice.actions.map((action, index) => (
              <button
                key={action.testId || action.label}
                type="button"
                // The first action is the recommended one. The rest stay quiet,
                // so a two-way question reads as a question and not as two
                // equally urgent demands.
                className={index === 0 ? 'lw-notice-act is-primary' : 'lw-notice-act'}
                data-testid={action.testId || undefined}
                disabled={action.disabled}
                onClick={() => {
                  // An action decides its own fate: most resolve the condition
                  // that raised the notice, and the publisher retracts by key.
                  action.onSelect();
                }}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {dismissible && (
        <button
          type="button"
          className="lw-notice-close"
          // "Dismiss notice" verbatim: it is the accessible name every
          // workspace-notice spec drives the close button by, and the button
          // sits inside the notice's own live region, so a screen reader
          // already has the message for context.
          aria-label="Dismiss notice"
          onClick={() => dismissNotice(notice.id, { notify: true })}
        >
          ×
        </button>
      )}
    </div>
  );
}

// The stack docks on whatever chrome sits along the bottom of the viewport:
// the status bar on a desktop (32px by its stylesheet, more when it wraps),
// the tab bar on a phone (styles/lw-phone.css). Docking against a CSS number
// once put a notice 51px inside the bar on a 375px viewport, so the bottom
// chrome is measured live instead.
function bottomChromeHeight() {
  const vh = window.innerHeight || 0;
  let height = 0;
  for (const el of document.querySelectorAll('.status-bar, .rail')) {
    const r = el.getBoundingClientRect();
    // Docked along the bottom edge, and a bar rather than a full-height column.
    if (r.height > 0 && r.bottom >= vh - 1 && r.height < vh / 3) height = Math.max(height, Math.round(vh - r.top));
  }
  return height || 32;
}

function useBottomChromeHeight() {
  const [height, setHeight] = useState(32);
  useEffect(() => {
    const read = () => setHeight(bottomChromeHeight());
    read();
    window.addEventListener('resize', read);
    let observer;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(read);
      document.querySelectorAll('.status-bar, .rail').forEach(el => observer.observe(el));
    }
    return () => { window.removeEventListener('resize', read); observer?.disconnect(); };
  }, []);
  return height;
}

// Notices float, so a notice never moves a pixel of interface. On a phone that
// alone was not enough: a full-width notice sat on top of whatever button was
// at the bottom of the screen. So the layer also publishes the ground it
// occupies, and the phone shell ends the screen and expanded light check
// where the stack begins. Both are top-anchored, so only
// their bottom edge rises; nothing under the finger moves.
const GAP = 8;
function usePublishedStackGround(ref, active, bottomChrome) {
  useEffect(() => {
    const root = document.documentElement;
    const clear = () => {
      root.style.removeProperty('--lw-notice-stack-h');
      root.style.removeProperty('--lw-notice-reserve');
    };
    const layer = ref.current;
    if (!active || !layer) { clear(); return undefined; }
    const publish = () => {
      const r = layer.getBoundingClientRect();
      // Everything between the stack's top edge and the bottom chrome: the
      // stack plus its dock gap, whatever the stylesheet sets that gap to.
      root.style.setProperty('--lw-notice-stack-h', `${Math.max(0, Math.ceil((window.innerHeight || 0) - r.top + GAP - bottomChrome))}px`);
      root.style.setProperty('--lw-notice-reserve', `${Math.ceil((window.innerHeight || 0) - r.top + GAP)}px`);
    };
    publish();
    window.addEventListener('resize', publish);
    // A notice arrives sliding up (lw-notice-in); a transform fires no
    // ResizeObserver, so measure again where it comes to rest.
    layer.addEventListener('animationend', publish);
    let observer;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(publish);
      observer.observe(layer);
    }
    return () => { window.removeEventListener('resize', publish); layer.removeEventListener('animationend', publish); observer?.disconnect(); clear(); };
  }, [ref, active, bottomChrome]);
}

const isDiscoveryNotice = notice => notice.source === 'strip-discovery';

export function DiscoveryNotices() {
  const notices = useSyncExternalStore(subscribeToNotices, readNotices, readNotices).filter(isDiscoveryNotice);
  if (!notices.length) return null;
  return (
    <div className="strip-discovery-notices" data-testid="discovery-notices">
      {notices.map(notice => <NoticeCard key={notice.id} notice={notice} />)}
    </div>
  );
}

export function NoticeLayer() {
  const notices = useSyncExternalStore(subscribeToNotices, readNotices, readNotices).filter(notice => !isDiscoveryNotice(notice));
  const bottomChrome = useBottomChromeHeight();
  const layerRef = useRef(null);
  usePublishedStackGround(layerRef, notices.length > 0, bottomChrome);
  if (!notices.length) return null;
  // Newest wins the visible slots, and being last in DOM order it paints
  // closest to the bottom chrome — so "newest" and "nearest" agree.
  const visible = notices.slice(-MAX_VISIBLE_NOTICES);
  const hidden = notices.length - visible.length;
  return (
    <div
      ref={layerRef}
      className="lw-notice-layer"
      data-testid="notice-layer"
      style={{ '--lw-statusbar-h': `${bottomChrome}px`, '--lw-bottom-chrome-h': `${bottomChrome}px` }}
    >
      {hidden > 0 && (
        <p className="lw-notice-overflow" data-testid="notice-layer-overflow">
          {hidden} earlier {hidden === 1 ? 'message' : 'messages'}
        </p>
      )}
      {visible.map(notice => <NoticeCard key={notice.id} notice={notice} />)}
    </div>
  );
}

export default NoticeLayer;
