import { useState, useRef, useMemo, useEffect, useLayoutEffect, useCallback, useSyncExternalStore } from 'react';
import { SHOW_SELECTION_KEY, WORKSPACE_PREFS_EVENT, readShowSelectionPref, setShowSelectionPref } from '../../../lib/workspacePrefs.js';
import { physicalStrips, reflectLineFromDrag, withTwinIds } from '../../../lib/stripTwins.js';
import { middleLine, middleLineAsReflect, otherSideOf, otherSideReason } from '../../../lib/otherSide.js';
import { getLockedStripIds, subscribeLockedStripIds } from '../../../lib/layerLocks.js';
import { endDragDelta, formatBoxSize, formatStripLength, minTrimLength, movableSelection, moveStripEnd, rotateMatrix, scaleFromHandle, snapAngleDeg, stripEnds, stripsBounds, transformStrip } from '../../../lib/stripTransform.js';
import { flushSync } from 'react-dom';
import { samplePath as libSamplePath } from '../../../lib/mapper.js';
import {
  buildGammaLut,
  normalizePalette,
} from '../../../lib/frameEngine.js';
import {
  nextStripId,
  stripSourceKey,
  measurePathLen,
  translateStripFromStart,
  offsetSamplePoints,
  offsetArrow,
  calcArrow,
  sampleForViz,
  ptsToD,
  svgPt,
  parsedVb,
  zoomBy,
  wheelZoomFactor,
  layoutViewBox,
  fitViewToBounds,
  fitViewToContent,
  artworkContentBounds,
  stripContentBounds,
  pathIntersectsRect,
  sampleStripPixels,
} from '../../../lib/layoutGeometry.js';
import { useTouchNavigation } from './useTouchNavigation.js';
import {
  GLIDE_MS,
  constrainMove,
  cloneStripsForCopy,
  deletedNote,
  guidesEqual,
  interpolateView,
  nextZoomStep,
  snapFeatures,
  snapMove, nearestGaps,
  viewForResize,
  viewZoomedAt,
  viewsEqual,
  wheelDeltaScale,
  wheelIntent,
} from '../../../lib/canvasNavigation.js';
import { hasMod, isTypingTarget } from '../../../lib/shortcuts.js';
import { editorHistoryAction } from '../../../lib/editorControl.js';
import { isInstalledApp } from '../../../lib/installApp.js';
import { isClosedPathData } from '../../../lib/pathClosure.js';
import { flattenPenPath, penPathCurves, polylinePathData } from '../../../lib/penCurve.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { usePlayingLayoutFrame } from './useIsolatedLayoutFrame.js';
import { readTimelineEngagement } from '../timeline/timelineEngagement.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { resolvedActiveGrouping } from '../../../lib/groupings.js';
import { applySavedLookToPatchBoard, deriveSectionTargets } from '../../../lib/sectionLookModel.js';
import { getSwatchTrial, subscribeSwatchTrial, withSwatchTrial } from '../../../lib/swatchTrial.js';
import { layoutFrameInputs, layoutFrameStrips, layoutPerStripPalettes, layoutPreviewSegments, layoutRenderSegments } from '../../../lib/layoutFrameInputs.js';
import { useGroupings } from './useGroupings.js';
import { removeSelectedOverlay } from '../layers/overlayStore.js';

const previewPalette = patternId => REAL_PATTERN_BY_ID.get(patternId)?.pal;

// Wire drawing — deep-linked via `#screen=layout&mode=draw`.
// Old `mode=wire` is a Card install entrance, not a Layout mode.
const LAYOUT_MODES = ['draw'];

// The path for the waypoints a pen has placed. Plain clicks stay the straight
// polyline they have always been; a point dragged out carries a curve handle,
// and the curve is flattened to a dense polyline so a drawn strip is always M/L.
function pointsToPathData(pts) {
  return penPathCurves(pts) ? polylinePathData(flattenPenPath(pts)) : ptsToD(pts);
}

function parseModeFromHash() {
  if (typeof window === 'undefined') return 'draw';
  const params = new URLSearchParams(window.location.hash.slice(1));
  const raw = params.get('mode');
  return LAYOUT_MODES.includes(raw) ? raw : 'draw';
}

// Merges `mode=<x>` into whatever's already in the hash (e.g. `screen=layout`)
// instead of overwriting it — Shell (src/v3/app.jsx) owns `screen=` writes and
// re-derives its `view` state only from that key, so this never fights it.
function mergeModeIntoHash(nextMode) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  params.set('mode', nextMode);
  const nextHash = `#${params.toString()}`;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
  }
}

const SMART_GUIDES_KEY = 'lw_smart_guides_v1';
const SNAP_SCREEN_PX = 6;
// Measured gaps show for neighbours up to this far away on screen.
const GAP_SCREEN_PX = 240;
const NUDGE_MERGE_MS = 800;
// How far a finger may slide before a press on a strip becomes a move.
const TOUCH_SLOP_PX = 6;
const PASTE_STEP = 10;

const BOUNDING_BOX_KEY = 'lw_layout_bounding_box_v1';
// "Show selection on canvas" (View menu). Off keeps only the thin outline beside the selected strip, like Illustrator's Hide Edges.
export { SHOW_SELECTION_KEY };
const readShowSelection = readShowSelectionPref;
function readBoundingBox() {
  try { return window.localStorage.getItem(BOUNDING_BOX_KEY) !== 'off'; } catch { return true; }
}

function readSmartGuides() {
  try { return window.localStorage.getItem(SMART_GUIDES_KEY) !== 'off'; } catch { return true; }
}

function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  } catch {
    return false;
  }
}

function measureSelectedPathDecoration(pathData) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', pathData);
  const length = path.getTotalLength ? path.getTotalLength() : 100;
  const midpoint = path.getPointAtLength ? path.getPointAtLength(length * 0.5) : { x: 0, y: 0 };
  return { midpoint: { x: midpoint.x, y: midpoint.y } };
}

// Canvas: pan/zoom/wheel, lasso, strip move + nudge, draw mode + waypoints,
// keyboard shortcuts, hover state, preview toggles, and every derived
// visualisation memo the <svg> tree renders. Cross-hook mutators arrive via
// `deps` from the composer (no hook reaches into another's internals).
// The Timeline's picture replaces the plain preview while it has one.
const timelineCoversCanvas = () => Boolean(readTimelineEngagement().frame);

