import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatCombo, shortcutFor } from '../../../lib/shortcuts.js';
import { handleMenuKey } from '../../../lib/menuNav.js';
import { searchMenus } from '../../../lib/menuSearch.js';
import { publishMenus } from '../../find/findStore.js';
import './menu-bar.css';

// One menu button in the header that opens File, Edit, Object, Select, View, Window, Help
// as a menu with submenus (the seven words used to sit across the bar). It takes no keys of its own: a menu item only shows
// the key that already does the same thing (lib/shortcuts.js), so nothing here can
// clash with the browser. With the menu open, moving the pointer over a name opens
// its submenu, Right or Enter opens it by key, Left or Escape steps back.
//
// `menus`: [{ id, label, items: [{ id, label, shortcut?, keys?, checked?, disabled?, run } | { sep: true } | { heading }] }]

export function keysFor(item) {
  if (item.keys) return item.keys;
  const combo = item.shortcut ? shortcutFor(item.shortcut)?.combos?.[0] : null;
  return combo ? formatCombo(combo) : '';
}

export function MenuBar({ menus, pending = false }) {
  const [open, setOpen] = useState(false);
  const [subId, setSubId] = useState(null);
  useEffect(() => { publishMenus(menus); }); // the Find box runs these same commands
  const barRef = useRef(null);
  const rootRef = useRef(null);
  const subRef = useRef(null);
  const typeAhead = useRef({});
  // Help opens with a search box, like Illustrator's: type part of a command's name, Enter runs the first match.
  const [query, setQuery] = useState('');
  useEffect(() => { if (subId !== 'help') setQuery(''); }, [subId]);
  const results = subId === 'help' ? searchMenus(menus.filter(menu => menu.id !== 'help'), query) : [];
  const close = useCallback((refocus = false) => {
    setOpen(false);
    setSubId(null);
    if (refocus) barRef.current?.querySelector('[data-testid="menu-button"]')?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = event => { if (!barRef.current?.contains(event.target)) close(); };
    const onBlur = () => close();
    // Escape closes the menu wherever focus is (a menu opened by the pointer leaves focus where it was).
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); } };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('blur', onBlur); window.removeEventListener('keydown', onKey, true); };
  }, [open, close]);

  const focusFirst = ref => requestAnimationFrame(() => ref.current?.querySelector('[role^="menuitem"]:not([aria-disabled="true"])')?.focus());
  const openRoot = () => { setOpen(true); setSubId(null); focusFirst(rootRef); };
  // Help's first stop is its search box; every other submenu starts on its first command.
  const openSub = id => { setSubId(id); requestAnimationFrame(() => requestAnimationFrame(() => (id === 'help' ? subRef.current?.querySelector('[data-testid="menu-search"]')?.focus() : focusFirst(subRef)))); };
  const onButtonKey = event => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (open) close(); else openRoot(); }
  };
  const onRootKey = event => {
    const id = event.target?.dataset?.menu;
    if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
      if (!id) return;
      event.preventDefault();
      openSub(id);
      return;
    }
    if (event.key === 'ArrowLeft') { event.preventDefault(); setSubId(null); return; }
    handleMenuKey(event, rootRef.current, typeAhead.current);
  };
  const onSubKey = event => {
    if (event.target?.matches?.('input')) {
      // Typing stays in the box: only Enter (run the first match), Down (into the results) and Escape act here.
      if (event.key === 'Enter') { event.preventDefault(); const first = results.find(found => !found.item.disabled); if (first) choose(first.item); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); focusFirst(subRef); }
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const back = subId;
      setSubId(null);
      requestAnimationFrame(() => barRef.current?.querySelector(`[data-menu="${back}"]`)?.focus());
      return;
    }
    handleMenuKey(event, subRef.current, typeAhead.current);
  };
  const choose = item => {
    if (item.disabled) return;
    close();
    // After the menu has gone, so the command sees the canvas, not the menu, as the place it came from.
    requestAnimationFrame(() => item.run?.());
  };
  useLayoutEffect(() => { if (pending) close(); }, [pending, close]);
  const sub = menus.find(menu => menu.id === subId);
  // A command that asks for attention (Installation info with a wiring fault) marks the way to it.
  const attention = menus.flatMap(menu => menu.items).find(item => item.attention);

  return (
    <div ref={barRef} className="lw-menubar" data-testid="menu-bar">
      <button type="button" className={`lw-menubar-button${open ? ' is-open' : ''}`} data-testid="menu-button"
              disabled={pending}
              title={attention ? `Menu: ${attention.label} needs attention` : 'Menu'} aria-label="Menu" aria-description={attention ? `${attention.label} needs attention` : undefined} aria-haspopup="menu" aria-expanded={open}
              onPointerDown={event => { if (pending || event.button !== 0) return; event.preventDefault(); if (open) close(); else { setOpen(true); setSubId(null); } }}
              onClick={event => { if (event.detail === 0) { if (open) close(); else openRoot(); } }}
              onKeyDown={onButtonKey}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M3 4.5h10M3 8h10M3 11.5h10"/></svg>
        {attention && <span className="lw-menubar-attention" data-testid="menu-attention" aria-hidden="true"/>}
      </button>
      {open && (
        <div className="lw-menubar-drop">
          <div ref={rootRef} className="lw-menubar-list lw-menubar-root" role="menu" aria-label="Menu" data-testid="menu-root" onKeyDown={onRootKey}>
            {menus.map(menu => (
              <button key={menu.id} type="button" role="menuitem" tabIndex={-1} data-menu={menu.id} data-testid={`menu-${menu.id}`}
                      className={`lw-menubar-item lw-menubar-parent${subId === menu.id ? ' is-open' : ''}`}
                      aria-haspopup="menu" aria-expanded={subId === menu.id}
                      onPointerEnter={() => { if (subId !== menu.id) setSubId(menu.id); }}
                      onClick={() => openSub(menu.id)}>
                <span className="lw-menubar-check" aria-hidden="true"/>
                <span className="lw-menubar-label">{menu.label}</span>
                <svg className="lw-menubar-more" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 3 7.5 6 4.5 9"/></svg>
              </button>
            ))}
          </div>
          {sub && (
            <div ref={subRef} className="lw-menubar-list lw-menubar-sub" role="menu" aria-label={sub.label} data-testid={`menu-${sub.id}-list`} onKeyDown={onSubKey}>
              {sub.id === 'help' && (
                <div className="lw-menubar-search" role="presentation">
                  <input type="search" className="lw-menubar-search-box" data-testid="menu-search" placeholder="Search menus"
                         aria-label="Search menus" value={query} onChange={event => setQuery(event.target.value)}/>
                </div>
              )}
              {sub.id === 'help' && query.trim() && (
                results.length ? results.map(({ menu: where, item }) => (
                  <button key={`found-${item.id}`} type="button" role="menuitem" tabIndex={-1} className="lw-menubar-item"
                          data-testid={`menu-found-${item.id}`} aria-disabled={item.disabled || undefined} onClick={() => choose(item)}>
                    <span className="lw-menubar-check" aria-hidden="true">{item.checked ? (item.radio ? '•' : '✓') : ''}</span>
                    <span className="lw-menubar-label">{item.label} <span className="lw-menubar-where">{where}</span></span>
                    <span className="lw-menubar-keys" aria-hidden="true">{keysFor(item)}</span>
                  </button>
                )) : <span className="lw-menubar-heading" role="presentation" data-testid="menu-search-none">No command by that name</span>
              )}
              {sub.id === 'help' && query.trim() && <span className="lw-menubar-sep" role="separator"/>}
              {sub.items.map((item, index) => {
                if (item.sep) return <span key={`s${index}`} className="lw-menubar-sep" role="separator"/>;
                if (item.heading) return <span key={`h${index}`} className="lw-menubar-heading" role="presentation">{item.heading}</span>;
                const role = item.radio ? 'menuitemradio' : item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem';
                return (
                  <button key={item.id} type="button" role={role} tabIndex={-1} className="lw-menubar-item"
                          data-testid={`menu-item-${item.id}`} aria-disabled={item.disabled || undefined}
                          aria-checked={item.checked !== undefined ? Boolean(item.checked) : undefined}
                          title={item.title} onClick={() => choose(item)}>
                    <span className="lw-menubar-check" aria-hidden="true">{item.checked ? (item.radio ? '•' : '✓') : ''}</span>
                    <span className="lw-menubar-label">{item.label}{item.attention && <span className="lw-menubar-attention is-inline" aria-hidden="true"/>}</span>
                    <span className="lw-menubar-keys" aria-hidden="true">{keysFor(item)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
