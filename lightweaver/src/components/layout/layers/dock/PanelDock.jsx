import {
  Children, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import './panel-dock.css';
import {
  CONTENT_PANELS, DOCKED_MIN_H, DOCK_ACTIVATE_EVENT, DOCK_EVENT, FLOAT_MAX_W, FLOAT_MIN_H, FLOAT_MIN_W, SECOND_MAX_W, SECOND_MIN_W,
  clampDivider, clampFloating, closePanel, columnHosts, columnOf, dockedOrder, fillerHost, floatPanel, frameBasis, frameHeight, frameIds, groupOf, hasSecondColumn, hostOf, iconicTop, insertionIndex, isClosed, isFloatingFrame, isFolded, isGroupable, joinGroup, moveDocked,
  letGoOnce, neighbourBelow, readDock, resetDock, ROOM_PANELS, restsAlone, revealDelta, roomStyle, secondOrder, secondWidth, setActiveTab, setFolded, setHeight, setIconic, setSecondWidth, shownIn, stackFrame, stackOf, takeOut, tidy, visibleTabs, windowPanels, withRests, writeDock } from './panelDock.js';
import { ICONS } from './SideRail.jsx';
import { quietMs } from '../../../../lib/quietMotion.js';
import { handleMenuKey } from '../../../../lib/menuNav.js';

// An Illustrator-style dock for the Layout side panel. Panels reorder by their
// title bars, tear off to float over the canvas, and fold and resize. A panel's
// name is a tab in its bar; dropping one panel on another's bar makes one frame
// with two tabs. The children of a panel are never unmounted or moved to a
// portal: a floating panel is the same element, switched to position: fixed, and
// the tabs of a frame that are not shown stay mounted with display: none.

const NARROW_QUERY = '(max-width: 600px)';
// The side panel only widens (and so only holds a second column) from this width, where the Layout grid does.
const WIDE_QUERY = '(min-width: 901px)';
// A drop within this many px of the main column's left edge starts the second column.
const EDGE_OUT = 24;
const EDGE_IN = 14;
const SECOND_KEY_STEP = 16;
const ICON_GAP = 4;
const NO_DRAG = 'button, input, select, textarea, [role="button"], [data-dock-nodrag]';
// A double-click folds from anywhere in the bar except these. The tabs (a button each) do fold.
const NO_FOLD = `${NO_DRAG}, .pnl-fold, .dock-resize`;
const FOLD_TAB = '[data-dock-tab], .ptn-tab';
const DOUBLE_CLICK_MS = 600;
const DRAG_START_PX = 5;
const KEY_STEP = 16;
const GHOST_MAX_W = 280;
const HOLD_PROPS = ['flex', 'min-height', 'max-height', 'overflow', 'height', 'transition'];
const FLOAT_LAYERS_H = 420;

// Something outside the dock (the Window menu) changes the arrangement: it sends a function from state to state.
// The dock, when it is on screen, applies it as one of its own changes; when it is not (Wiring), the saved arrangement changes.
export const DOCK_COMMAND_EVENT = 'lw:dock-command';
export function runDockCommand(change) {
  const detail = { change, handled: false };
  try { window.dispatchEvent(new CustomEvent(DOCK_COMMAND_EVENT, { detail })); } catch { /* No window: a test. */ }
  if (!detail.handled) writeDock(change(readDock()));
}
// How close to a floating frame's top or bottom edge a drop stacks instead of docking, in px, outside and inside the edge.
const BAND_OUT = 10;
const BAND_IN = 7;

const DockContext = createContext(null);
const PanelContext = createContext(null);

function useQuery(text, fallback) {
  const subscribe = useCallback(listener => {
    if (typeof window.matchMedia !== 'function') return () => {};
    const query = window.matchMedia(text);
    query.addEventListener?.('change', listener);
    return () => query.removeEventListener?.('change', listener);
  }, [text]);
  return useSyncExternalStore(subscribe, () => (typeof window.matchMedia === 'function' ? window.matchMedia(text).matches : fallback), () => fallback);
}
const useNarrow = () => useQuery(NARROW_QUERY, false);
const useWide = () => useQuery(WIDE_QUERY, true);

// How much room the second column takes beside the side panel: its width while one is shown, else 0.
// The Layout screen adds it to the side panel's grid column so the canvas gives way (and keeps its scale).
export function useDockSecondWidth(enabled = true) {
  const subscribe = useCallback(listener => {
    window.addEventListener(DOCK_EVENT, listener);
    window.addEventListener('storage', listener);
    return () => { window.removeEventListener(DOCK_EVENT, listener); window.removeEventListener('storage', listener); };
  }, []);
  const width = useSyncExternalStore(subscribe, () => { const dock = readDock(); return hasSecondColumn(dock) ? secondWidth(dock) : 0; }, () => 0);
  const wide = useWide();
  return enabled && wide ? width : 0;
}

// What a drag in progress shows (the ghost and the insertion line) lives
// outside React state of the dock, so a pointer move never re-renders panels.
function createOverlayStore() {
  let snapshot = null;
  const listeners = new Set();
  return {
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    get: () => snapshot,
    set: next => { snapshot = next; listeners.forEach(listener => listener()); },
  };
}

function viewport() { return { width: window.innerWidth, height: window.innerHeight }; }

// Docked frames slide to their new places when one is dropped, closed, opened or put back to its usual height,
// instead of jumping. Returns a function that notes where they are now; the next draw of `state` plays the move.
const DOCKED_FRAMES = '[data-dock-panel]:not([data-floating]):not([data-stacked]):not([data-tab-hidden])';
function useSlide(dockRef, state) {
  const before = useRef(null);
  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    if (!from) return;
    const ms = quietMs();
    if (!ms) return;
    dockRef.current?.querySelectorAll(DOCKED_FRAMES).forEach(el => {
      const top = from.get(el);
      const by = top == null ? 0 : top - el.getBoundingClientRect().top;
      if (Math.abs(by) < 2) return;
      el.animate?.([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    });
  }, [dockRef, state]);
  return useCallback(() => {
    before.current = new Map([...(dockRef.current?.querySelectorAll(DOCKED_FRAMES) || [])].map(el => [el, el.getBoundingClientRect().top]));
  }, [dockRef]);
}

export function PanelDock({ children, room = null }) {
  const dockRef = useRef(null);
  const [state, setState] = useState(() => clampFloating(room ? letGoOnce(readDock(), window.localStorage) : readDock(), viewport()));
  const stateRef = useRef(state);
  const narrow = useNarrow();
  const wide = useWide();
  const overlay = useMemo(createOverlayStore, []);
  const focusTab = useRef(null);
  const secondRef = useRef(null);
  const [flyout, setFlyout] = useState(null); // { id, host, left, top } while an icon strip's panel is pulled out

  const slideFrom = useSlide(dockRef, state);
  const commit = useCallback(updater => {
    const next = tidy(typeof updater === 'function' ? updater(stateRef.current) : updater);
    if (next === stateRef.current) return;
    // A fold glides by itself (DockPanel); anything else that moves a frame slides it.
    if (next.folded === stateRef.current.folded) slideFrom();
    stateRef.current = next;
    setState(next);
    writeDock(next);
  }, [slideFrom]);

  // Panels with nothing to show rest as their title bar (useDockRest) and open again when they have something.
  // It is never stored: a fold the owner made is `state.folded`, and it stays theirs.
  const resting = !narrow && Boolean(room) && room !== 'off'; // panels that make room for each other may also rest
  const [rests, setRests] = useState({}); // { [panelId]: 'resting' | 'woken' }: woken is one opened by hand anyway
  const rest = useCallback((id, empty) => setRests(current => {
    if (Boolean(current[id]) === Boolean(empty)) return current;
    const { [id]: _was, ...others } = current;
    return empty ? { ...others, [id]: 'resting' } : others;
  }), []);

  useEffect(() => {
    const onResize = () => commit(current => clampFloating(current, viewport()));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [commit]);

  // The Window menu asks for a change.
  useEffect(() => {
    const onCommand = event => {
      if (!event.detail || typeof event.detail.change !== 'function') return;
      event.detail.handled = true;
      commit(current => clampFloating(event.detail.change(current), viewport()));
    };
    window.addEventListener(DOCK_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(DOCK_COMMAND_EVENT, onCommand);
  }, [commit]);

  // The rail asks for one tab of a frame to be shown.
  useEffect(() => {
    const onActivate = event => commit(current => setActiveTab(current, event.detail?.id));
    window.addEventListener(DOCK_ACTIVATE_EVENT, onActivate);
    return () => window.removeEventListener(DOCK_ACTIVATE_EVENT, onActivate);
  }, [commit]);

  const panels = Children.toArray(children).filter(child => child?.props?.id);
  // The names the tabs show: each panel's own title.
  const titleKey = JSON.stringify(panels.map(child => [child.props.id, child.props.title]));
  const titles = useMemo(() => Object.fromEntries(JSON.parse(titleKey)), [titleKey]);
  // A phone has no floating panels; a side too narrow to widen has no second column (its frames sit in the main one).
  const shown = useMemo(() => {
    let next = state;
    if (narrow) next = { ...next, floating: {}, stacks: {}, iconic: {} };
    if (narrow || !wide) next = { ...next, columns: { ...next.columns, second: [] } };
    return resting ? withRests(next, rests) : next;
  }, [narrow, wide, state, rests, resting]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // Only a deliberate open should move the column. Wait for the fold glide
  // to settle and never move the page, canvas or the adjacent column.
  const revealTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(revealTimer.current), []);
  const fold = useCallback((id, value) => {
    window.clearTimeout(revealTimer.current);
    if (!value && room && room !== 'off' && !narrow) {
      const host = hostOf(shownRef.current, id);
      revealTimer.current = window.setTimeout(() => {
        if (document.body.classList.contains('is-dock-resizing')) return;
        for (const col of [dockRef.current, secondRef.current]) {
          const frame = col?.querySelector(`[data-frame="${host}"]:not([data-tab-hidden],[data-folded],[data-stacked],[data-floating])`);
          if (!frame || !frame.offsetHeight || frame.closest('.la--rail')) continue;
          const view = col.getBoundingClientRect();
          const box = frame.getBoundingClientRect();
          const delta = revealDelta(view.top, view.bottom, box.top, box.bottom);
          if (delta) col.scrollTop += delta;
          break;
        }
      }, quietMs() + 70);
    }
    if (resting && restsAlone(stateRef.current, id) && rests[id]) {
      setRests(current => ({ ...current, [id]: value ? 'resting' : 'woken' }));
      if (value) return;
    }
    commit(current => setFolded(current, id, value));
  }, [commit, resting, rests, room, narrow]);
  // An icon strip's panel that is no longer in an icon window is not pulled out.
  const flyoutNow = flyout && iconicTop(shown, flyout.id) != null && hostOf(shown, flyout.id) === flyout.host ? flyout : null;
  const value = useMemo(() => ({ state: shown, stateRef, shownRef, commit, fold, rest, dockRef, secondRef, overlay, narrow, compact: narrow || !wide, titles, focusTab, flyout: flyoutNow, setFlyout, room: narrow ? null : room }), [room, shown, commit, fold, rest, overlay, narrow, wide, titles, flyoutNow]);

  // A pulled-out panel closes on a press outside it and its strip, or Escape.
  useEffect(() => {
    if (!flyoutNow) return undefined;
    const onDown = event => {
      if (event.target.closest?.('.dock-iconic, [data-flyout], .dock-menu')) return;
      setFlyout(null);
    };
    const onKey = event => { if (event.key === 'Escape') setFlyout(null); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); };
  }, [flyoutNow]);

  // A closed panel is not drawn at all; what it holds (swatches, overlays) lives in the project, not here.
  const rank = id => { const at = shown.order.indexOf(id); return at < 0 ? 99 : at; };
  const byRank = (a, b) => rank(a.props.id) - rank(b.props.id);
  const open = panels.filter(child => !isClosed(shown, child.props.id));
  const isFloat = id => isFloatingFrame(shown, id);
  const secondHosts = secondOrder(shown);
  const inSecond = id => secondHosts.includes(hostOf(shown, id));
  const secondRank = child => secondHosts.indexOf(hostOf(shown, child.props.id)) * 100 + rank(child.props.id);
  const docked = open.filter(child => !isFloat(child.props.id) && !inSecond(child.props.id)).sort(byRank);
  const secondPanels = open.filter(child => !isFloat(child.props.id) && inSecond(child.props.id)).sort((a, b) => secondRank(a) - secondRank(b));
  const floating = open.filter(child => isFloat(child.props.id) && !stackOf(shown, child.props.id)).sort(byRank);
  // Each stack is one window holding its frames, top first; a frame's tabs sit together in tab order.
  const stacks = Object.keys(shown.stacks || {}).map(top => {
    const hosts = shown.stacks[top].filter(host => visibleTabs(shown, host).length);
    return { top, hosts, rect: shown.floating[top] };
  }).filter(stack => stack.rect && stack.hosts.length);
  // Each floating window shrunk to icons: a strip at its corner, and a button for every panel in it.
  const strips = Object.keys(shown.floating).filter(top => shown.iconic?.[top])
    .map(top => ({ top, rect: shown.floating[top], ids: windowPanels(shown, top).filter(id => titles[id] != null && !isClosed(shown, id)) }))
    .filter(strip => strip.ids.length);

  return (
    <DockContext.Provider value={value}>
      <div className="dock" ref={dockRef} data-testid="panel-dock">
        {docked}
        {floating}
        {stacks.map(stack => (
          <div key={`stack-${stack.top}`} className="dock-stack" data-testid={`dock-stack-${stack.top}`} data-stack={stack.top} data-iconic={shown.iconic?.[stack.top] ? 'true' : undefined}
               style={{ left: stack.rect.x, top: stack.rect.y, width: stack.rect.w }}>
            {stack.hosts.map(host => open.filter(child => hostOf(shown, child.props.id) === host).sort(byRank))}
          </div>
        ))}
      </div>
      {secondPanels.length > 0 && <SecondColumn>{secondPanels}</SecondColumn>}
      {strips.map(strip => <IconStrip key={`icons-${strip.top}`} {...strip}/>)}
      <DragOverlay store={overlay}/>
    </DockContext.Provider>
  );
}

// The second column, to the left of the main one: a fixed box that follows the main column's top, height and left edge,
// with its own dock inside. Its width is part of the side panel's grid column (the Layout screen), so the canvas gives way for it.
function SecondColumn({ children }) {
  const dock = useContext(DockContext);
  const { state, commit, dockRef, secondRef } = dock;
  const colRef = useRef(null);
  const width = secondWidth(state);
  const [box, setBox] = useState({ left: 0, top: 0, height: 0 });
  const measure = useCallback(() => {
    const main = dockRef.current?.getBoundingClientRect();
    if (!main) return;
    const next = { left: Math.round(main.left - width), top: Math.round(main.top), height: Math.round(main.height) };
    setBox(prev => (prev.left === next.left && prev.top === next.top && prev.height === next.height ? prev : next));
  }, [dockRef, width]);
  useLayoutEffect(() => { measure(); }, [measure]);
  useEffect(() => {
    const watched = [dockRef.current, dockRef.current?.closest('.side'), dockRef.current?.closest('.la')].filter(Boolean);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    watched.forEach(el => observer?.observe(el));
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [dockRef, measure]);

  // The left edge resizes. The live width goes straight to the Layout grid (a variable on its root) so the canvas follows as it moves.
  const apply = (px) => {
    const root = colRef.current?.parentElement?.closest('.la') || dockRef.current?.closest('.la');
    root?.style.setProperty('--la-side-extra', `${px}px`);
    if (colRef.current) { colRef.current.style.width = `${px}px`; colRef.current.style.left = `${Math.round(dockRef.current.getBoundingClientRect().left - px)}px`; }
  };
  const handleDown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const start = width;
    let latest = start;
    try { handle.setPointerCapture(event.pointerId); } catch { /* The pointer is already gone. */ }
    handle.dataset.active = 'true';
    document.body.classList.add('is-dock-col-resizing');
    const move = ev => {
      latest = Math.max(SECOND_MIN_W, Math.min(SECOND_MAX_W, Math.round(start + startX - ev.clientX)));
      apply(latest);
    };
    const done = ev => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
      delete handle.dataset.active;
      document.body.classList.remove('is-dock-col-resizing');
      try { handle.releasePointerCapture(ev.pointerId); } catch { /* Already released. */ }
      commit(current => setSecondWidth(current, latest));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  };
  const handleKey = event => {
    const delta = event.key === 'ArrowLeft' ? SECOND_KEY_STEP : event.key === 'ArrowRight' ? -SECOND_KEY_STEP : 0;
    if (!delta) return;
    event.preventDefault();
    commit(current => setSecondWidth(current, secondWidth(current) + delta));
  };

  return (
    <div ref={colRef} className="dock-second-col" data-testid="dock-second-column" style={{ left: box.left, top: box.top, height: box.height, width }}>
      <div className="dock dock-second" ref={secondRef} data-testid="panel-dock-second">{children}</div>
      <div className="dock-col-resize" data-testid="dock-second-resize" role="separator" aria-orientation="vertical" tabIndex={0}
           aria-label="Resize the second column" aria-valuemin={SECOND_MIN_W} aria-valuemax={SECOND_MAX_W} aria-valuenow={width}
           title="Drag to resize" onPointerDown={handleDown} onKeyDown={handleKey}><span aria-hidden="true"/></div>
    </div>
  );
}

const ExpandGlyph = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.500 2.500h4v4M13.500 2.500 9 7M6.500 13.500h-4v-4M2.500 13.500 7 9"/></svg>;
const ShrinkGlyph = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.500 6.500h-4v-4M9.500 6.500 14 2M2.500 9.500h4v4M6.500 9.500 2 14"/></svg>;
// A floating window shrunk to icons: one button per panel. A button pulls its panel out beside the strip; the same button, or a
// press outside, puts it back. Expand opens the whole window again. The grip at the top moves the strip.
function IconStrip({ top, rect, ids }) {
  const dock = useContext(DockContext);
  const { state, stateRef, commit, flyout, setFlyout, titles } = dock;
  const stripRef = useRef(null);
  const toggle = (id, button) => {
    if (flyout && flyout.id === id) { setFlyout(null); return; }
    const strip = stripRef.current.getBoundingClientRect();
    const at = button.getBoundingClientRect();
    const room = window.innerHeight - 240;
    setFlyout({ id, host: hostOf(stateRef.current, id), left: Math.round(strip.right + ICON_GAP), top: Math.round(Math.max(ICON_GAP, Math.min(at.top, room))) });
    commit(current => setFolded(setActiveTab(current, id), id, false));
  };
  // A strip never hangs off the bottom of the screen (or under the status bar): it slides up to fit.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    strip.style.top = `${rect.y}px`;
    const limit = (document.querySelector('.status-bar')?.getBoundingClientRect().top ?? window.innerHeight) - ICON_GAP;
    const over = strip.getBoundingClientRect().bottom - limit;
    if (over > 0) strip.style.top = `${Math.max(ICON_GAP, rect.y - over)}px`;
  });
  const onGripDown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const strip = stripRef.current;
    const grip = event.currentTarget;
    const box = strip.getBoundingClientRect();
    const grab = { x: event.clientX - box.left, y: event.clientY - box.top };
    let at = { x: rect.x, y: rect.y };
    setFlyout(null);
    try { grip.setPointerCapture(event.pointerId); } catch { /* The pointer is already gone. */ }
    const move = ev => {
      at = { x: Math.round(ev.clientX - grab.x), y: Math.round(ev.clientY - grab.y) };
      strip.style.left = `${at.x}px`;
      strip.style.top = `${at.y}px`;
    };
    const done = ev => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', done);
      grip.removeEventListener('pointercancel', done);
      try { grip.releasePointerCapture(ev.pointerId); } catch { /* Already released. */ }
      commit(current => clampFloating(floatPanel(current, top, { ...current.floating[top], x: at.x, y: at.y }), viewport()));
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', done);
    grip.addEventListener('pointercancel', done);
  };
  return (
    <div ref={stripRef} className="dock-iconic" data-testid={`dock-iconic-strip-${top}`} data-top={top} role="toolbar" aria-orientation="vertical" aria-label="Floating panels"
         style={{ left: rect.x, top: rect.y }}>
      <div className="dock-iconic-grip" data-testid={`dock-iconic-grip-${top}`} aria-hidden="true" onPointerDown={onGripDown}/>
      <button type="button" className="dock-iconic-btn" data-testid={`dock-iconic-expand-${top}`} title="Expand" aria-label="Expand the panels"
              onClick={() => { setFlyout(null); commit(current => setIconic(current, top, false)); }}>{ExpandGlyph}</button>
      <span className="dock-iconic-sep" role="separator" aria-hidden="true"/>
      {ids.map(id => (
        <button key={id} type="button" className="dock-iconic-btn" data-testid={`dock-iconic-${id}`} title={titles[id]} aria-label={titles[id]}
                aria-pressed={Boolean(flyout && flyout.id === id)} onClick={event => toggle(id, event.currentTarget)}>
          {ICONS[id] ?? <span className="dock-iconic-letter" aria-hidden="true">{String(titles[id]).slice(0, 1)}</span>}
        </button>
      ))}
    </div>
  );
}

