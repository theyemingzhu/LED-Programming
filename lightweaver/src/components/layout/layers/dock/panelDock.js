// The Layout side panel's dock, as plain data. Which panels exist, the order
// they sit in, which ones float over the canvas, any heights the owner set,
// which frames are folded, and which panels share one frame as tabs.
// No React here; PanelDock.jsx holds this in state and saves it.

// The column is stacked from the top: a folded or resized panel never moves the ones above it.
export const DOCK_IDS = ['layers', 'comps', 'patterns', 'advanced'];
// v4: folds live here too. A v3 arrangement (and the old per-panel fold keys) is read once and carried over.
export const DOCK_KEY = 'lw_layout_panel_dock_v4';
export const DOCK_KEY_V3 = 'lw_layout_panel_dock_v3';
// Where each panel kept its own fold before the dock held it. Strip and pin Advanced shared one key.
export const LEGACY_FOLD_KEYS = {
  layers: 'lw_layout_layers_panel_collapsed',
  comps: 'lw_layout_comps_collapsed',
  patterns: 'lw_layout_pattern_panel_collapsed',
  advanced: 'lw_layout_advanced_collapsed',
};
// Comps is only a tab row: it has no height of its own to trade.
export const NOT_RESIZABLE = ['comps'];
export const isResizable = id => DOCK_IDS.includes(id) && !NOT_RESIZABLE.includes(id);
// Layers is the space filler and Comps is only a tab row: neither joins a group nor hosts one.
export const NOT_GROUPABLE = ['layers', 'comps'];
export const isGroupable = id => DOCK_IDS.includes(id) && !NOT_GROUPABLE.includes(id);
// A docked panel keeps one height whatever it holds, and scrolls inside it.
// These are the heights before the owner drags one. Comps is only its tab row. Patterns fits Recent, two swatch rows, the name bar, Flow with its fields, Feel and Sound.
export const DOCKED_DEFAULT_H = { layers: 320, patterns: 288, advanced: 196 };

export const FLOAT_MIN_W = 220;
export const FLOAT_MAX_W = 560;
export const FLOAT_MIN_H = 80;
export const DOCKED_MIN_H = 60;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function defaultDock() {
  // groups: { [hostId]: { tabs: [hostId, ...], active } }. A panel is in at most one
  // group. The frame floats and is sized under its host's id; the other tabs stay
  // next to the host in `order`.
  // folded: { [hostId]: true }. A frame folds as one, so a tab group has one entry, under its host.
  return { order: [...DOCK_IDS], floating: {}, heights: {}, groups: {}, folded: {} };
}
export function resetDock() { return defaultDock(); }

function cleanRect(raw) {
  if (!raw || typeof raw !== 'object' || !finite(raw.x) || !finite(raw.y)) return null;
  const w = finite(raw.w) ? clamp(Math.round(raw.w), FLOAT_MIN_W, FLOAT_MAX_W) : 300;
  const h = finite(raw.h) ? Math.max(FLOAT_MIN_H, Math.round(raw.h)) : null;
  return { x: Math.round(raw.x), y: Math.round(raw.y), w, h };
}

