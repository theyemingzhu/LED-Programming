import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DOCK_EVENT, DOCK_IDS, PANEL_TITLES, isClosed, normaliseDock, readDock, resetDock, setPanelOpen } from './panelDock.js';
import {
  ESSENTIALS, NAME_MAX, SIDE_MAX_W, SIDE_MIN_W, SIDE_WIDTH_EVENT, SIDE_WIDTH_KEY, canDelete, cleanName, deleteWorkspace, nameProblem, readWorkspaces,
  saveWorkspace, snapshotFor, switchWorkspace, workspaceNames, writeWorkspaces,
} from './workspaces.js';
import { runDockCommand } from './PanelDock.jsx';
import { readSideLeft, readTimelineWide, setSideLeft, setTimelineWide, useSideLeft, useTimelineWide } from '../../../../lib/timelineWide.js';
import { handleMenuKey } from '../../../../lib/menuNav.js';
import { TOOLS_PLACE_EVENT, readToolsPlace } from '../../../../lib/toolsPlace.js';

// The Window menu, like Illustrator's: every panel by name with a tick when it is shown. Choosing a shown
// panel closes it; choosing a closed one opens it again where it was. Tools is the strip beside the canvas:
// it is not part of the dock, so it is read from its own key and changed by the event its screen listens for.
export const TOOLS_OPEN_KEY = 'lw_layout_tools_open_v1';
export const TOOLS_EVENT = 'lw:tools-strip';

// Where the tools sit, as two choices under Tools (dragging the grip does the same).
const TOOLS_PLACES = [['strip', 'Beside the canvas'], ['float', 'Floating']];

const readToolsOpen = () => { try { return window.localStorage.getItem(TOOLS_OPEN_KEY) !== '0'; } catch { return true; } };

const readSideWidth = () => {
  try { const width = Number(window.localStorage.getItem(SIDE_WIDTH_KEY)); return width >= SIDE_MIN_W && width <= SIDE_MAX_W ? width : 0; } catch { return 0; }
};

