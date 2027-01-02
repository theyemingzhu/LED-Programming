import { PartPopover } from './PartPopover.jsx';
import { usePaintLive } from '../canvas/paintLiveStore.js';
import { publishLockedStripIds } from '../../../lib/layerLocks.js';
import { releaseTimeline } from '../timeline/timelineEngagement.js';
import { physicalStrips, shownTwins, twinsOfStrip } from '../../../lib/stripTwins.js';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import './layers-panel.css';
import { useProject } from '../../../state/ProjectContext.jsx';
import {
  activeGrouping, groupingsAreEmpty, addBlankGrouping, addBuiltSwatch, addEmptyGrouping, addGrouping, addKaleidoscope, allLayers, duplicateSwatch, insertStripAfter, removeSwatch, addLayer, canMoveNodes, findLayer, flattenGrouping, isKaleidoscope, KALEIDOSCOPE_SIDES,
  kaleidoscopeReflects, kaleidoscopeSidesOf, layerCanFlow, layerRef, removeKaleidoscope, setKaleidoscope,
  compileGroupingMap, duplicateLayer, moveNodes, playsOwnLook, releaseNodes, removeGrouping, removeLayer, renameGrouping, renameLayer, seedGrouping,
  resolveGrouping, selectGrouping, stripIdsIn,
  WHOLE_PIECE, WHOLE_PIECE_NAME, canMirror, clearPatterns, groupRows, patternClickOf, patternStateOf, playLayerLook, playStripLook, playedGrouping, setLayerMirror, setPatternShown, ungroupLayer,
  stripLookOf, stripRef, swatchOf, swatchUsage, unsortedStripIds,
} from '../../../lib/groupings.js';
import { rowsInWords } from '../../../lib/adjust.js';
import { useRowSelection } from '../comps/rowSelectionStore.js';
import { galleryPaceAll, galleryPaceSentence } from '../../../lib/galleryPaceAll.js';
import { bandOfReact, groupingReactsToSound, spreadPlayers, spreadSoundAcrossLayers, soundOffForLayers } from '../../../lib/soundSpread.js';
import { arrangementUseCounts, renamePlaylistComps, repointPlaylistArrangement } from '../../../lib/playlistArrangements.js';
import { entryPlaysComp, withCompInController } from '../../../lib/cardPlaylist.js';
import { arrangementCardFit } from '../../../lib/cardArrangement.js';
import { cardRoomNotice, cardWiringCapabilities } from '../../../lib/cardCapabilityEvidence.js';
import { useCardTableLimits } from '../../../lib/useCardTableLimits.js';
import { mirrorNeedsFlip } from '../../../lib/mirrorDirection.js';
import { findMirrorPartner, mirrorFit } from '../../../lib/mirrorPartner.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { createPortal } from 'react-dom';
import { ExploreWall } from '../explore/ExploreWall.jsx';
import { exploreTargets, keepTile } from '../../../lib/exploreSession.js';
import { pinBuckets } from '../../../lib/editorGroupings.js';
import { placedFitStrips, placedLookFromSwatch, prepareLoopStills, presetSwatches, takeTileSwatches } from '../../../lib/placedSwatches.js';
import { setPlacedLookPreview, setPlacedLookSavedAs, usePlacedLookPreview, usePlacedLookSavedAs } from '../canvas/mirrorEcho.js';
import { MAX_OVERLAYS, addOverlay, normalizeOverlay, overlayDefaultName, overlaysOf, removeOverlay, setOverlayHidden, setOverlayLocked, updateOverlay } from '../../../lib/overlays.js';
import { normalizePlacedLook } from '../../../lib/placedLook.js';
import { overlayPresetPatch, presetAsPatch, savedOverlayPresets } from '../../../lib/overlayPresets.js';
import { normalizeOverlayEffects } from '../../../lib/overlayEffects.js';
import { overlayDropChange, overlayLiftItem, overlayRowsUnder } from './overlayPanel.js';
import { repeatCount, repeatMark } from '../../../lib/repeats.js';
import { legacyInspectorDefault } from '../../../lib/layoutSideTab.js';
import { OverlayIcon, OverlayRow, OverlaysSection } from './OverlaysSection.jsx';
import { overlayTargetChoices, overlayTargetSummary } from './OverlaySettings.jsx';
import { activeColumnId, columnsOf, hasColumns } from '../../../lib/compColumns.js';
import { keepComp } from '../../../lib/compLock.js';
import { OVERLAY_OPTIONS_EVENT, selectOverlay, selectedOverlayIn, setOverlayDrawer, setOverlayTrial, useSelectedOverlay } from './overlayStore.js';
import { getLookDesigner, setLookDesigner } from '../canvas/lookDesignerStore.js';
import { schematicStripColor } from '../shared/gpioColors.js';
import { layerChipFor } from './layerChip.js';
import { useGroupings } from '../hooks/useGroupings.js';
import { arrangeTints, layerTint } from './layerTints.js';
import { usePointerDrag, useRowShift, startTouchHold, HOVER_OPEN_MS } from './usePointerDrag.js';
import { formatCombo, shortcutFor } from '../../../lib/shortcuts.js';
import { handleMenuKey } from '../../../lib/menuNav.js';
import { SoundMark, reactsToSound } from './SoundRow.jsx';
import { EmptyHint } from './EmptyHint.jsx';
import { OverlaysPanel, PatternPanel, patternGradient, useRecentPatterns } from './PatternPanel.jsx';
import { MotionPanel } from './MotionPanel.jsx';
import { PropertiesPanel } from './PropertiesPanel.jsx';
import { LayerOptions } from './LayerOptions.jsx';
import { showFlowFor } from './flowStore.js';
import { StripAdvanced } from './StripAdvanced.jsx';
import { ControlBar } from './ControlBar.jsx';
import { artboardLabel } from '../../../lib/canvasChrome.js';
import { RowDragGhost } from './RowDragGhost.jsx';
import { SelectionSection } from './SelectionSection.jsx';
import { SwatchOptions } from './SwatchOptions.jsx';
import { activateDockTab } from './dock/panelDock.js';
import { OverlayOptions } from './OverlayOptions.jsx';
import { useOverlayClips } from './useOverlayClips.js';
import { SymmetryOptions } from './SymmetryOptions.jsx';
import { DockBarTools, DockFold, DockFoldReport, DockPanel, DockTitle, PanelDock } from './dock/PanelDock.jsx';
import { SideCollapseButton } from './dock/SideRail.jsx';
import { WindowMenu } from './dock/WindowMenu.jsx';
import { useFollowArtwork } from '../hooks/useFollowArtwork.js';
import { NameField, WiringPanel, outputNumbers, pinName, useTimedMessage } from './WiringPanel.jsx';
import { hasArtworkPaths, isCardPlaceholderStrip } from '../../../lib/cardPlaceholderStrip.js';
import { CardWiringDiffersLine } from './CardWiringGuard.jsx';

// The Layers panel, laid out like Illustrator's.
//
// - Layers hold strips and other layers, to any depth. A layer opens and closes
//   with its arrow, hides with its eye, renames in place, and drags anywhere.
// - The order listed is the order it plays: a layer plays as one line through
//   everything inside it, top to bottom.
// - A pattern on a layer, or on the Whole piece row at the top, plays on everything under it. The square
//   at the end of a row says what its pattern does (plays, waits under a pattern over it, or is hidden),
//   and one click on it hides the pattern or brings it back. Nothing is erased. The rule is in lib/groupings.js.
// - Kaleidoscope: a layer that cuts each group inside it into equal parts, the others reflecting the first.
// - Mirror is a link: a layer shows what another layer shows. The Mirror button finds the
//   other side of the selected layer from the drawing (lib/mirrorPartner.js).
// - Group puts rows together as one closed row with one pattern. Ungroup brings the rows back.
// - Strips are the physical truth (pin colour, pixel count, flip, split). Those
//   are the same in every grouping. Rows show only the pin tab, the name and the
//   pixel count; every other action lives in the options dialog (double-click).
// - The switch at the top picks which grouping is shown and played.

const Icon = {
  chevron: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>,
  flip: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5h10m-2.5-2.5 2.5 2.5-2.5 2.5M13.5 10.5h-10m2.5-2.5-2.5 2.5 2.5 2.5"/></svg>,
  mirror: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12M5.500 5 2.500 8l3 3zM10.500 5l3 3-3 3z"/></svg>,
  clear: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.500 2.500 13.500 6.500 7 13H4.500L2.500 11zM5.750 6.250l4 4M7 13h6.500"/></svg>,
  group: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.500 5V2.500H5M11 2.500h2.500V5M13.500 11v2.500H11M5 13.500H2.500V11M5 5h4v4H5zM11 7v4H7"/></svg>,
  kaleidoscope: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.500 13.500 4.750v6.500L8 14.500 2.500 11.250v-6.500zM8 1.500v13M2.500 4.750l11 6.500M13.500 4.750l-11 6.500"/></svg>,
  flow: <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="1.200"/><circle cx="8" cy="8" r="3.600"/><circle cx="8" cy="8" r="6.200"/></svg>,
  symmetry: <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.500"/><path d="M8 2.500v11M2.500 8h11M4.100 4.100l7.800 7.800M11.900 4.100l-7.800 7.800"/></svg>,
  plus: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>,
  comp: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.500 4h7M2.500 8h5M2.500 12h4M11 7.500v5l3.500-2.500z"/></svg>,
  more: <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.500" cy="8" r="0.800"/><circle cx="8" cy="8" r="0.800"/><circle cx="12.500" cy="8" r="0.800"/></svg>,
  eye: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8z"/><circle cx="8" cy="8" r="2"/></svg>,
  eyeOff: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.500 8S4 3.500 8 3.500c.9 0 1.700.2 2.400.5M14.500 8s-2.500 4.500-6.500 4.500c-.9 0-1.700-.2-2.400-.5M2.500 2.500l11 11"/></svg>,
  trash: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.500 4.500h11M6 4.500V3h4v1.500M4 4.500l.6 8.500h6.800l.6-8.500M6.500 7v4M9.500 7v4"/></svg>,
  duplicate: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.500 5.500h7v8h-7zM3.500 10.500v-8h7"/></svg>,
  sublayer: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.500v7h3.500M6.500 9.500 5 8m1.500 1.500L5 11M9 7.500h4.500v5H9z"/></svg>,
};

const FLOW_MARK_NAMES = { straight: 'Straight', centre: 'From the centre', around: 'Around', path: 'Drawn path' };

