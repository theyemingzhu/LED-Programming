import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import './comps-grid.css';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { activeGrouping, layerRef } from '../../../lib/groupings.js';
import { physicalStrips } from '../../../lib/stripTwins.js';
import {
  activeColumnId, addColumn, columnView, columnsOf, firstColumnId, hasColumns, moveColumn, removeColumn, renameColumn, setCellLook, setOverlayCell,
} from '../../../lib/compColumns.js';
import { overlayDefaultName } from '../../../lib/overlays.js';
import { placedFitStrips, placedLookFromSwatch, placedLookGradient } from '../../../lib/placedSwatches.js';
import { takeList } from '../../../lib/paintTake.js';
import { renamePlaylistComps } from '../../../lib/playlistArrangements.js';
import {
  gridLayerRows, gridOverlayRows, gridSummary, headerDropIndex, layerCell, overlayCellNote,
} from '../../../lib/compGrid.js';
import { swatchColours, swatchGradient, swatchLabel } from '../timeline/timelineColours.js';
import { layerChips, wireJoins } from '../timeline/layerChips.js';
import { WireChip, WireIndent, WireLine } from './WireMark.jsx';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { useTimelineStore } from '../timeline/useTimelineStore.js';
import { MenuItem, MenuRule, PopMenu } from '../timeline/TimelineMenus.jsx';
import { NameField } from '../layers/WiringPanel.jsx';
import { selectOverlay, useSelectedOverlay } from '../layers/overlayStore.js';
import { openPaintLive } from '../canvas/PaintLiveBar.jsx';
import {
  setAudition, setCompsGridOpen, setCompsView, useAudition, useCompsGridOpen, useCompsView, useGridMark,
} from './compsGridStore.js';
import { playComp } from './playComp.js';
import { recordEvent, usePerform } from '../timeline/performStore.js';
import { makeCompPlaylistItem } from '../../../lib/cardPlaylist.js';
import { setPatternTarget, usePatternTarget } from './patternTargetStore.js';

const CHEVRON = <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const DRAG_PX = 6;

// The middle colour of a swatch: one stripe of a chip's spine.
const middleColour = (groupings, swatchId) => {
  const colours = swatchId ? swatchColours(groupings, swatchId) : [];
  return colours.length ? colours[Math.floor(colours.length / 2)] : null;
};
const FIT_ROOMY = 8;
const FIT_MID = 15;

/**
 * The Comps bar under the Layout canvas: one chip per comp (a spine of one
 * stripe per layer, then the name). Unfolded it is the sheet: layers down, comps
 * across, under their chips. A comp is a column (lib/compColumns.js). Click a
 * chip to play that comp; click a cell to select that row in that comp; drop a
 * swatch or a take on a cell to set it.
 */
