import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import './comps-grid.css';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { activeGrouping, layerRef } from '../../../lib/groupings.js';
import { physicalStrips } from '../../../lib/stripTwins.js';
import {
  activeColumnId, addColumn, columnView, columnsOf, hasColumns, moveColumn, removeColumn, renameColumn, setCellLook, setOverlayCell,
} from '../../../lib/compColumns.js';
import { overlayDefaultName } from '../../../lib/overlays.js';
import { placedFitStrips, placedLookFromSwatch, placedLookGradient } from '../../../lib/placedSwatches.js';
import { takeList } from '../../../lib/paintTake.js';
import { renamePlaylistComps } from '../../../lib/playlistArrangements.js';
import {
  gridLayerRows, gridOverlayRows, gridSummary, headerDropIndex, layerCell, overlayCellNote,
} from '../../../lib/compGrid.js';
import { swatchGradient, swatchLabel } from '../timeline/timelineColours.js';
import { useTimelineStore } from '../timeline/useTimelineStore.js';
import { MenuItem, MenuRule, PopMenu } from '../timeline/TimelineMenus.jsx';
import { NameField } from '../layers/WiringPanel.jsx';
import { selectOverlay, useSelectedOverlay } from '../layers/overlayStore.js';
import { openPaintLive } from '../canvas/PaintLiveBar.jsx';
import {
  setAudition, setCompsGridOpen, setCompsGridRows, setCompsView, useAudition, useCompsGridOpen, useCompsGridRows, useCompsView, useGridMark,
} from './compsGridStore.js';
import { FadeSegment, ViewSegment } from './CompsControls.jsx';
import { PieceCanvas } from './PieceCanvas.jsx';
import { playComp } from './playComp.js';
import { useCompFrames } from './useCompFrames.js';
import { pieceShape } from '../../../lib/pieceShape.js';

const CHEVRON = <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const LAYERS = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false"><path d="M8 2 2 5.500 8 9l6-3.500zM2 8.500 8 12l6-3.500" fill="none" stroke="currentColor" strokeWidth="1.300" strokeLinejoin="round"/></svg>;
const DRAG_PX = 6;

/**
 * The Comps grid under the Layout canvas: layers (and overlay rows) down, the
 * comps of the open arrangement across. A comp is a column (lib/compColumns.js).
 * Click a header to play that comp; click a cell to select that row in that
 * comp; drop a swatch or a take on a cell to set it.
 */
