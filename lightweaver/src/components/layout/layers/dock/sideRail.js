// The collapsed side panel as plain data: which icons the rail shows, and where
// a panel pulled out beside it goes. No React here; SideRail.jsx draws it.
import { frameHeight, isClosed, isFloatingFrame, shownIn } from './panelDock.js';

export const RAIL_W = 40;
export const FLYOUT_MARGIN = 8;
export const FLYOUT_MIN_W = 220;
// A tall flyout never starts so low that less than this is left to read.
export const FLYOUT_TALL_MIN_H = 280;
const FALLBACK_W = 1280;
const FALLBACK_H = 800;
export const SIDE_COLLAPSED_KEY = 'lw_layout_side_collapsed_v1';

export const RAIL_TITLES = { wiring: 'Wiring', layers: 'Layers', comps: 'Arrangements', swatches: 'Swatches', overlays: 'Overlays', motion: 'Adjust', advanced: 'Advanced', properties: 'Properties' };
// Layers and Wiring use the height there is; the others keep their docked height.
const TALL = new Set(['layers', 'wiring']);
export const isTall = id => TALL.has(id);

// Wiring has one icon. Arrange has the docked panels in the dock's order; a
// panel the owner has floated (alone or in a stack) or closed has no icon.
export function railItems(mode, dock) {
  if (mode === 'wiring') return [{ id: 'wiring', title: RAIL_TITLES.wiring }];
  const order = Array.isArray(dock?.order) ? dock.order : [];
  // A panel in a group keeps its own icon; it floats with its frame.
  return order.filter(id => RAIL_TITLES[id] && id !== 'wiring' && !isClosed(dock, id) && !isFloatingFrame(dock, id)).map(id => ({ id, title: RAIL_TITLES[id] }));
}

// What is pulled out: the chosen one only while the rail still has it.
export function openFlyout(items, id) {
  return items.some(item => item.id === id) ? id : null;
}

export function dockedHeight(dock, id) {
  return dock ? frameHeight(dock, id) : null;
}

// The panel a pulled-out one really shows: its frame's active tab. Another tab
// chosen inside the flyout moves the flyout to that panel.
export function flyoutPanel(dock, id) {
  return id && dock ? shownIn(dock, id) : id;
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// The flyout's box. Its right edge touches the rail (railLeft); its top lines up
// with the icon where that fits, and it never leaves the viewport.
// { left, top, width, height, maxHeight }; height is null for "as tall as the content, up to maxHeight".
export function flyoutRect({ id, iconTop, railLeft, railRight = null, viewport, width = 320, dock = null }) {
  const vw = Number.isFinite(viewport?.width) ? viewport.width : FALLBACK_W;
  const vh = Number.isFinite(viewport?.height) ? viewport.height : FALLBACK_H;
  // The panels can stand on the left; then it opens on the rail's other side. `railRight` is given only there.
  const room = Math.max(FLYOUT_MIN_W, (railRight == null ? railLeft : vw - railRight) - FLYOUT_MARGIN);
  const w = Math.round(clamp(width, FLYOUT_MIN_W, Math.min(room, vw)));
  const wanted = isTall(id) ? null : dockedHeight(dock, id);
  const least = Math.min(wanted ?? FLYOUT_TALL_MIN_H, vh - FLYOUT_MARGIN * 2);
  const top = Math.round(clamp(iconTop, FLYOUT_MARGIN, Math.max(FLYOUT_MARGIN, vh - FLYOUT_MARGIN - least)));
  const maxHeight = Math.max(0, vh - FLYOUT_MARGIN - top);
  return {
    left: Math.round(railRight ?? railLeft - w), top, width: w,
    height: wanted == null ? null : Math.min(wanted, maxHeight), maxHeight,
  };
}

export function readCollapsed(storage) {
  try { return storage.getItem(SIDE_COLLAPSED_KEY) === '1'; } catch { return false; }
}
export function writeCollapsed(storage, collapsed) {
  try { collapsed ? storage.setItem(SIDE_COLLAPSED_KEY, '1') : storage.removeItem(SIDE_COLLAPSED_KEY); } catch { /* Kept for this visit. */ }
}

// A pointer down closes the flyout only when it starts on the canvas, outside the
// flyout and the rail. `inside` and `onCanvas` are the answers about the target.
export function closesFlyout({ inside, onCanvas }) {
  return Boolean(onCanvas) && !inside;
}