export function useLayoutCanvasInteraction(ctx, deps) {
  const { wiring, compiledWiring, patchBoard, sectionTargets, layoutSymmetry, sidesMirrored } = useProject();
  const symmetry = layoutSymmetry || null;
  // The look being edited decides whether the sides mirror (default: yes).
  const mirrorSides = Boolean(symmetry) && sidesMirrored !== false;
  const {
    strips, setStrips,
    hidden, setHidden,
    layers, editCounts, svgText, viewBox, density, pxPerMm,
    pushLayoutHistory,
    selection,
    selectStrip, selectStrips, toggleStripSel, selectPaths, clearLayoutSelection,
    projectRevision,
    // selection views
    selectedStripIds, selStripId, pathSel, selLayerId,
    // shared refs + helpers
    svgRef, artworkRef, vpRef, stripsRef,
    nextColor, scrollToStrip,
    doUndo, doRedo,
    // pattern state for the preview frame
    activePatternId, patternParams, palette, bpm,
    masterSpeed, masterBrightness, masterSaturation, masterHueShift,
    gammaEnabled, gammaValue, symSettings,
  } = ctx;

  const {
    stripsApi, artworkApi, wireApi,
  } = deps;

  const { removeStrip, removeSelectedStrips, groupSelectedStrips, mergeSelectedStrips, setStripOffset, divideStripIntoSections } = stripsApi;
  const { deleteSelectedVectorPaths, deleteLayer, createLayerGroup, addAllStrips, artworkHTML } = artworkApi;
  const {
    wireOverlayMode, selectedWireCut,
    setWireOverlayMode, setSelectedWireCut,
    deleteSelectedWireCut, cancelSvgWire,
  } = wireApi;

  // ── Preview toggles ────────────────────────────────────────────────────────
  const [showLight, setShowLight]   = useState(false);
  const [showLeds, setShowLeds]     = useState(true);
  const [glowMode, setGlowMode]     = useState('dots');
  const [lightMenuOpen, setLightMenuOpen] = useState(false);   // Light disclosure popover
  // Play / Pause is the clock of the Light preview, not a second preview:
  // Light decides whether the canvas shows the pattern's colours, and the
  // clock decides whether they move. Turning Light on plays, as it always
  // has, unless the viewer asked the system for reduced motion; then it
  // shows a still frame and Play still plays on request.
  const [previewPaused, setPreviewPaused] = useState(false);
  const previewPlaying = showLight && glowMode !== 'dots' && !previewPaused;
  // Dots draw each strip in its own colour, so lighting the preview moves
  // the glow off dots; otherwise Light (and Play) would change nothing.
  const enableLightPreview = useCallback(() => {
    if (!showLight) setPreviewPaused(prefersReducedMotion());
    setShowLight(true);
    setGlowMode(mode => mode === 'dots' ? 'center' : mode);
  }, [showLight]);
  const toggleShowLight = useCallback(() => {
    if (showLight) setShowLight(false);
    else enableLightPreview();
  }, [showLight, enableLightPreview]);
  const togglePreviewPlaying = useCallback(() => {
    if (previewPlaying) {
      setPreviewPaused(true);
      return;
    }
    enableLightPreview();
    setPreviewPaused(false);
  }, [previewPlaying, enableLightPreview]);

  // ── Draw tool state ────────────────────────────────────────────────────────
  const [drawMode, setDrawMode]     = useState(false);
  const [waypoints, setWaypoints]   = useState([]);
  const [ghostPt, setGhostPt]       = useState(null);
  const [pendingDraw, setPendingDraw] = useState(null); // { pathData, svgLength }
  const [pendingDrawName, setPendingDrawName] = useState('');
  const [pendingDrawCount, setPendingDrawCount] = useState(0);
  const pendingDrawNameRef = useRef(null);
  // The Add strip tool's pen finishes a path straight into a strip. While it is
  // set to a function, finishDraw hands the path to it and skips the naming
  // step; null (always, outside that tool) keeps the naming step as it was.
  const directDrawRef = useRef(null);

  // ── Mode (Draw | Wire) — ephemeral, never in undo/autosave ─────────────────
  // Deep-linked via `#screen=layout&mode=<x>`; the initial read tolerates a
  // missing/invalid param (falls back to 'draw'). Writes only happen on an
  // explicit mode change (setMode), merging into whatever hash already exists
  // so Shell's own `#screen=` writes (src/v3/app.jsx) are never fought.
  const [mode, setModeState] = useState(() => parseModeFromHash());

  // Clears every in-progress tool's ephemeral state (draw waypoints/ghost/
  // pending-name panel + the wire split overlay) without touching any
  // persisted/undoable state. Called before every mode switch, and by the
  // Escape handler's draw-cancel branch.
  const cancelActiveTool = useCallback(() => {
    setDrawMode(false);
    setWaypoints([]);
    setGhostPt(null);
    setPendingDraw(null);
    setWireOverlayMode('idle');
    setSelectedWireCut(null);
  }, [setWireOverlayMode, setSelectedWireCut]);

  const setMode = useCallback((nextMode) => {
    if (!LAYOUT_MODES.includes(nextMode) || nextMode === mode) return;
    // Mode visits suspend the freehand tool without discarding its waypoints.
    // Escape / Cancel remain the explicit destructive action.
    setDrawMode(false);
    setGhostPt(null);
    setWireOverlayMode('idle');
    setSelectedWireCut(null);
    setModeState(nextMode);
    mergeModeIntoHash(nextMode);
  }, [mode, setWireOverlayMode, setSelectedWireCut]);

  // ── Rubber-band lasso — coords stored in CLIENT (viewport px), not SVG ──────
  const [rubberBand, setRubberBand] = useState(null); // {x1,y1,x2,y2} client px
  const rubberBandRef          = useRef(null);
  const justFinishedLassoRef   = useRef(false);
  const lassoFinishRef         = useRef(null);

  // ── Canvas pan / zoom ──────────────────────────────────────────────────────
  const [zoom, setZoom]   = useState(1.0);
  const [panX, setPanX]   = useState(0);
  const [panY, setPanY]   = useState(0);
  const viewBoxRef        = useRef(viewBox);
  viewBoxRef.current      = viewBox;
  const spaceRef          = useRef(false);
  const isPanningRef      = useRef(false);
  const panAnchorRef      = useRef(null);
  const [isPanning, setIsPanning] = useState(false);
  const stripDragRef      = useRef(null);
  const stripDragFrameRef = useRef(0);
  const stripDragPointRef = useRef(null);
  const stripDragSuppressClickRef = useRef(false);
  const [movingStripIds, setMovingStripIds] = useState([]);
  // While the selection is being turned: { box, degrees, pointer } (box = the box when the turn began).
  const [rotateDrag, setRotateDrag] = useState(null);
  const [endDrag, setEndDrag] = useState(null);
  const [scaleDrag, setScaleDrag] = useState(null);
  const [pivot, setPivot] = useState(null);

  // ── Tools, held keys and small notes ───────────────────────────────────────
  // V is Selection, H the Hand (drag pans), Z the Zoom tool. Space is a Hand
  // that lasts only while it is held, so its state lives here to show the grab
  // cursor straight away.
  const [toolState, setToolState] = useState('select');
  // Holding Cmd (Ctrl elsewhere) on its own lends the Selection tool until it
  // is let go, like Illustrator. Any other key pressed meanwhile cancels it.
  const [cmdSwitch, setCmdSwitch] = useState(false);
  const cmdArmedRef = useRef(false);
  const tool = cmdSwitch && toolState !== 'select' ? 'select' : toolState;
  const [boundingBox, setBoundingBoxState] = useState(readBoundingBox);
  const setBoundingBox = useCallback(next => {
    setBoundingBoxState(next);
    try { window.localStorage.setItem(BOUNDING_BOX_KEY, next ? 'on' : 'off'); } catch { /* Kept for this visit. */ }
  }, []);
  const [showSelection, setShowSelectionState] = useState(readShowSelection);
  const setShowSelection = useCallback(next => {
    setShowSelectionState(next);
    setShowSelectionPref(next);
  }, []);
  // Preferences writes the same setting; keep the canvas in step with it.
  useEffect(() => {
    const sync = () => setShowSelectionState(readShowSelection());
    window.addEventListener(WORKSPACE_PREFS_EVENT, sync);
    return () => window.removeEventListener(WORKSPACE_PREFS_EVENT, sync);
  }, []);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [altHeld, setAltHeld] = useState(false);
  const [panelsHidden, setPanelsHidden] = useState(null); // null | 'all' | 'side'
  const [guides, setGuides] = useState([]);
  const [smartGuides, setSmartGuidesState] = useState(readSmartGuides);
  const smartGuidesRef = useRef(smartGuides);
  smartGuidesRef.current = smartGuides;
  const [note, setNote] = useState(null); // { id, text, undo }
  const noteTimerRef = useRef(0);
  const noteIdRef = useRef(0);
  const clipboardRef = useRef({ strips: [], pastes: 0 });
  const nudgeAtRef = useRef(0);
  const panMovedRef = useRef(false);

  // ── Canvas cursor + hover state ────────────────────────────────────────────
  const [cursorSvgPt, setCursorSvgPt] = useState(null);
  const [hoveredLayerId, setHoveredLayerId] = useState(null);
  const [hoveredSubPathId, setHoveredSubPathId] = useState(null);
  const selectedPathDecorationCacheRef = useRef(new Map());

  const selectedPathGeometryKey = JSON.stringify(pathSel.map(path => [path.pathId, path.pathData]));
  const selectedPathDecorations = useMemo(() => {
    const activeKeys = new Set();
    const decorations = pathSel.map((path, index) => {
      const cacheKey = JSON.stringify([path.pathId, path.pathData]);
      activeKeys.add(cacheKey);
      let geometry = selectedPathDecorationCacheRef.current.get(cacheKey);
      if (!geometry) {
        geometry = measureSelectedPathDecoration(path.pathData);
        selectedPathDecorationCacheRef.current.set(cacheKey, geometry);
      }
      return { ...path, ...geometry, order: index + 1 };
    });
    for (const key of selectedPathDecorationCacheRef.current.keys()) {
      if (!activeKeys.has(key)) selectedPathDecorationCacheRef.current.delete(key);
    }
    return decorations;
  }, [selectedPathGeometryKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Computed viewBox with pan/zoom ─────────────────────────────────────────
  const computedViewBox = useMemo(() => {
    const visible = layoutViewBox(viewBox, { zoom, panX, panY });
    return `${visible.x} ${visible.y} ${visible.width} ${visible.height}`;
  }, [viewBox, zoom, panX, panY]);

  // Fit all is a REQUEST, not a measurement. Measuring has to happen after
  // React has committed whatever the caller just changed — an SVG import sets
  // the artwork, the strips and the artboard in one batch, and a fit that runs
  // before that commit measures the previous drawing.
  //
  // This used to be a bare requestAnimationFrame, and that raced in a way that
  // never recovered. `svgText` was read from the callback's closure, which on
  // import is ALWAYS the pre-import value (empty), so the fit took the
  // "no artwork" branch and framed `stripsRef.current` instead of the artwork
  // just imported. That ref is synced by a PASSIVE effect, which React flushes
  // after paint, so whether it held the cleared strips or the previous
  // drawing's strips came down to whether the animation frame beat the passive
  // flush. When it did, the fit reproduced the pre-import framing exactly and
  // the newly imported artwork — which can be metres wide — was left off
  // screen with nothing to trigger another fit. See tests/layout-zoom.spec.ts.
  //
  // Bumping a request counter and measuring in a layout effect removes the
  // race outright: the effect runs after the commit that carries the new
  // artwork, reading `svgText`, `strips` and `viewBox` as rendered rather than
  // through refs that lag a commit behind.
  const [fitRequest, setFitRequest] = useState(0);
  const fitGlideRef = useRef(false);
  const resetView = useCallback(() => setFitRequest(request => request + 1), []);
  // Keyboard and menu fits glide; the toolbar's Fit button and a project load
  // jump, as they always have.
  const fitAllGlide = useCallback(() => {
    fitGlideRef.current = true;
    setFitRequest(request => request + 1);
  }, []);

  // Where the camera is, and where a glide in progress is heading.
  const viewRef = useRef({ zoom, panX, panY });
  viewRef.current = { zoom, panX, panY };
  const glideRef = useRef({ frame: 0, target: null });
  const cancelGlide = useCallback(() => {
    if (glideRef.current.frame) window.cancelAnimationFrame(glideRef.current.frame);
    glideRef.current = { frame: 0, target: null };
  }, []);
  const applyView = useCallback(next => {
    setZoom(next.zoom);
    setPanX(next.panX);
    setPanY(next.panY);
  }, []);
  // Zoom and fit ease out over a moment (a jump when the viewer asked the
  // system for less motion). Wheel, pinch and drag never glide: they follow
  // the fingers directly.
  const glideTo = useCallback(target => {
    cancelGlide();
    const from = viewRef.current;
    if (prefersReducedMotion() || viewsEqual(from, target)) {
      applyView(target);
      return;
    }
    glideRef.current.target = target;
    const startedAt = window.performance.now();
    const tick = now => {
      const t = (now - startedAt) / GLIDE_MS;
      if (t >= 1) {
        glideRef.current = { frame: 0, target: null };
        applyView(target);
        return;
      }
      applyView(interpolateView(from, target, t));
      glideRef.current.frame = window.requestAnimationFrame(tick);
    };
    glideRef.current.frame = window.requestAnimationFrame(tick);
  }, [cancelGlide, applyView]);
  useEffect(() => cancelGlide, [cancelGlide]);
  // Repeated presses build on where the last glide is going, not where it is.
  const headingView = () => glideRef.current.target || viewRef.current;

  const measureFitAll = () => {
    // Keep the artboard in frame when there is artwork. Otherwise frame the
    // strip pixels alone, with the artboard as a fallback for an empty project.
    const bounds = svgText
      ? artworkContentBounds(artworkRef.current, svgRef.current?.querySelectorAll('path[data-strip-path]') || [], strips)
      : stripContentBounds(strips);
    return !svgText && bounds ? fitViewToContent(viewBox, bounds) : fitViewToBounds(viewBox, bounds);
  };

  // The camera a fit last put on screen. While the view still equals it, the
  // canvas is "in fit" and a resize refits (the SVG's meet scaling does that);
  // any pan or zoom moves the view off it, and a resize then keeps the drawing
  // exactly where it is on screen. Nothing else needs to clear it.
  const fitViewRef = useRef({ zoom: 1, panX: 0, panY: 0 });
  const hasArtwork = Boolean(svgText);
  const previousFit = useRef({ fitRequest, hasArtwork });
  useLayoutEffect(() => {
    // An installed layout may first show only strips. Fit the drawing as
    // soon as it arrives, even though the open project did not change.
    const previous = previousFit.current;
    previousFit.current = { fitRequest, hasArtwork };
    const arrived = hasArtwork && !previous.hasArtwork;
    if (!arrived && previous.fitRequest === fitRequest) return;
    const fit = measureFitAll();
    fitViewRef.current = fit;
    const glide = !arrived && fitGlideRef.current;
    fitGlideRef.current = false;
    if (glide) glideTo(fit);
    else { cancelGlide(); applyView(fit); }
  }, [fitRequest, hasArtwork]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stage borrows the canvas at another size: it notes the camera on the way in
  // and puts it back on the way out (a fitted view is simply fitted again).
  const snapshotView = useCallback(() => ({ view: viewRef.current, fitted: viewsEqual(viewRef.current, fitViewRef.current) }), []);
  const restoreView = useCallback(snapshot => {
    if (!snapshot) return;
    cancelGlide();
    if (snapshot.fitted) resetView(); else applyView(snapshot.view);
  }, [applyView, cancelGlide, resetView]);

  // Stage frames the lights themselves, not the artboard: `fraction` of the
  // canvas's tighter side, whatever the artboard's shape.
  const fitPiece = useCallback((fraction = 0.86) => {
    const rect = svgRef.current?.getBoundingClientRect();
    const bounds = stripContentBounds(strips);
    if (!rect?.width || !rect.height || !bounds || Math.max(bounds.width, bounds.height) <= 0) return;
    const base = parsedVb(viewBox);
    const scale = fraction * Math.min(rect.width / Math.max(bounds.width, 1e-6), rect.height / Math.max(bounds.height, 1e-6));
    const fit = {
      zoom: scale / Math.min(rect.width / base.w, rect.height / base.h),
      panX: bounds.x + bounds.width / 2 - (base.x + base.w / 2),
      panY: bounds.y + bounds.height / 2 - (base.y + base.h / 2),
    };
    cancelGlide();
    fitViewRef.current = fit;
    applyView(fit);
  }, [strips, viewBox, applyView, cancelGlide]); // eslint-disable-line react-hooks/exhaustive-deps

  // The canvas box changes size when the dock collapses, the side panel is
  // dragged or the tool strip opens. Off fit, the drawing keeps its screen
  // scale and place; the change is applied before paint so nothing jumps.
  const canvasSizeRef = useRef(null);
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const box = svg.getBoundingClientRect();
      const next = { left: box.left, top: box.top, width: box.width, height: box.height };
      const prev = canvasSizeRef.current;
      canvasSizeRef.current = next;
      if (!prev || !next.width || !next.height || !prev.width || !prev.height) return;
      if (prev.width === next.width && prev.height === next.height && prev.left === next.left && prev.top === next.top) return;
      const view = viewRef.current;
      if (viewsEqual(view, fitViewRef.current)) return;
      const adjusted = viewForResize(view, parsedVb(viewBoxRef.current), prev, next);
      if (viewsEqual(view, adjusted)) return;
      cancelGlide();
      flushSync(() => applyView(adjusted));
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [svgRef, cancelGlide, applyView]);

  const zoomByFactor = useCallback((factor, anchorClientPoint = null) => {
    const nextZoom = zoomBy(zoom, factor);
    if (nextZoom === zoom) return;
    cancelGlide();
    if (anchorClientPoint && svgRef.current) {
      const point = svgPt(svgRef.current, anchorClientPoint.clientX, anchorClientPoint.clientY);
      const vb = parsedVb(viewBox);
      const currentCenterX = vb.x + vb.w / 2 + panX;
      const currentCenterY = vb.y + vb.h / 2 + panY;
      const anchorRatio = 1 - zoom / nextZoom;
      setPanX(panX + (point.x - currentCenterX) * anchorRatio);
      setPanY(panY + (point.y - currentCenterY) * anchorRatio);
    }
    setZoom(nextZoom);
  }, [zoom, panX, panY, viewBox, svgRef, cancelGlide]);

  // Two fingers move and zoom the artwork (a Hand drag in progress ends first).
  useTouchNavigation({
    vpRef, svgRef, viewBox, viewRef, applyView, cancelGlide,
    onBegin: () => { isPanningRef.current = false; setIsPanning(false); },
  });

  // Keyboard zoom: Illustrator's steps, around the middle of the canvas.
  const zoomStep = useCallback(direction => {
    const base = headingView();
    glideTo({ ...base, zoom: nextZoomStep(base.zoom, direction) });
  }, [glideTo]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoomActual = useCallback(() => {
    const base = headingView();
    glideTo({ ...base, zoom: 1 });
  }, [glideTo]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Zoom tool: a click doubles (Alt halves) around the point clicked.
  const zoomToolAt = useCallback((clientX, clientY, zoomOut) => {
    if (!svgRef.current) return;
    const base = headingView();
    const point = svgPt(svgRef.current, clientX, clientY);
    const next = zoomOut ? base.zoom / 2 : base.zoom * 2;
    glideTo(viewZoomedAt(base, parsedVb(viewBox), zoomBy(base.zoom, next / base.zoom), point));
  }, [glideTo, viewBox, svgRef]); // eslint-disable-line react-hooks/exhaustive-deps
  // The camera that frames these strips, or null when none have lights to show.
  const viewForStrips = useCallback((list, { maxZoom = 8 } = {}) => {
    const points = list.flatMap(strip => strip.pixels || []);
    if (!points.length) return null;
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const point of points) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
    if (!(minX <= maxX)) return null;
    return fitViewToBounds(viewBox, { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      { paddingRatio: 0.2, includeBase: false, maxZoom });
  }, [viewBox]);
  const zoomToSelection = useCallback(() => {
    const ids = new Set(selectedStripIds);
    const chosen = stripsRef.current.filter(strip => ids.has(strip.id) && !hidden[strip.id]);
    const target = chosen.length ? viewForStrips(chosen) : null;
    if (target) glideTo(target);
    else fitAllGlide();
  }, [selectedStripIds, hidden, viewForStrips, glideTo, fitAllGlide, stripsRef]);

  // A plain wheel moves the artwork; the caller decides what a zoom wheel is.
  const panByClient = useCallback((dxPx, dyPx) => {
    if (!svgRef.current) return;
    cancelGlide();
    const matrix = svgRef.current.getScreenCTM();
    const scale = matrix && matrix.a ? matrix.a : 1;
    setPanX(value => value + dxPx / scale);
    setPanY(value => value + dyPx / scale);
  }, [svgRef, cancelGlide]);

  const setTool = useCallback(next => {
    setToolState(next);
    if (next !== 'select') {
      // A tool that is not Selection cannot also be placing waypoints.
      setDrawMode(false); setWaypoints([]); setGhostPt(null);
    }
  }, []);

  const showNote = useCallback((text, { undo = false, ms = 5000 } = {}) => {
    window.clearTimeout(noteTimerRef.current);
    noteIdRef.current += 1;
    setNote({ id: noteIdRef.current, text, undo });
    noteTimerRef.current = window.setTimeout(() => setNote(null), ms);
  }, []);
  const dismissNote = useCallback(() => {
    window.clearTimeout(noteTimerRef.current);
    setNote(null);
  }, []);
  useEffect(() => () => window.clearTimeout(noteTimerRef.current), []);

  const setSmartGuides = useCallback(next => {
    setSmartGuidesState(next);
    try { window.localStorage.setItem(SMART_GUIDES_KEY, next ? 'on' : 'off'); } catch { /* Kept for this visit. */ }
  }, []);

  // Loading a project resets only EPHEMERAL view state.
  useEffect(() => {
    resetView();
  }, [projectRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Strip move (drag on canvas) ────────────────────────────────────────────
  const undoRef = useRef(doUndo);
  undoRef.current = doUndo;
  const startStripMove = useCallback((event, strip) => {
    if (event.button !== 0 || drawMode || !svgRef.current) return;
    // The Hand, the Zoom tool and a held Space take the press for the canvas,
    // even over a strip: let it travel up to the canvas handler.
    if (spaceRef.current || (tool !== 'select' && tool !== 'direct')) return;
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      // The following click owns additive selection. Toggling here as well
      // makes a normal modified click toggle twice and appear to do nothing.
      // The press stops here, though: left to reach the canvas it captures the
      // pointer, the click then lands on the canvas instead of the strip, and
      // the canvas reads that as a click on empty space and clears everything.
      event.stopPropagation();
      return;
    }
    // Positional strip-drag is a Draw-mode gesture (canvas behavior matrix,
    // docs/layout-redesign-plan.md step 11). In Size/Wire a strip mousedown
    // selects the strip but never starts a move.
    if (mode !== 'draw') { selectStrip(strip.id); return; }

    event.preventDefault();
    event.stopPropagation();
    const ids = selectedStripIds.includes(strip.id) ? selectedStripIds : [strip.id];
    const idSet = new Set(ids);
    const isTouch = event.pointerType === 'touch';
    const startPoint = svgPt(svgRef.current, event.clientX, event.clientY);
    const startStrips = strips.filter(s => idSet.has(s.id)).map(s => ({
      ...s,
      pixels: (s.pixels || []).map(px => ({ ...px })),
    }));
    if (!startStrips.length) return;

    // Dragging a strip that isn't part of the current selection selects it;
    // dragging inside an existing multi-selection keeps the selection intact.
    if (!selectedStripIds.includes(strip.id)) selectStrip(strip.id);
    setMovingStripIds(ids);
    stripDragSuppressClickRef.current = false;
    stripDragPointRef.current = null;
    // Smart guides: what the moving strips offer, and what they may snap to.
    // A dragged copy may snap to the original it came from, so for Alt every
    // strip is a target.
    const altCopy = event.altKey;
    const snapTargets = strips
      .filter(other => !hidden[other.id] && (altCopy || !idSet.has(other.id)))
      .map(other => snapFeatures([other]))
      .filter(Boolean);
    stripDragRef.current = {
      ids,
      startPoint,
      startStrips,
      startMap: new Map(startStrips.map(s => [s.id, s])),
      historyPushed: false,
      altCopy,
      copied: false,
      moving: snapFeatures(startStrips),
      snapTargets,
    };

    const applyStripDragPoint = (clientX, clientY, commitPixels = false, modifiers = {}) => {
      const drag = stripDragRef.current;
      if (!drag || !svgRef.current) return stripsRef.current;
      const pt = svgPt(svgRef.current, clientX, clientY);
      let dx = pt.x - drag.startPoint.x;
      let dy = pt.y - drag.startPoint.y;
      // Ignore a click-sized motion only until a drag begins. Afterward a
      // return to the origin must restore the starting geometry.
      if (!drag.historyPushed && Math.hypot(dx, dy) <= 1.5) return stripsRef.current;
      // A finger wobbles more than a mouse, so a tap that selects must not nudge the strip.
      if (!drag.historyPushed && isTouch && Math.hypot(clientX - event.clientX, clientY - event.clientY) < TOUCH_SLOP_PX) return stripsRef.current;
      stripDragSuppressClickRef.current = true;
      // Alt drags a copy: the originals stay where they were and the copies,
      // made on the first real movement, are what follows the pointer. One
      // history step covers the copy and the move.
      if (drag.altCopy && !drag.copied) {
        drag.copied = true;
        pushLayoutHistory();
        drag.historyPushed = true;
        const copies = cloneStripsForCopy(stripsRef.current, drag.startStrips, {
          nextId: nextStripId, translate: translateStripFromStart,
        });
        const withCopies = [...stripsRef.current, ...copies];
        stripsRef.current = withCopies;
        setStrips(withCopies);
        drag.ids = copies.map(copy => copy.id);
        drag.startStrips = copies;
        drag.startMap = new Map(copies.map(copy => [copy.id, copy]));
        setMovingStripIds(drag.ids);
        selectStrips(drag.ids);
      }
      if (!drag.historyPushed) {
        pushLayoutHistory();
        drag.historyPushed = true;
      }
      // Shift keeps the move straight; smart guides then snap what is left.
      let lockX = false;
      let lockY = false;
      if (modifiers.shiftKey) {
        const straight = constrainMove(dx, dy);
        dx = straight.dx; dy = straight.dy; lockX = straight.lockX; lockY = straight.lockY;
      }
      let nextGuides = [];
      if (smartGuidesRef.current && drag.moving && drag.snapTargets.length) {
        const matrix = svgRef.current.getScreenCTM();
        const unitsPerPx = matrix && matrix.a ? 1 / Math.abs(matrix.a) : 1;
        const snapped = snapMove({
          moving: drag.moving, others: drag.snapTargets, dx, dy,
          tolerance: SNAP_SCREEN_PX * unitsPerPx, lockX, lockY,
        });
        dx = snapped.dx; dy = snapped.dy; nextGuides = snapped.guides;
        // Measured guides: the gap to the nearest neighbour on each side, in mm on the canvas.
        const b = drag.moving.bounds;
        const moved = { minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy };
        nextGuides = [...nextGuides, ...nearestGaps(moved, drag.snapTargets, GAP_SCREEN_PX * unitsPerPx)];
      }
      setGuides(current => (guidesEqual(current, nextGuides) ? current : nextGuides));
      const idsNow = new Set(drag.ids);
      const next = stripsRef.current.map(s => {
        if (!idsNow.has(s.id)) return s;
        const start = drag.startMap.get(s.id);
        if (!start) return s;
        return commitPixels
          ? translateStripFromStart(start, dx, dy)
          : { ...s, x: (start.x || 0) + dx, y: (start.y || 0) + dy };
      });
      stripsRef.current = next;
      setStrips(next);
      return next;
    };

    const pointOf = ev => ({ clientX: ev.clientX, clientY: ev.clientY, shiftKey: ev.shiftKey });
    const onMove = (moveEvent) => {
      stripDragPointRef.current = pointOf(moveEvent);
      if (stripDragFrameRef.current) return;
      stripDragFrameRef.current = requestAnimationFrame(() => {
        stripDragFrameRef.current = 0;
        const point = stripDragPointRef.current;
        if (point) applyStripDragPoint(point.clientX, point.clientY, false, point);
      });
    };

    const onUp = (upEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (stripDragFrameRef.current) {
        cancelAnimationFrame(stripDragFrameRef.current);
        stripDragFrameRef.current = 0;
      }
      if (upEvent.type === 'pointercancel') {
        // The system or a second finger took over: the strips go back where they were.
        if (stripDragRef.current?.historyPushed) undoRef.current?.();
      } else {
        const finalPoint = stripDragPointRef.current ?? pointOf(upEvent);
        applyStripDragPoint(finalPoint.clientX, finalPoint.clientY, true, finalPoint);
      }
      stripDragPointRef.current = null;
      stripDragRef.current = null;
      setMovingStripIds([]);
      setGuides(current => (current.length ? [] : current));
      setTimeout(() => { stripDragSuppressClickRef.current = false; }, 0);
    };

    event.currentTarget?.setPointerCapture?.(event.pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [mode, tool, drawMode, selectedStripIds, strips, layers, editCounts, hidden, svgText, viewBox, density, pushLayoutHistory, toggleStripSel, selectStrip, selectStrips]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Selection box and rotate ───────────────────────────────────────────────
  // The box around the selected strips, drawn only where strips are moved
  // (Draw mode, Selection tool). Hidden and locked strips are not part of it.
  const lockedStripIds = useSyncExternalStore(subscribeLockedStripIds, getLockedStripIds);
  const selectionBox = useMemo(() => {
    if (mode !== 'draw' || drawMode || (tool !== 'select' && tool !== 'rotate' && tool !== 'reflect')) return null;
    const chosen = movableSelection(strips, selectedStripIds, { hidden, locked: lockedStripIds });
    const bounds = chosen.length ? stripsBounds(chosen) : null;
    return bounds ? { ...bounds, ids: chosen.map(strip => strip.id) } : null;
  }, [mode, drawMode, tool, strips, selectedStripIds, hidden, lockedStripIds]);

  // The pivot belongs to the strips it was set for; a new selection drops it.
  const selectionKey = selectionBox ? selectionBox.ids.join(',') : '';
  useEffect(() => { setPivot(null); }, [selectionKey, tool]);

  // A press just outside a corner turns every strip in the box about its
  // centre. Shift snaps to 15 degrees. The whole gesture is one undo step.
  const startSelectionRotate = useCallback((event, box) => {
    if (event.button !== 0 || !svgRef.current || spaceRef.current || (tool !== 'select' && tool !== 'rotate') || !box) return;
    event.preventDefault();
    event.stopPropagation();
    const centre = { x: box.cx, y: box.cy };
    const idSet = new Set(box.ids);
    const startMap = new Map(stripsRef.current.filter(strip => idSet.has(strip.id)).map(strip => [strip.id, strip]));
    if (!startMap.size) return;
    const angleAt = point => Math.atan2(point.y - centre.y, point.x - centre.x);
    let last = angleAt(svgPt(svgRef.current, event.clientX, event.clientY));
    let total = 0;
    let pushed = false;
    let latest = null;
    setMovingStripIds(box.ids);
    stripDragSuppressClickRef.current = true;
    const apply = point => {
      const here = angleAt(point);
      let step = here - last;
      if (step > Math.PI) step -= 2 * Math.PI;
      if (step < -Math.PI) step += 2 * Math.PI;
      total += step;
      last = here;
      let degrees = total * 180 / Math.PI;
      if (latest?.shiftKey) degrees = snapAngleDeg(degrees);
      const shown = ((degrees + 180) % 360 + 360) % 360 - 180;
      setRotateDrag({ box, degrees: shown, pointer: point });
      if (Math.abs(degrees) < 0.05 && !pushed) return;
      if (!pushed) { pushLayoutHistory(); pushed = true; }
      const matrix = rotateMatrix(degrees * Math.PI / 180, centre);
      const next = stripsRef.current.map(strip => (startMap.has(strip.id) ? transformStrip(startMap.get(strip.id), matrix) : strip));
      stripsRef.current = next;
      setStrips(next);
    };
    const onMove = moveEvent => {
      latest = { shiftKey: moveEvent.shiftKey, clientX: moveEvent.clientX, clientY: moveEvent.clientY };
      apply(svgPt(svgRef.current, moveEvent.clientX, moveEvent.clientY));
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      setRotateDrag(null);
      setMovingStripIds([]);
      setTimeout(() => { stripDragSuppressClickRef.current = false; }, 0);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, [tool, pushLayoutHistory, setStrips]); // eslint-disable-line react-hooks/exhaustive-deps

  // A press on a handle of the box scales every strip in it. The opposite
  // handle stays put (Alt: the centre), Shift keeps the proportions. Points and
  // pixels move; LED count, order and direction do not. One undo step.
  const startSelectionScale = useCallback((event, box, handle) => {
    if (event.button !== 0 || !svgRef.current || spaceRef.current || tool !== 'select' || !box) return;
    event.preventDefault();
    event.stopPropagation();
    const idSet = new Set(box.ids);
    const startMap = new Map(stripsRef.current.filter(strip => idSet.has(strip.id)).map(strip => [strip.id, strip]));
    if (!startMap.size) return;
    const bounds = { x: box.x, y: box.y, w: box.w, h: box.h };
    const origin = svgPt(svgRef.current, event.clientX, event.clientY);
    let pushed = false;
    setMovingStripIds(box.ids);
    stripDragSuppressClickRef.current = true;
    const apply = (moveEvent) => {
      const point = svgPt(svgRef.current, moveEvent.clientX, moveEvent.clientY);
      const result = scaleFromHandle(bounds, handle, origin, point, { shift: moveEvent.shiftKey, alt: moveEvent.altKey });
      if (!result) return;
      setScaleDrag({ handle, size: formatBoxSize(result.width, result.height, pxPerMm), pointer: point });
      if (Math.abs(result.sx - 1) < 1e-6 && Math.abs(result.sy - 1) < 1e-6 && !pushed) return;
      if (!pushed) { pushLayoutHistory(); pushed = true; }
      const next = stripsRef.current.map(strip => (startMap.has(strip.id) ? transformStrip(startMap.get(strip.id), result.matrix) : strip));
      stripsRef.current = next;
      setStrips(next);
    };
    const finish = () => {
      window.removeEventListener('pointermove', apply);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      setScaleDrag(null);
      setMovingStripIds([]);
      setTimeout(() => { stripDragSuppressClickRef.current = false; }, 0);
    };
    window.addEventListener('pointermove', apply);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, [tool, pxPerMm, pushLayoutHistory, setStrips]); // eslint-disable-line react-hooks/exhaustive-deps

  // The Rotate tool. A click sets the pivot; a drag turns the selection about
  // the pivot (or about the selection's centre when none was clicked). Shift
  // snaps to 15 degrees; the angle shows live. One undo step per drag.
  const startRotateToolGesture = useCallback(event => {
    if (event.button !== 0 || !svgRef.current || !selectionBox) return;
    event.preventDefault();
    const box = selectionBox;
    const down = { clientX: event.clientX, clientY: event.clientY };
    const downPoint = svgPt(svgRef.current, event.clientX, event.clientY);
    let turning = false;
    const onMove = moveEvent => {
      if (turning) return;
      if (Math.hypot(moveEvent.clientX - down.clientX, moveEvent.clientY - down.clientY) < 4) return;
      turning = true;
      cleanup();
      const about = pivot || { x: box.cx, y: box.cy };
      startSelectionRotate({ button: 0, ...down, preventDefault() {}, stopPropagation() {} }, { ...box, cx: about.x, cy: about.y });
    };
    const onUp = upEvent => {
      cleanup();
      if (!turning && upEvent.type !== 'pointercancel') setPivot({ x: downPoint.x, y: downPoint.y });
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [selectionBox, pivot, startSelectionRotate]);

  // ── The Reflect tool ─────────────────────────────────────────────────────
  // One click sets a point on the mirror line and a drag turns the line about it
  // (Shift snaps to 0, 45 and 90 degrees). A click with no drag is a vertical line.
  // On release a small popover offers the three things reflecting can do; nothing
  // changes until one is picked, and Escape cancels.
  const [reflectDrag, setReflectDrag] = useState(null);
  const [reflectPending, setReflectPending] = useState(null);
  const reflectPendingRef = useRef(null);
  reflectPendingRef.current = reflectPending;
  const startReflectGesture = useCallback(event => {
    if (event.button !== 0 || !svgRef.current) return;
    event.preventDefault();
    if (!selectionBox) {
      showNote('Select a strip first, then click and drag to set the mirror line');
      return;
    }
    const ids = selectionBox.ids;
    const down = { clientX: event.clientX, clientY: event.clientY };
    const start = svgPt(svgRef.current, event.clientX, event.clientY);
    const lineAt = (moveEvent, point) => {
      const moved = Math.hypot(moveEvent.clientX - down.clientX, moveEvent.clientY - down.clientY) >= 4;
      return reflectLineFromDrag(start, moved ? point : start, { shift: moveEvent.shiftKey, minDrag: 0 });
    };
    let line = reflectLineFromDrag(start, start);
    setReflectPending(null);
    setReflectDrag(line);
    const onMove = moveEvent => {
      line = lineAt(moveEvent, svgPt(svgRef.current, moveEvent.clientX, moveEvent.clientY));
      setReflectDrag(line);
    };
    const onUp = upEvent => {
      cleanup();
      line = lineAt(upEvent, svgPt(svgRef.current, upEvent.clientX, upEvent.clientY));
      setReflectDrag(null);
      setReflectPending({ line, ids, at: { x: upEvent.clientX, y: upEvent.clientY } });
    };
    const cancel = () => { cleanup(); setReflectDrag(null); };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cancel);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cancel);
  }, [selectionBox, showNote]);
  // The line belongs to the strips and the tool it was set for.
  useEffect(() => { setReflectPending(null); setReflectDrag(null); }, [selectionKey, tool]);
  const cancelReflect = useCallback(() => setReflectPending(null), []);
  const applyReflect = useCallback(mode => {
    const pending = reflectPendingRef.current;
    if (!pending) return;
    setReflectPending(null);
    const made = stripsApi.reflectStrips(pending.ids, pending.line, mode);
    if (!made) { showNote('Nothing could be reflected. Hidden and locked strips stay where they are.'); return; }
    const count = made.ids.length;
    const noun = count === 1 ? 'strip' : 'strips';
    if (mode === 'flip') showNote(`Flipped ${count === 1 ? made.names[0] : `${count} ${noun}`}. Same outputs, LED order unchanged.`, { undo: true });
    else if (mode === 'twin') showNote(`Added ${count === 1 ? 'a twin' : `${count} twins`} on the same output. ${count === 1 ? 'It adds' : 'They add'} no LEDs.`, { undo: true });
    else showNote(`Added ${count === 1 ? made.names[0] : `${count} new ${noun}`} with their own LEDs.`, { undo: true });
  }, [stripsApi, showNote]);

  // ── Double-click on a strip ──────────────────────────────────────────────
  // A small box where the pointer is: show the same light on the other side of the
  // piece (two strips wired to one output), or go to the strip's settings.
  const [stripPop, setStripPop] = useState(null);
  const closeStripPop = useCallback(() => setStripPop(null), []);
  const openStripPop = useCallback((event, strip) => {
    if (mode !== 'draw' || drawMode || (tool !== 'select' && tool !== 'direct') || spaceRef.current) return;
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    const all = stripsRef.current;
    const source = all.find(item => item.id === (strip.twinOf || strip.id));
    if (!source) return;
    const board = parsedVb(viewBox);
    const sides = ['across', 'down'].map(side => {
      const { at } = middleLine(all, source.id, side, board);
      return { id: side, line: middleLineAsReflect(at, side), reason: otherSideReason(source, at, side) };
    });
    setStripPop({ id: source.id, name: source.name, side: otherSideOf(all, source.id), sides, at: { x: event.clientX, y: event.clientY } });
  }, [mode, drawMode, tool, viewBox]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setStripPop(null); }, [tool, mode]);
  const chooseStripPop = useCallback(choice => {
    if (!stripPop) return;
    setStripPop(null);
    if (choice === 'settings') {
      window.dispatchEvent(new CustomEvent('lw:strip-settings', { detail: { stripId: stripPop.id } }));
      return;
    }
    const error = stripsApi.setOtherSide(stripPop.id, choice);
    if (error) showNote(error);
    else if (choice === 'off') showNote(`${stripPop.name} shows on one side again.`, { undo: true });
    else showNote(`${stripPop.name} now shows on both sides. Same light, same output.`, { undo: true });
  }, [stripPop, stripsApi, showNote]);

  // The Scissors tool: a click on a strip cuts it in two at the LED gap nearest
  // the click. The halves stay chained on the same output and the LEDs are all
  // still there (it is the Divide control with owner-picked counts).
  const cutStripAtPoint = useCallback((strip, point) => {
    const pixels = strip?.pixels || [];
    if (pixels.length < 2) return false;
    let gap = 0; let best = Infinity;
    for (let index = 0; index < pixels.length - 1; index += 1) {
      const distance = Math.hypot(point.x - (pixels[index].x + pixels[index + 1].x) / 2, point.y - (pixels[index].y + pixels[index + 1].y) / 2);
      if (distance < best) { best = distance; gap = index; }
    }
    const made = divideStripIntoSections(strip.id, [gap + 1, pixels.length - gap - 1], { cut: true });
    if (made) showNote(`Cut ${strip.name || 'strip'} into two strips`, { undo: true });
    else showNote(`${strip.name || 'This strip'} cannot be cut here`);
    return Boolean(made);
  }, [divideStripIntoSections, showNote]);

  // With exactly one strip chosen, each end gets a handle. Dragging one trims
  // the strip along its path or extends it along its last direction; the LED
  // count stays and the lights are spaced evenly over the new length. The
  // whole drag is one undo step.
  const stripEndHandles = useMemo(() => {
    if (mode !== 'draw' || drawMode || (tool !== 'select' && tool !== 'direct')) return null;
    const chosen = movableSelection(strips, selectedStripIds, { hidden, locked: lockedStripIds });
    if (chosen.length !== 1) return null;
    const strip = chosen[0];
    if (!strip || strip.closed || strip.isClosed) return null;
    const ends = stripEnds(strip.pathData);
    if (!ends) return null;
    const ox = strip.x || 0; const oy = strip.y || 0;
    return { id: strip.id, start: { x: ends.start.x + ox, y: ends.start.y + oy }, end: { x: ends.end.x + ox, y: ends.end.y + oy } };
  }, [mode, drawMode, tool, strips, selectedStripIds, hidden, lockedStripIds]);

  const startStripEndDrag = useCallback((event, stripId, which) => {
    if (event.button !== 0 || !svgRef.current || spaceRef.current || (tool !== 'select' && tool !== 'direct')) return;
    const from = stripsRef.current.find(item => item.id === stripId);
    if (!from || !stripEnds(from.pathData)) return;
    event.preventDefault();
    event.stopPropagation();
    const ox = from.x || 0; const oy = from.y || 0;
    const floor = minTrimLength(from.pixelCount, pxPerMm);
    const startLength = stripEnds(from.pathData).length;
    let pushed = false;
    setMovingStripIds([from.id]);
    stripDragSuppressClickRef.current = true;
    const apply = (clientX, clientY) => {
      const point = svgPt(svgRef.current, clientX, clientY);
      const delta = endDragDelta(from.pathData, which, { x: point.x - ox, y: point.y - oy });
      const moved = moveStripEnd(from.pathData, which, delta, Math.min(floor, startLength));
      if (!moved) return;
      setEndDrag({ id: from.id, which, length: formatStripLength(moved.length, pxPerMm), pointer: point });
      if (Math.abs(moved.length - startLength) < 1e-6 && !pushed) return;
      if (!pushed) { pushLayoutHistory(); pushed = true; }
      const next = { ...from, pathData: moved.pathData, svgLength: moved.length };
      next.pixels = sampleStripPixels(moved.pathData, from.pixelCount, from.reversed, ox, oy);
      const all = stripsRef.current.map(item => (item.id === from.id ? next : item));
      stripsRef.current = all;
      setStrips(all);
    };
    const onMove = moveEvent => apply(moveEvent.clientX, moveEvent.clientY);
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      setEndDrag(null);
      setMovingStripIds([]);
      setTimeout(() => { stripDragSuppressClickRef.current = false; }, 0);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, [tool, pxPerMm, pushLayoutHistory, setStrips]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Per-layer artwork opacity ──────────────────────────────────────────────
  useEffect(() => {
    const bg = artworkRef.current;
    if (!bg) return;

    // Collect every layer ID that should be "active" (highlighted)
    const activeIds = new Set();
    if (hoveredLayerId) activeIds.add(hoveredLayerId);
    if (selLayerId)     activeIds.add(selLayerId);
    if (selStripId) {
      const s = strips.find(st => st.id === selStripId);
      if (s) activeIds.add(stripSourceKey(s));
    }
    pathSel.forEach(p => { if (p.layerId) activeIds.add(p.layerId); });

    const hasFixed = selLayerId || selStripId || pathSel.length > 0;
    const dimOpacity = (hoveredLayerId && !hasFixed) ? '0.22' : '0.06';

    if (activeIds.size === 0) {
      bg.style.opacity = '0.5';
      layers.forEach(l => {
        const el = bg.querySelector('#' + CSS.escape(l.layerId));
        if (el) el.style.opacity = '';
      });
    } else {
      bg.style.opacity = '1';
      layers.forEach(l => {
        const el = bg.querySelector('#' + CSS.escape(l.layerId));
        if (!el) return;
        el.style.opacity = activeIds.has(l.layerId) ? '0.9' : dimOpacity;
      });
    }
  }, [hoveredLayerId, selection, strips, layers, artworkHTML]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Draw tool ──────────────────────────────────────────────────────────────
  const finishDraw = useCallback((pts) => {
    if (pts.length < 2) return;
    const pathData = pointsToPathData(pts);
    const tempPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    tempPath.setAttribute('d', pathData);
    const svgLength = tempPath.getTotalLength ? tempPath.getTotalLength() : 0;
    // Density is the fixed physical fact of the strip: the drawn length
    // dictates the count (length(m) × density(LEDs/m)); the naming panel then
    // allows ± nudges for cut-strip fine-tuning.
    const scale = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 3.7795;
    const autoCount = Math.max(1, Math.round((svgLength / scale) * density / 1000));
    if (directDrawRef.current) {
      directDrawRef.current({ pathData, svgLength });
      return;
    }
    const defaultName = `Strip ${strips.length + 1}`;
    setPendingDraw({ pathData, svgLength });
    setPendingDrawName(defaultName);
    setPendingDrawCount(autoCount);
    setTimeout(() => pendingDrawNameRef.current?.select(), 50);
  }, [strips.length, pxPerMm, density]);

  // Single terminator for every finish affordance (double-click, Enter, the
  // Finish path button) so they all yield IDENTICAL geometry from the same
  // clicks. A double-click's own first click has already appended a waypoint
  // on top of the previous one — drop that trailing near-duplicate (within
  // ~8 screen px at the current zoom) before building the path. Returns true
  // when a path was actually finished.
  const completeDraw = useCallback((pts = waypoints) => {
    let cleaned = pts;
    if (cleaned.length >= 2) {
      const a = cleaned[cleaned.length - 2];
      const b = cleaned[cleaned.length - 1];
      let tol = 1; // SVG units — floor for exact/near-exact duplicates
      const svg = svgRef.current;
      if (svg) {
        const rect = svg.getBoundingClientRect();
        const vb = parsedVb(viewBox);
        if (rect.width > 0) tol = Math.max(tol, (vb.w / zoom / rect.width) * 8);
      }
      if (Math.hypot(b.x - a.x, b.y - a.y) <= tol) cleaned = cleaned.slice(0, -1);
    }
    if (cleaned.length < 2) return false;
    setDrawMode(false);
    setWaypoints([]);
    setGhostPt(null);
    finishDraw(cleaned);
    return true;
  }, [waypoints, viewBox, zoom, finishDraw]); // eslint-disable-line react-hooks/exhaustive-deps

  const confirmDraw = useCallback(() => {
    if (!pendingDraw) return;
    const { pathData, svgLength } = pendingDraw;
    const count = Math.max(1, pendingDrawCount);
    const name = pendingDrawName.trim() || `Strip ${strips.length + 1}`;
    const color = nextColor();
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', pathData);
    const pixels = libSamplePath(pathEl, count);
    const newStrip = {
      id: nextStripId(strips),
      // Freehand strip: no artwork source. svgLength rides along so the
      // physical Size readout and resize-recount work without re-measuring.
      sourceLayerId: null, sourcePathId: null,
      name,
      pathData, svgLength, closed: isClosedPathData(pathData), pixelCount: count, pixels, color,
      x: 0, y: 0,
      emit: 'dir', angle: 0, reversed: false,
      speed: 1.0, brightness: 1.0, hueShift: 0, patternId: null,
    };
    const newStrips = [...strips, newStrip];
    pushLayoutHistory();
    setStrips(newStrips);
    selectStrip(newStrip.id);
    setPendingDraw(null);
    scrollToStrip(newStrip.id);
  }, [pendingDraw, pendingDrawCount, pendingDrawName, strips, layers, editCounts, hidden, svgText, viewBox, density, pushLayoutHistory, selectStrip]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancelDraw = () => { setPendingDraw(null); };

  // ── Keyboard shortcuts ─────────────────────────────────────────────────────
  // The canvas follows Illustrator: V Selection, H Hand, Z Zoom, P pen, Space
  // for a Hand while held, Cmd +/- and 1 and 0 and F and Shift+F to move the
  // camera, Cmd+A/C/V/D on strips, Cmd+3 to hide. The register that the
  // shortcuts sheet and the tooltips read is src/lib/shortcuts.js.

  // The Timeline plays on Space while it is engaged or has focus. Space must
  // never both play it and arm the Hand, so in that case the canvas keeps out.
  const timelineOwnsSpace = () => {
    const timeline = document.querySelector('[data-testid="timeline"]');
    return Boolean(timeline && (timeline.dataset.engaged === 'true' || timeline.contains(document.activeElement)));
  };
  const selectedStripList = () => {
    const ids = new Set(selectedStripIds);
    return stripsRef.current.filter(strip => ids.has(strip.id));
  };
  const copySelectedStrips = () => {
    const chosen = selectedStripList();
    if (!chosen.length) return false;
    clipboardRef.current = { strips: chosen.map(strip => ({ ...strip })), pastes: 0 };
    return true;
  };
  const addCopies = (sources, offset) => {
    if (!sources.length) return;
    const copies = cloneStripsForCopy(stripsRef.current, sources, {
      dx: offset, dy: offset, nextId: nextStripId, translate: translateStripFromStart,
    });
    const next = [...stripsRef.current, ...copies];
    pushLayoutHistory();
    stripsRef.current = next;
    setStrips(next);
    selectStrips(copies.map(copy => copy.id));
    scrollToStrip(copies[0].id);
  };
  const pasteStrips = () => {
    const board = clipboardRef.current;
    if (!board.strips.length) return false;
    board.pastes += 1;
    addCopies(board.strips, PASTE_STEP * board.pastes);
    return true;
  };
  const nudgeSelected = (dx, dy) => {
    const ids = new Set(selectedStripIds);
    if (!ids.size) return false;
    const now = Date.now();
    // Keys pressed one after another make a single undo step.
    if (now - nudgeAtRef.current > NUDGE_MERGE_MS) pushLayoutHistory();
    nudgeAtRef.current = now;
    const next = stripsRef.current.map(strip => (ids.has(strip.id) ? translateStripFromStart(strip, dx, dy) : strip));
    stripsRef.current = next;
    setStrips(next);
    return true;
  };
  // Delete with a way back: the note offers Undo for a few seconds.
  // `ids` (strips only) lets the note name the twins that go with them.
  const deleteWithNote = (names, remove, noun = 'strip', ids = null) => {
    const twins = ids ? withTwinIds(stripsRef.current, ids).twins : [];
    remove();
    let text = deletedNote(names, noun);
    if (text && twins.length) {
      const list = twins.map(twin => twin.name || twin.id).join(', ');
      text = names.filter(Boolean).length === 1
        ? `${text} and its ${twins.length === 1 ? 'twin' : 'twins'}, ${list}`
        : `${text} and ${twins.length} ${twins.length === 1 ? 'twin' : 'twins'}, ${list}`;
    }
    if (text) showNote(text, { undo: true });
  };
  const penTool = () => {
    setToolState('select');
    setDrawMode(on => !on); setWaypoints([]); setGhostPt(null);
  };
  const togglePanels = () => setPanelsHidden(current => (current ? null : 'all'));
  const showEverything = () => setHidden({});
  const toggleSmartGuides = () => setSmartGuides(!smartGuidesRef.current);

  const keyHandlerRef = useRef(null);
  keyHandlerRef.current = {
    down(e) {
      const key = e.key;
      const lower = typeof key === 'string' && key.length === 1 ? key.toLowerCase() : key;
      const mod = hasMod(e);
      if (key === 'Alt') setAltHeld(true);
      // A bare Cmd/Ctrl lends the Selection tool; any other key cancels it.
      if (key === 'Meta' || key === 'Control') {
        if (!e.repeat) { cmdArmedRef.current = true; setCmdSwitch(true); }
      } else if (cmdArmedRef.current && key !== 'Shift' && key !== 'Alt') {
        cmdArmedRef.current = false;
        setCmdSwitch(false);
      }

      // Fit is a viewport command, so it remains available while editing a field
      // and must win over the browser's own page-zoom reset (Cmd+0, Cmd+Alt+0).
      if (mod && (key === '0' || e.code === 'Digit0')) {
        e.preventDefault();
        fitAllGlide();
        return;
      }
      const isTextEditingTarget = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)
        || e.target.isContentEditable;
      const onViewport = e.target === vpRef.current;
      const isInteractiveTarget = isTextEditingTarget
        || Boolean(e.target.closest?.('button, a, [role="button"], [tabindex]'));
      if (e.code === 'Space') {
        if (isInteractiveTarget && !onViewport) return;
        if (timelineOwnsSpace()) return;
        spaceRef.current = true;
        setSpaceHeld(true);
        e.preventDefault();
        return;
      }
      const dialogOpen = Boolean(document.querySelector('[role="dialog"]'));
      const deletes = key === 'Backspace' || key === 'Delete';
      // A layer selection also selects its strips. Navigating or removing a
      // row must never move or delete those strips via this window listener.
      const arrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key);
      if ((arrow || deletes) && (e.defaultPrevented || e.target.closest?.('[role="tree"], [role="grid"]'))) return;
      // The overlay being worked on goes first, also right after its sliders were used.
      const onOverlaySlider = e.target.type === 'range' && Boolean(e.target.closest?.('.ovb'));
      if (deletes && !drawMode && !dialogOpen && !e.defaultPrevented && !e.repeat
        && (onOverlaySlider || !(isTextEditingTarget || isTypingTarget(e.target)))) {
        const name = removeSelectedOverlay();
        if (name) { e.preventDefault(); showNote(`Deleted ${name}.`, { undo: true }); return; }
      }
      if (isTextEditingTarget || isTypingTarget(e.target)) return;

      // Draw mode: backspace removes last waypoint
      if (drawMode && key === 'Backspace') {
        e.preventDefault();
        setWaypoints(prev => prev.slice(0, -1));
        return;
      }

      // Draw mode: Enter finishes the path (≥2 points) — same terminator as
      // double-click / the Finish path button. Never fires while the naming
      // panel's input is focused (input targets bail out above), and once the
      // panel is open drawMode is already false.
      if (drawMode && key === 'Enter') {
        e.preventDefault();
        if (waypoints.length >= 2) completeDraw();
        return;
      }

      // Escape steps back one level: a tool, then the pen, then the selection.
      if (key === 'Escape') {
        if (stripPop) { setStripPop(null); return; }
        if (reflectPending) { setReflectPending(null); return; }
        if (tool !== 'select') setToolState('select');
        else if (drawMode) { cancelActiveTool(); }
        else if (pendingDraw) { cancelDraw(); }
        else if (!cancelSvgWire()) { clearLayoutSelection(); }
        return;
      }

      const aroundCanvas = !e.target.closest?.('.side, .tl, [role="menu"], [role="listbox"]');
      if (mod) {
        const history = editorHistoryAction(e, 'layout');
        if (history) {
          e.preventDefault();
          if (history === 'undo') doUndo();
          else doRedo();
          return;
        }
        if (dialogOpen) return;
        // Zoom in and out by Illustrator's steps, keeping the browser's own page zoom out of it.
        if (key === '=' || key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') { e.preventDefault(); zoomStep(1); return; }
        if (key === '-' || key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') { e.preventDefault(); zoomStep(-1); return; }
        // Cmd/Ctrl with a number, D, U or Shift+A belong to the browser (tabs,
        // bookmarks, page source, tab search), and Tab moves focus. Those
        // views live in the View menu on the zoom percentage instead.
        if (!aroundCanvas || e.altKey) return;
        if (lower === 'a') {
          e.preventDefault();
          if (e.shiftKey) return;
          selectStrips(stripsRef.current.filter(strip => !hidden[strip.id]).map(strip => strip.id));
          return;
        }
        const hasTextSelection = Boolean(window.getSelection?.()?.toString());
        if (lower === 'c' && !hasTextSelection) {
          if (copySelectedStrips()) e.preventDefault();
          return;
        }
        if (lower === 'v' && !hasTextSelection) {
          if (pasteStrips()) e.preventDefault();
          return;
        }
        // Duplicate, Cmd/Ctrl+D: only in the installed app's own window. In a
        // browser tab the key stays the browser's bookmark (lib/shortcuts.js).
        if (lower === 'd' && !e.shiftKey && isInstalledApp()) {
          e.preventDefault();
          const chosen = selectedStripList();
          if (chosen.length) addCopies(chosen, PASTE_STEP);
          return;
        }
        return;
      }

      // Arrow keys nudge every selected strip one pixel (Shift = ×10) — Draw only
      // (canvas behavior matrix, docs/layout-redesign-plan.md step 11).
      if (mode === 'draw' && selectedStripIds.length && arrow) {
        const step = e.shiftKey ? 10 : 1;
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
        if (nudgeSelected(dx, dy)) { e.preventDefault(); return; }
      }

      // Delete/Backspace is mode-specific (canvas behavior matrix, step 11):
      // Wire deletes the selected cut (or does nothing); Size does nothing;
      // Draw deletes the selected path/strip/layer.
      if (deletes) {
        e.preventDefault();
        if (e.repeat) return; // a held key deletes one thing, not what was under it as well
        if (mode === 'wire') {
          if (selectedWireCut) deleteSelectedWireCut();
          return;
        }
        if (mode !== 'draw') return;   // Size: nothing to delete on canvas
        if (pathSel.length > 0) {
          deleteWithNote(pathSel.length === 1 ? [pathSel[0].name || 'path'] : pathSel.map(path => path.name || 'path'), deleteSelectedVectorPaths, 'path');
        } else if (selectedStripIds.length > 1) {
          deleteWithNote(selectedStripList().map(strip => strip.name), removeSelectedStrips, 'strip', selectedStripIds);
        } else if (selStripId) {
          // Deleting a whole-layer-backed strip deletes its source layer (and
          // with it the strip); any other strip is just removed.
          const selStrip = strips.find(s => s.id === selStripId);
          const sourceLayer = selStrip && layers.some(layer => layer.layerId === stripSourceKey(selStrip))
            ? stripSourceKey(selStrip) : null;
          deleteWithNote([selStrip?.name || 'strip'], () => (sourceLayer ? deleteLayer(sourceLayer) : removeStrip(selStripId)), 'strip', [selStripId]);
        } else if (selLayerId) {
          deleteWithNote([layers.find(layer => layer.layerId === selLayerId)?.name || 'layer'], () => deleteLayer(selLayerId));
        }
        return;
      }

      if (e.altKey || dialogOpen) return;
      // Tools and the camera.
      switch (lower) {
        case '1': setMode('draw'); return;
        case 'v': setToolState('select'); cancelActiveTool(); return;
        case 'a': setTool('direct'); cancelActiveTool(); return;
        case 'c': setTool('scissors'); cancelActiveTool(); return;
        case 'r': setTool('rotate'); cancelActiveTool(); return;
        case 'o': setTool('reflect'); cancelActiveTool(); return;
        case 'h': setTool('hand'); return;
        case 'z': setTool('zoom'); return;
        case 'p': penTool(); return;
        case 'f': if (!e.shiftKey) fitAllGlide(); return;
        default: break;
      }

      // Draw-mode-only editing shortcuts (matrix: g/m/a/d gated to Draw; the
      // draw-tool keys d/s only mean anything while drawing).
      if (mode !== 'draw') return;
      switch (lower) {
        case 's': setDrawMode(false); setWaypoints([]); setGhostPt(null); break;
        case 'd': penTool(); break;
        case 'x':
          e.preventDefault();
          if (selectedStripIds.length > 1) deleteWithNote(selectedStripList().map(strip => strip.name), removeSelectedStrips, 'strip', selectedStripIds);
          else if (selStripId) deleteWithNote([strips.find(strip => strip.id === selStripId)?.name || 'strip'], () => removeStrip(selStripId), 'strip', [selStripId]);
          else if (pathSel.length > 0) deleteWithNote(pathSel.map(path => path.name || 'path'), deleteSelectedVectorPaths, 'path');
          else if (selLayerId) deleteWithNote([layers.find(layer => layer.layerId === selLayerId)?.name || 'layer'], () => deleteLayer(selLayerId));
          break;
        case 'g':
          if (selectedStripIds.length > 1) groupSelectedStrips();
          else if (pathSel.length > 1) createLayerGroup();
          break;
        case 'm':
          if (selectedStripIds.length > 1) mergeSelectedStrips();
          break;
        default: break;
      }
    },
    up(e) {
      if (e.key === 'Alt') setAltHeld(false);
      if (e.key === 'Meta' || e.key === 'Control') { cmdArmedRef.current = false; setCmdSwitch(false); }
      if (e.code === 'Space') {
        spaceRef.current = false;
        setSpaceHeld(false);
        setIsPanning(false);
        isPanningRef.current = false;
      }
    },
    blur() {
      setAltHeld(false);
      cmdArmedRef.current = false;
      setCmdSwitch(false);
      if (spaceRef.current) {
        spaceRef.current = false;
        setSpaceHeld(false);
        setIsPanning(false);
        isPanningRef.current = false;
      }
    },
  };
  useEffect(() => {
    const down = e => keyHandlerRef.current.down(e);
    const up = e => keyHandlerRef.current.up(e);
    const blur = () => keyHandlerRef.current.blur();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  // The Layers panel's "show me" sends `lw:reveal` with a strip or layer ref.
  // If that strip is out of view, the canvas glides to bring it in at the zoom
  // it already has.
  useEffect(() => {
    const onReveal = event => {
      const ref = event.detail?.ref;
      if (typeof ref !== 'string') return;
      const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
      const targets = kind === 'strip'
        ? stripsRef.current.filter(strip => strip.id === id)
        : kind === 'layer' ? stripsRef.current.filter(strip => stripSourceKey(strip) === id) : [];
      const points = targets.flatMap(strip => strip.pixels || []);
      if (!points.length) return;
      const xs = points.map(point => point.x);
      const ys = points.map(point => point.y);
      const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
      const current = viewRef.current;
      const vb = parsedVb(viewBoxRef.current);
      const visible = layoutViewBox(viewBoxRef.current, current);
      const inside = box.minX >= visible.x && box.maxX <= visible.x + visible.width
        && box.minY >= visible.y && box.maxY <= visible.y + visible.height;
      if (inside) return;
      glideTo({
        zoom: current.zoom,
        panX: (box.minX + box.maxX) / 2 - (vb.x + vb.w / 2),
        panY: (box.minY + box.maxY) / 2 - (vb.y + vb.h / 2),
      });
    };
    window.addEventListener('lw:reveal', onReveal);
    return () => window.removeEventListener('lw:reveal', onReveal);
  }, [glideTo, stripsRef]);

  // ── Memoised visualisation data ────────────────────────────────────────────
  const isEditingGesture = movingStripIds.length > 0 || !!rubberBand;
  // The preview plays on the hardware; a twin is painted from its source afterwards.
  const hardware = useMemo(() => physicalStrips(strips), [strips]);
  const previewSegments = useMemo(() => layoutPreviewSegments({
    strips: hardware, patchBoard, wiring, compiledWiring, sectionTargets, hidden, paletteForPattern: previewPalette,
  }), [hardware, patchBoard, wiring, compiledWiring, sectionTargets, hidden]);
  // A side compiles to one card zone that runs through its strips in order,
  // so its preview segment already spans them. When the sides mirror, only
  // side 1 has a segment; its colours are copied onto the other sides below.
  // The grouping being looked at decides how the preview plays: each folder is
  // one line through its strips, in folder order.
  const { projectId, projectLoading, projectLifecycle } = useProject();
  const [groupingState] = useGroupings(projectId, hardware);
  // A swatch the Swatches panel is only trying (the pointer rests on it) plays here in place of the real look.
  // It is never written: not to the project, not to history.
  const triedSwatch = useSyncExternalStore(subscribeSwatchTrial, getSwatchTrial, getSwatchTrial);
  const renderSegments = useMemo(
    () => layoutRenderSegments(previewSegments, resolvedActiveGrouping(withSwatchTrial(groupingState, triedSwatch)), { paletteForPattern: previewPalette }),
    [previewSegments, groupingState, triedSwatch],
  );
  const frameStrips = useMemo(() => layoutFrameStrips(renderSegments, hardware, hidden), [renderSegments, hardware, hidden]);
  const perStripPalettes = useMemo(() => layoutPerStripPalettes(frameStrips), [frameStrips]);
  const paletteNorm = useMemo(() => normalizePalette(palette), [palette]);
  const gammaLUT = useMemo(() => buildGammaLut(gammaEnabled, gammaValue), [gammaEnabled, gammaValue]);

  const frameInputs = useMemo(() => layoutFrameInputs({
    strips: hardware, frameStrips, renderSegments, perStripPalettes, paletteNorm, gammaLUT, symmetry, mirrorSides, hidden,
    pattern: { activePatternId, patternParams, bpm, masterSpeed, masterBrightness, masterSaturation, masterHueShift, symSettings },
  }), [hardware, frameStrips, renderSegments, perStripPalettes, paletteNorm, gammaLUT,
    symmetry, mirrorSides, hidden, activePatternId, patternParams, bpm,
    masterSpeed, masterBrightness, masterSaturation, masterHueShift, symSettings]);
  // The Timeline draws the same preview for any arrangement it names (and, for a
  // pattern Moment, any pattern): the inputs for a RESOLVED grouping (or null).
  // A saved look (a Timeline Moment) plays its own patterns per section: the
  // patch board and section targets it would leave behind, previewed as is.
  const buildFrameInputsFor = useCallback((resolved, { patternId, savedLook = null } = {}) => {
    let base = previewSegments;
    if (savedLook) {
      try {
        const board = applySavedLookToPatchBoard({ patchBoard, strips: hardware, savedLook });
        const targets = deriveSectionTargets({ strips: hardware, patchBoard: board, wiring, compiledWiring, symmetry, sidesMirrored, defaultLook: savedLook.defaultLook });
        base = layoutPreviewSegments({ strips: hardware, patchBoard: board, wiring, compiledWiring, sectionTargets: targets, hidden, paletteForPattern: previewPalette });
      } catch { base = previewSegments; }
    }
    const segments = layoutRenderSegments(base, resolved, { paletteForPattern: previewPalette });
    const frameStripsFor = layoutFrameStrips(segments, hardware, hidden);
    return layoutFrameInputs({
      strips: hardware, frameStrips: frameStripsFor, renderSegments: segments, perStripPalettes: layoutPerStripPalettes(frameStripsFor),
      paletteNorm, gammaLUT, symmetry, mirrorSides, hidden,
      pattern: { activePatternId: patternId || activePatternId, patternParams, bpm, masterSpeed, masterBrightness, masterSaturation, masterHueShift, symSettings },
    });
  }, [previewSegments, patchBoard, wiring, compiledWiring, sidesMirrored, hardware, hidden, paletteNorm, gammaLUT, symmetry, mirrorSides, activePatternId, patternParams, bpm,
    masterSpeed, masterBrightness, masterSaturation, masterHueShift, symSettings]);
  const { store: layoutFrameStore, error: layoutPreviewError, retry: retryLayoutPreview } = usePlayingLayoutFrame(
    projectLoading ? null : frameInputs, { playing: previewPlaying, lit: showLight, covered: timelineCoversCanvas,
      projectId, projectGeneration: projectLifecycle.generation },
  );

  const stripSamples = useMemo(() => {
    if (!showLight || isEditingGesture || glowMode === 'dots') return {};
    return Object.fromEntries(strips.map(s => [
      s.id,
      offsetSamplePoints(sampleForViz(s.pathData, s.pixelCount), s.x || 0, s.y || 0),
    ]));
  }, [strips, showLight, isEditingGesture, glowMode]);

  const stripArrows = useMemo(() => {
    if (isEditingGesture) return {};
    return Object.fromEntries(strips.map(s => [s.id, offsetArrow(calcArrow(s.pathData, s.reversed ?? false), s.x || 0, s.y || 0)]));
  }, [strips, isEditingGesture]);

  const wirePathCanvasSegments = useMemo(() => {
    const stripsById = new Map(strips.map(strip => [strip.id, strip]));
    const rowOrder = new Map(compiledWiring.runs.map((run, order) => [run.id, order]));
    const segmentRuns = wiring.runs.filter(run => run.type === 'strip').map(run => ({ run, order: rowOrder.get(run.id), linked: rowOrder.has(run.id) }));
    const patchCountsByStrip = segmentRuns.reduce((counts, { run }) => {
      const stripId = run.source.stripId;
      counts.set(stripId, (counts.get(stripId) || 0) + 1);
      return counts;
    }, new Map());

    const segments = [];
    segmentRuns.forEach(({ run, order, linked }) => {
      const stripId = run.source.stripId;
      if (hidden[stripId]) return;
      const strip = stripsById.get(stripId);
      if (!strip?.pixels?.length) return;
      const start = Number(run.source.from);
      const end = Number(run.source.to);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return;
      const min = Math.min(start, end);
      const max = Math.max(start, end);
      const sampledPoints = strip.pixels
        .filter((point, index) => index >= min && index <= max)
        .map(point => ({ x: point.x, y: point.y }));
      if (!sampledPoints.length) return;
      const points = start > end ? [...sampledPoints].reverse() : sampledPoints;
      const renderPoints = points.length === 1 ? [points[0], points[0]] : points;
      const isFullStrip = min === 0 && max === strip.pixels.length - 1;
      segments.push({
        id: run.id,
        patchId: run.id,
        stripId,
        color: strip.color || 'var(--accent)',
        order,
        linked,
        showWhenIdle: (patchCountsByStrip.get(stripId) || 0) > 1 || !isFullStrip,
        points: renderPoints,
        mid: points[Math.floor(points.length / 2)],
        startPoint: renderPoints[0],
        endPoint: renderPoints[renderPoints.length - 1],
      });
    });
    return segments;
  }, [wiring, compiledWiring, strips, hidden]);

  const visibleWirePathCanvasSegments = useMemo(
    () => wirePathCanvasSegments.filter(segment => segment.showWhenIdle),
    [wirePathCanvasSegments],
  );

  const wireRouteJumps = useMemo(() => {
    const linked = wirePathCanvasSegments
      .filter(segment => segment.linked && Number.isFinite(segment.order))
      .sort((a, b) => a.order - b.order);
    return linked.slice(0, -1).map((segment, index) => ({
      id: `${segment.patchId}-${linked[index + 1].patchId}`,
      from: segment.endPoint,
      to: linked[index + 1].startPoint,
    }));
  }, [wirePathCanvasSegments]);

  const wireCutMarkers = useMemo(() => {
    return strips
      .filter(strip => !hidden[strip.id] && strip.pixels?.length)
      .flatMap(strip => [...new Set([
        ...wiring.runs.filter(run => run.type === 'strip' && run.source.stripId === strip.id && run.source.to < strip.pixels.length - 1).map(run => run.source.to),
        ...(selectedWireCut?.stripId === strip.id ? [selectedWireCut.cutLed] : []),
      ])]
        .map(cutLed => {
          const point = strip.pixels[cutLed];
          if (!point) return null;
          const before = strip.pixels[Math.max(0, cutLed - 1)] || point;
          const after = strip.pixels[Math.min(strip.pixels.length - 1, cutLed + 1)] || point;
          const angle = Math.atan2(after.y - before.y, after.x - before.x) * 180 / Math.PI;
          return {
            id: `${strip.id}-${cutLed}`,
            stripId: strip.id,
            cutLed,
            x: point.x,
            y: point.y,
            angle: Number.isFinite(angle) ? angle : 0,
            color: strip.color || 'var(--accent)',
            selected: selectedWireCut?.stripId === strip.id && selectedWireCut?.cutLed === cutLed,
          };
        })
        .filter(Boolean));
  }, [wiring, strips, hidden, selectedWireCut]);

  // ── Viewport scale for adaptive sizing ─────────────────────────────────────
  const vbScale = useMemo(() => {
    const vb = parsedVb(viewBox);
    return Math.max(vb.w, vb.h) / 600;
  }, [viewBox]);

  // ── Lasso hit-test (runs on global mouseup, uses latest layers/hidden) ──────
  const finishLasso = useCallback((ev) => {
    const rb = rubberBandRef.current;
    rubberBandRef.current = null;
    setRubberBand(null);
    if (!rb || (Math.abs(rb.x2 - rb.x1) < 4 && Math.abs(rb.y2 - rb.y1) < 4)) return;
    const svg = svgRef.current;
    if (!svg) return;
    // Convert viewport-relative lasso corners → client coords → SVG user coords
    const vl = rb.vpLeft ?? 0, vt = rb.vpTop ?? 0;
    const tl = svgPt(svg, Math.min(rb.x1, rb.x2) + vl, Math.min(rb.y1, rb.y2) + vt);
    const br = svgPt(svg, Math.max(rb.x1, rb.x2) + vl, Math.max(rb.y1, rb.y2) + vt);
    // Strips first: what the owner sees and works with. A strip is inside the
    // box when any of its LEDs is. They show as selected rows in the panel.
    const inBox = point => point && point.x >= tl.x && point.x <= br.x && point.y >= tl.y && point.y <= br.y;
    const boxed = stripsRef.current.filter(strip => !hidden[strip.id]
      && (strip.pixels || []).some(pixel => inBox({ x: pixel.x + (strip.x || 0), y: pixel.y + (strip.y || 0) })));
    if (boxed.length > 0) {
      justFinishedLassoRef.current = true;
      const current = ev.shiftKey && selection.kind === 'strip' ? selection.ids : [];
      selectStrips([...current, ...boxed.map(strip => strip.id).filter(id => !current.includes(id))]);
      return;
    }
    const hits = [];
    layers.forEach(l => {
      if (hidden[l.layerId] || !l.pathData) return;
      const targets = l.subPaths?.length > 0
        ? l.subPaths
        : [{ pathId: l.layerId, pathData: l.pathData, name: l.name, svgLength: l.svgLength }];
      targets.forEach(t => {
        if (!hidden[t.pathId] && pathIntersectsRect(t.pathData, tl.x, tl.y, br.x, br.y)) {
          hits.push({ layerId: l.layerId, pathId: t.pathId, pathData: t.pathData,
                      name: l.subPaths?.length > 0 ? `${l.name} · ${t.name}` : l.name,
                      svgLength: t.svgLength });
        }
      });
    });
    if (hits.length > 0) {
      justFinishedLassoRef.current = true;
      // Shift extends an existing path selection; otherwise the hits replace it
      // (path selection clears strip/layer selection in the reducer).
      const current = ev.shiftKey && selection.kind === 'path' ? selection.entries : [];
      selectPaths([...current, ...hits.filter(h => !current.some(p => p.pathId === h.pathId))]);
    }
  }, [layers, hidden, selection, selectPaths, selectStrips]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { lassoFinishRef.current = finishLasso; }, [finishLasso]);

  // ── Draw mode SVG events ───────────────────────────────────────────────────
  const handleSvgMouseDown = (e) => {
    panMovedRef.current = false;
    // A right press is for the context menu. Capturing it would retarget the
    // menu event to the canvas and the strip under the pointer would never hear it.
    if (e.button === 2) return;
    e.currentTarget?.setPointerCapture?.(e.pointerId);
    // The Zoom tool: a click zooms in at the pointer, Alt-click zooms out.
    if (tool === 'zoom' && e.button === 0 && !spaceRef.current) {
      e.preventDefault();
      zoomToolAt(e.clientX, e.clientY, e.altKey);
      return;
    }
    // Scissors: a click on a strip cuts it. Rotate: a click sets the pivot, a drag turns.
    if (tool === 'scissors' && e.button === 0 && !spaceRef.current) {
      e.preventDefault();
      const hit = e.target?.closest?.('[data-strip-path]')?.getAttribute('data-strip-path');
      const strip = hit ? stripsRef.current.find(item => item.id === hit) : null;
      if (strip && mode === 'draw') cutStripAtPoint(strip, svgPt(svgRef.current, e.clientX, e.clientY));
      return;
    }
    if (tool === 'rotate' && e.button === 0 && !spaceRef.current) {
      startRotateToolGesture(e);
      return;
    }
    if (tool === 'reflect' && e.button === 0 && !spaceRef.current) {
      startReflectGesture(e);
      return;
    }
    // Space held, the Hand tool, or the middle button: a drag moves the artwork.
    if (spaceRef.current || tool === 'hand' || e.button === 1) {
      cancelGlide();
      isPanningRef.current = true;
      panMovedRef.current = false;
      setIsPanning(true);
      panAnchorRef.current = { clientX: e.clientX, clientY: e.clientY, panX, panY };
      e.preventDefault();
      return;
    }
    // Start rubber-band lasso when clicking on empty canvas (not on a path
    // element). Lasso is a Draw-mode gesture only (canvas behavior matrix,
    // docs/layout-redesign-plan.md step 11); Size/Wire don't rubber-band.
    if (mode === 'draw' && !drawMode && svgRef.current) {
      const onBackground = e.target === svgRef.current || e.target.tagName === 'svg';
      if (onBackground) {
        // Store viewport-relative coords so position:absolute lasso div tracks correctly
        // (position:fixed breaks when any ancestor has backdrop-filter)
        const vpRect = vpRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const rx = e.clientX - vpRect.left;
        const ry = e.clientY - vpRect.top;
        rubberBandRef.current = { x1: rx, y1: ry, x2: rx, y2: ry, vpLeft: vpRect.left, vpTop: vpRect.top };
        setRubberBand({ ...rubberBandRef.current });
        e.preventDefault();
        // Global listeners so drag continues even outside SVG bounds
        const onWinMove = (ev) => {
          if (!rubberBandRef.current) return;
          const rb = rubberBandRef.current;
          rubberBandRef.current = { ...rb, x2: ev.clientX - rb.vpLeft, y2: ev.clientY - rb.vpTop };
          setRubberBand({ ...rubberBandRef.current });
        };
        const onWinUp = (ev) => {
          window.removeEventListener('pointermove', onWinMove);
          window.removeEventListener('pointerup', onWinUp);
          window.removeEventListener('pointercancel', onWinUp);
          if (ev.type === 'pointercancel') { rubberBandRef.current = null; setRubberBand(null); return; }
          lassoFinishRef.current?.(ev);
        };
        window.addEventListener('pointermove', onWinMove);
        window.addEventListener('pointerup', onWinUp);
        window.addEventListener('pointercancel', onWinUp);
      }
    }
  };

  const handleSvgClick = (e) => {
    if (isPanningRef.current) return;
    // A drag with the Hand, or a press of the Zoom tool, never changes the selection.
    if (panMovedRef.current) { panMovedRef.current = false; return; }
    if ((tool !== 'select' && tool !== 'direct') || spaceRef.current) return;
    if (e.detail > 1) return;
    if (drawMode) {
      const pt = svgPt(svgRef.current, e.clientX, e.clientY);
      setWaypoints(prev => [...prev, pt]);
      return;
    }
    // Don't clear selection if we just finished a lasso drag
    if (justFinishedLassoRef.current) { justFinishedLassoRef.current = false; return; }
    if (e.target === svgRef.current || e.target.tagName === 'svg') {
      clearLayoutSelection();
    }
  };

  const handleSvgDblClick = (e) => {
    if (!drawMode) return;
    e.preventDefault();
    // completeDraw drops the double-click's own duplicate waypoint and opens
    // the naming panel — identical geometry to Enter / the Finish button.
    if (!completeDraw()) {
      // Fewer than 2 usable points: a double-click just leaves draw mode.
      setDrawMode(false);
      setWaypoints([]);
      setGhostPt(null);
    }
  };

  const handleSvgMouseMove = (e) => {
    if (isPanningRef.current && panAnchorRef.current && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const vb = parsedVb(viewBox);
      const vbW = vb.w / zoom;
      const vbH = vb.h / zoom;
      const dx = (e.clientX - panAnchorRef.current.clientX) * (vbW / rect.width);
      const dy = (e.clientY - panAnchorRef.current.clientY) * (vbH / rect.height);
      if (Math.abs(dx) + Math.abs(dy) > 0) panMovedRef.current = true;
      setPanX(panAnchorRef.current.panX - dx);
      setPanY(panAnchorRef.current.panY - dy);
      return;
    }
    if (svgRef.current) {
      const pt = svgPt(svgRef.current, e.clientX, e.clientY);
      setCursorSvgPt(pt);
      if (drawMode) { setGhostPt(pt); return; }
    }
  };

  const handleSvgMouseUp = () => {
    if (isPanningRef.current) {
      isPanningRef.current = false;
      setIsPanning(false);
    }
    // Lasso finish is handled by the global window listener added in handleSvgMouseDown
  };

  const handleSvgMouseLeave = () => {
    setCursorSvgPt(null);
    if (!drawMode) setGhostPt(null);
  };

  const handleContextMenu = (e) => {
    if (drawMode) {
      e.preventDefault();
      setDrawMode(false);
      setWaypoints([]);
      setGhostPt(null);
    }
  };

  // Scrolling zooms at the pointer, which stays fixed under the fingers, with
  // no end either way. Shift+scroll and Alt+scroll move the artwork instead.
  const handleWheel = (e) => {
    e.preventDefault?.();
    if (!svgRef.current) return;
    const intent = wheelIntent(e);
    if (intent.kind === 'zoom') {
      zoomByFactor(wheelZoomFactor(e.deltaY, e.deltaMode), { clientX: e.clientX, clientY: e.clientY });
      return;
    }
    const unit = wheelDeltaScale(e.deltaMode);
    panByClient(intent.dx * unit, intent.dy * unit);
  };

  // Ghost path for draw mode
  const ghostD = useMemo(() => {
    if (!drawMode) return null;
    const pts = ghostPt ? [...waypoints, ghostPt] : waypoints;
    if (pts.length < 1) return null;
    return pointsToPathData(pts.length === 1 ? [pts[0], pts[0]] : pts);
  }, [drawMode, waypoints, ghostPt]);

  // Live physical readout while drawing: path length so far + the LED count
  // it would need at the (fixed) density. Waypoints only — the ghost point is
  // deliberately excluded so the numbers update per click, not per mousemove.
  // Same length source (measured path) as finishDraw.
  const drawStats = useMemo(() => {
    if (!drawMode || waypoints.length < 1) return null;
    if (waypoints.length < 2) return { meters: 0, leds: 0 };
    const len = measurePathLen(pointsToPathData(waypoints));
    const scale = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 3.7795;
    const meters = len / scale / 1000;
    return { meters, leds: Math.max(1, Math.round(meters * density)) };
  }, [drawMode, waypoints, pxPerMm, density]);

  // ── Render-time derived preview flags ──────────────────────────────────────
  const effectiveGlowMode = isEditingGesture ? 'dots' : glowMode;
  const effectiveShowLight = showLight && !isEditingGesture && effectiveGlowMode !== 'dots';
  const glowStdDev = effectiveGlowMode === 'outward' ? 2.8 : effectiveGlowMode === 'inward' ? 0.8 : 1.6;

  return {
    // mode
    mode, setMode, cancelActiveTool,
    // preview
    showLight, setShowLight, toggleShowLight,
    previewPlaying, togglePreviewPlaying,
    showLeds, setShowLeds,
    glowMode, setGlowMode,
    lightMenuOpen, setLightMenuOpen,
    enableLightPreview,
    effectiveGlowMode, effectiveShowLight, glowStdDev,
    // draw
    drawMode, setDrawMode,
    waypoints, setWaypoints,
    ghostPt, setGhostPt,
    pendingDraw, setPendingDraw,
    pendingDrawName, setPendingDrawName,
    pendingDrawCount, setPendingDrawCount,
    pendingDrawNameRef, directDrawRef,
    finishDraw, confirmDraw, cancelDraw, completeDraw,
    drawStats, ghostD,
    selectedPathDecorations,
    // pan/zoom
    zoom, zoomByFactor,
    zoomStep, zoomActual, zoomToSelection, snapshotView, restoreView, fitAllGlide, fitPiece,
    panX, panY,
    isPanning,
    spaceRef, spaceHeld, altHeld,
    resetView,
    // tools, guides, notes, panels
    tool, setTool,
    guides, smartGuides, toggleSmartGuides,
    note, showNote, dismissNote,
    panelsHidden, togglePanels, showEverything,
    computedViewBox, vbScale,
    // lasso
    rubberBand,
    // hover / cursor
    cursorSvgPt,
    hoveredLayerId, setHoveredLayerId,
    hoveredSubPathId, setHoveredSubPathId,
    // strip move
    startStripMove,
    movingStripIds,
    reflectDrag, reflectPending, applyReflect, cancelReflect,
    stripPop, openStripPop, closeStripPop, chooseStripPop,
    selectionBox, rotateDrag, startSelectionRotate, startSelectionScale, scaleDrag, pivot,
    boundingBox, setBoundingBox, showSelection, setShowSelection,
    stripEndHandles, endDrag, startStripEndDrag,
    stripDragSuppressClickRef,
    // svg handlers
    handleSvgMouseDown,
    handleSvgClick,
    handleSvgDblClick,
    handleSvgMouseMove,
    handleSvgMouseUp,
    handleSvgMouseLeave,
    handleContextMenu,
    handleWheel,
    // viz
    isEditingGesture,
    layoutFrameStore, layoutPreviewError, retryLayoutPreview, buildFrameInputsFor,
    stripSamples,
    stripArrows,
    visibleWirePathCanvasSegments,
    wireRouteJumps,
    wireCutMarkers,
  };
}
