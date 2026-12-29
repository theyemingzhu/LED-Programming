import { useSyncExternalStore } from 'react';

// The rows that are selected, shared by Layout and Patterns: what a click on a
// pattern fills and what Adjust changes. Layers and strips, as refs
// ('layer:l1', 'strip:s1'), of one arrangement. Nothing here is saved; the
// comp's own record holds the patterns.
//
//   { groupingId, refs, by: 'layout' | 'patterns' | 'sheet', picked }   or null
//
// `picked` is true when a person chose the rows, not when a new strip was
// selected by drawing it.
let selection = null;
const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export const getRowSelection = () => selection;

export function setRowSelection(next) {
  const value = next?.groupingId ? { groupingId: next.groupingId, refs: [...(next.refs || [])], by: next.by || '', picked: next.picked !== false } : null;
  const same = selection === value || (selection && value && selection.groupingId === value.groupingId
    && selection.refs.join('|') === value.refs.join('|') && selection.picked === value.picked);
  if (same) return;
  selection = value;
  listeners.forEach(listener => listener());
}

export const useRowSelection = () => useSyncExternalStore(subscribe, getRowSelection, () => null);