function DragOverlay({ store }) {
  const drag = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!drag) return null;
  return (
    <>
      {drag.line && <div className="dock-line" data-testid="dock-insertion-line" aria-hidden="true"
                         style={{ left: drag.line.left, top: drag.line.top - 1, width: drag.line.width }}/>}
      {drag.join && <div className="dock-group-target" data-testid="dock-group-target" aria-hidden="true" data-label="Add as tab"
                         style={{ left: drag.join.left, top: drag.join.top, width: drag.join.width, height: drag.join.height }}/>}
      {drag.column && <div className="dock-column-target" data-testid="dock-column-target" aria-hidden="true"
                           style={{ left: drag.column.left, top: drag.column.top, width: drag.column.width, height: drag.column.height }}/>}
      {drag.stack && <div className="dock-stack-target" data-testid="dock-stack-target" aria-hidden="true" data-where={drag.stack.where}
                          style={{ left: drag.stack.left, top: drag.stack.top, width: drag.stack.width }}/>}
      {drag.ghost && <div className="dock-ghost" data-testid="dock-ghost" aria-hidden="true"
                          style={{ left: drag.ghost.x, top: drag.ghost.y, width: drag.ghost.w }}>{drag.title}</div>}
    </>
  );
}

// The panel's name in its bar, drawn as a tab. A panel alone has one tab; a frame
// shows one tab per panel in it, the shown one raised. Outside a dock it is a plain title.
export function DockTitle({ title: fallback }) {
  const panel = useContext(PanelContext);
  const dock = useContext(DockContext);
  const refs = useRef({});
  const shownHere = Boolean(panel && !panel.hidden);
  // After an arrow key chose another tab, its button (in another panel's bar) takes the focus.
  useLayoutEffect(() => {
    const wanted = dock?.focusTab.current;
    if (!shownHere || !wanted || !refs.current[wanted]) return;
    dock.focusTab.current = null;
    refs.current[wanted].focus();
  });
  if (!panel || !dock) return <span className="pnl-title">{fallback}</span>;
  const { tabs, active, host } = panel;
  // A tab chosen on a folded frame opens it on that tab.
  const choose = tab => dock.commit(current => setFolded(setActiveTab(current, tab), tab, false));
  const onKeyDown = event => {
    const at = tabs.indexOf(document.activeElement?.dataset?.dockTab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to == null || at < 0 || tabs.length < 2) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    dock.focusTab.current = next;
    choose(next);
  };
  return (
    <div className="dock-tabs" role="tablist" aria-label="Panels in this frame" data-testid={shownHere ? `dock-tabs-${host}` : undefined}
         data-count={tabs.length} onKeyDown={onKeyDown}>
      {tabs.map(tab => (
        <button key={tab} ref={node => { refs.current[tab] = node; }} type="button" role="tab" className="dock-tab" data-dock-tab={tab}
                data-testid={shownHere ? `dock-tab-${tab}` : undefined} aria-selected={tab === active} tabIndex={tab === active ? 0 : -1}
                onClick={() => choose(tab)}>
          <span className="pnl-title">{dock.titles[tab] || (tab === panel.id ? panel.title : tab)}</span>
        </button>
      ))}
    </div>
  );
}

