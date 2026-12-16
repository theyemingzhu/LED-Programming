import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addBuiltSwatch, customSwatches, setLayerLook, setStripLook, swatchOf } from '../../../lib/groupings.js';
import { starterRecipe } from '../../../lib/patternBuilder.js';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { tintPaletteForLook } from '../../../lib/previewColorModifiers.js';
import { PLACED_SWATCHES, isPlacedSwatchOn, placedLookGradient } from '../../../lib/placedSwatches.js';
import {
  LOOK_SPEED_SLIDER_MAX, LOOK_SPEED_SLIDER_MIN, lookSpeedToSliderValue, sliderValueToLookSpeed,
} from '../../../lib/controlScale.js';
import { DockBarTools, DockTitle, useDockGrouped } from './dock/PanelDock.jsx';
import { FlowRow } from './FlowRow.jsx';
import { FeelRow } from './FeelRow.jsx';
import { bandOfReact } from '../../../lib/soundSpread.js';
import { SoundMark, SoundRow, reactsToSound } from './SoundRow.jsx';

// The Pattern panel, laid out like Illustrator's Color panel. The swatches are
// light patterns instead of colours, and they are global swatches: picking one
// gives the selected layer that swatch, the bar under the swatches shows it
// moving, and double-clicking a swatch opens Swatch options, where its speed,
// brightness and hue live. Double-click the title bar to fold the panel away.
//
// Ranges and formats of the three settings match the Patterns screen (v3/lw-pattern.jsx):
//   Brightness 0.05 to 1, step 0.01, shown as a percentage
//   Speed      slider position 0 to 1000 (a log scale, see lib/controlScale.js),
//              shown as "1.00x"
//   Hue shift  -128 to 128, step 1, shown as the plain number

const COLLAPSED_KEY = 'lw_layout_pattern_panel_collapsed';
// Which tab is open, Swatches or Overlays, remembered per browser like the fold.
// The tab changes only when it is clicked, as in Illustrator's panel groups,
// with one exception: selecting an overlay opens Overlays so its settings show.
const TAB_KEY = 'lw_layout_pattern_panel_tab';
const TABS = [
  { id: 'swatches', label: 'Swatches' },
  { id: 'overlays', label: 'Overlays' },
];
const RECENT_KEY = 'lw_layout_recent_patterns';
const RECENT_MAX = 12;
// How the swatches are laid out, remembered per browser like Illustrator's Swatches panel:
// big thumbnails, small thumbnails, or a list that shows each pattern's name.
const VIEW_KEY = 'lw_pattern_swatch_view_v1';
const VIEWS = [
  { id: 'large', label: 'Grid large' },
  { id: 'small', label: 'Grid small' },
  { id: 'list', label: 'List' },
];
const VIEW_IDS = VIEWS.map(item => item.id);
const LIST_RECENT_W = 28; // a recent chip in the list view, in px (7 x the 4px space-1)
// The swatch box is resizable, in rows of swatches. The stored size counts a row as 33px,
// which is only a unit: the real row height (chip plus gap) is measured, so the box always
// holds whole rows in every view and a click that changes the content never moves the panel.
const SWATCH_H_KEY = 'lw_layout_pattern_swatch_h';
const SWATCH_ROW = 33;
// Zero rows is allowed: the panel is then its title bar and preview strip, and Layers has the room.
const SWATCH_H_MIN = 0;
const SWATCH_H_MAX = 20 * SWATCH_ROW;
const SWATCH_H_DEFAULT = 2 * SWATCH_ROW;
const clampSwatchH = value => Math.min(SWATCH_H_MAX, Math.max(SWATCH_H_MIN, Math.round(value)));

export const DEFAULT_LOOK = { speed: 1, brightness: 1, hueShift: 0 };

export const patternGradient = (pattern, look) => (pattern?.pal?.length ? `linear-gradient(90deg, ${tintPaletteForLook(pattern.pal, look).join(', ')})` : undefined);

function readCollapsed() {
  try { return window.localStorage.getItem(COLLAPSED_KEY) === '1'; } catch { return false; }
}
function writeCollapsed(value) {
  try { window.localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0'); } catch { /* Kept in memory for this visit. */ }
}
function readTab() {
  try { return window.localStorage.getItem(TAB_KEY) === 'overlays' ? 'overlays' : 'swatches'; } catch { return 'swatches'; }
}
function writeTab(value) {
  try { window.localStorage.setItem(TAB_KEY, value); } catch { /* Kept in memory for this visit. */ }
}
function readRecent() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string' && (REAL_PATTERN_BY_ID.has(id) || /^s\d+$/.test(id))).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
function readView() {
  try { const value = window.localStorage.getItem(VIEW_KEY); return VIEW_IDS.includes(value) ? value : 'large'; } catch { return 'large'; }
}
function writeView(value) {
  try { window.localStorage.setItem(VIEW_KEY, value); } catch { /* Kept in memory for this visit. */ }
}
function readSwatchH() {
  try {
    const raw = window.localStorage.getItem(SWATCH_H_KEY);
    const value = raw == null ? NaN : Number(raw);
    return Number.isFinite(value) ? clampSwatchH(value) : SWATCH_H_DEFAULT;
  } catch { return SWATCH_H_DEFAULT; }
}
function writeSwatchH(value) {
  try { window.localStorage.setItem(SWATCH_H_KEY, String(value)); } catch { /* Kept in memory for this visit. */ }
}
function writeRecent(list) {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* Kept in memory for this visit. */ }
}

