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

// Fresh projects reuse the same grouping, layer and strip IDs. Only share a
// pick within one open document, including when moving between its screens.
export const getRowSelection = (projectId, generation) => selection
  && selection.projectId === projectId && selection.generation === generation ? selection.rows : null;

export function setRowSelection(next, projectId, generation) {
  const current = getRowSelection(projectId, generation);
  const value = next?.groupingId ? { groupingId: next.groupingId, refs: [...(next.refs || [])], by: next.by || '', picked: next.picked !== false } : null;
  const same = current === value || (current && value && current.groupingId === value.groupingId
    && current.refs.join('|') === value.refs.join('|') && current.picked === value.picked);
  if (same) return;
  selection = value && { projectId, generation, rows: value };
  listeners.forEach(listener => listener());
}

export function useRowSelection(projectId, generation) {
  const read = () => getRowSelection(projectId, generation);
  const rows = useSyncExternalStore(subscribe, read, () => null);
  return [rows, next => setRowSelection(next, projectId, generation), read];
}
