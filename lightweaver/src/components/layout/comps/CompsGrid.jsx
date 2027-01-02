import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import './comps-grid.css';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { WHOLE_PIECE, activeGrouping, clearPatterns, findLayer, groupRows, layerRef, patternClickOf, patternStateOf, setPatternShown, stripRef, ungroupLayer } from '../../../lib/groupings.js';
import { physicalStrips } from '../../../lib/stripTwins.js';
import {
  activeColumnId, addColumn, columnView, columnsOf, firstColumnId, hasColumns, moveColumn, removeColumn, renameColumn, setCellLook, setOverlayCell,
} from '../../../lib/compColumns.js';
import { overlayDefaultName } from '../../../lib/overlays.js';
import { placedFitStrips, placedLookFromSwatch, placedLookGradient } from '../../../lib/placedSwatches.js';
import { takeList } from '../../../lib/paintTake.js';
import { renamePlaylistComps } from '../../../lib/playlistArrangements.js';
import {
  WHOLE_ROW, allComps, gridLayerRows, gridOverlayRows, gridStripRows, gridSummary, headerDropIndex, layerCell, overlayCellNote, patternRowOf,
} from '../../../lib/compGrid.js';
import { keepComp, setColumnLocked } from '../../../lib/compLock.js';
import { swatchColours, swatchGradient, swatchLabel } from '../timeline/timelineColours.js';
import { layerChips, wireJoins } from '../timeline/layerChips.js';
import { WireChip, WireIndent, WireLine } from './WireMark.jsx';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { useTimelineStore } from '../timeline/useTimelineStore.js';
import { useTimelineEngagementState } from '../timeline/timelineEngagement.js';
import { MenuItem, MenuRule, PopMenu } from '../timeline/TimelineMenus.jsx';
import { NameField } from '../layers/WiringPanel.jsx';
import { selectOverlay, useSelectedOverlay } from '../layers/overlayStore.js';
import { openPaintLive } from '../canvas/PaintLiveBar.jsx';
import {
  setAudition, setCompsGridOpen, setCompsView, useAudition, useCompsGridOpen, useCompsView, useGridMark,
} from './compsGridStore.js';
import { PieceCanvas } from './PieceCanvas.jsx';
import { frameOfColumn } from './useCompFrames.js';
import { playComp } from './playComp.js';
import { recordEvent, usePerform } from '../timeline/performStore.js';
import { makeCompPlaylistItem } from '../../../lib/cardPlaylist.js';
import { useFollow } from '../../../lib/followState.js';
import { claimEditor } from '../../../lib/editorControl.js';
import { getCardLinkState } from '../../../lib/cardLink.js';
import { resumeEditor } from '../../../lib/installedLook.js';
import { useRowSelection } from './rowSelectionStore.js';
import { WhatPlays } from './WhatPlays.jsx';

const CHEVRON = <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const GROUP = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4.6 2.6H2.4v10.8h2.2M11.4 2.6h2.2v10.8h-2.2M5.4 5.6h5.2M5.4 8h5.2M5.4 10.4h5.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const ERASER = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M9.5 2.5 13.5 6.5 7 13H4.5L2.5 11zM5.75 6.25l4 4M7 13h6.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>;
const LOCK = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4 7.4h8v5.8H4zM5.6 7.4V5.2a2.4 2.4 0 0 1 4.8 0v2.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>;
const DRAG_PX = 6;
// With more strips than this, a layer's strips stay folded until asked for or selected.
const STRIPS_SHOWN = 24;

// The middle colour of a swatch: one stripe of a chip's spine.
const middleColour = (groupings, swatchId) => {
  const colours = swatchId ? swatchColours(groupings, swatchId) : [];
  return colours.length ? colours[Math.floor(colours.length / 2)] : null;
};
// A chip's stripes: one for a pattern over the whole piece, else one per layer (null: it plays nothing of its own).
export const spineColours = (groupings, view, rows) => {
  const colourOf = cell => (cell.kind === 'look' || (cell.kind === 'inside' && !cell.waiting) ? middleColour(groupings, cell.swatchId) : null);
  const whole = colourOf(layerCell(view, WHOLE_ROW));
  return whole ? [whole] : rows.map(row => colourOf(layerCell(view, row)));
};
const Spine = ({ colours }) => (
  <span className="cg-spine" aria-hidden="true">{colours.map((colour, index) => <i key={index} style={colour ? { background: colour } : undefined} className={colour ? undefined : 'is-quiet'}/>)}</span>
);
// A chip's mark: the piece itself, small, playing that comp (its spine until there are lights).
const ChipMark = ({ state, groupingId, columnId, strips, colours }) => {
  const frame = useMemo(() => (strips.length ? frameOfColumn(state, groupingId, columnId, strips, 4) : null), [state, groupingId, columnId, strips]);
  return frame ? <span className="cg-chip-pic" aria-hidden="true"><PieceCanvas strips={strips} frame={frame} tight/></span> : <Spine colours={colours}/>;
};
const FIT_ROOMY = 8;
const FIT_MID = 15;

