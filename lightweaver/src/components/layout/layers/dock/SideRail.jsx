import { useCallback, useEffect, useMemo, useState } from 'react';
import './side-rail.css';
import { DOCK_EVENT, activateDockTab, readDock } from './panelDock.js';
import {
  RAIL_W, closesFlyout, flyoutPanel, flyoutRect, openFlyout, railItems, readCollapsed, writeCollapsed,
} from './sideRail.js';
import { readSideLeft } from '../../../../lib/timelineWide.js';

// The Layout side panel collapsed to a strip of icons, like Illustrator's
// "collapse to icons". The panels stay mounted; a pulled-out one is the same
// element shown beside the strip (CSS on the .la[data-fly] attribute).

const svg = children => <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">{children}</svg>;
export const ICONS = {
  layers: svg(<><path d="M8 2.500l5.500 3L8 8.500l-5.500-3z"/><path d="M2.500 8.500L8 11.500l5.500-3"/><path d="M2.500 11L8 14l5.500-3"/></>),
  comps: svg(<><rect x="2.500" y="5" width="8" height="8" rx="1.500"/><path d="M5.500 5V4a1.500 1.500 0 0 1 1.500-1.500h5A1.500 1.500 0 0 1 13.500 4v5A1.500 1.500 0 0 1 12 10.500h-1.500"/></>),
  swatches: svg(<><rect x="2.500" y="2.500" width="4.500" height="4.500" rx="1"/><rect x="9" y="2.500" width="4.500" height="4.500" rx="1"/><rect x="2.500" y="9" width="4.500" height="4.500" rx="1"/><path d="M9 11.500c1-1.500 2-1.500 2.250 0s1.500 1.500 2.250 0"/></>),
  overlays: svg(<><rect x="2.500" y="2.500" width="7.500" height="7.500" rx="1.500"/><rect x="6" y="6" width="7.500" height="7.500" rx="1.500"/></>),
  motion: svg(<><path d="M2 9.500c1.500-4.500 3-4.500 4.500 0s3 4.500 4.500 0"/><path d="M11 4.500h2.500M12.250 3.250v2.500"/><path d="M2.500 13h11"/></>),
  properties: svg(<><rect x="2.500" y="2.500" width="11" height="11" rx="1.500"/><path d="M5 6h6M5 8.500h6M5 11h3.500"/></>),
  advanced: svg(<><path d="M2.500 4.500h11M2.500 8h11M2.500 11.500h11"/><circle cx="5.500" cy="4.500" r="1.500"/><circle cx="10.500" cy="8" r="1.500"/><circle cx="6.500" cy="11.500" r="1.500"/></>),
  wiring: svg(<><path d="M2 5h3.500v6H9V5h5"/><circle cx="2" cy="5" r="0.500"/><circle cx="14" cy="5" r="0.500"/></>),
  arrange: svg(<><rect x="2.500" y="2.500" width="4.500" height="4.500" rx="1"/><rect x="9" y="2.500" width="4.500" height="4.500" rx="1"/><rect x="2.500" y="9" width="4.500" height="4.500" rx="1"/><rect x="9" y="9" width="4.500" height="4.500" rx="1"/></>),
  modeWiring: svg(<><path d="M2 12l3-6 3 4 2-5 4 7"/><circle cx="2" cy="12" r="0.500"/><circle cx="14" cy="12" r="0.500"/></>),
  collapse: svg(<><path d="M3.500 4l4 4-4 4"/><path d="M8.500 4l4 4-4 4"/></>),
  expand: svg(<><path d="M12.500 4l-4 4 4 4"/><path d="M7.500 4l-4 4 4 4"/></>),
};

export function SideCollapseButton({ collapsed, onToggle }) {
  return (
    <button type="button" className="side-collapse" data-testid="layout-side-collapse" aria-expanded={!collapsed}
            title={collapsed ? 'Expand panels' : 'Collapse panels to icons'} aria-label={collapsed ? 'Expand panels' : 'Collapse panels to icons'}
            onClick={onToggle}>{collapsed ? ICONS.expand : ICONS.collapse}</button>
  );
}

function useDockSnapshot() {
  const [dock, setDock] = useState(readDock);
  useEffect(() => {
    const again = () => setDock(readDock());
    again();
    window.addEventListener(DOCK_EVENT, again);
    window.addEventListener('storage', again);
    return () => { window.removeEventListener(DOCK_EVENT, again); window.removeEventListener('storage', again); };
  }, []);
  return dock;
}