// A small dialog for a workspace's name (to save) or to confirm a delete. Enter does it, Escape cancels.
function WorkspaceDialog({ dialog, onSave, onDelete, onClose }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const inputRef = useRef(null);
  const confirmRef = useRef(null);
  useEffect(() => { (dialog.kind === 'save' ? inputRef : confirmRef).current?.focus(); }, [dialog.kind]);
  const submit = event => {
    event?.preventDefault();
    if (dialog.kind === 'delete') { onDelete(dialog.name); return; }
    const found = nameProblem(name);
    if (found) { setProblem(found); return; }
    onSave(cleanName(name));
  };
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
  };
  const title = dialog.kind === 'save' ? 'Save workspace' : 'Delete workspace';
  return createPortal(
    <div className="dock-dialog-scrim" data-testid="workspace-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="dock-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-dialog-title" data-testid="workspace-dialog" onSubmit={submit} onKeyDown={onKeyDown}>
        <h2 id="workspace-dialog-title" className="dock-dialog-title">{title}</h2>
        {dialog.kind === 'save' ? (
          <>
            <label className="dock-dialog-label" htmlFor="workspace-name">Name</label>
            <input ref={inputRef} id="workspace-name" className="dock-dialog-input" data-testid="workspace-name" type="text" value={name} maxLength={NAME_MAX}
                   autoComplete="off" spellCheck={false} aria-invalid={problem ? 'true' : undefined} aria-describedby={problem ? 'workspace-problem' : undefined}
                   onChange={event => { setName(event.target.value); setProblem(''); }}/>
            {problem && <p id="workspace-problem" className="dock-dialog-note" data-testid="workspace-problem" role="alert">{problem}</p>}
          </>
        ) : (
          <p className="dock-dialog-text">Delete the workspace {dialog.name}? Your panels stay as they are.</p>
        )}
        <div className="dock-dialog-actions">
          <button type="button" className="dock-dialog-btn" data-testid="workspace-cancel" onClick={onClose}>Cancel</button>
          <button ref={confirmRef} type="submit" className="dock-dialog-btn is-primary" data-testid="workspace-confirm">{dialog.kind === 'save' ? 'Save' : 'Delete'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

const WindowGlyph = <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.500" y="3" width="11" height="10" rx="1.500"/><path d="M2.500 6h11M5 4.500h.01M7 4.500h.01"/></svg>;

export function WindowMenu({ toolsAvailable = false }) {
  const [menu, setMenu] = useState(null); // { left, top } while open
  const [dock, setDock] = useState(readDock);
  const [toolsOpen, setToolsOpen] = useState(readToolsOpen);
  const [workspaces, setWorkspaces] = useState(() => readWorkspaces(window.localStorage));
  const [dialog, setDialog] = useState(null); // { kind: 'save' } or { kind: 'delete', name }
  const timelineWide = useTimelineWide();
  const sideLeft = useSideLeft();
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
    setWorkspaces(readWorkspaces(window.localStorage));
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
  const keepWorkspaces = next => { setWorkspaces(next); writeWorkspaces(window.localStorage, next); };
  // A workspace is the whole dock and the side panel's width. Putting one on screen is an ordinary dock change.
  const applySnapshot = snapshot => {
    if (!snapshot) return;
    runDockCommand(() => normaliseDock(snapshot.dock));
    setTimelineWide(Boolean(snapshot.timeWide));
    setSideLeft(Boolean(snapshot.sideLeft));
    try { window.dispatchEvent(new CustomEvent(SIDE_WIDTH_EVENT, { detail: { width: snapshot.sideW } })); } catch { /* No window: a test. */ }
  };
  const switchTo = name => {
    const snapshot = snapshotFor(workspaces, name);
    if (!snapshot) return;
    keepWorkspaces(switchWorkspace(workspaces, name));
    applySnapshot(snapshot);
  };
  const saveAs = name => {
    keepWorkspaces(saveWorkspace(workspaces, name, readDock(), readSideWidth(), readTimelineWide(), readSideLeft()));
    setDialog(null);
  };
  const removeWorkspace = name => {
    const next = deleteWorkspace(workspaces, name);
    keepWorkspaces(next);
    // The current one went: the arrangement stays as it is, and Essentials is the name it carries.
    setDialog(null);
  };
  const placeTools = mode => {
    try { window.dispatchEvent(new CustomEvent(TOOLS_PLACE_EVENT, { detail: { mode } })); } catch { /* No window: a test. */ }
  };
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
          {toolsAvailable && toolsOpen && TOOLS_PLACES.map(([mode, label]) => {
            const on = readToolsPlace().mode === mode;
            return (
              <button key={mode} type="button" role="menuitemradio" className="arr-item dock-window-item dock-window-sub" data-testid={`dock-tools-${mode}`}
                      aria-checked={on} tabIndex={-1} onClick={() => { close(true); placeTools(mode); }}>
                <span>{label}</span><span className="dock-window-check" aria-hidden="true">{on ? '•' : ''}</span>
              </button>
            );
          })}
          <span className="dock-window-sep" role="separator"/>
          <button type="button" role="menuitemcheckbox" className="arr-item dock-window-item" data-testid="dock-window-timeline-wide"
                  aria-checked={timelineWide} tabIndex={-1} onClick={() => { close(true); setTimelineWide(!timelineWide); }}>
            <span>Timeline full width</span><span className="dock-window-check" aria-hidden="true">{timelineWide ? '✓' : ''}</span>
          </button>
          <button type="button" role="menuitemcheckbox" className="arr-item dock-window-item" data-testid="dock-window-side-left"
                  aria-checked={sideLeft} tabIndex={-1} onClick={() => { close(true); setSideLeft(!sideLeft); }}>
            <span>Panels on the left</span><span className="dock-window-check" aria-hidden="true">{sideLeft ? '✓' : ''}</span>
          </button>
          <span className="dock-window-sep" role="separator"/>
          <button type="button" role="menuitem" className="arr-item" data-testid="dock-window-reset" tabIndex={-1}
                  onClick={() => { close(true); runDockCommand(() => resetDock()); }}>Reset all panels</button>
          <span className="dock-window-sep" role="separator"/>
          <span className="dock-window-label" role="presentation" data-testid="dock-workspace-current">Workspace: {workspaces.active}</span>
          {workspaceNames(workspaces).map(name => (
            <button key={name} type="button" role="menuitemradio" className="arr-item dock-window-item" data-testid={`dock-workspace-${name}`}
                    aria-checked={workspaces.active === name} tabIndex={-1} onClick={() => { close(true); switchTo(name); }}>
              <span>{name}</span><span className="dock-window-check" aria-hidden="true">{workspaces.active === name ? '✓' : ''}</span>
            </button>
          ))}
          <button type="button" role="menuitem" className="arr-item" data-testid="dock-workspace-save" tabIndex={-1}
                  onClick={() => { close(); setDialog({ kind: 'save' }); }}>Save workspace as...</button>
          <button type="button" role="menuitem" className="arr-item" data-testid="dock-workspace-reset" tabIndex={-1}
                  onClick={() => { close(true); applySnapshot(snapshotFor(workspaces, workspaces.active)); }}>Reset {workspaces.active}</button>
          {canDelete(workspaces, workspaces.active) && (
            <button type="button" role="menuitem" className="arr-item" data-testid="dock-workspace-delete" tabIndex={-1}
                    onClick={() => { close(); setDialog({ kind: 'delete', name: workspaces.active }); }}>Delete workspace...</button>
          )}
        </div>
      )}
      {dialog && <WorkspaceDialog dialog={dialog} onSave={saveAs} onDelete={removeWorkspace} onClose={() => setDialog(null)}/>}
    </>
  );
}