// The panel's fold, as `[folded, setFolded]`. In a dock the fold lives in the dock state under the
// panel's frame, so it survives floating, docking and tab changes. Outside a dock (Wiring, a phone
// view) the panel keeps its own, remembered under `fallbackKey`. A third value is the bar's
// double-click handler for that case; inside a dock the frame handles double-clicks, so it is undefined.
function readOwnFold(key) {
  if (!key) return false;
  try { return window.localStorage.getItem(key) === '1'; } catch { return false; }
}
export function useDockFold(fallbackKey = null) {
  const panel = useContext(PanelContext);
  const dock = useContext(DockContext);
  const [own, setOwn] = useState(() => readOwnFold(fallbackKey));
  const inDock = Boolean(panel && dock);
  const foldFrame = dock?.fold;
  const measure = panel?.measureBeforeFold;
  const id = panel?.id;
  const set = useCallback(value => {
    if (inDock) { measure(); foldFrame(id, value); return; }
    setOwn(value);
    if (!fallbackKey) return;
    try { window.localStorage.setItem(fallbackKey, value ? '1' : '0'); } catch { /* Kept in memory for this visit. */ }
  }, [inDock, measure, foldFrame, id, fallbackKey]);
  const folded = inDock ? isFolded(dock.state, panel.host) : own;
  const onDoubleClick = inDock ? undefined : event => {
    if (event.target.closest?.(NO_FOLD) && !event.target.closest?.(FOLD_TAB)) return;
    set(!own);
  };
  return [folded, set, onDoubleClick];
}

