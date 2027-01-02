import { takeLitPiece } from '../lib/litPiece.js';
import { BackChevron } from './ui/BackChevron.jsx';
import { readWallView, writeWallView } from '../lib/wallView.js';
import { ARTBOARD_EVENT, readArtboardShown, writeArtboardShown, readWireNumbersShown, writeWireNumbersShown } from '../lib/artboardView.js';
import { LED_PREVIEW_EVENT, LED_PREVIEW_LEVELS, ledPreviewStep, nextLightStep, readLedPreviewLevel, writeLedPreviewLevel } from '../lib/ledPreviewLevel.js';
import { THEME_EVENT, currentShade, currentTheme, setStudioTheme } from './Tweaks.jsx';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { SaveToCardButton } from './topbar/SaveToCardButton.jsx';
import { FollowArtwork } from './layout/hooks/useFollowArtwork.js';
import { PieceStatus } from './topbar/PieceStatus.jsx';
import { cardRewire } from '../lib/cardRewireRule.js';
import { useFollow, usePublishWiringNeedsTest } from '../lib/followState.js';
import './layout/layout-workspace.css';
import { TbIcon } from './layout/shared/InspectorPrimitives.jsx';
import { svgPt, sampleStripPixels, clampLedCount } from '../lib/layoutGeometry.js';
import { planStarterShapes, distributeLedCounts } from '../lib/primitiveStarters.js';
import { visibleRectFromView } from '../lib/primitiveFit.js';
import { LayoutCanvas } from './layout/canvas/LayoutCanvas.jsx';
import { exitPaintLive, usePaintLive } from './layout/canvas/paintLiveStore.js';
import { setAudition, setCompsView } from './layout/comps/compsGridStore.js';
import { selectOverlay } from './layout/layers/overlayStore.js';
import { releaseTimeline } from './layout/timeline/timelineEngagement.js';
import { AddStripTray } from './layout/canvas/AddStripTray.jsx';
import { CanvasToolButtons, PaintLiveToolButton, StageToolButton } from './layout/canvas/CanvasTools.jsx';
import { ToolNames } from './layout/shared/ToolNames.jsx';
import { WireToolButtons } from './layout/wire/WireToolButtons.jsx';
import { WIRING_TOOL_IDS, setWirePref, useWireColorsOn, useWirePrefs, useWireTestOn } from './layout/wire/wireToolsStore.js';
import { ZoomMenu } from './layout/canvas/ZoomMenu.jsx';
import { tip } from '../lib/shortcuts.js';
import { TOUCH_QUERY, useMediaMatch } from '../lib/useMediaMatch.js';
import { useAddStripTool } from './layout/hooks/useAddStripTool.js';
import { LayersPanel, LayersLockIcon } from './layout/layers/LayersPanel.jsx';
import { useSideRail } from './layout/layers/dock/SideRail.jsx';
import { useDockSecondWidth } from './layout/layers/dock/PanelDock.jsx';
import { useSideLeft, useTimelineWide } from '../lib/timelineWide.js';
import { LayoutSides } from './layout/LayoutSides.jsx';
import { SIDE_WIDTH_EVENT } from './layout/layers/dock/workspaces.js';
import { BuildPanel } from './layout/build/BuildPanel.jsx';
import { resolveStack } from '../lib/woodStack.js';
import { TimelineBar } from './layout/timeline/TimelineBar.jsx';
import { MakeShow } from './layout/show/MakeShow.jsx';
import { readArtwork } from '../lib/artworkReading.js';
import { nameFromFile, UNNAMED_PROJECT } from '../lib/nameFromFile.js';
import { ShowArrived, ShowOffer, ShowTrying } from './layout/show/ShowCards.jsx';
import { useMakeShow } from './layout/show/useMakeShow.js';
import './layout/show/show.css';
import { CompsGrid } from './layout/comps/CompsGrid.jsx';
import { useTimelineEngagementState } from './layout/timeline/timelineEngagement.js';
import useCardSoundPump from '../hooks/useCardSoundPump.js';
import { useGroupings } from './layout/hooks/useGroupings.js';
import { selectedOverlayIn, useSelectedOverlay } from './layout/layers/overlayStore.js';
import { activeGrouping } from '../lib/groupings.js';
import { arrangeTints, wiringTints } from './layout/layers/layerTints.js';
import { wiringColourCheckColours, wiringDisplaySource, wiringMarkerColours, wiringMarkerOnArtwork, wiringMarkerWithCut } from '../lib/wiringMarker.js';
import { WireHoverDescription } from './layout/shared/WireHoverDescription.jsx';
import { DrawModePanel } from './layout/modes/DrawModePanel.jsx';
import { SIDE_TAB_STORAGE_KEY, advancedBackLabel, canLeaveDetailsFlow, detailsFlowName, initialSideTab, legacyInspectorDefault, selectionInLayersPanel, shouldRememberSideTab } from '../lib/layoutSideTab.js';
import { WirePlanTools } from './layout/modes/WirePlanTools.jsx';
import { WireBuildSheet } from './layout/wire/WireBuildSheet.jsx';
import { LedMapExport } from './layout/wire/LedMapExport.jsx';
import { InstallerWiringSheetButton } from './layout/wire/InstallerWiringSheet.jsx';
import { InstallerSetupProgress } from './card/InstallerSetupProgress.jsx';
import { openCardFlow } from '../lib/cardFlowEntry.js';
import { useSymmetryRevealRequest } from './layout/canvas/mirrorEcho.js';
import { useLayoutState } from './layout/hooks/useLayoutState.js';
import { useProject } from '../state/ProjectContext.jsx';
import { useCardStatus } from '../hooks/useCardStatus.js';
import { classifyCardChanges, cardStatusAsConfig } from '../lib/cardDeployment.js';
import { cardPixelAllocationNeedsTest } from '../lib/cardPushClient.js';
import { getCardLinkState, subscribeCardLink } from '../lib/cardLink.js';
import {
  createDefaultKaleidoscope,
  deriveReflectionPointIndices,
  nudgeKaleidoscopePoint,
  nudgeKaleidoscopeStart,
  setKaleidoscopePointCount,
} from '../lib/kaleidoscope.js';
import { reflectionEditorPoints, removeReflectionPoint } from '../lib/reflectionEdit.js';
import { useKaleidoscopeCalibration } from './layout/hooks/useKaleidoscopeCalibration.js';
import { estimateWiringFrameTiming } from '../lib/wiringFrameTiming.js';
import { normalizeCardLedType } from '../lib/cardHardwareContract.js';
import { DEFAULT_STANDALONE_LED } from '../lib/standaloneController.js';
import { useLightsDown } from './layout/hooks/useLightsDown.js';
import './layout/lights-down.css';
import { createStudioRouteStore, isLayoutSpecsRoute } from '../lib/studioRoute.js';
import { STRIP_DISCOVERY_ROUTE } from '../lib/cardAction.js';
import { lifecycleLabel } from '../lib/projectLifecycle.js';
import { canSaveLedTotal, takeLedTotal } from '../lib/ledCountHandoff.js';
import { displayStripName } from '../lib/stripLabels.js';
import './layout/layout-polish.css';
import './layout/layout-type.css';
import './layout/canvas/tools-place.css';
import './layout/layout-touch.css';
import './layout/phone-drawer.css';
import { PhoneDrawerTabs } from './layout/PhoneDrawer.jsx';
import { MenuBar } from './layout/menus/MenuBar.jsx';
import { setLayoutMenusActive } from './layout/menus/appMenus.js';
import { LW } from './icons/lwIcons.jsx';
import { layoutMenus, viewMenuItems } from './layout/menus/layoutMenus.js';
import { requestProjectsPanel } from './home/homeEvents.js';
import { OPEN_SHORTCUT_SHEET_EVENT } from './shortcuts/ShortcutSheet.jsx';
import { readLayoutMode, writeLayoutMode } from '../lib/layoutMode.js';
import { TOOLS_PLACE_EVENT, readToolsPlace, toolsDropTarget, writeToolsPlace } from '../lib/toolsPlace.js';

// The film window (File, Make a film). It is for the web app: the card's own copy of Studio leaves it out.
const FilmStudio = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./layout/film/FilmStudio.jsx'));
// Stage, the full-screen performance view. Web app only, as above.
const Stage = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./stage/Stage.jsx').then(module => ({ default: module.Stage })));
// Finds the lights in a film of the piece (File, Map lights with a camera). Web app only, as above.
const CameraMap = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./layout/camera/CameraMap.jsx'));
// Two workshop windows (File, Find a dead light and File, Power sheet). Web app only, as above.
const FaultGuide = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./layout/repair/FaultGuide.jsx'));
const PowerSheet = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./layout/repair/PowerSheet.jsx'));
// Guides a breath, with a Muse headband's colours if there is one (File, Breathe with the piece). Web app only, as above.
const BreatheWindow = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('./breathe/BreatheWindow.jsx'));

// Wiring and Arrange are two modes of the Layers panel. The mode and the wiring
// lock are remembered per project; the switch that picks them lives here, in the
// side column's top row.
const cardWiresNow = () => JSON.stringify([getCardLinkState()?.card?.id, getCardLinkState()?.readiness?.outputs]);
const RULERS_KEY = 'lw_layout_rulers_v1';
const projectKey = projectId => String(projectId || 'default');
const lockKey = projectId => `lw_layout_wiring_locked:${projectKey(projectId)}`;
function readLocked(projectId) {
  try { return window.localStorage.getItem(lockKey(projectId)) === '1'; } catch { return false; }
}
function writeLocked(projectId, locked) {
  try { if (locked) window.localStorage.setItem(lockKey(projectId), '1'); else window.localStorage.removeItem(lockKey(projectId)); } catch { /* Kept in memory for this visit. */ }
}

const PHONE_QUERY = '(max-width: 600px)';
// From this width the tools sit in a strip beside the canvas and the rest of
// the controls move up into the app header; below it the toolbar row stays.
const TOOLS_OPEN_KEY = 'lw_layout_tools_open_v1';
const DESKTOP_QUERY = '(min-width: 901px)';
const TABLET_ROW_OMITS = ['hand', 'zoom'];
// The Selection tool shows a strip's end handles, so a phone does without Direct Selection.
const PHONE_ROW_OMITS = ['direct', 'hand', 'zoom'];
// A tablet on its side has the room too: its menus fold into one button (menus/menu-bar.css).
const HEADER_ROOM_QUERY = '(min-width: 1240px), (min-width: 1000px) and (pointer: coarse)';
function usePhoneWidth() {
  const phone = useMediaMatch(PHONE_QUERY);
  return phone;
}

function SelectedStripSpecs({ strip, sectionFamilies, wiring, ledType }) {
  const openChipsetSettings = event => {
    const specsBody = event.currentTarget.closest('.la-specs-body');
    const tools = specsBody?.querySelector('[data-testid="advanced-installation-tools"]');
    if (!tools) return;
    tools.open = true;
    tools.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    window.requestAnimationFrame(() => tools.querySelector('summary')?.focus());
  };
  // Chipset is project-wide, so it reads the same whether or not a strip is selected.
  const chipset = (
    <div><dt>Chipset</dt><dd>{ledType}<button type="button" className="la-specs-inline-action" onClick={openChipsetSettings} aria-label="Change project chipset">Change</button></dd></div>
  );
  if (!strip) return (
    <section className="la-selected-specs" aria-label="Selected strip specs">
      <dl>{chipset}</dl>
    </section>
  );

  const runs = wiring.runs.filter(run => run.type === 'strip' && run.source?.stripId === strip.id);
  const run = runs.length === 1 ? runs[0] : null;
  const firstLight = !run
    ? '—'
    : run.seamLed != null
      ? String(run.seamLed + 1)
      : run.physicalDirection === 'source-reverse' ? String(strip.pixelCount) : '1';

  return (
    <section className="la-selected-specs" aria-label={`Selected strip specs for ${displayStripName(strip, sectionFamilies)}`}>
      <dl>
        <div><dt>{displayStripName(strip, sectionFamilies)}</dt><dd>{strip.pixelCount} LEDs</dd></div>
        <div><dt>First light</dt><dd data-testid={`strip-first-led-${strip.id}`}>{firstLight}</dd></div>
        {chipset}
      </dl>
    </section>
  );
}

// ── Main component ─────────────────────────────────────────────────────────
// All state, handlers, derived memos and effects live in useLayoutState() and
// its composed concern hooks (src/components/layout/hooks/*). This component is
// the thin composition: chrome toolbar + <LayoutCanvas/> + the per-mode panel.
// The full useLayoutState() bundle is passed straight through to DrawModePanel
// as a single `state` prop (that panel references nearly the entire bundle).

// Eight petals are eight sides, not "two matching sides".
const sidesOf = strips => readArtwork(strips)?.fold || 0;