/**
 * The Comps bar, the same on Layout and Patterns: one chip per comp (a spine of
 * one stripe per layer, then the name), every comp of the piece in one list.
 * Unfolded it is the sheet: the whole piece, then its layers down, comps across.
 * A comp is a column (lib/compColumns.js). Click a chip to play that comp; click
 * a cell to select that row in that comp; drop a swatch or a take on a cell to
 * set it. Plus locks the original and opens the new copy for naming and editing
 * (lib/compLock.js). Comps that divide the piece
 * into other layers show their chip only; their rows come with them when played.
 * `onAll` shows every comp somewhere else than on the canvas (Patterns).
 */
export function CompsGrid({ state, showTarget = false, pinOpen = false, onAll = null, allShown = false, hasEarlierLooks = false, onChooseComp }) {
  const follow = useFollow();
  const timeline = useTimelineEngagementState();
  const storeOpen = useCompsGridOpen();
  // On Patterns the sheet is always unfolded, and Layout's own folded/unfolded choice is left alone.
  const open = pinOpen || storeOpen;
  const view = useCompsView();
  const viewingAll = onAll ? allShown : view === 'all';
  const allLabel = hasEarlierLooks ? 'Show all comps and earlier looks' : 'Show every comp as its own board';
  const auditioned = useAudition();
  const { projectId, projectLifecycle, setStandaloneController } = useProject();
  const strips = useMemo(() => physicalStrips(state.strips || []), [state.strips]);
  const [groupings, update, saved] = useGroupings(projectId, strips, showTarget && !state.offered ? null : state.offered || state);
  const suggested = groupings !== saved;
  const onPiece = !suggested && follow.state === 'follows' && follow.who === (showTarget ? 'patterns' : 'arrange')
    && (showTarget || !timeline.engaged);
  const selectedLabel = onPiece ? 'Playing on the piece' : 'Selected in Studio';
  const store = useTimelineStore();
  const grouping = activeGrouping(groupings);
  const mark = useGridMark();
  const selectedOverlay = useSelectedOverlay();
  const [selection, setRowSelection] = useRowSelection(projectId, projectLifecycle.generation);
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
  const sheetRows = useMemo(() => (layerRows.length ? [WHOLE_ROW, ...layerRows] : []), [layerRows]);
  const comps = useMemo(() => allComps(groupings), [groupings]);
  // On Patterns the strips are rows too, under their layer. Many strips start folded away.
  const stripRows = useMemo(() => (showTarget ? gridStripRows(grouping, strips) : new Map()), [showTarget, grouping, strips]);
  const stripCount = useMemo(() => [...stripRows.values()].reduce((sum, rows) => sum + rows.length, 0), [stripRows]);
  const [stripsOpen, setStripsOpen] = useState({}); // layer id -> the owner's own choice
  // The selected rows of this arrangement, the whole piece when nothing is.
  const refs = selection?.groupingId === gid ? selection.refs : [];
  const isSelected = ref => (refs.length ? refs.includes(ref) : ref === layerRef(WHOLE_PIECE));
  // A layer that holds one strip has no row for it here: that strip marks the layer's row.
  const rowSelected = id => isSelected(layerRef(id)) || (showTarget && !stripRows.has(id) && refs.length > 0
    && (findLayer(grouping, id)?.children || []).some(node => node.stripId && refs.includes(stripRef(node.stripId))));
  const showsStrips = layerId => stripsOpen[layerId] ?? (stripCount <= STRIPS_SHOWN || (stripRows.get(layerId) || []).some(row => refs.includes(row.ref)));
  const live = refs.length > 1 ? layerRows.filter(row => refs.includes(layerRef(row.id))) : []; // layers chosen together can become one group
  const views = useMemo(() => new Map(columns.map(column => [column.id, columnView(groupings, gid, column.id)])), [groupings, gid, columns]);
  const takes = takeList(groupings).length;

  const perform = usePerform();
  const performing = perform.phase !== 'idle';
  const playColumn = columnId => playComp(update, grouping, columnId);
  const playHeader = (columnId, event) => {
    if (!performing && columnId !== openId) onChooseComp?.(gid, columnId, event);
    if (performing) recordComp(columnId);
    playColumn(columnId);
    // Playing the already selected comp is deliberate, even when it
    // changes nothing in the project and creates no edit for autosave.
    const cardId = getCardLinkState().card?.id;
    void claimEditor(cardId, projectId, showTarget ? 'pattern' : 'layout').then(generation => {
      if (generation !== null) resumeEditor(cardId, projectId);
    });
  };
  // While a take runs, a click is also written to it. It still previews as usual.
  const recordComp = columnId => {
    const item = makeCompPlaylistItem(grouping, hasColumns(grouping) ? columnId : null);
    if (item) recordEvent({ type: 'comp', item, fade: { ms: store.timing.fadeMs, kind: 'blend' } });
  };
  const recordCell = (columnId, row) => {
    const cell = layerCell(views.get(columnId), row);
    if (cell.kind === 'look' && cell.swatchId) recordEvent({ type: 'cell', layerId: row.id, swatchId: cell.swatchId, fadeMs: store.timing.fadeMs });
  };
  // Ctrl-click adds a row to the selection or takes it out; a plain click selects one.
  const selectRef = (ref, event) => {
    const more = event && (event.ctrlKey || event.metaKey || event.shiftKey) && ref !== layerRef(WHOLE_PIECE);
    const kept = refs.filter(item => item !== layerRef(WHOLE_PIECE));
    setRowSelection({ groupingId: gid, by: 'sheet', refs: !more ? [ref] : kept.includes(ref) ? kept.filter(item => item !== ref) : [...kept, ref] });
  };
  const selectLayerCell = (columnId, row, event = null) => {
    if (performing) recordCell(columnId, row);
    playColumn(columnId);
    selectRef(layerRef(row.id), columnId === openId ? event : null);
    selectOverlay(null);
    if (event && (event.ctrlKey || event.metaKey || event.shiftKey)) return;
    window.dispatchEvent(new CustomEvent('lw:reveal', { detail: { groupingId: gid, ref: layerRef(row.id) } }));
  };
  const selectOverlayCell = (columnId, row, filled) => {
    playColumn(columnId);
    if (filled) selectOverlay(gid, row.id);
  };
  const keepOpenComp = () => {
    let copyId = null;
    update(current => { const result = keepComp(current, gid); copyId = result.columnId; return result.state; });
    if (copyId) setRenaming(copyId);
  };
  // One click on a row's square: play its pattern over what is there, or hand the row back.
  const toggleRow = row => {
    const click = patternClickOf(views.get(openId), layerRef(row.id));
    if (click) update(current => setPatternShown(current, gid, layerRef(row.id), click === 'show'));
  };
  const pickLabel = (event, row) => {
    selectLayerCell(openId, row, event);
  };
  const groupPicked = () => {
    let made = null;
    update(current => { const result = groupRows(current, gid, { refs: live.map(row => layerRef(row.id)) }); made = result.layerId; return result.state; });
    if (made) setRowSelection({ groupingId: gid, by: 'sheet', refs: [layerRef(made)] });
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
        now.update(current => setCellLook(current, now.gid, columnId, patternRowOf(current.groupings.find(item => item.id === now.gid), rowId), { swatchId }, { onTop: true }));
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

  // The comp that plays is always in view, whichever page or key opened it.
  useEffect(() => { headRefs.current.get(openId)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [gid, openId]);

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
  const fit = comps.length <= FIT_ROOMY ? 'roomy' : comps.length <= FIT_MID ? 'mid' : 'tiny';
  const widthOf = ({ groupingId, column }) => (fit === 'roomy' ? 'var(--comp-chip-w-roomy)' : groupingId === gid && column.id === openId ? 'var(--comp-chip-w-open)' : fit === 'mid' ? 'var(--comp-chip-w-mid)' : 'var(--comp-chip-w-tiny)');
  const template = `var(--comp-gutter-w) ${comps.map(widthOf).join(' ')} var(--comp-add-w)`;
  const nested = layerRows.some(row => row.depth > 0);
  const joins = wireJoins(layerRows.map(row => chips.get(row.id)?.output ?? null));
  // One slot per comp of the list; the rows are the open comp's layers, so the others have none.
  const acrossRow = (row, cell) => comps.map(({ groupingId, column }) => (groupingId === gid ? cell(column, row) : <span key={`${groupingId}-${column.id}`}/>));
  const columnClass = (column, last) => `${column.id === openId ? ' is-open-col' : ''}${last ? ' is-last-row' : ''}`;

  const swatchCell = (column, row, last) => {
    const cell = layerCell(views.get(column.id), row);
    const isOpen = column.id === openId;
    // Kept but not playing: 'waiting' under another pattern, or 'hidden'.
    const now = cell.kind === 'off' ? patternStateOf(views.get(column.id), layerRef(row.id)) : cell.waiting ? 'waiting' : '';
    const whole = row.id === WHOLE_PIECE;
    const label = (cell.kind === 'look' || cell.kind === 'off') ? (swatchLabel(groupings, cell.swatchId) || cell.swatchId) : '';
    const targeted = showTarget && isOpen && rowSelected(row.id);
    const text = cell.kind === 'mirror' ? `Mirrors ${cell.name}` : cell.kind === 'inside' ? 'Own patterns' : cell.kind === 'follows' ? (whole ? (isOpen && showTarget ? 'Click a pattern' : '') : cell.name ? `Follows ${cell.name}` : 'Plays as wired') : label;
    const square = isOpen && (cell.kind === 'look' || cell.kind === 'off') ? patternClickOf(views.get(column.id), layerRef(row.id)) : null;
    const says = `${row.name} in ${column.name}${text ? `: ${text}` : ''}${now ? `, ${now}` : ''}`;
    return (
      <button key={`${column.id}-${row.id}`} type="button" role="gridcell" data-grid-cell="" data-cell-kind="layer" data-column-id={column.id} data-row-id={row.id}
              className={`cg-cell${columnClass(column, last)}${targeted ? ' is-target' : ''}${now === 'waiting' ? ' is-waiting' : now ? ' is-off' : ''}${cell.kind === 'follows' || cell.kind === 'mirror' ? ' is-quiet' : ''}`}
              data-pattern-state={now || (cell.kind === 'look' ? 'playing' : undefined)} data-cell-label={`${row.name} in ${column.name}`} data-testid={`comp-cell-${column.id}-${row.id}`} data-playing={isOpen ? 'true' : undefined} data-state={cell.kind}
              data-swatch-id={cell.swatchId || undefined} title={says} aria-label={says}
              onClick={event => { if (square && event.target.closest('.cg-bar')) toggleRow(row); else selectLayerCell(column.id, row, event); }}
              onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'cell', x: event.clientX, y: event.clientY, column, row, cell }); }}>
        {(cell.kind === 'look' || cell.kind === 'off' || cell.kind === 'inside') && <i className={`cg-bar${square ? ' is-switch' : ''}`} data-testid={isOpen ? `comp-square-${row.id}` : undefined} title={square === 'show' ? 'Click to play it' : square === 'hide' ? 'Click to hide it and play what is underneath' : undefined} style={{ background: swatchGradient(groupings, cell.swatchId) || undefined }} aria-hidden="true"/>}
        {(cell.kind === 'follows' || cell.kind === 'mirror') && (!whole || isOpen) && <i className={`cg-bar ${whole ? 'cg-bar--empty' : 'cg-bar--quiet'}`} aria-hidden="true"/>}
        {isOpen && <span className="cg-name">{text}</span>}
      </button>
    );
  };

  // A strip: what it plays, its own or its layer's.
  const stripCell = (column, row) => {
    const isOpen = column.id === openId;
    const view = views.get(column.id);
    const own = view?.stripLooks?.[row.id]?.swatchId || '';
    const now = own ? patternStateOf(view, row.ref) : '';
    const text = own ? swatchLabel(groupings, own) || own : row.parentName ? `Follows ${row.parentName}` : 'Plays as wired';
    const click = isOpen && own ? patternClickOf(view, row.ref) : null;
    const says = `${row.name} in ${column.name}: ${text}${now === 'waiting' ? ', waiting' : ''}`;
    return (
      <button key={`${column.id}-${row.ref}`} type="button" role="gridcell" data-testid={`comp-strip-cell-${column.id}-${row.id}`} data-swatch-id={own || undefined}
              data-pattern-state={now || undefined} data-playing={isOpen ? 'true' : undefined} title={says} aria-label={says}
              className={`cg-cell${columnClass(column, false)}${isOpen && isSelected(row.ref) ? ' is-target' : ''}${now === 'waiting' ? ' is-waiting' : ''}${own ? '' : ' is-quiet'}`}
              onClick={event => {
                if (click === 'show' && event.target.closest('.cg-bar')) { update(current => setPatternShown(current, gid, row.ref, true)); return; }
                if (!isOpen) playColumn(column.id);
                selectRef(row.ref, isOpen ? event : null);
              }}>
        <i className={`cg-bar${own ? (click === 'show' ? ' is-switch' : '') : ' cg-bar--quiet'}`} style={own ? { background: swatchGradient(groupings, own) } : undefined} aria-hidden="true"/>
        {isOpen && <span className="cg-name">{text}</span>}
      </button>
    );
  };
  const stripLine = (row, depth, chip) => (
    <Fragment key={row.ref}>
      <span className={`cg-label cg-label--wired cg-label--strip${isSelected(row.ref) ? ' is-picked' : ''}`} role="rowheader" data-testid={`comp-strip-${row.id}`} aria-selected={isSelected(row.ref)}
            title={`${row.name}. Ctrl-click to select more rows.`} onClick={event => selectRef(row.ref, event)}>
        <WireLine chip={chip} join={{ up: true, down: true }}/>
        <WireIndent depth={depth}/>
        <span className="cg-label-name">{row.name}</span>
      </span>
      {acrossRow(row, column => stripCell(column, row))}
      <span/>
    </Fragment>
  );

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

  // A comp that divides the piece into other layers: its chip plays it, and the sheet then shows its rows.
  const otherChip = (groupingId, column, solo) => {
    const other = groupings.groupings.find(item => item.id === groupingId);
    const view = columnView(groupings, groupingId, column.id);
    const play = () => playComp(update, other, column.id, { otherArrangement: true });
    return (
      <div key={`${groupingId}-${column.id}`} role="columnheader" className="cg-chip-box is-other" tabIndex={0} data-testid={`comp-other-${groupingId}-${column.id}`}
           data-locked={column.locked ? 'true' : undefined} title={`${column.name}${solo ? '' : `, in ${other.name}`}. Click to play it.`} onClick={play}
           onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); play(); } }}>
        <ChipMark state={groupings} groupingId={groupingId} columnId={column.id} strips={strips} colours={spineColours(groupings, view, gridLayerRows(other))}/>
        <span className="cg-chip-name">{column.name}</span>
        {column.locked && <i className="cg-lock" aria-hidden="true">{LOCK}</i>}
      </div>
    );
  };

  const chip = ({ groupingId, column, solo }) => {
    const mine = groupingId === gid;
    if (!mine) return otherChip(groupingId, column, solo);
    const index = columns.findIndex(item => item.id === column.id);
    const playing = column.id === openId;
    const shown = auditioned === column.id;
    const view = views.get(column.id);
    return (
      <div key={`${gid}-${column.id}`} role="columnheader" ref={node => { if (node) headRefs.current.set(column.id, node); else headRefs.current.delete(column.id); }}
           className={`cg-chip-box${playing ? ' is-playing' : ''}${shown ? ' is-auditioning' : ''}${drag?.id === column.id ? ' is-dragging' : ''}${usedOnTimeline.has(column.id) ? ' is-used' : ''}`}
           data-testid={`comp-head-${column.id}`} data-column-id={column.id}
           data-playing={playing ? 'true' : undefined} data-locked={column.locked ? 'true' : undefined} data-used={usedOnTimeline.has(column.id) ? 'true' : undefined} tabIndex={0}
           title={`${column.name}. Click to play it. Double-click to rename. Drag to move it, or onto the Timeline.${usedOnTimeline.has(column.id) ? ' It is on the Timeline.' : ''}`}
           onPointerDown={event => { setAudition(null); headerDown(event, column, index); }}
           onPointerEnter={() => { if (!playing && !drag && !performing) setAudition(column.id); }}
           onPointerLeave={() => setAudition(null)}
           onClick={event => { if (!suppressClick.current && renaming !== column.id) playHeader(column.id, event); }}
           onDoubleClick={() => setRenaming(column.id)}
           onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'column', x: event.clientX, y: event.clientY, column }); }}
           onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); playHeader(column.id, event); } }}>
        <ChipMark state={groupings} groupingId={gid} columnId={column.id} strips={strips} colours={spineColours(groupings, view, layerRows)}/>
        {renaming === column.id
          ? <NameField value={column.name} label={`New name for ${column.name}`} onCommit={name => renameComp(column.id, name)} onDone={() => setRenaming(null)}/>
          : <span className="cg-chip-name" data-testid={`comp-name-${column.id}`}>{column.name}</span>}
        {column.locked && renaming !== column.id && <button type="button" className="cg-lock" data-testid={`comp-lock-${column.id}`} aria-label={`Unlock ${column.name}`}
                title="Locked in: changes go into a copy. Click to unlock it." onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); update(current => setColumnLocked(current, gid, column.id, false)); }}>{LOCK}</button>}
        {usedOnTimeline.has(column.id) && <i className="cg-used" aria-hidden="true"><LwIcon name="clips" size={14}/></i>}
        {playing && <i className="cg-live-dot" data-testid={`comp-live-${column.id}`} data-live={onPiece} title={selectedLabel} aria-label={selectedLabel}/>}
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
            <WhatPlays key={JSON.stringify([projectId, gid, openId])} screen={showTarget ? 'pattern' : 'layout'}
              groupings={groupings} strips={strips} update={update} follow={follow} store={store} suggested={suggested} compact={live.length > 1} />
            {live.length > 1 && <button type="button" className="tl-btn cg-group" data-testid="comp-group" aria-label={`Group ${live.length} rows`} title="Group them: one pattern plays across all of them" onClick={groupPicked}>{GROUP}</button>}
          </div>
          {comps.map(chip)}
          <button type="button" className="cg-add" data-testid="comp-add" aria-label="New comp" title="Lock this comp and name a new copy" onClick={keepOpenComp}><LwIcon name="plus" size={14}/></button>

          {open && overlayRows.map((row, index) => (
            <Fragment key={row.id}>
              <span className="cg-label cg-label--overlay" role="rowheader" title={row.name}><i className="cg-film" aria-hidden="true"><LwIcon name="film" size={12}/></i><span className="cg-label-name">{row.name}</span></span>
              {acrossRow(row, column => overlayCell(column, row, index === overlayRows.length - 1 && layerRows.length === 0))}
              <span/>
            </Fragment>
          ))}
          {open && sheetRows.map((row, at) => {
            if (row.id === WHOLE_PIECE) return (
              <Fragment key={row.id}>
                <span className="cg-label cg-label--whole" role="rowheader" title="One pattern over the whole piece" onClick={event => pickLabel(event, row)}><span className="cg-label-name">{row.name}</span>
                  <button type="button" className="tl-btn cg-clear" data-testid="comp-clear-all" disabled={grouping.patternsCleared === true} aria-label="Clear all patterns" title="Clear all patterns of this comp"
                          onClick={event => { event.stopPropagation(); update(current => clearPatterns(current, gid)); }}>{ERASER}</button></span>
                {acrossRow(row, column => swatchCell(column, row, false))}
                <span/>
              </Fragment>
            );
            const index = at - 1;
            const chip = chips.get(row.id);
            return (
              <Fragment key={row.id}>
                <span className={`cg-label cg-label--wired${rowSelected(row.id) ? ' is-picked' : ''}${nested && row.depth === 0 ? ' is-top' : ''}`} role="rowheader" data-testid={`comp-label-${row.id}`} aria-selected={rowSelected(row.id)}
                      title={`${row.name}. Ctrl-click to select more rows.`} onClick={event => pickLabel(event, row)}
                      onContextMenu={event => { event.preventDefault(); setMenu({ kind: 'row', x: event.clientX, y: event.clientY, row }); }}>
                  <WireLine chip={chip} join={joins[index]}/>
                  <WireIndent depth={row.depth + 1}/>
                  <WireChip chip={chip}/>
                  {stripRows.get(row.id)?.length > 0 && <button type="button" className={`cg-strips-fold${showsStrips(row.id) ? ' is-open' : ''}`} data-testid={`comp-strips-${row.id}`} aria-expanded={showsStrips(row.id)}
                          aria-label={showsStrips(row.id) ? `Fold the strips of ${row.name}` : `Show the strips of ${row.name}`}
                          onClick={event => { if (event.ctrlKey || event.metaKey || event.shiftKey) return; /* adding a row to the selection: the row takes it */ event.stopPropagation(); setStripsOpen(now => ({ ...now, [row.id]: !showsStrips(row.id) })); }}>{CHEVRON}</button>}
                  <span className="cg-label-name">{row.name}</span>{row.sides > 0 && <b className="cg-tag" title={`Kaleidoscope, ${row.sides} sides`}>{'\u2726'}{row.sides}</b>}
                </span>
                {acrossRow(row, column => swatchCell(column, row, index === layerRows.length - 1))}
                <span/>
                {showsStrips(row.id) && (stripRows.get(row.id) || []).map(strip => stripLine(strip, row.depth + 2, chip))}
              </Fragment>
            );
          })}
          {open && <span className="cg-foot" data-testid="comps-grid-summary">{gridSummary({ takes, comps: comps.length })}</span>}
        </div>
      </div>
      <button type="button" className={`tl-btn cg-all-btn${viewingAll ? ' is-on' : ''}`} data-testid="comps-view-all" aria-pressed={viewingAll}
              aria-label={allLabel} title={viewingAll ? 'Back to the open comp' : allLabel}
              onClick={() => (onAll ? onAll(!allShown) : setCompsView(view === 'all' ? 'strip' : 'all'))}><LwIcon name="boards" size={14}/></button>
      {menu?.kind === 'column' && (
        <PopMenu at={menu} label={`${menu.column.name} actions`} onClose={() => setMenu(null)} testId="comp-head-menu">
          <MenuItem testId="comp-menu-duplicate" onClick={() => {
            setMenu(null);
            let made = null;
            update(current => { const result = addColumn(current, gid, { copyFrom: menu.column.id, name: `${menu.column.name} copy` }); made = result.columnId; return result.state; });
            if (made) setRenaming(made);
          }}>Duplicate</MenuItem>
          <MenuItem testId="comp-menu-rename" onClick={() => { setMenu(null); setRenaming(menu.column.id); }}>Rename</MenuItem>
          <MenuItem testId="comp-menu-lock" onClick={() => {
            setMenu(null);
            const { id, locked } = menu.column;
            // The one comp of an arrangement has nowhere to go on: locking it is New.
            if (hasColumns(grouping)) update(current => setColumnLocked(current, gid, id, !locked)); else keepOpenComp();
          }}>{menu.column.locked ? 'Unlock' : 'Lock in'}</MenuItem>
          <MenuItem testId="comp-menu-timeline" onClick={() => { setMenu(null); addToTimeline(menu.column.id); }}>Add to Timeline</MenuItem>
          <MenuRule/>
          <MenuItem testId="comp-menu-delete" disabled={columns.length < 2} onClick={() => { setMenu(null); update(current => removeColumn(current, gid, menu.column.id)); }}>
            {columns.length < 2 ? 'Delete (the last comp stays)' : 'Delete'}
          </MenuItem>
        </PopMenu>
      )}
      {menu?.kind === 'row' && (
        <PopMenu at={menu} label={`${menu.row.name} actions`} onClose={() => setMenu(null)} testId="comp-row-menu">
          <MenuItem testId="comp-row-group" disabled={live.length < 2} onClick={() => { setMenu(null); groupPicked(); }}>{live.length < 2 ? 'Group (Ctrl-click more rows first)' : `Group ${live.length} rows`}</MenuItem>
          <MenuItem testId="comp-row-clear" onClick={() => { setMenu(null); update(current => clearPatterns(current, gid, (live.some(row => row.id === menu.row.id) ? live : [menu.row]).map(row => layerRef(row.id)))); }}>Clear patterns</MenuItem>
          <MenuItem testId="comp-row-ungroup" disabled={!menu.row.group} onClick={() => { setMenu(null); update(current => ungroupLayer(current, gid, menu.row.id)); }}>Ungroup</MenuItem>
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
