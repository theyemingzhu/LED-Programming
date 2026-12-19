// Search across the menu bar (Help > Search, as in Illustrator and macOS): every
// command whose name holds all the typed words, in menu order. Pure, for tests.

const words = text => String(text || '').toLowerCase().split(/\s+/).filter(Boolean);

export function searchMenus(menus, query, limit = 8) {
  const wanted = words(query);
  if (!wanted.length) return [];
  const found = [];
  for (const menu of menus || []) {
    for (const item of menu.items || []) {
      if (!item || item.sep || item.heading || !item.id || typeof item.run !== 'function') continue;
      const name = `${item.label} ${menu.label}`.toLowerCase();
      if (wanted.every(word => name.includes(word))) found.push({ menu: menu.label, item });
      if (found.length >= limit) return found;
    }
  }
  return found;
}
