// Keyboard moves inside a menu, written once so every menu in the Layout
// screen behaves the same: arrows move, Home and End jump, and typing a
// letter jumps to the next item that starts with it (type-ahead).

// Where focus goes next. `labels` is the visible text of each item, `at` the
// index that has focus now (-1 for none). Returns the new index, or -1 when the
// key is not a menu key. Typing is matched on the first letter, cycling through
// the items that start with it; a quick run of letters matches the whole prefix.
export function menuTarget(labels, at, key, typed = '') {
  const count = labels.length;
  if (!count) return -1;
  if (key === 'ArrowDown') return (at + 1) % count;
  if (key === 'ArrowUp') return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key.length !== 1 || key === ' ') return -1;
  const prefix = (typed || key).toLowerCase();
  const lower = labels.map(label => String(label || '').trim().toLowerCase());
  const repeated = prefix.split('').every(letter => letter === prefix[0]);
  // One letter, or the same letter again, cycles through the items that start with it.
  // A longer run narrows to the items that start with the whole run, beginning at the current one.
  const needle = repeated ? prefix[0] : prefix;
  const first = repeated ? 1 : 0;
  for (let step = first; step < count + first; step += 1) {
    const index = (Math.max(at, 0) + step) % count;
    if (lower[index].startsWith(needle)) return index;
  }
  return -1;
}

// Handles a keydown for a menu element. Returns true when it moved focus.
// `state` is a small object kept by the caller ({ typed, at }) so a run of
// letters can build a prefix for about a second.
export function handleMenuKey(event, container, state = {}) {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const items = [...container.querySelectorAll('[role^="menuitem"]:not([disabled]):not([aria-disabled="true"])')];
  if (!items.length) return false;
  const now = items.indexOf(document.activeElement);
  const isLetter = event.key.length === 1 && event.key !== ' ';
  let typed = '';
  if (isLetter) {
    const t = Date.now();
    typed = state.at && t - state.at < 900 ? `${state.typed || ''}${event.key}` : event.key;
    state.typed = typed;
    state.at = t;
  }
  const labels = items.map(item => item.textContent);
  const target = menuTarget(labels, now, event.key, typed);
  if (target < 0) return false;
  event.preventDefault();
  items[target].focus();
  return true;
}
