import '../paint-live.css';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addBuiltSwatch, customSwatches, setLayerLook, setStripLook, swatchOf } from '../../../lib/groupings.js';
import { starterRecipe } from '../../../lib/patternBuilder.js';
import { photoRecipe } from '../../../lib/photoPalette.js';
import { PhotoPalette } from './PhotoPalette.jsx';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { tintPaletteForLook } from '../../../lib/previewColorModifiers.js';
import { PLACED_SWATCHES, isPlacedSwatchOn, placedLookGradient } from '../../../lib/placedSwatches.js';
import {
  LOOK_SPEED_SLIDER_MAX, LOOK_SPEED_SLIDER_MIN, lookSpeedToSliderValue, sliderValueToLookSpeed,
} from '../../../lib/controlScale.js';
import { DockBarTools, DockTitle, useDockFold, useDockHidden } from './dock/PanelDock.jsx';
import { activateDockTab } from './dock/panelDock.js';
import { bandOfReact } from '../../../lib/soundSpread.js';
import { SoundMark, reactsToSound } from './SoundRow.jsx';
import { SwatchCard } from './SwatchCard.jsx';
import { SwatchPrint } from './SwatchPrint.jsx';
import { shownColours, shownStops } from '../../../lib/swatchMotionPrint.js';
import { groupByFamily } from '../../../lib/swatchFamilies.js';
import { matchesFilters, swatchFacets } from '../../../lib/swatchFilter.js';
import { SwatchFilter } from './SwatchFilter.jsx';
import { clearSwatchTrial, setSwatchTrial } from '../../../lib/swatchTrial.js';
import { paceOf, paceWords } from '../../../lib/patternPace.js';

// The Swatches panel (and, below it, the Overlays panel), laid out like Illustrator's Color panel. The swatches are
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
// How long the pointer rests on a swatch before it is tried on the canvas and its card opens.
const REST_MS = 250;
const LIST_RECENT_W = 28; // a recent chip in the list view, in px (7 x the 4px space-1)
// The swatch box is resizable, in rows of swatches. The stored size counts a row as 33px,
// which is only a unit: the real row height (chip plus gap) is measured, so the box always
// holds whole rows in every view and a click that changes the content never moves the panel.
const SWATCH_H_KEY = 'lw_layout_pattern_swatch_h';
const SWATCH_ROW = 33;
// Zero rows is allowed: the panel is then its title bar and preview strip, and Layers has the room.
const SWATCH_H_MIN = 0;
const SWATCH_H_MAX = 20 * SWATCH_ROW;
const SWATCH_H_DEFAULT = 4 * SWATCH_ROW;
const clampSwatchH = value => Math.min(SWATCH_H_MAX, Math.max(SWATCH_H_MIN, Math.round(value)));

// Built-in swatches sort into colour families by the colours their pattern really shows.
const shownPaletteOf = entry => shownColours({ patternId: entry.pattern.id, palette: entry.pattern.pal, look: entry });

// What the filter chips read from a swatch.
const facetsOfEntry = entry => swatchFacets({
  patternId: entry.pattern.id, palette: entry.pattern.pal, look: entry, speed: entry.speed ?? 1, reacts: reactsToSound(entry),
});

export const DEFAULT_LOOK = { speed: 1, brightness: 1, hueShift: 0 };

// A swatch's gradient is the colours its lights really show (lib/swatchMotionPrint.js
// shownStops): the same render as the canvas, so a pattern that draws its own
// colours, or a look in other colours, is never pictured in colours it does not play.
export const patternGradient = (pattern, look) => {
  if (!pattern?.pal?.length && !pattern?.id) return undefined;
  const stops = shownStops({ patternId: pattern.id, palette: pattern.pal, look: look || null });
  if (!stops.length) return undefined;
  return stops.length > 1 ? `linear-gradient(90deg, ${stops.join(', ')})` : stops[0];
};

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
  photo: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5h2l1-1.5h5l1 1.5h2v7h-11z"/><circle cx="8" cy="8.8" r="2.1"/></svg>,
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