// Everything the Layout screen needs from the rail: whether it is on, the
// attributes for the .la root, and the rail itself.
export function useSideRail({ available, mode, sideWidth, onMode }) {
  const [collapsed, setCollapsedState] = useState(() => readCollapsed(window.localStorage));
  const setCollapsed = useCallback(next => {
    setCollapsedState(next);
    writeCollapsed(window.localStorage, next);
  }, []);
  const on = Boolean(available && collapsed);
  const dock = useDockSnapshot();
  const items = useMemo(() => railItems(mode, dock), [mode, dock]);
  const [fly, setFly] = useState(null); // { id, rect }
  // A frame's flyout shows whichever of its tabs is shown, so choosing another tab inside it follows.
  const flyChosen = on && fly ? openFlyout(items, fly.id) : null;
  const flyId = flyChosen ? flyoutPanel(dock, flyChosen) : null;
  const flyRect = flyId ? fly.rect : null;

  const toggleFly = (id, button) => {
    if (flyId === id) { setFly(null); return; }
    activateDockTab(id);
    const rail = button.closest('.side-rail');
    const rect = flyoutRect({
      id, iconTop: button.getBoundingClientRect().top, railLeft: rail.getBoundingClientRect().left, railRight: readSideLeft() ? rail.getBoundingClientRect().right : null,
      viewport: { width: window.innerWidth, height: window.innerHeight }, width: sideWidth || 320, dock,
    });
    setFly({ id, rect });
  };

  // Anything out of step with the rail closes the flyout: another screen state, a resize.
  useEffect(() => { if (!flyId) return undefined; const close = () => setFly(null); window.addEventListener('resize', close); return () => window.removeEventListener('resize', close); }, [flyId]);
  // A folded panel pulled out shows its body: a bar alone is no use.
  useEffect(() => {
    if (!flyId) return;
    document.querySelector(`[data-dock-panel="${flyId}"] .pnl-fold[aria-expanded="false"]`)?.click();
  }, [flyId]);
  // Escape, or a pointer down on the canvas, puts it away. A pointer down that
  // starts inside the flyout (a swatch about to be dragged out of it) never does.
  useEffect(() => {
    if (!flyId) return undefined;
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) setFly(null); };
    const onDown = event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const panel = document.querySelector(flyId === 'wiring' ? '.lyr-shell' : `[data-dock-panel="${flyId}"]`);
      const inside = Boolean(panel?.contains(target) || target.closest('.side-rail'));
      const onCanvas = Boolean(target.closest('main.body'));
      if (closesFlyout({ inside, onCanvas })) setFly(null);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown, true); };
  }, [flyId]);

  const style = {};
  if (on) {
    style['--la-side-w'] = `${RAIL_W}px`;
    if (flyRect) {
      style['--fly-left'] = `${flyRect.left}px`;
      style['--fly-top'] = `${flyRect.top}px`;
      style['--fly-w'] = `${flyRect.width}px`;
      style['--fly-max-h'] = `${flyRect.maxHeight}px`;
      style['--fly-h'] = flyRect.height == null ? 'auto' : `${flyRect.height}px`;
    }
  }
  const rail = on ? (
    <nav className="side-rail" data-testid="side-rail" aria-label="Panels">
      <SideCollapseButton collapsed onToggle={() => { setFly(null); setCollapsed(false); }}/>
      <div className="side-rail-modes" role="group" aria-label="Wiring or Arrange">
        <button type="button" className="side-rail-btn" data-testid="side-rail-mode-wiring" aria-pressed={mode === 'wiring'}
                title="Wiring" aria-label="Wiring" onClick={() => { setFly(null); onMode('wiring'); }}>{ICONS.modeWiring}</button>
        <button type="button" className="side-rail-btn" data-testid="side-rail-mode-arrange" aria-pressed={mode === 'arrange'}
                title="Arrange" aria-label="Arrange" onClick={() => { setFly(null); onMode('arrange'); }}>{ICONS.arrange}</button>
      </div>
      <span className="side-rail-sep" aria-hidden="true"/>
      {items.map(item => (
        <button key={item.id} type="button" className="side-rail-btn" data-testid={`side-rail-${item.id}`} aria-pressed={flyId === item.id}
                title={item.title} aria-label={item.title} onClick={event => toggleFly(item.id, event.currentTarget)}>{ICONS[item.id]}</button>
      ))}
    </nav>
  ) : null;
  return { collapsed, setCollapsed, on, flyId, style, rail };
}