export function CompsGrid({ state, showTarget = false, pinOpen = false }) {
  const storeOpen = useCompsGridOpen();
  // On Patterns the sheet is always unfolded, and Layout's own folded/unfolded choice is left alone.
  const open = pinOpen || storeOpen;
  const view = useCompsView();
  const auditioned = useAudition();
  const { projectId, setStandaloneController } = useProject();
  const strips = useMemo(() => physicalStrips(state.strips || []), [state.strips]);
  const [groupings, update] = useGroupings(projectId, strips);
  const store = useTimelineStore();
  const grouping = activeGrouping(groupings);
  const mark = useGridMark();
  const selectedOverlay = useSelectedOverlay();
  const patternTarget = usePatternTarget();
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

  const perform = usePerform();
  const performing = perform.phase !== 'idle';
  const playColumn = columnId => playComp(update, grouping, columnId);
  // While a take runs, a click is also written to it. It still previews as usual.
  const recordComp = columnId => {
    const item = makeCompPlaylistItem(grouping, hasColumns(grouping) ? columnId : null);
    if (item) recordEvent({ type: 'comp', item, fade: { ms: store.timing.fadeMs, kind: 'blend' } });
  };
  const recordCell = (columnId, row) => {
    const cell = layerCell(views.get(columnId), row);
    if (cell.kind === 'look' && cell.swatchId) recordEvent({ type: 'cell', layerId: row.id, swatchId: cell.swatchId, fadeMs: store.timing.fadeMs });
  };
  const selectLayerCell = (columnId, row) => {
    if (performing) recordCell(columnId, row);
    playColumn(columnId);
    setPatternTarget({ groupingId: gid, columnId, layerId: row.id });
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
        now.update(current => setCellLook(current, now.gid, columnId, rowId, { swatchId }, { onTop: true }));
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
  const chips = useMemo(() => layerChips(grouping, strips, state.gpioColors), [grouping, strips, state.gpioColors]);
  const usedOnTimeline = useMemo(() => {
    const used = new Set();
    for (const moment of store.timeline.moments) {
      if (moment.type === 'comp' && moment.groupingId === gid) used.add(moment.columnId || firstColumnId(grouping));
    }
    return used;
  }, [store.timeline.moments, gid, grouping]);

  if (!grouping) return null;
  const fit = columns.length <= FIT_ROOMY ? 'roomy' : columns.length <= FIT_MID ? 'mid' : 'tiny';
  const widthOf = column => (fit === 'roomy' ? 'var(--comp-chip-w-roomy)' : column.id === openId ? 'var(--comp-chip-w-open)' : fit === 'mid' ? 'var(--comp-chip-w-mid)' : 'var(--comp-chip-w-tiny)');
  const template = `var(--comp-gutter-w) ${columns.map(widthOf).join(' ')} var(--comp-add-w)`;
  const rowCount = overlayRows.length + layerRows.length;
  const joins = wireJoins(layerRows.map(row => chips.get(row.id)?.output ?? null));
  const columnClass = (column, last) => `${column.id === openId ? ' is-open-col' : ''}${last ? ' is-last-row' : ''}`;

  const swatchCell = (column, row, last) => {
    const cell = layerCell(views.get(column.id), row);
    const isOpen = column.id === openId;
    const label = (cell.kind === 'look' || cell.kind === 'off') ? (swatchLabel(groupings, cell.swatchId) || cell.swatchId) : '';
    const targeted = showTarget && patternTarget?.groupingId === gid && patternTarget.layerId === row.id && isOpen;
    const text = cell.kind === 'mirror' ? `Mirrors ${cell.name}` : cell.kind === 'follows' ? (cell.name ? `Follows ${cell.name}` : 'Plays as wired') : label;
    return (
      <button key={`${column.id}-${row.id}`} type="button" role="gridcell" data-grid-cell="" data-cell-kind="layer" data-column-id={column.id} data-row-id={row.id}
              className={`cg-cell${columnClass(column, last)}${targeted ? ' is-target' : ''}${cell.kind === 'off' ? ' is-off' : ''}${cell.kind === 'follows' || cell.kind === 'mirror' ? ' is-quiet' : ''}`}
              data-cell-label={`${row.name} in ${column.name}`} data-testid={`comp-cell-${column.id}-${row.id}`} data-playing={isOpen ? 'true' : undefined} data-state={cell.kind}
              data-swatch-id={cell.swatchId || undefined} title={`${row.name} in ${column.name}: ${text}`} aria-label={`${row.name} in ${column.name}: ${text}`}
              onClick={() => selectLayerCell(column.id, row)}
              onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'cell', x: event.clientX, y: event.clientY, column, row, cell }); }}>
        {(cell.kind === 'look' || cell.kind === 'off') && <i className="cg-bar" style={{ background: swatchGradient(groupings, cell.swatchId) || undefined }} aria-hidden="true"/>}
        {(cell.kind === 'follows' || cell.kind === 'mirror') && <i className="cg-bar cg-bar--quiet" aria-hidden="true"/>}
        {isOpen && <span className="cg-name">{text}</span>}
      </button>
    );
  };

  const overlayCell = (column, row, last) => {
    const overlay = (views.get(column.id)?.overlays || []).find(item => item.id === row.id) || null;
    const isOpen = column.id === openId;
    const common = {
      key: `${column.id}-${row.id}`, type: 'button', role: 'gridcell', 'data-grid-cell': '', 'data-cell-kind': 'overlay', 'data-column-id': column.id, 'data-row-id': row.id,
      'data-cell-label': `${row.name} in ${column.name}`, 'data-testid': `comp-cell-${column.id}-${row.id}`, 'data-playing': isOpen ? 'true' : undefined,
      'data-new': mark && mark.groupingId === gid && mark.columnId === column.id && mark.rowId === row.id ? 'true' : undefined,
    };
    if (!overlay) {
      const title = isOpen ? `${row.name}: paint or drop a take` : `${row.name} in ${column.name}: off`;
      return (
        <button className={`cg-cell is-empty${columnClass(column, last)}`} {...common} data-state={isOpen ? 'paint' : 'off'} title={title} aria-label={title}
                onClick={() => (isOpen ? openPaintLive(grouping) : selectOverlayCell(column.id, row, false))}
                onContextMenu={event => event.preventDefault()}><i className="cg-bar cg-bar--empty" aria-hidden="true"/></button>
      );
    }
    const note = overlay.hidden ? 'Off' : overlayCellNote(overlay);
    const selected = isOpen && selectedOverlay?.groupingId === gid && selectedOverlay.overlayId === row.id;
    const title = `${row.name} in ${column.name}: ${overlayDefaultName(overlay.picture)}${note ? `, ${note}` : ''}`;
    return (
      <button className={`cg-cell${overlay.hidden ? ' is-off' : ''}${selected ? ' is-selected' : ''}${columnClass(column, last)}`} {...common} data-state={overlay.hidden ? 'off' : 'on'}
              title={title} aria-label={title}
              onClick={() => selectOverlayCell(column.id, row, true)}
              onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'cell', x: event.clientX, y: event.clientY, column, row, overlay }); }}>
        <i className="cg-bar" style={{ background: placedLookGradient(overlay.picture, overlay.effects || null) }} aria-hidden="true"/>
        {isOpen && <span className="cg-name">{overlayDefaultName(overlay.picture)}</span>}
      </button>
    );
  };

  const chip = (column, index) => {
    const playing = column.id === openId;
    const shown = auditioned === column.id;
    const view = views.get(column.id);
    return (
      <div key={column.id} role="columnheader" ref={node => { if (node) headRefs.current.set(column.id, node); else headRefs.current.delete(column.id); }}
           className={`cg-chip-box${playing ? ' is-playing' : ''}${shown ? ' is-auditioning' : ''}${drag?.id === column.id ? ' is-dragging' : ''}${usedOnTimeline.has(column.id) ? ' is-used' : ''}`}
           data-testid={`comp-head-${column.id}`} data-column-id={column.id}
           data-playing={playing ? 'true' : undefined} data-used={usedOnTimeline.has(column.id) ? 'true' : undefined} tabIndex={0}
           title={`${column.name}. Click to play it. Double-click to rename. Drag to move it, or onto the Timeline.${usedOnTimeline.has(column.id) ? ' It is on the Timeline.' : ''}`}
           onPointerDown={event => { setAudition(null); headerDown(event, column, index); }}
           onPointerEnter={() => { if (!playing && !drag && !performing) setAudition(column.id); }}
           onPointerLeave={() => setAudition(null)}
           onClick={() => { if (!suppressClick.current && renaming !== column.id) { if (performing) recordComp(column.id); playColumn(column.id); } }}
           onDoubleClick={() => setRenaming(column.id)}
           onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'column', x: event.clientX, y: event.clientY, column }); }}
           onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); if (performing) recordComp(column.id); playColumn(column.id); } }}>
        <span className="cg-spine" aria-hidden="true">
          {layerRows.map(row => {
            const cell = layerCell(view, row);
            const colour = cell.kind === 'look' ? middleColour(groupings, cell.swatchId) : null;
            return <i key={row.id} style={colour ? { background: colour } : undefined} className={cell.kind === 'look' ? undefined : 'is-quiet'}/>;
          })}
        </span>
        {renaming === column.id
          ? <NameField value={column.name} label={`New name for ${column.name}`} onCommit={name => renameComp(column.id, name)} onDone={() => setRenaming(null)}/>
          : <span className="cg-chip-name" data-testid={`comp-name-${column.id}`}>{column.name}</span>}
        {usedOnTimeline.has(column.id) && <i className="cg-used" aria-hidden="true"><LwIcon name="clips" size={14}/></i>}
        {playing && <i className="cg-live-dot" data-testid={`comp-live-${column.id}`} title="Playing on the piece" aria-label="Playing on the piece"/>}
      </div>
    );
  };

  return (
    <section className={`cg${open ? ' is-open' : ''}`} data-testid="comps-grid" data-open={open ? 'true' : 'false'} data-view={view} data-fit={fit} aria-label="Comps">
      <div className="cg-scroll" id="comps-grid-body" ref={bodyRef} data-testid="comps-grid-body">
        <div className="cg-table" role="grid" aria-label="Comps" style={{ gridTemplateColumns: template }}>
          <div className="cg-gutter cg-gutter--bar" data-testid="comps-grid-bar">
            {!pinOpen && <button type="button" className={`tl-btn tl-disclose${open ? ' is-open' : ''}`} data-testid="comps-grid-toggle" aria-expanded={open} aria-controls="comps-grid-body"
                    aria-label={open ? 'Fold the Comps sheet' : 'Unfold the Comps sheet'} title={open ? 'Fold the Comps sheet' : 'Unfold the Comps sheet'}
                    onClick={() => setCompsGridOpen(!open)}>{CHEVRON}</button>}
            <span className="pnl-title cg-title">Comps</span>
          </div>
          {columns.map((column, index) => chip(column, index))}
          <button type="button" className="cg-add" data-testid="comp-add" aria-label="Add a comp" title="Add a comp, a copy of the one playing" onClick={addCompColumn}><LwIcon name="plus" size={14}/></button>

          {open && overlayRows.map((row, index) => (
            <Fragment key={row.id}>
              <span className="cg-label cg-label--overlay" role="rowheader" title={row.name}><i className="cg-film" aria-hidden="true"><LwIcon name="film" size={12}/></i><span className="cg-label-name">{row.name}</span></span>
              {columns.map(column => overlayCell(column, row, index === overlayRows.length - 1 && layerRows.length === 0))}
              <span/>
            </Fragment>
          ))}
          {open && layerRows.map((row, index) => {
            const chip = chips.get(row.id);
            return (
              <Fragment key={row.id}>
                <span className="cg-label cg-label--wired" role="rowheader" title={row.name}>
                  <WireLine chip={chip} join={joins[index]}/>
                  <WireIndent depth={row.depth}/>
                  <WireChip chip={chip}/>
                  <span className="cg-label-name">{row.name}</span>{row.sides > 0 && <b className="cg-tag" title={`Kaleidoscope, ${row.sides} sides`}>{'\u2726'}{row.sides}</b>}
                </span>
                {columns.map(column => swatchCell(column, row, index === layerRows.length - 1))}
                <span/>
              </Fragment>
            );
          })}
          {open && (
            <div className="cg-foot-row" data-testid="comps-grid-summary" data-rows={rowCount}>
              <button type="button" className="cg-paint-row" data-testid="comp-paint-row" title="Paint a new row" aria-label="Paint a new row" onClick={() => openPaintLive(grouping)}>+</button>
              <span className="cg-foot">{gridSummary({ takes, comps: columns.length })}</span>
            </div>
          )}
        </div>
      </div>
      <button type="button" className={`tl-btn cg-all-btn${view === 'all' ? ' is-on' : ''}`} data-testid="comps-view-all" aria-pressed={view === 'all'}
              aria-label="Show every comp as its own board" title={view === 'all' ? 'Back to the open comp' : 'Show every comp as its own board'}
              onClick={() => setCompsView(view === 'all' ? 'strip' : 'all')}><LwIcon name="boards" size={14}/></button>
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
