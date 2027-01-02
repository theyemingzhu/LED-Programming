// The Layout side panel's dock, as plain data. Which panels exist, the order
// they sit in, which ones float over the canvas (alone or stacked in one window),
// any heights the owner set, which frames are folded or closed, and which panels
// share one frame as tabs.
// No React here; PanelDock.jsx holds this in state and saves it.

// The column is stacked from the top: a folded or resized panel never moves the ones above it.
// Adjust (id 'motion', its name until 2026-12-29: speed, colors, Flow, Feel, Sound of what is selected) sits below the Swatches frame as a frame of its own. A saved arrangement that does not
// know it yet gains it there (normaliseDock puts a missing panel after the nearest earlier default one).
export const DOCK_IDS = ['layers', 'properties', 'comps', 'swatches', 'overlays', 'motion', 'advanced'];
// v5: Swatches and Overlays are two panels (they were one, "patterns"), and stacks and closed panels are kept.
// A v4 arrangement, then a v3 one with the old per-panel fold keys, is read once and carried over.
export const DOCK_KEY = 'lw_layout_panel_dock_v5';
export const DOCK_KEY_V4 = 'lw_layout_panel_dock_v4';
export const DOCK_KEY_V3 = 'lw_layout_panel_dock_v3';
// Where the one Pattern panel kept which inner tab was open; the tab that was open is the one shown now.
export const PATTERN_TAB_KEY = 'lw_layout_pattern_panel_tab';
// Where each panel kept its own fold before the dock held it. Strip and pin Advanced shared one key.
export const LEGACY_FOLD_KEYS = {
  layers: 'lw_layout_layers_panel_collapsed',
  comps: 'lw_layout_comps_collapsed',
  patterns: 'lw_layout_pattern_panel_collapsed',
  advanced: 'lw_layout_advanced_collapsed',
};
// What each panel is called, in the Window menu and the rail.
export const PANEL_TITLES = { layers: 'Layers', comps: 'Arrangements', swatches: 'Swatches', overlays: 'Overlays', motion: 'Adjust', advanced: 'Advanced', properties: 'Properties' };
const OLD_IDS = ['layers', 'comps', 'patterns', 'advanced'];
// Comps is only a tab row: it has no height of its own to trade.
export const NOT_RESIZABLE = ['comps'];
export const isResizable = id => DOCK_IDS.includes(id) && !NOT_RESIZABLE.includes(id);
// Any panel may join any frame as a tab, or host one.
export const NOT_GROUPABLE = [];
export const isGroupable = id => DOCK_IDS.includes(id) && !NOT_GROUPABLE.includes(id);
// A docked panel keeps one height whatever it holds, and scrolls inside it.
// These are the heights before the owner drags one. Comps is only its tab row. Swatches fits Recent, two swatch rows and the name bar; Adjust fits every row.
export const DOCKED_DEFAULT_H = { layers: 300, properties: 180, swatches: 248, overlays: 200, motion: 268, advanced: 196 };
// On a short screen Layers gives way first, down to the floor, so Adjust's sliders are on screen without scrolling.
// While its Selection section is open it needs the room, so panel-dock.css puts the full height back.
export const DOCKED_DEFAULT_SHARE = { layers: { vh: 26, floor: 240 } };

// Panels that start closed: an arrangement saved before one existed gets it closed, so nobody's layout changes until they open it from the Window menu.
export const CLOSED_BY_DEFAULT = ['properties'];

export const FLOAT_MIN_W = 220;
export const FLOAT_MAX_W = 560;
export const FLOAT_MIN_H = 80;
export const DOCKED_MIN_H = 60;
// The second column, to the left of the main one: its width in px.
export const SECOND_DEFAULT_W = 240;
export const SECOND_MIN_W = 200;
export const SECOND_MAX_W = 400;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

const defaultGroups = () => ({ swatches: { tabs: ['swatches', 'overlays'], active: 'swatches' } });