// The recently used patterns, newest first. It lives in the hook so the Layers
// panel can record a pattern dropped on a row as well as one clicked here.
export function useRecentPatterns() {
  const [recent, setRecent] = useState(readRecent);
  const push = swatchId => {
    setRecent(current => {
      const next = [swatchId, ...current.filter(id => id !== swatchId)].slice(0, RECENT_MAX);
      writeRecent(next);
      return next;
    });
  };
  return [recent, push];
}

const Icon = {
  chevron: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>,
  new: <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M8 5.5v5M5.5 8h5"/></svg>,
  explore: <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2" y="9.5" width="4.5" height="4.5" rx="1"/><path d="M11.75 9v5M9.25 11.5h5"/></svg>,
  edit: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 13 .6-2.8 6.9-6.9a1.4 1.4 0 0 1 2 0l.2.2a1.4 1.4 0 0 1 0 2l-6.9 6.9z"/><path d="m9.5 4.5 2 2"/></svg>,
  copy: <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M5.5 5.5v-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"/></svg>,
  bin: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5v-1.5h3v1.5"/><path d="m4.2 4.5.7 8.5h6.2l.7-8.5M6.8 7v4M9.2 7v4"/></svg>,
  'view-large': <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/></svg>,
  'view-small': <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="2.6" height="2.6" rx=".6"/><rect x="6.7" y="2" width="2.6" height="2.6" rx=".6"/><rect x="11.4" y="2" width="2.6" height="2.6" rx=".6"/><rect x="2" y="6.7" width="2.6" height="2.6" rx=".6"/><rect x="6.7" y="6.7" width="2.6" height="2.6" rx=".6"/><rect x="11.4" y="6.7" width="2.6" height="2.6" rx=".6"/><rect x="2" y="11.4" width="2.6" height="2.6" rx=".6"/><rect x="6.7" y="11.4" width="2.6" height="2.6" rx=".6"/><rect x="11.4" y="11.4" width="2.6" height="2.6" rx=".6"/></svg>,
  'view-list': <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="3" height="2.4" rx=".6"/><path d="M7 4.2h7"/><rect x="2" y="6.8" width="3" height="2.4" rx=".6"/><path d="M7 8h7"/><rect x="2" y="10.6" width="3" height="2.4" rx=".6"/><path d="M7 11.8h7"/></svg>,
};

// A labelled range input with its value in mono text on the right. `prefix`
// picks the class family so the panel and the dialog can each style it.
export function LookSlider({ prefix, label, testId, value, min, max, step, shown, disabled, onChange }) {
  return (
    <label className={`${prefix}-slider`}>
      <span className={`${prefix}-slider-label`}>{label}</span>
      <input type="range" data-testid={testId} min={min} max={max} step={step} value={value} disabled={disabled}
             aria-label={label} onChange={event => onChange(Number(event.target.value))}/>
      <span className={`${prefix}-slider-value`}>{shown}</span>
    </label>
  );
}

// The three look sliders for one look, as the Patterns screen words them.
export function LookSliders({ prefix, look, disabled, testIds = true, speedLabel = 'Speed', onChange }) {
  const current = look || { patternId: '', ...DEFAULT_LOOK };
  return (
    <>
      <LookSlider prefix={prefix} label={speedLabel} testId={testIds ? 'pattern-speed' : undefined} value={lookSpeedToSliderValue(current.speed)}
                  min={LOOK_SPEED_SLIDER_MIN} max={LOOK_SPEED_SLIDER_MAX} step={1} shown={`${current.speed.toFixed(2)}×`} disabled={disabled}
                  onChange={position => onChange({ speed: sliderValueToLookSpeed(position) })}/>
      <LookSlider prefix={prefix} label="Brightness" testId={testIds ? 'pattern-brightness' : undefined} value={current.brightness}
                  min={0.05} max={1} step={0.01} shown={`${Math.round(current.brightness * 100)}%`} disabled={disabled}
                  onChange={brightness => onChange({ brightness })}/>
      <LookSlider prefix={prefix} label="Hue" testId={testIds ? 'pattern-hue' : undefined} value={current.hueShift}
                  min={-128} max={128} step={1} shown={String(current.hueShift)} disabled={disabled}
                  onChange={hueShift => onChange({ hueShift })}/>
    </>
  );
}