// What the speed means on the wall, in seconds (lib/patternPace.js), and when
// it will read as busy, one button that slows it to gallery pace. Nothing for a
// pattern whose pace Studio does not know.
export function PaceLine({ prefix, look, disabled, testIds = true, onChange }) {
  const pace = look?.patternId ? paceOf(look.patternId, look.speed) : null;
  if (!pace) return null;
  const offer = pace.busy && !pace.atGallery;
  return (
    <p className={`${prefix}-pace${offer ? ' is-busy' : ''}`} data-testid={testIds ? 'pattern-pace' : 'look-pace'} data-feel={pace.feel}>
      <span>{paceWords(pace)}{offer ? ' Busy on a wall.' : ''}</span>
      {offer && (
        <button type="button" className={`${prefix}-pace-btn`} disabled={disabled} data-testid="look-gallery-pace"
                title={`Slow to ${paceOf(look.patternId, pace.gallerySpeed).short}, calm on a wall`}
                onClick={() => onChange({ speed: pace.gallerySpeed })}>Gallery pace</button>
      )}
    </p>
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
      <PaceLine prefix={prefix} look={current} disabled={disabled} testIds={testIds} onChange={onChange}/>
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
// One swatch as the panels draw it, or null when the id names nothing.
export function swatchEntry(groupings, swatchId) {
  const found = swatchOf(groupings, swatchId);
  const pattern = found ? REAL_PATTERN_BY_ID.get(found.patternId) : null;
  if (!found || !pattern) return null;
  // Other colours show on the tile, the dot strip and the trial too.
  const shown = found.palette ? { ...pattern, pal: found.palette.stops } : pattern;
  return { ...found, pattern: shown, label: found.custom ? found.name : pattern.label };
}
// What Feel and Sound edit: the selected layer's or strip's swatch, else the one focused while nothing is selected.
export function editingSwatchOf(groupings, target, focusId) {
  const isStrip = target.kind === 'strip-in-layer' || target.kind === 'loose-strip';
  const mirrorSource = isStrip ? target.mirrorSource || null : null;
  const layer = target.kind === 'layer' ? target.layer : mirrorSource;
  const look = layer ? layer.look || null : isStrip ? target.look || null : null;
  const canPick = target.kind === 'layer' ? !target.layer.mirrorOf : isStrip;
  if (canPick) return look ? swatchEntry(groupings, look.swatchId) : null;
  return target.kind === 'none' && focusId ? swatchEntry(groupings, focusId) : null;
}

// A swatch can be dragged onto a row; the Layers panel owns that drag.
// groupings is the whole record: it holds the swatches. onEditSwatch(swatchId)
// opens Swatch options (a double-click on a swatch).
//
// The placed look (the Overlays panel, below) has its own component, OverlaysPanel.
//
// Flow, Feel and Sound live in the Motion panel (MotionPanel.jsx); it edits the swatch this panel focuses.
export function PatternPanel({ groupings, groupingId, target, update, recent = [], onPicked, swatchDrag, onEditSwatch, onSwatchContext = null, swatchActions = null, onExplore = null, beforeNew = null, onGalleryAll = null, focusId: focusIdProp, onFocusId = null }) {
  // What "Gallery pace for all" did, shown until the next pick.
  const [paceNote, setPaceNote] = useState('');
  // The dock holds the fold; outside a dock it is remembered under its old key.
  const [collapsed, setCollapsed, barDouble] = useDockFold(COLLAPSED_KEY);
  const [hoverId, setHoverId] = useState(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  // The swatch the pointer or keyboard focus has rested on: { id, el }. It is tried live on the canvas and shown on a card.
  const [rest, setRest] = useState(null);
  const restTimer = useRef(0);
  const endRest = () => { window.clearTimeout(restTimer.current); setRest(null); };
  const startRest = (id, el) => {
    window.clearTimeout(restTimer.current);
    restTimer.current = window.setTimeout(() => setRest({ id, el }), REST_MS);
  };
  useEffect(() => () => window.clearTimeout(restTimer.current), []);
  // The swatch focused by a click while nothing is selected: the name bar shows it and Feel and Sound edit it.
  // The dock's Motion panel edits it too, so the Layers panel can hold it (focusId and onFocusId).
  const [ownFocusId, setOwnFocusId] = useState(null);
  const focusId = focusIdProp === undefined ? ownFocusId : focusIdProp;
  const setFocusId = onFocusId || setOwnFocusId;
  const [swatchH, setSwatchHState] = useState(readSwatchH);
  const [view, setViewState] = useState(readView);
  // Filter chips that are on. Not remembered: a reload shows every swatch again.
  const [filters, setFilters] = useState(() => new Set());
  const cycleView = () => {
    const next = VIEW_IDS[(VIEW_IDS.indexOf(view) + 1) % VIEW_IDS.length];
    setViewState(next);
    writeView(next);
  };
  // Swatches and Overlays are two panels of the dock; hidden is true while another tab of the frame is shown.
  const hidden = useDockHidden();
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
  }, [collapsed, hidden, view]);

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
    if (!box || !chip || hidden) return;
    const pinned = box.querySelector(':scope > .ptn-recent-wrap')?.getBoundingClientRect().height || 0;
    const boxRect = box.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    if (chipRect.top < boxRect.top + pinned) box.scrollTop -= boxRect.top + pinned - chipRect.top + 4;
    else if (chipRect.bottom > boxRect.bottom) box.scrollTop += chipRect.bottom - boxRect.bottom + 4;
  }, [view, selectedSwatchId, hidden, collapsed]);

  // A hover left behind by a swatch that went away must not stick.
  const hoverKey = layer?.id || stripId || '';
  useEffect(() => { setHoverId(null); }, [hoverKey]);
  // A selection takes over from a focused swatch; the focus is not kept for later.
  useEffect(() => { if (target.kind !== 'none') setFocusId(null); }, [target.kind]);

  // The swatch id goes to the layer, or to the strip's own look.
  const choose = swatchId => {
    setPaceNote('');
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

  // Colours from a photo: a swatch in those colours, optionally put on the selected layer or strip.
  const photoSwatch = colours => {
    const recipe = photoRecipe(colours);
    if (!recipe) return null;
    const made = addBuiltSwatch(groupings, recipe, 'From a photo');
    return made.swatchId ? made : null;
  };
  const photoMake = colours => {
    const made = photoSwatch(colours);
    if (made) update(current => addBuiltSwatch(current, photoRecipe(colours), 'From a photo').state);
  };
  const photoUse = colours => {
    const made = photoSwatch(colours);
    if (!made) return;
    update(current => {
      const kept = keepSwatchId(addBuiltSwatch(current, photoRecipe(colours), 'From a photo'), made.swatchId);
      if (layer) return setLayerLook(kept.state, groupingId, layer.id, kept.swatchId);
      if (stripId) return setStripLook(kept.state, groupingId, stripId, kept.swatchId);
      return kept.state;
    });
    onPicked?.(made.swatchId);
  };

  // One swatch as the panel draws it, or null when the id names nothing.
  const entryOf = swatchId => swatchEntry(groupings, swatchId);
  const own = look ? entryOf(look.swatchId) : null;
  const hovered = (canPick || target.kind === 'none') && hoverId ? entryOf(hoverId) : null;
  const focused = target.kind === 'none' && focusId ? entryOf(focusId) : null;
  // What Feel and Sound edit: the selected layer's or strip's swatch, else the focused one.
  const editing = canPick ? own : focused;
  const shown = hovered || own || focused;
  // Trying a swatch: while one is rested on, the canvas plays it in place of the selected layer's or strip's own.
  // Nothing is written; Escape, leaving, pressing, or a different selection puts the real look back.
  const restEntry = rest ? entryOf(rest.id) : null;
  const trialKind = layer ? 'layer' : stripId ? 'strip' : null;
  const trialTarget = layer ? layer.id : stripId;
  useEffect(() => {
    if (restEntry && trialKind && trialTarget && canPick && restEntry.id !== look?.swatchId) {
      setSwatchTrial({ groupingId, kind: trialKind, targetId: trialTarget, swatchId: restEntry.id });
    } else clearSwatchTrial();
  }, [restEntry?.id, trialKind, trialTarget, canPick, groupingId, look?.swatchId]);
  useEffect(() => () => clearSwatchTrial(), []);
  useEffect(() => {
    if (!rest) return undefined;
    const onKey = event => { if (event.key === 'Escape') endRest(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [rest]);
  // A swatch that went away, or a hidden panel, must not leave a card behind.
  useEffect(() => { if (hidden || collapsed) endRest(); }, [hidden, collapsed]);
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
  // The bar wears the colours the lights show, hue and saturation already in them.
  const shownBar = shown ? shownStops({ patternId: shown.pattern.id, palette: shown.pattern.pal, look: shown }) : [];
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
    onMouseEnter: event => { setHoverId(entry.id); startRest(entry.id, event.currentTarget); },
    onMouseLeave: () => { setHoverId(null); endRest(); },
    onFocus: event => {
      setHoverId(entry.id);
      // A click focuses a button too; only keyboard focus opens the card on its own.
      if (event.currentTarget.matches?.(':focus-visible')) startRest(entry.id, event.currentTarget);
    },
    onBlur: () => { setHoverId(null); endRest(); },
    onClick: () => { if (swatchDrag?.suppressClickRef.current) return; choose(entry.id); },
    onDoubleClick: () => onEditSwatch?.(entry.id),
    onContextMenu: event => onSwatchContext?.(event, entry),
    ...(swatchDrag?.handlers(entry.id, entry.label) || {}),
  });
  // Each tile shows its motion print and plays while the pointer or keyboard focus is on it.
  const marks = entry => <>
    <SwatchPrint patternId={entry.pattern.id} palette={entry.pattern.pal} look={entry} speed={entry.speed ?? 1} playing={hoverId === entry.id}/>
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
    const face = swatchFace(entry, patternGradient(entry.pattern, entry));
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

  // The grid's sections: the owner's own swatches, then the built-in ones by colour family.
  const ownEntries = customSwatches(groupings).map(custom => entryOf(custom.id)).filter(Boolean);
  const allSections = [
    ...(ownEntries.length ? [{ id: 'yours', label: 'Yours', items: ownEntries, custom: true }] : []),
    ...groupByFamily(REAL_PATTERNS.map(pattern => entryOf(pattern.id)).filter(Boolean), shownPaletteOf),
  ];
  const keeps = entry => !filters.size || matchesFilters(facetsOfEntry(entry), filters);
  const sections = allSections.map(section => ({ ...section, items: section.items.filter(keeps) })).filter(section => section.items.length);
  const noneSwatch = (
    <button key="none" type="button" className="ptn-swatch ptn-swatch-none" disabled={!canPick}
            aria-label="No pattern of its own" title="No pattern of its own" aria-pressed={canPick && !look}
            data-testid="pattern-swatch-none" onClick={clearOwn}>
      {listed
        ? <><span className="ptn-chip"><svg viewBox="0 0 30 30" aria-hidden="true"><path d="M5 25 25 5"/></svg></span><span className="ptn-swatch-name">No pattern</span></>
        : <svg viewBox="0 0 30 30" aria-hidden="true"><path d="M5 25 25 5"/></svg>}
    </button>
  );
  const recentEntries = recent.map(entryOf).filter(Boolean).filter(keeps).slice(0, recentCols);

  const viewLabel = VIEWS.find(item => item.id === view).label;
  const nextViewLabel = VIEWS[(VIEW_IDS.indexOf(view) + 1) % VIEWS.length].label;
  const canDelete = Boolean(editing && swatchActions?.canRemove(editing));
  const swatchBoxStyle = { '--ptn-swatch-h': `${(swatchH / SWATCH_ROW) * rowPitch}px` };

  // The panel menu: the three ways to lay the swatches out, as the foot's view button cycles them.
  const viewItems = VIEWS.map(item => ({ key: `view-${item.id}`, label: item.label, current: item.id === view, run: () => { setViewState(item.id); writeView(item.id); } }));

  // Gallery pace for one look sits in its options; for every look it is in this panel's menu.
  const menuItems = onGalleryAll
    ? [...viewItems, { key: 'gallery-all', label: 'Gallery pace for all', run: () => { setCollapsed(false); setPaceNote(onGalleryAll()); } }]
    : viewItems;

  return (
    <section className={`ptn${collapsed ? ' is-collapsed' : ''}`} data-testid="pattern-panel" aria-label="Swatches" data-tabbed="">
      <div className="pnl-bar" data-testid="pattern-titlebar" title="Double-click to fold or unfold"
           onDoubleClick={barDouble}>
        <button type="button" className="pnl-fold" data-testid="pattern-fold" aria-expanded={!collapsed} aria-controls="ptn-body"
                aria-label={collapsed ? 'Open the Swatches panel' : 'Fold the Swatches panel away'} title={collapsed ? 'Open the Swatches panel' : 'Fold the Swatches panel away'}
                onClick={() => setCollapsed(!collapsed)} onDoubleClick={event => event.stopPropagation()}>{Icon.chevron}</button>
        <DockTitle title="Swatches"/>
        <DockBarTools extra={menuItems}/>
      </div>

      {!collapsed && (
        <div className="ptn-body" id="ptn-body">
          <div className="ptn-tabpanel" id="ptn-panel-swatches">
            {/* The swatches are one grid. Recently used is its first row: a row is always reserved, so
                nothing below it moves when the first swatch is used, and a hairline sets it apart. */}
            <div className="ptn-swatches" data-testid="pattern-swatches" role="group" aria-label="Patterns" data-view={view}
                 ref={swatchBoxRef} data-rows={swatchH === 0 ? '0' : undefined} style={swatchBoxStyle} onPointerDownCapture={endRest}>
              <div className="ptn-recent-wrap">
                <div className="ptn-group-label" data-testid="pattern-group-label" data-group="recent">Recent</div>
                <div className="ptn-recent-row" data-testid="pattern-recent" role="group" aria-label="Recently used" data-filtered={filters.size ? 'true' : undefined}>
                  {recentEntries.map(entry => (
                    <button key={entry.id} {...swatchProps(entry)} title={`Recent: ${swatchProps(entry).title}`} className={`ptn-swatch${entry.custom ? ' is-custom' : ''}`}
                            aria-label={`Recent: ${entry.label}`} data-testid={`pattern-recent-${entry.id}`}
                            style={{ background: patternGradient(entry.pattern, entry) }}>{marks(entry)}</button>
                  ))}
                </div>
              </div>
              {!sections.length && <>{noneSwatch}<p className="ptn-nomatch" data-testid="pattern-no-match">No swatch matches the filter.</p></>}
              {sections.map((section, at) => (
                <Fragment key={section.id}>
                  <div className="ptn-group-label" data-testid="pattern-group-label" data-group={section.id}>{section.label}</div>
                  {at === 0 && noneSwatch}
                  {section.items.map(section.custom ? customSwatch : swatch)}
                </Fragment>
              ))}
            </div>
            {rest && restEntry && rest.el?.isConnected && <SwatchCard entry={restEntry} anchor={rest.el} groupings={groupings}/>}
            {/* The preview strip is always there, so the panel is one height whatever is selected: the first
                click of a double-click on a swatch fills it and must not shrink the grid under the pointer. */}
            <div className="ptn-preview" data-testid="pattern-preview-strip" data-empty={shown ? undefined : 'true'}>
              {!shown && <span className="ptn-none" data-testid="pattern-preview-none">{canPick ? 'No pattern' : 'Click a swatch to preview it'}</span>}
              {shown && (
                <div className="ptn-preview-fill" aria-hidden="true" style={{
                  background: `linear-gradient(90deg, ${[...shownBar, ...shownBar].join(', ')})`,
                  animationDuration: `${duration}s`,
                  filter: `brightness(${shown.brightness})`,
                }}/>
              )}
              <span className="ptn-name" data-testid="pattern-name" aria-live="polite">{nameLine}</span>
              {focused && !canPick && (
                <span className="ptn-preview-hint" data-testid="pattern-focus-hint" title="Drag it onto a layer, a strip or the Timeline">Drag it onto a layer, a strip or the Timeline</span>
              )}
            </div>
          </div>
          {paceNote && <p className="ptn-pace-note" role="status" data-testid="gallery-pace-all-note">{paceNote}</p>}
          {/* The tool strip, pinned to the bottom of the body like the foot of Illustrator's Swatches panel. */}
          <div className="ptn-foot" role="toolbar" aria-label="Swatch tools" data-testid="pattern-foot"
>
            {targetName ? <span className="ptn-target" data-testid="pattern-target" title={targetName}>{targetName}</span> : <span className="pnl-fill"/>}
            <SwatchFilter className="ptn-tool" testId="pattern-filter" selected={filters} onChange={setFilters}
                          facetsList={() => allSections.flatMap(section => section.items).map(facetsOfEntry)}/>
            <button type="button" className="ptn-tool" data-testid="pattern-view" data-view={view} aria-label={`Swatch view: ${viewLabel}. Switch to ${nextViewLabel}`}
                    title={`Swatch view: ${viewLabel}. Click for ${nextViewLabel}`} onClick={cycleView}>{Icon[`view-${view}`]}</button>
            {onEditSwatch && (
              <button type="button" className="ptn-tool" data-testid="pattern-new" aria-label="New pattern"
                      title="New pattern: build your own with layers and colours" onClick={newPattern}>{Icon.new}</button>
            )}
            {onExplore && (
              <button type="button" className="ptn-tool" data-testid="pattern-explore" aria-label="Explore patterns"
                      title="Explore: a wall of generated variations to try" onClick={onExplore}>{Icon.explore}</button>
            )}
            <button type="button" className="ptn-tool" data-testid="pattern-photo" aria-label="Colours from a photo"
                    title="Colours from a photo: a palette from a sunset, a painting or fabric" onClick={() => setPhotoOpen(true)}>{Icon.photo}</button>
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
          {photoOpen && <PhotoPalette onMake={photoMake} onUse={canPick ? photoUse : null} onClose={() => setPhotoOpen(false)}/>}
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

// What a target can take: a layer that is not a mirror, or a strip. Swatches and overlay pictures follow the same rule.
export const targetCanPick = target => (target.kind === 'layer' ? !target.layer.mirrorOf : target.kind === 'strip-in-layer' || target.kind === 'loose-strip');

// The Overlays panel: the pictures that play over the artwork (lib/placedLook.js), the settings of the selected
// overlay beside the side panel, and New and Delete along its foot. It is a panel of its own, shown as a tab
// of the Swatches frame at first. Selecting an overlay asks the dock to show it.
//
// placed is { look, onToggle(swatch), onEdit(swatch), onOpen(), onOff(), onNew(), handlers(swatch), draggingId, overlayId, settings, presets }.
export function OverlaysPanel({ target, placed, swatchDrag = null }) {
  const [collapsed, setCollapsed, barDouble] = useDockFold('lw_layout_overlays_panel_collapsed');
  const hidden = useDockHidden();
  const canPick = targetCanPick(target);
  const swatchBoxRef = useRef(null);
  const [swatchH] = useState(readSwatchH);
  const [rowPitch, setRowPitch] = useState(SWATCH_ROW);

  // Measures one real row of pictures, again whenever the box changes width.
  useLayoutEffect(() => {
    const box = swatchBoxRef.current;
    if (!box) return undefined;
    const measure = () => {
      const first = box.querySelector(':scope > .ptn-swatch');
      if (!first) return;
      const gap = Number.parseFloat(window.getComputedStyle(box).rowGap) || 0;
      const pitch = first.getBoundingClientRect().height + gap;
      if (pitch > gap) setRowPitch(current => (Math.abs(current - pitch) < 0.05 ? current : pitch));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [collapsed, hidden]);

  // A selected overlay's quick settings sit beside the side panel, over the
  // canvas edge, level with this bar: nothing in the panel moves or is covered.
  const floatAnchorRef = useRef(null);
  const [floatAt, setFloatAt] = useState(null);
  const floatOpen = Boolean(placed.look && placed.settings && !collapsed && !hidden);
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

  // The one automatic switch: an overlay selected (none before, or a different one) asks the dock to show
  // this panel. Nothing switches back; the tab is the owner's to choose. While a swatch is being dragged the
  // switch waits, so the drag keeps the swatch it lifted.
  const overlayKey = placed.look ? placed.overlayId || 'on' : '';
  const dragging = Boolean(swatchDrag?.draggingId || placed.draggingId);
  const seenOverlay = useRef(overlayKey);
  useEffect(() => {
    if (dragging) return;
    const before = seenOverlay.current;
    seenOverlay.current = overlayKey;
    if (overlayKey && overlayKey !== before) activateDockTab('overlays');
  }, [dragging, overlayKey]);

  const rowHeight = `${(swatchH / SWATCH_ROW) * rowPitch}px`;
  const boxStyle = { '--ptn-swatch-h': rowHeight };
  const placedSwatch = swatch => (
    <button key={swatch.id} type="button" className="ptn-swatch is-placed" aria-label={swatch.label} title={swatch.title}
            aria-pressed={isPlacedSwatchOn(placed.look, swatch)} data-testid={`placed-swatch-${swatch.id}`}
            data-dragging={placed.draggingId === swatch.dragId ? 'true' : undefined} draggable={false}
            onClick={() => { if (swatchDrag?.suppressClickRef.current) return; placed.onToggle(swatch); }}
            onDoubleClick={() => placed.onEdit(swatch)}
            onContextMenu={event => { event.preventDefault(); placed.onEdit(swatch); }}
            {...placed.handlers(swatch)} style={{ background: swatch.gradient }}/>
  );

  return (
    <section className={`ptn${collapsed ? ' is-collapsed' : ''}`} data-testid="overlays-panel" aria-label="Overlays" data-tabbed="">
      <div className="pnl-bar" data-testid="overlays-titlebar" title="Double-click to fold or unfold" onDoubleClick={barDouble}>
        <button type="button" className="pnl-fold" data-testid="overlays-fold" aria-expanded={!collapsed} aria-controls="ptn-overlays-body"
                aria-label={collapsed ? 'Open the Overlays panel' : 'Fold the Overlays panel away'} title={collapsed ? 'Open the Overlays panel' : 'Fold the Overlays panel away'}
                onClick={() => setCollapsed(!collapsed)} onDoubleClick={event => event.stopPropagation()}>{Icon.chevron}</button>
        <DockTitle title="Overlays"/>
        <span className="pnl-fill"/>
        <DockBarTools/>
      </div>

      {!collapsed && (
        <div className="ptn-body" id="ptn-overlays-body">
          <div className="ptn-tabpanel" id="ptn-panel-overlays">
            {placed.takes?.length > 0 && (
              <>
                <div className="pl-yours-label" data-testid="takes-label">Yours</div>
                <div className="ptn-swatches ptn-overlay-swatches pl-yours" data-testid="pattern-takes" role="group" aria-label="Your takes">
                  {placed.takes.map(placedSwatch)}
                </div>
              </>
            )}
            {/* The same box as the pattern swatches, and as tall as Recent and the swatches together. */}
            <div className="ptn-swatches ptn-overlay-swatches" data-testid="pattern-placed" role="group" aria-label="Overlays"
                 ref={swatchBoxRef} data-rows={swatchH === 0 ? '0' : undefined} style={boxStyle}>
              {[...PLACED_SWATCHES, ...(placed.presets || [])].map(placedSwatch)}
            </div>
            {/* A selected overlay's settings float over what is below, so nothing
                under the panel moves. In the flow there is only the bar the preview always takes. */}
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
          {/* The same quiet bar as the foot of Layers: new on the left of the icons, delete the last. */}
          <div className="lyr-foot lyr-foot-arrange" role="toolbar" aria-label="Overlay tools" data-testid="overlays-foot">
            <span className="lyr-foot-count"/>
            <button type="button" className="lyr-icon" data-testid="overlay-new" aria-label="New overlay" title="New overlay: a picture over everything, or over what is selected"
                    onClick={placed.onNew}>{Icon.new}</button>
            <button type="button" className="lyr-icon" data-testid="overlay-delete" aria-label="Delete the selected overlay" disabled={!placed.overlayId}
                    title={placed.overlayId ? 'Delete the selected overlay' : 'Delete: select an overlay first'}
                    onClick={placed.onOff}>{Icon.bin}</button>
          </div>
        </div>
      )}
    </section>
  );
}