// Anything read from storage is untrusted: unknown ids go, missing ones come
// back in their default place, numbers are clamped.
export function normaliseDock(raw) {
  const base = defaultDock();
  if (!raw || typeof raw !== 'object') return base;
  const seen = new Set();
  const order = [];
  if (Array.isArray(raw.order)) {
    for (const id of raw.order) {
      if (DOCK_IDS.includes(id) && !seen.has(id)) { seen.add(id); order.push(id); }
    }
  }
  DOCK_IDS.forEach((id, index) => {
    if (seen.has(id)) return;
    // Back in its default place: after the nearest earlier default panel that is present.
    let at = 0;
    for (let back = index - 1; back >= 0; back -= 1) {
      const found = order.indexOf(DOCK_IDS[back]);
      if (found >= 0) { at = found + 1; break; }
    }
    order.splice(at, 0, id);
    seen.add(id);
  });
  // Groups: only groupable, known, unclaimed panels; fewer than two is no group.
  const claimed = new Set();
  const rawGroups = raw.groups && typeof raw.groups === 'object' && !Array.isArray(raw.groups) ? raw.groups : {};
  const keys = Object.keys(rawGroups).filter(key => DOCK_IDS.includes(key)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const key of keys) {
    const entry = rawGroups[key];
    const list = Array.isArray(entry?.tabs) ? entry.tabs : [];
    const tabs = [];
    for (const id of list) {
      if (isGroupable(id) && !claimed.has(id) && !tabs.includes(id)) tabs.push(id);
    }
    if (tabs.length < 2) continue;
    tabs.forEach(id => claimed.add(id));
    base.groups[tabs[0]] = { tabs, active: tabs.includes(entry.active) ? entry.active : tabs[0] };
  }
  base.order = order;
  // The tabs of a frame sit right after their host, in tab order.
  for (const host of Object.keys(base.groups)) {
    const { tabs } = base.groups[host];
    const rest = base.order.filter(id => !tabs.includes(id));
    rest.splice(Math.min(base.order.indexOf(host), rest.length), 0, ...tabs);
    base.order = rest;
  }
  if (raw.floating && typeof raw.floating === 'object') {
    for (const id of DOCK_IDS) {
      if (hostOf(base, id) !== id) continue; // a tab floats with its host
      const rect = cleanRect(raw.floating[id]);
      if (rect) base.floating[id] = rect;
    }
  }
  if (raw.heights && typeof raw.heights === 'object') {
    for (const id of DOCK_IDS) {
      const value = raw.heights[id];
      if (finite(value) && value > 0) base.heights[id] = Math.max(DOCKED_MIN_H, Math.round(value));
    }
  }
  if (raw.folded && typeof raw.folded === 'object' && !Array.isArray(raw.folded)) {
    for (const id of DOCK_IDS) {
      if (hostOf(base, id) === id && raw.folded[id] === true) base.folded[id] = true;
    }
  }
  return base;
}

// ---- groups ----

// The host of the frame a panel is in (the panel itself when it is alone).
export function hostOf(state, id) {
  const groups = state.groups || {};
  if (groups[id]) return id;
  for (const host of Object.keys(groups)) if (groups[host].tabs.includes(id)) return host;
  return id;
}
// { host, tabs, active } for a panel in a group, else null.
export function groupOf(state, id) {
  const host = hostOf(state, id);
  const group = (state.groups || {})[host];
  return group ? { host, tabs: group.tabs, active: group.active } : null;
}
// Every panel in the frame the given one is in, in tab order.
export const frameIds = (state, id) => groupOf(state, id)?.tabs ?? [id];
// The panel a frame shows.
export const shownIn = (state, id) => groupOf(state, id)?.active ?? id;

// The frames in order, each named by its host.
function frameHosts(state) {
  const hosts = [];
  for (const id of state.order) if (hostOf(state, id) === id) hosts.push(id);
  return hosts;
}

// The frames sitting in the dock, in order, each named by its host (floating ones are not in the column).
export function dockedOrder(state) {
  return frameHosts(state).filter(id => !state.floating[id]);
}

// Put a frame (a panel with the tabs it holds) at `index` among the docked frames. Also un-floats it.
export function moveDocked(state, id, index) {
  if (!DOCK_IDS.includes(id)) return state;
  const host = hostOf(state, id);
  const unit = frameIds(state, host);
  const floating = { ...state.floating };
  delete floating[host];
  const frames = frameHosts(state).filter(other => other !== host && !floating[other]);
  const at = clamp(Math.round(index), 0, frames.length);
  const before = frames[at] ?? null;
  const rest = state.order.filter(other => !unit.includes(other));
  const insertAt = before ? rest.indexOf(before) : rest.length;
  rest.splice(insertAt, 0, ...unit);
  return { ...state, order: rest, floating };
}
export const dockPanel = moveDocked;