export function LayoutScreen({ connected, cardHost, cardLink, cardLifecycle, onConnectCard, onOpenConnectionCenter, onSaveInPlace = null, cardSavePending = false, keepFailed = false }) {
  useCardSoundPump(); // sound source to the card, and the microphone released when Layout closes
  const state = useLayoutState();
  const phone = usePhoneWidth();
  // While the Timeline is engaged its picture replaces the plain preview (and is what Live sends).
  // Only whether it is engaged is read here; the pictures go straight to the canvas.
  const timelineView = useTimelineEngagementState();
  // Paint live is a tool: its options replace the Control bar's (layout/canvas/PaintLiveBar.jsx).
  const paintLive = usePaintLive();
  // The URL is the only store of the installer guide: read it live and end the
  // guide by rewriting it through the route store (never a second flag).
  const routeStore = useMemo(() => createStudioRouteStore(window), []);
  const routeHash = useSyncExternalStore(routeStore.subscribe, routeStore.read, routeStore.read);
  const setupRoute = new URLSearchParams(routeHash.slice(1));
  const installerSetup = setupRoute.get('installer') === '1';
  const { wiring, compiledWiring, updateWiring, setPatchBoard, standaloneController, projectId, projectLifecycle, layoutHasLights, projectName, setProjectName } = useProject();
  // The address says whether the film or the camera window is open, so Back closes it.
  const filmOpen = FilmStudio !== null && setupRoute.get('film') === 'open';
  const cameraOpen = CameraMap !== null && setupRoute.get('camera') === 'open';
  const breatheOpen = BreatheWindow !== null && setupRoute.get('breathe') === 'open';
  const showWindow = useCallback((name, open) => {
    const next = new URLSearchParams(routeStore.read().slice(1));
    if (open) next.set(name, 'open'); else next.delete(name);
    if (open) routeStore.push(`#${next}`); else routeStore.replace(`#${next}`);
  }, [routeStore]);
  const stageOpen = Stage !== null && !installerSetup && setupRoute.get('stage') === 'open';
  const stageViewFrame = useRef(0);
  const openStage = Stage && !installerSetup ? () => showWindow('stage', true) : null;
  // `bench` names the open workshop window: 'repair' or 'power'.
  const bench = FaultGuide !== null ? setupRoute.get('bench') : null;
  const showBench = useCallback(name => {
    const next = new URLSearchParams(routeStore.read().slice(1));
    if (name) next.set('bench', name); else next.delete('bench');
    if (name) routeStore.push(`#${next}`); else routeStore.replace(`#${next}`);
  }, [routeStore]);
  const liveCard = { projectId, cardLink, cardLifecycle };
  const installedOnCard = lifecycleLabel(projectLifecycle || {}, liveCard) === 'Installed on card';
  const endInstallerGuide = useCallback(() => {
    const next = new URLSearchParams(routeStore.read().slice(1));
    next.delete('installer');
    next.delete('sheet');
    routeStore.replace(`#${next.toString()}`);
  }, [routeStore]);
  // The handoff route (`next=patterns`) means "continue to Patterns once the
  // project is on the card". When it already is, the guide has nothing left to
  // guide, except on the completion sheet, which the owner is still reading.
  useEffect(() => {
    if (installerSetup && installedOnCard && setupRoute.get('next') === 'patterns' && setupRoute.get('sheet') !== '1') endInstallerGuide();
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const saveInToolbar = !phone && !installerSetup;
  // Desktop: tools in a strip beside the canvas, the other toolbar controls in
  // the app header (a portal into its slot), and no toolbar row.
  const wide = useMediaMatch(DESKTOP_QUERY);
  const toolStrip = wide && !phone && !installerSetup;
  // On a phone and on a tablet held upright every tool sits in one row of icons.
  // Two fingers move and zoom the canvas there, so Hand and Zoom are not in it.
  const touch = useMediaMatch(TOUCH_QUERY);
  const compactRow = !wide && (phone || touch);
  // The strip can be closed and opened again from the Window menu ("Tools", dock/WindowMenu.jsx), which
  // reads TOOLS_OPEN_KEY and sends the window event 'lw:tools-strip' with detail { open: true | false }.
  const [toolsOpen, setToolsOpenState] = useState(() => {
    try { return window.localStorage.getItem(TOOLS_OPEN_KEY) !== '0'; } catch { return true; }
  });
  const setToolsOpen = useCallback(open => {
    setToolsOpenState(open);
    try { open ? window.localStorage.removeItem(TOOLS_OPEN_KEY) : window.localStorage.setItem(TOOLS_OPEN_KEY, '0'); } catch { /* Kept for this visit. */ }
  }, []);
  useEffect(() => {
    const onEvent = event => setToolsOpen(event.detail?.open !== false);
    window.addEventListener('lw:tools-strip', onEvent);
    return () => window.removeEventListener('lw:tools-strip', onEvent);
  }, [setToolsOpen]);
  // Where the tools sit (lib/toolsPlace.js): beside the canvas, in the app's left bar under Play,
  // or floating. Drag the grip to move them, as Illustrator's Tools panel moves.
  const [toolsPlace, setToolsPlaceState] = useState(readToolsPlace);
  const setToolsPlace = useCallback(next => { setToolsPlaceState(next); writeToolsPlace(next); }, []);
  useEffect(() => {
    const onPlace = event => { if (event.detail?.mode) setToolsPlace({ ...readToolsPlace(), ...event.detail }); };
    window.addEventListener(TOOLS_PLACE_EVENT, onPlace);
    return () => window.removeEventListener(TOOLS_PLACE_EVENT, onPlace);
  }, [setToolsPlace]);
  const [railToolsSlot, setRailToolsSlot] = useState(null);
  useLayoutEffect(() => { setRailToolsSlot(document.querySelector('[data-rail-tools]')); }, [toolsPlace.mode]);
  const toolsMode = toolsPlace.mode === 'rail' && !railToolsSlot ? 'strip' : toolsPlace.mode;
  const stripShown = toolStrip && toolsOpen && toolsMode === 'strip';
  const toolsShown = toolStrip && toolsOpen;
  const [toolsDrag, setToolsDrag] = useState(null); // { x, y } while the grip is carried
  const startToolsDrag = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const grip = event.currentTarget;
    const panel = grip.closest('.la-tool-strip');
    const box = panel?.getBoundingClientRect();
    const offset = box ? { x: event.clientX - box.left, y: event.clientY - box.top } : { x: 8, y: 8 };
    grip.setPointerCapture?.(event.pointerId);
    const move = e => setToolsDrag({ x: e.clientX - offset.x, y: e.clientY - offset.y });
    const up = e => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      setToolsDrag(null);
      const rail = document.querySelector('[data-rail-tools]')?.closest('.rail')?.getBoundingClientRect();
      const body = document.querySelector('.la .body')?.getBoundingClientRect();
      setToolsPlace(toolsDropTarget({ x: e.clientX, y: e.clientY }, { rail, body, at: { x: e.clientX - offset.x, y: e.clientY - offset.y } }));
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
    move(event);
  };
  const [headerSlot, setHeaderSlot] = useState(null);
  const [saveSlot, setSaveSlot] = useState(null);
  // The header has room for them only on a wide window; a narrower desktop keeps
  // the strip and a slim row for the rest.
  const roomyHeader = useMediaMatch(HEADER_ROOM_QUERY);
  useLayoutEffect(() => {
    setHeaderSlot(toolStrip && roomyHeader ? document.querySelector('[data-topbar-tools]') : null);
    // Save to card has one place on every page: right after the card's name in the header.
    setSaveSlot(toolStrip && roomyHeader ? document.querySelector('[data-room-slot="save"]') : null);
  }, [toolStrip, roomyHeader]);
  const showInstallerSheet = installerSetup && setupRoute.get('sheet') === '1';
  // Card Home's Lights row hands a new total here (lib/ledCountHandoff.js):
  // apply it with Layout's own setter. Only the explicit Save to card button
  // requests the second step. Editing an unsent layout ends here.
  const [handoffSave, setHandoffSave] = useState(null);
  const handoffTakenRef = useRef(false);
  useEffect(() => {
    if (handoffTakenRef.current) return;
    handoffTakenRef.current = true;
    const request = takeLedTotal({ projectId, lifecycle: projectLifecycle });
    if (!request) return;
    const result = state.setTotalLedCount?.(request.total);
    if (result?.ok && request.target) setHandoffSave(request);
  }, [state, projectId, projectLifecycle]);
  useEffect(() => {
    if (!handoffSave) return undefined;
    // A new count re-derives the wiring runs over the next renders. Save only
    // once Layout has gone quiet, or the install would be prepared from a
    // project that is still changing (and cancel itself). `state` is a new
    // object on every render, so each render restarts the wait.
    const timer = setTimeout(() => {
      setHandoffSave(null);
      if (!canSaveLedTotal(handoffSave, projectId, projectLifecycle, getCardLinkState())) return;
      openCardFlow('install-project', { startProjectInstall: true });
    }, 600);
    return () => clearTimeout(timer);
  }, [handoffSave, state, projectId, projectLifecycle]);
  // The inspector owns the pin, count, flip and split handlers; the Layers panel calls them through this.
  const wiringActionsRef = useRef(null);
  // The frame the canvas is drawing, kept for the Arrange "On the lights" stream.
  const liveFrameRef = useRef(null);
  // Where the Layers panel puts its Live switch: in the toolbar, after the LEDs button.
  // Where Explore (the wall of variations) covers the canvas stage.
  const [exploreSlot, setExploreSlot] = useState(null);
  // Where the Layers panel draws the Control bar, across the top of the canvas.
  const [controlSlot, setControlSlot] = useState(null);
  const [drawerSlot, setDrawerSlot] = useState(null); // the picture drawer, under the canvas
  // Rulers along the canvas edges (View menu). On unless turned off.
  const [rulers, setRulersState] = useState(() => { try { return window.localStorage.getItem(RULERS_KEY) !== '0'; } catch { return true; } });
  const [guideCount, setGuideCount] = useState(0);
  useEffect(() => {
    const onCount = event => setGuideCount(Number(event.detail?.count) || 0);
    window.addEventListener('lw:guides-count', onCount);
    return () => window.removeEventListener('lw:guides-count', onCount);
  }, []);
  const setRulers = on => { setRulersState(on); try { window.localStorage.setItem(RULERS_KEY, on ? '1' : '0'); } catch { /* this visit only */ } };
  // The strip the guided placement in Wiring is lighting, or null.
  const [guideStripId, setGuideStripId] = useState(null);
  // Where Strip options would cut a strip ({ stripId, afterLed }) while its Divide at LED field is in use, or null.
  const [cutPreview, setCutPreview] = useState(null);
  // The side column reads two ways: the new panel (Wiring or Arrange) and
  // Advanced (the older inspector). Owners open on the new panel every time;
  // Advanced is a visit that is not remembered. The older browser specs still
  // expect the inspector first, so the test server sets legacyDefault (see
  // lib/layoutSideTab.js and the Playwright configs).
  // A browser can ask for the owner layout with lw_layout_owner_mode (the
  // owner-tool browser specs do), which wins over the build switch.
  const [legacyDefault] = useState(() => {
    let storage = null;
    try { storage = window.localStorage; } catch { /* Optional. */ }
    return legacyInspectorDefault(import.meta.env, storage);
  });
  const [sideTab, setSideTabState] = useState(() => {
    let stored = null;
    try { stored = window.localStorage.getItem(SIDE_TAB_STORAGE_KEY); } catch { /* Optional. */ }
    return initialSideTab({ stored, legacyDefault });
  });
  const setSideTab = next => {
    setSideTabState(next);
    if (!shouldRememberSideTab({ legacyDefault })) return;
    try { window.localStorage.setItem(SIDE_TAB_STORAGE_KEY, next); } catch { /* Optional. */ }
  };
  // A pattern swatch being dragged (hover halo on the canvas) and one that just
  // landed (the run along the strips). LayersPanel writes both, LayoutCanvas draws them.
  const [patternDrop, setPatternDrop] = useState(null);
  const [patternLanded, setPatternLanded] = useState(null);
  const [shapesOpen, setShapesOpen] = useState(false);
  const [previewToolsOpen, setPreviewToolsOpen] = useState(false);
  const previewTrigger = useRef(null);
  const shapesTrigger = useRef(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  useEffect(() => {
    if (showInstallerSheet) setInspectorCollapsed(false);
  }, [showInstallerSheet]);
  const specsDeepLink = typeof window !== 'undefined' && isLayoutSpecsRoute(window.location.hash);
  const [specsOpen, setSpecsOpen] = useState(specsDeepLink);
  const [specsAttention, setSpecsAttention] = useState(false);
  const specsButtonRef = useRef(null);
  const specsPanelRef = useRef(null);
  useEffect(() => {
    if (!specsDeepLink || typeof window === 'undefined' || !window.matchMedia('(max-width: 600px)').matches) return;
    const frame = requestAnimationFrame(() => specsPanelRef.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [specsDeepLink]);
  const closeSpecs = () => {
    setSpecsOpen(false);
    // On a desk Specs opens from the Menu button, so focus goes back there.
    requestAnimationFrame(() => (specsButtonRef.current || document.querySelector('[data-testid="menu-button"]'))?.focus());
  };
  const toggleSpecs = () => { setShapesOpen(false); setSpecsOpen(open => !open); };
  const closeShapes = () => {
    setShapesOpen(false);
    shapesTrigger.current?.focus({ preventScroll: true });
  };
  const [firstLedPicker, setFirstLedPicker] = useState(null);
  const [firstLedError, setFirstLedError] = useState(null);
  const [firstLedMarkerRunId, setFirstLedMarkerRunId] = useState(null);
  const [kaleidoscopeEditor, setKaleidoscopeEditor] = useState(null);
  // Live values from the starter panel ({ shape, ledCount, density, lengthM }
  // or null) — drives the ghost preview of the primitive on the canvas.
  const [starterPreview, setStarterPreview] = useState(null);
  const { maximumFps, longestOutputSetsLimit } = estimateWiringFrameTiming(compiledWiring);
  const showRefreshWarning = !inspectorCollapsed && maximumFps !== null && maximumFps < 30;
  const refreshWarning = showRefreshWarning && (
    <p className="la-refresh-warning" id="layout-refresh-warning" data-testid="layout-refresh-warning" role="status">
      <strong>Estimated maximum of {maximumFps.toFixed(1)} fps.</strong>{' '}
      {longestOutputSetsLimit
        ? 'Split the longest run across outputs for smoother motion.'
        : 'Use fewer LEDs per card for smoother motion.'}
    </p>
  );
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const targetId = params.get('focusTarget');
    if (!targetId || params.get('screen') !== 'layout') return;
    if (params.get('project') === projectId && params.get('generation') === String(projectLifecycle?.generation ?? 0)) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        [...document.querySelectorAll('[data-testid="edit-pattern-details"]')]
          .find(button => button.dataset.targetId === targetId)?.focus();
        if (document.activeElement?.matches?.('[data-testid="edit-pattern-details"]')) return;
        [...document.querySelectorAll('[data-testid="layout-section-pattern-action"]')]
          .find(button => button.dataset.targetId === targetId)?.focus();
      }));
    }
    params.delete('focusTarget');
    params.delete('project');
    params.delete('generation');
    window.history.replaceState(null, '', `#${params.toString()}`);
  }, [projectId, projectLifecycle?.generation]);
  const changeSectionPattern = ({ targetId, stripId }) => {
    const params = new URLSearchParams({
      screen: 'pattern',
      target: targetId,
      project: projectId,
      generation: String(projectLifecycle?.generation ?? 0),
      returnStrip: stripId || '',
    });
    window.location.hash = `#${params.toString()}`;
  };
  // Reuses classifyCardChanges (src/lib/cardDeployment.js) — the same
  // function that decides `prepared.changes` for an actual push — purely to
  // choose which sentence to show, never to gate the button. hardwareFacts()
  // inside it deliberately ignores pixel count. Use the same additional
  // capacity check as the card save to describe a larger allocation as a
  // light test. Ordinary length-only edits still save and reboot (F14).
  // `getCardLinkState()`
  // is read as a plain snapshot (same pattern CardPushControl already uses
  // for its transport check) — stale by at most a render, which is fine for
  // an informational line that never decides anything.
  const layoutChangeKind = useMemo(() => {
    const readiness = getCardLinkState()?.readiness;
    if (!readiness || !standaloneController?.outputs?.length) return null;
    if (cardPixelAllocationNeedsTest(readiness, { led: { outputs: compiledWiring.outputs } })) return 'hardware';
    // This sentence only compares pins, count and power, so the card's runs
    // are left out; the next config below carries none either.
    const previousConfig = cardStatusAsConfig({
      ...readiness,
      outputs: (readiness.outputs || []).map(({ segments, ...output }) => output),
    });
    const nextConfig = {
      led: {
        outputs: standaloneController.outputs.map((output, index) => ({
          id: output.id || `out${index + 1}`,
          pin: Number(output.pin),
        })),
        maxMilliamps: Number(standaloneController.led?.maxMilliamps),
        colorOrder: standaloneController.led?.colorOrder,
        outputGammaEnabled: standaloneController.led?.outputGammaEnabled,
        outputGammaValue: standaloneController.led?.outputGammaValue,
        calibration: standaloneController.led?.calibration,
      },
    };
    return classifyCardChanges(previousConfig, nextConfig, readiness.capabilities).kind;
  }, [compiledWiring, standaloneController]);
  // The wires the answering card reports, so a switch to another card asks again.
  const cardWires = useSyncExternalStore(subscribeCardLink, cardWiresNow, cardWiresNow);
  // Whether the card would hold this wiring back for its light test, by the
  // card's own rule, runs and all (layoutChangeKind only picks a sentence, and calls
  // a card whose power limit is not set here "hardware"). Studio never stores such
  // a change by itself.
  const wiringNeedsTest = useMemo(() => {
    const readiness = getCardLinkState()?.readiness;
    if (!readiness?.outputs?.length || !compiledWiring?.ok) return false;
    if (cardPixelAllocationNeedsTest(readiness, { led: { outputs: compiledWiring.outputs } })) return true;
    const rewire = cardRewire({ outputs: readiness.outputs }, { led: { outputs: compiledWiring.outputs } }, readiness.capabilities);
    return rewire.reasons.some(reason => reason !== 'power');
  }, [compiledWiring, standaloneController, cardWires]);
  const {
    // context passthroughs + composer-level derived (chrome + canvas only)
    strips, layers, hidden,
    viewBox, svgText,
    selectStrip, toggleStripSel, togglePathSelection,
    layoutHistLen, layoutFutLen,
    doUndo, doRedo,
    selLayer, existingStrip,
    selStripId, selectedStripIds,
    pathSel,
    selectedPathDecorations,
    totalLeds,
    svgRef, artworkRef, vpRef,
    // artwork
    artworkHTML,
    setHoveredLayerId, hoveredSubPathId, setHoveredSubPathId,
    // wire
    wireOverlayMode, setWireOverlayMode,
    svgWireGeometry, svgWireSource, svgWireMessage, activateSvgWirePort, cancelSvgWire,
    chopStripAtEvent,
    // canvas + preview
    showLight, toggleShowLight, enableLightPreview, previewPlaying, togglePreviewPlaying, showLeds, setShowLeds,
    effectiveShowLight, glowStdDev,
    drawMode, setDrawMode, waypoints, ghostPt, setGhostPt,
    ghostD,
    zoom, zoomByFactor, isPanning, spaceRef, resetView, fitPiece,
    tool, setTool, spaceHeld, altHeld, guides, note, dismissNote, panelsHidden,
    smartGuides, toggleSmartGuides, togglePanels, showEverything,
    fitAllGlide, zoomActual, zoomToSelection,
    computedViewBox, vbScale, rubberBand, cursorSvgPt,
    startStripMove, movingStripIds, stripDragSuppressClickRef,
    selectionBox, rotateDrag, startSelectionRotate, startSelectionScale, scaleDrag, pivot,
    reflectDrag, reflectPending, applyReflect, cancelReflect,
    stripPop, openStripPop, closeStripPop, chooseStripPop,
    boundingBox, setBoundingBox, showSelection, setShowSelection,
    stripEndHandles, endDrag, startStripEndDrag,
    handleSvgMouseDown, handleSvgClick, handleSvgDblClick, handleSvgMouseMove,
    handleSvgMouseUp, handleSvgMouseLeave, handleContextMenu, handleWheel,
    isEditingGesture, layoutFrameStore, layoutPreviewError, retryLayoutPreview, stripSamples, stripArrows,
    visibleWirePathCanvasSegments, wireRouteJumps, wireCutMarkers,
    // import
    dragOver, fileRef,
    handleFile: importFromPicker, handleDragOver, handleDragLeave, handleDrop: importFromDrop,
    // mode (Draw | Wire)
    mode, setMode,
  } = state;

  const selectedSpecsStrip = strips.find(strip => strip.id === selStripId) || null;
  const selectedSpecsLedType = normalizeCardLedType(
    standaloneController?.led?.type,
    DEFAULT_STANDALONE_LED.type,
  );

  // Mode and lock, per project. Until a mode is chosen: Wiring for a project with
  // nothing arranged yet and wiring still open, Arrange otherwise. A comp Studio
  // filled by itself (one layer per GPIO) is not an arrangement yet, so drawing
  // the first strip does not jump away from Wiring.
  const [groupings] = useGroupings(projectId, strips);
  const overlaySelected = Boolean(selectedOverlayIn(activeGrouping(groupings), useSelectedOverlay()));
  const openComp = activeGrouping(groupings);
  const hasLayers = openComp.layers.length > 0 && !openComp.seeded;
  const [modeStore, setModeStore] = useState(() => ({ key: projectKey(projectId), mode: readLayoutMode(projectId), locked: readLocked(projectId) }));
  const modeNow = modeStore.key === projectKey(projectId)
    ? modeStore
    : { key: projectKey(projectId), mode: readLayoutMode(projectId), locked: readLocked(projectId) };
  const wiringLocked = modeNow.locked;
  const layersMode = modeNow.mode ?? (!hasLayers && !wiringLocked ? 'wiring' : 'arrange');
  // Wiring has its own toolkit: a tool of the other mode steps back to Select.
  const wiringTools = layersMode === 'wiring' && toolStrip;
  useEffect(() => {
    const own = WIRING_TOOL_IDS.includes(tool);
    if ((wiringTools && !own) || (!wiringTools && own && tool !== 'select' && tool !== 'scissors' && tool !== 'join')) setTool('select');
  }, [wiringTools, tool]); // eslint-disable-line react-hooks/exhaustive-deps
  // Build is a third view of the same strips, not a saved mode: it opens over Arrange.
  const [buildOpen, setBuildOpen] = useState(false);
  const openBuild = () => { if (layersMode !== 'arrange') changeLayersMode('arrange'); setBuildOpen(true); };
  const changeLayersMode = (nextMode, nextLocked = wiringLocked) => {
    writeLayoutMode(projectId, nextMode);
    writeLocked(projectId, nextLocked);
    setModeStore({ key: projectKey(projectId), mode: nextMode, locked: nextLocked });
  };

  // Coming from Patterns, the piece stays lit with the same rows selected, so Layout
  // opens on Arrange. The mode it was left in is not rewritten, and a link that asks
  // for a mode (Fix wiring) still gets it.
  useEffect(() => {
    if (!takeLitPiece(projectId, projectLifecycle.generation) || installerSetup || setupRoute.get('mode') || !strips.length) return;
    enableLightPreview();
    if (layersMode !== 'arrange') setModeStore({ key: projectKey(projectId), mode: 'arrange', locked: wiringLocked });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const beginFirstLedPicker = stripId => {
    selectStrip(stripId);
    setFirstLedError(null);
    setFirstLedPicker({ stripId, ledIndex: null });
  };
  const cancelFirstLedPicker = () => {
    setFirstLedError(null);
    setFirstLedPicker(null);
  };
  const pickFirstLed = (stripId, ledIndex) => {
    if (firstLedPicker?.stripId !== stripId) return;
    const strip = strips.find(item => item.id === stripId);
    if (!strip?.pixels?.[ledIndex]) {
      setFirstLedError({ stripId, message: 'That light is outside this strip.' });
      return;
    }
    let pickedRunId = null;
    const result = updateWiring(draft => {
      if (draft.locked) {
        draft.locked = false;
        draft.verified = false;
        draft.runs.forEach(run => { run.verified = false; });
      }
      const runs = draft.runs.filter(item => item.type === 'strip' && item.source?.stripId === stripId);
      if (!runs.length) throw new Error('This strip is not connected to a GPIO output yet.');

      // A normal Draw strip owns one complete run. LED-count and size edits can
      // leave that run's old range behind, so repair it before validation.
      // Advanced split strips remain split; the clicked LED identifies the run.
      let run;
      if (runs.length === 1) {
        [run] = runs;
        run.source.from = 0;
        run.source.to = strip.pixels.length - 1;
      } else {
        run = runs.find(item => ledIndex >= item.source.from && ledIndex <= item.source.to);
      }
      if (!run) throw new Error('That light is not covered by this strip’s wiring runs.');
      pickedRunId = run.id;
      run.seamLed = ledIndex;
    }, { changeKind: 'seam' });
    if (!result.ok) {
      setFirstLedError({ stripId, message: result.errors?.[0]?.message || 'The first LED could not be changed.' });
      return;
    }
    setFirstLedMarkerRunId(pickedRunId);
    setFirstLedError(null);
    setFirstLedPicker(null);
  };

  const markerRun = wiring.runs.find(run => run.id === firstLedMarkerRunId && run.type === 'strip' && run.source.stripId === selStripId);

  const updateKaleidoscope = (stripId, next, options) => {
    state.updateStripKaleidoscope(stripId, next, options);
    setKaleidoscopeEditor(current => current?.stripId === stripId
      ? { ...current, error: null }
      : current);
  };
  const openKaleidoscope = (stripId, replacement = null) => {
    const strip = strips.find(item => item.id === stripId);
    if (!strip || strip.pixelCount < 2) return;
    if (!strip.kaleidoscope && !reflectionEditorPoints(strip).length) updateKaleidoscope(
      stripId,
      replacement || createDefaultKaleidoscope(strip.pixelCount),
    );
    selectStrip(stripId);
    setKaleidoscopeEditor(current => current?.stripId === stripId
      ? null
      : { stripId, mode: 'open', selectedPointIndex: 0, error: null });
  };
  const changeKaleidoscopeCount = (stripId, count) => {
    const strip = strips.find(item => item.id === stripId);
    if (reflectionEditorPoints(strip).length === 1) {
      updateKaleidoscope(stripId, { enabled: true, pointCount: 2, startLed: strip.reflectionPointDraft, offsets: [0, 0] });
      return;
    }
    if (!strip?.kaleidoscope) return;
    if (count !== strip.kaleidoscope.pointCount
      && strip.kaleidoscope.offsets.some(offset => offset !== 0)
      && !window.confirm('Changing the point count resets your fine-tuned LED spacing. Continue?')) return;
    try {
      updateKaleidoscope(stripId, setKaleidoscopePointCount(strip.kaleidoscope, strip.pixelCount, count));
      setKaleidoscopeEditor(current => ({ ...current, selectedPointIndex: 0 }));
    } catch (error) {
      setKaleidoscopeEditor(current => ({ ...current, error: error.message }));
    }
  };
  const removeKaleidoscopePoint = (stripId, pointIndex) => {
    const strip = strips.find(item => item.id === stripId);
    const next = removeReflectionPoint(strip, pointIndex);
    updateKaleidoscope(stripId, next.kaleidoscope, { reflectionPointDraft: next.reflectionPointDraft });
    setKaleidoscopeEditor(current => (current ? { ...current, selectedPointIndex: 0, error: null } : current));
  };
  // Removes every reflection point of a strip, so it plays straight. The same
  // write as removing the last point by hand, without the one-by-one clicks.
  const clearReflection = stripId => {
    updateKaleidoscope(stripId, null, { reflectionPointDraft: null });
    setKaleidoscopeEditor(current => (current?.stripId === stripId ? null : current));
  };
  const nudgeKaleidoscopeSet = (stripId, delta) => {
    const strip = strips.find(item => item.id === stripId);
    if (reflectionEditorPoints(strip).length === 1) {
      updateKaleidoscope(stripId, null, { reflectionPointDraft: ((strip.reflectionPointDraft + delta) % strip.pixelCount + strip.pixelCount) % strip.pixelCount });
      return;
    }
    if (!strip?.kaleidoscope) return;
    updateKaleidoscope(stripId, nudgeKaleidoscopeStart(strip.kaleidoscope, strip.pixelCount, delta));
  };
  const moveKaleidoscopePoint = (stripId, pointIndex, ledIndex, { recordHistory = true } = {}) => {
    const strip = strips.find(item => item.id === stripId);
    if (reflectionEditorPoints(strip).length === 1) {
      updateKaleidoscope(stripId, null, { recordHistory, reflectionPointDraft: ((ledIndex % strip.pixelCount) + strip.pixelCount) % strip.pixelCount });
      return true;
    }
    if (!strip?.kaleidoscope) return false;
    const points = deriveReflectionPointIndices(strip.kaleidoscope, strip.pixelCount);
    let delta = ledIndex - points[pointIndex];
    if (delta > strip.pixelCount / 2) delta -= strip.pixelCount;
    if (delta < -strip.pixelCount / 2) delta += strip.pixelCount;
    const result = nudgeKaleidoscopePoint(strip.kaleidoscope, strip.pixelCount, pointIndex, delta);
    if (!result.ok) {
      setKaleidoscopeEditor(current => ({ ...current, error: result.error?.message || 'That point cannot move there.' }));
      return false;
    }
    updateKaleidoscope(stripId, result.value, { recordHistory });
    return true;
  };
  const pickKaleidoscopeLed = (stripId, ledIndex, pointIndex = null, options) => {
    const strip = strips.find(item => item.id === stripId);
    if (!reflectionEditorPoints(strip).length || kaleidoscopeEditor?.stripId !== stripId) return false;
    if (kaleidoscopeEditor.mode === 'pick' && pointIndex == null) {
      if (strip.kaleidoscope) updateKaleidoscope(stripId, { ...strip.kaleidoscope, startLed: ledIndex });
      else moveKaleidoscopePoint(stripId, 0, ledIndex, options);
      setKaleidoscopeEditor(current => ({ ...current, mode: 'open' }));
      return true;
    }
    const selected = pointIndex ?? kaleidoscopeEditor.selectedPointIndex;
    return moveKaleidoscopePoint(stripId, selected, ledIndex, options);
  };
  // Its own poller, so it runs only while the reflection editor is open: Layout alone never polls the card for this.
  const kaleidoscopeCard = useCardStatus({ enabled: Boolean(kaleidoscopeEditor) });
  const kaleidoscopeCalibration = useKaleidoscopeCalibration({
    editor: kaleidoscopeEditor,
    strips,
    compiledWiring,
    connected,
    host: cardHost,
    cardId: kaleidoscopeEditor ? kaleidoscopeCard.status?.cardId : undefined,
    projectId,
    selectedStripId: selStripId,
    layoutMode: mode,
  });

  // Ghost preview of the starter primitive: only while the starter panel is
  // actually shown, and never for Free draw (no geometry until drawn). The
  // geometry mirrors createStarterPrimitive exactly (same definition + sizing
  // helpers) so pressing Create causes no visual jump.
  // Owners add strips with one tool (Pen plus six shapes, dragged out to size);
  // the legacy test layout keeps the Draw and Shapes buttons as they were.
  const addStrip = useAddStripTool({
    state, enabled: !legacyDefault, wiring, standaloneController, wiringActionsRef,
    suspended: Boolean(firstLedPicker) || Boolean(kaleidoscopeEditor),
  });
  // An empty Layers panel offers "Add a strip": it opens the same tool as the toolbar button.
  const addStripRef = useRef(addStrip);
  addStripRef.current = addStrip;
  useEffect(() => {
    const open = () => { if (!addStripRef.current.open) addStripRef.current.toggle(); };
    window.addEventListener('lw:add-strip', open);
    return () => window.removeEventListener('lw:add-strip', open);
  }, []);
  // Drawing that belongs to the older inspector: the pen is the tool's own.
  const legacyDrawMode = drawMode && !addStrip.penActive;
  const starterGhostVisible = state.starterLayoutActive && mode === 'draw' && !drawMode && !state.pendingDraw;
  const starterGhost = useMemo(() => {
    if (!starterGhostVisible || !starterPreview || starterPreview.shape === 'free') return null;
    const count = clampLedCount(starterPreview.ledCount);
    const reelDensity = Number.isFinite(starterPreview.density) && starterPreview.density > 0
      ? starterPreview.density
      : state.density;
    const physicalLength = Number.isFinite(starterPreview.lengthM) && starterPreview.lengthM > 0
      ? starterPreview.lengthM
      : count / reelDensity;
    // Same plan the Create button uses, so pressing it causes no visual jump.
    const plan = planStarterShapes({
      type: starterPreview.shape,
      visible: visibleRectFromView(viewBox, { zoom: state.zoom, panX: state.panX, panY: state.panY }),
      lengthM: physicalLength,
      pxPerMm: state.pxPerMm,
    });
    const counts = distributeLedCounts(count, plan.strips.map(planned => planned.svgLength));
    return {
      pathData: plan.strips.map(planned => planned.pathData).join(' '),
      pixels: plan.strips.flatMap((planned, index) => sampleStripPixels(planned.pathData, counts[index])),
    };
  }, [starterGhostVisible, starterPreview, viewBox, state.density, state.pxPerMm, state.zoom, state.panX, state.panY]);

  const starterStripsSuppressed = state.starterLayoutActive && mode === 'draw';
  // Anything that needs the inspector's own controls shows Details while it lasts.
  const layersAvailable = !state.starterLayoutActive && strips.length > 0;
  // Selected artwork lines and an unmapped artwork layer are shown inside the
  // Layers panel (owners always; the legacy test server once Layers is chosen).
  // Otherwise they still bring up the older inspector, as they always did.
  const selectionRule = selectionInLayersPanel({ legacyDefault, sideTab });
  const detailsNeeded = shapesOpen || legacyDrawMode || Boolean(state.pendingDraw) || Boolean(firstLedPicker)
    || Boolean(kaleidoscopeEditor)
    || (!selectionRule && (pathSel.length > 0 || Boolean(selLayer && !existingStrip)));
  // Owners have no Advanced tab: the new panels are the only home, and the old
  // inspector shows by itself only for the flows that need it (detailsNeeded).
  const wantsLayers = sideTab === 'layers' || !legacyDefault;
  const showLayers = layersAvailable && wantsLayers && !detailsNeeded;
  const detailsPressed = !specsOpen && !showLayers;
  // True only while the Layers panel is on screen to carry the selection; the
  // older inspector's own selection blocks stand down then.
  const selectionInPanel = selectionRule && showLayers && !specsOpen;
  // Owners have no Advanced tab. When the old inspector shows, it shows for a
  // flow, and the bar names that flow. Drawing and naming a new strip have
  // their own Cancel, so Back appears only for flows it can end.
  const detailsFlow = detailsFlowName({
    firstLedPicker: Boolean(firstLedPicker), kaleidoscopeEditor: Boolean(kaleidoscopeEditor), pendingDraw: Boolean(state.pendingDraw),
    drawMode: legacyDrawMode, shapesOpen, pathSelected: pathSel.length > 0,
  });
  const canLeaveFlow = canLeaveDetailsFlow({ drawMode: legacyDrawMode, pendingDraw: Boolean(state.pendingDraw) });
  const leaveDetailsFlow = () => {
    if (firstLedPicker) cancelFirstLedPicker();
    if (kaleidoscopeEditor) setKaleidoscopeEditor(null);
    if (pathSel.length > 0 || (selLayer && !existingStrip)) state.clearLayoutSelection?.();
  };
  const chooseLayersMode = nextMode => {
    setBuildOpen(false);
    setShapesOpen(false);
    setSpecsOpen(false);
    setSideTab('layers');
    changeLayersMode(nextMode);
  };
  // Importing artwork into a piece with no strips wires every drawable layer to
  // its own GPIO and shows Wiring. The arm records the layers present at the
  // start, so only the layers this import brings in can fire it, once. A piece
  // that already has strips keeps the reference-paths flow and its confirms.
  const autoWireRef = useRef(null);
  // Artwork in, finished show out (layout/show/): offered after an import, or from the File menu.
  const makeShow = useMakeShow({ onShown: () => { state.clearLayoutSelection?.(); chooseLayersMode('arrange'); } });
  // An automatic show can reuse the same row IDs for different layers.
  // Once someone starts working in the panel, keep the rows they picked.
  const cancelIncomingShow = makeShow.stage === 'arriving' ? makeShow.dismiss : undefined;
  const showCard = installerSetup || !makeShow.stage ? null
    : makeShow.stage === 'offer' && makeShow.reading ? <ShowOffer reading={makeShow.reading} onOpen={makeShow.choose} onDismiss={makeShow.dismiss}/>
      : makeShow.trying?.first && makeShow.stage === 'trying' ? <ShowArrived moodId={makeShow.trying.choice.moodId} onStep={makeShow.step}
          onAll={makeShow.choose} onNone={makeShow.putBack} onKeep={makeShow.keep}/>
      : makeShow.trying && makeShow.stage === 'trying' ? <ShowTrying name={makeShow.trying.name} comps={makeShow.trying.comps} moments={makeShow.trying.moments}
          onAnother={makeShow.another} onMoods={makeShow.choose} onPutBack={makeShow.putBack} onKeep={makeShow.keep}/>
        : null;
  const armAutoWire = fileName => {
    // An import always starts the piece over (it asks first when there is one),
    // so every successful import ends with new layers and no strips.
    if (installerSetup) return;
    autoWireRef.current = { layers, fileName };
  };
  const runImport = async (importFn, fileName) => {
    armAutoWire(fileName);
    try { await importFn(); } finally {
      const armed = autoWireRef.current;
      // Failed, cancelled or empty imports leave the layers untouched: stand down.
      if (armed) setTimeout(() => { if (autoWireRef.current === armed) autoWireRef.current = null; }, 1000);
    }
  };
  const handleFile = e => runImport(() => importFromPicker(e), e.target?.files?.[0]?.name);
  const handleDrop = e => runImport(() => importFromDrop(e), e.dataTransfer?.files?.[0]?.name);
  useEffect(() => {
    const armed = autoWireRef.current;
    if (!armed || layers === armed.layers) return;
    autoWireRef.current = null;
    if (installerSetup || strips.length > 0) return;
    if (!layers.some(layer => layer.pathData)) return;
    state.addAllStrips({ history: false });
    // The piece takes the name of its file, until someone names it.
    const pieceName = nameFromFile(armed.fileName);
    if (pieceName && (!projectName || projectName === UNNAMED_PROJECT)) setProjectName(pieceName);
    if (legacyDefault) { chooseLayersMode('wiring'); makeShow.offer(); return; }
    // A drawing ends in light: it plays at once, and Wiring is one tab away.
    enableLightPreview();
    chooseLayersMode('arrange');
    makeShow.arrive();
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // Colour on the artwork follows the panel that is showing: layer colours in
  // Arrange, alternating GPIO tones in Wiring. Nothing else shows tints.
  const tintsActive = showLayers && !specsOpen;
  const stripTints = useMemo(() => {
    if (!tintsActive) return null;
    if (layersMode === 'wiring') return wiringTints(state.gpioColors);
    return arrangeTints(activeGrouping(groupings), strips, state.gpioColors).stripTints;
  }, [tintsActive, layersMode, state.gpioColors, groupings, strips]);
  // While counting pixels in Wiring: the picked strips show white with a blue first
  // and red last pixel on the artwork (none picked: every strip), whatever the Light toggle says.
  const wireColorsOn = useWireColorsOn();
  const wireTestOn = useWireTestOn();
  const follow = useFollow();
  const wiringLightSource = wiringDisplaySource({
    wiring: tintsActive && layersMode === 'wiring', test: wireTestOn || guideStripId != null,
    colors: wireColorsOn, follow, cut: cutPreview,
  });
  const wiringMarker = useMemo(() => {
    const coloursOf = wireColorsOn ? wiringColourCheckColours : wiringMarkerColours;
    // Dividing at an LED shows the cut, in either mode: white up to it, red on the LED after it.
    if (tintsActive && cutPreview && !wiringLightSource) {
      const cut = wiringMarkerWithCut(strips, cutPreview);
      if (cut) return cut;
    }
    if (!tintsActive || layersMode !== 'wiring') return null;
    // One strip (the guide's), several (a pin under test), or every strip (Check wiring).
    // Drawn as the real strip shows it, so a flipped strip's blue moves to its other end.
    const marked = (Array.isArray(guideStripId) ? guideStripId : guideStripId ? [guideStripId] : []).filter(id => strips.some(strip => strip.id === id));
    if (marked.length) return wiringMarkerOnArtwork(coloursOf(strips, { selectedIds: new Set(marked) }), compiledWiring);
    return wiringMarkerOnArtwork(coloursOf(strips, { selectedIds: new Set([...(selectedStripIds || []), selStripId].filter(Boolean)) }), compiledWiring);
  }, [tintsActive, layersMode, strips, selectedStripIds, selStripId, guideStripId, cutPreview, compiledWiring, wireColorsOn, wiringLightSource]);
  const canvasStrips = starterStripsSuppressed ? [] : strips;
  // The side panel's width, dragged from its left edge like an Illustrator dock.
  const [sideWidth, setSideWidth] = useState(() => {
    try { const v = Number(window.localStorage.getItem('lw_layout_side_w')); return v >= 280 && v <= 720 ? v : 0; } catch { return 0; }
  });
  const saveSideWidth = value => {
    setSideWidth(value);
    try { value ? window.localStorage.setItem('lw_layout_side_w', String(value)) : window.localStorage.removeItem('lw_layout_side_w'); } catch { /* Kept for this visit. */ }
  };
  // The side panel can collapse to a strip of icons (desktop, never while Specs is open).
  const sideRail = useSideRail({ available: !phone && !installerSetup && !specsOpen && layersAvailable && showLayers, mode: layersMode, sideWidth, onMode: chooseLayersMode });
  // A second dock column beside the side panel widens the panel's grid column by its width, so the canvas gives way (and keeps its scale).
  const secondExtra = useDockSecondWidth(!phone && !installerSetup && !specsOpen && layersAvailable && showLayers && !sideRail.on);
  const timelineWide = useTimelineWide();
  const sideLeft = useSideLeft();
  // A saved workspace sets the side panel's width.
  useEffect(() => {
    const onWidth = event => {
      const width = Number(event.detail?.width);
      saveSideWidth(width >= 280 && width <= 720 ? Math.round(width) : 0);
    };
    window.addEventListener(SIDE_WIDTH_EVENT, onWidth);
    return () => window.removeEventListener(SIDE_WIDTH_EVENT, onWidth);
  });
  // The View menu on the zoom percentage holds the canvas switches, so none of
  // them needs a key the browser already uses.
  // Lights down: the chrome dims while a look plays and nothing moves.
  const lightsDown = useLightsDown({ playing: Boolean(previewPlaying) });
  // Desktop canvas chrome: Control bar, rulers and status bar (canvas-chrome.css).
  const canvasChrome = !phone && !installerSetup;
  // Wall view (Arrange only): the piece as it hangs. Wiring keeps its numbered chips.
  const [wallView, setWallView] = useState(readWallView);
  const wallAvailable = Boolean(canvasChrome) && layersMode !== 'wiring';
  // The Build tab always shows the piece as it hangs; elsewhere it is the View switch.
  const buildShown = Boolean(canvasChrome) && buildOpen && layersAvailable && showLayers && !specsOpen;
  const stack = useMemo(() => resolveStack(state.woodStack, layers, strips), [state.woodStack, layers, strips]);
  const wallOn = strips.length > 0 && (buildShown || (wallAvailable && wallView));
  const wallLit = useRef(false);
  useEffect(() => {
    // It opens lit: a dark wall shows nothing. Turning Light off afterwards is respected.
    if (wallOn && !wallLit.current && !showLight) toggleShowLight();
    wallLit.current = wallOn;
  }, [wallOn, showLight, toggleShowLight]);
  const viewOptions = {
    wallView, onToggleWallView: wallAvailable ? () => setWallView(writeWallView(!wallView)) : null,
    smartGuides, onToggleGuides: toggleSmartGuides,
    boundingBox, onToggleBoundingBox: () => setBoundingBox(!boundingBox),
    showSelection, onToggleShowSelection: () => setShowSelection(!showSelection),
    panelsHidden, onTogglePanels: togglePanels,
    railCollapsed: sideRail.on, onToggleRail: !phone && !specsOpen && layersAvailable && showLayers ? () => sideRail.setCollapsed(!sideRail.collapsed) : null,
    anyHidden: Object.values(hidden || {}).some(Boolean), onShowAll: showEverything,
    lightsDown: lightsDown.enabled, onToggleLightsDown: () => lightsDown.setEnabled(!lightsDown.enabled),
    rulers: canvasChrome && rulers, onToggleRulers: canvasChrome ? () => setRulers(!rulers) : null,
    onClearGuides: canvasChrome && rulers && guideCount > 0 ? () => window.dispatchEvent(new Event('lw:clear-guides')) : null,
  };
  // The menu bar in the app header: the same commands as the buttons, panels and keys.
  const [menuSlot, setMenuSlot] = useState(null);
  const [artboardShown, setArtboardShown] = useState(readArtboardShown);
  const [wireNumbersShown, setWireNumbersShown] = useState(readWireNumbersShown);
  const [theme, setTheme] = useState(currentTheme);
  const [shade, setShade] = useState(currentShade);
  // Light step: the Light button steps Off, 1, 2, 3 (view only, the card is not changed).
  const [lightLevel, setLightLevel] = useState(readLedPreviewLevel);
  useEffect(() => {
    const follow = event => setLightLevel(event.detail?.level || readLedPreviewLevel());
    window.addEventListener(LED_PREVIEW_EVENT, follow);
    return () => window.removeEventListener(LED_PREVIEW_EVENT, follow);
  }, []);
  useEffect(() => {
    const onArtboard = event => setArtboardShown(event.detail?.shown ?? readArtboardShown());
    const onTheme = event => { setTheme(event.detail?.theme || currentTheme()); setShade(event.detail?.shade || currentShade()); };
    window.addEventListener(ARTBOARD_EVENT, onArtboard);
    window.addEventListener(THEME_EVENT, onTheme);
    return () => { window.removeEventListener(ARTBOARD_EVENT, onArtboard); window.removeEventListener(THEME_EVENT, onTheme); };
  }, []);
  useLayoutEffect(() => {
    setLayoutMenusActive(Boolean(canvasChrome));
    setMenuSlot(canvasChrome ? document.querySelector('[data-topbar-menus]') : null);
    return () => setLayoutMenusActive(false);
  }, [canvasChrome]);
  const { fromBehind, wires } = useWirePrefs();
  const clickTestId = id => () => document.querySelector(`[data-testid="${id}"]`)?.click();
  const menuContext = {
    ...viewOptions,
    openStage,
    wireNumbers: wireNumbersShown, onToggleWireNumbers: layersMode === 'wiring' ? () => setWireNumbersShown(writeWireNumbersShown(!wireNumbersShown)) : null,
    wires, onToggleWires: wiringTools ? () => setWirePref('wires', !wires) : null,
    fromBehind, onToggleFromBehind: wiringTools ? () => setWirePref('fromBehind', !fromBehind) : null,
    artboard: artboardShown, onToggleArtboard: canvasChrome ? () => setArtboardShown(writeArtboardShown(!artboardShown)) : null,
    theme, shade, setTheme: (value, tone) => setTheme(setStudioTheme(value, tone)),
    strips, hidden, selectedStripIds,
    openHome: page => requestProjectsPanel({ page }),
    importArtwork: () => fileRef.current?.click(),
    makeShow: installerSetup ? null : makeShow.choose,
    canInstall: Boolean(document.querySelector('[data-testid="layout-check-and-install"]')), install: clickTestId('layout-check-and-install'),
    mapLights: CameraMap ? () => showWindow('camera', true) : null,
    breathe: BreatheWindow ? () => showWindow('breathe', true) : null,
    makeFilm: FilmStudio ? () => showWindow('film', true) : null, canFilm: strips.length > 0 && !state.starterLayoutActive,
    findFault: FaultGuide ? () => showBench('repair') : null, powerSheet: PowerSheet ? () => showBench('power') : null,
    canInfo: !installerSetup, infoAttention: specsAttention, info: toggleSpecs,
    canUndo: layoutHistLen > 0, canRedo: layoutFutLen > 0, undo: doUndo, redo: doRedo,
    canDelete: mode === 'draw', overlaySelected,
    transformSelection: state.transformSelection,
    hideStrips: ids => state.setHidden?.({ ...(hidden || {}), ...Object.fromEntries(ids.map(id => [id, true])) }),
    anyHidden: Object.values(hidden || {}).some(Boolean), showAll: showEverything,
    selectStrips: state.selectStrips, deselect: state.clearLayoutSelection,
    zoomBy: zoomByFactor, fit: fitAllGlide, actual: zoomActual, zoomSelection: zoomToSelection,
    showLight, toggleLight: toggleShowLight, showLeds, toggleLeds: () => setShowLeds(v => !v),
    toolsOpen, setToolsOpen, toolsMode: toolsPlace.mode, placeTools: mode => setToolsPlace({ ...readToolsPlace(), mode }),
    openPanels: document.querySelector('[data-testid="dock-window-menu"]') ? clickTestId('dock-window-menu') : null,
    showShortcuts: () => window.dispatchEvent(new Event(OPEN_SHORTCUT_SHEET_EVENT)),
    // Batch production lives on the Card page; the app shell opens it.
    openWorkshop: () => window.dispatchEvent(new Event('lw:open-workshop')),
    openPreferences: () => window.dispatchEvent(new Event('lw:open-preferences')),
  };
  const viewItems = viewMenuItems(menuContext);
  const menus = menuSlot ? layoutMenus(menuContext) : null;
  const canvasProps = {
    chrome: canvasChrome ? {
      // Keep the artwork action in reach even without a selection panel or tool strip.
      controlBar: Boolean(headerSlot) || (showLayers && !specsOpen), onControlSlot: setControlSlot,
      rulers, pxPerMm: state.pxPerMm, projectId,
      wallView: wallOn, stack, theme: `${theme}-${shade}`,
    } : null,
    liveFrameRef,
    wireMarks: layersMode === 'wiring' && wireNumbersShown,
    refs: { svgRef, artworkRef, vpRef, spaceRef, stripDragSuppressClickRef },
    strips: canvasStrips, layers, hidden, gpioColors: state.gpioColors, stripTints,
    sectionFamilies: state.sectionFamilies,
    starterGhost,
    viewBox, computedViewBox, vbScale, svgText, artworkHTML, totalLeds: starterStripsSuppressed ? 0 : totalLeds,
    selection: { selStripId, selectedStripIds, selLayer, pathSel, selectedPathDecorations, existingStrip },
    lightPreview: {
      effectiveShowLight, effectiveGlowMode: state.effectiveGlowMode === 'dots' ? 'dots' : 'center', glowStdDev: 1.6,
      showLeds, frameStore: layoutFrameStore,
      layoutPreviewError: timelineView.engaged ? timelineView.error : layoutPreviewError,
      retryLayoutPreview: timelineView.engaged ? timelineView.retry : retryLayoutPreview,
      stripSamples, stripArrows,
      patternDrop, patternLanded, wiringMarker, wiringLightSource,
    },
    wire: {
      wireOverlayMode, visibleWirePathCanvasSegments, wireRouteJumps, wireCutMarkers,
      svgWireGeometry, svgWireSource, svgWireMessage, activateSvgWirePort, cancelSvgWire,
      wiring, compiledWiring,
      firstLedPicker,
      onFirstLedPick: pickFirstLed,
      // Wiring with one strip picked: Reverse sits beside its LED 1 on the artwork.
      countChipStripId: (() => {
        if (!tintsActive || layersMode !== 'wiring' || wiringLocked) return null;
        const picked = [...new Set([...(selectedStripIds || []), selStripId].filter(Boolean))];
        return picked.length === 1 ? picked[0] : null;
      })(),
      wireTools: { enabled: layersMode === 'wiring' && tintsActive && toolStrip, locked: wiringLocked || wiring.locked, actionsRef: wiringActionsRef, joinLocked: wiringLocked, joinStrips: state.joinStrips, showNote: state.showNote },
      reverseInfo: stripId => wiringActionsRef.current?.flipInfo?.(stripId) || { flipped: false, reason: '' },
      onStripReverse: stripId => wiringActionsRef.current?.flip?.(stripId),
      kaleidoscopeEditor: reflectionEditorPoints(strips.find(strip => strip.id === kaleidoscopeEditor?.stripId)).length
        ? kaleidoscopeEditor : null,
      onKaleidoscopeLedPick: pickKaleidoscopeLed,
      onKaleidoscopeSelectPoint: pointIndex => setKaleidoscopeEditor(current => ({
        ...current,
        mode: 'fine',
        selectedPointIndex: pointIndex,
        error: null,
      })),
      selectedWiringRunId: markerRun?.id || wiring.runs.find(run => run.type === 'strip' && run.source.stripId === selStripId)?.id || null,
      onSeamMove: (runId, event) => {
        if (!svgRef.current || wiring.locked) return;
        const point = svgPt(svgRef.current, event.clientX, event.clientY);
        updateWiring(draft => {
          const run = draft.runs.find(item => item.id === runId);
          if (!run || run.type !== 'strip' || run.verified || run.directionPolicy === 'fixed') throw new Error('Verified or fixed connector seams cannot move.');
          const strip = strips.find(item => item.id === run.source.stripId);
          const candidates = strip?.pixels?.slice(run.source.from, run.source.to + 1) || [];
          let nearest = 0;
          candidates.forEach((pixel, index) => {
            if (Math.hypot(point.x - pixel.x, point.y - pixel.y) < Math.hypot(point.x - candidates[nearest].x, point.y - candidates[nearest].y)) nearest = index;
          });
          run.seamLed = run.source.from + nearest;
        }, { changeKind: 'seam', runIds: [runId] });
      },
    },
    draw: { mode, drawMode, waypoints, ghostPt, ghostD, pendingDraw: state.pendingDraw },
    addStrip: addStrip.enabled ? {
      open: addStrip.open,
      shapeToolActive: addStrip.shapeToolActive,
      pointerToolActive: addStrip.pointerToolActive,
      snapMarker: addStrip.snapMarker,
      onPointerDownCapture: addStrip.onPointerDownCapture,
      onClickCapture: addStrip.onClickCapture,
      preview: addStrip.preview,
      readout: addStrip.readout,
      tray: (
        <AddStripTray tool={addStrip.tool} onTool={addStrip.selectTool}
                      density={addStrip.density} densities={addStrip.densities} onDensity={addStrip.setDensity}
                      pin={addStrip.pin} pinChoices={addStrip.pinChoices} onPin={addStrip.setPin}
                      onDone={addStrip.close}/>
      ),
    } : null,
    interaction: {
      isEditingGesture, isPanning, rubberBand, movingStripIds,
      selectionBox, rotateDrag, scaleDrag, pivot, boundingBox, showSelection, stripEndHandles, endDrag,
      reflectDrag, reflectPending, applyReflect, cancelReflect,
      stripPop, closeStripPop, chooseStripPop,
      dragOver, cursorSvgPt, zoom, hoveredSubPathId,
      tool, spaceHeld, altHeld, guides, note,
    },
    interactionHandlers: {
      handleSvgClick, handleSvgDblClick, handleSvgMouseMove, handleSvgMouseDown,
      handleSvgMouseUp, handleSvgMouseLeave, handleContextMenu, handleWheel,
      handleDragOver, handleDragLeave, handleDrop,
      startStripMove, startSelectionRotate, startSelectionScale, startStripEndDrag, chopStripAtEvent, toggleStripSel, selectStrip, openStripPop,
      togglePathSelection, setHoveredLayerId, setHoveredSubPathId,
      onZoomBy: compactRow ? zoomByFactor : null,
      onFitBoard: resetView,
      viewOptions, viewItems,
      onNoteUndo: () => { doUndo(); dismissNote(); },
    },
  };

  // The way out runs renders later, so it must call the toggles of that later render.
  const stageToggles = useRef(null);
  stageToggles.current = { togglePreviewPlaying, toggleShowLight, fitPiece };
  // In Stage the piece fills the room it has, and keeps doing so as the panel
  // opens, the window turns or the drawing arrives.
  const stageDrawing = stageOpen ? strips.map(strip => `${strip.id}:${strip.pixels?.length || 0}`).join('|') : '';
  useEffect(() => {
    if (!stageOpen) return undefined;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => stageToggles.current.fitPiece(0.86));
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    if (svgRef.current) observer?.observe(svgRef.current);
    fit();
    return () => { cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [stageOpen, stageDrawing, viewBox]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stage takes the canvas as Arrange has it, playing, with nothing picked and
  // no tool in hand. What it changed is put back on the way out.
  const enterStage = () => {
    cancelAnimationFrame(stageViewFrame.current);
    const before = { tool, sideTab, mode: layersMode, playing: previewPlaying, light: showLight, view: state.snapshotView() };
    state.setDrawMode(false);
    setTool('select');
    addStrip.close?.();
    state.clearLayoutSelection?.();
    selectOverlay(null);
    setCompsView('strip');
    setAudition(null);
    releaseTimeline();
    if (layersAvailable && (layersMode !== 'arrange' || sideTab !== 'layers')) chooseLayersMode('arrange');
    if (!previewPlaying) togglePreviewPlaying();
    if (!showLight) toggleShowLight();
    return () => {
      cancelAnimationFrame(stageViewFrame.current);
      setTool(before.tool);
      if (layersAvailable && before.mode !== 'arrange') changeLayersMode(before.mode);
      if (before.sideTab !== 'layers') setSideTab(before.sideTab);
      if (!before.playing) stageToggles.current.togglePreviewPlaying();
      if (!before.light) stageToggles.current.toggleShowLight();
      stageViewFrame.current = requestAnimationFrame(() => { stageViewFrame.current = requestAnimationFrame(() => state.restoreView(before.view)); });
    };
  };

  const Icon = {
    details: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/><circle cx="10.500" cy="4" r="1.500"/><circle cx="5.500" cy="8" r="1.500"/><circle cx="9" cy="12" r="1.500"/></svg>,
    specs: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.500 1.500h6l3 3v10h-9zM9.500 1.500v3h3M5.500 8h5M5.500 10.500h5M5.500 13h3"/></svg>,
  };
  const SPECS_TIP = 'Specs: pin map, power, chipset, build sheet and card tests';
  const SAVE_TIP = 'Check the lights and install this project.';
  // On a phone the actions keep their words; on desktop they are icon buttons in the toolbar.
  // What this save will do on the card, in one sentence. The header keeps no
  // "i" explainer (a toolbar is a toolkit): the sentence rides on Save's tooltip.
  const changeSentence = !installerSetup && cardLifecycle?.projectIdRelationship !== 'different' && layoutChangeKind
    ? (layoutChangeKind === 'hardware'
      ? 'The card keeps the previous setup while you test the lights.'
      : 'This is a length-only change: the card saves it and restarts on its own, no light test needed.')
    : '';
  const saveTip = changeSentence ? `${SAVE_TIP} ${changeSentence}` : SAVE_TIP;
  usePublishWiringNeedsTest(wiringNeedsTest && !installedOnCard);
  // An edit to the project already on the card saves right here; a first install,
  // or a change that needs the light test, goes through the Card page.
  const saveToCard = () => {
    // On a fresh browser this same control opens Find a card.
    if (connected && !layoutHasLights) return;
    // New wiring is tried on the lights first, and that test lives on Card.
    if (layoutHasLights && onSaveInPlace && !wiringNeedsTest) onSaveInPlace();
    else openCardFlow('install-project', { startProjectInstall: true, installerSetup });
  };
  const onCard = installedOnCard;
  // Studio stores this design on the piece by itself (useKeepOnPiece in app.jsx),
  // unless the card does not hold it yet or its wiring has to be tried first.
  const keepsItself = (onCard || Boolean(onSaveInPlace)) && !keepFailed && !(wiringNeedsTest && !onCard);
  // A rename makes the version on the card older, but leaves the verified
  // destination in place. A viewer can still deliberately save to it.
  const renderSave = variant => (
    <PieceStatus compact={variant !== 'full'} testId="layout-check-and-install" connected={connected} onPiece={onCard}
      saving={cardSavePending} needsSave={!keepsItself || installerSetup} allowViewerSave={keepsItself}
      installerSetup={installerSetup} note={changeSentence} onKeepNow={saveToCard}>
      <SaveToCardButton variant={variant} className={variant === 'icon' ? 'la-icon-btn' : ''}
        data-testid="layout-check-and-install" data-change-kind={layoutChangeKind || undefined}
        aria-describedby={showRefreshWarning ? 'layout-refresh-warning' : undefined}
        title={saveTip} connected={connected} onCard={onCard && !installerSetup} onClick={saveToCard}
        disabled={cardSavePending} aria-busy={cardSavePending || undefined}>{cardSavePending ? 'Saving…' : null}</SaveToCardButton>
    </PieceStatus>
  );
  const renderSideActions = iconOnly => (
    <>
        <button
          ref={specsButtonRef}
          type="button"
          className={`btn la-specs-trigger${iconOnly ? ' la-icon-btn' : ''}${specsOpen ? ' is-active' : ''}${specsAttention ? ' needs-attention' : ''}`}
          data-testid="layout-specs-trigger"
          aria-expanded={specsOpen}
          aria-controls="layout-specs-panel"
          aria-label={specsAttention ? 'Specs, attention needed' : 'Specs'}
          title={iconOnly
            ? (specsAttention ? `${SPECS_TIP}. A spec needs attention.` : SPECS_TIP)
            : (specsAttention ? 'Open wiring, hardware, and build specs. A spec needs attention.' : 'Open wiring, hardware, and build specs.')}
          onClick={toggleSpecs}
        >
          {iconOnly ? Icon.specs : 'Specs'}
          {specsAttention && <span className="la-specs-attention" aria-hidden="true"/>}
        </button>
        {!drawerOn && renderSave(iconOnly ? 'icon' : 'text')}
        {changeSentence && !iconOnly && (
          <details className="la-change-help" data-testid="layout-change-help">
            <summary
              aria-label="Installation info"
              title="Installation info"
              data-testid="layout-change-help-toggle"
            >
              <span aria-hidden="true">i</span>
            </summary>
            <div className="la-change-help-popover">
              <p className="la-change-kind" data-testid="layout-change-kind">
                {changeSentence}
              </p>
            </div>
          </details>
        )}
    </>
  );

  const openDetails = () => { setSpecsOpen(false); setSideTab('details'); };
  // "Choose sides myself" on the canvas ends with the owner seeing the side
  // lists, which live in Symmetry options in Arrange. Owners only: the legacy
  // test lane keeps the inspector as its home. `openSymmetry` counts the
  // requests; the Arrange panel opens the box when it changes.
  const symmetryReveal = useSymmetryRevealRequest();
  const seenSymmetryReveal = useRef(symmetryReveal);
  const [openSymmetry, setOpenSymmetry] = useState(0);
  useEffect(() => {
    if (seenSymmetryReveal.current === symmetryReveal) return;
    seenSymmetryReveal.current = symmetryReveal;
    if (legacyDefault || !showLayers) return;
    if (layersMode !== 'arrange') chooseLayersMode('arrange');
    setOpenSymmetry(count => count + 1);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // The tab row lives inside the Layers panel: Wiring is its first tab and the
  // arrangements follow. What stays out here is the way in while the panel is
  // not on screen (the older inspector, in the legacy test lane), the phone's
  // legacy Advanced button, and two hidden hooks specs use to navigate.
  const layersShown = showLayers && !specsOpen;
  const legacySwitch = layersAvailable && legacyDefault && !layersShown;
  const sideSwitch = layersAvailable && (legacySwitch ? (
    <div className="la-side-switch" role="group" aria-label="Side panel view">
      <button type="button" data-testid="mode-wiring" aria-pressed={false}
              title="Pins, wire order, direction and pixel counts" onClick={() => chooseLayersMode('wiring')}>
        Wiring
        {wiringLocked && <span className="lyr-mode-lock" role="img" aria-label="Locked" title="Wiring is locked">{LayersLockIcon}</span>}
      </button>
      <button type="button" data-testid="mode-arrange" aria-pressed={false}
              title="Layers, arrangements and patterns" onClick={() => chooseLayersMode('arrange')}>Arrange</button>
      {phone && <button type="button" data-testid="layout-tab-details" aria-pressed={detailsPressed}
              title="The full inspector" onClick={openDetails}>Advanced</button>}
      <button type="button" className="la-side-switch-hidden" data-testid="layout-tab-layers" tabIndex={-1} aria-hidden="true"
              onClick={() => chooseLayersMode(layersMode)}>Layers</button>
    </div>
  ) : (
    <>
      {phone && legacyDefault && (
        <div className="la-side-switch" role="group" aria-label="Side panel view">
          <button type="button" data-testid="layout-tab-details" aria-pressed={detailsPressed}
                  title="The full inspector" onClick={openDetails}>Advanced</button>
        </div>
      )}
      {/* Zero-height anchor. The hooks are a pixel in the corner, there for specs
          and scripts that only navigate; the tab row is what people use. */}
      <div className="la-mode-hooks">
        <button type="button" className="la-mode-hook" data-testid="mode-arrange" tabIndex={-1} aria-hidden="true"
                onClick={() => chooseLayersMode('arrange')}>Arrange</button>
        <button type="button" className="la-side-switch-hidden" data-testid="layout-tab-layers" tabIndex={-1} aria-hidden="true"
                onClick={() => chooseLayersMode(layersMode)}>Layers</button>
      </div>
    </>
  ));

  // The width the side panel may take: 280 to 720, and never so wide the canvas is squeezed under 360.
  const sideWidthLimit = () => Math.max(280, Math.min(720, window.innerWidth - 360 - secondExtra));
  const SIDE_KEY_STEP = 16;
  const [SIDE_USUAL_W, SIDE_SNAP] = [320, 8];
  const sideEl = handle => handle.closest('.la').querySelector(':scope > .side');
  const onSideResizeKey = event => {
    // The handle is on the panel's canvas edge: towards the canvas grows the panel, away from it shrinks it.
    const delta = (event.key === 'ArrowLeft' ? SIDE_KEY_STEP : event.key === 'ArrowRight' ? -SIDE_KEY_STEP : 0) * (sideLeft ? -1 : 1);
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    const current = Math.round(sideEl(event.currentTarget).getBoundingClientRect().width) - secondExtra;
    saveSideWidth(Math.max(280, Math.min(sideWidthLimit(), current + delta)));
  };
  const startSideResize = event => {
    if (event.button !== 0) return;
    // A press here is never a canvas gesture.
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const root = handle.closest('.la');
    const start = sideEl(handle).getBoundingClientRect().width - secondExtra;
    const startX = event.clientX;
    const limit = sideWidthLimit();
    handle.setPointerCapture?.(event.pointerId);
    let latest = 0;
    // The live width goes straight to the grid, so a drag redraws the canvas and nothing else; the state takes it at the end.
    document.body.classList.add('is-side-resizing');
    const move = e => {
      const by = (startX - e.clientX) * (sideLeft ? -1 : 1);
      latest = Math.round(Math.max(280, Math.min(limit, start + by)));
      // It clicks into its usual width when it comes close.
      const usual = Math.abs(latest - SIDE_USUAL_W) <= SIDE_SNAP;
      if (usual) latest = SIDE_USUAL_W;
      handle.toggleAttribute('data-snapped', usual && by !== 0);
      root.style.setProperty('--la-side-w', `${latest}px`);
    };
    const up = () => {
      document.body.classList.remove('is-side-resizing');
      handle.removeAttribute('data-snapped');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      if (latest) saveSideWidth(latest);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  const stripIcon = body => (
    <svg className="la-strip-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
         strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round">{body}</svg>
  );
  // Lightweaver's own icon set (icons/lwIcons.jsx).
  const ICON_IMPORT = stripIcon(LW.import);
  const ICON_ADD = stripIcon(LW.addStrip);
  const ICON_DRAW = stripIcon(LW.draw);
  const ICON_SHAPES = stripIcon(LW.shapes);
  const svgStatus = artworkHTML ? 'SVG loaded' : 'No SVG loaded';
  const artworkStatus = <span className="la-svg-status" role="status">{svgStatus}</span>;
  const importButton = (iconOnly = false) => (
    <button type="button" className={`tb-btn ${iconOnly ? 'icon' : 'la-import-svg'}`} onClick={menuContext.importArtwork}
            data-testid={starting && !iconOnly ? 'phone-start-import' : undefined}
            aria-label={iconOnly ? 'Import SVG' : undefined} aria-description={svgStatus}
            title={(toolStrip && !iconOnly) || svgText || (!state.starterLayoutActive && strips.length)
              ? 'Choose an SVG or a Mapper project (.json)' : 'Import an SVG to map LED strips'}>
      {ICON_IMPORT}{!iconOnly && <span>Import SVG</span>}
    </button>
  );
  const addStripButton = compact => addStrip.enabled && (
    <button type="button" className={`tb-btn${compact ? ' icon' : ''}${addStrip.open ? ' active' : ''}`} data-testid="layout-add-strip"
            aria-pressed={addStrip.open}
            aria-label={compact ? 'Add strip' : undefined}
            title="Add an LED strip: draw a path with the pen, or drag out a line, circle, square, rings, spiral or grid."
            onClick={() => {
              setSpecsOpen(false);
              setShapesOpen(false);
              setStartOpen(true);
              if (state.starterLayoutActive) {
                // An empty piece starts from the first-shape picker.
                requestAnimationFrame(() => {
                  const picker = document.querySelector('[data-testid="layout-primitive-picker"]');
                  picker?.scrollIntoView({ block: 'nearest' });
                  picker?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
                });
                return;
              }
              addStrip.toggle();
            }}>
      {compact ? ICON_ADD : 'Add strip'}
    </button>
  );
  const drawButton = compact => !addStrip.enabled && (
    <button type="button" className={`tb-btn${compact ? ' icon' : ''}${drawMode ? ' active' : ''}`}
            aria-pressed={drawMode} title="Draw a new LED strip path on the artwork. (P)" aria-keyshortcuts="P"
            aria-label={compact ? (drawMode ? 'Drawing…' : 'Draw') : undefined}
            onClick={() => {
              if (!drawMode && state.starterLayoutActive) state.clearStarterLayout();
              setDrawMode(v => !v);
              state.setWaypoints([]);
              setWireOverlayMode('idle');
              setGhostPt(null);
              setShapesOpen(false);
            }}>
      {compact ? ICON_DRAW : (drawMode ? 'Drawing…' : 'Draw')}
    </button>
  );
  const shapesButton = compact => !addStrip.enabled && (
    <button type="button" className={`tb-btn${compact ? ' icon' : ''}`} ref={shapesTrigger} data-testid="layout-add-strip"
            aria-label={compact ? 'Shapes' : undefined}
            title="Choose a shape for a new LED strip"
            onClick={() => {
              setSpecsOpen(false);
              setInspectorCollapsed(false);
              if (state.starterLayoutActive) {
                setDrawMode(false);
                state.setWaypoints([]);
                setGhostPt(null);
                requestAnimationFrame(() => {
                  const picker = document.querySelector('[data-testid="layout-primitive-picker"]');
                  picker?.scrollIntoView({ block: 'nearest' });
                  picker?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
                });
              } else setShapesOpen(v => !v);
            }}>
      {compact ? ICON_SHAPES : 'Shapes'}
    </button>
  );
  // The Timeline needs the height more than the inspector does: on a phone opening
  // one folds the other, and closing it brings the inspector back.
  const foldedForTimeline = useRef(false);
  const [drawer, setDrawer] = useState('looks'); // 'looks' | 'timeline' | 'layers' | null: PhoneDrawer.jsx
  const [drawerHeight, setDrawerHeight] = useState(0);
  const drawerOn = phone && !legacyDefault && !installerSetup && !stageOpen && !specsOpen && showLayers;
  // Before there is a strip to arrange (an empty piece, a strip being drawn) and for
  // Specs, the same drawer holds that one thing, under its own name.
  const startOn = phone && !legacyDefault && !installerSetup && !stageOpen && !drawerOn;
  const [startOpen, setStartOpen] = useState(true);
  const starting = startOn && !specsOpen && !drawMode && !state.pendingDraw && strips.length === 0 || (startOn && !specsOpen && state.starterLayoutActive && !drawMode);
  const startName = specsOpen ? 'Specs' : drawMode ? 'Draw your strip' : state.pendingDraw ? 'Name your new strip'
    : starting ? 'Start your layout' : detailsFlow;
  useEffect(() => { setStartOpen(true); }, [startName]);
  // Comps are shown while arranging; in Wiring their tab would open on nothing.
  const drawerNow = drawer === 'looks' && layersMode !== 'arrange' ? 'layers' : drawer;
  const drawerOnRef = useRef(drawerOn);
  drawerOnRef.current = drawerOn;
  const openDrawer = id => {
    if (id === 'looks' && layersMode !== 'arrange') chooseLayersMode('arrange');
    setDrawer(id);
  };
  const onTimelineOpen = useCallback(open => {
    if (!phone) return;
    if (drawerOnRef.current) {
      setDrawer(current => (open ? 'timeline' : current === 'timeline' ? 'looks' : current));
      return;
    }
    if (open) setInspectorCollapsed(collapsed => { foldedForTimeline.current = !collapsed; return true; });
    else if (foldedForTimeline.current) { foldedForTimeline.current = false; setInspectorCollapsed(false); }
  }, [phone]);
  const historyGroup = (
    <div className="tb-group" role="group" aria-label="Edit history">
      <button type="button" className="tb-btn icon" onClick={doUndo} disabled={layoutHistLen === 0}
              aria-label="Undo" title={`${tip('undo', 'Undo')} · ${layoutHistLen} step(s)`}>
        {TbIcon.undo}
      </button>
      <button type="button" className="tb-btn icon" onClick={doRedo} disabled={layoutFutLen === 0}
              aria-label="Redo" title={`${tip('redo', 'Redo')} · ${layoutFutLen} step(s)`}>
        {TbIcon.redo}
      </button>
    </div>
  );
  const zoomGroup = (
    <div className="la-zoom" role="group" aria-label="View">
      <button type="button" onClick={() => zoomByFactor(1 / 1.25)} aria-label="Zoom out" title={tip('zoom-out', 'Zoom out')}>−</button>
      <ZoomMenu zoom={zoom} className="zv" testId="layout-zoom-percentage" items={viewItems}/>
      <button type="button" onClick={() => zoomByFactor(1.25)} aria-label="Zoom in" title={tip('zoom-in', 'Zoom in')}>+</button>
      <button type="button" className="la-toolbar-fit" onClick={resetView} aria-label="Fit all" title={tip('zoom-fit', 'Fit all')}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3H3v4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg>
      </button>
    </div>
  );
  const previewTools = (
    <div className={`la-preview-tools${previewToolsOpen ? ' is-open' : ''}`} id="layout-preview-tools"
         role="group" aria-label="Preview controls">
      <button type="button"
              className={`tb-btn icon la-preview-play${previewPlaying ? ' active' : ''}`}
              data-testid="layout-preview-play"
              aria-pressed={previewPlaying}
              onClick={togglePreviewPlaying}
              title={previewPlaying ? 'Pause: hold the pattern on this frame' : 'Play the pattern on the artwork'}>
        {/* One square button: the icon switches, the word is for screen readers. */}
        {previewPlaying ? TbIcon.pause : TbIcon.playOn}
        <span className="sr-only">{previewPlaying ? 'Pause' : 'Play'}</span>
      </button>
      <button className={`tb-btn la-light-btn${showLight ? ' active' : ''}`}
              data-testid="layout-light" data-light-step={showLight ? ledPreviewStep(lightLevel) : 0}
              aria-pressed={showLight} aria-label="Light"
              onClick={() => {
                const next = nextLightStep({ shown: showLight, level: lightLevel });
                if (next.level !== lightLevel) setLightLevel(writeLedPreviewLevel(next.level));
                if (next.shown !== showLight) toggleShowLight();
              }}
              title={`Turn the light preview on or off: each click steps Off, 1, 2, 3. Now ${showLight ? ledPreviewStep(lightLevel) : 'off'}. View only, the card is not changed.`}>
        {TbIcon.bulb}Light
        <span className="la-light-steps" aria-hidden="true">
          {LED_PREVIEW_LEVELS.map((level, i) => (
            <i key={level.id} style={{ '--bar': i + 1 }} data-on={(showLight && ledPreviewStep(lightLevel) > i) || undefined}/>
          ))}
        </span>
      </button>
    </div>
  );
  const saveGroup = saveInToolbar && (
    <WireHoverDescription className="la-toolbar-end la-install-actions">
      {legacyDefault && <button type="button" className="btn la-icon-btn" data-testid="layout-tab-details" aria-pressed={detailsPressed}
              aria-label="Advanced" title="Advanced: drawing settings, artwork layers, divide, first light, reflection points, symmetry and placed looks"
              onClick={openDetails}>{Icon.details}</button>}
      {toolStrip ? renderSave('full') : renderSideActions(true)}
    </WireHoverDescription>
  );

  return (
    <div className="screen">
      <div className={stageOpen ? `la mode-${mode} la--paint-live la--stage` : `la mode-${mode}${timelineWide && !phone ? ' la--time-wide' : ''}${sideLeft && !phone ? ' la--side-left' : ''}${paintLive.active ? ' la--paint-live' : ''}${lightsDown.dim ? ' la--lights-down' : ''}${panelsHidden === 'all' ? ' la--panels-hidden' : panelsHidden === 'side' ? ' la--side-hidden' : ''}${installerSetup ? ' installer-setup' : ''}${inspectorCollapsed && !drawerOn && !startOn ? ' inspector-collapsed' : ''}${drawerOn ? ' la--drawer' : startOn ? ' la--drawer la--start' : ''}${specsOpen ? ' specs-open' : ''}${sideRail.on ? ' la--rail' : ''}${stripShown ? ' la--strip' : ''}${toolStrip ? ' la--strip-layout' : ''}${toolStrip && !headerSlot ? ' la--slim' : ''}`}
           data-fly={sideRail.flyId || undefined} data-drawer={drawerOn ? drawerNow || '' : startOn ? (startOpen ? 'layers' : '') : undefined}
           style={drawerOn && drawerHeight ? { '--drawer-h': `${drawerHeight}px` } : !phone && (sideWidth || sideRail.on || secondExtra) ? { ...(sideWidth ? { '--la-side-w': `${sideWidth}px` } : null), ...(secondExtra ? { '--la-side-extra': `${secondExtra}px` } : null), ...sideRail.style } : undefined}>

        <input ref={fileRef} type="file" accept=".svg,.json,application/json,image/svg+xml" hidden onChange={handleFile}/>

        {stageOpen && (
          <Suspense fallback={null}>
            <Stage state={state} liveFrameRef={liveFrameRef} onEnter={enterStage} onDone={() => showWindow('stage', false)}/>
          </Suspense>
        )}

        <ToolNames/>
        {toolsShown && (() => {
          const carried = Boolean(toolsDrag);
          const floating = carried || toolsMode === 'float';
          const at = carried ? toolsDrag : toolsPlace;
          const strip = (
          <div className={`la-tool-strip la-tool-strip--${carried ? 'float' : toolsMode}${carried ? ' is-carried' : ''}`} role="toolbar" aria-orientation="vertical" aria-label="Layout tools" data-testid="layout-tool-strip" data-panel-id="tools"
               data-place={carried ? 'float' : toolsMode}
               style={floating ? { left: Math.max(0, at.x || 96), top: Math.max(0, at.y || 140) } : undefined}>
            <button type="button" className="la-tool-strip-grip" data-testid="layout-tool-strip-grip" data-tip="Move tools"
                    aria-label="Move tools: drag to float them, or onto the left bar or the canvas edge to dock them"
                    title="Drag to move. Drop on the left bar or the canvas edge to dock."
                    onPointerDown={startToolsDrag}>
              <svg viewBox="0 0 16 6" aria-hidden="true"><path d="M2 1.5h12M2 4.5h12"/></svg>
            </button>
            {layersMode === 'wiring'
              ? <WireToolButtons tool={tool} onTool={setTool} onOpenSpecs={() => setSpecsOpen(true)}/>
              : <CanvasToolButtons tool={paintLive.active ? 'paint' : tool} onTool={id => { exitPaintLive(); setTool(id); }} onFitAll={fitAllGlide}/>}
            <span className="la-tool-strip-sep" role="separator" aria-orientation="horizontal"/>
            <div className="tb-group la-create-tools" role="group" aria-label="Create layout">
              {addStripButton(true)}
              {layersMode === 'arrange' && <PaintLiveToolButton onTool={setTool}/>}
              {layersMode === 'arrange' && openStage && <StageToolButton onOpen={openStage}/>}
              {drawButton(true)}
              {shapesButton(true)}
              {importButton(true)}
            </div>
            <span className="la-tool-strip-sep" role="separator" aria-orientation="horizontal"/>
            {historyGroup}
            {/* Tools that act on the selected strips will sit here, above the close control. */}
            <span className="la-tool-strip-gap" aria-hidden="true"/>
            <button type="button" className="tb-btn la-tool-strip-close" data-testid="layout-tool-strip-close"
                    aria-label="Close tools" title="Close tools · open again from the View menu"
                    onClick={() => setToolsOpen(false)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{LW.close}</svg>
            </button>
          </div>
          );
          return !carried && toolsMode === 'rail' && railToolsSlot ? createPortal(<div className="la-rail-tools">{strip}</div>, railToolsSlot) : strip;
        })()}
        {menus && createPortal(<MenuBar menus={menus}/>, menuSlot)}
        {toolStrip && headerSlot && controlSlot && createPortal(
          <div className="la-artwork-action">
            {importButton()}
            {artworkStatus}
          </div>, controlSlot)}
        {toolStrip && headerSlot && createPortal(
          <div className={`la la--header toolbar la-workspace-toolbar${lightsDown.dim ? ' la--lights-down' : ''}`}>
            {saveInToolbar && refreshWarning}
            {previewTools}
          </div>, headerSlot)}
        {toolStrip && headerSlot && saveSlot && createPortal(
          <div className={`la la--header toolbar la-workspace-toolbar${lightsDown.dim ? ' la--lights-down' : ''}`}>
            {saveGroup}
          </div>, saveSlot)}
        {toolStrip && !headerSlot && (
          <div className="toolbar la-workspace-toolbar la-workspace-toolbar--slim">
            {importButton()}
            {artworkStatus}
            {saveInToolbar && refreshWarning}
            {previewTools}
            {saveGroup}
          </div>
        )}
        {!toolStrip && <div className={`toolbar la-workspace-toolbar${compactRow ? ' la-workspace-toolbar--compact' : ''}`} onKeyDown={event => {
          if (event.key !== 'Escape' || !previewToolsOpen) return;
          event.stopPropagation();
          setPreviewToolsOpen(false);
          previewTrigger.current?.focus();
        }}>
          <div className="tb-group la-create-tools" role="group" aria-label="Create layout">
            {importButton()}
            {addStripButton(compactRow)}
            {drawButton(compactRow)}
            {shapesButton(compactRow)}
          </div>
          <div className="la-view-tools">
            <CanvasToolButtons tool={paintLive.active ? 'paint' : tool} onTool={id => { exitPaintLive(); setTool(id); }} onFitAll={fitAllGlide} inRow omit={compactRow ? (phone ? PHONE_ROW_OMITS : TABLET_ROW_OMITS) : undefined}/>
            {historyGroup}
            {!compactRow && zoomGroup}
          </div>
          <button type="button" className={`tb-btn la-preview-trigger${previewPlaying || previewToolsOpen ? ' active' : ''}`} ref={previewTrigger}
                  aria-expanded={previewToolsOpen} aria-controls="layout-preview-tools"
                  onClick={() => {
                    setPreviewToolsOpen(v => !v);
                  }}>
            Preview
          </button>
          {previewToolsOpen && <div className="la-preview-backdrop" aria-hidden="true"
            onClick={() => setPreviewToolsOpen(false)}/>}
          {previewTools}
          {saveGroup}
          {saveInToolbar && refreshWarning}
        </div>}

        {/* ── Canvas (SVG stage + overlays) ─────────────────────────── */}
        <LayoutCanvas {...canvasProps} stageCard={drawerOn ? null : showCard} manySided={legacyDefault ? null : sidesOf} quietWiring={!legacyDefault && layersMode === 'arrange'} showOnly={makeShow.stage === 'trying'}/>
        {makeShow.stage === 'choose' && makeShow.reading && (
          <MakeShow reading={makeShow.reading} strips={makeShow.strips} art={makeShow.art} start={makeShow.trying?.choice} existing={makeShow.existing}
                    onUse={makeShow.use} onClose={makeShow.closeChooser}/>
        )}
        <div className="xp-slot" data-testid="explore-slot" ref={setExploreSlot}/>
        {drawerOn && <PhoneDrawerTabs open={drawerNow} height={drawerHeight} onOpen={openDrawer} onHeight={setDrawerHeight}>{renderSave('text')}</PhoneDrawerTabs>}
        {startOn && (
          <PhoneDrawerTabs tabs={[['start', startName]]} open={startOpen ? 'start' : null} onOpen={id => setStartOpen(id === 'start')}>
            {specsOpen ? <button type="button" className="btn" onClick={closeSpecs}>Done</button>
              : !starting && canLeaveFlow ? <button type="button" className="btn" onClick={() => { leaveDetailsFlow(); chooseLayersMode(layersMode); }}>Done</button> : null}
          </PhoneDrawerTabs>
        )}
        {drawerOn && showCard && <div className="la-drawer-card">{showCard}</div>}
        <div className="la-bottom" data-testid="layout-bottom" data-drawer-room={drawerOn && drawerNow && drawerNow !== 'layers' ? '' : undefined}>
          <div className="ovm-place" ref={setDrawerSlot}/>
          {layersMode === 'arrange' && <CompsGrid key={`${projectId}:${projectLifecycle.generation}`} state={state} pinOpen={drawerOn}/>}
          <TimelineBar state={state} shown={drawerOn ? drawerNow === 'timeline' : startOn ? false : null} onOpenChange={onTimelineOpen} liveCard={liveCard} installedOnCard={installedOnCard}/>
        </div>

      {/* ── Right panel (mockup .side) ─────────────────────────────── */}
      {/* On the panel's left edge, beside the panel and not in it, which clips. The rail has one fixed width and Specs
            sets its own, so the handle is only there with the full panel. */}
        {!phone && !sideRail.on && !specsOpen && <div className="la-side-resize" data-testid="layout-side-resize" role="separator" aria-orientation="vertical"
             aria-label="Resize the side panel" title="Drag to resize. Double-click to reset." tabIndex={0}
             aria-valuemin={280} aria-valuemax={sideWidthLimit()} aria-valuenow={sideWidth || SIDE_USUAL_W}
             onPointerDown={startSideResize} onKeyDown={onSideResizeKey}
             onMouseDown={event => event.stopPropagation()} onDoubleClick={() => saveSideWidth(0)}/>}
      {!phone && !stageOpen && !installerSetup && <LayoutSides/>}
      <aside data-drawer-room={(drawerOn && drawerNow === 'layers') || (startOn && startOpen) ? '' : undefined} className={`side${inspectorCollapsed && !drawerOn && !startOn ? ' is-collapsed' : ''}`}>
        {!phone && sideRail.rail}
        {!phone && sideSwitch}
        {!phone && layersAvailable && detailsPressed && (
          <div className="pnl-bar la-details-bar" data-testid="layout-details-bar">
            <span className="pnl-title">{legacyDefault ? 'Advanced' : detailsFlow}</span>
            {(legacyDefault || canLeaveFlow) && <button type="button" className="la-details-back" data-testid="layout-details-back"
                    title={`Go back to ${layersMode === 'wiring' ? 'Wiring' : 'Arrange'}`}
                    onClick={() => { if (!legacyDefault) leaveDetailsFlow(); chooseLayersMode(layersMode); }}>{advancedBackLabel(layersMode)}</button>}
          </div>
        )}
        <WireHoverDescription className={`la-mode-nav${installerSetup ? ' la-installer-nav' : ''}${saveInToolbar ? ' la-nav-empty' : ''}`}>
          {installerSetup && <div className="la-installer-title" data-testid="layout-installer-guide">
            <span className="la-installer-chip-text"><InstallerSetupProgress step={showInstallerSheet ? 'done' : 'strips'} compact /></span>
            <a className="la-installer-count-link" href={`#${STRIP_DISCOVERY_ROUTE}&installer=1`}>Count LEDs</a>
            <button type="button" className="la-installer-dismiss" data-testid="layout-installer-dismiss"
                    aria-label="Close setup guide" title="Close setup guide" onClick={endInstallerGuide}>
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none"/></svg>
            </button>
          </div>}
          <button
            type="button"
            className="la-sheet-handle"
            data-testid="layout-sheet-handle"
            aria-label={installerSetup
              ? (inspectorCollapsed ? 'Show strip list' : 'Hide strip list')
              : (inspectorCollapsed ? 'Expand inspector' : 'Collapse inspector')}
            aria-controls="layout-inspector-content"
            aria-expanded={!inspectorCollapsed}
            onClick={() => setInspectorCollapsed(collapsed => !collapsed)}>
            {installerSetup
              ? <InstallerSetupProgress step={showInstallerSheet ? 'done' : 'strips'} compact />
              : <><span aria-hidden="true"/><strong>Inspector</strong></>}
          </button>
          {!saveInToolbar && <div className="la-install-actions">
            {renderSideActions(false)}
          </div>}
          {showInstallerSheet && <div className="la-installer-complete">
            <InstallerWiringSheetButton openOnMount />
            <a className="btn" href="#screen=pattern">Open patterns</a>
          </div>}
          {!saveInToolbar && refreshWarning}
        </WireHoverDescription>
        {phone && sideSwitch}
        <div className="la-mode-content is-draw" id="layout-inspector-content"
             onPointerDownCapture={cancelIncomingShow} onKeyDownCapture={cancelIncomingShow}>
          {!(showLayers && !specsOpen) && <FollowArtwork state={state} liveFrameRef={liveFrameRef}/>}
          {showLayers && !specsOpen && <LayersPanel key={`${projectId}:${projectLifecycle.generation}`} state={state} actionsRef={wiringActionsRef} liveFrameRef={liveFrameRef} exploreSlot={exploreSlot} drawerSlot={drawerSlot} controlSlot={canvasChrome && !specsOpen ? controlSlot : null} livePhone={phone} onGuideStrip={setGuideStripId} onCutPreview={setCutPreview}
                                                 onPatternDrop={setPatternDrop} onPatternLanded={setPatternLanded}
                                                 mode={layersMode} wiringLocked={wiringLocked}
                                                 build={canvasChrome ? { open: buildShown, onOpen: openBuild, panel: <BuildPanel state={state} stack={stack} wiringLocked={wiringLocked} onMakeFilm={FilmStudio ? () => showWindow('film', true) : null}/> } : null}
                                                 sideCollapse={!phone && !sideRail.on ? { onToggle: () => sideRail.setCollapsed(true) } : null}
                                                 toolsAvailable={toolStrip}
                                                 onMode={chooseLayersMode}
                                                 onLockWiring={() => changeLayersMode(layersMode, true)}
                                                 onUnlockWiring={() => changeLayersMode(layersMode, false)}
                                                 symmetryRequest={openSymmetry}/>}
          <div className={`la-inspector-main${shapesOpen && !state.starterLayoutActive ? ' is-choosing-shape' : ''}`} hidden={specsOpen || showLayers}>
            <DrawModePanel state={state}
                         installerSetup={installerSetup}
                         showStarterImport={toolStrip || compactRow || installerSetup}
                         legacyInspector={legacyDefault}
                         phone={startOn}
                         selectionInPanel={selectionInPanel}
                         addChooserOpen={shapesOpen}
                         setAddChooserOpen={setShapesOpen}
                         onCloseShapes={closeShapes}
                         wiringActionsRef={wiringActionsRef}
                         onChangePattern={changeSectionPattern}
                         cardHost={cardHost}
                         firstLedPicker={firstLedPicker}
                         firstLedError={firstLedError}
                         onBeginFirstLedPicker={beginFirstLedPicker}
                         onCancelFirstLedPicker={cancelFirstLedPicker}
                         kaleidoscopeEditor={kaleidoscopeEditor}
                         onToggleKaleidoscope={openKaleidoscope}
                         onCloseKaleidoscope={() => setKaleidoscopeEditor(null)}
                         onChangeKaleidoscopeCount={changeKaleidoscopeCount}
                         onRemoveKaleidoscopePoint={removeKaleidoscopePoint}
                         onClearReflection={clearReflection}
                         onNudgeKaleidoscopeSet={nudgeKaleidoscopeSet}
                         onPickKaleidoscopeStart={stripId => setKaleidoscopeEditor(current => ({ ...current, stripId, mode: 'pick', error: null }))}
                         onSelectKaleidoscopePoint={(stripId, pointIndex) => setKaleidoscopeEditor({ stripId, mode: 'fine', selectedPointIndex: pointIndex, error: null })}
                         onNudgeKaleidoscopePoint={(stripId, pointIndex, delta) => {
                           const strip = strips.find(item => item.id === stripId);
                           const led = reflectionEditorPoints(strip)[pointIndex];
                           if (Number.isInteger(led)) moveKaleidoscopePoint(stripId, pointIndex, led + delta);
                         }}
                         kaleidoscopeCalibration={kaleidoscopeCalibration}
                         onConnectCard={onConnectCard}
                         onOpenConnectionCenter={onOpenConnectionCenter}
                           onStarterPreviewChange={setStarterPreview}/>
          </div>
          <section
            ref={specsPanelRef}
            className="la-specs-panel"
            id="layout-specs-panel"
            data-testid="layout-specs-panel"
            aria-label="Project specs"
            hidden={!specsOpen}
            onKeyDown={event => {
              if (event.key === 'Escape') closeSpecs();
            }}
          >
            <header className="la-specs-header">
              <button
                type="button"
                className="la-specs-back lw-back"
                aria-label="Back to inspector"
                onClick={closeSpecs}
              ><BackChevron />Back</button>
              <strong>Specs</strong>
            </header>
            <div className="la-specs-body">
              {/* Card Home's "Finish Layout" lands here. An older project waits
                  for this one confirmation, so it is asked where the owner
                  arrives, not only on the Wiring tab behind this panel. */}
              {state.patchBoard?.dataWireCountNeedsReview && (
                <div className="lw-legacy-confirm" role="alert" data-testid="specs-legacy-confirm">
                  <span>Check that these pins match your card.</span>
                  <button type="button" className="btn"
                          onClick={() => setPatchBoard(current => ({ ...current, dataWireCountNeedsReview: false }))}>
                    Looks right
                  </button>
                </div>
              )}
              <SelectedStripSpecs
                sectionFamilies={state.sectionFamilies}
                strip={selectedSpecsStrip}
                wiring={wiring}
                ledType={selectedSpecsLedType}
              />
              <WirePlanTools
                state={state}
                connected={connected}
                cardHost={cardHost}
                openOnEntry={specsDeepLink}
                onAttentionChange={setSpecsAttention}
              />
              {/* The sheet reads from the compiled wire order produced by the
                  wiring controls above it. */}
              <WireBuildSheet state={state}/>
              <LedMapExport state={state}/>
            </div>
          </section>
        </div>
      </aside>
      </div>{/* .la */}
      {filmOpen && (
        <Suspense fallback={null}>
          <FilmStudio state={state} stack={stack} onClose={() => showWindow('film', false)}
                      onOpenBuild={layersAvailable ? () => { showWindow('film', false); openBuild(); } : null}/>
        </Suspense>
      )}
      {breatheOpen && (
        <Suspense fallback={null}>
          <BreatheWindow strips={strips} onClose={() => showWindow('breathe', false)}/>
        </Suspense>
      )}
      {cameraOpen && (
        <Suspense fallback={null}>
          <CameraMap state={state} onClose={() => showWindow('camera', false)} onPlaced={fitAllGlide}/>
        </Suspense>
      )}
      {bench && (
        <Suspense fallback={null}>
          {bench === 'power'
            ? <PowerSheet state={state} onClose={() => showBench(null)}/>
            : <FaultGuide state={state} onClose={() => showBench(null)} onOpenPower={() => showBench('power')}/>}
        </Suspense>
      )}
    </div>
  );
}
