// Where the Layout tools sit, like Illustrator's Tools panel: docked beside the
// canvas ('strip'), docked in the app's left bar under Play ('rail'), or
// floating at x, y ('float'). Saved per browser; the Window menu can set it
// with the window event TOOLS_PLACE_EVENT, detail { mode }.

export const TOOLS_PLACE_KEY = 'lw_layout_tools_place_v1';
export const TOOLS_PLACE_EVENT = 'lw:tools-place';
const MODES = ['strip', 'rail', 'float'];
// How near the canvas's left edge a drop docks the tools beside it.
export const DOCK_REACH = 56;

export function readToolsPlace() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(TOOLS_PLACE_KEY) || 'null');
    if (parsed && MODES.includes(parsed.mode)) return { mode: parsed.mode, x: Number(parsed.x) || 0, y: Number(parsed.y) || 0 };
  } catch { /* fall through */ }
  return { mode: 'strip', x: 0, y: 0 };
}

export function writeToolsPlace(place) {
  try { window.localStorage.setItem(TOOLS_PLACE_KEY, JSON.stringify(place)); } catch { /* this visit only */ }
}

const inside = (point, box) => Boolean(box) && point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;

// Where a drop at `point` puts the tools: on the left bar docks them there, at the
// canvas's left edge docks them beside it, anywhere else floats them at `at`.
export function toolsDropTarget(point, { rail, body, at }) {
  if (inside(point, rail)) return { mode: 'rail', x: 0, y: 0 };
  if (body && point.x >= body.left - DOCK_REACH && point.x <= body.left + DOCK_REACH && point.y >= body.top && point.y <= body.bottom) {
    return { mode: 'strip', x: 0, y: 0 };
  }
  return { mode: 'float', x: Math.round(at?.x ?? point.x), y: Math.round(at?.y ?? point.y) };
}
