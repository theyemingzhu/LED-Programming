import { distinguishFileCopies, recentHomeItems } from '../../lib/homeItems.js';

// Only pin keys. Re-resolve every entry from this session's current list,
// closing the menu if a selected row was deleted or archived.
export function recentMenuItems(items, held) {
  if (!held || held.automatic) {
    const latest = recentHomeItems(items, 5);
    // Let a newly ranked list settle while retaining the initially focused
    // button if a whole batch of files would otherwise evict it.
    if (!held || latest.some(item => item.key === held.keys[0])) return latest;
  }
  const current = new Map(items.filter(item => !item.archived).map(item => [item.key, item]));
  const rows = held.keys.map(key => current.get(key));
  if (rows.some(row => !row)) return null;
  if (!held.actions && rows.length < 5) {
    const additions = recentHomeItems(items.filter(item => !held.keys.includes(item.key)), 5 - rows.length);
    rows.push(...additions);
  }
  return distinguishFileCopies(rows);
}
