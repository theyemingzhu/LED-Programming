// Saved workspaces for the Layout side panels: the whole dock arrangement, the side panel's width and whether the
// Timeline runs the full width or the panels stand on the left, under a name.
// No React here; WindowMenu.jsx draws the menu. "Essentials" is built in: the default arrangement. It cannot be saved over or deleted.
import { defaultDock, normaliseDock } from './panelDock.js';

export const WORKSPACES_KEY = 'lw_layout_workspaces_v1';
// Where the side panel keeps its width (LayoutScreen); 0 or unset is the default width.
export const SIDE_WIDTH_KEY = 'lw_layout_side_w';
export const SIDE_WIDTH_EVENT = 'lw:side-width';
export const ESSENTIALS = 'Essentials';
export const NAME_MAX = 32;
export const SIDE_MIN_W = 280;
export const SIDE_MAX_W = 720;

const plain = value => value && typeof value === 'object' && !Array.isArray(value);

// One saved arrangement: the dock, the side width (0 for the default width) and, only when they are on, the full-width Timeline and the panels on the left.
export function snapshotOf(dock, sideW = 0, timeWide = false, sideLeft = false) {
  const width = Number.isFinite(sideW) && sideW >= SIDE_MIN_W && sideW <= SIDE_MAX_W ? Math.round(sideW) : 0;
  return { dock: normaliseDock(JSON.parse(JSON.stringify(dock))), sideW: width, ...(timeWide === true ? { timeWide: true } : null), ...(sideLeft === true ? { sideLeft: true } : null) };
}
export const essentialsSnapshot = () => snapshotOf(defaultDock(), 0);

// A name as typed: trimmed, inner runs of space made one, cut to the limit. Empty, or Essentials in any case, is not allowed.
export function cleanName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  return name;
}
export function nameProblem(raw, saved = {}) {
  const name = cleanName(raw);
  if (!name) return 'Type a name.';
  if (name.toLowerCase() === ESSENTIALS.toLowerCase()) return 'Essentials is built in. Pick another name.';
  void saved;
  return null;
}

export const emptyWorkspaces = () => ({ active: ESSENTIALS, saved: {} });

// Anything read from storage is untrusted.
export function normaliseWorkspaces(raw) {
  const out = emptyWorkspaces();
  if (!plain(raw)) return out;
  if (plain(raw.saved)) {
    for (const key of Object.keys(raw.saved)) {
      const name = cleanName(key);
      if (!name || name.toLowerCase() === ESSENTIALS.toLowerCase() || name !== key) continue;
      const entry = raw.saved[key];
      if (!plain(entry) || !plain(entry.dock)) continue;
      out.saved[name] = snapshotOf(entry.dock, entry.sideW, entry.timeWide, entry.sideLeft);
    }
  }
  if (typeof raw.active === 'string' && (raw.active === ESSENTIALS || out.saved[raw.active])) out.active = raw.active;
  return out;
}
export function readWorkspaces(storage) {
  try {
    const text = storage.getItem(WORKSPACES_KEY);
    return text ? normaliseWorkspaces(JSON.parse(text)) : emptyWorkspaces();
  } catch { return emptyWorkspaces(); }
}
export function writeWorkspaces(storage, workspaces) {
  try { storage.setItem(WORKSPACES_KEY, JSON.stringify(workspaces)); } catch { /* Kept in memory for this visit. */ }
}

// Essentials first, then the saved ones by name.
export function workspaceNames(workspaces) {
  return [ESSENTIALS, ...Object.keys(workspaces.saved).sort((a, b) => a.localeCompare(b))];
}
// What a name stands for: the built-in default, or the saved snapshot. Null for a name nobody saved.
export function snapshotFor(workspaces, name) {
  if (name === ESSENTIALS) return essentialsSnapshot();
  return workspaces.saved[name] ? snapshotOf(workspaces.saved[name].dock, workspaces.saved[name].sideW, workspaces.saved[name].timeWide, workspaces.saved[name].sideLeft) : null;
}
// Save the arrangement as `name` (replacing one of that name) and make it the current workspace. Essentials cannot be saved over.
export function saveWorkspace(workspaces, rawName, dock, sideW = 0, timeWide = false, sideLeft = false) {
  const name = cleanName(rawName);
  if (nameProblem(name)) return workspaces;
  return { active: name, saved: { ...workspaces.saved, [name]: snapshotOf(dock, sideW, timeWide, sideLeft) } };
}
// Make a workspace the current one. The caller applies its snapshot.
export function switchWorkspace(workspaces, name) {
  if (!snapshotFor(workspaces, name)) return workspaces;
  return workspaces.active === name ? workspaces : { ...workspaces, active: name };
}
// Delete a saved workspace. Essentials stays; the current workspace falls back to it when it was the one deleted.
export function deleteWorkspace(workspaces, name) {
  if (name === ESSENTIALS || !workspaces.saved[name]) return workspaces;
  const saved = { ...workspaces.saved };
  delete saved[name];
  return { active: workspaces.active === name ? ESSENTIALS : workspaces.active, saved };
}
// True when the name is one that can be deleted.
export const canDelete = (workspaces, name) => name !== ESSENTIALS && Boolean(workspaces.saved[name]);