export function CompsGrid({ state }) {
  const open = useCompsGridOpen();
  const rowsOn = useCompsGridRows();
  const view = useCompsView();
  const auditioned = useAudition();
  const { projectId, setStandaloneController } = useProject();
  const strips = useMemo(() => physicalStrips(state.strips || []), [state.strips]);
  const [groupings, update] = useGroupings(projectId, strips);
  const store = useTimelineStore();
  const grouping = activeGrouping(groupings);
  const mark = useGridMark();
  const selectedOverlay = useSelectedOverlay();
  const [renaming, setRenaming] = useState(null);
  const [menu, setMenu] = useState(null); // { kind: 'column'|'cell', x, y, ... }
  const [drag, setDrag] = useState(null); // { id, x, over }
  const bodyRef = useRef(null);
  const headRefs = useRef(new Map());
  const suppressClick = useRef(false);

  const columns = useMemo(() => columnsOf(grouping), [grouping]);
  const openId = grouping ? activeColumnId(grouping) : 'c1';
  const gid = grouping?.id;
  const overlayRows = useMemo(() => gridOverlayRows(grouping), [grouping]);
  const layerRows = useMemo(() => gridLayerRows(grouping), [grouping]);
  const views = useMemo(() => new Map(columns.map(column => [column.id, columnView(groupings, gid, column.id)])), [groupings, gid, columns]);
  const takes = takeList(groupings).length;

  const playColumn = columnId => playComp(update, grouping, columnId);
  const selectLayerCell = (columnId, row) => {
    playColumn(columnId);
    selectOverlay(null);
    window.dispatchEvent(new CustomEvent('lw:reveal', { detail: { groupingId: gid, ref: layerRef(row.id) } }));
  };
  const selectOverlayCell = (columnId, row, filled) => {
    playColumn(columnId);
    if (filled) selectOverlay(gid, row.id);
  };
  const addCompColumn = () => {
    let made = null;
    update(current => { const result = addColumn(current, gid, {}); made = result.columnId; return result.state; });
    if (made) setRenaming(made);
  };
  const renameComp = (columnId, name) => {
    update(current => renameColumn(current, gid, columnId, name));
    // An arrangement with one comp is named by it: its Timeline entries follow.
    if (!hasColumns(grouping)) {
      setStandaloneController(previous => {
        const list = previous?.playlist;
        const renamed = renamePlaylistComps(list, gid, name);
        return renamed === list ? previous : { ...previous, playlist: renamed };
      });
    }
  };
  const addToTimeline = columnId => {
    const id = store.addMoment({ kind: 'comp', id: gid, ...(hasColumns(grouping) ? { columnId } : {}) });
    if (id) window.dispatchEvent(new CustomEvent('lw:timeline-reveal', { detail: { momentId: id } }));
  };

  // A swatch or a take let go over a cell (LayersPanel hands it over).
  const liveRef = useRef(null);
  liveRef.current = { groupings, update, strips, gid };
  useEffect(() => {
    const drop = event => {
      const { element, swatchId, placed } = event.detail || {};
      const cell = element?.closest?.('[data-grid-cell]');
      if (!cell) return;
      const now = liveRef.current;
      const { columnId, cellKind, rowId } = cell.dataset;
      if (cellKind === 'layer' && swatchId && !placed) {
        now.update(current => setCellLook(current, now.gid, columnId, rowId, { swatchId }));
        event.detail.handled = true;
      } else if (cellKind === 'overlay' && placed) {
        const fit = placedFitStrips({ strips: now.strips, hidden: {} });
        const body = placed.preset
          ? { picture: placed.preset.picture, amount: placed.preset.amount, blend: placed.preset.blend, ...(placed.preset.effects ? { effects: placed.preset.effects } : {}) }
          : { picture: placedLookFromSwatch(null, placed, fit) };
        now.update(current => setOverlayCell(current, now.gid, columnId, rowId, body));
        event.detail.handled = true;
      }
    };
    window.addEventListener('lw:grid-drop', drop);
    return () => window.removeEventListener('lw:grid-drop', drop);
  }, []);

  // A take that just landed: bring its cell into view.
  useEffect(() => {
    if (!open || !mark) return;
    const node = bodyRef.current?.querySelector('[data-new="true"]');
    node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [open, mark?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- dragging a header: reorder, or carry to the Timeline
  const headerDown = (event, column, index) => {
    if (event.button !== 0 || renaming === column.id) return;
    const start = { x: event.clientX, y: event.clientY };
    let active = false;
    const node = event.currentTarget;
    try { node.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
    const hit = e => {
      const element = document.elementFromPoint(e.clientX, e.clientY);
      const detail = { kind: 'comp', x: e.clientX, y: e.clientY, element, reply: '' };
      window.dispatchEvent(new CustomEvent('lw:drag-over', { detail }));
      return element;
    };
    const move = e => {
      if (!active && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_PX) return;
      active = true;
      hit(e);
      setDrag({ id: column.id, x: e.clientX });
    };
    const finish = (e, cancelled) => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', cancel);
      if (!active) return;
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      setDrag(null);
      window.dispatchEvent(new CustomEvent('lw:drag-over', { detail: { kind: null, x: 0, y: 0, element: null, reply: '' } }));
      if (cancelled) return;
      const element = document.elementFromPoint(e.clientX, e.clientY);
      if (element?.closest?.('[data-timeline-drop]')) {
        window.dispatchEvent(new CustomEvent('lw:timeline-comp-drop', {
          detail: { groupingId: gid, ...(hasColumns(grouping) ? { columnId: column.id } : {}), x: e.clientX, y: e.clientY, element },
        }));
        return;
      }
      const rects = columns.map(item => headRefs.current.get(item.id)?.getBoundingClientRect()).filter(Boolean);
      if (rects.length !== columns.length) return;
      const to = headerDropIndex(rects, e.clientX, index);
      if (to !== index) update(current => moveColumn(current, gid, column.id, to));
    };
    const up = e => finish(e, false);
    const cancel = e => finish(e, true);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', cancel);
  };

  // Leaving the Arrange tab puts the canvas back to one comp.
  useEffect(() => () => { setCompsView('strip'); setAudition(null); }, []);
  const frames = useCompFrames({ groupings, groupingId: gid, columns, strips, enabled: Boolean(open && grouping), fps: 6 });
  const shape = useMemo(() => pieceShape(strips), [strips, state.viewBox]);

  if (!grouping) return null;
  const table = open && rowsOn;
  const rowCount = overlayRows.length + layerRows.length;
  const template = `${table ? 'var(--comp-gutter-w) ' : ''}repeat(${columns.length}, var(--comp-card-w)) var(--comp-add-w)`;
  const gutter = table ? <span className="cg-corner"/> : null;

  const swatchCell = (column, row) => {
    const cell = layerCell(views.get(column.id), row);
    const common = {
      key: `${column.id}-${row.id}`, type: 'button', role: 'gridcell', 'data-grid-cell': '', 'data-cell-kind': 'layer', 'data-column-id': column.id, 'data-row-id': row.id,
      'data-cell-label': `${row.name} in ${column.name}`, 'data-testid': `comp-cell-${column.id}-${row.id}`, 'data-playing': column.id === openId ? 'true' : undefined,
      onClick: () => selectLayerCell(column.id, row),
      onContextMenu: event => { event.preventDefault(); setMenu({ kind: 'cell', x: event.clientX, y: event.clientY, column, row, cell }); },
    };
    if (cell.kind === 'look' || cell.kind === 'off') {
      const label = swatchLabel(groupings, cell.swatchId) || cell.swatchId;
      return (
        <button className={`cg-cell${cell.kind === 'off' ? ' is-quiet' : ''}`} {...common} data-state={cell.kind}>
          <i className="cg-chip" style={{ background: swatchGradient(groupings, cell.swatchId) || undefined }} aria-hidden="true"/>
          <span className="cg-name">{label}</span>
          {cell.kind === 'off' && <span className="cg-note">Off</span>}
        </button>
      );
    }
    const text = cell.kind === 'mirror' ? `Mirrors ${cell.name}` : cell.name ? `Follows ${cell.name}` : 'Plays as wired';
    return <button className="cg-cell is-quiet" {...common} data-state={cell.kind}><span className="cg-name">{text}</span></button>;
  };

  const overlayCell = (column, row) => {
    const overlay = (views.get(column.id)?.overlays || []).find(item => item.id === row.id) || null;
    const isOpen = column.id === openId;
    const common = {
      key: `${column.id}-${row.id}`, type: 'button', role: 'gridcell', 'data-grid-cell': '', 'data-cell-kind': 'overlay', 'data-column-id': column.id, 'data-row-id': row.id,
      'data-cell-label': `${row.name} in ${column.name}`, 'data-testid': `comp-cell-${column.id}-${row.id}`, 'data-playing': isOpen ? 'true' : undefined,
      'data-new': mark && mark.groupingId === gid && mark.columnId === column.id && mark.rowId === row.id ? 'true' : undefined,
    };
    if (!overlay) {
      if (isOpen) {
        return <button className="cg-cell is-empty" {...common} data-state="paint" onClick={() => openPaintLive(grouping)}
                       onContextMenu={event => event.preventDefault()}><span className="cg-name">+ Paint or drop a take</span></button>;
      }
      return <button className="cg-cell is-quiet" {...common} data-state="off" onClick={() => selectOverlayCell(column.id, row, false)}
                     onContextMenu={event => event.preventDefault()}><span className="cg-name">Off</span></button>;
    }
    const note = overlay.hidden ? 'Off' : overlayCellNote(overlay);
    const selected = isOpen && selectedOverlay?.groupingId === gid && selectedOverlay.overlayId === row.id;
    return (
      <button className={`cg-cell${overlay.hidden ? ' is-quiet' : ''}${selected ? ' is-selected' : ''}`} {...common} data-state={overlay.hidden ? 'off' : 'on'}
              onClick={() => selectOverlayCell(column.id, row, true)}
              onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'cell', x: event.clientX, y: event.clientY, column, row, overlay }); }}>
        <i className="cg-chip cg-chip--take" style={{ background: placedLookGradient(overlay.picture, overlay.effects || null) }} aria-hidden="true"/>
        <span className="cg-name">{overlayDefaultName(overlay.picture)}</span>
        {note && <span className="cg-note">{note}</span>}
      </button>
    );
  };

  return (
    <section className={`cg${open ? ' is-open' : ''}`} data-testid="comps-grid" data-open={open ? 'true' : 'false'} data-view={view} aria-label="Comps grid">
      <div className="pnl-bar cg-bar" data-testid="comps-grid-bar">
        <button type="button" className={`tl-btn tl-disclose${open ? ' is-open' : ''}`} data-testid="comps-grid-toggle" aria-expanded={open} aria-controls="comps-grid-body"
                aria-label={open ? 'Close the Comps grid' : 'Open the Comps grid'} title={open ? 'Close the Comps grid' : 'Open the Comps grid'}
                onClick={() => setCompsGridOpen(!open)}>{CHEVRON}</button>
        <span className="pnl-title cg-title">Comps</span>
        <span className="cg-count" data-testid="comps-grid-count">{columns.length}</span>
        {open && view === 'all' && <span className="cg-hint">showing all on the canvas</span>}
        <span className="pnl-fill"/>
        {open && (
          <>
            <span className="mini-seg cg-seg">
              <button type="button" className={`cg-seg-btn cg-seg-btn--wide${rowsOn ? ' on' : ''}`} data-testid="comps-grid-rows" aria-pressed={rowsOn}
                      title="Rows: the overlays and layers under each comp" onClick={() => setCompsGridRows(!rowsOn)}>Rows</button>
            </span>
            <FadeSegment/>
            <ViewSegment/>
          </>
        )}
      </div>
      {open && (
        <div className="cg-body" id="comps-grid-body" ref={bodyRef} data-testid="comps-grid-body" data-table={table ? 'true' : 'false'}>
          <div className="cg-table" role="grid" aria-label="Comps" style={{ gridTemplateColumns: template }}>
            {gutter}
            {columns.map((column, index) => {
              const playing = column.id === openId;
              const shown = auditioned === column.id;
              return (
                <div key={column.id} role="columnheader" ref={node => { if (node) headRefs.current.set(column.id, node); else headRefs.current.delete(column.id); }}
                     className={`cg-head${playing ? ' is-playing' : ''}${shown ? ' is-auditioning' : ''}${drag?.id === column.id ? ' is-dragging' : ''}`} data-testid={`comp-head-${column.id}`} data-column-id={column.id}
                     data-playing={playing ? 'true' : undefined} tabIndex={0} title={`${column.name}. Click to play it. Double-click the name to rename. Drag to move it, or onto the Timeline.`}
                     onPointerDown={event => { setAudition(null); headerDown(event, column, index); }}
                     onPointerEnter={() => { if (!playing && !drag) setAudition(column.id); }}
                     onPointerLeave={() => setAudition(null)}
                     onClick={() => { if (!suppressClick.current && renaming !== column.id) playColumn(column.id); }}
                     onDoubleClick={event => {
                       // The press captured the pointer, so the target is the card: the footer is whatever is below its top edge.
                       const foot = event.currentTarget.querySelector('.cg-foot-row')?.getBoundingClientRect();
                       if (foot && event.clientY >= foot.top) setRenaming(column.id);
                     }}
                     onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'column', x: event.clientX, y: event.clientY, column }); }}
                     onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); playColumn(column.id); } }}>
                  <span className="cg-thumb">
                    <PieceCanvas strips={strips} frame={frames.get(column.id)} viewBox={state.viewBox} round={shape === 'round'} label={`${column.name} as it plays`}/>
                  </span>
                  <span className="cg-foot-row">
                    <span className="cg-head-num">{index + 1}</span>
                    {renaming === column.id
                      ? <NameField value={column.name} label={`New name for ${column.name}`} onCommit={name => renameComp(column.id, name)} onDone={() => setRenaming(null)}/>
                      : <span className="cg-head-name" data-testid={`comp-name-${column.id}`}>{column.name}</span>}
                    {playing && <i className="cg-live-dot" data-testid={`comp-live-${column.id}`} title="Playing on the piece" aria-label="Playing on the piece"/>}
                  </span>
                </div>
              );
            })}
            <button type="button" className="cg-add" data-testid="comp-add" aria-label="Add a comp" title="Add a comp, a copy of the one playing" onClick={addCompColumn}>+</button>

            {table && overlayRows.map(row => (
              <Fragment key={row.id}>
                <span className="cg-label cg-label--overlay" role="rowheader" title={row.name}><i className="cg-layers-icon" aria-hidden="true">{LAYERS}</i><span className="cg-label-name">{row.name}</span></span>
                {columns.map(column => overlayCell(column, row))}
                <span/>
              </Fragment>
            ))}
            {table && layerRows.map(row => (
              <Fragment key={row.id}>
                <span className="cg-label" role="rowheader" title={row.name} style={{ paddingLeft: `calc(var(--space-2) + ${row.depth} * var(--space-3))` }}>
                  <span className="cg-label-name">{row.name}</span>{row.sides > 0 && <b className="cg-tag" title={`Kaleidoscope, ${row.sides} sides`}>{'\u2726'}{row.sides}</b>}
                </span>
                {columns.map(column => swatchCell(column, row))}
                <span/>
              </Fragment>
            ))}
            {table && <button type="button" className="cg-paint-row" data-testid="comp-paint-row" onClick={() => openPaintLive(grouping)}>+ Paint a new row</button>}
          </div>
          {table && <p className="cg-foot" data-testid="comps-grid-summary" data-rows={rowCount}>{gridSummary({ takes, comps: columns.length })}</p>}
        </div>
      )}
      {menu?.kind === 'column' && (
        <PopMenu at={menu} label={`${menu.column.name} actions`} onClose={() => setMenu(null)} testId="comp-head-menu">
          <MenuItem testId="comp-menu-duplicate" onClick={() => {
            setMenu(null);
            let made = null;
            update(current => { const result = addColumn(current, gid, { copyFrom: menu.column.id, name: `${menu.column.name} copy` }); made = result.columnId; return result.state; });
            if (made) setRenaming(made);
          }}>Duplicate</MenuItem>
          <MenuItem testId="comp-menu-rename" onClick={() => { setMenu(null); setRenaming(menu.column.id); }}>Rename</MenuItem>
          <MenuItem testId="comp-menu-timeline" onClick={() => { setMenu(null); addToTimeline(menu.column.id); }}>Add to Timeline</MenuItem>
          <MenuRule/>
          <MenuItem testId="comp-menu-delete" disabled={columns.length < 2} onClick={() => { setMenu(null); update(current => removeColumn(current, gid, menu.column.id)); }}>
            {columns.length < 2 ? 'Delete (the last comp stays)' : 'Delete'}
          </MenuItem>
        </PopMenu>
      )}
      {menu?.kind === 'cell' && (
        <PopMenu at={menu} label={`${menu.row.name} in ${menu.column.name}`} onClose={() => setMenu(null)} testId="comp-cell-menu">
          {menu.overlay ? <>
            <MenuItem testId="comp-cell-off" onClick={() => { setMenu(null); update(current => setOverlayCell(current, gid, menu.column.id, menu.row.id, { ...menu.overlay, hidden: !menu.overlay.hidden })); }}>
              {menu.overlay.hidden ? 'On' : 'Off'}
            </MenuItem>
            <MenuItem testId="comp-cell-clear" onClick={() => { setMenu(null); update(current => setOverlayCell(current, gid, menu.column.id, menu.row.id, null)); }}>Clear</MenuItem>
          </> : <>
            <MenuItem testId="comp-cell-follows" disabled={menu.cell.kind === 'follows'} onClick={() => { setMenu(null); update(current => setCellLook(current, gid, menu.column.id, menu.row.id, null)); }}>Follows group</MenuItem>
            <MenuItem testId="comp-cell-off" disabled={menu.cell.kind !== 'look' && menu.cell.kind !== 'off'}
                      onClick={() => { setMenu(null); update(current => setCellLook(current, gid, menu.column.id, menu.row.id, menu.cell.kind === 'off' ? 'on' : 'off')); }}>
              {menu.cell.kind === 'off' ? 'On' : 'Off'}
            </MenuItem>
            <MenuItem testId="comp-cell-clear" disabled={menu.cell.kind === 'follows'} onClick={() => { setMenu(null); update(current => setCellLook(current, gid, menu.column.id, menu.row.id, null)); }}>Clear</MenuItem>
          </>}
        </PopMenu>
      )}
    </section>
  );
}