// target is one of:
//   { kind: 'none' }                      nothing, or several things, selected
//   { kind: 'layer', layer, path, parentName }
//   { kind: 'strip-in-layer', stripId, stripName, layerId, layerName, look, mirrorSource }
//   { kind: 'loose-strip', stripId, stripName, look, mirrorSource: null }
// Every layer and look in a target is RESOLVED (look.swatchId, patternId, speed...).
// A strip takes a pattern of its own (look). A strip inside a mirror layer cannot:
// mirrorSource is the layer it shows, and picking a pattern applies to that layer.
//
// swatchDrag, from the Layers panel: { handlers(swatchId, label), suppressClickRef, draggingId }.
// A swatch can be dragged onto a row; the Layers panel owns that drag.
// groupings is the whole record: it holds the swatches. onEditSwatch(swatchId)
// opens Swatch options (a double-click on a swatch).
//
// placed is the placed look (lib/placedLook.js), which plays over the artwork
// and belongs to no layer: { look, onToggle(swatch), onEdit(swatch), onOpen(), onOff(),
// handlers(swatch), draggingId, overlayId }. Its pictures have a tab of their own,
// Overlays, beside Swatches in the title bar, and the selected overlay's settings
// show only there. Without `placed` there are no tabs.
//
// flowLayer is the one selected layer that can take a Flow (lib/groupings.js layerCanFlow), or null.
export function PatternPanel({ groupings, groupingId, target, update, recent = [], onPicked, swatchDrag, onEditSwatch, onSwatchContext = null, swatchActions = null, placed = null, flowLayer = null, onExplore = null, beforeNew = null }) {
  const [collapsed, setCollapsedState] = useState(readCollapsed);
  const [hoverId, setHoverId] = useState(null);
  // The swatch focused by a click while nothing is selected: the name bar shows it and Feel and Sound edit it.
  const [focusId, setFocusId] = useState(null);
  const [swatchH, setSwatchHState] = useState(readSwatchH);
  const [view, setViewState] = useState(readView);
  const cycleView = () => {
    const next = VIEW_IDS[(VIEW_IDS.indexOf(view) + 1) % VIEW_IDS.length];
    setViewState(next);
    writeView(next);
  };
  const [tabState, setTabState] = useState(readTab);
  const tabbed = Boolean(placed);
  const tab = tabbed ? tabState : 'swatches';
  const setTab = value => { setTabState(value); writeTab(value); };
  const tabRefs = useRef({});
  const resizing = useRef(null); // { startY, startH, pointerId } while the handle is held
  const swatchBoxRef = useRef(null);
  const [rowPitch, setRowPitch] = useState(SWATCH_ROW); // real px per row: swatch height + gap
  const [recentCols, setRecentCols] = useState(8); // how many recent swatches fit the first row
  const setSwatchH = (value, save = true) => {
    const next = clampSwatchH(value);
    setSwatchHState(next);
    if (save) writeSwatchH(next);
  };

  // Measures one real row of swatches, again whenever the box changes width.
  useLayoutEffect(() => {
    const box = swatchBoxRef.current;
    if (!box) return undefined;
    const measure = () => {
      const first = box.querySelector(':scope > .ptn-swatch');
      if (!first) return;
      const gap = Number.parseFloat(window.getComputedStyle(box).rowGap) || 0;
      const pitch = first.getBoundingClientRect().height + gap;
      if (pitch > gap) setRowPitch(current => (Math.abs(current - pitch) < 0.05 ? current : pitch));
      // The first row holds as many recent swatches as the grid has columns; the list has no columns, so its row is counted by width.
      const columns = window.getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length;
      const style = window.getComputedStyle(box);
      const room = box.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      const fits = box.dataset.view === 'list' ? Math.floor((room + gap) / (LIST_RECENT_W + gap)) : columns;
      if (fits > 0) setRecentCols(current => (current === fits ? current : fits));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [collapsed, tab, view]);

  // A selected overlay's quick settings sit beside the side panel, over the
  // canvas edge, level with this bar: nothing in the panel moves or is covered.
  // They belong to the Overlays tab, so they show only while it is open.
  const floatAnchorRef = useRef(null);
  const [floatAt, setFloatAt] = useState(null);
  const floatOpen = Boolean(placed?.look && placed?.settings && !collapsed && tab === 'overlays');
  useLayoutEffect(() => {
    if (!floatOpen) { setFloatAt(null); return undefined; }
    const place = () => {
      const box = floatAnchorRef.current?.getBoundingClientRect();
      const side = floatAnchorRef.current?.closest('.lyr, [data-testid="layers-panel"]')?.getBoundingClientRect();
      if (!box || !side) return;
      const width = 300;
      const left = Math.max(8, side.left - width - 8);
      const top = Math.max(8, Math.min(box.top - 4, window.innerHeight - 140));
      setFloatAt(current => (current && current.left === left && current.top === top ? current : { position: 'fixed', left, top, width }));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [floatOpen]);

  const isStrip = target.kind === 'strip-in-layer' || target.kind === 'loose-strip';
  const mirrorSource = isStrip ? target.mirrorSource || null : null;
  // The layer being edited: the selected layer, or the layer a mirrored strip shows.
  const layer = target.kind === 'layer' ? target.layer : mirrorSource;
  // The strip being edited, when it can hold a pattern of its own.
  const stripId = isStrip && !mirrorSource ? target.stripId : null;
  const look = layer ? layer.look || null : isStrip ? target.look || null : null;
  const mirrors = target.kind === 'layer' && Boolean(target.layer.mirrorOf);
  const canPick = target.kind === 'layer' ? !mirrors : isStrip;

  // The selected swatch is kept in sight: when the view changes or another swatch becomes the
  // selected one, the box scrolls just enough to show it, under the pinned recent row.
  const selectedSwatchId = canPick ? look?.swatchId || '' : focusId || '';
  useLayoutEffect(() => {
    const box = swatchBoxRef.current;
    const chip = box?.querySelector(':scope > .ptn-swatch[aria-pressed="true"]');
    if (!box || !chip || tab !== 'swatches') return;
    const pinned = box.querySelector(':scope > .ptn-recent-row')?.getBoundingClientRect().height || 0;
    const boxRect = box.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    if (chipRect.top < boxRect.top + pinned) box.scrollTop -= boxRect.top + pinned - chipRect.top + 4;
    else if (chipRect.bottom > boxRect.bottom) box.scrollTop += chipRect.bottom - boxRect.bottom + 4;
  }, [view, selectedSwatchId, tab, collapsed]);

  const setCollapsed = value => { setCollapsedState(value); writeCollapsed(value); };

  // The one automatic switch: an overlay selected (none before, or a different
  // one) opens Overlays. Nothing switches back; the tab is the owner's to click.
  // While a swatch is being dragged the switch waits, so the drag keeps the
  // swatch it lifted.
  const overlayKey = placed?.look ? placed.overlayId || 'on' : '';
  const dragging = Boolean(swatchDrag?.draggingId || placed?.draggingId);
  const seenOverlay = useRef(overlayKey);
  useEffect(() => {
    if (!tabbed || dragging) return;
    const before = seenOverlay.current;
    seenOverlay.current = overlayKey;
    if (overlayKey && overlayKey !== before) setTab('overlays');
  }, [tabbed, dragging, overlayKey]);

  const pickTab = (value, focus = false) => {
    setTab(value);
    if (collapsed) setCollapsed(false);
    if (focus) tabRefs.current[value]?.focus();
  };
  const tabKey = event => {
    const index = TABS.findIndex(item => item.id === tab);
    let next = null;
    if (event.key === 'ArrowRight') next = TABS[(index + 1) % TABS.length].id;
    else if (event.key === 'ArrowLeft') next = TABS[(index - 1 + TABS.length) % TABS.length].id;
    else if (event.key === 'Home') next = TABS[0].id;
    else if (event.key === 'End') next = TABS[TABS.length - 1].id;
    if (!next) return;
    event.preventDefault();
    pickTab(next, true);
  };

  // A hover left behind by a swatch that went away must not stick.
  const hoverKey = layer?.id || stripId || '';
  useEffect(() => { setHoverId(null); }, [hoverKey]);
  // A selection takes over from a focused swatch; the focus is not kept for later.
  useEffect(() => { if (target.kind !== 'none') setFocusId(null); }, [target.kind]);

  // The swatch id goes to the layer, or to the strip's own look.
  const choose = swatchId => {
    if (!canPick) {
      if (target.kind === 'none') setFocusId(current => (current === swatchId ? null : swatchId));
      return;
    }
    if (layer) update(current => setLayerLook(current, groupingId, layer.id, swatchId));
    else if (stripId) update(current => setStripLook(current, groupingId, stripId, swatchId));
    onPicked?.(swatchId);
  };

  // The Builder opens on the id worked out from what this render saw. If the
  // state moved on before the update ran, the same new swatch could get a
  // different fresh id there; keep the one the Builder was told about.
  const keepSwatchId = (kept, wanted) => {
    const got = kept.swatchId;
    const swatches = kept.state.swatches || {};
    if (!got || !wanted || got === wanted || swatches[wanted] || !swatches[got]) return kept;
    if (swatchOf(groupings, got)) return kept; // an existing swatch already played this recipe
    const { [got]: moved, ...rest } = swatches;
    return { state: { ...kept.state, swatches: { ...rest, [wanted]: moved } }, swatchId: wanted };
  };

  // New pattern: a built pattern from a starter, put on the selected layer or
  // strip and opened in the Pattern Builder. A fresh seed each time, so two new
  // patterns are two swatches.
  const newPattern = () => {
    beforeNew?.();
    const recipe = { ...starterRecipe('ember-tide'), seed: 1 + Math.floor(Math.random() * 0xfffff) };
    const made = addBuiltSwatch(groupings, recipe, 'My pattern');
    if (!made.swatchId) return;
    update(current => {
      const kept = keepSwatchId(addBuiltSwatch(current, recipe, 'My pattern'), made.swatchId);
      if (!canPick) return kept.state;
      if (layer) return setLayerLook(kept.state, groupingId, layer.id, kept.swatchId);
      if (stripId) return setStripLook(kept.state, groupingId, stripId, kept.swatchId);
      return kept.state;
    });
    if (canPick) onPicked?.(made.swatchId);
    onEditSwatch?.(made.swatchId);
  };

  // One swatch as the panel draws it, or null when the id names nothing.
  const entryOf = swatchId => {
    const found = swatchOf(groupings, swatchId);
    const pattern = found ? REAL_PATTERN_BY_ID.get(found.patternId) : null;
    return found && pattern ? { ...found, pattern, label: found.custom ? found.name : pattern.label } : null;
  };
  const own = look ? entryOf(look.swatchId) : null;
  const hovered = (canPick || target.kind === 'none') && hoverId ? entryOf(hoverId) : null;
  const focused = target.kind === 'none' && focusId ? entryOf(focusId) : null;
  // What Feel and Sound edit: the selected layer's or strip's swatch, else the focused one.
  const editing = canPick ? own : focused;
  const shown = hovered || own || focused;
  // Tell the Layers panel and the Timeline which swatch is hovered or focused, so they mark where it is used.
  const announced = hoverId || (target.kind === 'none' ? focusId : null) || null;
  const lastAnnounced = useRef(null);
  useEffect(() => {
    if (lastAnnounced.current === announced) return;
    lastAnnounced.current = announced;
    window.dispatchEvent(new CustomEvent('lw:swatch-focus', { detail: { swatchId: announced } }));
  }, [announced]);
  useEffect(() => () => {
    if (lastAnnounced.current) window.dispatchEvent(new CustomEvent('lw:swatch-focus', { detail: { swatchId: null } }));
  }, []);
  const clearOwn = () => {
    if (!canPick) return;
    if (layer) update(current => setLayerLook(current, groupingId, layer.id, null));
    else if (stripId) update(current => setStripLook(current, groupingId, stripId, null));
  };
  const targetName = target.kind === 'layer' ? target.path : isStrip ? target.stripName : '';

  let nameLine = '';
  if (hovered) nameLine = hovered.label;
  else if (layer && own) nameLine = layer.lookOn === false ? `${own.label} (effect off)` : own.label;
  else if (own) nameLine = own.label;
  else if (focused) nameLine = focused.label;

  const duration = Math.min(40, Math.max(0.6, 8 / Math.max(0.05, shown?.speed ?? 1)));
  const degrees = ((shown?.hueShift ?? 0) / 255) * 360;
  // A swatch is picked by a click and lifted by a drag. It stays a real target
  // for a drag when nothing is selected, so it is marked, not disabled.
  const swatchProps = entry => ({
    type: 'button',
    'aria-disabled': canPick || target.kind === 'none' ? undefined : true,
    title: canPick ? entry.label : `${entry.label}. Drag it onto a layer, a strip or the Timeline.`,
    'aria-pressed': canPick ? look?.swatchId === entry.id : focused?.id === entry.id,
    'data-dragging': swatchDrag?.draggingId === entry.id ? 'true' : undefined,
    'data-swatch-id': entry.id,
    draggable: false,
    onMouseEnter: () => setHoverId(entry.id),
    onMouseLeave: () => setHoverId(null),
    onFocus: () => setHoverId(entry.id),
    onBlur: () => setHoverId(null),
    onClick: () => { if (swatchDrag?.suppressClickRef.current) return; choose(entry.id); },
    onDoubleClick: () => onEditSwatch?.(entry.id),
    onContextMenu: event => onSwatchContext?.(event, entry),
    ...(swatchDrag?.handlers(entry.id, entry.label) || {}),
  });
  const marks = entry => <>
    {entry.custom && <i className="ptn-mark" aria-hidden="true"/>}
    {!entry.custom && entry.changed && <i className="ptn-dot" aria-hidden="true"/>}
    {reactsToSound(entry) && <SoundMark band={bandOfReact(entry.react)}/>}
  </>;
  // A grid chip is the button itself. In the list the button is a row: a chip, then the name.
  const listed = view === 'list';
  const swatchFace = (entry, gradient) => (listed
    ? { style: undefined, children: <><span className="ptn-chip" style={{ background: gradient }}>{marks(entry)}</span><span className="ptn-swatch-name">{entry.label}</span></> }
    : { style: { background: gradient }, children: marks(entry) });
  const swatch = pattern => {
    const entry = entryOf(pattern.id);
    if (!entry) return null;
    const face = swatchFace(entry, patternGradient(pattern, entry));
    return (
      <button key={entry.id} {...swatchProps(entry)} className="ptn-swatch" aria-label={entry.label}
              data-testid={`pattern-swatch-${entry.id}`} style={face.style}>{face.children}</button>
    );
  };
  const customSwatch = custom => {
    const entry = entryOf(custom.id);
    if (!entry) return null;
    const face = swatchFace(entry, patternGradient(entry.pattern, entry));
    return (
      <button key={entry.id} {...swatchProps(entry)} className="ptn-swatch is-custom" aria-label={entry.label}
              data-testid={`swatch-${entry.id}`} style={face.style}>{face.children}</button>
    );
  };

  const noneSwatch = (
    <button key="none" type="button" className="ptn-swatch ptn-swatch-none" disabled={!canPick}
            aria-label="No pattern of its own" title="No pattern of its own" aria-pressed={canPick && !look}
            data-testid="pattern-swatch-none" onClick={clearOwn}>
      {listed
        ? <><span className="ptn-chip"><svg viewBox="0 0 30 30" aria-hidden="true"><path d="M5 25 25 5"/></svg></span><span className="ptn-swatch-name">No pattern</span></>
        : <svg viewBox="0 0 30 30" aria-hidden="true"><path d="M5 25 25 5"/></svg>}
    </button>
  );
  const recentEntries = recent.map(entryOf).filter(Boolean).slice(0, recentCols);

  const viewLabel = VIEWS.find(item => item.id === view).label;
  const nextViewLabel = VIEWS[(VIEW_IDS.indexOf(view) + 1) % VIEWS.length].label;
  const canDelete = Boolean(editing && swatchActions?.canRemove(editing));
  const swatchBoxStyle = { '--ptn-swatch-h': `${(swatchH / SWATCH_ROW) * rowPitch}px` };

  const placedSwatch = swatch => (
    <button key={swatch.id} type="button" className="ptn-swatch is-placed" aria-label={swatch.label} title={swatch.title}
            aria-pressed={isPlacedSwatchOn(placed.look, swatch)} data-testid={`placed-swatch-${swatch.id}`}
            data-dragging={placed.draggingId === swatch.dragId ? 'true' : undefined} draggable={false}
            onClick={() => { if (swatchDrag?.suppressClickRef.current) return; placed.onToggle(swatch); }}
            onDoubleClick={() => placed.onEdit(swatch)}
            onContextMenu={event => { event.preventDefault(); placed.onEdit(swatch); }}
            {...placed.handlers(swatch)} style={{ background: swatch.gradient }}/>
  );

  const grouped = useDockGrouped();
  const innerTabs = (
    <div className="ptn-tabs" role="tablist" aria-label="Swatches or overlays" title={targetName || undefined} data-testid="pattern-tabs" onKeyDown={tabKey}>
      {TABS.map(item => (
        <button key={item.id} ref={node => { tabRefs.current[item.id] = node; }} type="button" role="tab"
                className={`arr-tab ptn-tab${tab === item.id ? ' is-open' : ''}`} data-testid={`pattern-tab-${item.id}`}
                id={`ptn-tab-${item.id}`} aria-selected={tab === item.id} aria-controls={`ptn-panel-${item.id}`}
                tabIndex={tab === item.id ? 0 : -1}
                onClick={() => pickTab(item.id)} onDoubleClick={event => event.stopPropagation()}>
          <span className="arr-tab-name">{item.label}</span>
        </button>
      ))}
    </div>
  );

  return (
    <section className={`ptn${collapsed ? ' is-collapsed' : ''}`} data-testid="pattern-panel" aria-label="Pattern" data-tabbed={tabbed ? '' : undefined}>
      <div className="pnl-bar" data-testid="pattern-titlebar" title="Double-click to fold or unfold"
           onDoubleClick={() => setCollapsed(!collapsed)}>
        <button type="button" className="pnl-fold" data-testid="pattern-fold" aria-expanded={!collapsed} aria-controls="ptn-body"
                aria-label={collapsed ? 'Open the Pattern panel' : 'Fold the Pattern panel away'} title={collapsed ? 'Open the Pattern panel' : 'Fold the Pattern panel away'}
                onClick={() => setCollapsed(!collapsed)} onDoubleClick={event => event.stopPropagation()}>{Icon.chevron}</button>
        {/* Alone, the Swatches and Overlays tabs are the bar's title. In a frame with other panels the frame's tabs are the title and this switch moves into the body. */}
        {grouped && <DockTitle title="Pattern"/>}
        {tabbed ? (grouped ? <span className="pnl-fill"/> : <>{innerTabs}<span className="pnl-fill"/></>)
          : <>{!grouped && <DockTitle title="Pattern"/>}<span className="pnl-sub" title={targetName}>{targetName}</span></>}
        <DockBarTools/>
      </div>

      {!collapsed && (
        <div className="ptn-body" id="ptn-body">
          {/* In a frame with other panels the bar holds the frame's tabs, so this switch sits in a slim row here. */}
          {grouped && tabbed && <div className="ptn-subtabs">{innerTabs}</div>}
          {/* Both tabs keep their content mounted, so a swatch being dragged never loses its button. */}
          <div className="ptn-tabpanel" role={tabbed ? 'tabpanel' : undefined} id="ptn-panel-swatches"
               aria-labelledby={tabbed ? 'ptn-tab-swatches' : undefined} hidden={tab !== 'swatches'}>
            {/* The swatches are one grid. Recently used is its first row: a row is always reserved, so
                nothing below it moves when the first swatch is used, and a hairline sets it apart. */}
            <div className="ptn-swatches" data-testid="pattern-swatches" role="group" aria-label="Patterns" data-view={view}
                 ref={tab === 'swatches' ? swatchBoxRef : undefined} data-rows={swatchH === 0 ? '0' : undefined} style={swatchBoxStyle}>
              <div className="ptn-recent-row" data-testid="pattern-recent" role="group" aria-label="Recently used">
                {recentEntries.map(entry => (
                  <button key={entry.id} {...swatchProps(entry)} title={`Recent: ${swatchProps(entry).title}`} className={`ptn-swatch${entry.custom ? ' is-custom' : ''}`}
                          aria-label={`Recent: ${entry.label}`} data-testid={`pattern-recent-${entry.id}`}
                          style={{ background: patternGradient(entry.pattern, entry) }}>{marks(entry)}</button>
                ))}
              </div>
              {noneSwatch}
              {REAL_PATTERNS.map(swatch)}
              {customSwatches(groupings).map(customSwatch)}
            </div>
            {(canPick || focused) && (
              <div className="ptn-preview" data-testid="pattern-preview-strip">
                {!shown && <span className="ptn-none" data-testid="pattern-preview-none">No pattern</span>}
                {shown && (
                  <div className="ptn-preview-fill" aria-hidden="true" style={{
                    background: `linear-gradient(90deg, ${[...shown.pattern.pal, ...shown.pattern.pal].join(', ')})`,
                    animationDuration: `${duration}s`,
                    filter: `brightness(${shown.brightness}) hue-rotate(${degrees}deg)`,
                  }}/>
                )}
                <span className="ptn-name" data-testid="pattern-name" aria-live="polite">{nameLine}</span>
              </div>
            )}
            {/* Flow: only for one selected layer that plays (not a mirror or a Kaleidoscope). */}
            {flowLayer && <FlowRow layer={flowLayer} groupingId={groupingId} update={update}/>}
            {/* Feel: a slow movement over the selected swatch; every layer using the swatch follows. */}
            {focused && !canPick && <p className="ptn-card-note" data-testid="pattern-focus-hint">Drag it onto a layer, a strip or the Timeline</p>}
            {editing && <FeelRow swatch={editing} update={update}/>}
            {/* Sound: how the selected swatch answers the room; Listen and Test sound feed the preview. */}
            {editing && <SoundRow swatch={editing} update={update} onOpenOptions={onEditSwatch}/>}
          </div>
          {tabbed && (
            <div className="ptn-tabpanel" role="tabpanel" id="ptn-panel-overlays" aria-labelledby="ptn-tab-overlays" hidden={tab !== 'overlays'}>
              {/* The same box as the pattern swatches, and as tall as Recent and the swatches together,
                  so switching tabs never changes the panel's height. */}
              <div className="ptn-swatches ptn-overlay-swatches" data-testid="pattern-placed" role="group" aria-label="Overlays"
                   ref={tab === 'overlays' ? swatchBoxRef : undefined} data-rows={swatchH === 0 ? '0' : undefined} style={swatchBoxStyle}>
                {[...PLACED_SWATCHES, ...(placed.presets || [])].map(placedSwatch)}
              </div>
              {/* A selected overlay's settings float over what is below, so nothing
                  under the Pattern panel moves. In the flow there is only the bar
                  the preview always takes. */}
              {placed.look && placed.settings && (
                <div className="ptn-float-anchor" ref={floatAnchorRef}>
                  <div className="ptn-preview" aria-hidden="true">
                    <div className="ptn-placed-fill" style={{ background: placedLookGradient(placed.look) }}/>
                  </div>
                  {floatOpen && <div className="ptn-float" data-testid="overlay-quick" style={floatAt || { visibility: 'hidden' }}>{placed.settings}</div>}
                </div>
              )}
              {placed.look && !placed.settings && (
                <div className="ptn-preview ptn-placed-status" data-testid="placed-status">
                  <div className="ptn-placed-fill" aria-hidden="true" style={{ background: placedLookGradient(placed.look) }}/>
                  <span className="ptn-name">Overlay selected</span>
                  <span className="ptn-placed-buttons">
                    <button type="button" className="ptn-text-button" data-testid="placed-edit" onClick={placed.onOpen}>Edit</button>
                    <button type="button" className="ptn-text-button" data-testid="placed-off" title="Remove this overlay" onClick={placed.onOff}>Remove</button>
                  </span>
                </div>
              )}
              {!placed.look && canPick && (
                <div className="ptn-preview ptn-overlay-hint" data-testid="placed-hint">
                  <span className="ptn-name">Click a picture or drag it onto a layer</span>
                </div>
              )}
            </div>
          )}
          {/* The tool strip, pinned to the bottom of the body like the foot of Illustrator's Swatches panel.
              On the Overlays tab it keeps its room but shows nothing, so the panel does not change height. */}
          <div className="ptn-foot" role="toolbar" aria-label="Swatch tools" data-testid="pattern-foot"
               data-idle={tab === 'swatches' ? undefined : ''} inert={tab === 'swatches' ? undefined : ''}>
            <button type="button" className="ptn-tool" data-testid="pattern-view" data-view={view} aria-label={`Swatch view: ${viewLabel}. Switch to ${nextViewLabel}`}
                    title={`Swatch view: ${viewLabel}. Click for ${nextViewLabel}`} onClick={cycleView}>{Icon[`view-${view}`]}</button>
            <span className="pnl-fill"/>
            {onEditSwatch && (
              <button type="button" className="ptn-tool" data-testid="pattern-new" aria-label="New pattern"
                      title="New pattern: build your own with layers and colours" onClick={newPattern}>{Icon.new}</button>
            )}
            {onExplore && (
              <button type="button" className="ptn-tool" data-testid="pattern-explore" aria-label="Explore patterns"
                      title="Explore: a wall of generated variations to try" onClick={onExplore}>{Icon.explore}</button>
            )}
            {swatchActions && (
              <>
                <button type="button" className="ptn-tool" data-testid="pattern-edit" aria-label="Edit the selected swatch" disabled={!editing}
                        title={editing ? `Edit ${editing.label}` : 'Edit: select a swatch first'} onClick={() => editing && swatchActions.edit(editing)}>{Icon.edit}</button>
                <button type="button" className="ptn-tool" data-testid="pattern-copy" aria-label="Make a copy of the selected swatch" disabled={!editing}
                        title={editing ? `Make a copy of ${editing.label}` : 'Make a copy: select a swatch first'} onClick={() => editing && swatchActions.copy(editing)}>{Icon.copy}</button>
                <button type="button" className="ptn-tool" data-testid="pattern-delete" aria-label="Delete the selected swatch" disabled={!canDelete}
                        title={canDelete ? `Delete ${editing.label}` : 'Delete: only your own swatches can be deleted'} onClick={() => canDelete && swatchActions.remove(editing)}>{Icon.bin}</button>
              </>
            )}
          </div>
          <div className="ptn-resize" data-testid="pattern-layers-divider" role="separator" aria-orientation="horizontal" tabIndex={0}
               aria-label="Resize the Pattern and Layers panels" aria-valuemin={SWATCH_H_MIN} aria-valuemax={SWATCH_H_MAX} aria-valuenow={swatchH}
               title="Drag to give the swatches or the Layers more room. Double-click to reset."
               onDoubleClick={() => setSwatchH(SWATCH_H_DEFAULT)}
               onPointerDown={event => {
                 if (event.button !== 0) return;
                 resizing.current = { startY: event.clientY, startH: swatchH, pointerId: event.pointerId };
                 try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
                 event.currentTarget.dataset.active = 'true';
               }}
               onPointerMove={event => {
                 const held = resizing.current;
                 if (held && held.pointerId === event.pointerId) setSwatchH(held.startH + (event.clientY - held.startY) * (SWATCH_ROW / rowPitch), false);
               }}
               onPointerUp={event => {
                 const held = resizing.current;
                 if (!held || held.pointerId !== event.pointerId) return;
                 resizing.current = null;
                 delete event.currentTarget.dataset.active;
                 setSwatchH(held.startH + (event.clientY - held.startY) * (SWATCH_ROW / rowPitch));
               }}
               onPointerCancel={event => {
                 resizing.current = null;
                 delete event.currentTarget.dataset.active;
                 setSwatchH(swatchH);
               }}
               onKeyDown={event => {
                 if (event.key === 'ArrowUp') { event.preventDefault(); setSwatchH(swatchH - SWATCH_ROW); }
                 else if (event.key === 'ArrowDown') { event.preventDefault(); setSwatchH(swatchH + SWATCH_ROW); }
               }}/>
        </div>
      )}
    </section>
  );
}