export function defaultDock() {
  // groups: { [hostId]: { tabs: [hostId, ...], active } }. A panel is in at most one
  // group. The frame floats and is sized under its host's id; the other tabs stay
  // next to the host in `order`. Swatches and Overlays start as tabs of one frame.
  // folded: { [hostId]: true }. A frame folds as one, so a tab group has one entry, under its host.
  // stacks: { [topHost]: [host, host, ...] }. Floating frames sharing one window, top first. The window's
  // rectangle is `floating[topHost]`; the others have none of their own.
  // closed: { [panelId]: true }. A closed panel is not drawn. It keeps its place in `order` and its group,
  // so opening it again puts it back where it was.
  // iconic: { [topHost]: true }. A floating frame or stack shrunk to a strip of icons; the key is the window's top frame.
  // columns: { second: [host, ...], secondW }. Frames docked in a second column to the left of the main one, top first.
  return { order: [...DOCK_IDS], floating: {}, heights: {}, groups: defaultGroups(), folded: {}, stacks: {}, closed: Object.fromEntries(CLOSED_BY_DEFAULT.map(id => [id, true])), iconic: {}, columns: { second: [], secondW: SECOND_DEFAULT_W } };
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
  base.groups = {};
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
  // Groups: only known, unclaimed panels; fewer than two is no group. A state with no groups field has the default one.
  const claimed = new Set();
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  const rawGroups = plain(raw.groups) ? raw.groups : defaultGroups();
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
  // A saved arrangement decides for every panel it knew; one it did not know yet starts as the default says.
  const knew = Array.isArray(raw.order) ? raw.order : [];
  base.closed = {};
  for (const id of DOCK_IDS) {
    if (plain(raw.closed) && raw.closed[id] === true) base.closed[id] = true;
    else if (!knew.includes(id) && CLOSED_BY_DEFAULT.includes(id)) base.closed[id] = true;
  }
  if (raw.floating && typeof raw.floating === 'object') {
    for (const id of DOCK_IDS) {
      if (hostOf(base, id) !== id) continue; // a tab floats with its host
      const rect = cleanRect(raw.floating[id]);
      if (rect) base.floating[id] = rect;
    }
  }
  // Stacks: two or more frames in one window. The window's rectangle is the top frame's; a frame with no
  // rectangle anywhere in its stack cannot float, so it goes back to the column.
  if (plain(raw.stacks)) {
    const taken = new Set();
    const keysByOrder = Object.keys(raw.stacks).filter(key => DOCK_IDS.includes(key)).sort((a, b) => base.order.indexOf(a) - base.order.indexOf(b));
    for (const key of keysByOrder) {
      const list = Array.isArray(raw.stacks[key]) ? raw.stacks[key] : [];
      const hosts = [];
      for (const host of list) {
        if (DOCK_IDS.includes(host) && hostOf(base, host) === host && !taken.has(host) && !hosts.includes(host)) hosts.push(host);
      }
      if (hosts.length < 2) continue;
      const rect = hosts.map(host => base.floating[host]).find(Boolean);
      if (!rect) continue;
      hosts.forEach(host => { taken.add(host); delete base.floating[host]; });
      base.floating[hosts[0]] = rect;
      base.stacks[hosts[0]] = hosts;
    }
  }
  if (raw.heights && typeof raw.heights === 'object') {
    for (const id of DOCK_IDS) {
      const value = raw.heights[id];
      if (finite(value) && value > 0) base.heights[id] = Math.max(DOCKED_MIN_H, Math.round(value));
    }
  }
  if (plain(raw.iconic)) {
    for (const id of DOCK_IDS) if (raw.iconic[id] === true && base.floating[id]) base.iconic[id] = true;
  }
  if (plain(raw.columns)) {
    const list = Array.isArray(raw.columns.second) ? raw.columns.second : [];
    const second = [];
    for (const id of list) {
      if (DOCK_IDS.includes(id) && hostOf(base, id) === id && !base.floating[id] && !stackOf(base, id) && !second.includes(id)) second.push(id);
    }
    base.columns = { second, secondW: finite(raw.columns.secondW) ? clamp(Math.round(raw.columns.secondW), SECOND_MIN_W, SECOND_MAX_W) : SECOND_DEFAULT_W };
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
export const isClosed = (state, id) => Boolean(state.closed?.[id]);
// The tabs of the frame a panel is in that are not closed, in tab order.
export function visibleTabs(state, id) {
  return frameIds(state, id).filter(tab => !isClosed(state, tab));
}
// { host, tabs, active } for a panel in a frame that shows two or more tabs, else null. Closed tabs are not counted.
export function groupOf(state, id) {
  const host = hostOf(state, id);
  const group = (state.groups || {})[host];
  if (!group) return null;
  const tabs = group.tabs.filter(tab => !isClosed(state, tab));
  if (tabs.length < 2) return null;
  return { host, tabs, active: tabs.includes(group.active) ? group.active : tabs[0] };
}
// Every panel in the frame the given one is in, closed ones too, in tab order. A frame moves, floats and docks as all of these.
export const frameIds = (state, id) => (state.groups || {})[hostOf(state, id)]?.tabs ?? [id];
// The panel a frame shows.
export function shownIn(state, id) {
  const group = (state.groups || {})[hostOf(state, id)];
  if (!group) return id;
  const tabs = group.tabs.filter(tab => !isClosed(state, tab));
  if (!tabs.length) return id;
  return tabs.includes(group.active) ? group.active : tabs[0];
}

// The frames in order, each named by its host. A frame whose panels are all closed is not drawn, so it is not here.
function frameHosts(state) {
  const hosts = [];
  for (const id of state.order) if (hostOf(state, id) === id && visibleTabs(state, id).length) hosts.push(id);
  return hosts;
}

// ---- stacks ----

// { top, hosts } for a frame that floats in a stack with others, else null.
export function stackOf(state, id) {
  const host = hostOf(state, id);
  const stacks = state.stacks || {};
  for (const top of Object.keys(stacks)) if (stacks[top].includes(host)) return { top, hosts: stacks[top] };
  return null;
}
// True when the frame floats: alone with a rectangle of its own, or in a stack.
export function isFloatingFrame(state, id) {
  return Boolean(state.floating[hostOf(state, id)]) || Boolean(stackOf(state, id));
}
// The window rectangle a floating frame sits in (a stack's is its top frame's).
export function floatRectOf(state, id) {
  const stack = stackOf(state, id);
  return state.floating[stack ? stack.top : hostOf(state, id)] || null;
}
// The frames of the stack a frame is in that are drawn, top first.
export function stackFrames(state, id) {
  const stack = stackOf(state, id);
  return stack ? stack.hosts.filter(host => visibleTabs(state, host).length) : [];
}

// Take a frame out of its stack. It then has no rectangle: it is docked until the caller floats it again.
// The stack's window passes to the next frame; a stack left with one frame is just that frame floating.
export function leaveStack(state, id) {
  const stack = stackOf(state, id);
  if (!stack) return state;
  const host = hostOf(state, id);
  const remaining = stack.hosts.filter(other => other !== host);
  const stacks = { ...state.stacks };
  const floating = { ...state.floating };
  const rect = floating[stack.top];
  const iconic = { ...(state.iconic || {}) };
  const wasIconic = iconic[stack.top];
  delete stacks[stack.top];
  delete floating[stack.top];
  delete iconic[stack.top];
  floating[remaining[0]] = rect;
  if (wasIconic) iconic[remaining[0]] = true;
  if (remaining.length >= 2) stacks[remaining[0]] = remaining;
  return { ...state, stacks, floating, iconic };
}

// Put a frame (a panel with the tabs it holds) at `index` among the docked frames of a column ('main', or 'second').
// Also un-floats it. A stack's top frame brings the whole stack, in its order; any other stacked frame leaves the stack alone.
export function moveDocked(state, id, index, column = 'main') {
  if (!DOCK_IDS.includes(id)) return state;
  const host = hostOf(state, id);
  let current = state;
  let hosts = [host];
  const stack = stackOf(state, host);
  if (stack) {
    if (stack.top === host) hosts = stack.hosts;
    else current = leaveStack(state, host);
  }
  const unit = hosts.flatMap(each => frameIds(current, each));
  const floating = { ...current.floating };
  const stacks = { ...current.stacks };
  hosts.forEach(each => { delete floating[each]; delete stacks[each]; });
  const secondAll = (current.columns?.second || []).filter(each => !hosts.includes(each));
  const columns = { second: secondAll, secondW: current.columns?.secondW ?? SECOND_DEFAULT_W };
  if (column === 'second') {
    const frames = secondAll.filter(other => visibleTabs(current, other).length);
    const at = clamp(Math.round(index), 0, frames.length);
    const before = frames[at] ?? null;
    const list = [...secondAll];
    list.splice(before ? list.indexOf(before) : list.length, 0, ...hosts);
    return tidy({ ...current, floating, stacks, columns: { ...columns, second: list } });
  }
  const frames = frameHosts(current).filter(other => !hosts.includes(other) && !floating[other] && !stackOf({ ...current, stacks }, other) && !secondAll.includes(other));
  const at = clamp(Math.round(index), 0, frames.length);
  const before = frames[at] ?? null;
  const rest = current.order.filter(other => !unit.includes(other));
  const insertAt = before ? rest.indexOf(before) : rest.length;
  rest.splice(insertAt, 0, ...unit);
  return tidy({ ...current, order: rest, floating, stacks, columns });
}
// Dock a frame in the second column at `index`. A column with no frames comes into being with the first.
export const moveToSecond = (state, id, index) => moveDocked(state, id, index, 'second');
export const dockPanel = moveDocked;

// The frames sitting in the dock, in order, each named by its host (floating ones, stacked or alone, are not in the column).
export function dockedOrder(state) {
  const second = state.columns?.second || [];
  return frameHosts(state).filter(id => !isFloatingFrame(state, id) && !second.includes(id));
}
// The frames docked in the second column, top first, each named by its host. Empty when there is no second column.
export function secondOrder(state) {
  return (state.columns?.second || []).filter(host => hostOf(state, host) === host && visibleTabs(state, host).length && !isFloatingFrame(state, host));
}
export const hasSecondColumn = state => secondOrder(state).length > 0;
export const secondWidth = state => state.columns?.secondW ?? SECOND_DEFAULT_W;
export function setSecondWidth(state, px) {
  if (!finite(px)) return state;
  const secondW = clamp(Math.round(px), SECOND_MIN_W, SECOND_MAX_W);
  if (secondW === secondWidth(state)) return state;
  return { ...state, columns: { second: state.columns?.second || [], secondW } };
}
// 'second' for a frame docked in the second column, else 'main'.
export const columnOf = (state, id) => (secondOrder(state).includes(hostOf(state, id)) ? 'second' : 'main');
// The frames of the column a frame sits in.
export function columnHosts(state, id) {
  return columnOf(state, id) === 'second' ? secondOrder(state) : dockedOrder(state);
}

// What a change leaves behind is tidied: a window that no longer floats is no longer icons, and a frame that
// floats, or is no longer a host, is no longer in the second column.
export function tidy(state) {
  let next = state;
  const iconic = state.iconic || {};
  const stale = Object.keys(iconic).filter(key => !state.floating[key]);
  if (stale.length) {
    const copy = { ...iconic };
    stale.forEach(key => { delete copy[key]; });
    next = { ...next, iconic: copy };
  }
  const second = state.columns?.second;
  if (second?.length) {
    const keep = second.filter(host => DOCK_IDS.includes(host) && hostOf(state, host) === host && !state.floating[host] && !stackOf(state, host));
    if (keep.length !== second.length) next = { ...next, columns: { ...state.columns, second: keep } };
  }
  return next;
}

// ---- icons ----

// The key of the floating window a panel is in (its stack's top, or its own frame) when that window is shrunk to icons, else null.
export function iconicTop(state, id) {
  const stack = stackOf(state, id);
  const top = stack ? stack.top : hostOf(state, id);
  return state.iconic?.[top] && state.floating[top] ? top : null;
}
export const isIconic = (state, id) => iconicTop(state, id) != null;
// Shrink a floating window to a strip of icons, or open it out again. Only a window that floats can.
export function setIconic(state, id, value) {
  if (!DOCK_IDS.includes(id)) return state;
  const stack = stackOf(state, id);
  const top = stack ? stack.top : hostOf(state, id);
  if (!state.floating[top]) return state;
  const iconic = { ...(state.iconic || {}) };
  if (Boolean(iconic[top]) === Boolean(value)) return state;
  if (value) iconic[top] = true; else delete iconic[top];
  return { ...state, iconic };
}
// The panels of a window, in the order its icons show: each frame's tabs, top frame first, closed ones left out.
export function windowPanels(state, top) {
  const hosts = state.stacks?.[top] || [top];
  return hosts.flatMap(host => visibleTabs(state, host));
}

// A host that changed (the one that led a frame left it): its place in the stacks and the window rectangle follow.
function renameInStacks(stacks, from, to) {
  const next = {};
  for (const top of Object.keys(stacks)) {
    const hosts = stacks[top].map(host => (host === from ? to : host));
    next[hosts[0]] = hosts;
  }
  return next;
}

// Leave the group a panel is in. It stays docked, right after the frame it left.
// The group keeps its place, its float rectangle and its height.
export function takeOut(state, id) {
  const raw = (state.groups || {})[hostOf(state, id)];
  if (!raw) return state;
  const group = { host: hostOf(state, id), tabs: raw.tabs, active: raw.active };
  const remaining = group.tabs.filter(tab => tab !== id);
  const groups = { ...state.groups };
  delete groups[group.host];
  const floating = { ...state.floating };
  const heights = { ...state.heights };
  const folded = { ...state.folded };
  const iconic = { ...(state.iconic || {}) };
  let stacks = state.stacks || {};
  const newHost = remaining[0];
  if (newHost !== group.host) {
    if (floating[group.host]) floating[newHost] = floating[group.host];
    if (iconic[group.host]) { iconic[newHost] = true; delete iconic[group.host]; }
    if (heights[group.host] != null && heights[newHost] == null) heights[newHost] = heights[group.host];
    if (folded[group.host]) folded[newHost] = true;
    delete floating[group.host];
    delete folded[group.host];
    if (stackOf(state, group.host)) stacks = renameInStacks(stacks, group.host, newHost);
  }
  // The panel that leaves keeps the fold its frame had, so nothing opens or closes by itself.
  if (state.folded?.[group.host]) folded[id] = true;
  delete floating[id];
  if (remaining.length >= 2) groups[newHost] = { tabs: remaining, active: remaining.includes(group.active) ? group.active : newHost };
  const rest = state.order.filter(other => other !== id);
  const last = Math.max(...remaining.map(tab => rest.indexOf(tab)));
  rest.splice(last + 1, 0, id);
  // A frame in the second column leaves its tab right after it, in the same column.
  let columns = state.columns;
  const second = state.columns?.second || [];
  if (second.includes(group.host)) {
    const list = second.map(host => (host === group.host ? newHost : host));
    list.splice(list.indexOf(newHost) + 1, 0, id);
    columns = { ...state.columns, second: list };
  }
  return tidy({ ...state, order: rest, floating, heights, groups, folded, stacks, iconic, columns });
}

// Put `id` in the frame `targetId` is in, as its last tab, and show it.
// Does nothing for the same frame. A frame that was floating or stacked leaves its window.
export function joinGroup(state, id, targetId) {
  if (!isGroupable(id) || !isGroupable(targetId) || id === targetId) return state;
  if (hostOf(state, id) === hostOf(state, targetId)) return state;
  const left = leaveStack(takeOut(state, id), id);
  const host = hostOf(left, targetId);
  const tabs = [...frameIds(left, host), id];
  const floating = { ...left.floating };
  delete floating[id];
  // The frame keeps its own fold; the one that joined takes it.
  const folded = { ...left.folded };
  delete folded[id];
  const closed = { ...left.closed };
  delete closed[id];
  const rest = left.order.filter(other => other !== id);
  const last = Math.max(...tabs.filter(tab => tab !== id).map(tab => rest.indexOf(tab)));
  rest.splice(last + 1, 0, id);
  return tidy({ ...left, order: rest, floating, folded, closed, groups: { ...left.groups, [host]: { tabs, active: id } } });
}

// Show one tab of a frame. A closed tab is shown by opening it, not by this.
export function setActiveTab(state, id) {
  const raw = (state.groups || {})[hostOf(state, id)];
  if (!raw || isClosed(state, id) || shownIn(state, id) === id) return state;
  return { ...state, groups: { ...state.groups, [hostOf(state, id)]: { tabs: raw.tabs, active: id } } };
}

// Float a frame, or move or resize the window it floats in. A frame in a stack but not on top leaves the stack first.
export function floatPanel(state, id, rect) {
  if (!DOCK_IDS.includes(id)) return state;
  const clean = cleanRect(rect);
  if (!clean) return state;
  const host = hostOf(state, id);
  const stack = stackOf(state, host);
  if (stack && stack.top === host) return { ...state, floating: { ...state.floating, [host]: clean } };
  const left = leaveStack(state, host);
  return tidy({ ...left, floating: { ...left.floating, [host]: clean } });
}

// Drop a frame (and the stack it leads) above or below a floating frame, in that frame's window. Does nothing for a
// frame that is not floating or for the same frame. A frame that floated alone keeps its height as its own.
export function stackFrame(state, id, targetId, where) {
  if (!DOCK_IDS.includes(id) || !DOCK_IDS.includes(targetId)) return state;
  const host = hostOf(state, id);
  const target = hostOf(state, targetId);
  if (host === target || !isFloatingFrame(state, target)) return state;
  const targetStack = stackOf(state, target);
  const own = stackOf(state, host);
  // The whole stack goes along when its top is dragged onto another window.
  const moving = own && own.top === host && (!targetStack || targetStack.top !== own.top) ? own.hosts : [host];
  let next = state;
  const heights = { ...state.heights };
  for (const each of moving) {
    const rect = state.floating[each];
    if (rect?.h != null && heights[each] == null) heights[each] = rect.h;
  }
  if (moving.length > 1) {
    const stacks = { ...next.stacks };
    const floating = { ...next.floating };
    delete stacks[own.top];
    delete floating[own.top];
    next = { ...next, stacks, floating };
  } else {
    next = leaveStack(next, host);
    const floating = { ...next.floating };
    delete floating[host];
    next = { ...next, floating };
  }
  const there = stackOf(next, target);
  const list = there ? [...there.hosts] : [target];
  const oldTop = there ? there.top : target;
  const at = list.indexOf(target) + (where === 'above' ? 0 : 1);
  list.splice(at, 0, ...moving);
  const stacks = { ...next.stacks };
  const floating = { ...next.floating };
  const rect = floating[oldTop];
  delete stacks[oldTop];
  delete floating[oldTop];
  floating[list[0]] = rect;
  stacks[list[0]] = list;
  const iconic = { ...(next.iconic || {}) };
  const wasIconic = iconic[oldTop];
  delete iconic[oldTop];
  if (wasIconic) iconic[list[0]] = true;
  return tidy({ ...next, stacks, floating, heights, iconic });
}

// ---- closed panels ----

// Close a panel: it is not drawn, and keeps its place in the order and its group.
export function closePanel(state, id) {
  if (!DOCK_IDS.includes(id) || isClosed(state, id)) return state;
  return { ...state, closed: { ...state.closed, [id]: true } };
}
// Open it again where it was. In a frame it comes back as the tab shown.
export function openPanel(state, id) {
  if (!DOCK_IDS.includes(id) || !isClosed(state, id)) return state;
  const closed = { ...state.closed };
  delete closed[id];
  const opened = { ...state, closed };
  const raw = (state.groups || {})[hostOf(state, id)];
  return raw ? { ...opened, groups: { ...opened.groups, [hostOf(state, id)]: { tabs: raw.tabs, active: id } } } : opened;
}
export function setPanelOpen(state, id, open) {
  return open ? openPanel(state, id) : closePanel(state, id);
}

// A frame keeps one height, stored under its host. Unset, it takes the tallest default among its shown tabs.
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
  // A frame that shows only a tab row (Comps) is as tall as that row, whatever height its host was given.
  if (!isResizable(shownIn(state, host))) return null;
  if (state.heights?.[host] != null) return state.heights[host];
  const defaults = visibleTabs(state, host).map(tab => DOCKED_DEFAULT_H[tab]).filter(finite);
  return defaults.length ? Math.max(...defaults) : null;
}
// The same height as a CSS length: a height the owner set is exact, a default one may give way.
export function frameBasis(state, id) {
  const px = frameHeight(state, id);
  if (px == null) return null;
  const share = state.heights?.[hostOf(state, id)] == null ? DOCKED_DEFAULT_SHARE[shownIn(state, id)] : null;
  return share && px > share.floor ? `clamp(${share.floor}px, ${share.vh}vh, ${px}px)` : `${px}px`;
}

// ---- making room ----
//
// The column scrolls as a whole for control groups. Layers and the two
// library tabs are data lists with their own bounded scrolling areas.
// A height pinned by the owner takes precedence over these defaults.
export const CONTENT_PANELS = ['motion', 'advanced', 'properties'];
export const ROOM_PANELS = ['layers', 'swatches', 'overlays', ...CONTENT_PANELS];
const DOING = ['part', 'strip']; // a layer or several rows, or one strip (whose Advanced settings then matter)
export function roomStyle(state, id, room, filler = false) {
  const host = hostOf(state, id);
  const shown = shownIn(state, host);
  if (!room || room === 'off' || state.heights?.[host] != null || isFloatingFrame(state, host) || isFolded(state, host)) return null;
  if (CONTENT_PANELS.includes(shown)) return { flex: filler ? '1 0 auto' : '0 0 auto' };
  if (shown === 'swatches' || shown === 'overlays') return DOING.includes(room) ? { flex: '0 0 206px' } : null;
  if (filler) return null;
  if (shown === 'layers') return { flex: '0 0 auto', maxHeight: DOING.includes(room) ? 'clamp(190px, 21vh, 280px)' : 'clamp(240px, 26vh, 300px)' };
  return null;
}
// Reveal the bottom edge, stopping at the title if the whole panel cannot fit.
export function revealDelta(viewTop, viewBottom, top, bottom) {
  return Math.min(top - viewTop, Math.max(0, bottom - viewBottom));
}

// Heights stored before panels made room were set to share a still column: let go of once.
const ROOM_KEY = 'lw_layout_panel_room';
export function letGoOnce(state, storage) {
  try {
    if (storage.getItem(ROOM_KEY)) return state;
    storage.setItem(ROOM_KEY, '1');
  } catch { return state; }
  // Only these two heights were stored by the original automatic policy.
  return ['layers', 'motion'].reduce((next, id) => (next.heights?.[id] == null ? next : setHeight(next, id, null)), state);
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

// A panel that shares its frame with other tabs never closes the frame for them.
export const restsAlone = (state, id) => visibleTabs(state, id).length < 2;
// The state as drawn while some panels have nothing to show (`rests`: { [id]: 'resting' | 'woken' }).
export function withRests(state, rests) {
  const hosts = Object.keys(rests).filter(id => rests[id] === 'resting' && restsAlone(state, id)).map(id => hostOf(state, id));
  return hosts.length ? { ...state, folded: { ...state.folded, ...Object.fromEntries(hosts.map(host => [host, true])) } } : state;
}

// ---- the column ----

// A frame has a height of its own to trade unless the panel it shows is only a bar (Comps).
export const frameResizable = (state, id) => isResizable(shownIn(state, id));

// The frame that stretches to the dock's bottom: the last open, resizable frame in the column. Everything above it keeps its height.
export function fillerHost(state, column = 'main') {
  const open = (column === 'second' ? secondOrder(state) : dockedOrder(state)).filter(host => frameResizable(state, host) && !isFolded(state, host));
  return open.length ? open[open.length - 1] : null;
}
// The open resizable frame below a docked frame: the one a divider on its bottom edge trades with. Null when there is none.
export function neighbourBelow(state, id) {
  const column = columnHosts(state, id);
  const at = column.indexOf(hostOf(state, id));
  if (at < 0) return null;
  return column.slice(at + 1).find(host => frameResizable(state, host) && !isFolded(state, host)) ?? null;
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

// A v4 arrangement (or a v3 one, which is the same shape) has one panel, "patterns", where there are now two:
// Swatches and Overlays, as tabs of one frame. That frame takes the old panel's place in the order, its float
// rectangle, height and fold; the tab that was open inside it is the tab shown. `tab` is the old inner tab choice.
export function upgradeDock(raw, tab = 'swatches') {
  if (!raw || typeof raw !== 'object') return normaliseDock(null);
  const shown = tab === 'overlays' ? 'overlays' : 'swatches';
  const expand = list => list.flatMap(id => (id === 'patterns' ? ['swatches', 'overlays'] : [id]));
  const plain = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  const order = Array.isArray(raw.order) ? expand(raw.order) : undefined;
  const groups = {};
  let inGroup = false;
  for (const entry of Object.values(plain(raw.groups))) {
    const list = Array.isArray(entry?.tabs) ? entry.tabs : [];
    if (!list.length) continue;
    const tabs = expand(list);
    const host = tabs[0];
    const active = entry.active === 'patterns' ? shown : entry.active;
    groups[host] = { tabs, active };
    if (list.includes('patterns')) inGroup = true;
  }
  // Alone, the old panel becomes the two-tab frame.
  if (!inGroup) groups.swatches = { tabs: ['swatches', 'overlays'], active: shown };
  // Numbers kept under the old panel's id belong to the frame's new host. (A frame the old panel only joined keeps its own host.)
  const renameKeys = source => {
    const next = {};
    for (const [key, value] of Object.entries(plain(source))) next[key === 'patterns' ? 'swatches' : key] = value;
    return next;
  };
  return normaliseDock({ ...raw, order, groups, floating: renameKeys(raw.floating), heights: renameKeys(raw.heights), folded: renameKeys(raw.folded), stacks: undefined, closed: undefined });
}

// An arrangement from before: the v4 dock, else the v3 dock with each panel's own fold key. Read once, never written back.
export function migrateDock(storage) {
  const read = key => { try { const text = storage.getItem(key); return text ? JSON.parse(text) : null; } catch { return null; } };
  let tab = 'swatches';
  try { tab = storage.getItem(PATTERN_TAB_KEY) === 'overlays' ? 'overlays' : 'swatches'; } catch { tab = 'swatches'; }
  const v4 = read(DOCK_KEY_V4);
  if (v4 && typeof v4 === 'object') return upgradeDock(v4, tab);
  const raw = read(DOCK_KEY_V3);
  const folded = { ...(raw && typeof raw.folded === 'object' && raw.folded ? raw.folded : {}) };
  // Hosts of the old frames: every old panel that is not another's tab. A frame takes the fold of the tab it was showing.
  const groups = raw && typeof raw.groups === 'object' && raw.groups && !Array.isArray(raw.groups) ? raw.groups : {};
  const tabsOf = host => (Array.isArray(groups[host]?.tabs) && groups[host].tabs.length > 1 ? groups[host].tabs.filter(id => OLD_IDS.includes(id)) : [host]);
  const nonHosts = new Set(Object.keys(groups).flatMap(host => tabsOf(host).slice(1)));
  for (const host of OLD_IDS.filter(id => !nonHosts.has(id))) {
    const active = groups[host]?.active;
    const shown = tabsOf(host).includes(active) ? active : host;
    let value = false;
    try { value = storage.getItem(LEGACY_FOLD_KEYS[shown]) === '1'; } catch { value = false; }
    if (value) folded[host] = true;
  }
  return upgradeDock({ ...(raw && typeof raw === 'object' ? raw : {}), folded }, tab);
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