// Leave the group a panel is in. It stays docked, right after the frame it left.
// The group keeps its place, its float rectangle and its height.
export function takeOut(state, id) {
  const group = groupOf(state, id);
  if (!group) return state;
  const remaining = group.tabs.filter(tab => tab !== id);
  const groups = { ...state.groups };
  delete groups[group.host];
  const floating = { ...state.floating };
  const heights = { ...state.heights };
  const folded = { ...state.folded };
  const newHost = remaining[0];
  if (newHost !== group.host) {
    if (floating[group.host]) floating[newHost] = floating[group.host];
    if (heights[group.host] != null && heights[newHost] == null) heights[newHost] = heights[group.host];
    if (folded[group.host]) folded[newHost] = true;
    delete floating[group.host];
    delete folded[group.host];
  }
  // The panel that leaves keeps the fold its frame had, so nothing opens or closes by itself.
  if (state.folded?.[group.host]) folded[id] = true;
  delete floating[id];
  if (remaining.length >= 2) groups[newHost] = { tabs: remaining, active: remaining.includes(group.active) ? group.active : newHost };
  const rest = state.order.filter(other => other !== id);
  const last = Math.max(...remaining.map(tab => rest.indexOf(tab)));
  rest.splice(last + 1, 0, id);
  return { ...state, order: rest, floating, heights, groups, folded };
}

// Put `id` in the frame `targetId` is in, as its last tab, and show it.
// Layers and Comps never join and never host. Does nothing for the same frame.
export function joinGroup(state, id, targetId) {
  if (!isGroupable(id) || !isGroupable(targetId) || id === targetId) return state;
  if (hostOf(state, id) === hostOf(state, targetId)) return state;
  const left = takeOut(state, id);
  const host = hostOf(left, targetId);
  const tabs = [...frameIds(left, host), id];
  const floating = { ...left.floating };
  delete floating[id];
  // The frame keeps its own fold; the one that joined takes it.
  const folded = { ...left.folded };
  delete folded[id];
  const rest = left.order.filter(other => other !== id);
  const last = Math.max(...tabs.filter(tab => tab !== id).map(tab => rest.indexOf(tab)));
  rest.splice(last + 1, 0, id);
  return { ...left, order: rest, floating, folded, groups: { ...left.groups, [host]: { tabs, active: id } } };
}

// Show one tab of a frame.
export function setActiveTab(state, id) {
  const group = groupOf(state, id);
  if (!group || group.active === id) return state;
  return { ...state, groups: { ...state.groups, [group.host]: { tabs: group.tabs, active: id } } };
}

export function floatPanel(state, id, rect) {
  if (!DOCK_IDS.includes(id)) return state;
  const clean = cleanRect(rect);
  if (!clean) return state;
  return { ...state, floating: { ...state.floating, [hostOf(state, id)]: clean } };
}

// A frame keeps one height, stored under its host. Unset, it takes the tallest default among its tabs.
export function setHeight(state, id, px) {
  if (!DOCK_IDS.includes(id)) return state;
  const host = hostOf(state, id);
  const heights = { ...state.heights };
  if (px == null || !finite(px)) delete heights[host];
  else heights[host] = Math.max(DOCKED_MIN_H, Math.round(px));
  return { ...state, heights };
}
export function frameHeight(state, id) {
  const host = hostOf(state, id);
  if (state.heights?.[host] != null) return state.heights[host];
  const defaults = frameIds(state, host).map(tab => DOCKED_DEFAULT_H[tab]).filter(finite);
  return defaults.length ? Math.max(...defaults) : null;
}

// ---- folds ----

// Folding is a fact about the frame, so it is stored under the host: a tab group folds as one.
export function isFolded(state, id) {
  return Boolean(state.folded?.[hostOf(state, id)]);
}
export function setFolded(state, id, value) {
  if (!DOCK_IDS.includes(id)) return state;
  const host = hostOf(state, id);
  if (Boolean(state.folded?.[host]) === Boolean(value)) return state;
  const folded = { ...state.folded };
  if (value) folded[host] = true; else delete folded[host];
  return { ...state, folded };
}

// ---- the column ----

