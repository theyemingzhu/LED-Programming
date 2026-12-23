import { useSyncExternalStore } from 'react';

// Which overlay the owner is working on, shared by the Layers panel (its row
// is marked, Placed look options edits it) and the canvas (its frame shows
// for dragging and sizing). It is a way of looking, never saved: the overlays
// themselves live in the project's arrangement record (lib/overlays.js).

let selected = null; // { groupingId, overlayId } | null
const listeners = new Set();

export function selectOverlay(groupingId, overlayId) {
  const next = groupingId && overlayId ? { groupingId, overlayId } : null;
  if (next?.groupingId === selected?.groupingId && next?.overlayId === selected?.overlayId) return;
  selected = next;
  listeners.forEach(listener => listener());
}

const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useSelectedOverlay() {
  return useSyncExternalStore(subscribe, () => selected, () => null);
}

/** The overlay that is selected in this grouping, or null. */
export function selectedOverlayIn(grouping, selection) {
  if (!grouping || !selection || selection.groupingId !== grouping.id) return null;
  return (grouping.overlays || []).find(overlay => overlay.id === selection.overlayId) || null;
}

// Delete and Backspace anywhere on the artwork: the canvas says how to remove the
// overlay it is working on, and the Layout keys ask for it before any strip.
let remover = null;
export const setOverlayRemover = remove => { remover = remove; };
/** Removes the selected overlay and returns its name, or null when none is selected. */
export const removeSelectedOverlay = () => remover?.() ?? null;

// A drag or a dial writes many times a second. They become one Undo step: a
// write counts as a new step only when the last write to the same overlay was
// a while ago.
const STEP_GAP_MS = 700;
const lastWrite = new Map();

export function overlayHistoryStep(overlayId, now = Date.now()) {
  const previous = lastWrite.get(overlayId);
  lastWrite.set(overlayId, now);
  return previous == null || now - previous > STEP_GAP_MS;
}

// ---- what the canvas shows for a moment, never saved and never in Undo

// A picture being tried: the overlay a click would add, while the pointer or
// keyboard focus rests on its tile in the picture drawer.
let trial = null; // { groupingId, overlay } | null
// "Hold to see before": this overlay plays in its own colours while held.
let before = null; // overlayId | null
const momentListeners = new Set();
const emitMoment = () => momentListeners.forEach(listener => listener());
const subscribeMoment = listener => { momentListeners.add(listener); return () => momentListeners.delete(listener); };

export function setOverlayTrial(next) {
  if (!next && !trial) return;
  trial = next;
  emitMoment();
}
export const useOverlayTrial = () => useSyncExternalStore(subscribeMoment, () => trial, () => null);

export function setOverlayBefore(overlayId) {
  if (before === (overlayId || null)) return;
  before = overlayId || null;
  emitMoment();
}
export const useOverlayBefore = () => useSyncExternalStore(subscribeMoment, () => before, () => null);

// ---- the picture drawer under the artwork: open or put away, remembered

const DRAWER_KEY = 'lw_overlay_drawer_v1';
let drawerOpen = (() => { try { return window.localStorage.getItem(DRAWER_KEY) !== '0'; } catch { return true; } })();
const drawerListeners = new Set();
export function setOverlayDrawer(open) {
  if (drawerOpen === Boolean(open)) return;
  drawerOpen = Boolean(open);
  try { window.localStorage.setItem(DRAWER_KEY, drawerOpen ? '1' : '0'); } catch { /* Kept for this visit. */ }
  drawerListeners.forEach(listener => listener());
}
const subscribeDrawer = listener => { drawerListeners.add(listener); return () => drawerListeners.delete(listener); };
export const useOverlayDrawer = () => useSyncExternalStore(subscribeDrawer, () => drawerOpen, () => true);

/** The bar on the artwork asks the Layers panel for the overlay's full options. */
export const OVERLAY_OPTIONS_EVENT = 'lw:overlay-options';
export const askOverlayOptions = overlayId => window.dispatchEvent(new CustomEvent(OVERLAY_OPTIONS_EVENT, { detail: { overlayId } }));
