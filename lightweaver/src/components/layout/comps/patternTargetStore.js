import { useSyncExternalStore } from 'react';

// The cell the Patterns page fills: one layer of one comp. A click on a cell of
// the comps sheet (on Layout or on Patterns) sets it, so both pages outline the
// same cell. Nothing here is saved; the comp's own record holds the patterns.
let target = null; // { groupingId, columnId, layerId }
const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export const getPatternTarget = () => target;

export function setPatternTarget(next) {
  const same = target === next || (target && next && target.groupingId === next.groupingId && target.columnId === next.columnId && target.layerId === next.layerId);
  if (same) return;
  target = next;
  listeners.forEach(listener => listener());
}

export const usePatternTarget = () => useSyncExternalStore(subscribe, getPatternTarget, () => null);