// The frame that stretches to the dock's bottom: the last open, resizable frame in the column. Everything above it keeps its height.
export function fillerHost(state) {
  const open = dockedOrder(state).filter(host => isResizable(host) && !isFolded(state, host));
  return open.length ? open[open.length - 1] : null;
}
// The open resizable frame below a docked frame: the one a divider on its bottom edge trades with. Null when there is none.
export function neighbourBelow(state, id) {
  const column = dockedOrder(state);
  const at = column.indexOf(hostOf(state, id));
  if (at < 0) return null;
  return column.slice(at + 1).find(host => isResizable(host) && !isFolded(state, host)) ?? null;
}
// What a divider drag may change: this frame grows by `delta` and the one below shrinks by it, both staying
// at `min` or more; this one also stays under `max`. A neighbour that is the filler passes its own height as `below`.
export function clampDivider({ above, below, delta, min = DOCKED_MIN_H, max = Infinity }) {
  const low = Math.min(0, min - above);
  const high = Math.max(0, Math.min(below - min, max - above));
  return Math.round(clamp(delta, low, high));
}

// Keeps at least the title bar on screen: a panel dragged off the edge, or a
// window made smaller, never strands a panel nobody can grab.
export function clampFloating(state, viewport, bar = 26) {
  const ids = Object.keys(state.floating);
  if (!ids.length) return state;
  let changed = false;
  const floating = {};
  for (const id of ids) {
    const rect = state.floating[id];
    const w = clamp(rect.w, FLOAT_MIN_W, Math.min(FLOAT_MAX_W, Math.max(FLOAT_MIN_W, viewport.width - 8)));
    const x = clamp(rect.x, 4, Math.max(4, viewport.width - w - 4));
    const y = clamp(rect.y, 4, Math.max(4, viewport.height - bar - 4));
    const h = rect.h == null ? null : clamp(rect.h, FLOAT_MIN_H, Math.max(FLOAT_MIN_H, viewport.height - y - 4));
    if (x !== rect.x || y !== rect.y || w !== rect.w || h !== rect.h) changed = true;
    floating[id] = { x, y, w, h };
  }
  return changed ? { ...state, floating } : state;
}

// Where a dragged panel would land: its index among `others` (the docked panels
// without it), from the pointer's Y against each panel's midpoint.
export function insertionIndex(pointerY, midpoints) {
  let index = 0;
  while (index < midpoints.length && pointerY > midpoints[index]) index += 1;
  return index;
}

// Another part of the screen (the collapsed rail) asks the dock to show one tab.
export const DOCK_ACTIVATE_EVENT = 'lw:dock-activate';
export function activateDockTab(id) {
  try { window.dispatchEvent(new CustomEvent(DOCK_ACTIVATE_EVENT, { detail: { id } })); } catch { /* No window: a test. */ }
}

// An arrangement from before folds lived here: the dock, then each panel's own fold key. Read once, never written back.
export function migrateDock(storage) {
  let raw = null;
  try { const text = storage.getItem(DOCK_KEY_V3); raw = text ? JSON.parse(text) : null; } catch { raw = null; }
  const base = normaliseDock(raw);
  const folded = { ...base.folded };
  for (const host of DOCK_IDS.filter(id => hostOf(base, id) === id)) {
    // A frame takes the fold of the tab it was showing.
    const shown = shownIn(base, host);
    let value = false;
    try { value = storage.getItem(LEGACY_FOLD_KEYS[shown]) === '1'; } catch { value = false; }
    if (value) folded[host] = true;
  }
  return normaliseDock({ ...base, folded });
}
export function readDock() {
  try {
    const text = window.localStorage.getItem(DOCK_KEY);
    if (text) return normaliseDock(JSON.parse(text));
    return migrateDock(window.localStorage);
  } catch { return defaultDock(); }
}
// Said whenever the dock is saved, so the collapsed rail redraws from the same arrangement.
export const DOCK_EVENT = 'lw:dock-changed';
export function writeDock(state) {
  try { window.localStorage.setItem(DOCK_KEY, JSON.stringify(state)); } catch { /* Kept in memory for this visit. */ }
  try { window.dispatchEvent(new Event(DOCK_EVENT)); } catch { /* No window: a test. */ }
}
