import { useCallback, useEffect, useRef, useState } from 'react';
import { formatCombo, shortcutFor } from '../../../lib/shortcuts.js';
import { handleMenuKey } from '../../../lib/menuNav.js';
import { searchMenus } from '../../../lib/menuSearch.js';
import './menu-bar.css';

// The menu bar, in the order and places Illustrator puts them: File, Edit, Object,
// Select, View, Window, Help. It takes no keys of its own: a menu item only shows
// the key that already does the same thing (lib/shortcuts.js), so nothing here can
// clash with the browser. Once one menu is open, moving the pointer across the bar
// opens the next, and Left and Right step between them, as in a desktop app.
//
// `menus`: [{ id, label, items: [{ id, label, shortcut?, keys?, checked?, disabled?, run } | { sep: true } | { heading }] }]

export function keysFor(item) {
  if (item.keys) return item.keys;
  const combo = item.shortcut ? shortcutFor(item.shortcut)?.combos?.[0] : null;
  return combo ? formatCombo(combo) : '';
}

export function MenuBar({ menus }) {
  const [openId, setOpenId] = useState(null);
  const barRef = useRef(null);
  const listRef = useRef(null);
  const typeAhead = useRef({});
  // Help opens with a search box, like Illustrator's: type part of a command's name, Enter runs the first match.
  const [query, setQuery] = useState('');
  useEffect(() => { if (openId !== 'help') setQuery(''); }, [openId]);
  const results = openId === 'help' ? searchMenus(menus.filter(menu => menu.id !== 'help'), query) : [];
  const close = useCallback((refocus = false) => {
    setOpenId(current => {
      if (refocus && current) barRef.current?.querySelector(`[data-menu="${current}"]`)?.focus();
      return null;
    });
  }, []);

  useEffect(() => {
    if (!openId) return undefined;
    const onDown = event => { if (!barRef.current?.contains(event.target)) close(); };
    const onBlur = () => close();
    // Escape closes the open menu wherever focus is (a menu opened by the pointer leaves focus where it was).
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('blur', onBlur); window.removeEventListener('keydown', onKey, true); };
  }, [openId, close]);

  const step = (from, by) => {
    const index = menus.findIndex(menu => menu.id === from);
    const next = menus[(index + by + menus.length) % menus.length];
    setOpenId(next.id);
    barRef.current?.querySelector(`[data-menu="${next.id}"]`)?.focus();
  };
  const onTitleKey = (event, id) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpenId(id);
      requestAnimationFrame(() => listRef.current?.querySelector('[role^="menuitem"]:not([aria-disabled="true"])')?.focus());
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      step(id, event.key === 'ArrowRight' ? 1 : -1);
    } else if (event.key === 'Escape' && openId) {
      event.preventDefault();
      close(true);
    }
  };
  const onListKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.target?.matches?.('input')) {
      // Typing stays in the box: only Enter (run the first match) and Down (into the results) act here.
      if (event.key === 'Enter') { event.preventDefault(); const first = results.find(found => !found.item.disabled); if (first) choose(first.item); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); listRef.current?.querySelector('[role^="menuitem"]:not([aria-disabled="true"])')?.focus(); }
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      step(openId, event.key === 'ArrowRight' ? 1 : -1);
      requestAnimationFrame(() => listRef.current?.querySelector('[role^="menuitem"]:not([aria-disabled="true"])')?.focus());
      return;
    }
    handleMenuKey(event, listRef.current, typeAhead.current);
  };
  const choose = item => {
    if (item.disabled) return;
    close();
    // After the menu has gone, so the command sees the canvas, not the menu, as the place it came from.
    requestAnimationFrame(() => item.run?.());
  };

  return (
    <div ref={barRef} className="lw-menubar" role="menubar" aria-label="Menu bar" data-testid="menu-bar">
      {menus.map(menu => {
        const isOpen = openId === menu.id;
        return (
          <div key={menu.id} className="lw-menubar-slot">
            <button type="button" role="menuitem" className={`lw-menubar-title${isOpen ? ' is-open' : ''}`} data-menu={menu.id}
                    data-testid={`menu-${menu.id}`} aria-haspopup="menu" aria-expanded={isOpen}
                    onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); setOpenId(isOpen ? null : menu.id); }}
                    onClick={event => { if (event.detail === 0) setOpenId(isOpen ? null : menu.id); }}
                    onPointerEnter={() => { if (openId && !isOpen) setOpenId(menu.id); }}
                    onKeyDown={event => onTitleKey(event, menu.id)}>{menu.label}</button>
            {isOpen && (
              <div ref={listRef} className="lw-menubar-list" role="menu" aria-label={menu.label} data-testid={`menu-${menu.id}-list`} onKeyDown={onListKey}>
                {menu.id === 'help' && (
                  <div className="lw-menubar-search" role="presentation">
                    <input type="search" className="lw-menubar-search-box" data-testid="menu-search" placeholder="Search menus"
                           aria-label="Search menus" autoFocus value={query} onChange={event => setQuery(event.target.value)}/>
                  </div>
                )}
                {menu.id === 'help' && query.trim() && (
                  results.length ? results.map(({ menu: where, item }) => (
                    <button key={`found-${item.id}`} type="button" role="menuitem" tabIndex={-1} className="lw-menubar-item"
                            data-testid={`menu-found-${item.id}`} aria-disabled={item.disabled || undefined} onClick={() => choose(item)}>
                      <span className="lw-menubar-check" aria-hidden="true">{item.checked ? (item.radio ? '•' : '✓') : ''}</span>
                      <span className="lw-menubar-label">{item.label} <span className="lw-menubar-where">{where}</span></span>
                      <span className="lw-menubar-keys" aria-hidden="true">{keysFor(item)}</span>
                    </button>
                  )) : <span className="lw-menubar-heading" role="presentation" data-testid="menu-search-none">No command by that name</span>
                )}
                {menu.id === 'help' && query.trim() && <span className="lw-menubar-sep" role="separator"/>}
                {menu.items.map((item, index) => {
                  if (item.sep) return <span key={`s${index}`} className="lw-menubar-sep" role="separator"/>;
                  if (item.heading) return <span key={`h${index}`} className="lw-menubar-heading" role="presentation">{item.heading}</span>;
                  const role = item.radio ? 'menuitemradio' : item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem';
                  return (
                    <button key={item.id} type="button" role={role} tabIndex={-1} className="lw-menubar-item"
                            data-testid={`menu-item-${item.id}`} aria-disabled={item.disabled || undefined}
                            aria-checked={item.checked !== undefined ? Boolean(item.checked) : undefined}
                            title={item.title} onClick={() => choose(item)}>
                      <span className="lw-menubar-check" aria-hidden="true">{item.checked ? (item.radio ? '•' : '✓') : ''}</span>
                      <span className="lw-menubar-label">{item.label}</span>
                      <span className="lw-menubar-keys" aria-hidden="true">{keysFor(item)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
