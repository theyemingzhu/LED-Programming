import { useCallback, useEffect, useRef, useState } from 'react';
import { DOCK_EVENT, DOCK_IDS, PANEL_TITLES, isClosed, readDock, resetDock, setPanelOpen } from './panelDock.js';
import { runDockCommand } from './PanelDock.jsx';
import { handleMenuKey } from '../../../../lib/menuNav.js';

// The Window menu, like Illustrator's: every panel by name with a tick when it is shown. Choosing a shown
// panel closes it; choosing a closed one opens it again where it was. Tools is the strip beside the canvas:
// it is not part of the dock, so it is read from its own key and changed by the event its screen listens for.
export const TOOLS_OPEN_KEY = 'lw_layout_tools_open_v1';
export const TOOLS_EVENT = 'lw:tools-strip';

const readToolsOpen = () => { try { return window.localStorage.getItem(TOOLS_OPEN_KEY) !== '0'; } catch { return true; } };

const WindowGlyph = <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.500" y="3" width="11" height="10" rx="1.500"/><path d="M2.500 6h11M5 4.500h.01M7 4.500h.01"/></svg>;

export function WindowMenu({ toolsAvailable = false }) {
  const [menu, setMenu] = useState(null); // { left, top } while open
  const [dock, setDock] = useState(readDock);
  const [toolsOpen, setToolsOpen] = useState(readToolsOpen);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const typeAhead = useRef({});
  const close = useCallback((refocus = false) => { setMenu(null); if (refocus) buttonRef.current?.focus(); }, []);

  // The arrangement changes from the panels' own menus too, so the ticks follow the saved one.
  useEffect(() => {
    const again = () => setDock(readDock());
    window.addEventListener(DOCK_EVENT, again);
    window.addEventListener('storage', again);
    return () => { window.removeEventListener(DOCK_EVENT, again); window.removeEventListener('storage', again); };
  }, []);
  useEffect(() => {
    if (!menu) return undefined;
    setDock(readDock());
    setToolsOpen(readToolsOpen());
    const onDown = event => {
      if (listRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    listRef.current?.querySelector('[role="menuitemcheckbox"]')?.focus();
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [menu, close]);

  const open = () => {
    const box = buttonRef.current.getBoundingClientRect();
    setMenu({ left: Math.max(4, Math.min(box.right - 170, window.innerWidth - 178)), top: box.bottom + 2 });
  };
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    handleMenuKey(event, listRef.current, typeAhead.current);
  };
  const togglePanel = id => runDockCommand(current => setPanelOpen(current, id, isClosed(current, id)));
  const toggleTools = () => {
    try { window.dispatchEvent(new CustomEvent(TOOLS_EVENT, { detail: { open: !readToolsOpen() } })); } catch { /* No window: a test. */ }
  };

  return (
    <>
      <button ref={buttonRef} type="button" className="side-collapse dock-window-btn" data-testid="dock-window-menu" aria-haspopup="menu" aria-expanded={menu ? 'true' : 'false'}
              aria-label="Window menu: show or hide panels" title="Window: show or hide panels"
              onClick={() => (menu ? close() : open())}>{WindowGlyph}</button>
      {menu && (
        <div ref={listRef} className="arr-menu dock-menu" role="menu" aria-label="Window" data-testid="dock-window-list" style={{ left: menu.left, top: menu.top }} onKeyDown={onKeyDown}>
          {DOCK_IDS.map(id => (
            <button key={id} type="button" role="menuitemcheckbox" className="arr-item dock-window-item" data-testid={`dock-window-${id}`}
                    aria-checked={!isClosed(dock, id)} tabIndex={-1}
                    onClick={() => { close(true); togglePanel(id); }}>
              <span>{PANEL_TITLES[id]}</span><span className="dock-window-check" aria-hidden="true">{isClosed(dock, id) ? '' : '✓'}</span>
            </button>
          ))}
          {toolsAvailable && (
            <button type="button" role="menuitemcheckbox" className="arr-item dock-window-item" data-testid="dock-window-tools"
                    aria-checked={toolsOpen} tabIndex={-1} onClick={() => { close(true); toggleTools(); }}>
              <span>Tools</span><span className="dock-window-check" aria-hidden="true">{toolsOpen ? '✓' : ''}</span>
            </button>
          )}
          <span className="dock-window-sep" role="separator"/>
          <button type="button" role="menuitem" className="arr-item" data-testid="dock-window-reset" tabIndex={-1}
                  onClick={() => { close(true); runDockCommand(() => resetDock()); }}>Reset all panels</button>
        </div>
      )}
    </>
  );
}