// The panel has nothing to show: in the dock it closes to its title bar by itself, and opens when `empty` ends.
export function useDockRest(empty) {
  const id = useContext(PanelContext)?.id;
  const rest = useContext(DockContext)?.rest;
  useLayoutEffect(() => { if (id) rest?.(id, empty); }, [id, rest, empty]);
  useEffect(() => () => { if (id) rest?.(id, false); }, [id, rest]);
}

// For a panel whose own component renders the dock: it hands its children the fold, since a hook
// there would sit above the dock. `children` gets `[folded, setFolded, barDouble]`.
export function DockFold({ fallbackKey = null, children }) {
  return children(useDockFold(fallbackKey));
}
// Tells a parent (which sits above the dock) when this frame's fold changes. Draws nothing.
export function DockFoldReport({ onChange }) {
  const [folded] = useDockFold();
  useLayoutEffect(() => { onChange(folded); }, [folded]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// True while another tab of the panel's frame is the one shown. A hidden panel stays mounted.
export function useDockHidden() {
  return Boolean(useContext(PanelContext)?.hidden);
}

// True when the panel shares its frame with others.
export function useDockGrouped() {
  return Boolean(useContext(PanelContext)?.grouped);
}

const MenuGlyph = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.500h10M3 8h10M3 11.500h10"/></svg>;

export function DockPanel({ id, title, resize = true, children }) {
  const dock = useContext(DockContext);
  const wrapRef = useRef(null);
  const suppressClick = useRef(false);
  const { state, stateRef, commit, dockRef, overlay, narrow, titles, flyout } = dock;
  // A frame (one panel, or several as tabs) floats, is sized and sits in the column under its host's id.
  const host = hostOf(state, id);
  const group = groupOf(state, id);
  const hidden = Boolean(group && group.active !== id);
  // A frame in a stack has no window of its own: the stack's is on its container. The top frame leads it.
  const stack = stackOf(state, id);
  const stacked = Boolean(stack);
  const isTop = stacked && stack.top === host;
  const rect = state.floating[host] || null;
  const floating = Boolean(rect) && !stacked;
  // The default is a fallback for fixed frames, stacks and legacy workspaces.
  const height = narrow ? (state.heights[host] ?? null) : frameHeight(state, id);
  const folded = isFolded(state, id);
  // The column stacks from the top. Every open frame holds a height; the last open one stretches to the
  // dock's bottom and is the only filler, so a fold or a resize moves only what is below it.
  const column = columnOf(state, id);
  const isFiller = !floating && !stacked && fillerHost(state, column) === host;
  // A window shrunk to icons draws nothing but its strip; the panel pulled out of the strip is the same element, shown beside it.
  const iconic = iconicTop(state, id) != null;
  const pulledOut = iconic && flyout?.host === host;
  // The column this frame sits in: its own dock element (a floating or stacked frame is in the main one).
  const colEl = () => wrapRef.current?.closest('.dock') || dockRef.current;
  const roomy = roomStyle(state, id, dock.room, isFiller);
  const natural = Boolean(roomy && CONTENT_PANELS.includes(id));
  const sized = floating ? rect.h != null : !natural && (isFiller || height != null);
  const showHandle = !floating && !narrow && resize !== false && !isFiller && !folded && !hidden;
  const stackEl = () => wrapRef.current?.closest('.dock-stack') || null;

  const floatRect = floating ? rect : (stacked ? state.floating[stack.top] : null);
  const flyStyle = pulledOut && floatRect
    ? { left: flyout.left, top: flyout.top, width: floatRect.w, height: floating ? (rect.h ?? undefined) : undefined, maxHeight: Math.max(FLOAT_MIN_H, window.innerHeight - flyout.top - 8) }
    : null;
  const arrange = Boolean(dock.room && dock.room !== 'off');
  const pinned = arrange && state.heights[host] != null;
  const style = flyStyle || roomy || (floating
    ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h ?? undefined }
    : (isFiller && !pinned
      ? dock.room === 'none' && ['swatches', 'overlays'].includes(id) ? { flex: '1 1 248px', minHeight: DOCKED_MIN_H }
      : { flex: '1 1 0', minHeight: id === 'layers' ? undefined : id === 'advanced' && dock.room === 'part' ? '26px' : DOCKED_MIN_H }
      : (height != null ? { flex: `0 0 ${narrow ? `${height}px` : frameBasis(state, id)}`, '--dock-full-h': narrow || state.heights[host] != null ? undefined : `${height}px` } : undefined)));

  // The panel's slot among the docked ones, for the insertion line and release.
  const dropAt = (clientY, others) => insertionIndex(clientY, others.map(el => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; }));

  const onPointerDown = event => {
    if (narrow || event.button !== 0 || !event.isPrimary) return;
    const wrap = wrapRef.current;
    const bar = event.target.closest?.('.pnl-bar');
    // A tab is a button, but it starts a drag all the same: of that one panel.
    const tabEl = event.target.closest?.('[data-dock-tab]');
    if (!wrap || !bar || !wrap.contains(bar) || (!tabEl && event.target.closest(NO_DRAG))) return;
    const dragId = tabEl?.dataset.dockTab || id;
    const tabDrag = Boolean(tabEl && group && group.tabs.includes(dragId));
    const canJoin = isGroupable(dragId) && (tabDrag || !group);
    const dragTitle = titles?.[dragId] || title;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const box = wrap.getBoundingClientRect();
    // A frame already floating follows the pointer, and so does a stack when its top frame is dragged;
    // a tab pulled out of one, or any other frame of a stack, is a ghost like any docked panel.
    const wasFloating = (floating || isTop) && !tabDrag;
    const moveEl = wasFloating && isTop ? stackEl() : wrap;
    const moveBox = moveEl.getBoundingClientRect();
    const grab = { x: startX - (wasFloating ? moveBox.left : box.left), y: startY - (wasFloating ? moveBox.top : box.top) };
    const origin = rect;
    // What is dragged cannot be dropped on itself: its own frame, or every frame of the stack it leads.
    const ownHosts = isTop && !tabDrag ? stack.hosts : [host];
    let dragging = false;
    let target = null; // { inDock, index, noChange }

    // The edge of a floating frame under the pointer: a drop there stacks the dragged frame above or below it,
    // in the same window. The band reaches a little outside the frame so it is easy to hit.
    const bandAt = (x, y) => {
      for (const el of document.querySelectorAll('[data-dock-panel]:is([data-floating], [data-stacked]):not([data-tab-hidden]):not([data-iconic]:not([data-flyout]))')) {
        const panelId = el.dataset.dockPanel;
        const frame = hostOf(stateRef.current, panelId);
        if (ownHosts.includes(frame) && !tabDrag) continue;
        const rectEl = el.getBoundingClientRect();
        if (x < rectEl.left || x > rectEl.right) continue;
        const reach = Math.min(BAND_IN, rectEl.height / 3);
        if (y >= rectEl.top - BAND_OUT && y <= rectEl.top + reach) return { id: panelId, where: 'above', box: rectEl };
        if (y >= rectEl.bottom - reach && y <= rectEl.bottom + BAND_OUT) return { id: panelId, where: 'below', box: rectEl };
      }
      return null;
    };
    // The bar of another groupable panel under the pointer: a drop there makes one frame.
    const barAt = (x, y) => {
      const inside = box => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      for (const el of document.querySelectorAll('[data-dock-panel][data-groupable]:not([data-tab-hidden])')) {
        const bar = el.querySelector('.pnl-bar');
        if (!bar || !inside(bar.getBoundingClientRect())) continue;
        const panelId = el.dataset.dockPanel;
        return { own: frameIds(stateRef.current, panelId).includes(dragId), id: panelId, box: bar.getBoundingClientRect() };
      }
      return null;
    };

    const aim = (x, y) => {
      const mainEl = dockRef.current;
      const mainBox = mainEl.getBoundingClientRect();
      const secondEl = dock.secondRef.current;
      const secondBox = secondEl?.parentElement?.getBoundingClientRect();
      const inside = (box, pad = 0) => box && x >= box.left - pad && x <= box.right + pad && y >= box.top && y <= box.bottom;
      // The column the pointer is over: the second one when it is on screen and under the pointer.
      const column = secondEl && inside(secondBox) ? 'second' : 'main';
      const colEl = column === 'second' ? secondEl : mainEl;
      const dockBox = colEl.getBoundingClientRect();
      const band = bandAt(x, y);
      if (band) return { inDock: true, stack: { id: band.id, where: band.where, left: band.box.left, width: band.box.width, top: (band.where === 'above' ? band.box.top : band.box.bottom) - 4 }, dockBox };
      const onBar = barAt(x, y);
      if (onBar && canJoin && !onBar.own) {
        return { inDock: true, join: { id: onBar.id, left: onBar.box.left, top: onBar.box.top, width: onBar.box.width, height: onBar.box.height }, dockBox };
      }
      // A tab dropped back on its own frame's bar stays where it is.
      if (onBar?.own && tabDrag) return { inDock: true, noChange: true, dockBox };
      // A strip along the main column's left edge, with no second column yet, starts one with this panel.
      if (!secondEl && !dock.compact && x >= mainBox.left - EDGE_OUT && x <= mainBox.left + EDGE_IN && y >= mainBox.top && y <= mainBox.bottom) {
        return { inDock: true, column: 'second', newColumn: true, index: 0, dockBox: mainBox, band: { left: mainBox.left - 3, top: mainBox.top, width: 6, height: mainBox.height } };
      }
      const inDock = inside(dockBox, 24) && y >= dockBox.top;
      if (!inDock) return { inDock: false, dockBox };
      // A tab pulled out leaves its frame in place, so the frame counts among the others.
      const others = [...colEl.querySelectorAll('[data-dock-panel]:not([data-floating]):not([data-stacked]):not([data-tab-hidden])')].filter(el => tabDrag || el !== wrap);
      const index = dropAt(y, others);
      const sameColumn = columnOf(stateRef.current, dragId) === column && !isFloatingFrame(stateRef.current, dragId);
      const currentIndex = wasFloating || tabDrag || !sameColumn ? -1 : columnHosts(stateRef.current, host).indexOf(host);
      const noChange = !wasFloating && !tabDrag && index === currentIndex;
      let lineTop = null;
      // Frames sit a gap apart; the line goes in the middle of that gap.
      const halfGap = (parseFloat(window.getComputedStyle(colEl).rowGap) || 0) / 2;
      if (others.length) lineTop = index < others.length ? others[index].getBoundingClientRect().top - halfGap : others[others.length - 1].getBoundingClientRect().bottom + halfGap;
      else lineTop = dockBox.top;
      return { inDock: true, column, index, noChange, dockBox, line: noChange ? null : { left: dockBox.left, width: dockBox.width, top: lineTop } };
    };

    const finish = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('keydown', key, true);
      if (!dragging) return;
      delete wrap.dataset.dragging;
      document.body.classList.remove('is-dock-dragging');
      overlay.set(null);
      try { bar.releasePointerCapture(pointerId); } catch { /* Already released. */ }
      suppressClick.current = true;
      lastDragEnd.current = Date.now();
      setTimeout(() => { suppressClick.current = false; }, 60);
    };
    const restore = () => {
      if (wasFloating && origin) { moveEl.style.left = `${origin.x}px`; moveEl.style.top = `${origin.y}px`; }
    };
    function move(ev) {
      if (ev.pointerId !== pointerId) return;
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_START_PX) return;
        dragging = true;
        wrap.dataset.dragging = 'true';
        document.body.classList.add('is-dock-dragging');
        try { bar.setPointerCapture(pointerId); } catch { /* The pointer is already gone. */ }
      }
      ev.preventDefault();
      target = aim(ev.clientX, ev.clientY);
      if (wasFloating) {
        moveEl.style.left = `${ev.clientX - grab.x}px`;
        moveEl.style.top = `${ev.clientY - grab.y}px`;
      }
      overlay.set({
        title: dragTitle,
        line: target.line || null,
        join: target.join || null,
        stack: target.stack || null,
        column: target.band || null,
        ghost: wasFloating ? null : { x: ev.clientX - grab.x, y: ev.clientY - grab.y, w: Math.min(box.width, GHOST_MAX_W) },
      });
    }
    function up(ev) {
      if (ev.pointerId !== pointerId) return;
      const wasDragging = dragging;
      const landing = wasDragging ? aim(ev.clientX, ev.clientY) : null;
      finish();
      if (!wasDragging) return;
      if (landing.inDock) {
        if (landing.stack) commit(current => stackFrame(tabDrag ? takeOut(current, dragId) : current, dragId, landing.stack.id, landing.stack.where));
        else if (landing.join) commit(current => joinGroup(current, dragId, landing.join.id));
        else if (landing.noChange) restore();
        else if (tabDrag) commit(current => moveDocked(takeOut(current, dragId), dragId, landing.index, landing.column));
        else commit(current => moveDocked(current, id, landing.index, landing.column));
        return;
      }
      const x = ev.clientX - grab.x;
      const y = ev.clientY - grab.y;
      commit(current => clampFloating(floatPanel(tabDrag ? takeOut(current, dragId) : current, dragId, wasFloating
        ? { x, y, w: origin.w, h: origin.h }
        : { x, y, w: landing.dockBox.width, h: dragId === 'layers' ? FLOAT_LAYERS_H : null }), viewport()));
    }
    function cancel(ev) {
      if (ev.pointerId !== pointerId) return;
      finish();
      restore();
    }
    function key(ev) {
      if (ev.key !== 'Escape' || !dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish();
      restore();
    }
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('keydown', key, true);
  };

  // Resizing a docked frame with the divider on its bottom edge. The divider trades space between the
  // frame and the open one below it, so no other frame's bar moves. When the one below is the filler it
  // simply gives up the room. The live sizes are written straight to the elements; the state takes them
  // when the drag ends.
  const resizeBounds = () => {
    const dockHeight = stacked ? window.innerHeight : (colEl()?.getBoundingClientRect().height || 600);
    return { min: DOCKED_MIN_H, max: Math.max(DOCKED_MIN_H, dockHeight - 120) };
  };
  const applyHeight = (el, px) => {
    el.style.flex = `0 0 ${px}px`;
    el.style.maxHeight = '';
    el.dataset.sized = 'true';
    delete el.dataset.natural;
  };
  // Who is on each side of the divider right now, and how tall each is.
  const dividerSides = () => {
    // Resting panels fold without writing the workspace. Resize the next
    // visible frame rather than a temporarily closed one.
    const current = dock.shownRef.current;
    const below = neighbourBelow(current, id);
    const belowEl = below ? colEl()?.querySelector(`[data-frame="${below}"]:not([data-tab-hidden])`) : null;
    return {
      below, belowEl, belowIsFiller: !arrange && below != null && below === fillerHost(current, columnOf(current, id)),
      above: wrapRef.current.getBoundingClientRect().height,
      // A frame in a stack grows its own window; nothing below it gives way.
      room: belowEl ? belowEl.getBoundingClientRect().height : (stacked ? 10000 : 0),
    };
  };
  const dividerDelta = (sides, delta) => clampDivider({ above: sides.above, below: sides.room, delta, min: resizeBounds().min, max: resizeBounds().max });
  const commitDivider = (sides, delta) => {
    if (!delta) return;
    commit(current => {
      const grown = setHeight(current, id, sides.above + delta);
      return sides.below && !sides.belowIsFiller ? setHeight(grown, sides.below, sides.room - delta) : grown;
    });
  };
  const handleDown = event => {
    if (event.button !== 0) return;
    const wrap = wrapRef.current;
    const handle = event.currentTarget;
    const startY = event.clientY;
    const sides = dividerSides();
    // Live measurements are temporary. Restore the previous sizing mode on
    // cancellation and when the pointer travels back to its starting point.
    const saved = [wrap, !sides.belowIsFiller && sides.belowEl].filter(Boolean).map(el => ({
      el, flex: el.style.flex, maxHeight: el.style.maxHeight, sized: el.hasAttribute('data-sized'), natural: el.hasAttribute('data-natural'),
    }));
    let latest = 0;
    try { handle.setPointerCapture(event.pointerId); } catch { /* The pointer is already gone. */ }
    handle.dataset.active = 'true';
    document.body.classList.add('is-dock-resizing');
    const move = ev => {
      latest = dividerDelta(sides, ev.clientY - startY);
      applyHeight(wrap, sides.above + latest);
      if (sides.belowEl && !sides.belowIsFiller) applyHeight(sides.belowEl, sides.room - latest);
    };
    const done = ev => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
      delete handle.dataset.active;
      document.body.classList.remove('is-dock-resizing');
      try { handle.releasePointerCapture(ev.pointerId); } catch { /* Already released. */ }
      if (!latest || ev.type === 'pointercancel') {
        for (const { el, flex, maxHeight, sized, natural } of saved) {
          el.style.flex = flex;
          el.style.maxHeight = maxHeight;
          if (!sized) delete el.dataset.sized;
          if (natural) el.dataset.natural = 'true';
        }
        return;
      }
      commitDivider(sides, latest);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  };
  const handleKey = event => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const sides = dividerSides();
    commitDivider(sides, dividerDelta(sides, event.key === 'ArrowDown' ? KEY_STEP : -KEY_STEP));
  };
  // Back to the frame's default height; the frame below gives or takes the difference like a drag would.
  const handleReset = () => {
    // An automatic frame has no numeric default to subtract from a neighbour.
    if (dock.room && dock.room !== 'off' && !stacked) {
      commit(current => setHeight(current, id, null));
      return;
    }
    const sides = dividerSides();
    const base = frameHeight(setHeight(stateRef.current, id, null), id);
    if (base == null) { commit(current => setHeight(current, id, null)); return; }
    const delta = dividerDelta(sides, base - sides.above);
    commit(current => {
      const cleared = setHeight(current, id, null);
      return sides.below && !sides.belowIsFiller ? setHeight(cleared, sides.below, sides.room - delta) : cleared;
    });
  };

  const cornerDown = event => {
    if (event.button !== 0) return;
    const wrap = wrapRef.current;
    const corner = event.currentTarget;
    const box = wrap.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    let w = box.width;
    let h = box.height;
    try { corner.setPointerCapture(event.pointerId); } catch { /* The pointer is already gone. */ }
    const move = ev => {
      w = Math.min(FLOAT_MAX_W, Math.max(FLOAT_MIN_W, box.width + ev.clientX - startX));
      h = Math.min(window.innerHeight - box.top - 4, Math.max(FLOAT_MIN_H, box.height + ev.clientY - startY));
      wrap.style.width = `${w}px`;
      wrap.style.height = `${h}px`;
    };
    const done = ev => {
      corner.removeEventListener('pointermove', move);
      corner.removeEventListener('pointerup', done);
      corner.removeEventListener('pointercancel', done);
      try { corner.releasePointerCapture(ev.pointerId); } catch { /* Already released. */ }
      commit(current => floatPanel(current, id, { x: box.left, y: box.top, w, h }));
    };
    corner.addEventListener('pointermove', move);
    corner.addEventListener('pointerup', done);
    corner.addEventListener('pointercancel', done);
  };
  const cornerKey = event => {
    const arrows = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] };
    const step = arrows[event.key];
    if (!step || !rect) return;
    event.preventDefault();
    const box = wrapRef.current.getBoundingClientRect();
    commit(current => clampFloating(floatPanel(current, id, { x: rect.x, y: rect.y, w: box.width + step[0], h: box.height + step[1] }), viewport()));
  };

  // A drag ends in a click on the bar; that click must not fold the panel.
  const swallowClick = event => {
    if (!suppressClick.current) return;
    event.stopPropagation();
    event.preventDefault();
  };
  // A double-click on the bar folds the panel once. One that comes right after a drag is not a fold.
  const lastDragEnd = useRef(0);
  const swallowDouble = event => {
    if (Date.now() - lastDragEnd.current < 450) { event.stopPropagation(); event.preventDefault(); }
  };
  // A double-click anywhere in the frame's bar folds the whole frame, once: on empty bar, the title, a
  // dock tab or Pattern's own tabs, but never on a button, a field or the resize handle. A click on a
  // Pattern tab opens a folded panel, so the fold seen when the double-click began is what flips.
  const pressed = useRef({ at: 0, folded: false });
  const notePress = event => {
    if (event.detail === 1) pressed.current = { at: Date.now(), folded: isFolded(dock.shownRef.current, id) };
  };
  const foldOnDouble = event => {
    const target = event.target;
    const bar = target.closest?.('.pnl-bar');
    if (hidden || !bar || !wrapRef.current?.contains(bar)) return;
    if (!target.closest(FOLD_TAB) && target.closest(NO_FOLD)) return;
    const press = pressed.current;
    const was = Date.now() - press.at < DOUBLE_CLICK_MS ? press.folded : isFolded(dock.shownRef.current, id);
    pressed.current = { at: 0, folded: false };
    measureBeforeFold();
    dock.fold(id, !was);
  };

  // A panel that was left sized beyond what the dock can now hold gives way. Checked when its own size or place changes and
  // when the window does, not on every draw: Layout draws about 30 times a second while lights play, and this measures the page.
  useLayoutEffect(() => {
    if (hidden || floating || isFiller || folded || height == null || (arrange && !pinned && !stacked)) return undefined;
    const check = () => {
      const { max } = resizeBounds();
      if (height > max) commit(current => setHeight(current, id, max));
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [hidden, floating, stacked, isFiller, folded, height, column, arrange, pinned]); // eslint-disable-line react-hooks/exhaustive-deps

  // Folding and unfolding glide in height. The panel's own content comes and goes with its fold, so when the fold
  // state changes in a render the height the frame had before is compared with the height it has now, and the frame
  // is held at the old one and let go to the new (docked or floating; the frames below follow because they sit below).
  // A frame whose size changes because another folded (the one that now stretches to the bottom) glides too.
  const styleRef = useRef(style);
  styleRef.current = style;
  const glide = useRef({ epoch: null, seen: 0, timer: 0, running: false });
  // A click can precede the first ResizeObserver delivery, and a second
  // click can reverse a fold before it has finished. Read the live height.
  const measureBeforeFold = useCallback(() => {
    const wrap = wrapRef.current;
    if (wrap) glide.current.seen = wrap.getBoundingClientRect().height;
  }, []);
  const clearGlide = wrap => {
    const g = glide.current;
    window.clearTimeout(g.timer);
    g.running = false;
    // Back to what React set last (a docked frame's flex, a floating one's height), not to nothing, and not to
    // what it was when the glide began: picking a part changes the sizes while the panels are still opening.
    const drawn = styleRef.current || {};
    if (g.held) HOLD_PROPS.forEach(prop => {
      const value = drawn[prop.replace(/-(\w)/g, (_, letter) => letter.toUpperCase())];
      if (value == null) wrap.style.removeProperty(prop); else wrap.style.setProperty(prop, typeof value === 'number' ? `${value}px` : value);
    });
    g.held = false;
    delete wrap.dataset.gliding;
  };
  // Resting panels can rebuild the same fold map during a render. Only a
  // change to the folded hosts should interrupt a running transition.
  const foldKey = Object.keys(state.folded).sort().join(',');
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const g = glide.current;
    if (!wrap) return;
    const epoch = foldKey;
    // Where the frame was before this render: what it showed, even part way through a glide.
    const before = g.running ? wrap.getBoundingClientRect().height : g.seen;
    if (g.running) clearGlide(wrap);
    const now = wrap.getBoundingClientRect().height;
    const changed = g.epoch !== null && g.epoch !== epoch;
    g.epoch = epoch;
    g.seen = now;
    if (hidden || !changed || !before || !now || Math.abs(before - now) < 4) return;
    const ms = quietMs();
    if (!ms) return;
    g.held = true;
    wrap.dataset.gliding = 'true';
    wrap.style.transition = 'none';
    const hold = (prop, value) => wrap.style.setProperty(prop, value, 'important');
    hold('flex', 'none'); hold('min-height', '0'); hold('max-height', 'none'); hold('overflow', 'hidden'); hold('height', `${before}px`);
    wrap.getBoundingClientRect();
    wrap.style.transition = `height ${ms}ms var(--ease-out, ease-out)`;
    hold('height', `${now}px`);
    g.running = true;
    g.timer = window.setTimeout(() => clearGlide(wrap), ms + 60);
  }, [foldKey, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(glide.current.timer), []);
  // What the frame shows is what it was left at when the next render starts, so keep it current between renders.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => { if (!glide.current.running) glide.current.seen = wrap.getBoundingClientRect().height; });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const tabs = group ? group.tabs : [id];
  const panelValue = useMemo(() => ({ id, title, floating, stacked, wrapRef, measureBeforeFold, host, tabs, active: group ? group.active : id, grouped: Boolean(group), hidden, iconic }),
    [id, title, floating, stacked, measureBeforeFold, host, group?.tabs, group?.active, hidden, iconic]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PanelContext.Provider value={panelValue}>
      <div ref={wrapRef} className="dock-panel" data-dock-panel={id} data-testid={`dock-panel-${id}`}
           data-floating={floating ? 'true' : undefined} data-stacked={stacked ? 'true' : undefined} data-stack-top={isTop ? 'true' : undefined} data-tab-hidden={hidden ? 'true' : undefined}
           data-groupable={isGroupable(id) ? 'true' : undefined} data-sized={sized ? 'true' : undefined} data-room={roomy ? dock.room : undefined} data-natural={natural ? 'true' : undefined}
           data-frame={host} data-folded={folded ? 'true' : undefined} data-filler={isFiller && !pinned ? 'true' : undefined}
           data-iconic={iconic ? 'true' : undefined} data-flyout={pulledOut ? 'true' : undefined} data-column={column === 'second' ? 'second' : undefined}
           style={style} onPointerDown={onPointerDown} onMouseDownCapture={notePress} onClickCapture={swallowClick}
           onDoubleClickCapture={swallowDouble} onDoubleClick={foldOnDouble}>
        {children}
        {showHandle && <div className="dock-resize" data-testid={`dock-resize-${id}`} role="separator" aria-orientation="horizontal" tabIndex={0}
                            aria-label={`Resize the ${title} panel`} title="Drag to resize. Double-click to reset."
                            onPointerDown={handleDown} onKeyDown={handleKey}
                            onDoubleClick={handleReset}><span aria-hidden="true"/></div>}
        {floating && !folded && <div className="dock-corner" data-testid={`dock-corner-${id}`} role="separator" tabIndex={0} aria-label={`Resize the floating ${title} panel`}
                          title="Drag to resize" onPointerDown={cornerDown} onKeyDown={cornerKey}/>}
      </div>
    </PanelContext.Provider>
  );
}

