import { useSyncExternalStore } from 'react';

// The newest light frame, outside React state: only what draws the lights subscribes to it.
export function createFrameStore(initial = null) {
  let current = initial;
  const listeners = new Set();
  return {
    read: () => current,
    publish(next) {
      if (next === current) return;
      current = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

export const useFrameStore = store => useSyncExternalStore(store.subscribe, store.read, store.read);