const closedKey = (projectId, groupingId) => `lw_layout_layers_closed:${String(projectId || 'default')}:${groupingId}`;
function readClosed(key, before = () => new Set()) {
  try {
    const stored = window.localStorage.getItem(key);
    if (stored == null) return before();
    const parsed = JSON.parse(stored || '[]');
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch { return new Set(); }
}
function writeClosed(key, set) {
  try { window.localStorage.setItem(key, JSON.stringify([...set])); } catch { /* Kept in memory for this visit. */ }
}


// Arrangement tabs: each keeps at least this width, and the overflow button has a fixed width (see layers-panel.css).
const TAB_MIN_PX = 44;
const OVERFLOW_PX = 30;
// The `▸N` count on a tab. A tab that carries one needs this much more than TAB_MIN_PX.
const USES_PX = 22;

// Wiring and Arrange are two modes of the same panel. LayoutScreen owns the
// switch, the mode and the lock (it lives in the side column's top row) and
// hands them down.
export const LayersLockIcon = <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.500" y="7" width="9" height="6.500" rx="1"/><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2"/></svg>;

const WIRING_TAB_ICON = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.500 1.500v3.500M10.500 1.500v3.500M3.500 5h9v2.500a4.500 4.500 0 0 1-9 0zM8 12v2.500"/></svg>;
const WIRING_LOCK_SHUT = <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.500" y="7" width="9" height="6.500" rx="1.200"/><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2"/></svg>;
const WIRING_LOCK_OPEN = <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.500" y="7" width="9" height="6.500" rx="1.200"/><path d="M5.500 7V5a2.500 2.500 0 0 1 4.900-.7"/></svg>;

const SWATCH_DRAG_PX = 6;
const LANDED_MS = 520;

const isLayerRef = ref => ref.startsWith('layer:');
const idOfRef = ref => ref.slice(ref.indexOf(':') + 1);
const nodeRef = node => (node.stripId ? stripRef(node.stripId) : layerRef(node.id));

const BAND_WORDS = { bass: 'the bass', low: 'the bass', mid: 'the mids', mids: 'the mids', high: 'the highs', highs: 'the highs', treble: 'the highs' };

// The lowest whole number no arrangement is named yet: 1, 2, 3...
export function nextCompNumber(groupings) {
  const taken = new Set((groupings || []).map(item => String(item.name).trim()));
  let n = 1;
  while (taken.has(String(n))) n += 1;
  return String(n);
}

export function LayersPanel({ state, actionsRef, liveFrameRef = null, mode, wiringLocked, onLockWiring, onUnlockWiring, onMode = null, symmetryRequest = 0, onPatternDrop, onPatternLanded, livePhone = false, onGuideStrip = null, onCutPreview = null, exploreSlot = null, sideCollapse = null, toolsAvailable = false, controlSlot = null, drawerSlot = null, build = null }) {
  const { projectId, projectLifecycle, selectStrips, sectionTargets, standaloneController, setStandaloneController, compiledWiring, layoutSymmetry, patchBoard, setPatchBoard, pushLayoutHistory, undoLayout } = useProject();
  const {
    strips: allStrips, gpioColors, hidden, setHidden, layers: vectorLayers, selStripId, selectedStripIds, selectStrip, toggleStripSel, renameStrip,
    previewPlaying, togglePreviewPlaying, enableLightPreview,
  } = state;
  // Twins only mirror a strip's drawing. They hold no LEDs and sit in no layer,
  // row or count here; only the selected one reaches Advanced.
  const strips = useMemo(() => physicalStrips(allStrips), [allStrips]);
  const viewport = state.vpRef;
  const canPrepareLoops = !build?.open && !previewPlaying && strips.some(strip => !hidden?.[strip.id] && strip.pixels?.length);
  useEffect(() => {
    if (!canPrepareLoops) return;
    return prepareLoopStills(() => {
      const view = viewport?.current;
      return view?.isConnected && !view.closest('[hidden], [inert]');
    });
  }, [canPrepareLoops, viewport]);
  const art = useMemo(() => [...strips, ...shownTwins(allStrips, hidden)], [strips, allStrips, hidden]); // pictures of the piece
  const [groupings, update, savedGroupings] = useGroupings(projectId, strips, state);
  const grouping = activeGrouping(groupings);
  // Looks are stored as swatch ids. Everything that reads a look reads this copy, where each one is resolved.
  const resolved = useMemo(() => resolveGrouping(groupings, grouping), [groupings, grouping]);
  const stripById = useMemo(() => new Map(strips.map(strip => [strip.id, strip])), [strips]);
  // Loose strips (in no layer) are listed in wire order, pin by pin.
  const wireOrder = useMemo(() => {
    const ordered = (gpioColors?.groups || []).flatMap(group => group.strips).filter(Boolean);
    const seen = new Set(ordered.map(strip => strip.id));
    return [...ordered, ...strips.filter(strip => !seen.has(strip.id))];
  }, [gpioColors, strips]);
  const pinOf = useMemo(() => {
    const pins = new Map();
    for (const group of gpioColors?.groups || []) for (const strip of group.strips) if (strip) pins.set(strip.id, group.output.pin);
    return pins;
  }, [gpioColors]);
  const outputNumberOf = useMemo(() => outputNumbers(gpioColors), [gpioColors]);
  const unsorted = unsortedStripIds(grouping, wireOrder).map(id => stripById.get(id)).filter(Boolean);
  const selectedIds = useMemo(() => new Set([...(selectedStripIds || []), selStripId].filter(Boolean)), [selectedStripIds, selStripId]);

  const advancedStrip = selectedIds.size === 1 ? (stripById.get([...selectedIds][0]) || (allStrips || []).find(strip => strip.id === [...selectedIds][0]) || null) : null;
  const [pickedLayers, setLayerSel] = useState(() => new Set());
  const [lastGroup, setLastGroup] = useState(null);
  // The canvas history restores strip IDs. If Undo removed the selected
  // group, recover the actual rows that went into it. A different selection,
  // document, arrangement or set of strips must not inherit these rows.
  const layerSel = lastGroup?.selection === pickedLayers
    && lastGroup.generation === projectLifecycle.generation && lastGroup.arrangement === grouping.id
    && !findLayer(grouping, lastGroup.id) && lastGroup.strips.length === selectedIds.size
    && lastGroup.strips.every(id => selectedIds.has(id))
    ? lastGroup.layers : pickedLayers;
  const toggledRef = useRef(null); // the row whose pattern square was pressed last, for a double-click
  const [renaming, setRenaming] = useState(null); // { kind: 'strip' | 'layer' | 'grouping', id }
  const [optionsTarget, setOptionsTarget] = useState(null); // { kind: 'layer', id }: Layer options is open
  // A strip's settings live in the Advanced fold, not a dialog. Bumping this opens the fold and scrolls it in.
  const [advancedReveal, setAdvancedReveal] = useState(0);
  // A GPIO chip in Arrange sends the owner to that strip's row in Wiring.
  const [wiringReveal, setWiringReveal] = useState(null); // { id, n }
  // A GPIO selected in Wiring: its settings take the place of the strip's Advanced fold.
  const [selectedPin, setSelectedPin] = useState(null);
  const showInWiring = stripId => {
    selectStrip?.(stripId);
    setWiringReveal(current => ({ id: stripId, n: (current?.n || 0) + 1 }));
    onMode?.('wiring');
  };
  const revealStripAdvanced = stripId => {
    if (stripId && !(selectedIds.size === 1 && selectedIds.has(stripId))) selectStrip?.(stripId);
    setAdvancedReveal(count => count + 1);
  };
  const [editingSwatch, setEditingSwatch] = useState(null); // a swatch id while Swatch options is open
  const exploreCloseRef = useRef(null); // the open Explore wall's own Back, so other routes close it the same way
  const [explore, setExplore] = useState(null); // while Explore covers the canvas: { groupingId, grouping, targets, scopeLabel }
  const [editingPlaced, setEditingPlaced] = useState(false); // while Placed look options is open
  const [editingSymmetry, setEditingSymmetry] = useState(false); // while Symmetry options is open
  const focusSymmetryAfter = useRef(false); // hand focus back to the Symmetry button once the box closes
  // A placed swatch adds an overlay to the open arrangement (lib/overlays.js);
  // the one selected is what the swatches, Edit and Off work on.
  const selectedOverlay = selectedOverlayIn(grouping, useSelectedOverlay());
  const key = closedKey(projectId, grouping.id);
  // Shapes that repeat are one row, "Petals × 8" (lib/repeats.js). Until a layer has been opened or
  // closed by hand, those that all play one thing start closed.
  const repeats = useMemo(() => {
    const byId = new Map(strips.map(strip => [strip.id, strip]));
    const counts = new Map(); const shut = [];
    const walk = layer => {
      const own = layer.children.filter(child => child.stripId);
      const count = own.length === layer.children.length ? repeatCount(own.map(child => byId.get(child.stripId))) : 0;
      if (count) { counts.set(layer.id, count); if (own.every(child => !child.look)) shut.push(layer.id); }
      layer.children.forEach(child => { if (!child.stripId) walk(child); });
    };
    grouping.layers.forEach(walk);
    return { counts, shut };
  }, [grouping, strips]);
  const [ownerLayout] = useState(() => { try { return !legacyInspectorDefault(import.meta.env, window.localStorage); } catch { return true; } });
  const [closedStore, setClosedStore] = useState({ key: null, set: null });
  const closed = closedStore.key === key ? closedStore.set : readClosed(key, () => new Set(ownerLayout ? repeats.shut : []));
  const setClosedIds = change => {
    const next = change(closed);
    writeClosed(key, next);
    setClosedStore({ key, set: next });
  };
  // Locks live beside the open arrangement in this browser, not in the project: a Set of row refs.
  // Locking a layer locks everything inside it (see isLocked).
  const locksKey = `lw_layout_layer_locks:${String(projectId || 'default')}:${grouping.id}`;
  const [lockStore, setLockStore] = useState(() => ({ key: locksKey, set: readClosed(locksKey) }));
  const locks = lockStore.key === locksKey ? lockStore.set : readClosed(locksKey);
  const locksRef = useRef(locks);
  locksRef.current = locks;
  const setLocksTo = next => {
    locksRef.current = next;
    writeClosed(locksKey, next);
    setLockStore({ key: locksKey, set: next });
  };
  const anchorRef = useRef(null); // the row a Shift-click range grows from
  const swipeRef = useRef(null); // a held swipe down the eye or lock column
  const [ctx, setCtx] = useState(null); // { x, y, ref, refs } while the right-click menu is open
  // Each bar's fold lives in the dock. Comps reports its fold up here, only to refit its tab row.
  const [compsFoldSeen, setCompsFoldSeen] = useState(false);
  const [ledError, showLedError] = useTimedMessage();

  // The real strips show the frame the artwork is drawing, by itself. The hook
  // sits before the Wiring return, where the wiring marker has the lights.
  const { card, wiringGuard, liveWanted, powerHold } = useFollowArtwork({ state, strips, groupings: savedGroupings, liveFrameRef, inFront: mode !== 'wiring' });
  const panelRef = useRef(null);

  // Arrangement tabs. Every tab keeps at least TAB_MIN_PX; tabs that cannot fit go
  // into the overflow menu, from the end of the list, never the open one.
  const arrangements = groupings.groupings;
  const arrangementCount = arrangements.length;
  const openIndex = Math.max(0, arrangements.findIndex(item => item.id === grouping.id));
  const [hiddenCount, setHiddenCount] = useState(0);
  // How many playlist entries play on each arrangement. Shown as `▸N` on the tab.
  const playlistEntries = standaloneController?.playlist;
  const useCounts = useMemo(() => arrangementUseCounts(playlistEntries, groupings), [playlistEntries, groupings]);
  const usesKey = arrangements.map(item => useCounts.get(item.id) || 0).join(',');
  const [hideUses, setHideUses] = useState(false);
  const [menu, setMenu] = useState(null); // null | 'more' | 'overflow' | 'ctx' | 'kal'
  const [kalMenu, setKalMenu] = useState(null); // { layerId, x, y } while a Kaleidoscope's tag menu is open
  // A comp is the open arrangement played from the playlist, by reference: the
  // entry holds only the arrangement's id, so tuning it here tunes the comp.
  // With several comps it is the open one, not the arrangement's first.
  const openCompId = hasColumns(grouping) ? activeColumnId(grouping) : null;
  const compColumns = columnsOf(grouping);
  const openCompName = compColumns.find(column => column.id === openCompId)?.name || grouping.name;
  const inPlaylist = (playlistEntries || []).some(entry => entryPlaysComp(entry, grouping, openCompId));
  // Tells the Timeline to show where a comp is (it opens, selects and scrolls to it).
  const revealInTimeline = (groupingId, columnId = null) => window.setTimeout(() => window.dispatchEvent(new CustomEvent('lw:timeline-reveal', { detail: { groupingId, columnId } })), 0);
  // Moments of this comp that hold layer changes: taking the comp out would lose them, so it asks first.
  const momentsWithChanges = (Array.isArray(playlistEntries) ? playlistEntries : [])
    .filter(entry => entryPlaysComp(entry, grouping, openCompId) && Array.isArray(entry.changes) && entry.changes.length).length;
  const applyCompToggle = () => {
    setMenu(null);
    setStandaloneController(previous => withCompInController(previous, grouping, !inPlaylist, { groupingIds: arrangements.map(item => item.id), columnId: openCompId }));
    if (!inPlaylist) revealInTimeline(grouping.id, openCompId);
  };
  const toggleComp = () => {
    if (inPlaylist && momentsWithChanges) { setMenu(menu === 'takeout' ? null : 'takeout'); return; }
    applyCompToggle();
  };
  const tabsRef = useRef(null);
  const shellRef = useRef(null);
  const menuListRef = useRef(null);
  const tabFocusRef = useRef(null);
  const fitRef = useRef(null);
  // Deleting a comp asks first, in the comp menu itself. It also moves the Moments that played on it.
  const [deleteTarget, setDeleteTarget] = useState(null);
  const deleteFallback = deleteTarget ? arrangements.find(item => item.id !== deleteTarget.id) : null;
  const deleteUsed = deleteFallback ? useCounts.get(deleteTarget.id) || 0 : 0;
  const deleteArrangement = target => {
    if (arrangementCount < 2) return;
    setDeleteTarget(target);
    setMenu('delete');
  };
  const confirmDeleteArrangement = () => {
    const target = deleteTarget;
    setDeleteTarget(null);
    setMenu(null);
    if (!target) return;
    const fallback = arrangements.find(item => item.id !== target.id);
    if (!fallback) return;
    const used = useCounts.get(target.id) || 0;
    update(current => removeGrouping(current, target.id));
    if (used) {
      setStandaloneController(previous => {
        const list = previous?.playlist;
        const repointed = repointPlaylistArrangement(list, target.id, fallback.id);
        return repointed === list ? previous : { ...previous, playlist: repointed };
      });
    }
  };
  const hiddenN = Math.min(hiddenCount, Math.max(0, arrangementCount - 1));
  const shownIndexes = useMemo(() => {
    const all = arrangements.map((_item, index) => index);
    if (!hiddenN) return all;
    const keep = arrangementCount - hiddenN;
    return openIndex < keep ? all.slice(0, keep) : [...all.slice(0, keep - 1), openIndex];
  }, [arrangements, arrangementCount, hiddenN, openIndex]);
  const hiddenArrangements = arrangements.filter((_item, index) => !shownIndexes.includes(index));
  const tabsKey = `${arrangements.map(item => `${item.id}:${item.name}`).join('|')}#${grouping.id}#${mode}#${compsFoldSeen}#${usesKey}`;
  fitRef.current = () => {
    const row = tabsRef.current;
    if (!row) return;
    const fixed = [...row.querySelectorAll('[data-arr-fixed]')].reduce((sum, element) => sum + element.offsetWidth, 0);
    const available = row.clientWidth - fixed;
    // Order of giving way: tabs shrink to their minimum, then the counts go,
    // then tabs move into the overflow menu. Arithmetic only, no trial render.
    const withCounts = arrangements.reduce((sum, item) => sum + TAB_MIN_PX + (useCounts.get(item.id) ? USES_PX : 0), 0);
    const hide = withCounts > available;
    let next = 0;
    if (arrangementCount * TAB_MIN_PX > available) {
      next = arrangementCount - Math.max(1, Math.floor((available - OVERFLOW_PX) / TAB_MIN_PX));
    }
    next = Math.max(0, Math.min(next, arrangementCount - 1));
    setHideUses(current => (current === hide ? current : hide));
    setHiddenCount(current => (current === next ? current : next));
  };
  useLayoutEffect(() => { fitRef.current?.(); }, [tabsKey]);
  useEffect(() => {
    const row = tabsRef.current;
    if (!row || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => fitRef.current?.());
    observer.observe(row);
    return () => observer.disconnect();
  }, [mode, compsFoldSeen]);
  useEffect(() => {
    const id = tabFocusRef.current;
    if (!id) return;
    tabFocusRef.current = null;
    (panelRef.current || shellRef.current)?.querySelector(id === 'wiring' ? '[data-testid="mode-wiring"]' : id === 'arrange' ? '[data-testid="mode-arrange-tab"]' : `[data-testid="grouping-${id}"]`)?.focus();
  });
  const openerOf = kind => (kind === 'ctx'
    ? (ctx ? panelRef.current?.querySelector(`[data-layer-ref="${ctx.ref}"]`) : null)
    : kind === 'kal'
      ? (kalMenu ? panelRef.current?.querySelector(`[data-testid="layer-kaleidoscope-${kalMenu.layerId}"]`) : null)
      : panelRef.current?.querySelector(`[data-arr-menu-button="${kind}"]`));
  const closeMenu = returnFocus => {
    const kind = menu;
    setMenu(null);
    if (returnFocus && kind) openerOf(kind)?.focus();
  };
  useEffect(() => {
    if (!menu) return undefined;
    menuListRef.current?.querySelector('[role="menuitem"]')?.focus();
    const onDown = event => { if (!event.target.closest?.('[data-arr-menu]')) setMenu(null); };
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setMenu(null);
      openerOf(menu)?.focus();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); };
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusAfterRef = useRef(null);
  const focusSwatchAfter = useRef(null);
  const focusPlacedAfter = useRef(null); // 'edit' or 'row:<id>', to focus once Overlay options closes
  // A pattern swatch dragged from the Pattern panel onto a row, and the rows whose pattern just landed.
  const [recent, pushRecent] = useRecentPatterns();
  const [swatchDrag, setSwatchDrag] = useState(null); // { swatchId, label, gradient, placed, x, y, rowRef, effective, also }
  const [landed, setLanded] = useState({}); // ref -> { phase, gradient }, for LANDED_MS
  const swatchPending = useRef(null);
  const swatchSuppressClick = useRef(false);
  const landTimers = useRef(new Map());
  const swatchDragging = Boolean(swatchDrag);
  const landToken = useRef(0);
  // Tell the canvas which strips a held swatch would change, so it can draw a halo on them.
  const hoverKey = swatchDrag?.stripIds?.length ? `${swatchDrag.gradient || ''}|${swatchDrag.stripIds.join(',')}` : '';
  useEffect(() => {
    onPatternDrop?.(hoverKey ? { hoverStripIds: swatchDrag.stripIds, gradient: swatchDrag.gradient || '' } : null);
  }, [hoverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { onPatternDrop?.(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timers = landTimers.current;
    return () => { timers.forEach(timer => window.clearTimeout(timer)); timers.clear(); };
  }, []);
  useEffect(() => () => swatchPending.current?.hold?.stop(), []);
  // Escape puts a lifted swatch back. Delete does too, and an overlay in hand is deleted.
  useEffect(() => {
    if (!swatchDragging) return undefined;
    const onKey = event => {
      const deletes = event.key === 'Delete' || event.key === 'Backspace';
      if (event.key !== 'Escape' && !deletes) return;
      event.preventDefault();
      event.stopPropagation();
      const pending = swatchPending.current;
      if (pending) pending.cancelled = true;
      setSwatchDrag(null);
      if (deletes && pending?.overlayId) deleteOverlayRef.current(pending.overlayId);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [swatchDragging]);
  const deleteOverlayRef = useRef(null);
  deleteOverlayRef.current = overlayId => {
    if (selectedOverlay?.id === overlayId) selectOverlay(null);
    update(current => removeOverlay(current, grouping.id, overlayId));
  };
  const trashRef = useRef(null);
  const overTrash = point => {
    const box = trashRef.current?.getBoundingClientRect();
    return Boolean(box && point && point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom);
  };
  const actions = () => actionsRef?.current || {};

  // The tree, flattened once: where each node sits, and which rows show.
  const rows = useMemo(() => flattenGrouping(grouping), [grouping]);
  const tints = useMemo(() => arrangeTints(grouping, strips, gpioColors), [grouping, strips, gpioColors]);
  const stripNames = useMemo(() => Object.fromEntries((strips || []).map(strip => [strip.id, strip.name || strip.id])), [strips]);
  // The separately playing parts: players, strips with their own look, and strips in no layer. A card plays about 12.
  const partsMap = useMemo(() => compileGroupingMap(resolved, strips), [resolved, strips]);
  // Exactly the parts a save would send (lib/cardArrangement.js), mirrors and
  // source lines included, when the wiring compiles; the layer count otherwise.
  const cardTables = useCardTableLimits();
  const PARTS_AT_ONCE = cardTables.limits.zones;
  const cardFit = useMemo(() => arrangementCardFit({ groupings: groupingsAreEmpty(savedGroupings) && compiledWiring?.groupings || savedGroupings, groupingId: grouping.id, compiled: compiledWiring, capabilities: cardWiringCapabilities(cardTables.limits) }), [savedGroupings, grouping.id, compiledWiring, cardTables.limits]);
  const partsPlaying = grouping.patternsCleared ? 0 : compiledWiring?.ok ? cardFit.parts : partsMap.players.length + partsMap.stripPlayers.length
    + partsMap.kaleidoscopes.reduce((sum, entry) => sum + entry.parts.length, 0)
    + partsMap.unsorted.filter(id => !partsMap.stripPlayers.some(entry => entry.stripId === id)).length;
  const partsProblem = compiledWiring?.ok ? cardFit.problem : null;
  const partsOver = Boolean(partsProblem) || partsPlaying > PARTS_AT_ONCE;
  const partsNotice = cardRoomNotice({ kind: 'zones', count: partsPlaying, noun: 'parts', limits: cardTables.limits, connected: cardTables.connected });
  const info = useMemo(() => {
    const map = new Map();
    for (const row of rows) map.set(row.type === 'layer' ? layerRef(row.layer.id) : stripRef(row.stripId), { parentId: row.parentId ?? null, depth: row.depth, row });
    for (const strip of unsorted) map.set(stripRef(strip.id), { parentId: null, depth: 0, unsorted: true });
    return map;
  }, [rows, unsorted]);
  const visible = useMemo(() => {
    const shown = [];
    let hideBelow = null;
    for (const row of rows) {
      if (hideBelow !== null && row.depth > hideBelow) continue;
      hideBelow = null;
      shown.push(row);
      if (row.type === 'layer' && closed.has(row.layer.id)) hideBelow = row.depth;
    }
    return shown;
  }, [rows, closed]);
  const rowRef = row => (row.type === 'layer' ? layerRef(row.layer.id) : stripRef(row.stripId));
  const orderedRefs = useMemo(() => [...rows.map(rowRef), ...unsorted.map(strip => stripRef(strip.id))], [rows, unsorted]);

  const layerPath = layerId => {
    const names = [];
    for (let id = layerId; id; id = info.get(layerRef(id))?.parentId) names.unshift(findLayer(grouping, id)?.name || '');
    return names.join(' / ');
  };
  const childRefs = parentId => (parentId ? findLayer(grouping, parentId)?.children : grouping.layers)?.map(nodeRef) ?? [];
  const ancestorLayerIds = ref => {
    const out = [];
    for (let id = info.get(ref)?.parentId; id; id = info.get(layerRef(id))?.parentId) out.push(id);
    return out;
  };
  // A row is locked by its own lock or by any layer around it.
  const isLocked = ref => locks.has(ref) || ancestorLayerIds(ref).some(id => locks.has(layerRef(id)));
  // The canvas leaves locked strips out of a rotate or flip, so it needs to know which they are.
  const lockedKey = strips.filter(strip => isLocked(stripRef(strip.id))).map(strip => strip.id).join('\n');
  useEffect(() => { publishLockedStripIds(lockedKey ? lockedKey.split('\n') : []); }, [lockedKey]);
  const stripIdsOfRef = ref => (isLayerRef(ref) ? stripIdsIn(findLayer(grouping, idOfRef(ref))) : [idOfRef(ref)]);
  // The rows with no row above them that is also in the list.
  const topRefs = refs => refs.filter(ref => !ancestorLayerIds(ref).some(id => refs.includes(layerRef(id))));
  // A row's name, and several rows in words: "3 strips", "2 layers", "2 layers and 1 strip".
  const rowName = ref => {
    if (ref === layerRef(WHOLE_PIECE)) return WHOLE_PIECE_NAME;
    return (isLayerRef(ref) ? findLayer(grouping, idOfRef(ref)) : stripById.get(idOfRef(ref)))?.name || '';
  };
  const layerIdsInside = layerId => {
    const out = [];
    const walk = layer => { for (const child of layer.children) if (!child.stripId) { out.push(child.id); walk(child); } };
    const layer = findLayer(grouping, layerId);
    if (layer) walk(layer);
    return out;
  };

  const liveLayerSel = useMemo(() => [...layerSel].filter(id => findLayer(grouping, id)), [layerSel, grouping]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Whole piece row is picked: it stands for everything, so no layer or strip is picked with it.
  const wholeSelected = layerSel.has(WHOLE_PIECE) && !liveLayerSel.length && !selectedIds.size;
  const stripIsSelected = id => selectedIds.has(id) && !ancestorLayerIds(stripRef(id)).some(ancestor => layerSel.has(ancestor));
  // Everything selected, without a strip that is already inside a selected layer.
  const selectionRefs = () => orderedRefs.filter(ref => (isLayerRef(ref) ? liveLayerSel.includes(idOfRef(ref)) : stripIsSelected(idOfRef(ref))));
  // Dragging a selected row takes the whole selection, in listed order. A locked row does not move.
  const dragIdsFor = ref => () => {
    if (isLocked(ref)) return [];
    const selection = topRefs(selectionRefs());
    const ids = selection.includes(ref) && selection.length > 1 ? selection : [ref];
    return ids.filter(id => !isLocked(id));
  };
  // The rows as listed on screen, open layers only, then the loose strips.
  const visibleRefs = [...visible.map(rowRef), ...unsorted.map(strip => stripRef(strip.id))];
  // What the keyboard and the right-click menu act on: the selection when the row is in it, else the row.
  const actRefs = ref => {
    const selection = topRefs(selectionRefs());
    return selection.includes(ref) ? selection : [ref];
  };

  // Escape or Done in Swatch options hands focus back to the swatch that was edited.
  useEffect(() => {
    const id = focusSwatchAfter.current;
    if (!id || editingSwatch) return;
    focusSwatchAfter.current = null;
    panelRef.current?.querySelector(`[data-swatch-id="${id}"]`)?.focus();
  });

  // Escape or Done in Placed look options hands focus back to the row or the button that opened it.
  useEffect(() => {
    const id = focusPlacedAfter.current;
    if (!id || editingPlaced) return;
    focusPlacedAfter.current = null;
    const panel = panelRef.current;
    const target = id === 'edit' ? document.querySelector('[data-testid="placed-edit"]')
      : panel?.querySelector(`[data-testid="overlay-row-${id.slice(4)}"]`);
    (target || panel?.querySelector('[data-testid^="overlay-slot-"]'))?.focus();
  });

  // Escape or Done in Symmetry options hands focus back to the arrangement menu button.
  useEffect(() => {
    if (!focusSymmetryAfter.current || editingSymmetry) return;
    focusSymmetryAfter.current = false;
    panelRef.current?.querySelector('[data-testid="grouping-menu"]')?.focus();
  });

  useEffect(() => {
    const ref = focusAfterRef.current;
    if (!ref) return;
    focusAfterRef.current = null;
    panelRef.current?.querySelector(`[data-layer-ref="${ref}"]`)?.focus();
  });

  // A strip chosen on the artwork: open the layers around it and bring its row into view.
  useEffect(() => {
    if (!selStripId || !stripById.has(selStripId) || selectedIds.size !== 1 || !stripIsSelected(selStripId)) return undefined;
    const closedAround = ancestorLayerIds(stripRef(selStripId)).filter(id => closed.has(id));
    if (closedAround.length) setClosedIds(current => { const next = new Set(current); closedAround.forEach(id => next.delete(id)); return next; });
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.querySelector(`[data-layer-ref="${stripRef(selStripId)}"]`)?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selStripId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Layers gives room to Adjust when something is picked (dock/panelDock.js): keep the picked row in sight as it shrinks.
  const pickedAny = liveLayerSel.length > 0 || selectedIds.size > 0;
  useEffect(() => {
    if (!pickedAny || !ownerLayout) return undefined;
    // Once when the panels have mostly moved, and once when the last of them stands still.
    const show = () => panelRef.current?.querySelector('.lyr-row[aria-selected="true"], .lyr-row.is-selected')?.scrollIntoView?.({ block: 'nearest' });
    const timers = [190, 480].map(wait => window.setTimeout(show, wait));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [pickedAny]); // eslint-disable-line react-hooks/exhaustive-deps
  // A swipe down the eye or lock column never outlives the panel.
  useEffect(() => {
    const swipe = swipeRef;
    return () => swipe.current?.stop?.();
  }, []);

  const openLayer = layerId => { if (closed.has(layerId)) setClosedIds(current => { const next = new Set(current); next.delete(layerId); return next; }); };

  const { drag, handlers, suppressClickRef } = usePointerDrag({
    disabled: Boolean(renaming),
    // A finger held on a row and lifted without moving opens the row's menu where it was held.
    onHoldRelease: (element, event) => {
      const ref = element?.dataset?.layerRef;
      if (ref) openContext({ preventDefault() {}, clientX: event.clientX, clientY: event.clientY }, ref);
    },
    getScroller: () => panelRef.current?.querySelector('.lyr-scroll'),
    // Holding a dragged row over a closed layer for a moment opens it, so the drop can go inside.
    hoverKey: drop => (drop.kind === 'move' && drop.mode === 'into' && closed.has(idOfRef(drop.targetRef)) ? drop.targetRef : null),
    onHoverOpen: ref => openLayer(idOfRef(ref)),
    resolve: (kind, refs, x, y) => {
      const element = document.elementFromPoint(x, y);
      if (!element || !panelRef.current?.contains(element)) return null;
      if (element.closest('[data-layer-trash]')) return { kind: 'trash' };
      if (element.closest('[data-layer-new]')) return { kind: 'new' };
      if (element.closest('[data-layer-unsorted]')) return { kind: 'unsorted' };
      if (element.closest('[data-layer-inert]')) return null;
      const rowElement = element.closest('[data-layer-ref]');
      if (rowElement) {
        // The Whole piece row stays on top: a row let go over it becomes the first one under it.
        const overWhole = rowElement.dataset.layerRef === layerRef(WHOLE_PIECE);
        const ref = overWhole ? childRefs(null)[0] : rowElement.dataset.layerRef;
        const node = info.get(ref);
        if (!node) return null;
        const box = rowElement.getBoundingClientRect();
        const fraction = overWhole ? 0 : (y - box.top) / (box.height || 1);
        const layer = isLayerRef(ref);
        const mode = layer ? (fraction < 0.3 ? 'before' : fraction > 0.7 ? 'after' : 'into') : (fraction < 0.5 ? 'before' : 'after');
        if (mode === 'into') return { kind: 'move', parentId: idOfRef(ref), beforeRef: null, targetRef: ref, lineRef: ref, mode, depth: node.depth + 1 };
        if (mode === 'before') return { kind: 'move', parentId: node.parentId, beforeRef: ref, targetRef: ref, lineRef: ref, mode, depth: node.depth };
        const siblings = childRefs(node.parentId);
        const next = siblings.slice(siblings.indexOf(ref) + 1).find(sibling => !refs.includes(sibling)) ?? null;
        // After an open layer means after everything inside it: draw the line under its last visible row.
        let lineRef = ref;
        const at = visible.findIndex(row => rowRef(row) === ref);
        if (layer && at >= 0) {
          let last = at;
          while (visible[last + 1] && visible[last + 1].depth > node.depth) last += 1;
          lineRef = rowRef(visible[last]);
        }
        return { kind: 'move', parentId: node.parentId, beforeRef: next, targetRef: ref, lineRef, mode, depth: node.depth };
      }
      if (element.closest('[data-layer-tail]') || element.closest('.lyr-scroll')) return { kind: 'tail' };
      return null;
    },
    allows: (kind, refs, drop, mods = {}) => {
      const allStrips = refs.every(ref => !isLayerRef(ref));
      // Option/Alt: layers are copied to the drop position (a copy has no strips), strips are moved.
      if (mods.alt && refs.some(isLayerRef) && (drop.kind === 'move' || drop.kind === 'tail')) {
        if (drop.kind === 'tail') return refs.every(isLayerRef);
        if (drop.mode === 'into' && refs.includes(drop.targetRef)) return false;
        if (drop.parentId != null && isLocked(layerRef(drop.parentId))) return false;
        return drop.parentId != null || refs.every(isLayerRef);
      }
      if (drop.kind === 'move' && drop.parentId != null && isLocked(layerRef(drop.parentId))) return false;
      // The bin deletes layers (their strips go back to Loose strips) and takes strips out of their layer.
      if (drop.kind === 'trash') return refs.some(ref => !isLocked(ref) && (isLayerRef(ref) || info.get(ref)?.parentId));
      if (drop.kind === 'new') return allStrips;
      if (drop.kind === 'unsorted') return allStrips && canMoveNodes(grouping, refs, { parentId: null, beforeRef: null });
      if (drop.kind === 'tail') return refs.every(isLayerRef) && canMoveNodes(grouping, refs, { parentId: null, beforeRef: null });
      if (refs.includes(drop.targetRef)) return false;
      if (drop.parentId == null && !refs.every(isLayerRef)) return false;
      if (drop.parentId != null) {
        const parents = [drop.parentId, ...ancestorLayerIds(layerRef(drop.parentId))];
        if (refs.some(ref => isLayerRef(ref) && parents.includes(idOfRef(ref)))) return false;
      }
      return canMoveNodes(grouping, refs, { parentId: drop.parentId, beforeRef: drop.beforeRef });
    },
    commit: (kind, refs, drop, mods = {}) => {
      if (mods.alt && refs.some(isLayerRef) && (drop.kind === 'move' || drop.kind === 'tail')) {
        if (drop.kind === 'move' && drop.parentId) openLayer(drop.parentId);
        copyRowsTo(refs, drop.kind === 'move' ? { parentId: drop.parentId, beforeRef: drop.beforeRef } : { parentId: null, beforeRef: null });
        return;
      }
      if (drop.kind === 'trash') { trashRows(refs); return; }
      if (drop.kind === 'new') {
        update(current => {
          const made = addLayer(current, grouping.id, { refs });
          if (made.layerId) setRenaming({ kind: 'layer', id: made.layerId });
          return made.state;
        });
        return;
      }
      if (drop.kind === 'unsorted') { update(current => moveNodes(current, grouping.id, refs, { parentId: null, beforeRef: null })); return; }
      if (drop.kind === 'tail') { update(current => moveNodes(current, grouping.id, refs, { parentId: null, beforeRef: null })); return; }
      if (drop.parentId) openLayer(drop.parentId);
      update(current => moveNodes(current, grouping.id, refs, { parentId: drop.parentId, beforeRef: drop.beforeRef }));
    },
  });
  const dropSlot = useRowShift(drag, () => panelRef.current);

  // Selecting a layer selects its strips on the canvas too.
  const selectLayer = (layerId, additive) => {
    const next = additive ? new Set(liveLayerSel) : new Set();
    if (additive && next.has(layerId)) next.delete(layerId); else next.add(layerId);
    setLayerSel(next);
    const ids = new Set();
    for (const id of next) { const layer = findLayer(grouping, id); if (layer) for (const stripId of stripIdsIn(layer)) ids.add(stripId); }
    selectStrips?.([...ids]);
  };
  const selectStripRow = (stripId, additive) => {
    setLayerSel(new Set());
    if (additive) toggleStripSel(stripId); else selectStrip(stripId);
  };
  // Any mix of layers and strips: the layers are selected, and every strip involved on the canvas.
  const applySelection = refs => {
    setLayerSel(new Set(refs.filter(isLayerRef).map(idOfRef)));
    selectStrips?.([...new Set(refs.flatMap(stripIdsOfRef))]);
  };
  const selectOnly = ref => { if (isLayerRef(ref)) selectLayer(idOfRef(ref), false); else selectStripRow(idOfRef(ref), false); };
  // Shift: every row from the anchor to this one, layers and strips alike.
  const rangeSelect = (from, to) => {
    const a = visibleRefs.indexOf(from);
    const b = visibleRefs.indexOf(to);
    if (a < 0 || b < 0) return;
    applySelection(visibleRefs.slice(Math.min(a, b), Math.max(a, b) + 1));
  };
  // Click selects one row; Cmd/Ctrl-click toggles it; Shift-click selects the range from the last clicked row.
  const pickRow = (ref, event) => {
    if (suppressClickRef.current) return;
    selectOverlay(null); // a row and an overlay are not worked on at once
    if (event.shiftKey && visibleRefs.includes(anchorRef.current)) { rangeSelect(anchorRef.current, ref); return; }
    if (event.metaKey || event.ctrlKey) {
      const current = topRefs(selectionRefs());
      applySelection(current.includes(ref) ? current.filter(item => item !== ref) : [...current, ref]);
    } else {
      selectOnly(ref);
      // Tells the canvas to glide to this row's lights if they are off screen. No groupingId: the panel's own reveal listener ignores it.
      window.dispatchEvent(new CustomEvent('lw:reveal', { detail: { ref, source: 'layers' } }));
    }
    anchorRef.current = ref;
  };
  const clearSelection = () => {
    if (!layerSel.size && !selectedIds.size) return;
    applySelection([]);
    anchorRef.current = null;
  };

  const deleteLayers = ids => {
    const doomed = ids.filter(id => !isLocked(layerRef(id)) && !ancestorLayerIds(layerRef(id)).some(ancestor => ids.includes(ancestor)));
    if (!doomed.length) return;
    update(current => doomed.reduce((next, id) => removeLayer(next, grouping.id, id), current));
    setLayerSel(new Set());
  };

  // Wraps the rows (the selection by default) in a new layer at the first row's position.
  const newLayer = override => {
    const picked = topRefs(override || selectionRefs()).filter(ref => !isLocked(ref));
    let parentId = null;
    let beforeRef = null;
    if (picked.length) {
      const first = info.get(picked[0]);
      parentId = first?.unsorted ? null : first?.parentId ?? null;
      if (first && !first.unsorted) {
        const siblings = childRefs(parentId);
        beforeRef = siblings.slice(siblings.indexOf(picked[0]) + 1).find(sibling => !picked.includes(sibling)) ?? null;
      }
    }
    update(current => {
      const made = addLayer(current, grouping.id, { parentId, refs: picked, beforeRef });
      if (made.layerId) { setRenaming({ kind: 'layer', id: made.layerId }); setLayerSel(new Set([made.layerId])); }
      return made.state;
    });
    if (parentId) openLayer(parentId);
  };
  // Puts the rows together as one closed row with one pattern. Its name comes from what is in it.
  const groupSelected = override => {
    const picked = topRefs(override || selectionRefs()).filter(ref => !isLocked(ref));
    if (!picked.length) return;
    update(current => {
      const made = groupRows(current, grouping.id, { refs: picked, stripName: id => stripById.get(id)?.name });
      if (made.layerId) {
        setClosedIds(closedNow => new Set([...closedNow, made.layerId]));
        const selection = new Set([made.layerId]);
        setLayerSel(selection);
        const ids = stripIdsIn(findLayer(made.state.groupings.find(item => item.id === grouping.id), made.layerId));
        setLastGroup({ id: made.layerId, selection, generation: projectLifecycle.generation, arrangement: grouping.id,
          strips: ids, layers: new Set(picked.filter(isLayerRef).map(idOfRef)) });
        selectStrips?.(ids);
      }
      return made.state;
    });
  };
  const newSublayer = () => {
    if (liveLayerSel.length !== 1) return;
    const parentId = liveLayerSel[0];
    openLayer(parentId);
    update(current => {
      const made = addLayer(current, grouping.id, { parentId });
      if (made.layerId) setRenaming({ kind: 'layer', id: made.layerId });
      return made.state;
    });
  };

  const seedByPin = () => {
    const buckets = pinBuckets(gpioColors);
    if (buckets.length) update(current => seedGrouping(current, grouping.id, buckets));
  };

  const toggleOpen = layerId => setClosedIds(current => { const next = new Set(current); if (next.has(layerId)) next.delete(layerId); else next.add(layerId); return next; });

  const dropAttr = ref => {
    if (!drag?.allowed || drag.drop?.kind !== 'move') return undefined;
    if (drag.drop.mode === 'into') return drag.drop.targetRef === ref ? 'into' : undefined;
    return drag.drop.lineRef === ref ? drag.drop.mode : undefined;
  };
  const dropDepth = ref => (drag?.allowed && drag.drop?.kind === 'move' && drag.drop.mode !== 'into' && drag.drop.lineRef === ref ? drag.drop.depth : undefined);

  const focusRow = ref => panelRef.current?.querySelector(`[data-layer-ref="${ref}"]`)?.focus();
  // Up and Down move focus; with Shift the selection grows from the anchor to the row reached.
  const stepFocus = (ref, step, extend) => {
    const at = visibleRefs.indexOf(ref);
    const next = visibleRefs[at + step];
    if (at < 0 || !next) return;
    focusRow(next);
    if (!extend) return;
    const from = visibleRefs.includes(anchorRef.current) ? anchorRef.current : ref;
    anchorRef.current = from;
    rangeSelect(from, next);
  };

  const startRename = ref => {
    if (isLocked(ref)) return;
    setRenaming({ kind: isLayerRef(ref) ? 'layer' : 'strip', id: idOfRef(ref) });
  };
  const openOptions = ref => {
    if (isLocked(ref)) return;
    if (isLayerRef(ref)) setOptionsTarget({ kind: 'layer', id: idOfRef(ref) });
    else revealStripAdvanced(idOfRef(ref));
  };

  // ---- eye and lock columns
  const rowHidden = ref => { const ids = stripIdsOfRef(ref); return ids.length > 0 && ids.every(id => hidden?.[id]); };
  const setRowHidden = (ref, value) => {
    const ids = stripIdsOfRef(ref);
    if (ids.length) setHidden(current => { const next = { ...current }; for (const id of ids) next[id] = value; return next; });
  };
  // Hide others: everything but these rows is hidden. Doing it again shows everything.
  const soloRows = refs => {
    const mine = new Set(refs.flatMap(stripIdsOfRef));
    if (!mine.size) return;
    const alreadySolo = strips.every(strip => Boolean(hidden?.[strip.id]) === !mine.has(strip.id));
    setHidden(() => Object.fromEntries(strips.map(strip => [strip.id, alreadySolo ? false : !mine.has(strip.id)])));
  };
  const lockedAround = ref => ancestorLayerIds(ref).some(id => locksRef.current.has(layerRef(id)));
  const setRowsLocked = (refs, value) => {
    const next = new Set(locksRef.current);
    for (const ref of refs) { if (value) next.add(ref); else next.delete(ref); }
    setLocksTo(next);
  };
  const swipeApply = (column, ref, value) => {
    if (column === 'eye') setRowHidden(ref, value);
    else if (!lockedAround(ref)) setRowsLocked([ref], value);
  };
  const swipeEnter = (column, ref) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.column !== column || swipe.seen.has(ref)) return;
    swipe.seen.add(ref);
    swipeApply(column, ref, swipe.value);
  };
  const stopSwipe = () => { swipeRef.current?.stop?.(); swipeRef.current = null; };
  // Pointer down on an eye or a lock sets it, and holding the button while moving over the others sets them the same way.
  // Option/Alt on an eye is Hide others instead.
  const startSwipe = (event, column, ref) => {
    if (event.button !== 0) return;
    stopSwipe();
    if (column === 'eye' && event.altKey) { soloRows([ref]); return; }
    if (column === 'lock' && lockedAround(ref)) return;
    const value = column === 'eye' ? !rowHidden(ref) : !locksRef.current.has(ref);
    swipeApply(column, ref, value);
    const onMove = moveEvent => {
      const cell = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest?.('[data-swipe-ref]');
      if (cell && cell.dataset.swipeColumn === column) swipeEnter(column, cell.dataset.swipeRef);
    };
    const onUp = () => stopSwipe();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    swipeRef.current = {
      column, value, seen: new Set([ref]),
      stop: () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      },
    };
  };
  // A click with no pointer press before it (the keyboard) toggles; a mouse press already did.
  const eyeButton = (ref, id, name, off, titleOff, titleOn) => (
    <button type="button" className="lyr-eye" data-no-drag data-swipe-ref={ref} data-swipe-column="eye" data-testid={`layer-eye-${id}`}
            aria-label={`${off ? 'Show' : 'Hide'} ${name}`} title={off ? titleOff : titleOn}
            onPointerDown={event => startSwipe(event, 'eye', ref)} onPointerEnter={() => swipeEnter('eye', ref)}
            onClick={event => { event.stopPropagation(); if (event.detail === 0) setRowHidden(ref, !rowHidden(ref)); }}>
      {off ? Icon.eyeOff : Icon.eye}
    </button>
  );
  const lockButton = (ref, id, name) => {
    const own = locks.has(ref);
    const inherited = !own && lockedAround(ref);
    return (
      <button type="button" className={`lyr-lock${own ? ' is-locked' : inherited ? ' is-inherited' : ''}`} data-no-drag
              data-swipe-ref={ref} data-swipe-column="lock" data-testid={`layer-lock-${id}`}
              aria-pressed={own || inherited} aria-disabled={inherited || undefined}
              aria-label={`${own ? 'Unlock' : 'Lock'} ${name}`} title={inherited ? 'Locked by the layer around it' : own ? 'Unlock' : 'Lock'}
              onPointerDown={event => startSwipe(event, 'lock', ref)} onPointerEnter={() => swipeEnter('lock', ref)}
              onClick={event => { event.stopPropagation(); if (event.detail === 0 && !inherited) setRowsLocked([ref], !own); }}>
        {LayersLockIcon}
      </button>
    );
  };

  // ---- actions on rows, shared by drag, the menu and the keyboard
  // Copies the layers (structure and patterns, no strips) to a place; strips among the rows are moved there.
  const copyRowsTo = (refs, place) => {
    const picked = topRefs(refs);
    const layerIds = picked.filter(isLayerRef).map(idOfRef);
    const moving = picked.filter(ref => !isLayerRef(ref));
    let made = [];
    update(current => {
      let next = current;
      made = [];
      for (const id of layerIds) {
        const copy = duplicateLayer(next, grouping.id, id);
        if (copy.layerId) { next = copy.state; made.push(copy.layerId); }
      }
      return made.length ? moveNodes(next, grouping.id, [...made.map(layerRef), ...moving], place) : current;
    });
    if (made.length) applySelection(made.map(layerRef));
  };
  const duplicateLayers = refs => {
    const ids = topRefs(refs).filter(isLayerRef).map(idOfRef);
    let made = [];
    update(current => {
      let next = current;
      made = [];
      for (const id of ids) {
        const copy = duplicateLayer(next, grouping.id, id);
        if (copy.layerId) { next = copy.state; made.push(copy.layerId); }
      }
      return next;
    });
    if (made.length) applySelection(made.map(layerRef));
  };
  // Strips are copied by the layout (the copy sits right after its original); the layers they were in take the copy in.
  const duplicateStripRows = refs => {
    const ids = topRefs(refs).filter(ref => !isLayerRef(ref)).map(idOfRef);
    let last = null;
    for (const id of ids) {
      const made = actionsRef?.current?.duplicate?.(id);
      if (!made) continue;
      update(current => insertStripAfter(current, id, made), { history: false });
      last = made;
    }
    if (!last) window.dispatchEvent(new CustomEvent('lw:duplicate-strips', { detail: { ids } }));
  };
  const showEverything = () => setHidden(() => Object.fromEntries(strips.map(strip => [strip.id, false])));
  // Ungroup takes a group apart in its place. Any other row goes out of the layer it is in, one level up, right after it.
  const isGroupRow = ref => isLayerRef(ref) && findLayer(grouping, idOfRef(ref))?.group === true;
  const canUngroup = ref => !isLocked(ref) && (isGroupRow(ref) || Boolean(info.get(ref)?.parentId));
  const releaseRows = refs => {
    const rows = topRefs(refs).filter(canUngroup);
    const apart = rows.filter(isGroupRow);
    const out = rows.filter(ref => !isGroupRow(ref));
    if (!rows.length) return;
    const inside = apart.flatMap(ref => childRefs(idOfRef(ref)));
    update(current => {
      const freed = out.length ? releaseNodes(current, grouping.id, out) : current;
      return apart.reduce((next, ref) => ungroupLayer(next, grouping.id, idOfRef(ref)), freed);
    });
    if (inside.length) applySelection(inside);
  };
  const deleteRows = refs => deleteLayers(refs.filter(isLayerRef).map(idOfRef));
  // Rows dropped on the bin: layers are deleted, strips leave their layer. One Undo step.
  const trashRows = refs => {
    const free = topRefs(refs).filter(ref => !isLocked(ref));
    const layerIds = free.filter(isLayerRef).map(idOfRef);
    const strips = free.filter(ref => !isLayerRef(ref) && info.get(ref)?.parentId);
    update(current => {
      const released = strips.length ? releaseNodes(current, grouping.id, strips) : current;
      return layerIds.reduce((next, id) => removeLayer(next, grouping.id, id), released);
    });
    setLayerSel(new Set());
  };

  // ---- Kaleidoscope: one footer button and one menu item do the right thing for the selection
  // Remove when exactly one Kaleidoscope is picked; make a plain layer into one; wrap several
  // rows (layers become groups, strips go in as they are); add an empty one when nothing is picked.
  // Null when everything picked is locked.
  const kaleidoscopeActionFor = refs => {
    const picked = topRefs(refs);
    const free = picked.filter(ref => !isLocked(ref));
    if (picked.length && !free.length) return null;
    if (free.length === 1 && isLayerRef(free[0])) {
      const layer = findLayer(grouping, idOfRef(free[0]));
      if (layer && isKaleidoscope(layer)) return { kind: 'remove', layer };
      if (layer) return { kind: 'make', layer };
    }
    return free.length ? { kind: 'wrap', refs: free } : { kind: 'empty' };
  };
  // ---- Mirror: one footer button and one menu item. A linked layer is unlinked; two layers are linked,
  // the first one being the source; one layer is linked with its other side, found from the drawing.
  const mirrorActionFor = refs => {
    const picked = topRefs(refs);
    if (!picked.length || picked.some(ref => !isLayerRef(ref))) return { kind: 'none', why: 'Mirror: select a layer first. Studio finds its other side.' };
    if (picked.some(isLocked)) return { kind: 'none', why: 'Mirror: this layer is locked.' };
    const layers = picked.map(ref => findLayer(grouping, idOfRef(ref)));
    const linked = layers.length === 1
      ? (layers[0].mirrorOf ? layers : mirroredBy.get(layers[0].id) || [])
      : layers.filter(layer => layers.some(other => other.id === layer.mirrorOf));
    if (linked.length) return { kind: 'unlink', copies: linked, why: `Unlink the mirror: ${linked.map(layer => layer.name).join(', ')} plays its own pattern again.` };
    let source = layers[0];
    let copy = layers[1];
    if (layers.length > 2) return { kind: 'none', why: 'Mirror: select one layer, or two to link.' };
    if (!copy) {
      const found = findMirrorPartner(grouping, source.id, stripById);
      copy = found && findLayer(grouping, found.layerId);
      if (!copy) return { kind: 'none', why: `Mirror: no other side found for ${source.name}. Select both layers, then press Mirror.` };
    } else if (!canMirror(grouping, copy.id, source.id)) [source, copy] = [copy, source];
    if (!canMirror(grouping, copy.id, source.id)) return { kind: 'none', why: `Mirror: ${source.name} and ${copy.name} cannot mirror each other.` };
    if (isLocked(layerRef(copy.id))) return { kind: 'none', why: `Mirror: ${copy.name} is locked.` };
    return { kind: 'link', source, copy, pair: layers.length === 2, why: `Mirror: ${copy.name} plays as the reflection of ${source.name}.` };
  };
  const runMirror = action => {
    if (action.kind === 'unlink') update(current => action.copies.reduce((next, copy) => setLayerMirror(next, grouping.id, copy.id, null), current));
    else if (action.kind === 'link') {
      update(current => setLayerMirror(current, grouping.id, action.copy.id, action.source.id, mirrorFit(action.source, action.copy, stripById)));
      // Undo restores the canvas strips. Keep an explicit pair selected as
      // layers so Group cannot pull the copy's strips out as loose rows.
      if (!action.pair) selectLayer(action.source.id, false);
    }
  };
  // ---- the pattern square: one click hides a row's pattern or brings it back
  const togglePattern = ref => {
    const click = isLocked(ref) ? null : patternClickOf(grouping, ref);
    if (!click) return false;
    update(current => setPatternShown(current, grouping.id, ref, click === 'show'));
    if (click === 'show') { const look = ownLookOf(ref); if (look) land([ref], look.swatchId); }
    return true;
  };
  // Clear: the patterns of these rows, or of everything, are taken off. Strips, layers and overlays stay.
  const hasPattern = refs => patternRefsIn(refs).some(ref => patternStateOf(grouping, ref) !== 'none');
  const patternRefsIn = refs => refs.flatMap(ref => (isLayerRef(ref) ? [ref, ...childRefs(idOfRef(ref)).flatMap(child => patternRefsIn([child]))] : [ref]));
  const anyPattern = Boolean(grouping.whole) || Object.keys(grouping.stripLooks || {}).length > 0 || allLayers(grouping.layers).some(layer => layer.look);
  const clearRows = refs => update(current => clearPatterns(current, grouping.id, refs));
  const ownLookOf = ref => {
    if (ref === layerRef(WHOLE_PIECE)) return resolved.whole?.look || null;
    return (isLayerRef(ref) ? findLayer(resolved, idOfRef(ref))?.look : stripLookOf(resolved, idOfRef(ref))) || null;
  };
  const runKaleidoscope = action => {
    if (!action) return;
    const select = layerId => { openLayer(layerId); setLayerSel(new Set([layerId])); selectStrips?.([]); };
    if (action.kind === 'remove') update(current => removeKaleidoscope(current, grouping.id, action.layer.id));
    else if (action.kind === 'make') {
      update(current => setKaleidoscope(current, grouping.id, action.layer.id, { sides: 2 }));
      select(action.layer.id);
    } else {
      update(current => {
        const made = addKaleidoscope(current, grouping.id, action.kind === 'wrap' ? action.refs : [], {});
        if (made.layerId) select(made.layerId);
        return made.state;
      });
    }
  };
  const openKalMenu = (event, layerId) => {
    event.stopPropagation();
    const box = event.currentTarget.getBoundingClientRect();
    setKalMenu({ layerId, x: box.left, y: box.bottom + 2 });
    setMenu('kal');
  };

  // ---- right-click menu
  const openContext = (event, ref) => {
    event.preventDefault();
    if (!topRefs(selectionRefs()).includes(ref)) { selectOnly(ref); anchorRef.current = ref; }
    setCtx({ x: event.clientX, y: event.clientY, ref, refs: actRefs(ref) });
    setMenu('ctx');
  };
  // A right-click menu with its own items, for rows that are not layers or strips.
  const openMenuAt = (event, items) => {
    event.preventDefault();
    event.stopPropagation();
    setCtx({ x: event.clientX, y: event.clientY, items });
    setMenu('ctx');
  };
  const overlayMenu = (event, overlay) => openMenuAt(event, [
    { id: 'options', label: 'Options...', run: () => openOverlayOptions(overlay.id) },
    { id: 'hide', label: overlay.hidden ? 'Show' : 'Hide', run: () => update(current => setOverlayHidden(current, grouping.id, overlay.id, !overlay.hidden)) },
    { id: 'lock', label: overlay.locked ? 'Unlock' : 'Lock', run: () => update(current => setOverlayLocked(current, grouping.id, overlay.id, !overlay.locked)) },
    { id: 'delete', label: 'Delete', run: () => deleteOverlayRef.current(overlay.id) },
  ]);
  const clipMenu = (event, swatch) => openMenuAt(event, [
    { id: 'add', label: 'Add to the artwork', run: () => placePlaced(swatch) },
    { id: 'delete', label: swatch.used ? 'Used in this project' : 'Remove from Your videos', disabled: swatch.used, run: () => removeClip(swatch.clipId) },
  ]);
  const compMenu = (event, item) => {
    openArrangement(item.id);
    openMenuAt(event, [
      { id: 'rename', label: 'Rename', run: () => setRenaming({ kind: 'grouping', id: item.id }) },
      { id: 'duplicate', label: 'Duplicate', run: () => duplicateArrangement() },
      { id: 'empty', label: 'New empty comp', run: () => emptyArrangement() },
      { id: 'delete', label: 'Delete', disabled: arrangementCount < 2, run: () => deleteArrangement(item) },
    ]);
  };
  // What a swatch can do, shared by its right-click menu and the Pattern panel's footer tools.
  const copySwatch = entry => update(current => duplicateSwatch(current, entry.id).state || current);
  // A swatch that something plays is not deleted silently: its options say where it is used and ask there.
  const deleteSwatch = entry => {
    const usage = swatchUsage(groupings, entry.id);
    if (usage.layers + usage.strips > 0) window.dispatchEvent(new CustomEvent('lw:edit-swatch', { detail: { swatchId: entry.id } }));
    else update(current => removeSwatch(current, entry.id));
  };
  const swatchActions = { edit: entry => setEditingSwatch(entry.id), copy: copySwatch, remove: deleteSwatch, canRemove: entry => Boolean(entry?.custom) };
  // One press slows every look to gallery pace. One Undo puts back the swatches and section looks.
  const galleryAll = () => {
    const result = galleryPaceAll({ groupings, patchBoard, controller: standaloneController });
    const swatchesChanged = result.groupings !== groupings;
    const sectionsChanged = result.patchBoard !== patchBoard;
    // Writing the swatches records the Undo step; without that the sections need their own.
    if (swatchesChanged) update(current => galleryPaceAll({ groupings: current, patchBoard: null, controller: null }).groupings);
    else if (sectionsChanged) pushLayoutHistory();
    if (sectionsChanged) setPatchBoard(result.patchBoard);
    if (result.controllerPatch) setStandaloneController(previous => ({ ...previous, ...result.controllerPatch }));
    return galleryPaceSentence(result);
  };
  const swatchMenu = (event, entry) => openMenuAt(event, [
    { id: 'edit', label: 'Options...', run: () => swatchActions.edit(entry) },
    { id: 'duplicate', label: 'Make a copy', run: () => swatchActions.copy(entry) },
    { id: 'delete', label: 'Delete', disabled: !swatchActions.canRemove(entry), run: () => swatchActions.remove(entry) },
  ]);
  const ctxItems = () => {
    if (ctx.items) return ctx.items;
    const { refs } = ctx;
    const layerRefs = refs.filter(isLayerRef);
    const unlocked = refs.filter(ref => !isLocked(ref));
    const lockedRow = isLocked(ctx.ref);
    const lockable = refs.filter(ref => !lockedAround(ref));
    const allLocked = lockable.length > 0 && lockable.every(ref => locks.has(ref));
    const releasable = refs.filter(canUngroup);
    const kalAction = kaleidoscopeActionFor(refs);
    const mirror = mirrorActionFor(refs);
    const patternClick = lockedRow ? null : patternClickOf(grouping, ctx.ref);
    // A shortcut is written in the menu only when the register has one for it.
    const key = id => { const combo = shortcutFor(id)?.combos?.[0]; return combo ? formatCombo(combo) : null; };
    const allHidden = refs.length > 0 && refs.every(rowHidden);
    const anyHidden = strips.some(strip => hidden?.[strip.id]);
    // The strips a turn or flip may move: not hidden, not locked.
    const turnable = [...new Set(refs.flatMap(stripIdsOfRef))].filter(id => !hidden?.[id] && !isLocked(stripRef(id)));
    return [
      { id: 'options', label: 'Options...', keys: key('options'), disabled: lockedRow, run: () => openOptions(ctx.ref) },
      { id: 'rename', label: 'Rename', keys: key('rename'), disabled: lockedRow, run: () => startRename(ctx.ref) },
      { id: 'duplicate', label: 'Duplicate', disabled: !refs.length, run: () => { duplicateLayers(layerRefs); duplicateStripRows(refs); } },
      { id: 'hide', label: allHidden ? 'Show' : 'Hide', run: () => refs.forEach(ref => setRowHidden(ref, !allHidden)) },
      { id: 'show-only', label: 'Show only this', run: () => soloRows(refs) },
      { id: 'show-all', label: 'Show everything', disabled: !anyHidden, run: showEverything },
      ...(patternClick ? [{ id: 'pattern-shown', label: patternClick === 'show' ? 'Show its pattern' : 'Hide its pattern', run: () => togglePattern(ctx.ref) }] : []),
      { id: 'clear-patterns', label: 'Clear patterns', disabled: !hasPattern(unlocked), run: () => clearRows(unlocked) },
      { id: 'mirror', label: mirror.kind === 'unlink' ? 'Unlink mirror' : mirror.kind === 'link' ? `Mirror with ${mirror.copy.name}` : 'Mirror', disabled: mirror.kind === 'none', run: () => runMirror(mirror) },
      { id: 'kaleidoscope', label: kalAction?.kind === 'remove' ? 'Remove Kaleidoscope' : 'Make Kaleidoscope', disabled: !kalAction, run: () => runKaleidoscope(kalAction) },
      { id: 'new-layer', label: 'Group', keys: key('group'), disabled: !unlocked.length, run: () => groupSelected(unlocked) },
      { id: 'new-sublayer', label: 'New sublayer', disabled: !onlyOneLayer, run: () => newSublayer() },
      { id: 'release', label: 'Ungroup', keys: key('ungroup'), disabled: !releasable.length, run: () => releaseRows(releasable) },
      { id: 'rotate-right', label: 'Rotate 90° right', disabled: !turnable.length, run: () => state.transformSelection?.(turnable, 'rotate-right') },
      { id: 'rotate-left', label: 'Rotate 90° left', disabled: !turnable.length, run: () => state.transformSelection?.(turnable, 'rotate-left') },
      { id: 'flip-horizontal', label: 'Flip horizontal', disabled: !turnable.length, run: () => state.transformSelection?.(turnable, 'flip-horizontal') },
      { id: 'flip-vertical', label: 'Flip vertical', disabled: !turnable.length, run: () => state.transformSelection?.(turnable, 'flip-vertical') },
      { id: 'lock', label: allLocked ? 'Unlock' : 'Lock', disabled: !lockable.length, run: () => setRowsLocked(lockable, !allLocked) },
      { id: 'delete', label: 'Delete', keys: key('delete'), disabled: !layerRefs.some(ref => !isLocked(ref)), run: () => deleteRows(refs) },
    ];
  };
  // The same arrow, Home, End and Tab behaviour as the arrangement menus.
  const typeAhead = useRef({});
  const menuKeyDown = event => {
    if (event.key === 'Tab') { setMenu(null); return; }
    handleMenuKey(event, event.currentTarget, typeAhead.current);
  };

  // ---- keyboard, with focus on a row (never while typing in a field)
  const onRowKey = (event, ref) => {
    if (event.target !== event.currentTarget) return;
    const key = event.key;
    const mod = event.metaKey || event.ctrlKey;
    const layerId = isLayerRef(ref) ? idOfRef(ref) : null;
    const handled = () => event.preventDefault();
    if (key === 'F2') { handled(); startRename(ref); }
    else if (mod && key.toLowerCase() === 'g') {
      handled();
      if (event.shiftKey) releaseRows(actRefs(ref)); else groupSelected(actRefs(ref));
    } else if (mod && key.toLowerCase() === 'a') {
      handled();
      applySelection(visibleRefs);
      if (!visibleRefs.includes(anchorRef.current)) anchorRef.current = ref;
    } else if (key === 'ArrowUp' || key === 'ArrowDown') { handled(); stepFocus(ref, key === 'ArrowUp' ? -1 : 1, event.shiftKey); }
    else if (key === 'ArrowRight' && layerId && closed.has(layerId)) { handled(); toggleOpen(layerId); }
    else if (key === 'ArrowLeft') {
      const parentId = info.get(ref)?.parentId;
      if (layerId && !closed.has(layerId)) { handled(); toggleOpen(layerId); }
      else if (parentId) { handled(); focusRow(layerRef(parentId)); }
    } else if (key === 'Delete' || key === 'Backspace') { handled(); deleteRows(actRefs(ref)); }
    else if (key === ' ') { handled(); pickRow(ref, event); }
    else if (key === 'Enter') { handled(); openOptions(ref); }
  };

  const rowProps = (ref, depth, name, selected, isHidden, expanded) => {
    const lifted = drag?.ids.includes(ref);
    const mark = dropAttr(ref);
    const markDepth = dropDepth(ref);
    const pointedAt = swatchDrag?.rowRef === ref;
    const alsoChanges = !pointedAt && swatchDrag?.also.includes(ref);
    const landing = landed[ref];
    const locked = isLocked(ref);
    return {
      className: `lyr-row${selected ? ' is-selected' : ''}${isHidden ? ' is-hidden' : ''}${lifted ? ' is-lifted' : ''}${locked ? ' is-locked' : ''}`,
      onContextMenu: event => openContext(event, ref),
      // The canvas lights the strips of the row under the pointer softly.
      onMouseEnter: () => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { ref, stripIds: stripIdsOfRef(ref) } })),
      onMouseLeave: () => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { ref: null, stripIds: [] } })),
      role: 'treeitem', 'aria-level': depth + 1, 'aria-selected': selected, 'aria-expanded': expanded,
      tabIndex: 0, 'data-layer-ref': ref, 'data-drop': mark,
      'data-pattern-drop': pointedAt ? 'true' : undefined,
      'data-pattern-drop-also': alsoChanges ? 'true' : undefined,
      'data-pattern-landed': landing?.phase,
      style: {
        '--depth': depth,
        ...(markDepth != null ? { '--drop-depth': markDepth } : {}),
        ...(pointedAt ? { '--ptn-drop': swatchDrag.gradient } : {}),
        ...(landing ? { '--landed': landing.gradient } : {}),
      },
      ...handlers('node', dragIdsFor(ref), name),
    };
  };

  // Double-click anywhere on a row but its name: Layer options for a layer, the Advanced fold for a strip.
  const openOptionsFromRow = (kind, id) => event => {
    if (event.target.closest?.('button, input, select, textarea, [data-no-drag]')) return;
    openOptions(kind === 'layer' ? layerRef(id) : stripRef(id));
  };
  const closeOptions = () => {
    setOptionsTarget(current => {
      if (current) focusAfterRef.current = current.kind === 'layer' ? layerRef(current.id) : stripRef(current.id);
      return null;
    });
  };

  // Layer options hands over to Swatch options: the first closes, so two modals never stack.
  const editSwatchFromOptions = swatchId => { setOptionsTarget(null); setEditingSwatch(swatchId); };
  const closeSwatchOptions = () => {
    setEditingSwatch(current => {
      if (current) focusSwatchAfter.current = current;
      return null;
    });
  };

  const rowTitle = name => `${name}. Double-click for options.`;
  const mirroredBy = useMemo(() => {
    const map = new Map();
    for (const row of rows) {
      if (row.type !== 'layer' || !row.layer.mirrorOf) continue;
      map.set(row.layer.mirrorOf, [...(map.get(row.layer.mirrorOf) || []), row.layer]);
    }
    return map;
  }, [rows]);

  // The layer a row really takes its pattern from when it sits in a mirror layer (at any
  // depth, or is one), following the links to the end. Null when no mirror is involved.
  // Inside a Kaleidoscope the pattern belongs to the group (the Kaleidoscope's direct child layer
  // holding the row), or to the Kaleidoscope itself for its direct strips. A group row is its own target.
  const kaleidoscopeHomeOf = ref => {
    const up = ancestorLayerIds(ref); // nearest first
    let at = -1;
    for (let i = up.length - 1; i >= 0; i -= 1) if (isKaleidoscope(findLayer(grouping, up[i]))) { at = i; break; }
    if (at < 0) return null;
    if (at === 0) return isLayerRef(ref) ? null : findLayer(grouping, up[0]);
    return findLayer(grouping, up[at - 1]);
  };
  const mirrorSourceOfRef = ref => {
    const home = kaleidoscopeHomeOf(ref);
    if (home) return home;
    const chainFor = from => (isLayerRef(from) ? [idOfRef(from), ...ancestorLayerIds(from)] : ancestorLayerIds(from));
    let source = null;
    let chain = chainFor(ref);
    for (let hop = 0; hop < 6; hop += 1) {
      const mirrorId = [...chain].reverse().find(id => findLayer(grouping, id)?.mirrorOf);
      const next = mirrorId ? findLayer(grouping, findLayer(grouping, mirrorId).mirrorOf) : null;
      if (!next || next.id === source?.id) break;
      source = next;
      chain = chainFor(layerRef(next.id));
    }
    return source;
  };
  // Where a pattern dropped on this row really goes: a layer or a strip.
  const effectiveTargetOf = ref => {
    if (ref === layerRef(WHOLE_PIECE)) return { kind: 'layer', id: WHOLE_PIECE };
    if (!info.get(ref)) return null;
    const source = mirrorSourceOfRef(ref);
    if (source) return { kind: 'layer', id: source.id };
    return isLayerRef(ref) ? { kind: 'layer', id: idOfRef(ref) } : { kind: 'strip', id: idOfRef(ref) };
  };
  // The rows that show the result: the target, and every layer mirroring it.
  const landingRefsOf = effective => (effective.kind === 'layer'
    ? [layerRef(effective.id), ...(mirroredBy.get(effective.id) || []).map(copy => layerRef(copy.id))]
    : [stripRef(effective.id)]);
  const patternNowOn = effective => {
    const ref = effective.kind === 'layer' ? layerRef(effective.id) : stripRef(effective.id);
    return patternStateOf(grouping, ref) === 'playing' ? ownLookOf(ref)?.swatchId ?? null : null;
  };

  // A swatch is drawn with its base pattern's gradient.
  const gradientOfSwatch = swatchId => { const swatch = swatchOf(groupings, swatchId); return patternGradient(REAL_PATTERN_BY_ID.get(swatch?.patternId), swatch); };

  // Plays the landing animation on these rows. A second landing on the same row
  // swaps the animation name (a / b), so it restarts even inside the first one.
  const land = (refs, swatchId, gradientOverride) => {
    const gradient = gradientOverride || gradientOfSwatch(swatchId);
    if (!gradient) return;
    setLanded(current => {
      const next = { ...current };
      for (const ref of refs) next[ref] = { phase: current[ref]?.phase === 'a' ? 'b' : 'a', gradient };
      return next;
    });
    for (const ref of refs) {
      window.clearTimeout(landTimers.current.get(ref));
      landTimers.current.set(ref, window.setTimeout(() => {
        landTimers.current.delete(ref);
        setLanded(current => {
          if (!(ref in current)) return current;
          const { [ref]: _done, ...rest } = current;
          return rest;
        });
      }, LANDED_MS));
    }
  };

  // Every strip a pattern applied to this target shows on: the strip itself, or the
  // layer's strips and those of every layer mirroring it.
  const stripIdsOfEffective = effective => {
    if (effective.kind !== 'layer') return [effective.id];
    if (effective.id === WHOLE_PIECE) return strips.map(strip => strip.id);
    const ids = new Set();
    for (const layerId of [effective.id, ...(mirroredBy.get(effective.id) || []).map(copy => copy.id)]) {
      const layer = findLayer(grouping, layerId);
      if (layer) for (const id of stripIdsIn(layer)) ids.add(id);
    }
    return [...ids];
  };
  // After a pattern is applied: the run along its strips on the canvas, and the
  // light preview switched on and playing so the owner sees it move on the artwork.
  const landOnCanvas = (effective, swatchId) => { // one target, or a list of them
    const gradient = gradientOfSwatch(swatchId) || '';
    landToken.current += 1;
    onPatternLanded?.({ stripIds: [...new Set([effective].flat().flatMap(stripIdsOfEffective))], gradient, token: landToken.current });
    if (previewPlaying) return;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The toggle turns the light on and plays it. Reduced motion gets the light, and Play stays the owner's.
    if (reduced) enableLightPreview?.(); else togglePreviewPlaying?.();
  };

  // The swatch click path: the Pattern panel has applied it to the target it shows.
  const patternClicked = swatchId => {
    if (patternTarget.kind === 'rows') {
      const effectives = patternTarget.refs.map(effectiveTargetOf).filter(Boolean);
      pushRecent(swatchId);
      const changed = effectives.filter(effective => patternNowOn(effective) !== swatchId);
      if (changed.length) land(changed.flatMap(landingRefsOf), swatchId);
      landOnCanvas(effectives, swatchId);
      return;
    }
    const effective = patternTarget.kind === 'layer'
      ? { kind: 'layer', id: patternTarget.layer.id }
      : patternTarget.kind === 'none' ? null
        : patternTarget.mirrorSource ? { kind: 'layer', id: patternTarget.mirrorSource.id } : { kind: 'strip', id: patternTarget.stripId };
    pushRecent(swatchId);
    if (effective && patternNowOn(effective) !== swatchId) land(landingRefsOf(effective), swatchId);
    if (effective) landOnCanvas(effective, swatchId);
  };

  // A swatch dropped on a row: its id goes to the effective target as the look (a
  // custom swatch plays its variant), and it plays there over what was playing.
  // `prepare` (an Explore tile) makes the swatch in the same step, so one undo takes both back.
  const dropPattern = (effective, swatchId, prepare = null) => {
    if (isLocked(effective.kind === 'layer' ? layerRef(effective.id) : stripRef(effective.id))) return;
    const was = patternNowOn(effective);
    update(start => {
      const current = prepare ? prepare(start) : start;
      const group = current.groupings.find(item => item.id === grouping.id);
      if (!group) return current;
      return effective.kind === 'layer'
        ? playLayerLook(current, group.id, effective.id, swatchId) : playStripLook(current, group.id, effective.id, swatchId);
    });
    pushRecent(swatchId);
    if (was !== swatchId) land(landingRefsOf(effective), swatchId);
    landOnCanvas(effective, swatchId);
    if (effective.kind === 'layer') selectLayer(effective.id, false); else selectStripRow(effective.id, false);
  };

  // The strip under the pointer when it is on the canvas: the strip's wide hit path,
  // its name callout, or one of its LED dots (their test id carries the strip id).
  const canvasStripIdAt = element => {
    const fromPath = element.closest('[data-strip-path]')?.dataset.stripPath || element.closest('[data-strip-callout]')?.dataset.stripCallout;
    if (fromPath && stripById.has(fromPath)) return fromPath;
    const led = element.closest('[data-testid^="strip-led-"]')?.dataset.testid;
    const fromLed = led ? led.slice('strip-led-'.length).replace(/-\d+$/, '') : null;
    return fromLed && stripById.has(fromLed) ? fromLed : null;
  };
  // What is under the pointer: a row in the panel, or a strip on the canvas. A canvas
  // strip counts exactly as its row would.
  const resolveSwatchRow = (x, y) => {
    const element = document.elementFromPoint(x, y);
    if (!element) return null;
    let ref = null;
    if (panelRef.current?.contains(element)) {
      ref = element.closest('[data-layer-ref]')?.dataset.layerRef ?? null;
    } else {
      const stripId = canvasStripIdAt(element);
      ref = stripId ? stripRef(stripId) : null;
    }
    const effective = ref ? effectiveTargetOf(ref) : null;
    if (!effective) return null;
    // A locked layer or strip does not take a pattern.
    if (isLocked(effective.kind === 'layer' ? layerRef(effective.id) : stripRef(effective.id))) return null;
    const also = effective.kind === 'layer' ? landingRefsOf(effective).filter(other => other !== ref) : [];
    return { rowRef: ref, effective, also, stripIds: stripIdsOfEffective(effective) };
  };
  // The placed look: a movable frame over the artwork, not a layer's look. A
  // swatch click or drop turns it on, fitted to the strips it was aimed at.
  const placedFitIds = () => {
    if (liveLayerSel.length) return [...new Set(liveLayerSel.flatMap(id => stripIdsIn(findLayer(grouping, id))))];
    return [...selectedIds].filter(id => stripById.has(id));
  };
  const addPicture = (picture, palette = '', targets = [], extra = {}) => {
    let made = null;
    update(current => {
      const result = addOverlay(current, grouping.id, { ...extra, picture, targets }, { palette });
      made = result.overlayId;
      return result.state;
    });
    if (made) selectOverlay(grouping.id, made);
    else showLedError('A comp holds up to 4 overlays. Remove one first.');
    return made;
  };
  // The overlay a picture makes: fitted to what it was dropped on, or to the
  // selected rows (select two layers, click a picture), else to everything,
  // and playing there. A saved preset or a take brings its own options.
  const overlayOf = (swatch, { ids = null, targets = null } = {}) => {
    const fit = placedFitStrips({ strips, hidden, targetIds: ids ?? placedFitIds() });
    const on = targets ?? topRefs(selectionRefs());
    if (!swatch.preset) return { picture: placedLookFromSwatch(null, swatch, fit), palette: swatch.palette || '', targets: on, extra: {} };
    const patch = presetAsPatch(swatch.preset);
    return {
      picture: normalizePlacedLook(patch.picture, { strips: fit }), palette: '', targets: on,
      extra: { name: swatch.preset.name, amount: patch.amount, blend: patch.blend, effects: swatch.preset.effects ? normalizeOverlayEffects({ ...swatch.preset.effects, slow: 1 }) : undefined },
    };
  };
  // A click or a drop always adds, on top. A click never changes an overlay that is already there.
  const placePlaced = (swatch, where) => {
    // The look designer and a placed look both colour the LEDs: the later one wins.
    if (getLookDesigner().look) setLookDesigner(null);
    const { picture, palette, targets, extra } = overlayOf(swatch, where);
    return addPicture(picture, palette, targets, extra);
  };
  // Resting on a picture plays it on the artwork, exactly as a click would add it. Says whether it does.
  const tryPlaced = swatch => {
    if (!swatch || overlaysOf(grouping).length >= MAX_OVERLAYS) { setOverlayTrial(null); return false; }
    const { picture, targets, extra } = overlayOf(swatch);
    setOverlayTrial({ groupingId: grouping.id, overlay: normalizeOverlay({ ...extra, id: 'trial', picture, targets }) });
    return true;
  };
  // Dropped on an overlay, a picture takes the place of the one it plays; its frame, mix and colour stay.
  const swapPicture = (overlayId, swatch) => {
    selectOverlay(grouping.id, overlayId);
    update(state => {
      const current = overlaysOf(state.groupings.find(item => item.id === grouping.id)).find(item => item.id === overlayId);
      if (!current) return state;
      if (swatch.preset) return updateOverlay(state, grouping.id, overlayId, overlayPresetPatch(current, presetAsPatch(swatch.preset)));
      const picture = placedLookFromSwatch(current.picture, swatch);
      const named = current.name === overlayDefaultName(current.picture) || /^(Ember|Tide|Moss) (sweep|rings)$/.test(current.name);
      return updateOverlay(state, grouping.id, overlayId, { picture, ...(named ? { name: overlayDefaultName(picture, swatch.palette) } : {}) });
    });
  };
  const removeSelectedOverlay = () => {
    if (!selectedOverlay) return;
    selectOverlay(null);
    update(current => removeOverlay(current, grouping.id, selectedOverlay.id));
  };
  // New overlay, in the Layers foot: the pictures to choose from.
  const newOverlay = () => { setOverlayDrawer(true); activateDockTab('overlays'); };
  const savedTiles = useMemo(() => presetSwatches(savedOverlayPresets(groupings)), [groupings]);
  // Your videos: a new one plays at once, over what is selected or everything.
  const { clips, clipState, onFiles, removeClip } = useOverlayClips({
    groupings,
    place: swatch => placePlaced(swatch),
    onLoad: () => { if (mode !== 'arrange') onMode?.('arrange'); activateDockTab('overlays'); },
  });
  // The takes Paint live made, shown as tiles like the pictures.
  const takeTiles = useMemo(() => takeTileSwatches(groupings), [groupings]);
  // A placed look opened from somewhere else (a recording in Pattern Lab)
  // becomes an overlay of the open arrangement, so there is one way to place
  // a look. The older inspector (a build switch) keeps its own try-out.
  const tryOut = usePlacedLookPreview();
  const tryOutSavedAs = usePlacedLookSavedAs();
  const legacyInspector = useMemo(() => legacyInspectorDefault(import.meta.env), []);
  useEffect(() => {
    if (!tryOut || legacyInspector) return;
    const savedAs = tryOutSavedAs;
    setPlacedLookPreview(null);
    if (addPicture(tryOut)) setPlacedLookSavedAs(savedAs);
  }, [tryOut]); // eslint-disable-line react-hooks/exhaustive-deps
  const openPlacedOptions = () => { focusPlacedAfter.current = 'edit'; setEditingPlaced(true); };
  // A double-click on an overlay row: Escape or Done hands focus back to that row.
  const openOverlayOptions = overlayId => { focusPlacedAfter.current = `row:${overlayId}`; setEditingPlaced(true); };
  const closePlacedOptions = () => setEditingPlaced(false);
  // Options... in the bar on the artwork (canvas/OverlayBar.jsx).
  useEffect(() => {
    window.addEventListener(OVERLAY_OPTIONS_EVENT, openPlacedOptions);
    return () => window.removeEventListener(OVERLAY_OPTIONS_EVENT, openPlacedOptions);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openSymmetryOptions = () => { focusSymmetryAfter.current = true; setEditingSymmetry(true); };
  const closeSymmetryOptions = () => setEditingSymmetry(false);
  // "Choose sides myself" on the canvas asks for this box to open (a count, so each ask counts once).
  const seenSymmetryRequest = useRef(symmetryRequest);
  useEffect(() => {
    if (seenSymmetryRequest.current === symmetryRequest) return;
    seenSymmetryRequest.current = symmetryRequest;
    openSymmetryOptions();
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const dropPlaced = (hit, swatch) => {
    if (hit.rowRef === layerRef(WHOLE_PIECE)) { placePlaced(swatch, { ids: [], targets: [] }); land([hit.rowRef], null, swatch.gradient); return; }
    placePlaced(swatch, { ids: stripIdsOfRef(hit.rowRef), targets: [hit.rowRef] });
    land(landingRefsOf(hit.effective), null, swatch.gradient);
    if (hit.effective.kind === 'layer') selectLayer(hit.effective.id, false); else selectStripRow(hit.effective.id, false);
  };
  // The Timeline listens for this (timeline/timelineDrop.js); true when it took the swatch.
  const handOverToTimeline = (event, swatchId, delay = 0) => {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element?.closest('[data-timeline-drop]')) return false;
    const send = () => window.dispatchEvent(new CustomEvent('lw:timeline-swatch-drop', { detail: { swatchId, x: event.clientX, y: event.clientY, element } }));
    if (delay) window.setTimeout(send, delay); else send();
    return true;
  };
  // An Explore tile dropped from the wall: kept as a swatch and played in one step.
  const dropTile = (tile, event) => {
    const made = keepTile(groupings, tile);
    if (!made.swatchId) return;
    const prepare = state => keepTile(state, tile).state;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (element?.closest?.('[data-timeline-drop]')) {
      update(prepare);
      handOverToTimeline(event, made.swatchId, 40);
      return;
    }
    const hit = resolveSwatchRow(event.clientX, event.clientY);
    if (hit) dropPattern(hit.effective, made.swatchId, prepare);
  };
  // The Timeline listens for this when a comp is let go over it.
  const handCompToTimeline = (event, groupingId) => {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element?.closest('[data-timeline-drop]')) return;
    window.dispatchEvent(new CustomEvent('lw:timeline-comp-drop', { detail: { groupingId, x: event.clientX, y: event.clientY, element } }));
  };
  // Whatever is carried tells the Timeline (or anything else listening) where it is, and ends with kind null.
  useEffect(() => {
    if (!swatchDragging) return undefined;
    return () => window.dispatchEvent(new CustomEvent('lw:drag-over', { detail: { kind: null, x: 0, y: 0, element: null, reply: '' } }));
  }, [swatchDragging]);
  // Carried over a comp tab for a moment, that comp opens and the drag goes on onto its rows.
  const hoverComp = swatchDrag?.hoverComp || null;
  useEffect(() => {
    if (!hoverComp || (hoverComp === grouping.id && mode === 'arrange')) return undefined;
    const timer = window.setTimeout(() => openArrangementRef.current?.(hoverComp), HOVER_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [hoverComp, grouping.id, mode]);
  // Which swatch is in focus elsewhere (Pattern panel, Timeline): rows and comps that play it are marked.
  const [focusSwatch, setFocusSwatch] = useState(null);
  useEffect(() => {
    const onFocus = event => setFocusSwatch(event.detail?.swatchId || null);
    window.addEventListener('lw:swatch-focus', onFocus);
    return () => window.removeEventListener('lw:swatch-focus', onFocus);
  }, []);
  const compsUsingSwatch = useMemo(() => {
    const found = new Set();
    if (!focusSwatch) return found;
    for (const item of arrangements) {
      if (allLayers(item.layers).some(layer => layer.look?.swatchId === focusSwatch)
        || Object.values(item.stripLooks || {}).some(look => look?.swatchId === focusSwatch)) found.add(item.id);
    }
    return found;
  }, [focusSwatch, arrangements]);
  // Show me this row (from a swatch's options): open the comp and its parent layers, select it, scroll to it.
  const [pendingReveal, setPendingReveal] = useState(null);
  const openArrangementRef = useRef(null);
  useEffect(() => {
    const onReveal = event => {
      const detail = event.detail || {};
      if (!detail.groupingId) return;
      setPendingReveal({ groupingId: detail.groupingId, ref: detail.ref || null });
      openArrangementRef.current?.(detail.groupingId);
    };
    window.addEventListener('lw:reveal', onReveal);
    return () => window.removeEventListener('lw:reveal', onReveal);
  }, []);
  // The Timeline opens a swatch's options with a double-click on a layer change.
  useEffect(() => {
    const open = event => { if (event.detail?.swatchId) setEditingSwatch(event.detail.swatchId); };
    window.addEventListener('lw:edit-swatch', open);
    return () => window.removeEventListener('lw:edit-swatch', open);
  }, []);
  // "Strip settings" in the box a double-click on a strip opens on the artwork.
  const revealStripRef = useRef(null);
  revealStripRef.current = revealStripAdvanced;
  useEffect(() => {
    const open = event => { if (event.detail?.stripId) revealStripRef.current?.(event.detail.stripId); };
    window.addEventListener('lw:strip-settings', open);
    return () => window.removeEventListener('lw:strip-settings', open);
  }, []);
  const endSwatchDrag = (event, cancelled) => {
    const current = swatchPending.current;
    if (!current || current.pointerId !== event.pointerId) return;
    swatchPending.current = null;
    current.hold?.stop();
    if (!current.active) return;
    swatchSuppressClick.current = true;
    window.setTimeout(() => { swatchSuppressClick.current = false; }, current.hold ? 120 : 0);
    setSwatchDrag(null);
    if (cancelled || current.cancelled) return;
    // A comp tab goes nowhere but the Timeline.
    if (current.groupingId) { handCompToTimeline(event, current.groupingId); return; }
    // On the bin: an overlay row is deleted, and so is a swatch of your own.
    if (document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-layer-trash]')) {
      if (current.overlayId) {
        deleteOverlayRef.current(current.overlayId);
      } else if (!current.placed && swatchOf(groupings, current.swatchId)?.custom) {
        update(state => removeSwatch(state, current.swatchId));
      }
      return;
    }
    // A pattern swatch or a picture let go over a Comps grid cell sets that cell (comps/CompsGrid.jsx listens).
    const gridCell = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-grid-cell]');
    if (gridCell && !current.overlayId && !current.tile) {
      window.dispatchEvent(new CustomEvent('lw:grid-drop', { detail: { element: gridCell, swatchId: current.swatchId, placed: current.placed } }));
      return;
    }
    // An overlay or picture does not play on the Timeline by itself: it plays inside a comp.
    if ((current.placed || current.overlayId) && document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-timeline-drop]')) {
      showLedError('Overlays play inside a comp. Drop it on a layer.');
      return;
    }
    if (current.tile) { dropTile(current.tile, event); return; }
    // A pattern swatch dropped on the Timeline is the Timeline's (a Moment, or a layer change).
    if (!current.placed && !current.overlayId && handOverToTimeline(event, current.swatchId)) return;
    const onOverlay = current.placed && !current.overlayId && document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-overlay-id]');
    if (onOverlay) { swapPicture(onOverlay.dataset.overlayId, current.placed); return; }
    const hit = resolveSwatchRow(event.clientX, event.clientY);
    // An overlay row dropped on a row plays there (Alt or Option adds it); on the pinned group, everywhere.
    if (current.overlayId) {
      const change = overlayDropChange({ groupingId: grouping.id, overlayId: current.overlayId, rowRef: hit?.rowRef === layerRef(WHOLE_PIECE) ? null : hit?.rowRef, element: document.elementFromPoint(event.clientX, event.clientY), add: event.altKey });
      if (change) update(change);
      return;
    }
    // A picture swatch dropped on the artwork away from any strip plays on everything.
    if (!hit && current.placed && !panelRef.current?.contains(document.elementFromPoint(event.clientX, event.clientY))
      && document.elementFromPoint(event.clientX, event.clientY)?.closest('svg')) { placePlaced(current.placed, { ids: [], targets: [] }); return; }
    if (!hit) return;
    if (current.placed) dropPlaced(hit, current.placed);
    else dropPattern(hit.effective, current.swatchId);
  };
  // One lift for a pattern swatch and a placed swatch alike: `item` is
  // { swatchId, label, placed }, where `placed` is the placed swatch or null.
  const liftHandlers = item => {
    const gradientOf = () => (item.placed ? item.placed.gradient : item.tile ? '' : gradientOfSwatch(item.swatchId));
    // A comp tab, an overlay (or a placed picture), an Explore tile and a pattern swatch all lift the same way.
    const kind = item.groupingId ? 'comp' : item.overlayId || item.placed ? 'overlay' : 'swatch';
    // An overlay row lifts like a placed swatch (item.overlayId names it).
    const lifted = (x, y) => {
      const element = document.elementFromPoint(x, y);
      const onOverlay = item.placed && !item.overlayId ? element?.closest?.('[data-overlay-id]')?.dataset.overlayId : null;
      const hit = kind === 'comp' || onOverlay ? null : resolveSwatchRow(x, y);
      const overTimeline = Boolean(element?.closest?.('[data-timeline-drop]'));
      const compTab = kind === 'comp' ? null : element?.closest?.('[data-comp-tab]')?.dataset.compTab || null;
      const gridCell = kind === 'comp' ? null : element?.closest?.('[data-grid-cell]') || null;
      // Whoever listens (the Timeline) may name its drop place by setting `reply`; read it right after.
      const detail = { kind, x, y, element, reply: '' };
      window.dispatchEvent(new CustomEvent('lw:drag-over', { detail }));
      const blocked = overTimeline && kind === 'overlay';
      let target = '';
      if (blocked) target = 'Overlays play inside a comp';
      else if (overTimeline) target = detail.reply || 'Timeline';
      else if (onOverlay) target = `${overlaysOf(grouping).find(overlay => overlay.id === onOverlay)?.name || 'it'}, in its place`;
      else if (gridCell) target = gridCell.dataset.cellLabel || '';
      else if (compTab) target = arrangements.find(entry => entry.id === compTab)?.name || '';
      else if (hit?.effective) target = (hit.effective.id === WHOLE_PIECE ? WHOLE_PIECE_NAME : hit.effective.kind === 'layer' ? findLayer(grouping, hit.effective.id)?.name : stripById.get(hit.effective.id)?.name) || '';
      return {
        swatchId: item.swatchId, label: item.label, gradient: gradientOf(), placed: item.placed, kind, target, blocked, hoverComp: compTab,
        x, y, rowRef: hit?.rowRef ?? null, effective: hit?.effective ?? null, also: hit?.also ?? [], stripIds: hit?.stripIds ?? [],
      };
    };
    return {
      onPointerDown: event => {
        if (event.button !== 0) return;
        swatchPending.current?.hold?.stop();
        const pending = { swatchId: item.swatchId, label: item.label, placed: item.placed, overlayId: item.overlayId || null, groupingId: item.groupingId || null, tile: item.tile || null, startX: event.clientX, startY: event.clientY, active: false, cancelled: false, pointerId: event.pointerId, element: event.currentTarget, hold: null };
        swatchPending.current = pending;
        // A mouse or pen keeps the pointer from the press on: a swatch is
        // small, and a quick drag leaves it before it has moved far enough
        // to count as a lift, so the moves that would lift it went elsewhere.
        // (An overlay row is wide, and its name and picture take their own
        // double-clicks, so it is not held.)
        if (event.pointerType !== 'touch' && !item.overlayId) {
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
        }
        // A finger lifts the swatch where it was held, once the hold completes.
        pending.hold = startTouchHold(event, () => {
          if (swatchPending.current !== pending || pending.cancelled) return;
          pending.active = true;
          try { pending.element.setPointerCapture(pending.pointerId); } catch { /* Pointer already gone. */ }
          setSwatchDrag(lifted(pending.startX, pending.startY));
        });
      },
      onPointerMove: event => {
        const current = swatchPending.current;
        if (!current || current.pointerId !== event.pointerId || current.cancelled) return;
        if (current.hold) {
          const held = current.hold.track(event.clientX, event.clientY);
          if (held === 'abandoned') { swatchPending.current = null; return; }
          if (held === 'pending') return;
        }
        if (!current.active) {
          if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < SWATCH_DRAG_PX) return;
          current.active = true;
          try { current.element.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
        }
        setSwatchDrag(lifted(event.clientX, event.clientY));
      },
      onPointerUp: event => endSwatchDrag(event, false),
      onPointerCancel: event => endSwatchDrag(event, true),
    };
  };
  const swatchHandlers = (swatchId, label) => liftHandlers({ swatchId, label, placed: null });
  const placedHandlers = swatch => liftHandlers({ swatchId: swatch.dragId, label: swatch.label, placed: swatch });
  const overlayHandlers = overlay => liftHandlers(overlayLiftItem(overlay));
  const overlayChoices = useMemo(() => overlayTargetChoices(grouping, strips), [grouping, strips]);
  const overlayNames = useMemo(() => new Map(overlayChoices.map(choice => [choice.ref, choice.name])), [overlayChoices]);
  const overlayRowProps = overlay => ({ update, selected: overlay.id === selectedOverlay?.id, onOpen: openOverlayOptions, onContext: overlayMenu,
    onSelect: clearSelection, dragHandlers: overlayHandlers(overlay), names: overlayNames });
  const overlayRowsOf = (ref, depth) => overlayRowsUnder(grouping, ref).map(overlay => (
    <OverlayRow key={overlay.id} overlay={overlay} grouping={grouping} onRef={ref} depth={depth} {...overlayRowProps(overlay)}/>
  ));

  // What each row is actually playing, and where that comes from: its own
  // pattern, the layer above that plays it, or the layer it mirrors.
  const effects = useMemo(() => {
    const map = new Map();
    // What plays: a pattern over a group or over the whole piece is already poured into the rows under it.
    const played = playedGrouping(resolved, strips.map(strip => strip.id));
    const sectionPattern = stripId => (sectionTargets || []).find(item => item.kind === 'section' && item.stripId === stripId)?.look?.patternId || '';
    const mirrors = [];
    // A Kaleidoscope's groups play as it says: the group's pattern, else the
    // Kaleidoscope's, else the one around it. Strips' own patterns do not count inside.
    const fillKaleidoscope = (node, effect) => {
      if (node.stripId) { map.set(stripRef(node.stripId), effect); return; }
      map.set(layerRef(node.id), effect);
      node.children.forEach(child => fillKaleidoscope(child, effect));
    };
    const walkKaleidoscope = (layer, inherited) => {
      let own = inherited;
      if (playsOwnLook(layer)) own = { patternId: layer.look.patternId, look: layer.look, from: layer.name, ownerId: layer.id };
      else if (!inherited) {
        const first = stripIdsIn(layer)[0];
        own = first ? { patternId: sectionPattern(first), from: layer.name, ownerId: layer.id } : null;
      }
      map.set(layerRef(layer.id), own ? { ...own, own: own.ownerId === layer.id } : null);
      for (const node of layer.children) {
        if (node.stripId || !playsOwnLook(node)) fillKaleidoscope(node, own ? { ...own, own: false } : null);
        else {
          const group = { patternId: node.look.patternId, look: node.look, from: node.name, ownerId: node.id };
          map.set(layerRef(node.id), { ...group, own: true });
          node.children.forEach(child => fillKaleidoscope(child, { ...group, own: false }));
        }
      }
    };
    const walk = (layer, inherited) => {
      if (isKaleidoscope(layer)) { walkKaleidoscope(layer, inherited); return; }
      let own = inherited;
      if (layer.mirrorOf) { own = null; mirrors.push(layer); }
      else if (playsOwnLook(layer)) own = { patternId: layer.look.patternId, look: layer.look, from: layer.name, ownerId: layer.id };
      else if (!inherited) {
        // A top layer with no pattern of its own plays what its first strip already had.
        const first = stripIdsIn(layer)[0];
        own = first ? { patternId: sectionPattern(first), from: layer.name, ownerId: layer.id } : null;
      }
      map.set(layerRef(layer.id), own ? { ...own, own: own.ownerId === layer.id } : null);
      for (const node of layer.children) {
        if (node.stripId) {
          // A strip with a pattern of its own plays it itself, whatever its layer plays.
          const strip = stripLookOf(played, node.stripId);
          map.set(stripRef(node.stripId), strip ? { patternId: strip.patternId, look: strip, from: '', own: true } : own ? { ...own, own: false } : null);
        } else walk(node, own);
      }
    };
    played.layers.forEach(layer => walk(layer, null));
    for (const layer of mirrors) {
      const source = findLayer(played, layer.mirrorOf);
      const shown = source ? map.get(layerRef(source.id)) : null;
      const effect = shown ? { patternId: shown.patternId, look: shown.look, from: source.name, own: false, mirror: true } : null;
      const fill = node => {
        if (node.stripId) map.set(stripRef(node.stripId), effect);
        else { map.set(layerRef(node.id), effect); node.children.forEach(fill); }
      };
      fill(layer);
    }
    for (const strip of strips) {
      if (map.has(stripRef(strip.id))) continue;
      const own = stripLookOf(played, strip.id);
      map.set(stripRef(strip.id), { patternId: own ? own.patternId : sectionPattern(strip.id), look: own, from: '', own: true });
    }
    return map;
  }, [resolved, strips, sectionTargets]);

  // The pattern square, the last thing in a row before its target. A row with a pattern of its own
  // shows that pattern: full when it plays, small when it waits under a pattern over it, crossed out
  // when it is hidden. One click hides it or brings it back. Other rows show what plays on them, quietly.
  const patternSquare = (id, ref) => {
    const effect = effects.get(ref);
    const own = ownLookOf(ref);
    const now = patternStateOf(grouping, ref);
    const kept = now === 'waiting' || now === 'hidden';
    const look = kept || now === 'playing' ? own : effect?.look;
    const patternId = kept || now === 'playing' ? own?.patternId : effect?.patternId;
    const pattern = patternId ? REAL_PATTERN_BY_ID.get(patternId) : null;
    const swatch = look?.swatchId ? swatchOf(groupings, look.swatchId) : null;
    const reacts = Boolean(pattern) && !kept && reactsToSound(swatch);
    // Lane B names the part of the sound a swatch answers; without it the mark just says it reacts.
    const band = reacts ? bandOfReact(swatch?.react) : null;
    const answers = band ? `, answers ${BAND_WORDS[band] || `the ${band}`}` : '';
    const click = isLocked(ref) ? null : patternClickOf(grouping, ref);
    const over = now === 'waiting' && effect?.from ? `, under ${effect.from}` : '';
    const says = !pattern ? 'No pattern yet'
      : now === 'waiting' ? `${pattern.label} waits${over}`
        : now === 'hidden' ? `${pattern.label} is hidden`
          : `Plays ${pattern.label}${effect?.mirror ? `, mirroring ${effect.from}` : now === 'playing' || !effect?.from || effect.own ? '' : `, from ${effect.from}`}${answers}`;
    const label = click ? `${says}. ${click === 'hide' ? 'Click to hide it.' : now === 'playing' ? 'Click to play it on everything inside.' : 'Click to play it.'}` : says;
    // A row with a swatch of its own lets the chip be carried to another row, strip, LED or the Timeline.
    const carry = now !== 'none' && pattern ? swatchHandlers(own.swatchId, pattern.label) : null;
    return (
      <span className={`lyr-fx${pattern ? '' : ' is-empty'}${now === 'playing' || (now === 'none' && effect?.own) ? ' is-own' : ''}${now === 'waiting' ? ' is-waiting' : now === 'hidden' ? ' is-hidden' : ''}${carry ? ' is-carry' : ''}${click ? ' is-click' : ''}`}
            title={label} data-testid={`layer-effect-${id}`} data-pattern={pattern ? patternId : undefined} data-pattern-state={now}
            role={click ? 'button' : undefined} aria-label={click ? label : undefined} aria-pressed={click ? now === 'playing' : undefined}
            data-uses-swatch={focusSwatch && look?.swatchId === focusSwatch ? 'true' : undefined}
            {...(carry ? {
              ...carry,
              onPointerDown: event => { event.stopPropagation(); carry.onPointerDown(event); },
              onClickCapture: event => { if (swatchSuppressClick.current) { event.stopPropagation(); event.preventDefault(); } },
              onClick: event => {
                // The second press of a double-click opens the swatch: the first one's change is taken back.
                if (event.detail > 1) { event.stopPropagation(); if (toggledRef.current === ref) { toggledRef.current = null; undoLayout?.(); } return; }
                toggledRef.current = togglePattern(ref) ? ref : null;
                if (toggledRef.current) event.stopPropagation();
              },
              onDoubleClick: event => { event.stopPropagation(); setEditingSwatch(own.swatchId); },
            } : {})}>
        <i style={pattern ? { background: patternGradient(pattern, look) } : undefined}/>
        {reacts && <SoundMark band={band}/>}
      </span>
    );
  };
  const targetCell = (id, ref, selected) => (
    <span className={`lyr-target${selected ? ' is-on' : ''}`} data-testid={`layer-target-${id}`} title="Select" aria-hidden="true"
          onClick={event => { event.stopPropagation(); if (suppressClickRef.current) return; selectOnly(ref); anchorRef.current = ref; }}><i/></span>
  );
  // The pixel amount, the pattern square and the target.
  const pixelCell = (id, count, selected, ref) => <>
    <span className={`lyr-pixels${selected ? ' is-selected' : ''}`} data-testid={`layer-pixels-${id}`}>{count}</span>
    {patternSquare(id, ref)}
    {targetCell(id, ref, selected)}
  </>;

  // The row over all the others: one pattern for the whole piece. It is not a layer, so it does not move, hide or lock.
  const wholeRow = () => {
    const ref = layerRef(WHOLE_PIECE);
    const pointedAt = swatchDrag?.rowRef === ref;
    const landing = landed[ref];
    const pick = () => { if (suppressClickRef.current) return; selectOverlay(null); selectOnly(ref); anchorRef.current = null; };
    return (
      <div className={`lyr-row lyr-row-whole${wholeSelected ? ' is-selected' : ''}`} role="button" tabIndex={0} aria-pressed={wholeSelected}
           data-layer-ref={ref} data-testid="layers-whole-piece" data-stays-on-top title="Whole piece: a pattern here plays over everything, as one picture. What the layers and strips have is kept underneath."
           data-pattern-drop={pointedAt ? 'true' : undefined} data-pattern-landed={landing?.phase}
           style={{ ...(pointedAt ? { '--ptn-drop': swatchDrag.gradient } : {}), ...(landing ? { '--landed': landing.gradient } : {}) }}
           onMouseEnter={() => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { ref, stripIds: strips.map(strip => strip.id) } }))}
           onMouseLeave={() => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { ref: null, stripIds: [] } }))}
           onClick={pick}
           onKeyDown={event => {
             if (event.target !== event.currentTarget) return;
             if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); }
             else if (event.key === 'ArrowDown' && visibleRefs.length) { event.preventDefault(); focusRow(visibleRefs[0]); }
           }}>
        <span className="lyr-name lyr-layer-name">{WHOLE_PIECE_NAME}</span>
        <button type="button" className="lyr-row-tool" data-testid="layers-clear-patterns" disabled={!anyPattern} aria-label="Clear all patterns"
                title="Clear all patterns. Strips, layers and overlays stay, and Undo brings the patterns back."
                onClick={event => { event.stopPropagation(); clearRows(null); }}>{Icon.clear}</button>
        {patternSquare(WHOLE_PIECE, ref)}
        {targetCell(WHOLE_PIECE, ref, wholeSelected)}
      </div>
    );
  };

  const stripRow = (strip, depth) => {
    const ref = stripRef(strip.id);
    const selected = stripIsSelected(strip.id);
    const isHidden = Boolean(hidden?.[strip.id]);
    const flip = actions().flipInfo?.(strip.id) || { flipped: false, reason: '' };
    const pin = pinOf.get(strip.id);
    const isRenaming = renaming?.kind === 'strip' && renaming.id === strip.id;
    // Only worth marking when there are artwork lines to put the strip on.
    const offArtwork = isCardPlaceholderStrip(strip) && hasArtworkPaths(vectorLayers);
    const props = rowProps(ref, depth, strip.name, selected, isHidden);
    return (
      <div key={ref} {...props} className={`${props.className}${offArtwork ? ' is-unplaced' : ''}`}
           title={rowTitle(strip.name)}
           data-testid={`layer-strip-${strip.id}`} aria-keyshortcuts="F2 Enter"
           onClick={event => pickRow(ref, event)} onDoubleClick={openOptionsFromRow('strip', strip.id)}
           onKeyDown={event => onRowKey(event, ref)}>
        <span className="lyr-colorbar" style={{ background: tints.stripTints.get(strip.id) }} aria-hidden="true"/>
        {eyeButton(ref, strip.id, strip.name, isHidden, 'Show this strip', 'Hide this strip')}
        {lockButton(ref, strip.id, strip.name)}
        {pin == null
          ? <span className="lyr-tab is-mix" title="Not on an output yet" aria-hidden="true">-</span>
          : <button type="button" className="lyr-tab lyr-pin" data-no-drag tabIndex={-1} data-testid={`layer-pin-${strip.id}`}
                    style={{ '--tab': schematicStripColor(strip, gpioColors) }} aria-label={`${pinName(pin)}. Show ${strip.name} in Wiring`}
                    title={`${pinName(pin)}. Click to see it in Wiring.`}
                    onClick={event => { event.stopPropagation(); showInWiring(strip.id); }}>{outputNumberOf.get(pin) ?? pin}</button>}
        <span className="lyr-indent" aria-hidden="true"/>
        <span className="lyr-arrow-gap" aria-hidden="true"/>
        {offArtwork && <span className="lyr-unplaced-dot" data-testid={`layer-unplaced-${strip.id}`} title="Not on the artwork yet" role="img" aria-label="Not on the artwork yet"/>}
        {!offArtwork && strip.traceCheck && <span className="lyr-unplaced-dot is-check" data-testid={`layer-check-${strip.id}`} title="Placed by size. Check this strip is on the right line." role="img" aria-label="Check this strip is on the right line"/>}
        {isRenaming
          ? <NameField value={strip.name} label={`New name for ${strip.name}`}
                       onCommit={name => renameStrip(strip.id, name)} onDone={() => setRenaming(null)}/>
          : <span className="lyr-name"
                  onDoubleClick={event => { event.stopPropagation(); startRename(ref); }}>{strip.name}</span>}
        {flip.flipped && <span className="lyr-mark" title="Reversed: fed from the far end">{Icon.flip}</span>}
        {pixelCell(strip.id, strip.pixelCount, selected, stripRef(strip.id))}
      </div>
    );
  };

  // A twin has its own row under its source: same output, wired in parallel, no LEDs of its
  // own. It is not in any layer and is not dragged; it follows its source.
  const twinRows = (source, depth) => twinsOfStrip(allStrips, source.id).map(twin => {
    const selected = selectedIds.has(twin.id);
    const isRenaming = renaming?.kind === 'strip' && renaming.id === twin.id;
    const pin = pinOf.get(source.id);
    const help = `Twin of ${source.name}: same output, wired in parallel, adds no LEDs`;
    const select = event => { event.stopPropagation(); selectStripRow(twin.id, event.shiftKey || event.metaKey || event.ctrlKey); };
    return (
      <div key={`twin-${twin.id}`} className={`lyr-row lyr-row-twin${selected ? ' is-selected' : ''}`}
           role="treeitem" aria-level={depth + 1} aria-selected={selected} tabIndex={0}
           data-twin-row={twin.id} data-testid={`layer-twin-${twin.id}`} style={{ '--depth': depth }} title={help}
           onClick={select}
           onContextMenu={event => {
             selectStripRow(twin.id, false);
             openMenuAt(event, [
               { id: 'rename', label: 'Rename', run: () => setRenaming({ kind: 'strip', id: twin.id }) },
               { id: 'remove-twin', label: 'Remove twin', run: () => state.removeStrip?.(twin.id) },
               { id: 'make-own', label: 'Make it a strip of its own', run: () => state.makeTwinReal?.(twin.id) },
             ]);
           }}
           onKeyDown={event => {
             if (event.target !== event.currentTarget) return;
             if (event.key === 'F2') { event.preventDefault(); setRenaming({ kind: 'strip', id: twin.id }); }
             else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); selectStripRow(twin.id, false); }
           }}>
        <span className="lyr-colorbar" style={{ background: tints.stripTints.get(source.id) }} aria-hidden="true"/>
        <span className="lyr-eye" aria-hidden="true"/>
        <span className="lyr-eye" aria-hidden="true"/>
        <span className="lyr-tab is-mix" aria-hidden="true" title="Same output as its source">{pin == null ? '-' : (outputNumberOf.get(pin) ?? pin)}</span>
        <span className="lyr-indent" aria-hidden="true"/>
        <span className="lyr-arrow-gap" aria-hidden="true"/>
        <span className="lyr-twin-mark" aria-hidden="true">{'\u2225'}</span>
        {isRenaming
          ? <NameField value={twin.name} label={`New name for ${twin.name}`}
                       onCommit={name => renameStrip(twin.id, name)} onDone={() => setRenaming(null)}/>
          : <span className="lyr-name" onDoubleClick={event => { event.stopPropagation(); setRenaming({ kind: 'strip', id: twin.id }); }}>{twin.name}</span>}
        <span className="lyr-parallel" data-testid={`layer-twin-note-${twin.id}`}>parallel</span>
      </div>
    );
  });

  const layerRow = (row, depth) => {
    const { layer } = row;
    const ref = layerRef(layer.id);
    const selected = liveLayerSel.includes(layer.id);
    const open = !closed.has(layer.id);
    const ids = stripIdsIn(layer);
    const allHidden = ids.length > 0 && ids.every(id => hidden?.[id]);
    const chip = layerChipFor(layer, { stripById, pinOf, outputNumberOf, gpioColors });
    const pixels = ids.reduce((sum, id) => sum + (Number(stripById.get(id)?.pixelCount) || 0), 0);
    const source = layer.mirrorOf ? findLayer(grouping, layer.mirrorOf) : null;
    // The copy carries the mark, and selecting one end of the link lights up the other.
    const copies = mirroredBy.get(layer.id) || [];
    const partnerSelected = (source && liveLayerSel.includes(source.id)) || copies.some(copy => liveLayerSel.includes(copy.id));
    const isRenaming = renaming?.kind === 'layer' && renaming.id === layer.id;
    const kal = isKaleidoscope(layer) ? { sides: kaleidoscopeSidesOf(layer) } : null;
    const owner = row.parentId ? findLayer(grouping, row.parentId) : null;
    const groupOf = owner && isKaleidoscope(owner) ? kaleidoscopeSidesOf(owner) : null;
    return (
      <div key={ref} className="lyr-node">
        <div {...rowProps(ref, depth, layer.name, selected, allHidden, open)} data-top={depth === 0 || undefined}
             data-mirror-link={source ? 'copy' : copies.length ? 'source' : undefined}
             data-mirror-partner={partnerSelected || undefined}
             title={rowTitle(layer.name)}
             data-testid={`layer-row-${layer.id}`} aria-keyshortcuts="F2 Enter Delete"
             onClick={event => pickRow(ref, event)} onDoubleClick={openOptionsFromRow('layer', layer.id)}
             onKeyDown={event => onRowKey(event, ref)}>
          <span className="lyr-colorbar" style={{ background: tints.layerTints.get(layer.id) }} aria-hidden="true"/>
          {eyeButton(ref, layer.id, layer.name, allHidden, 'Show everything in this layer', 'Hide everything in this layer')}
          {lockButton(ref, layer.id, layer.name)}
          {chip.kind === 'empty'
            ? <span className="lyr-tab is-empty" title={chip.title} aria-hidden="true"/>
            : chip.kind === 'pin'
              ? <span className="lyr-tab" style={{ '--tab': chip.colour }} title={chip.title} aria-hidden="true">{chip.number}</span>
              : <span className="lyr-tab is-mix" title={chip.title} aria-hidden="true">mix</span>}
          <span className="lyr-indent" aria-hidden="true"/>
          <button type="button" className="lyr-arrow" data-no-drag data-testid={`layer-arrow-${layer.id}`} tabIndex={-1}
                  aria-label={`${open ? 'Close' : 'Open'} ${layer.name}`} title={open ? 'Close this layer' : 'Open this layer'}
                  onClick={event => { event.stopPropagation(); toggleOpen(layer.id); }}>{Icon.chevron}</button>
          {isRenaming
            ? <NameField value={layer.name} label={`New name for ${layer.name}`}
                         onCommit={name => update(current => renameLayer(current, grouping.id, layer.id, name))} onDone={() => setRenaming(null)}/>
            : <span className="lyr-name lyr-layer-name"
                    onDoubleClick={event => { event.stopPropagation(); startRename(ref); }}>{layer.name}{repeatMark(layer.name, repeats.counts.get(layer.id)) && <span className="lyr-times" data-testid={`layer-times-${layer.id}`}>{` ${repeatMark(layer.name, repeats.counts.get(layer.id))}`}</span>}</span>}
          {kal && <button type="button" className="lyr-kaltag" data-no-drag data-testid={`layer-kaleidoscope-${layer.id}`}
                          aria-haspopup="menu" aria-expanded={menu === 'kal' && kalMenu?.layerId === layer.id}
                          title="Kaleidoscope: each group inside plays as one strip, cut into N equal parts. Part 1 plays the pattern, the others reflect it."
                          onClick={event => openKalMenu(event, layer.id)}>{Icon.kaleidoscope}<span>{kal.sides === 2 ? 'Mirror' : `${kal.sides} sides`}</span></button>}
          {groupOf && <span className="lyr-kalgroup" data-testid={`layer-kal-group-${layer.id}`} title="Plays as one strip, cut into N parts">{`÷${groupOf}`}</span>}
          {/* Marks, not buttons: a click in the middle of a row must select that row. */}
          {layer.flow && layerCanFlow(grouping, layer.id) && <span className="lyr-mark lyr-mark-flow" data-testid={`layer-flow-mark-${layer.id}`} role="img"
                           aria-label={FLOW_MARK_NAMES[layer.flow.kind]} title={`Flow: ${FLOW_MARK_NAMES[layer.flow.kind]}`}>{Icon.flow}</span>}
          {source && <span className="lyr-mark lyr-mark-mirror" data-testid={`layer-mirror-mark-${layer.id}`}
                           data-flip={layer.mirrorFlip ? 'true' : undefined}
                           title={`Mirrors ${source.name}${layer.mirrorFlip ? ', reversed' : ''}. To unlink, select this layer and press Mirror.`}>{Icon.mirror}<span>{source.name}</span></span>}
          {pixelCell(layer.id, pixels, selected, layerRef(layer.id))}
        </div>
      </div>
    );
  };

  // Reading the direction of an existing mirror link is still needed when its source is changed in
  // Layer options, so this stays. Read from the state being changed, so it is one undo step with the link.
  const mirrorFlipIn = (state, copyId, sourceId) => {
    const open = activeGrouping(state);
    const copy = findLayer(open, copyId);
    const source = findLayer(open, sourceId);
    if (!copy || !source) return false;
    const line = layer => stripIdsIn(layer).flatMap(id => stripById.get(id)?.pixels || []);
    return mirrorNeedsFlip(line(source), line(copy));
  };
  const footKalAction = kaleidoscopeActionFor(selectionRefs());
  const footMirror = mirrorActionFor(selectionRefs());
  const canGroup = selectionRefs().some(ref => !isLocked(ref));
  const hasLayers = grouping.layers.length > 0;
  const onlyOneLayer = liveLayerSel.length === 1;
  const totalLeds = physicalStrips(state.strips || []).reduce((sum, strip) => sum + (Number(strip.pixelCount) || 0), 0);
  const kalLabel = footKalAction?.kind === 'remove' ? 'Remove Kaleidoscope' : 'Kaleidoscope';
  const kalTitle = footKalAction?.kind === 'remove' ? 'Remove Kaleidoscope: the layer and its strips stay.'
    : footKalAction?.kind === 'make' ? 'Make this layer a Kaleidoscope: its strips play as one strip, cut into equal parts.'
    : footKalAction?.kind === 'wrap' ? 'Kaleidoscope: put the selection in one. Each layer becomes a group, cut into equal parts.'
    : 'Kaleidoscope: add one. Put layers inside it. Each plays as one strip, cut into equal parts.';
  const layerCount = rows.filter(row => row.type === 'layer').length;

  // What the Pattern panel and Adjust edit: the selected layers and strips, all of them.
  // A strip inside a mirror layer cannot hold a pattern: it carries the layer it shows instead.
  const loneStripIds = [...selectedIds].filter(id => stripById.has(id) && stripIsSelected(id));
  let patternTarget = { kind: 'none' };
  if (wholeSelected) {
    patternTarget = { kind: 'layer', layer: { id: WHOLE_PIECE, name: WHOLE_PIECE_NAME, mirrorOf: null, look: ownLookOf(layerRef(WHOLE_PIECE)), children: [] }, path: WHOLE_PIECE_NAME, parentName: '' };
  } else if (liveLayerSel.length === 1 && loneStripIds.length === 0) {
    const layer = findLayer(resolved, liveLayerSel[0]);
    if (layer) {
      const parentId = info.get(layerRef(layer.id))?.parentId;
      patternTarget = { kind: 'layer', layer, path: layerPath(layer.id), parentName: parentId ? findLayer(grouping, parentId)?.name || '' : '' };
    }
  } else if (liveLayerSel.length === 0 && loneStripIds.length === 1) {
    const strip = stripById.get(loneStripIds[0]);
    const node = info.get(stripRef(strip.id));
    const owner = node && !node.unsorted && node.parentId ? findLayer(grouping, node.parentId) : null;
    const mirrorSource = mirrorSourceOfRef(stripRef(strip.id));
    const look = stripLookOf(resolved, strip.id);
    patternTarget = owner
      ? { kind: 'strip-in-layer', stripId: strip.id, stripName: strip.name, layerId: owner.id, layerName: owner.name, look, mirrorSource }
      : { kind: 'loose-strip', stripId: strip.id, stripName: strip.name, look, mirrorSource: null };
  }
  // A locked layer or strip does not take a pattern: the Pattern panel then has nothing to edit.
  const patternTargetRef = patternTarget.kind === 'layer' ? layerRef(patternTarget.layer.id)
    : patternTarget.kind === 'none' ? null
      : patternTarget.mirrorSource ? layerRef(patternTarget.mirrorSource.id) : stripRef(patternTarget.stripId);
  if (patternTargetRef && isLocked(patternTargetRef)) patternTarget = { kind: 'none' };
  const pickedRefs = wholeSelected ? [layerRef(WHOLE_PIECE)] : topRefs(selectionRefs()).filter(ref => !isLocked(ref));
  const pickedKey = pickedRefs.join('|');
  if (pickedRefs.length > 1) {
    // One click fills them all. The swatch they share is marked, when they share one.
    const looks = pickedRefs.map(ref => { const target = effectiveTargetOf(ref); return target ? patternNowOn(target) : null; });
    patternTarget = { kind: 'rows', refs: pickedRefs, name: rowsInWords(pickedRefs), look: looks.every(id => id && id === looks[0]) ? { swatchId: looks[0] } : null };
  } else if (patternTarget.kind === 'none' && pickedRefs.length === 1) {
    // One row is left once the locked ones are taken out.
    patternTarget = { kind: 'rows', refs: pickedRefs, name: rowName(pickedRefs[0]), look: ownLookOf(pickedRefs[0]) };
  }
  const played = pickedRefs.map(ref => { const effect = effects.get(ref); return effect?.look?.swatchId || effect?.patternId || ''; });
  const playingId = played.length && played.every(id => id === played[0]) ? played[0] : '';
  // One selection for Layout and Patterns. What was chosen there (or in the Comps sheet) is chosen here, and back.
  const allPicked = wholeSelected ? [layerRef(WHOLE_PIECE)] : topRefs(selectionRefs());
  const allPickedKey = allPicked.join('|');
  const [rowSelection, setRowSelection, getRowSelection] = useRowSelection(projectId, projectLifecycle.generation);
  const selectionSynced = useRef(false);
  const takingOver = useRef(false);
  useEffect(() => {
    if (!rowSelection || rowSelection.groupingId !== grouping.id) return;
    if (rowSelection.by === 'layout' && selectionSynced.current) return;
    const refs = rowSelection.refs.filter(ref => ref === layerRef(WHOLE_PIECE) || info.has(ref));
    if (!refs.length || refs.join('|') === allPickedKey) return;
    takingOver.current = true;
    if (refs[0] === layerRef(WHOLE_PIECE)) selectLayer(WHOLE_PIECE, false); else applySelection(refs);
  }, [rowSelection, grouping.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const first = !selectionSynced.current;
    selectionSynced.current = true;
    // On arrival the shared selection is taken over (above) before this one is told to anybody.
    const there = getRowSelection();
    if (first && there?.groupingId === grouping.id && (!allPicked.length || there.by !== 'layout')) return;
    const by = takingOver.current && there?.by || 'layout';
    takingOver.current = false;
    setRowSelection({ groupingId: grouping.id, refs: allPicked, by, picked: allPicked.length > 1 || anchorRef.current != null });
  }, [allPickedKey, grouping.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Wiring's light and color checks cover what is selected. Rows chosen on Patterns
  // or in the Comps sheet were chosen for a pattern, so Wiring starts with everything.
  useEffect(() => {
    if (mode === 'wiring' && allPickedKey && rowSelection?.groupingId === grouping.id && rowSelection.by !== 'layout'
      && rowSelection.refs.join('|') === allPickedKey) clearSelection();
  }, [mode, allPickedKey, rowSelection]); // eslint-disable-line react-hooks/exhaustive-deps
  const adjust = {
    groupings, groupingId: grouping.id, refs: pickedRefs, place: pickedRefs.length === 1 ? rowName(pickedRefs[0]) : rowsInWords(pickedRefs), nameOf: rowName,
    stripIds: strips.map(strip => strip.id), playlist: playlistEntries, update,
    lookOf: stripId => (sectionTargets || []).find(item => item.kind === 'section' && item.stripId === stripId)?.look || null,
    onSelect: ref => (ref === layerRef(WHOLE_PIECE) ? selectLayer(WHOLE_PIECE, false) : applySelection([ref])), onEditSwatch: setEditingSwatch,
  };
  // A click on a strip on the artwork opens its pattern, speed and brightness beside it
  // (PartPopover.jsx, the same one Patterns opens). Not in Wiring, not while another
  // tool holds the pointer, and never at the end of a drag.
  const [touchedStrip, setTouchedStrip] = useState(null);
  const closeTouched = useCallback(() => setTouchedStrip(null), []);
  const paintLive = usePaintLive();
  const touchReady = mode === 'arrange' && state.tool === 'select' && !paintLive.active && !explore && !editingSwatch && !build?.open;
  const touchNow = useRef(null);
  touchNow.current = { ready: touchReady, has: id => strips.some(strip => strip.id === id) && !isLocked(stripRef(id)), select: id => applySelection([stripRef(id)]) };
  useEffect(() => { if (!touchReady) setTouchedStrip(null); }, [touchReady, grouping.id]);
  useEffect(() => {
    // The press and the release decide, not the click: a strip that was not selected is
    // drawn again on top as it is pressed, and the browser then sends it no click.
    const stripUnder = event => event.target?.closest?.('[data-strip-hit]')?.getAttribute('data-strip-hit') || null;
    let pressed = null;
    let last = null;
    const down = event => {
      const plain = event.button === 0 && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
      const under = stripUnder(event);
      const again = last && last.under === under && event.timeStamp - last.at < 350; // the second press of a double-click has its own menu
      last = { under, at: event.timeStamp };
      const stripId = plain && !again ? under : null;
      pressed = stripId && touchNow.current.ready && touchNow.current.has(stripId) ? { stripId, x: event.clientX, y: event.clientY } : null;
    };
    const up = event => {
      const press = pressed;
      pressed = null;
      if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
      touchNow.current.select(press.stripId);
      setTouchedStrip(press.stripId);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up, true); };
  }, []);
  const artworkBox = () => document.querySelector('.lw-viewport')?.getBoundingClientRect();
  const touchedPopover = touchedStrip && touchReady && pickedRefs.length > 0 && (
    <PartPopover key={touchedStrip} stripId={touchedStrip} rectOf={id => {
                   const part = document.querySelector(`[data-strip-hit="${CSS.escape(id)}"]`)?.getBoundingClientRect();
                   const art = window.innerWidth < 700 && artworkBox(); // on a phone it goes under the artwork
                   return part && { left: part.left, right: part.right, top: part.top, bottom: art ? art.bottom : part.bottom };
                 }}
                 boundsOf={() => (window.innerWidth < 700 ? null : artworkBox()) || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }}
                 groupings={groupings} groupingId={grouping.id} refs={pickedRefs} nameOf={rowName} stripIds={adjust.stripIds} playlist={playlistEntries} update={update}
                 lookOf={adjust.lookOf} onSelect={refs => applySelection(refs)} onClose={closeTouched}/>
  );
  // Flow is offered for one selected layer that plays; the canvas draws its arrow or centre.
  // The swatch clicked while nothing is selected; Swatches sets it and Adjust edits it.
  const [swatchFocusId, setSwatchFocusId] = useState(null);
  const flowLayer = patternTarget.kind === 'layer' && layerCanFlow(grouping, patternTarget.layer.id) ? findLayer(grouping, patternTarget.layer.id) : null;
  const flowShownId = mode === 'arrange' && flowLayer?.flow ? flowLayer.id : null;
  useEffect(() => {
    showFlowFor(flowShownId ? grouping.id : null, flowShownId);
    return () => showFlowFor(null, null);
  }, [flowShownId, grouping.id]);
  // Explore tries patterns on the selected layers, the one selected strip, or the whole piece.
  const openExplore = parent => {
    if (explore) return;
    if (editingSwatch) closeSwatchOptions(); // Explore and the pattern panels never share the stage
    const targets = exploreTargets(grouping, { whole: wholeSelected || (!liveLayerSel.length && !loneStripIds.length && patternStateOf(grouping, layerRef(WHOLE_PIECE)) === 'playing'), layerIds: liveLayerSel, stripIds: loneStripIds, looseStripIds: unsorted.map(strip => strip.id) });
    if (!targets.length) { showLedError('Nothing here can take a pattern yet. Add a strip first.'); return; }
    const scopeLabel = liveLayerSel.length === 1 ? findLayer(grouping, liveLayerSel[0])?.name || 'Layer'
      : liveLayerSel.length > 1 ? `${liveLayerSel.length} layers`
        : loneStripIds.length === 1 ? stripById.get(loneStripIds[0])?.name || 'Strip' : 'whole piece';
    setExplore({ groupingId: grouping.id, grouping, targets, scopeLabel, parent: parent?.recipe ? parent : null });
  };
  // Explore the relatives of one recipe (from the Builder or a coded swatch's options). Swatch options close first.
  const exploreFrom = (recipe, name) => openExplore({ recipe, name });
  // Edit in Builder from an Explore tile: the tile is a swatch now, and the Builder opens on it.
  const editExploredTile = (recipe, name) => update(current => {
    const made = addBuiltSwatch(current, recipe, name);
    if (made.swatchId) setEditingSwatch(made.swatchId);
    return made.state;
  });
  // The empty Adjust and Advanced bodies offer this: pick the first layer (else the first strip) so they have something to show.
  const selectFirstForPanels = (grouping.layers.length || strips.length)
    ? () => applySelection([grouping.layers.length ? layerRef(grouping.layers[0].id) : stripRef(strips[0].id)])
    : null;
  const selectNewLayer = layerId => { setLayerSel(new Set([layerId])); selectStrips?.([]); };
  const duplicateSelected = () => {
    if (liveLayerSel.length !== 1) return;
    update(current => {
      const made = duplicateLayer(current, grouping.id, liveLayerSel[0], { mirror: false });
      if (made.layerId) selectNewLayer(made.layerId);
      return made.state;
    });
  };

  // The plus keeps the comp that plays and goes on in a copy, as the plus of the Comps bar does.
  function newComp() {
    setMenu(null);
    if (mode !== 'arrange') onMode?.('arrange');
    update(current => keepComp(current, grouping.id).state);
  }

  // A new arrangement starts as a copy of the open one and takes the next number as its name.
  // A double-click on the tab renames it. This is the real regroup; a new comp never copies the tree.
  function duplicateArrangement() {
    setMenu(null);
    if (mode !== 'arrange') onMode?.('arrange');
    update(current => addGrouping(current, nextCompNumber(current.groupings)));
  }

  // An Empty comp holds no layers and is never filled: every strip plays on
  // its own, as wired, which is what lies underneath any comp.
  function emptyArrangement() {
    setMenu(null);
    if (mode !== 'arrange') onMode?.('arrange');
    update(current => {
      const taken = new Set(current.groupings.map(item => item.name));
      let name = 'Empty';
      for (let n = 2; taken.has(name); n += 1) name = `Empty ${n}`;
      return addEmptyGrouping(current, name);
    });
  }

  // A new arrangement with one layer per GPIO pin, as one undo step. It is named By GPIO, then By GPIO 2, 3...
  function arrangementFromPins() {
    setMenu(null);
    const buckets = pinBuckets(gpioColors);
    update(current => {
      const taken = new Set(current.groupings.map(item => item.name));
      let name = 'By GPIO';
      for (let n = 2; taken.has(name); n += 1) name = `By GPIO ${n}`;
      const blank = addBlankGrouping(current, name);
      return seedGrouping(blank, blank.activeId, buckets);
    });
  }

  // Grouping works as it does in Illustrator, wherever the selection was made:
  // Cmd+G puts the selected rows together as one group (inside the layer they
  // sit in), Cmd+Shift+G ungroups them, and a right-click on a strip in
  // the artwork opens the same menu its row has. A focused row handles its own
  // keys first; fields and open dialogs are left alone.
  const groupingNow = useRef(null);
  groupingNow.current = { mode, groupSelected, releaseRows, selectionRefs, openContext, clearLayerSel: () => setLayerSel(current => (current.size ? new Set() : current)), lineCount: state.pathSel?.length || 0, groupLines: state.createLayerGroup };
  useEffect(() => {
    const busy = target => Boolean(target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
      || Boolean(document.querySelector('[role="dialog"]'));
    const onKey = event => {
      const now = groupingNow.current;
      if (event.defaultPrevented || now.mode === 'wiring' || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() !== 'g' || busy(event.target)) return;
      const refs = now.selectionRefs();
      if (event.shiftKey) { if (!refs.length) return; event.preventDefault(); now.releaseRows(refs); return; }
      if (refs.length) { event.preventDefault(); now.groupSelected(refs); }
      else if (now.lineCount >= 2) { event.preventDefault(); now.groupLines?.(); }
    };
    const onContext = event => {
      const now = groupingNow.current;
      const stripId = event.target?.closest?.('[data-strip-hit]')?.getAttribute('data-strip-hit');
      if (!stripId || now.mode === 'wiring' || event.defaultPrevented) return;
      now.openContext(event, stripRef(stripId));
    };
    // Picking a strip on the artwork is a new selection: layers picked in the
    // list before it are no longer part of it.
    const onPick = event => {
      if (event.target?.closest?.('[data-strip-hit]')) groupingNow.current.clearLayerSel();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('contextmenu', onContext);
    window.addEventListener('click', onPick, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onContext);
      window.removeEventListener('click', onPick, true);
    };
  }, []);

  // One tab row for both views. Wiring is pinned first; the arrangements follow.
  // Choosing an arrangement opens it in Arrange; choosing Wiring shows the wiring list.
  const openArrangement = id => {
    if (id !== grouping.id) update(current => selectGrouping(current, id));
    if (mode !== 'arrange') onMode?.('arrange');
  };
  openArrangementRef.current = openArrangement;
  useEffect(() => {
    if (!pendingReveal || pendingReveal.groupingId !== grouping.id || mode !== 'arrange') return;
    const { ref } = pendingReveal;
    setPendingReveal(null);
    if (!ref || !info.get(ref)) return;
    for (let parent = info.get(ref)?.parentId; parent; parent = info.get(layerRef(parent))?.parentId) openLayer(parent);
    if (isLayerRef(ref)) selectLayer(idOfRef(ref), false); else selectStripRow(idOfRef(ref), false);
    window.requestAnimationFrame(() => panelRef.current?.querySelector(`[data-layer-ref="${ref}"]`)?.scrollIntoView?.({ block: 'nearest' }));
  }, [pendingReveal, grouping.id, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const wiringTab = (
    <span className={`arr-wire${mode === 'wiring' ? ' is-open' : ''}${wiringLocked ? ' is-locked' : ''}`} data-arr-fixed role="presentation">
      <button type="button" role="tab" className="arr-wire-tab" data-testid="mode-wiring" aria-selected={mode === 'wiring'}
              tabIndex={mode === 'wiring' ? 0 : -1}
              title="How it is plugged in: pins, wire order, direction and pixel counts"
              onClick={() => { if (mode !== 'wiring') tabFocusRef.current = 'wiring'; onMode?.('wiring'); }}
              onKeyDown={event => {
                if (event.key !== 'ArrowRight') return;
                event.preventDefault();
                tabFocusRef.current = 'arrange';
                onMode?.('arrange');
              }}>
        <span className="arr-wire-icon">{WIRING_TAB_ICON}</span>
        <span className="arr-wire-name">Wiring</span>
      </button>
      <button type="button" className="arr-wire-lock" data-testid="wire-lock" aria-pressed={Boolean(wiringLocked)}
              aria-label={wiringLocked ? 'Unlock wiring' : 'Lock wiring'}
              title={wiringLocked ? 'Wiring is locked. Click to let the pins, order, direction and pixel counts change again.' : 'Lock wiring: freeze the pins, order, direction and pixel counts'}
              onClick={wiringLocked ? onUnlockWiring : onLockWiring}>
        {wiringLocked ? WIRING_LOCK_SHUT : WIRING_LOCK_OPEN}
      </button>
    </span>
  );
  // The switch between Wiring and Arrange. It is fixed at the top of the side panel in both views
  // and is not part of the dock, so it never moves, folds or floats.
  const arranging = mode === 'arrange' && !build?.open;
  const modeRow = (
    <div className={`arr-tabs lyr-modes${build ? ' has-build' : ''}`} data-testid="layers-modes" role="tablist" aria-label={build ? 'Wiring, Arrange or Build' : 'Wiring or Arrange'}>
      {wiringTab}
      <button type="button" role="tab" className={`arr-tab lyr-mode-tab${arranging ? ' is-open' : ''}`} data-testid="mode-arrange-tab"
              aria-selected={arranging} tabIndex={arranging ? 0 : -1}
              title="Layers, comps and patterns"
              onClick={() => { if (mode !== 'arrange') tabFocusRef.current = 'arrange'; onMode?.('arrange'); }}
              onKeyDown={event => {
                if (event.key === 'ArrowRight' && build) { event.preventDefault(); build.onOpen(); return; }
                if (event.key !== 'ArrowLeft') return;
                event.preventDefault();
                tabFocusRef.current = 'wiring';
                onMode?.('wiring');
              }}>
        <span className="arr-tab-name">Arrange</span>
      </button>
      {build && <button type="button" role="tab" className={`arr-tab lyr-mode-tab${build.open ? ' is-open' : ''}`} data-testid="mode-build"
              aria-selected={build.open} tabIndex={build.open ? 0 : -1}
              title="How it is built: the layers of wood and the lights between them"
              onClick={build.onOpen}
              onKeyDown={event => {
                if (event.key !== 'ArrowLeft') return;
                event.preventDefault();
                tabFocusRef.current = 'arrange';
                onMode?.('arrange');
              }}>
        <span className="arr-tab-name">Build</span>
      </button>}
      <WindowMenu toolsAvailable={toolsAvailable}/>
      {sideCollapse && <SideCollapseButton collapsed={false} onToggle={sideCollapse.onToggle}/>}
    </div>
  );
  // The Comps bar (Arrange only): its fold, the open comp's name and the comp actions.
  const compsBar = (compsFolded, setCompsFolded) => (
      <div className="pnl-bar" data-testid="comps-titlebar" title="Double-click to fold or unfold">
        <button type="button" className="pnl-fold" data-testid="comps-fold" aria-expanded={!compsFolded} aria-controls="arr-tabs-wrap"
                aria-label={compsFolded ? 'Open the Arrangements panel' : 'Fold the Arrangements panel away'} title={compsFolded ? 'Open the Arrangements panel' : 'Fold the Arrangements panel away'}
                onClick={() => setCompsFolded(!compsFolded)} onDoubleClick={event => event.stopPropagation()}>{Icon.chevron}</button>
        <DockTitle title="Arrangements"/>
        <span className="pnl-fill"/>
        <DockBarTools/>
      </div>
  );
  // The foot of Comps: the same quiet bar as Layers'. New comp, the Timeline, and the comp's other actions.
  const compsFoot = (
    <div className="lyr-foot lyr-foot-arrange" role="toolbar" aria-label="Comp tools" data-testid="comps-foot">
      {openCompName !== grouping.name && <span className="lyr-foot-count lyr-comp-name" title={openCompName}>{openCompName}</span>}
      <button type="button" className="lyr-icon arr-new-comp" data-arr-fixed data-testid="grouping-add" aria-label="New comp" title="Keep this comp and try another look with the same layers"
              onClick={newComp}>{Icon.plus}<span>New comp</span></button>
      <button type="button" className="lyr-icon" data-testid="grouping-comp"
              data-on={inPlaylist ? 'true' : undefined} aria-pressed={inPlaylist}
              aria-label={inPlaylist ? 'Take this comp out of the Timeline' : 'Add this comp to the Timeline'} title={inPlaylist ? 'In the Timeline. Press to take it out.' : 'Add this comp to the Timeline'}
              onClick={toggleComp}>{Icon.comp}</button>
      <button type="button" className="lyr-icon" data-arr-menu data-arr-menu-button="more" data-testid="grouping-menu"
              aria-haspopup="menu" aria-expanded={menu === 'more'} aria-label="Comp actions" title="Comp actions"
              onClick={() => setMenu(menu === 'more' ? null : 'more')}>{Icon.more}</button>
    </div>
  );
  const tabRow = (
<div className="arr-wrap is-top" id="arr-tabs-wrap" data-testid="layers-tabs">
        <div className="arr-tabs" ref={tabsRef} data-testid="arrangement-tabs" role="tablist" aria-label="Arrangements" data-hide-uses={hideUses ? 'true' : undefined}>
          <div className="arr-strip">
            {shownIndexes.map(index => {
              const item = arrangements[index];
              const open = item.id === grouping.id && mode === 'arrange';
              if (renaming?.kind === 'grouping' && renaming.id === item.id) {
                return <span key={item.id} className={`arr-tab arr-tab-edit${open ? ' is-open' : ''}`}>
                  <NameField value={item.name} label={`New name for ${item.name}`}
                             onCommit={name => {
                               update(current => renameGrouping(current, item.id, name));
                               setStandaloneController(previous => {
                                 const list = previous?.playlist;
                                 const renamed = renamePlaylistComps(list, item.id, name);
                                 return renamed === list ? previous : { ...previous, playlist: renamed };
                               });
                             }} onDone={() => setRenaming(null)}/>
                </span>;
              }
              return <button key={item.id} type="button" role="tab" className={`arr-tab${open ? ' is-open' : ''}`} aria-selected={open}
                             tabIndex={open ? 0 : -1} style={{ '--arr-tint': layerTint(index) }} data-testid={`grouping-${item.id}`} title={item.name}
                             {...liftHandlers({ groupingId: item.id, label: item.name, placed: null })}
                             data-comp-tab={item.id} data-uses-swatch={compsUsingSwatch.has(item.id) ? 'true' : undefined}
                             data-has-uses={useCounts.get(item.id) ? 'true' : undefined}
                             onClick={() => { if (swatchSuppressClick.current) return; if (mode !== 'arrange') tabFocusRef.current = item.id; releaseTimeline(); openArrangement(item.id); }}
                             onDoubleClick={() => setRenaming({ kind: 'grouping', id: item.id })}
                             onContextMenu={event => compMenu(event, item)}
                             aria-keyshortcuts="F2"
                             onKeyDown={event => {
                               if (event.key === 'F2') { event.preventDefault(); setRenaming({ kind: 'grouping', id: item.id }); return; }
                               const at = shownIndexes.indexOf(index);
                               let target = null;
                               if (event.key === 'ArrowRight') target = arrangements[shownIndexes[(at + 1) % shownIndexes.length]];
                               else if (event.key === 'ArrowLeft') target = arrangements[shownIndexes[(at - 1 + shownIndexes.length) % shownIndexes.length]];
                               else if (event.key === 'Home') target = arrangements[shownIndexes[0]];
                               else if (event.key === 'End') target = arrangements[shownIndexes[shownIndexes.length - 1]];
                               if (!target) return;
                               event.preventDefault();
                               tabFocusRef.current = target.id;
                               releaseTimeline();
                               openArrangement(target.id);
                             }}>
                <span className="arr-tab-name">{item.name}</span>
                {!hideUses && useCounts.get(item.id) > 0 && (
                  <span className="arr-tab-uses" data-testid={`grouping-uses-${item.id}`}
                        onPointerDown={event => event.stopPropagation()}
                        onClick={event => { event.stopPropagation(); revealInTimeline(item.id); }}
                        title={`Used by ${useCounts.get(item.id)} ${useCounts.get(item.id) === 1 ? 'Moment' : 'Moments'}`}>{'▸'}{useCounts.get(item.id)}</span>
                )}
              </button>;
            })}
            {arrangementCount === 1 && compColumns.length === 1 && (
              <button type="button" className="arr-create" data-testid="comps-empty-new" onClick={duplicateArrangement}
                      title="Copy the layers and regroup strips in a new arrangement">{Icon.plus}New arrangement</button>
            )}
          </div>
          <div className="arr-fixed">
            {hiddenN > 0 && <button type="button" className="arr-btn arr-overflow" data-testid="grouping-overflow" data-arr-menu data-arr-menu-button="overflow"
                                    aria-haspopup="menu" aria-expanded={menu === 'overflow'} aria-label={`${hiddenN} more comps`} title={`${hiddenN} more comps`}
                                    onClick={() => setMenu(menu === 'overflow' ? null : 'overflow')}>{'»'}{hiddenN}</button>}
          </div>
        </div>
        {compsFoot}
        {menu && menu !== 'ctx' && <div className="arr-menu" ref={menuListRef} role="menu" data-arr-menu
                      data-testid={menu === 'more' ? 'grouping-menu-list' : menu === 'takeout' ? 'comp-takeout-ask' : menu === 'delete' ? 'comp-delete-ask' : 'grouping-overflow-list'}
                      aria-label={menu === 'more' ? 'Comp actions' : menu === 'takeout' ? 'Take this comp out of the Timeline' : menu === 'delete' ? 'Delete this comp' : 'More comps'}
                      onKeyDown={menuKeyDown}>
          {menu === 'more' ? <>
            <button type="button" role="menuitem" className="arr-item" data-testid="grouping-new-arrangement" onClick={duplicateArrangement}
                    title="A copy of the layers, to regroup the strips another way">New arrangement</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="grouping-empty" onClick={emptyArrangement}
                    title="A comp with no layers: every strip plays on its own, as wired">New empty comp</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="grouping-from-pins" onClick={arrangementFromPins}>New from GPIO pins</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="arrange-symmetry"
                    onClick={() => { closeMenu(); openSymmetryOptions(); }}>Symmetry</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="sound-spread" aria-disabled={spreadPlayers(grouping).length < 1 || undefined}
                    title="The layers answer different parts of the sound: the first the bass, the middle the mids, the last the highs"
                    onClick={() => {
                      if (spreadPlayers(grouping).length < 1) return;
                      closeMenu(true);
                      update(current => spreadSoundAcrossLayers(current, grouping.id));
                    }}>Sound across layers</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="sound-spread-off" aria-disabled={!groupingReactsToSound(groupings, grouping.id) || undefined}
                    title="Stop every layer of this comp from reacting to sound"
                    onClick={() => {
                      if (!groupingReactsToSound(groupings, grouping.id)) return;
                      closeMenu(true);
                      update(current => soundOffForLayers(current, grouping.id));
                    }}>Sound off for all layers</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="grouping-remove" aria-disabled={arrangementCount < 2 || undefined}
                    title={arrangementCount < 2 ? 'The last comp cannot be deleted' : `Delete "${grouping.name}". The strips are not touched.`}
                    onClick={() => {
                      if (arrangementCount < 2) return;
                      deleteArrangement(grouping);
                    }}>Delete</button>
          </> : menu === 'takeout' ? <>
            <p className="arr-ask">{`${momentsWithChanges} ${momentsWithChanges === 1 ? 'Moment holds' : 'Moments hold'} layer changes. Taking this comp out of the Timeline removes ${momentsWithChanges === 1 ? 'it' : 'them'}.`}</p>
            <button type="button" role="menuitem" className="arr-item" data-testid="comp-takeout-confirm" onClick={applyCompToggle}>Take it out</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="comp-takeout-keep" onClick={() => closeMenu(true)}>Keep it</button>
          </> : menu === 'delete' && deleteTarget ? <>
            <p className="arr-ask">{`Delete the comp "${deleteTarget.name}"? The strips themselves stay.${deleteUsed && deleteFallback ? ` ${deleteUsed} ${deleteUsed === 1 ? 'Moment plays' : 'Moments play'} on ${deleteFallback.name} instead.` : ''}`}</p>
            <button type="button" role="menuitem" className="arr-item is-danger" data-testid="comp-delete-confirm" onClick={confirmDeleteArrangement}>Delete</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="comp-delete-keep" onClick={() => { setDeleteTarget(null); closeMenu(true); }}>Keep it</button>
          </> : hiddenArrangements.map(item => (
            <button key={item.id} type="button" role="menuitem" className="arr-item" data-testid={`grouping-overflow-${item.id}`} title={item.name}
                    onClick={() => { setMenu(null); tabFocusRef.current = item.id; openArrangement(item.id); }}>{item.name}</button>
          ))}
        </div>}
      </div>
  );

  const controlBar = (
    <ControlBar slot={controlSlot} strip={advancedStrip} selectionCount={selectedIds.size} selectedIds={selectedIds}
              layerId={!advancedStrip && liveLayerSel.length === 1 ? liveLayerSel[0] : null}
              grouping={grouping} resolved={resolved} stripById={stripById} outputNumberOf={outputNumberOf} pinOf={pinOf}
              actionsRef={actionsRef} wiringLocked={wiringLocked} artboard={artboardLabel(state.viewBox, state.pxPerMm)}
              viewBox={state.viewBox} pxPerMm={state.pxPerMm} setViewBox={state.setViewBox} allStrips={strips}
              onOptions={revealStripAdvanced} onLayerOptions={id => setOptionsTarget({ kind: 'layer', id })}
              onEditSwatch={setEditingSwatch}/>
  );

  if (build?.open) {
    return (
      <section ref={shellRef} className="lyr lyr-shell" data-testid="layers-panel" aria-label="Build">
        {modeRow}
        {build.panel}
        {controlBar}
      </section>
    );
  }

  if (mode === 'wiring') {
    return (
      <section ref={shellRef} className="lyr lyr-shell" data-testid="layers-panel" aria-label="Layers">
        {modeRow}
        <WiringPanel state={state} actionsRef={actionsRef} locked={wiringLocked} reveal={wiringReveal} selectedPin={selectedPin} onSelectPin={setSelectedPin} onGuideStrip={onGuideStrip}
                     onLock={onLockWiring} onUnlock={onUnlockWiring}
                     continueLive={!wiringGuard.otherPiece && !wiringGuard.emptyCard} powerHold={powerHold}
                     onOpenOptions={revealStripAdvanced}
                     stripAdvanced={selectedPin == null && <StripAdvanced strip={advancedStrip} selectionCount={selectedIds.size}
                       actionsRef={actionsRef} update={update} onSelectFirst={selectFirstForPanels}
                       wiringLocked={wiringLocked} onCutPreview={onCutPreview} reveal={advancedReveal}/>}
                     onCombine={stripIds => {
                       // The combined strip takes the place of the first one in every arrangement.
                       const made = actionsRef?.current?.combine?.(stripIds);
                       if (!made || made.error) return made?.error || 'These strips could not be combined.';
                       update(current => insertStripAfter(current, stripIds[0], made.id), { history: false });
                       return '';
                     }}
                     onSplit={stripId => {
                       // Split where the wiring is set up; the new half stays beside its strip in every arrangement.
                       const made = actionsRef?.current?.split?.(stripId);
                       if (!made) return actionsRef?.current?.splitReason?.(stripId) || 'This strip could not be split.';
                       update(current => insertStripAfter(current, stripId, made), { history: false });
                       // Keep the new half right after its strip on the wire, once the project knows it.
                       requestAnimationFrame(() => requestAnimationFrame(() => {
                         actionsRef?.current?.moveStripsInGpioOrder?.([made], stripId, 'after');
                       }));
                       return '';
                     }}/>
        {controlBar}
        {optionsTarget && (
          <LayerOptions groupings={groupings} resolved={resolved} onEditSwatch={editSwatchFromOptions}
                        target={optionsTarget} onClose={closeOptions} grouping={grouping} groupingId={grouping.id} update={update}
                        stripById={stripById} pinOf={pinOf} gpioColors={gpioColors} hidden={hidden} setHidden={setHidden} wiringLocked={wiringLocked}
                        actionsRef={actionsRef} renameStrip={renameStrip} layerPath={layerPath} onDuplicated={selectNewLayer} mirrorFlipIn={mirrorFlipIn} onCutPreview={onCutPreview}/>
        )}
        {editingSwatch && (
          <SwatchOptions groupings={groupings} update={update} swatchId={editingSwatch} onSwitch={setEditingSwatch} onClose={closeSwatchOptions} slot={exploreSlot} onExploreFrom={exploreFrom} playlist={playlistEntries} stripNames={stripNames}/>
        )}
      </section>
    );
  }

  return (
    <section ref={panelRef} className={`lyr${drag || swatchDrag ? ' is-dragging' : ''}`} data-testid="layers-panel" aria-label="Layers"
             onContextMenu={event => { if (!event.defaultPrevented && !event.target.closest?.('input, textarea, [contenteditable="true"]')) event.preventDefault(); }}>
      {modeRow}
      {arranging && (
        <div className="arr-selection" data-testid="arrange-selection" role="status">
          <span>Selection</span>
          <strong title={allPicked.map(rowName).join(', ') || selectedOverlay?.name}>
            {allPicked.length > 1 ? rowsInWords(allPicked) : allPicked.length ? rowName(allPicked[0]) : selectedOverlay?.name || 'None'}
          </strong>
        </div>
      )}
      <PanelDock room={!ownerLayout ? null : mode !== 'arrange' ? 'off' : !pickedRefs.length ? 'none' : pickedRefs.length === 1 && !isLayerRef(pickedRefs[0]) ? 'strip' : 'part'}>
      <DockPanel id="swatches" title="Swatches">
      <PatternPanel groupings={groupings} groupingId={grouping.id} target={patternTarget} playingId={playingId} update={update}
                    focusId={swatchFocusId} onFocusId={setSwatchFocusId}
                    recent={recent} onPicked={patternClicked} onEditSwatch={setEditingSwatch} onSwatchContext={swatchMenu} swatchActions={swatchActions}
                    onGalleryAll={galleryAll}
                    onExplore={strips.length ? openExplore : null} beforeNew={() => exploreCloseRef.current?.()}
                    swatchDrag={{ handlers: swatchHandlers, suppressClickRef: swatchSuppressClick, draggingId: swatchDrag?.swatchId }}/>
      </DockPanel>

      <DockPanel id="overlays" title="Overlays">
      <OverlaysPanel drawerSlot={drawerSlot} phone={livePhone}
                     swatchDrag={{ suppressClickRef: swatchSuppressClick, draggingId: swatchDrag?.swatchId }}
                     placed={{ onAdd: placePlaced, onTry: tryPlaced, onOpen: openPlacedOptions, onOff: removeSelectedOverlay, handlers: placedHandlers, draggingId: swatchDrag?.swatchId,
                               overlays: overlaysOf(grouping), presets: savedTiles, takes: takeTiles, clips, clipState, onFiles, onClipMenu: clipMenu,
                               stack: { overlays: overlaysOf(grouping), selectedId: selectedOverlay?.id || null, handlers: overlayHandlers, onContext: overlayMenu,
                                        whereOf: overlay => (overlay.targets?.length ? overlayTargetSummary(overlay, overlayChoices) : 'everything'),
                                        onSelect: overlay => { clearSelection(); selectOverlay(grouping.id, overlay.id); }, onOpen: overlay => openOverlayOptions(overlay.id),
                                        onHide: overlay => update(current => setOverlayHidden(current, grouping.id, overlay.id, !overlay.hidden)) } }}/>
      </DockPanel>

      <DockPanel id="motion" title="Adjust">
      <MotionPanel adjust={{ ...adjust, focusId: patternTarget.kind === 'none' ? swatchFocusId : null, onSelectFirst: selectFirstForPanels }}/>
      </DockPanel>

      <DockPanel id="comps" title="Arrangements" resize={false}>
      <DockFold>{([folded, setFolded]) => (<>
        <DockFoldReport onChange={setCompsFoldSeen}/>
        {compsBar(folded, setFolded)}
        {!folded && tabRow}
      </>)}</DockFold>
      </DockPanel>

      <DockPanel id="layers" title="Layers">
      <DockFold>{([treeCollapsed, setTreeCollapsed]) => <>
      <div className="pnl-bar" data-testid="layers-titlebar" title="Double-click to fold or unfold">
        <button type="button" className="pnl-fold" data-testid="layers-fold" aria-expanded={!treeCollapsed} aria-controls="lyr-scroll"
                aria-label={treeCollapsed ? 'Open the Layers panel' : 'Fold the Layers panel away'} title={treeCollapsed ? 'Open the Layers panel' : 'Fold the Layers panel away'}
                onClick={() => setTreeCollapsed(!treeCollapsed)} onDoubleClick={event => event.stopPropagation()}>{Icon.chevron}</button>
        <DockTitle title="Layers"/>
        <DockBarTools extra={[
          { key: 'collapse-all', label: 'Collapse all layers', run: () => setClosedIds(() => new Set(allLayers(grouping.layers).map(layer => layer.id))) },
          { key: 'expand-all', label: 'Expand all layers', run: () => setClosedIds(() => new Set()) },
        ]}/>
      </div>

      {!treeCollapsed && <OverlaysSection grouping={grouping} rowProps={overlayRowProps}/>}

      {!treeCollapsed && <div className="lyr-scroll" id="lyr-scroll"
                              onClick={event => {
                                if (suppressClickRef.current || event.target.closest('[data-layer-ref], [data-twin-row], [data-overlay-id], button, input, select, textarea')) return;
                                clearSelection();
                                selectOverlay(null);
                              }}>
        {strips.length > 0 && wholeRow()}
        {hasLayers && <div className="lyr-tree" role="tree" aria-label="Layers" aria-multiselectable="true"
                                title="Order listed is the order it plays.">
          {visible.map(row => (
            <Fragment key={rowRef(row)}>
              {row.type === 'layer' ? layerRow(row, row.depth) : (stripById.get(row.stripId) ? <>{stripRow(stripById.get(row.stripId), row.depth)}{twinRows(stripById.get(row.stripId), row.depth + 1)}</> : null)}
              {/* Overlays on this layer or strip sit at the top of its children. */}
              {!(row.type === 'layer' && closed.has(row.layer.id)) && overlayRowsOf(rowRef(row), row.depth + 1)}
            </Fragment>
          ))}
        </div>}

        {unsorted.length > 0 && (
          <div className="lyr-unsorted" data-layer-unsorted data-drop={drag?.allowed && drag.drop?.kind === 'unsorted' ? 'into' : undefined}>
            {!hasLayers && (
              <div className="lyr-help">
                <div>
                  <button type="button" className="btn" data-testid="layer-seed-pins" onClick={seedByPin}>One layer per GPIO pin</button>
                  <button type="button" className="btn" onClick={() => newLayer()}>New layer</button>
                </div>
              </div>
            )}
            <div className="lyr-section-head" title="Strips in no layer. Each plays on its own. Drag them into a layer to join it.">
              <span>{hasLayers ? 'Loose strips' : 'Strips'} · {unsorted.length}</span>
            </div>
            <div role="tree" aria-label="Loose strips" aria-multiselectable="true">{unsorted.map(strip => (
              <Fragment key={strip.id}>
                {stripRow(strip, 0)}
                {twinRows(strip, 1)}
                {overlayRowsOf(stripRef(strip.id), 1)}
              </Fragment>
            ))}</div>
          </div>
        )}
        {strips.length === 0 && !hasLayers && (
          <EmptyHint testId="layers-empty"
                     action={{ label: 'Add a strip', testId: 'layers-empty-add', onClick: () => window.dispatchEvent(new CustomEvent('lw:add-strip')) }}>
            No strips yet. Draw or import one and it is listed here.
          </EmptyHint>
        )}
        {unsorted.length === 0 && hasLayers && (
          <div className="lyr-unsorted lyr-unsorted-empty" data-layer-unsorted data-drop={drag?.allowed && drag.drop?.kind === 'unsorted' ? 'into' : undefined}>
            <span>Loose strips</span>
          </div>
        )}
        <div className="lyr-tail" data-layer-tail data-drop={drag?.allowed && drag.drop?.kind === 'tail' ? 'tail' : undefined}/>
      </div>}

      {/* Selected artwork lines list here, under the tree, so the rows above never move. */}
      <SelectionSection state={state}/>
      {ledError && <p className="lyr-foot-error" role="alert">{ledError}</p>}
      {mode !== 'wiring' && card.connected && wiringGuard.showLine(liveWanted) && <CardWiringDiffersLine guard={wiringGuard} follows={!wiringGuard.otherPiece}/>}

      <div className="lyr-foot lyr-foot-arrange" role="toolbar" aria-label="Layer tools">
        <span className="lyr-foot-count" data-testid="layer-totals" title="Every LED in the project">
          <span data-testid="layer-total-leds">{totalLeds}</span>
          <span className="lyr-foot-unit">LEDs</span>
        </span>
        <span className="lyr-foot-sub" data-testid="layers-sub">
          <span className={`lyr-parts${partsOver ? ' is-over' : ''}`} data-testid="layers-parts"
                title={partsProblem ? (partsNotice || partsProblem.message) : partsOver ? (partsNotice || `A card plays up to ${PARTS_AT_ONCE} parts at once.`) : 'Parts this arrangement needs on the card, mirrors included.'}>{`playing ${partsPlaying} of ${PARTS_AT_ONCE}`}</span>
          {` · ${layerCount === 1 ? '1 layer' : `${layerCount} layers`}`}
        </span>
        <span role="group" aria-label="Arrange selection" className="arr-tools">
          <button type="button" className="lyr-icon" data-testid="layer-mirror" aria-label={footMirror.kind === 'unlink' ? 'Unlink mirror' : 'Mirror'} title={footMirror.why}
                  aria-pressed={footMirror.kind === 'unlink'} disabled={footMirror.kind === 'none'} onClick={() => runMirror(footMirror)}>{Icon.mirror}</button>
          <button type="button" className="lyr-icon" data-testid="layer-group" aria-label="Group" disabled={!canGroup}
                  title={canGroup ? 'Group: the selection becomes one row that plays one pattern. Ungroup brings the rows back.' : 'Group: select layers or strips first.'}
                  onClick={() => groupSelected()}>{Icon.group}</button>
          <button type="button" className="lyr-icon" data-testid="layer-kaleidoscope"
                  aria-pressed={footKalAction?.kind === 'remove'}
                  aria-label={kalLabel} title={kalTitle}
                  onClick={() => runKaleidoscope(footKalAction)}>
            {Icon.kaleidoscope}
          </button>
        </span>
        <span role="group" aria-label="Create" className="arr-tools">
          <button type="button" className="lyr-icon" data-layer-new data-testid="layer-new" aria-label="New layer" title="Create a layer to hold strips"
                  data-drop={drag?.allowed && drag.drop?.kind === 'new' || undefined} onClick={() => newLayer()}>{Icon.plus}</button>
          <button type="button" className="lyr-icon" data-testid="layer-new-overlay" aria-label="New overlay"
                  title="Add an overlay above the strips" onClick={newOverlay}>{OverlayIcon}</button>
        </span>
        {/* With an overlay selected (and no layer), the bin removes that overlay. */}
        <button type="button" className="lyr-icon lyr-trash" data-testid="layer-delete" data-layer-trash ref={trashRef}
                data-drop={(drag?.allowed && drag.drop?.kind === 'trash') || (swatchDrag && overTrash(swatchDrag)) || undefined}
                disabled={!liveLayerSel.length && !selectedOverlay}
                aria-label={!liveLayerSel.length && selectedOverlay ? `Remove ${selectedOverlay.name}` : 'Delete selected layers'}
                title={!liveLayerSel.length && selectedOverlay ? 'Remove the selected overlay' : 'Delete the selected layers. Their strips go back to Loose strips.'}
                onClick={() => (!liveLayerSel.length && selectedOverlay ? removeSelectedOverlay() : deleteLayers(liveLayerSel))}>{Icon.trash}</button>
      </div>
      </>}</DockFold>
      </DockPanel>

      <DockPanel id="properties" title="Properties">
      <PropertiesPanel groupings={groupings} grouping={grouping} strips={strips} allStrips={allStrips} selectedIds={selectedIds} layerIds={liveLayerSel}
                       pinOf={pinOf} actionsRef={actionsRef} update={update} renameStrip={renameStrip} transformSelection={state.transformSelection}
                       wiringLocked={wiringLocked} lockedIds={strips.filter(strip => isLocked(stripRef(strip.id))).map(strip => strip.id)}
                       hiddenIds={strips.filter(strip => hidden?.[strip.id]).map(strip => strip.id)}
                       layerOfStrip={id => { const node = info.get(stripRef(id)); return node && !node.unsorted && node.parentId ? findLayer(grouping, node.parentId) : null; }}/>
      </DockPanel>

      <DockPanel id="advanced" title={advancedStrip ? "Strip settings" : "Advanced"}>
      <StripAdvanced strip={advancedStrip} selectionCount={selectedIds.size} actionsRef={actionsRef} update={update} onSelectFirst={selectFirstForPanels}
                     wiringLocked={wiringLocked} onCutPreview={onCutPreview} reveal={advancedReveal}/>
      </DockPanel>
      </PanelDock>
      <ControlBar slot={controlSlot} strip={advancedStrip} selectionCount={selectedIds.size} selectedIds={selectedIds}
                  layerId={!advancedStrip && liveLayerSel.length === 1 ? liveLayerSel[0] : null}
                  grouping={grouping} resolved={resolved} stripById={stripById} outputNumberOf={outputNumberOf} pinOf={pinOf}
                  actionsRef={actionsRef} wiringLocked={wiringLocked} artboard={artboardLabel(state.viewBox, state.pxPerMm)}
                  viewBox={state.viewBox} pxPerMm={state.pxPerMm} setViewBox={state.setViewBox} allStrips={strips}
                  onOptions={revealStripAdvanced} onLayerOptions={id => setOptionsTarget({ kind: 'layer', id })}
                  onEditSwatch={setEditingSwatch}/>
      {explore && exploreSlot && createPortal(
        <ExploreWall groupings={groupings} update={update} strips={strips} art={art} scope={explore} onClose={() => setExplore(null)} onEditTile={editExploredTile}
                     closeRef={exploreCloseRef} yieldTo={Boolean(editingSwatch)}
                     tileDrag={tile => liftHandlers({ tile, label: tile.name, swatchId: `tile:${tile.id}`, placed: null })}/>,
        exploreSlot,
      )}
      {optionsTarget && (
        <LayerOptions groupings={groupings} resolved={resolved} onEditSwatch={editSwatchFromOptions}
                        target={optionsTarget} onClose={closeOptions} grouping={grouping} groupingId={grouping.id} update={update}
                      stripById={stripById} pinOf={pinOf} gpioColors={gpioColors} hidden={hidden} setHidden={setHidden} wiringLocked={wiringLocked}
                      actionsRef={actionsRef} renameStrip={renameStrip} layerPath={layerPath} onDuplicated={selectNewLayer} mirrorFlipIn={mirrorFlipIn} onCutPreview={onCutPreview}/>
      )}
      {editingSwatch && (
        <SwatchOptions groupings={groupings} update={update} swatchId={editingSwatch} onSwitch={setEditingSwatch} onClose={closeSwatchOptions} slot={exploreSlot} onExploreFrom={exploreFrom} playlist={playlistEntries} stripNames={stripNames}/>
      )}

      {editingPlaced && selectedOverlay && (
        <OverlayOptions overlay={selectedOverlay} grouping={grouping} groupings={groupings} update={update} choices={overlayChoices}
                        sideCount={layoutSymmetry?.sides?.length || 0} onClose={closePlacedOptions}/>
      )}

      {editingSymmetry && (
        <SymmetryOptions symmetry={layoutSymmetry || null} strips={strips} sectionFamilies={state.sectionFamilies || []} actionsRef={actionsRef} onClose={closeSymmetryOptions}/>
      )}

      {swatchDrag && (() => {
        const pattern = swatchDrag.placed ? null : REAL_PATTERN_BY_ID.get(swatchOf(groupings, swatchDrag.swatchId)?.patternId);
        return (
          <div className={`ptn-ghost${swatchDrag.blocked ? ' is-blocked' : ''}`} data-testid="pattern-drag-ghost" data-drag-kind={swatchDrag.kind} style={{ left: swatchDrag.x + 10, top: swatchDrag.y + 10 }} aria-hidden="true">
            <span className="ptn-ghost-chip" style={swatchDrag.placed
              ? { background: swatchDrag.placed.gradient, backgroundSize: '100% 100%', animation: 'none' }
              : pattern?.pal?.length ? { background: `linear-gradient(90deg, ${[...pattern.pal, ...pattern.pal].join(', ')})` } : undefined}/>
            <span className="ptn-ghost-name">{swatchDrag.label}</span>
            {swatchDrag.target && <span className="ptn-ghost-target" data-testid="pattern-drag-target">{swatchDrag.blocked ? swatchDrag.target : `onto ${swatchDrag.target}`}</span>}
          </div>
        );
      })()}

      {menu === 'ctx' && ctx && (
        <div className="arr-menu lyr-ctx" ref={menuListRef} role="menu" data-arr-menu data-testid="layer-menu" aria-label="Row actions"
             style={{ left: Math.max(4, Math.min(ctx.x, window.innerWidth - 190)), top: Math.max(4, Math.min(ctx.y, window.innerHeight - 30 * ctxItems().length - 12)), maxHeight: window.innerHeight - 8, overflowY: 'auto' }}
             onKeyDown={menuKeyDown}>
          {ctxItems().map(item => (
            <button key={item.id} type="button" role="menuitem" className="arr-item" data-testid={`layer-menu-${item.id}`}
                    aria-disabled={item.disabled || undefined}
                    onClick={() => { if (item.disabled) return; closeMenu(true); item.run(); }}>
              <span>{item.label}</span>{item.keys && <kbd className="arr-keys">{item.keys}</kbd>}
            </button>
          ))}
        </div>
      )}

      {menu === 'kal' && kalMenu && (() => {
        const layer = findLayer(grouping, kalMenu.layerId);
        if (!layer) return null;
        const sides = kaleidoscopeSidesOf(layer);
        const reflects = kaleidoscopeReflects(layer);
        const choose = change => { closeMenu(true); update(current => setKaleidoscope(current, grouping.id, layer.id, change)); };
        return (
          <div className="arr-menu lyr-ctx lyr-kalmenu" ref={menuListRef} role="menu" data-arr-menu data-testid="kaleidoscope-menu" aria-label="Kaleidoscope"
               style={{ left: Math.max(4, Math.min(kalMenu.x, window.innerWidth - 190)), top: Math.max(4, Math.min(kalMenu.y, window.innerHeight - 280)) }}
               onKeyDown={menuKeyDown}>
            {KALEIDOSCOPE_SIDES.map(n => (
              <button key={n} type="button" role="menuitem" className="arr-item" data-testid={`kaleidoscope-sides-${n}`}
                      aria-current={n === sides ? 'true' : undefined} onClick={() => choose({ sides: n })}>{`${n} sides${n === 2 ? ' · mirror' : ''}`}</button>
            ))}
            <button type="button" role="menuitem" className="arr-item" data-testid="kaleidoscope-mode-reflect"
                    aria-current={reflects ? 'true' : undefined} onClick={() => choose({ mode: 'reflect' })}>Reflect</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="kaleidoscope-mode-repeat"
                    aria-current={!reflects ? 'true' : undefined} onClick={() => choose({ mode: 'repeat' })}>Repeat</button>
            <button type="button" role="menuitem" className="arr-item" data-testid="kaleidoscope-remove"
                    onClick={() => { closeMenu(true); update(current => removeKaleidoscope(current, grouping.id, layer.id)); }}>Remove Kaleidoscope</button>
          </div>
        );
      })()}

      {touchedPopover}

      {drag && (
        <RowDragGhost drag={drag} slot={dropSlot}>
          {drag.alt && drag.ids.some(isLayerRef) && <span className="lyr-ghost-plus" data-testid="layer-drag-copy">+</span>}
        </RowDragGhost>
      )}
    </section>
  );
}