// The panel-menu button at the end of a title bar: take the panel out of its group, float or dock it, close it,
// or reset the dock. `extra` is the panel's own items, [{ key, label, run, current }], shown after the dock's own.
// Reordering is by dragging only. Outside a DockPanel it draws nothing.
export function DockBarTools({ extra = null }) {
  const panel = useContext(PanelContext);
  const dock = useContext(DockContext);
  const [menu, setMenu] = useState(null); // { left, top } while open
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const typeAhead = useRef({});
  const close = useCallback((refocus = false) => {
    setMenu(null);
    if (refocus) buttonRef.current?.focus();
  }, []);

  // Near the bottom of the window there is no room below the button, so the menu opens above it.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!menu || !list || menu.top + list.offsetHeight <= window.innerHeight - 8) return;
    const top = Math.max(8, buttonRef.current.getBoundingClientRect().top - 2 - list.offsetHeight);
    if (top !== menu.top) setMenu({ left: menu.left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return undefined;
    const onDown = event => {
      if (listRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    listRef.current?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [menu, close]);

  if (!panel || !dock) return null;
  const { id, title, floating, stacked, wrapRef, iconic } = panel;
  const { state, commit, dockRef, narrow } = dock;
  
  const open = () => {
    const box = buttonRef.current.getBoundingClientRect();
    setMenu({ left: Math.max(4, Math.min(box.right - 170, window.innerWidth - 178)), top: box.bottom + 2 });
  };
  const items = [];
  if (panel.grouped) items.push({ key: 'ungroup', label: 'Take out of group', run: () => commit(current => takeOut(current, id)) });
  if (!narrow) {
    items.push(floating || stacked
      ? { key: 'dock', label: 'Dock panel', run: () => commit(current => moveDocked(current, id, dockedOrder(current).length)) }
      : { key: 'float', label: 'Float panel', run: () => {
        const box = wrapRef.current.getBoundingClientRect();
        const dockBox = (wrapRef.current.closest('.dock') || dockRef.current).getBoundingClientRect();
        const left = box.left - dockBox.width - 12;
        const x = left >= 8 ? left : box.right + 12;
        commit(current => clampFloating(floatPanel(current, id, { x, y: Math.max(8, box.top), w: dockBox.width, h: id === 'layers' ? FLOAT_LAYERS_H : null }), viewport()));
      } });
  }
  if (!narrow && (floating || stacked)) {
    items.push({ key: 'iconize', label: iconic ? 'Expand' : 'Shrink to icons', run: () => commit(current => setIconic(current, id, !iconic)) });
  }
  if (extra?.length) items.push(...extra);
  if (dock.room && dock.room !== 'off' && !floating && !stacked && ROOM_PANELS.includes(id)) {
    const kept = state.heights[hostOf(state, id)] != null;
    items.push(kept
      ? { key: 'give', label: 'Let it make room', run: () => commit(current => setHeight(current, id, null)) }
      : { key: 'keep', label: 'Keep this height', run: () => { const h = wrapRef.current.getBoundingClientRect().height; commit(current => setHeight(current, id, h)); } });
  }
  items.push({ key: 'close', label: 'Close panel', run: () => commit(current => closePanel(current, id)) });
  items.push({ key: 'reset', label: 'Reset all panels', run: () => commit(resetDock()) });

  const onKeyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    handleMenuKey(event, listRef.current, typeAhead.current);
  };

  return (
    <>
      {!narrow && (floating || stacked) && (
        <button type="button" className="dock-shrink-btn" data-testid={`dock-shrink-${id}`} aria-label={iconic ? `Expand the ${title} panel` : `Shrink the ${title} panel to icons`}
                title={iconic ? 'Expand' : 'Shrink to icons'} onClick={() => commit(current => setIconic(current, id, !iconic))}
                onDoubleClick={event => event.stopPropagation()}>{iconic ? ExpandGlyph : ShrinkGlyph}</button>
      )}
      <button ref={buttonRef} type="button" className="dock-menu-btn" data-testid={`dock-menu-${id}`} aria-haspopup="menu" aria-expanded={menu ? 'true' : 'false'}
              aria-label={`${title} panel menu`} title="Panel menu"
              onClick={() => (menu ? close() : open())} onDoubleClick={event => event.stopPropagation()}>{MenuGlyph}</button>
      {menu && (
        <div ref={listRef} className="arr-menu dock-menu" role="menu" aria-label={`${title} panel`} data-testid={`dock-menu-list-${id}`}
             style={{ left: menu.left, top: menu.top }} onKeyDown={onKeyDown}>
          {items.map(item => (
            <button key={item.key} type="button" role="menuitem" className="arr-item" data-testid={`dock-menu-${item.key}-${id}`}
                    aria-disabled={item.disabled || undefined} aria-current={item.current ? 'true' : undefined} tabIndex={-1}
                    onClick={() => { if (item.disabled) return; close(true); item.run(); }}>{item.label}</button>
          ))}
        </div>
      )}
    </>
  );
}
