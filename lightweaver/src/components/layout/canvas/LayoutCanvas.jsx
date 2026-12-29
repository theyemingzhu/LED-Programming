import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReflectLine, ReflectPopover } from './ReflectPopover.jsx';
import { StripPopover } from './StripPopover.jsx';
import { CanvasRulers } from './CanvasRulers.jsx';
import { WallView } from './WallView.jsx';
import './canvas-chrome.css';
import { isTwin, physicalStrips, shownTwins, withTwinFrames } from '../../../lib/stripTwins.js';
import { wiringDisplayFrame } from '../../../lib/wiringMarker.js';
import { canvasStripLabel } from '../../../lib/stripLabels.js';
import { DOT_REACH, stripDotAt, stripOuterEnd } from '../../../lib/stripDots.js';
import {
  pointsAttr,
  parsedVb,
  svgPt,
} from '../../../lib/layoutGeometry.js';
import { reflectionEditorPoints } from '../../../lib/reflectionEdit.js';
import {
  ledLight,
} from '../../../lib/previewVisuals.js';
import { LightCone } from '../shared/InspectorPrimitives.jsx';
import { WiringCordOverlay } from '../wire/WiringCordOverlay.jsx';
import { CANVAS_TOOL_HINTS } from './CanvasTools.jsx';
import { JoinLine, useJoinTool } from './joinTool.jsx';
import { WireJumperLayer } from '../wire/WireJumperLayer.jsx';
import { useWireToolGestures } from '../wire/useWireToolGestures.js';
import { layoutPreviewNotice } from '../hooks/layoutFrameOwner.js';
import { WIRING_TOOL_HINTS, useWirePrefs } from '../wire/wireToolsStore.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { setSymmetryFold } from '../../../lib/pieceSymmetry.js';
import { suggestSymmetry, symmetryAxisLine, symmetryStripPlaces, worthOffering } from '../../../lib/symmetrySuggest.js';
import { connectedFamilyForStrip } from '../../../lib/connectedSections.js';
import { sideTint } from '../shared/sideTints.js';
import { schematicStripColor } from '../shared/gpioColors.js';
import { stripsBoundsCentre } from '../../../lib/mirrorPartners.js';
import { symmetryEchoes } from '../../../lib/symmetryTurns.js';
import { requestSymmetryReveal, setSymmetryFocus, useMirrorEchoFocus, usePlacedLookPreview, useSymmetryFocus } from './mirrorEcho.js';
import { placedLookFrame } from '../../../lib/placedLook.js';
import { OverlayPickArea, OverlayPictures, PlacedLookFrame, PlacedLookPicture, usePlacedLookClock } from './PlacedLookOverlay.jsx';
import { createOverlayTrails, layoutOverlayFrames, mixOverlays, normalizeOverlay } from '../../../lib/overlays.js';
import { useOverlayCanvas } from './useOverlayCanvas.js';
import { OverlayBar } from './OverlayBar.jsx';
import { selectOverlay } from '../layers/overlayStore.js';
import { LIVE_TAKE_ID, ledBounds, takePicture } from '../../../lib/paintTake.js';
import { paintLiveAt, usePaintLive, usePaintLiveClock } from './paintLiveStore.js';
import { applyStageLightToFrame, stageLightActive, stagePlaces } from '../../../lib/stageLight.js';
import { PaintLiveTouch } from './PaintLiveTouch.jsx';
import { PaintLiveBar } from './PaintLiveBar.jsx';
import { AllCompsBoards } from '../comps/AllCompsBoards.jsx';
import { useCompStage } from '../comps/useCompStage.js';
import { useCompsView } from '../comps/compsGridStore.js';
import { pieceShape } from '../../../lib/pieceShape.js';
import { FlowOverlay, useFlowCanvas } from './FlowOverlay.jsx';
import { SvgJumperLines, SvgWirePorts } from './SvgLayerWiringOverlay.jsx';
import { useFrameStore } from '../hooks/frameStore.js';
import { useTimelinePicture } from '../timeline/timelineEngagement.js';
import { LedStyleStrip, StripEndMarks, hasMarkerLight, piecePitch, readLedStyle } from './LedStyles.jsx';
import { LED_DOTS_READABLE, LedDots } from './LedDots.jsx';
import { AmbientLight, ChipLights } from './LedCanvas.jsx';
import { CANVAS_LIGHTS_MIN_LEDS, canvasLightsSupported } from './ledCanvas.js';
import { AddStripReadout } from './AddStripTray.jsx';
import './symmetry-offer.css';
import './canvas-polish.css';
import { tip } from '../../../lib/shortcuts.js';
import { ZoomMenu } from './ZoomMenu.jsx';
import { stripFacingAngle } from '../../../lib/stripFacing.js';
import { chipOutlines, chipSize, pitchOf, tangents } from './LedStyles.jsx';
import { offsetOutlinePath } from './selectionOutline.js';
import { selectionTint } from '../layers/layerTints.js';
import { PivotMark, SelectionBox, StripEndHandles, ROTATE_CURSOR_VALUE } from './SelectionBox.jsx';
import '../symmetry-by-eye.css';
import { ARTBOARD_EVENT, readArtboardShown } from '../../../lib/artboardView.js';
import { LED_PREVIEW_EVENT, ledPreviewLevel, readLedPreviewLevel } from '../../../lib/ledPreviewLevel.js';

// The line of a strip whose lights are all dark.
const DARK_LINE = 'var(--border)';

// How long the run along a strip stays mounted after a pattern lands on it.
const LANDED_RUN_MS = 700;
// The LED 1 badge shares the first LED's blue, so the two read as one mark.
const FIRST_LED_MARK = 'oklch(74% 0.14 145)';
const LIGHT_SCREEN_PX = 2.4;
// Chromium can rasterize the shadow over the entire zoomed sheet, even
// when the viewport shows only a small patch of its interior.
const MAX_SHADOW_SIDE_PX = 4096;

// "Left side" -> "the left side"; "Side 1" -> "side 1".
const sideNoun = label => `${/^side\b/i.test(label) ? '' : 'the '}${label.charAt(0).toLowerCase()}${label.slice(1)}`;

function ownSentence(names) {
  if (!names.length) return '';
  if (names.length === 1) return ` ${names[0]} keeps its own pattern.`;
  if (names.length === 2) return ` ${names[0]} and ${names[1]} keep their own patterns.`;
  return ` The other ${names.length} strips keep their own patterns.`;
}

// Board C: when the piece looks symmetrical and has no sides yet, one card on
// the artwork offers them. One filled primary; dismissal is remembered with
// the project.
function SymmetryOffer({ suggestion, strips, onMirror, onChoose, onKeep }) {
  const byId = new Map(strips.map(strip => [strip.id, strip]));
  const [first, second] = suggestion.sides;
  const own = suggestion.onOwn.map(id => byId.get(id)?.name).filter(Boolean);
  return (
    <section className="la-symmetry-offer" data-testid="symmetry-offer" aria-labelledby="symmetry-offer-title">
      <h2 id="symmetry-offer-title">This piece has two matching sides.</h2>
      <p>
        Mirror them and {sideNoun(second.label)} plays whatever {sideNoun(first.label)} plays.{ownSentence(own)}
      </p>
      <div className="la-symmetry-offer-actions">
        <button type="button" className="btn" data-testid="symmetry-offer-mirror" onClick={onMirror}>Mirror the two sides</button>
        <button type="button" className="btn" data-testid="symmetry-offer-choose" onClick={onChoose}>Choose sides myself</button>
        <button type="button" className="btn la-symmetry-offer-keep" data-testid="symmetry-offer-keep" onClick={onKeep}>Keep as drawn</button>
      </div>
    </section>
  );
}

// While the owner is choosing a number of sides: one card on the artwork that
// says whether the amber copies line up, in words, with Done as its primary.
function SymmetryFocusCard({ fold, fits, dealt = false, moved, onDone, onPulse, onRecentre }) {
  return (
    <section className="la-symmetry-offer la-symmetry-focus" data-testid="symmetry-focus" aria-labelledby="symmetry-focus-title">
      <h2 id="symmetry-focus-title" data-testid="symmetry-focus-verdict" data-fits={fits ? 'true' : 'false'} data-dealt={dealt ? 'true' : undefined}>
        <span className={`la-symmetry-focus-dot${fits ? ' is-fit' : ''}`} aria-hidden="true"/>
        {fits ? `${fold} sides line up.` : dealt
          ? `${fold} sides set, one after another along the strips.`
          : `Doubled lines: this piece does not have ${fold} matching sides.`}
      </h2>
      <p>
        {dealt && !fits
          ? 'The shape has no matching sides to find, so each side got its strips in order. Move a strip to another side in the list if you want it elsewhere.'
          : `The amber lines are side 1 copied onto the other sides.${fits ? ' They sit on your strips.' : ' Try another number, or drag the centre mark if the piece is off-centre.'}`}
      </p>
      <div className="la-symmetry-offer-actions">
        <button type="button" className="btn" data-testid="symmetry-focus-done" onClick={onDone}>Done</button>
        <button type="button" className="btn" data-testid="symmetry-focus-pulse" onClick={onPulse}>Run a pulse around</button>
        {moved && <button type="button" className="btn la-symmetry-offer-keep" data-testid="symmetry-focus-recentre" onClick={onRecentre}>Put the centre back</button>}
      </div>
    </section>
  );
}

// ── LayoutCanvas ────────────────────────────────────────────────────────────
// Verbatim lift of the LayoutScreen <svg> stage subtree (defs, artwork, heat,
// layer glow, hit paths, path-select highlight, light cones/halos, strip rails,
// wire canvas segments/route jumps/cut notches, LED dots, arrows, selection
// frame, connectors, draw ghost, empty state) plus its .lw-viewport / .stage
// wrappers, drop overlay, rubber-band, and the canvas-coupled .la-overlay corner
// readouts. Pure JSX + prop plumbing — no logic. All memos/handlers stay in the
// layout hooks and arrive as props. Refs (svgRef/artworkRef/vpRef/spaceRef/
// stripDragSuppressClickRef) cross the boundary as props and keep working.

export function LayoutCanvas({
  refs,
  strips, layers, hidden, gpioColors, sectionFamilies = [], stripTints = null,
  starterGhost = null,
  wireMarks = true,
  viewBox, computedViewBox, vbScale, svgText, artworkHTML, totalLeds,
  selection,
  lightPreview, liveFrameRef = null,
  wire,
  draw,
  interaction,
  interactionHandlers,
  // The Add strip tool (owners): { open, shapeToolActive, onPointerDownCapture,
  // onClickCapture, preview, readout, tray }. Null for the legacy toolbar.
  addStrip = null,
  // Canvas chrome (canvas-chrome.css): the Control bar slot the Layers panel
  // fills, the rulers and guides, and the status bar along the bottom.
  chrome = null,
  // A card over the bottom of the artwork (layout/show/), or null.
  stageCard = null,
  showOnly = false, // a made show is being tried: the lights without the wiring marks
}) {
  const stageRef = useRef(null);
  const { svgRef, artworkRef, vpRef, spaceRef, stripDragSuppressClickRef } = refs;
  const { selStripId, selectedStripIds, selLayer, pathSel, selectedPathDecorations = [], existingStrip } = selection;
  // Symmetry: each side's strips wear its tint as a band and carry their flow
  // number; two sides also show the line they mirror across. The strip a
  // sidebar row points at is lit, so sides can be arranged by eye.
  const {
    layoutSymmetry, setLayoutSymmetry, pushLayoutHistory,
    layoutSymmetryOfferDismissed, setLayoutSymmetryOfferDismissed, updateWiring,
  } = useProject();
  const symmetry = layoutSymmetry || null;
  const mirrorFocusId = useMirrorEchoFocus();
  const sidePlaces = useMemo(() => symmetryStripPlaces(symmetry), [symmetry]);
  // Wire arrows keep the plain GPIO colour; everything else at rest takes the
  // panel's tint (layer colour in Arrange, alternating GPIO tone in Wiring).
  const gpioStripColors = useMemo(() => new Map(
    strips.map(strip => [strip.id, schematicStripColor(strip, gpioColors)]),
  ), [strips, gpioColors]);
  const schematicColors = useMemo(() => {
    if (!(stripTints instanceof Map)) return gpioStripColors;
    return new Map(strips.map(strip => [strip.id, stripTints.get(strip.id) || gpioStripColors.get(strip.id)]));
  }, [strips, gpioStripColors, stripTints]);
  // Twins are drawn here but are not hardware: symmetry, overlays and flows read `hardware`.
  const hardware = useMemo(() => physicalStrips(strips), [strips]);
  const axisLine = useMemo(() => symmetryAxisLine(symmetry, hardware.filter(strip => !hidden[strip.id])), [symmetry, hardware, hidden]);
  const {
    effectiveShowLight: lightShown, effectiveGlowMode, glowStdDev,
    showLeds: ledsShown, frameStore, layoutPreviewError, retryLayoutPreview, stripSamples: previewSamples, stripArrows,
    patternDrop = null, patternLanded = null, wiringMarker = null, wiringLightSource = null,
  } = lightPreview;
  const previewNotice = layoutPreviewError && !layoutPreviewError.waiting ? layoutPreviewNotice(layoutPreviewError) : null;
  const plainFrame = useFrameStore(frameStore);
  const patternFrame = useTimelinePicture() || plainFrame;
  // A pattern that just landed shows for LANDED_RUN_MS, then its token is spent.
  const [spentLandToken, setSpentLandToken] = useState(null);
  // How bright the LEDs look on the canvas (view only; the card is not changed).
  const [ledLevel, setLedLevel] = useState(readLedPreviewLevel);
  useEffect(() => {
    const follow = event => setLedLevel(event.detail?.level || readLedPreviewLevel());
    window.addEventListener(LED_PREVIEW_EVENT, follow);
    return () => window.removeEventListener(LED_PREVIEW_EVENT, follow);
  }, []);
  const ledGlow = ledPreviewLevel(ledLevel).glow;
  // View > Show artboard (view only).
  const [artboardShown, setArtboardShown] = useState(readArtboardShown);
  useEffect(() => {
    const follow = event => setArtboardShown(event.detail?.shown ?? readArtboardShown());
    window.addEventListener(ARTBOARD_EVENT, follow);
    return () => window.removeEventListener(ARTBOARD_EVENT, follow);
  }, []);
  const landedToken = patternLanded?.token ?? null;
  useEffect(() => {
    if (landedToken == null) return undefined;
    const timer = window.setTimeout(() => setSpentLandToken(landedToken), LANDED_RUN_MS);
    return () => window.clearTimeout(timer);
  }, [landedToken]);
  const landedNow = patternLanded && patternLanded.token !== spentLandToken ? patternLanded : null;
  const dropHoverIds = useMemo(() => new Set(patternDrop?.hoverStripIds || []), [patternDrop]);
  // Hovering a row in the Layers panel lights its strips softly here, so the
  // list and the artwork read as one thing.
  const [rowHoverIds, setRowHoverIds] = useState(() => new Set());
  useEffect(() => {
    const onRowHover = event => setRowHoverIds(new Set(event.detail?.stripIds || []));
    window.addEventListener('lw:row-hover', onRowHover);
    return () => window.removeEventListener('lw:row-hover', onRowHover);
  }, []);
  // A placed look being tried on the artwork takes over the LED colours: each
  // dot shows the colour under it in the frame (lib/placedLook.js).
  // The older inspector's try-out (a build switch) still takes over every LED.
  const placedLook = usePlacedLookPreview();
  const placedActive = Boolean(placedLook) && draw.mode === 'draw' && !draw.drawMode;
  // The open arrangement's overlays play over the strip patterns: inside a
  // frame the picture mixes in, outside it the patterns keep playing.
  const overlayCanvas = useOverlayCanvas({ strips: hardware, enabled: !placedActive && draw.mode === 'draw' && !draw.drawMode });
  const overlayActive = overlayCanvas.active;
  const overlaySnap = useMemo(() => ({ strips: hardware.filter(strip => !hidden[strip.id]), artboard: parsedVb(viewBox) }), [hardware, hidden, viewBox]);
  // The selected layer's flow: an arrow or a centre dot to drag.
  const flowCanvas = useFlowCanvas({ strips: hardware, enabled: draw.mode === 'draw' && !draw.drawMode });
  const placedTime = usePlacedLookClock(placedActive || overlayActive);
  const placedFrame = useMemo(
    () => (placedActive ? placedLookFrame(placedLook, hardware.filter(strip => !hidden[strip.id]), placedTime, { symmetry }).byStrip : null),
    [placedActive, placedLook, hardware, hidden, placedTime, symmetry],
  );
  // Trails remember the frames before (lib/overlayEffects.js); the canvas
  // keeps that memory, and Live reads the same frame.
  const overlayTrailsRef = useRef(null);
  overlayTrailsRef.current ||= createOverlayTrails();
  const comparing = overlayActive && overlayCanvas.showing !== overlayCanvas.placed;
  const previewTrails = useMemo(() => comparing ? createOverlayTrails() : null, [comparing]);
  const overlayFrames = useMemo(
    () => (overlayActive && overlayCanvas.showing.length
      ? layoutOverlayFrames({
        baseByStrip: patternFrame, strips: hardware.filter(strip => !hidden[strip.id]),
        placed: overlayCanvas.placed, showing: overlayCanvas.showing, previewTrails,
        t: placedTime, symmetry, grouping: overlayCanvas.grouping, trails: overlayTrailsRef.current,
        stripCurve: overlayCanvas.stripCurve,
      })
      : null),
    [overlayActive, overlayCanvas.showing, overlayCanvas.placed, overlayCanvas.grouping, overlayCanvas.stripCurve, previewTrails, patternFrame, hardware, hidden, placedTime, symmetry],
  );
  const overlayFrame = overlayFrames?.playing;
  // Paint live: the light drawn under the finger mixes over everything above,
  // as Add light, exactly as the take will play (lib/paintTake.js).
  const paint = usePaintLive();
  const compsView = useCompsView();
  // The piece is drawn as a circle when its lights sit in one.
  const pieceRound = useMemo(() => pieceShape(strips.filter(strip => !strip.twinOf), viewBox) === 'round', [strips, viewBox]);
  const paintOn = paint.active && draw.mode === 'draw' && !draw.drawMode;
  const paintNow = usePaintLiveClock(paintOn);
  const paintStrips = useMemo(() => hardware.filter(strip => !hidden[strip.id]), [hardware, hidden]);
  const compArt = useMemo(() => [...paintStrips, ...shownTwins(strips, hidden)], [paintStrips, strips, hidden]);
  const paintBounds = useMemo(() => (paintOn ? ledBounds(paintStrips) : null), [paintOn, paintStrips]);
  const paintOverlay = useMemo(
    () => normalizeOverlay({ id: 'paint-live', picture: takePicture(LIVE_TAKE_ID, paint.fold, 0), blend: 'add', amount: 1 }),
    [paint.fold],
  );
  const paintFrame = useMemo(() => {
    if (!paintOn) return null;
    const live = paintLiveAt(paintNow);
    if (!live) return null;
    return mixOverlays({ baseByStrip: overlayFrame || patternFrame, overlays: [paintOverlay], strips: paintStrips, t: live.seconds, stripCurve: overlayCanvas.stripCurve });
  }, [paintOn, paintNow, paintOverlay, paintStrips, overlayFrame, patternFrame, overlayCanvas.stripCurve]);
  // Auditioning a comp (hover in the Comps strip) or fading from the one that was playing.
  const compStage = useCompStage({ strips: paintStrips, base: paintFrame || placedFrame || overlayFrame || patternFrame, enabled: draw.mode === 'draw' && !draw.drawMode && !paintOn });
  // (The look designer used to colour these dots too; it lives in Looks › Design now.)
  const wirePicture = useMemo(() => wiringLightSource ? wiringDisplayFrame(wiringMarker, strips, hidden) : null,
    [wiringLightSource, wiringMarker, strips, hidden]);
  // A test lights the actual LED positions even if the pattern preview is off.
  const stripSamples = useMemo(() => wirePicture && effectiveGlowMode !== 'dots'
    ? Object.fromEntries(strips.map(strip => [strip.id, strip.pixels])) : previewSamples,
  [wirePicture, effectiveGlowMode, strips, previewSamples]);
  const litActive = !wirePicture && (placedActive || overlayActive || paintOn || Boolean(compStage));
  const effectiveShowLight = Boolean(wirePicture) || litActive || lightShown;
  const showLeds = Boolean(wirePicture) || litActive || ledsShown;
  // Stage's sources (music, voice, room, breath) go on last, so the screen and the
  // strip get one frame. Where each light sits is measured once per drawing.
  const stagePlaceCache = useRef({ strips: null, places: [] });
  const drawnFrame = compStage?.playing || paintFrame || placedFrame || overlayFrame || patternFrame;
  const stageFrame = useMemo(() => {
    if (!paintOn || !stageLightActive()) return drawnFrame;
    const cache = stagePlaceCache.current;
    if (cache.strips !== paintStrips) {
      cache.strips = paintStrips;
      cache.places = stagePlaces(paintStrips.flatMap(strip => strip.pixels || []));
    }
    return applyStageLightToFrame(drawnFrame, paintStrips, cache.places, paintNow);
  }, [paintOn, paintNow, drawnFrame, paintStrips]);
  // A twin shows its source's colours, LED for LED in the same order.
  const arrangementFrame = useMemo(() => withTwinFrames(stageFrame, strips), [stageFrame, strips]);
  // Wiring, comp hover and temporary overlay comparisons only replace the
  // picture on screen. Keep them out of Arrange's live stream and the recorder.
  if (liveFrameRef) liveFrameRef.current = arrangementFrame;
  const preview = compStage ? compStage.hover : !paintOn && overlayFrames?.preview;
  const previewFrame = useMemo(() => preview ? withTwinFrames(preview, strips) : null, [preview, strips]);
  const layoutPatternFrame = wirePicture || previewFrame || arrangementFrame;
  const {
    wireOverlayMode, visibleWirePathCanvasSegments, wireRouteJumps, wireCutMarkers,
    svgWireGeometry, svgWireSource, svgWireMessage, activateSvgWirePort, cancelSvgWire,
    wiring, compiledWiring, selectedWiringRunId, onSeamMove,
    firstLedPicker, onFirstLedPick, countChipStripId = null, reverseInfo = null, onStripReverse = null, wireTools = null,
    kaleidoscopeEditor, onKaleidoscopeLedPick, onKaleidoscopeSelectPoint,
  } = wire;
  // A trial switch between three ways of drawing the pixels (LedStyles.jsx).
  const [ledStyle] = useState(readLedStyle);
  const shownStrips = useMemo(() => strips.filter(strip => !hidden[strip.id]), [strips, hidden]);
  const ledSpacing = useMemo(() => piecePitch(shownStrips), [shownStrips]);
  // A large piece paints its light on bitmaps (LedCanvas.jsx): same picture, far less for the browser to do.
  const canvasLights = useMemo(() => ledStyle === 'chip' && canvasLightsSupported()
    && shownStrips.reduce((sum, strip) => sum + (strip.pixels?.length || 0), 0) >= CANVAS_LIGHTS_MIN_LEDS, [ledStyle, shownStrips]);
  const markedStrips = useMemo(() => (canvasLights && wiringMarker ? shownStrips.filter(strip => hasMarkerLight(wiringMarker.get(strip.id))) : []), [canvasLights, wiringMarker, shownStrips]);
  function restingColor(stripId, ledIndex) {
    if (stripTints instanceof Map && stripTints.has(stripId)) return stripTints.get(stripId);
    const routes = gpioColors.stripColors.get(stripId);
    if (routes?.length > 1) {
      const route = routes.find(({ runs }) => runs.some(({ source }) =>
        ledIndex >= Math.min(source.from, source.to) && ledIndex <= Math.max(source.from, source.to)));
      if (route) return route.color;
    }
    return schematicColors.get(stripId);
  }
  const selectedPhysicalRun = wiring?.runs?.find(run => run.id === selectedWiringRunId);
  const selectedPhysicalStrip = strips.find(strip => strip.id === selectedPhysicalRun?.source?.stripId);
  const selectedClosedStrip = strips.find(strip => strip.id === selStripId && (strip.closed || strip.isClosed) && !hidden[strip.id]);
  const source = selectedPhysicalRun?.source;
  const step = selectedPhysicalRun?.physicalDirection === 'source-reverse' ? -1 : 1;
  const selectedSeamLed = selectedPhysicalRun?.seamLed ?? (step < 0 ? source?.to : source?.from);
  const selectedSeamPoint = selectedPhysicalStrip?.pixels?.[selectedSeamLed];
  // Use the drawn coordinates in wiring order. A closed path can place its
  // first and last samples at the same point, so skip coincident samples.
  let dataAngle = null;
  if (selectedSeamPoint && source) {
    let nextLed = selectedSeamLed;
    for (let offset = 0; offset < source.to - source.from; offset++) {
      nextLed += step;
      if (nextLed < source.from) nextLed = source.to;
      if (nextLed > source.to) nextLed = source.from;
      const nextPoint = selectedPhysicalStrip.pixels[nextLed];
      if (!nextPoint) break;
      const dx = nextPoint.x - selectedSeamPoint.x;
      const dy = nextPoint.y - selectedSeamPoint.y;
      if (!dx && !dy) continue;
      dataAngle = Math.atan2(dy, dx) * 180 / Math.PI;
      break;
    }
  }
  const { mode, drawMode, waypoints, ghostPt, ghostD } = draw;
  // Wall view steps aside while drawing, picking an LED or looking at every comp: those need the chips.
  const wallView = Boolean(chrome?.wallView) && mode === 'draw' && !drawMode && !firstLedPicker && !kaleidoscopeEditor
    && !addStrip?.open && compsView !== 'all';
  const showSvgWiring = mode === 'draw' && !showOnly && !drawMode && !litActive && !firstLedPicker && !kaleidoscopeEditor;
  const selectedSvgPort = svgWireGeometry?.ports.get(selStripId);
  const selectedHasSvgPorts = showSvgWiring && selectedSvgPort && [...svgWireGeometry.ports.values()].some(port =>
    port.stripId !== selStripId && port.layerId === selectedSvgPort.layerId && port.outputId === selectedSvgPort.outputId);
  const canDragStrip = mode === 'draw' && !drawMode && !firstLedPicker && !kaleidoscopeEditor && wireOverlayMode !== 'chop';
  // The offer is worked out only while it could be shown.
  const offerPossible = mode === 'draw' && !drawMode && !symmetry && !layoutSymmetryOfferDismissed
    && typeof setLayoutSymmetry === 'function' && hardware.length >= 2;
  const offer = useMemo(() => {
    if (!offerPossible) return null;
    const box = svgText ? parsedVb(viewBox) : null;
    const eligible = hardware.filter(strip => !reflectionEditorPoints(strip).length);
    const suggestion = suggestSymmetry(eligible, 2, box ? { centre: { x: box.x + box.w / 2, y: box.y + box.h / 2 } } : null);
    return worthOffering(suggestion, id => connectedFamilyForStrip(sectionFamilies, id)?.id || null) ? suggestion : null;
  }, [offerPossible, hardware, svgText, viewBox, sectionFamilies]);
  const applyOffer = () => {
    if (!offer) return;
    pushLayoutHistory?.();
    setLayoutSymmetry({ ...setSymmetryFold(null, 2, hardware, offer), orientation: offer.orientation });
  };
  const baseBounds = parsedVb(viewBox);
  const renderedBounds = parsedVb(computedViewBox);
  // The base viewBox scale keeps overlay dimensions tied to artwork units;
  // compensate for the current camera bounds so selection affordances retain
  // their intended screen weight when zooming out.
  const selectionVbScale = vbScale * Math.max(
    renderedBounds.w / baseBounds.w,
    renderedBounds.h / baseBounds.h,
  );
  const {
    isEditingGesture, isPanning, rubberBand, movingStripIds, selectionBox, rotateDrag, scaleDrag, pivot, boundingBox = true, showSelection = true, stripEndHandles, endDrag,
    reflectDrag = null, reflectPending = null, applyReflect, cancelReflect,
    stripPop = null, closeStripPop, chooseStripPop,
    dragOver, cursorSvgPt, zoom, hoveredSubPathId,
    tool = 'select', spaceHeld = false, altHeld = false, guides = [], note = null,
  } = interaction;
  const {
    handleSvgClick, handleSvgDblClick, handleSvgMouseMove, handleSvgMouseDown,
    handleSvgMouseUp, handleSvgMouseLeave, handleContextMenu, handleWheel,
    handleDragOver, handleDragLeave, handleDrop,
    startStripMove, startSelectionRotate, startSelectionScale, startStripEndDrag, chopStripAtEvent, toggleStripSel, selectStrip, openStripPop,
    togglePathSelection, setHoveredLayerId, setHoveredSubPathId,
    onFitBoard, onNoteUndo, viewOptions, viewItems,
    onZoomBy = null, // set where the toolbar has no zoom buttons: Zoom out and Zoom in stand beside Fit
  } = interactionHandlers;
  // The middle line shows while a choice in the double-click box points at it.
  const [popSide, setPopSide] = useState(null);
  const popLine = stripPop?.sides.find(side => side.id === popSide)?.line || null;
  // Status bar readouts: the cursor in millimetres from the artboard's corner, and the selection in words.
  const cursorMm = useMemo(() => {
    const mm = Number(chrome?.pxPerMm);
    if (!chrome || !cursorSvgPt || !(mm > 0)) return null;
    const vb = parsedVb(viewBox);
    return { x: Math.round((cursorSvgPt.x - vb.x) / mm), y: Math.round((cursorSvgPt.y - vb.y) / mm) };
  }, [chrome, cursorSvgPt, viewBox]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectionSummary = useMemo(() => {
    const ids = new Set([...(selectedStripIds || []), selStripId].filter(Boolean));
    if (ids.size === 0) return pathSel?.length ? `${pathSel.length} ${pathSel.length === 1 ? 'path' : 'paths'} selected` : 'No selection';
    const chosen = strips.filter(strip => ids.has(strip.id));
    const leds = chosen.reduce((sum, strip) => sum + (Number(strip.pixelCount) || 0), 0);
    if (chosen.length === 1) return `${chosen[0].name} · ${leds} ${leds === 1 ? 'LED' : 'LEDs'}`;
    return `${chosen.length} strips · ${leds.toLocaleString()} LEDs`;
  }, [selectedStripIds, selStripId, pathSel, strips]);
  // Wiring tools: a press may start a jumper, flip a strip, find it or join two.
  const wirePrefs = useWirePrefs();
  const wiringToolsOn = Boolean(wireTools?.enabled) && draw.mode === 'draw';
  const wireGestures = useWireToolGestures({
    enabled: wiringToolsOn, tool, locked: Boolean(wireTools?.locked), svgRef, compiled: compiledWiring, updateWiring,
    actionsRef: wireTools?.actionsRef, selectStrip,
  });
  const [hoverStripId, setHoverStripId] = useState(null);
  // Join is one tool in both modes: a click on one strip, then on another.
  const join = useJoinTool({
    enabled: tool === 'join' && draw.mode === 'draw', strips, wiring, locked: wireTools?.joinLocked, joinStrips: wireTools?.joinStrips,
    selectStrip, showNote: wireTools?.showNote, hoverStripId, cursor: cursorSvgPt,
  });
  const wireHint = join.hint || (wiringToolsOn ? (wireGestures.problem || WIRING_TOOL_HINTS[tool] || '') : CANVAS_TOOL_HINTS[tool] || '');
  // The cursor the tool or held key asks for, over everything on the canvas.
  // Null leaves each element its usual one (a strip's grab, a path's pointer).
  const toolCursor = isPanning ? 'grabbing'
    : spaceHeld || tool === 'hand' ? 'grab'
      : tool === 'zoom' ? (altHeld ? 'zoom-out' : 'zoom-in')
        : tool === 'scissors' || tool === 'join' || tool === 'rotate' || tool === 'reflect' || (wiringToolsOn && tool !== 'select') ? 'crosshair'
          : null;
  const copyCursor = altHeld && tool === 'select' && mode === 'draw' ? 'copy' : null;
  const [viewportSize, setViewportSize] = useState({ width: 640, height: 480 });
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => setViewportSize({ width: svg.clientWidth || 640, height: svg.clientHeight || 480 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [svgRef]);
  // Pinch and ctrl-scroll zoom the canvas, never the browser page. React's
  // onWheel is passive, so its preventDefault cannot stop the page zoom; a
  // native listener on the whole viewport can. Safari's pinch arrives as
  // gesture events instead of ctrl-wheel, so those are taken too.
  const wheelHandlerRef = useRef(handleWheel);
  wheelHandlerRef.current = handleWheel;
  useEffect(() => {
    const viewport = vpRef.current;
    if (!viewport) return undefined;
    const onWheel = event => wheelHandlerRef.current?.(event);
    let lastScale = 1;
    const onGestureStart = event => { event.preventDefault(); lastScale = 1; };
    const onGestureChange = event => {
      event.preventDefault();
      // On a touch screen the two fingers are already followed (useTouchNavigation).
      if (viewport.hasAttribute('data-two-fingers')) return;
      const scale = Number(event.scale);
      if (!Number.isFinite(scale) || scale <= 0) return;
      const step = scale / lastScale;
      lastScale = scale;
      // Same shape as a wheel event so the anchor follows the fingers.
      wheelHandlerRef.current?.({
        preventDefault() {}, clientX: event.clientX, clientY: event.clientY,
        ctrlKey: true, deltaX: 0, deltaY: -Math.log(step) / 0.0008, deltaMode: 0,
      });
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('gesturestart', onGestureStart, { passive: false });
    viewport.addEventListener('gesturechange', onGestureChange, { passive: false });
    viewport.addEventListener('gestureend', onGestureStart, { passive: false });
    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('gesturestart', onGestureStart);
      viewport.removeEventListener('gesturechange', onGestureChange);
      viewport.removeEventListener('gestureend', onGestureStart);
    };
  }, [vpRef]);
  const annotationScale = Math.max(renderedBounds.w / viewportSize.width, renderedBounds.h / viewportSize.height);
  // Light keeps its on-screen size once zoomed in past the fit, so close up the LEDs stay
  // the thing you see instead of drowning in a wash that grows with the zoom.
  const lightPx = Math.min(vbScale, annotationScale * LIGHT_SCREEN_PX);
  // What a lit strip throws around itself, when nothing else is colouring the lights.
  const ambientShown = effectiveShowLight && !litActive && !wallView;
  const roundLitStrips = useMemo(() => shownStrips.filter(strip => stripFacingAngle(strip) === null), [shownStrips]);
  const showLedDots = Boolean((showLeds || firstLedPicker || kaleidoscopeEditor) && !isEditingGesture);
  const selectedStripIdSet = useMemo(() => new Set(selectedStripIds), [selectedStripIds]);
  // A selected strip is drawn in its layer's colour (the bar on its Layers row). Strips of
  // several layers keep their own outlines; the box around them is neutral.
  const selectionColorOf = useCallback(stripId => selectionTint(
    stripTints instanceof Map && stripTints.has(stripId) ? stripTints.get(stripId) : schematicColors.get(stripId),
  ), [stripTints, schematicColors]);
  const selectionBoxColor = useMemo(() => {
    const colors = new Set([...selectedStripIdSet].map(selectionColorOf));
    return colors.size === 1 ? [...colors][0] : 'var(--text-mid)';
  }, [selectedStripIdSet, selectionColorOf]);
  const selectedDotRadius = annotationScale * 5.8;
  const selectedBloomRadius = Math.max(vbScale * 3.1, annotationScale * 4.5);
  // True when the wiring aid paints this strip (white, blue first, red last).
  const markerShows = id => Boolean(wiringMarker?.get(id)?.some(mark => mark !== 'dim'));
  const selectedLedOutlines = useMemo(() => {
    if (!showLedDots || !selectedStripIdSet.size) return [];
    const widest = selectedDotRadius + annotationScale * 1.1;
    return strips
      .filter(strip => selectedStripIdSet.has(strip.id) && !hidden[strip.id] && strip.pixels.length > 0)
      .map(strip => {
        // Each ring stays inside its own pixel's share of the strip, so
        // neighbours never touch and every pixel can be counted.
        const [first, second] = strip.pixels;
        const pitch = second ? Math.hypot(second.x - first.x, second.y - first.y) : Infinity;
        const radius = Math.max(annotationScale * 2.6, Math.min(widest, pitch * 0.36));
        const arc = `a ${radius} ${radius} 0 1 0 ${radius * 2} 0 a ${radius} ${radius} 0 1 0 ${-radius * 2} 0 Z`;
        return {
          id: strip.id,
          path: strip.pixels.map(pixel => `M ${pixel.x - radius} ${pixel.y} ${arc}`).join(' '),
          // One line through the strip's pixels: the selection reads as a band
          // along the strip, not a ring around every light.
          band: strip.pixels.map((pixel, index) => `${index ? 'L' : 'M'} ${pixel.x} ${pixel.y}`).join(' '),
          bandWidth: radius * 2.6,
        };
      });
  }, [showLedDots, selectedStripIdSet, selectedDotRadius, annotationScale, strips, hidden]);
  // The path is the drag/select target behind the LED dots. Keep its corridor
  // usable in screen pixels when the camera is zoomed far out; artwork geometry
  // and the LED positions themselves remain unchanged.
  const stripHitStrokeWidth = !drawMode && !firstLedPicker && !kaleidoscopeEditor && wireOverlayMode !== 'chop'
    ? Math.max(18, annotationScale * 22)
    : 18;
  const labelBounds = {
    x: renderedBounds.x - (viewportSize.width * annotationScale - renderedBounds.w) / 2,
    y: renderedBounds.y - (viewportSize.height * annotationScale - renderedBounds.h) / 2,
    w: viewportSize.width * annotationScale,
    h: viewportSize.height * annotationScale,
  };
  // Names are not drawn on every strip any more: each strip has a small numbered
  // dot at its first light, and a name chip shows for the selected and the hovered strip.
  // While the pointer is in a side panel or the timeline the selected strip only wears a thin outline beside it,
  // so the lights can be watched while swatches are changed. The box, handles, name chip, LED 1 callout and the
  // band come back when the pointer is over the canvas, and stay during any drag. "Show selection on canvas"
  // off keeps the thin outline even then.
  const [pointerOverCanvas, setPointerOverCanvas] = useState(false);
  const draggingOnCanvas = Boolean(isEditingGesture || rotateDrag || scaleDrag || endDrag || reflectDrag);
  const proto = window.localStorage.getItem('sel_proto') || '';
  const back = id => (proto === 'C' && selectedStripIdSet.size && !selectedStripIdSet.has(id) ? 0.36 : 1);
  const selectionEdges = !proto && showSelection && (pointerOverCanvas || draggingOnCanvas);
  const calloutShown = showSelection && (draggingOnCanvas || (Boolean(hoverStripId) && (hoverStripId === selStripId || selectedStripIdSet.has(hoverStripId))));
  // The middle of everything that is showing: name chips sit away from it.
  const pieceCentre = useMemo(() => {
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const strip of strips) {
      if (hidden[strip.id]) continue;
      for (const p of strip.pixels || []) {
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      }
    }
    return Number.isFinite(minX) ? { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } : null;
  }, [strips, hidden]);
  // A strip's number dot sits DOT_REACH screen px before its LED 1. On a
  // contiguous run zoomed far out that lands on the neighbouring strip's LEDs
  // and would take their clicks and drags. Those dots stay drawn but stop
  // catching the pointer, so the LED beneath selects and moves its own strip.
  const stripDotsOverLeds = useMemo(() => {
    const covered = new Set();
    if (!showLeds) return covered;
    const reach = annotationScale * 12;
    const live = strips.filter(s => !hidden[s.id] && s.pixels?.length > 0);
    for (const s of live) {
      const dot = stripDotAt(s, annotationScale);
      const hit = live.some(other => other.id !== s.id && other.pixels.some(px => Math.hypot(px.x - dot.x, px.y - dot.y) < reach));
      if (hit) covered.add(s.id);
    }
    return covered;
  }, [strips, hidden, annotationScale, showLeds]);
  const labelsShown = (!isEditingGesture || movingStripIds.length > 0) && showLeds;

  // ── Symmetry by eye ────────────────────────────────────────────────────────
  // After a number of sides is chosen, side 1's strips are drawn again on
  // every other side in amber. The right number and centre put each copy on a
  // real strip; a wrong one leaves doubled lines. The centre mark drags, and
  // letting go places the strips into sides again about the new centre.
  const symmetryFocus = useSymmetryFocus();
  const focusActive = Boolean(symmetryFocus && symmetry && mode === 'draw' && !drawMode && typeof setLayoutSymmetry === 'function');
  useEffect(() => { if (!symmetry && symmetryFocus) setSymmetryFocus(null); }, [symmetry, symmetryFocus]);
  const focusFold = focusActive ? symmetry.fold : 0;
  const focusStrips = useMemo(
    () => (focusActive ? hardware.filter(strip => !hidden[strip.id] && !reflectionEditorPoints(strip).length) : []),
    [focusActive, hardware, hidden],
  );
  const focusHome = useMemo(() => {
    if (!focusActive) return null;
    const box = svgText && viewBox ? parsedVb(viewBox) : null;
    const suggestion = suggestSymmetry(focusStrips, focusFold, box ? { centre: { x: box.x + box.w / 2, y: box.y + box.h / 2 } } : null);
    return { suggestion, centre: suggestion?.centre || stripsBoundsCentre(focusStrips) };
  }, [focusActive, focusStrips, focusFold, svgText, viewBox]);
  const focusCentre = focusActive ? (symmetryFocus.centre || focusHome?.centre || null) : null;
  const focusSuggestion = useMemo(() => {
    if (!focusActive || !focusCentre) return null;
    return symmetryFocus.centre
      ? suggestSymmetry(focusStrips, focusFold, { centre: focusCentre, pinned: true })
      : focusHome?.suggestion || null;
  }, [focusActive, focusCentre, symmetryFocus, focusStrips, focusFold, focusHome]);
  const focusFits = focusSuggestion?.confidence === 'high' && focusSuggestion.matched.length > 0;
  const focusCopies = useMemo(
    () => (focusActive && focusCentre ? symmetryEchoes(focusStrips, symmetry, focusCentre).copies : []),
    [focusActive, focusCentre, focusStrips, symmetry],
  );
  const placeSidesAbout = centre => {
    const suggestion = centre
      ? suggestSymmetry(focusStrips, focusFold, { centre, pinned: true })
      : focusHome?.suggestion;
    if (!suggestion) return;
    const next = { ...setSymmetryFold(symmetry, focusFold, hardware, suggestion), orientation: suggestion.orientation };
    if (JSON.stringify(next) === JSON.stringify(symmetry)) return;
    pushLayoutHistory?.();
    setLayoutSymmetry(next);
  };
  const centreDragRef = useRef(false);
  const centreFromEvent = event => {
    const matrix = svgRef.current?.getScreenCTM()?.inverse();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    const home = focusHome?.centre;
    // Close to where Studio put it is where Studio put it.
    if (home && Math.hypot(point.x - home.x, point.y - home.y) < annotationScale * 8) return null;
    return { x: point.x, y: point.y };
  };
  const centreHandlers = {
    onPointerDown: event => {
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      centreDragRef.current = true;
    },
    onPointerMove: event => {
      if (!centreDragRef.current) return;
      setSymmetryFocus({ centre: centreFromEvent(event) });
    },
    onPointerUp: event => {
      if (!centreDragRef.current) return;
      centreDragRef.current = false;
      const centre = centreFromEvent(event);
      setSymmetryFocus({ centre });
      placeSidesAbout(centre);
    },
    onPointerCancel: () => { centreDragRef.current = false; },
    onClick: event => event.stopPropagation(),
    onKeyDown: event => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!step || !focusCentre) return;
      event.preventDefault();
      const nudge = annotationScale * (event.shiftKey ? 10 : 2);
      const centre = { x: focusCentre.x + step[0] * nudge, y: focusCentre.y + step[1] * nudge };
      setSymmetryFocus({ centre });
      placeSidesAbout(centre);
    },
  };
  // The pulse: each side lit in turn, once around. Uneven steps (a side with
  // more or fewer strips than the last) show a wrong fit without reading.
  const [pulseSide, setPulseSide] = useState(null);
  const pulseTimersRef = useRef([]);
  const stopPulse = () => { pulseTimersRef.current.forEach(clearTimeout); pulseTimersRef.current = []; };
  useEffect(() => stopPulse, []);
  const runPulse = () => {
    stopPulse();
    const count = symmetry?.sides?.length || 0;
    for (let index = 0; index <= count; index += 1) {
      pulseTimersRef.current.push(setTimeout(() => setPulseSide(index < count ? index : null), index * 330));
    }
  };
  const pulseStripIds = focusActive && pulseSide !== null ? new Set(symmetry.sides[pulseSide]?.stripIds || []) : null;
  const polyline = points => points.map(point => `${point.x},${point.y}`).join(' ');
  // The canvas is where Tab, Space and the tool keys are meant for, so a press
  // on it takes focus. Fields, buttons and links keep their own. This runs on
  // the capture phase because a strip press stops the event further down.
  const FIELD_SELECTOR = 'input, textarea, select, button, a, [contenteditable="true"], [role="slider"]';
  const focusViewport = event => {
    if (event.button !== 0 || event.target.closest?.(FIELD_SELECTOR)) return;
    vpRef.current?.focus({ preventScroll: true });
  };
  // With the Hand or Zoom tool a click is never a pick: it must not reach a strip.
  const stopToolClick = event => { event.stopPropagation(); event.preventDefault(); };
  const handleCanvasPointerDown = event => {
    if (!firstLedPicker) {
      if (!spaceRef.current && join.onPointerDown(event)) return;
      if (wireGestures.onPointerDown(event)) return;
      handleSvgMouseDown(event);
      return;
    }
    const svg = svgRef.current;
    const strip = strips.find(item => item.id === firstLedPicker.stripId);
    const matrix = svg?.getScreenCTM()?.inverse();
    if (!strip?.pixels?.length || !matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    let nearest = null;
    strip.pixels.forEach((pixel, index) => {
      const distance = Math.hypot(point.x - pixel.x, point.y - pixel.y);
      if (distance <= vbScale * 20 && (!nearest || distance < nearest.distance)) {
        nearest = { index, distance };
      }
    });
    if (!nearest) return;
    event.preventDefault();
    event.stopPropagation();
    onFirstLedPick(strip.id, nearest.index);
  };
  return (
        <main className={`body${chrome?.controlBar ? ' has-control-bar' : ''}${chrome?.rulers ? ' has-rulers' : ''}${chrome ? ' has-status-bar' : ''}${chrome && !artboardShown ? ' no-artboard' : ''}${lightShown ? ' is-lit' : ''}${wallView ? ' is-wall-view' : ''}`} data-led-level={ledLevel}>
        {chrome?.controlBar && <div className="lw-control-slot" data-testid="control-bar-slot" ref={chrome.onControlSlot}>{paintOn && <PaintLiveBar strips={paintStrips}/>}</div>}
        {chrome?.rulers && <CanvasRulers svgRef={svgRef} stageRef={stageRef} viewBox={viewBox} pxPerMm={chrome.pxPerMm} projectId={chrome.projectId}/>}
        <div className="dotgrid"/>
        <div className="stage" ref={stageRef} data-testid="layout-stage" data-pointer-over={pointerOverCanvas || undefined}
             onPointerEnter={() => setPointerOverCanvas(true)} onPointerLeave={() => setPointerOverCanvas(false)}>
        {!wirePicture && previewNotice && (
          <div role="status" data-testid="layout-preview-error" title={previewNotice.title} style={{
            position: 'absolute', top: 70, left: 10, maxWidth: 'calc(100% - 20px)', zIndex: 12,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
            padding: '6px 10px', background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 6,
          }}>
            <span>Light preview stopped. {previewNotice.detail}</span>
            <button type="button" className="btn" onClick={retryLayoutPreview}>Retry</button>
          </div>
        )}
        {/* Viewport */}
        <div
          ref={vpRef}
          className={`lw-viewport${dragOver ? ' lw-viewport--drop' : ''}`}
          tabIndex={-1}
          style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)', placeItems: 'center', cursor: toolCursor || 'default', outline: 'none' }}
          onPointerDownCapture={focusViewport}
          onMouseDown={event => {
            // Keep that focus: the browser would move it to the strip or path pressed.
            if (event.button !== 0 || event.target.closest?.(FIELD_SELECTOR)) return;
            event.preventDefault();
          }}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {dragOver && (
            <div style={{
              position: 'absolute', inset: 12, border: '2px dashed var(--accent)',
              borderRadius: 8, pointerEvents: 'none', zIndex: 10,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'var(--accent-soft)',
            }}>
              <span style={{ color: 'var(--accent)', fontSize: 'var(--fs-md)', fontWeight: 500 }}>Drop SVG here</span>
            </div>
          )}
          {wallView && <WallView svgRef={svgRef} camera={computedViewBox} size={viewportSize} layers={layers} strips={strips} stack={chrome.stack} hidden={hidden}
                                 frame={effectiveShowLight ? layoutPatternFrame : null} pxPerMm={chrome.pxPerMm} theme={chrome.theme}/>}
          <svg
            ref={svgRef}
            data-light-source={wirePicture ? wiringLightSource : undefined}
            viewBox={computedViewBox}
            overflow="visible"
            preserveAspectRatio="xMidYMid meet"
            style={{
              width: '100%', height: '100%',
              maxWidth: '100%', maxHeight: '100%',
              aspectRatio: `${parsedVb(viewBox).w} / ${parsedVb(viewBox).h}`,
              objectFit: 'contain',
              transform: wiringToolsOn && wirePrefs.fromBehind ? 'scaleX(-1)' : undefined,
              cursor: rotateDrag ? ROTATE_CURSOR_VALUE : firstLedPicker ? 'crosshair' : drawMode || addStrip?.shapeToolActive ? 'crosshair' : rubberBand ? 'crosshair' : toolCursor || 'default',
            }}
            onClick={handleSvgClick}
            onClickCapture={tool !== 'select' && tool !== 'direct' ? stopToolClick : addStrip?.open ? addStrip.onClickCapture : undefined}
            onDoubleClick={handleSvgDblClick}
            onPointerMove={handleSvgMouseMove}
            onPointerDown={firstLedPicker ? undefined : handleCanvasPointerDown}
            onPointerDownCapture={firstLedPicker ? handleCanvasPointerDown : addStrip?.pointerToolActive ? addStrip.onPointerDownCapture : placedActive || overlayCanvas.selected ? event => {
              // The placed look leaves strip paths exposed. Space-drag through
              // its frame still belongs to the camera, even over a strip.
              if (spaceRef.current) {
                event.stopPropagation();
                handleSvgMouseDown(event);
                return;
              }
              // A strip and an overlay are not worked on at once: Delete takes what is marked.
              if (event.button === 0 && event.target.closest?.('[data-strip-path]')) selectOverlay(null);
            } : undefined}
            onPointerUp={handleSvgMouseUp}
            onPointerLeave={handleSvgMouseLeave}
            onContextMenu={handleContextMenu}
          >
            <defs>
              {effectiveGlowMode !== 'dots' && (
                <filter id="lw-led-bloom" x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur stdDeviation={glowStdDev}/>
                </filter>
              )}
              {/* Single filter for all ambient light — one blur op on the whole group, not per-element */}
              <filter id="lw-light-glow" x="-150%" y="-150%" width="400%" height="400%">
                <feGaussianBlur stdDeviation={lightPx * 4}/>
              </filter>
              {/* The wide, faint wash a lit strip throws on the wall around it. */}
              <filter id="lw-light-wash" x="-300%" y="-300%" width="700%" height="700%">
                <feGaussianBlur stdDeviation={lightPx * 14}/>
              </filter>
            </defs>

            {mode === 'wire' && compiledWiring && (
              <WiringCordOverlay compiled={compiledWiring} selectedRunId={selectedWiringRunId}/>
            )}

            {/* ── The artboard: the piece's own rectangle, lifted off the darker pasteboard ── */}
            {chrome && artboardShown && !wallView && (() => {
              const vb = parsedVb(viewBox);
              if (!(vb.w > 0 && vb.h > 0)) return null;
              const sheetPixels = Math.max(vb.w, vb.h) * (window.devicePixelRatio || 1) / annotationScale;
              const mm = Number(chrome.pxPerMm) > 0 ? Number(chrome.pxPerMm) : 0;
              // A dot every centimetre at the piece's real size; every 5 cm when that would crowd.
              const cm = mm * 10;
              const pitch = cm > 0 ? (cm / vbScale >= 9 ? cm : cm * 5) : 0;
              return (
                <g className="lw-artboard" data-testid="layout-artboard" pointerEvents="none"
                   data-no-shadow={sheetPixels > MAX_SHADOW_SIDE_PX || undefined}>
                  {pitch > 0 && (
                    <defs>
                      <pattern id="lw-artboard-grid" patternUnits="userSpaceOnUse" x={vb.x} y={vb.y} width={pitch} height={pitch}>
                        <circle cx="0" cy="0" r={vbScale * 0.9} className="lw-artboard-dot"/>
                      </pattern>
                    </defs>
                  )}
                  {pieceRound ? <>
                    <ellipse className="lw-artboard-sheet" cx={vb.x + vb.w / 2} cy={vb.y + vb.h / 2} rx={vb.w / 2} ry={vb.h / 2}/>
                    {pitch > 0 && <ellipse cx={vb.x + vb.w / 2} cy={vb.y + vb.h / 2} rx={vb.w / 2} ry={vb.h / 2} fill="url(#lw-artboard-grid)" className="lw-artboard-grid"/>}
                    <ellipse className="lw-artboard-edge" cx={vb.x + vb.w / 2} cy={vb.y + vb.h / 2} rx={vb.w / 2} ry={vb.h / 2} strokeWidth={vbScale}/>
                  </> : <>
                    <rect className="lw-artboard-sheet" x={vb.x} y={vb.y} width={vb.w} height={vb.h}/>
                    {pitch > 0 && <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="url(#lw-artboard-grid)" className="lw-artboard-grid"/>}
                    <rect className="lw-artboard-edge" x={vb.x} y={vb.y} width={vb.w} height={vb.h} strokeWidth={vbScale}/>
                  </>}
                </g>
              );
            })()}

            {/* ── Artwork background ── */}
            {artworkHTML && (
              <g ref={artworkRef}
                 style={{ pointerEvents: 'none', visibility: wallView ? 'hidden' : undefined, filter: 'saturate(3) brightness(1.4)', mixBlendMode: 'screen',
                          opacity: effectiveShowLight ? 0.18 : 1, transition: isEditingGesture ? 'none' : 'opacity 0.2s' }}
                 dangerouslySetInnerHTML={{ __html: artworkHTML }}/>
            )}
            {showSvgWiring && svgWireGeometry?.jumpers.length > 0 &&
              <SvgJumperLines jumpers={svgWireGeometry.jumpers} selected={selStripId} runColors={gpioColors.runColors}/>}

            {/* ── Selected layer glow (only when selected from panel, not canvas path-click) ── */}
            {selLayer && !selStripId && pathSel.length === 0 && (() => {
              const glowPaths = selLayer.subPaths?.length > 0
                ? selLayer.subPaths.map(sp => ({ id: sp.pathId, d: sp.pathData }))
                : [{ id: selLayer.layerId, d: selLayer.pathData }];
              return glowPaths.filter(p => p.d).map(p => (
                <g key={p.id} style={{ pointerEvents: 'none' }}>
                  <path d={p.d} stroke={gpioColors.pathColors.get(p.id) || gpioColors.layerColors.get(selLayer.layerId) || selLayer._color} strokeWidth="2" strokeOpacity={0.5} fill="none" strokeLinecap="round"/>
                  <path d={p.d} style={{ stroke: 'var(--accent)' }} strokeWidth="7" strokeOpacity={0.14} fill="none" strokeLinecap="round"/>
                  <path d={p.d} style={{ stroke: 'var(--accent-hi)' }} strokeWidth="3" strokeOpacity={0.6} fill="none" strokeLinecap="round"/>
                  <path d={p.d} stroke="white"   strokeWidth="1"  strokeOpacity={0.85} fill="none" strokeLinecap="round"/>
                </g>
              ));
            })()}

            {/* ── Hit paths — individual path selection (Draw mode only; Size/Wire
                   ignore artwork paths per the canvas behavior matrix) ── */}
            {mode === 'draw' && !drawMode && layers.map(l => {
              if (hidden[l.layerId] || !l.pathData) return null;
              const hasSubPaths = l.subPaths?.length > 0;
              const targets = hasSubPaths
                ? l.subPaths.map(sp => ({ pathId: sp.pathId, pathData: sp.pathData, name: sp.name, svgLength: sp.svgLength }))
                : [{ pathId: l.layerId, pathData: l.pathData, name: l.name, svgLength: l.svgLength }];
              return targets.map(t => {
                const entry = {
                  layerId: l.layerId, pathId: t.pathId, pathData: t.pathData,
                  name: hasSubPaths ? `${l.name} · ${t.name}` : l.name,
                  svgLength: t.svgLength,
                };
                return (
                  <path key={t.pathId} d={t.pathData}
                        data-vector-layer-id={l.layerId}
                        data-vector-path-id={t.pathId}
                        tabIndex="0"
                        role="button"
                        aria-label={`Select artwork vector ${entry.name}`}
                        fill="none" stroke="#fff" strokeOpacity="0.001"
                        strokeWidth="16" strokeLinecap="round" pointerEvents="stroke"
                        style={{ cursor: 'pointer' }}
                        onPointerDown={e => e.stopPropagation()}
                        onMouseEnter={() => { setHoveredLayerId(l.layerId); setHoveredSubPathId(t.pathId); }}
                        onMouseLeave={() => { setHoveredLayerId(null); setHoveredSubPathId(null); }}
                        onKeyDown={e => {
                          if (e.key !== 'Enter' && e.key !== ' ') return;
                          e.preventDefault();
                          e.stopPropagation();
                          togglePathSelection(entry, e.shiftKey || e.metaKey || e.ctrlKey);
                        }}
                        onClick={e => {
                          e.stopPropagation();
                          // Shift-click toggles this path in/out of the selection;
                          // plain click selects only it. Path selection clears
                          // strip/layer selection in the reducer.
                          togglePathSelection(entry, e.shiftKey);
                        }}/>
                );
              });
            })}

            {/* ── Hovered sub-path outline ── */}
            {hoveredSubPathId && (() => {
              for (const l of layers) {
                if (hidden[l.layerId]) continue;
                const t = l.subPaths?.find(s => s.pathId === hoveredSubPathId)
                       ?? (l.layerId === hoveredSubPathId ? { pathData: l.pathData } : null);
                if (t?.pathData) return (
                  <path key="hover-sp" d={t.pathData} fill="none"
                        style={{ stroke: 'var(--accent-hi)' }} strokeWidth="3" strokeOpacity={0.55}
                        strokeLinecap="round" pointerEvents="none"/>
                );
              }
              return null;
            })()}


            {/* ── Path selection highlight (marching ants = canvas path-pick for strip assignment) ── */}
            {selectedPathDecorations.map(p => {
              const midPt = p.midpoint;
              return (
                <g key={'sel-' + p.pathId} style={{ pointerEvents: 'none' }}>
                  <path d={p.pathData} style={{ stroke: 'var(--accent-hi)' }} strokeWidth="8" fill="none" opacity={0.16} strokeLinecap="round"/>
                  <path className="lw-selected-path-march" d={p.pathData} strokeWidth="2.5" fill="none" opacity={0.95}
                        strokeDasharray="10 5" strokeLinecap="round"
                        style={{ stroke: 'var(--accent-hi)', animation: 'lw-march 0.5s linear infinite' }}/>
                  <circle cx={midPt.x} cy={midPt.y} r={vbScale * 9} style={{ fill: 'var(--accent-hi)' }} opacity={0.95}/>
                  <text x={midPt.x} y={midPt.y + vbScale * 4} textAnchor="middle" fill="oklch(0.190 0.018 52)" fontSize={vbScale * 9}
                        fontWeight="bold" style={{ userSelect: 'none' }}>{p.order}</text>
                </g>
              );
            })}

            {/* ── Placed look: the picture the lights are looking at, faint ── */}
            {!wirePicture && placedActive && <PlacedLookPicture look={placedLook} time={placedTime}/>}
            {!wirePicture && overlayActive && !wallView && <OverlayPictures overlays={overlayCanvas.showing.filter(overlay => overlay.picture.mode !== 'take')} time={placedTime}/>}
            {!wirePicture && overlayActive && !wallView && !isEditingGesture && [...overlayCanvas.placed].reverse()
              .filter(overlay => overlay.picture.mode !== 'take' && !overlay.locked)
              .map(overlay => (
                <OverlayPickArea key={`pick-${overlay.id}`} overlay={overlay} svgRef={svgRef} spaceRef={spaceRef}
                                 onPick={overlayCanvas.onPick} onMove={overlayCanvas.onMoveOverlay}/>
              ))}

            {/* ── Light visualization ── */}
            {ambientShown && canvasLights && <>
              <AmbientLight name="wash" data-testid="layout-light-wash" strips={roundLitStrips} samples={stripSamples} frame={layoutPatternFrame}
                            area={labelBounds} scale={annotationScale} radius={lightPx * 30} blur={lightPx * 14}
                            strength={Math.min(1, 0.11 * ledGlow)} detail={1 / 6}/>
              <AmbientLight name="glow" strips={roundLitStrips} samples={stripSamples} frame={layoutPatternFrame}
                            area={labelBounds} scale={annotationScale} radius={lightPx * 13} blur={lightPx * 4}
                            strength={Math.min(1, 0.2 * ledGlow)} detail={1 / 3}/>
            </>}
            {ambientShown && !canvasLights && (
              <g filter="url(#lw-light-wash)" style={{ mixBlendMode: 'screen', pointerEvents: 'none' }} data-testid="layout-light-wash">
                {strips.map(s => !hidden[s.id] && stripFacingAngle(s) === null && (stripSamples[s.id] || []).map((pt, i) => {
                  const stripFrame = layoutPatternFrame.get(s.id);
                  const light = ledLight(stripFrame?.leds?.[i] || stripFrame) || { color: s.color, level: 1 };
                  return <circle key={`${s.id}-w${i}`} cx={pt.x} cy={pt.y} r={lightPx * 30} fill={light.color} opacity={Math.min(1, 0.11 * ledGlow) * light.level * back(s.id)}/>;
                }))}
              </g>
            )}
            {ambientShown && !canvasLights && (
              <g filter="url(#lw-light-glow)" style={{ mixBlendMode: 'screen', pointerEvents: 'none' }}>
                {strips.map(s => !hidden[s.id] && stripFacingAngle(s) === null && (stripSamples[s.id] || []).map((pt, i) => {
                  const stripFrame = layoutPatternFrame.get(s.id);
                  // A dark LED throws no light; it never falls back to the strip's own colour.
                  const { color: lightColor, level } = ledLight(stripFrame?.leds?.[i] || stripFrame) || { color: s.color, level: 1 };
                  return (
                    <circle key={`${s.id}-${i}`}
                            cx={pt.x} cy={pt.y}
                            r={lightPx * 13}
                            fill={lightColor}
                            opacity={Math.min(1, 0.2 * ledGlow) * level * back(s.id)}/>
                  );
                }))}
              </g>
            )}
            {/* A strip aimed one way (Facing, in its Advanced settings) throws its light that way. */}
            {effectiveShowLight && !litActive && !wallView && strips.some(s => !hidden[s.id] && stripFacingAngle(s) !== null) && (
              <g style={{ mixBlendMode: 'screen', pointerEvents: 'none' }} data-testid="layout-light-directed">
                {strips.map(s => {
                  const facing = hidden[s.id] ? null : stripFacingAngle(s);
                  if (facing === null) return null;
                  const stripFrame = layoutPatternFrame.get(s.id);
                  const reach = lightPx * (effectiveGlowMode === 'inward' ? 24 : effectiveGlowMode === 'outward' ? 50 : 38);
                  const intensity = Math.min(1, (s.id === selStripId ? 0.42 : 0.28) * ledGlow);
                  return (stripSamples[s.id] || []).map((pt, i) => {
                    const { color, level } = ledLight(stripFrame?.leds?.[i] || stripFrame) || { color: s.color, level: 1 };
                    return <LightCone key={`${s.id}-${i}`} uid={`${s.id}-${i}`} cx={pt.x} cy={pt.y} angle={facing} color={color} reach={reach} intensity={intensity * level}/>;
                  });
                })}
              </g>
            )}

            {/* ── Strip paths ── */}
            {/* A selected closed shape can be grabbed from its empty center.
                Keep this fill behind every strip stroke so an overlapping
                strip remains the topmost hit target. */}
            {selectedClosedStrip && canDragStrip && (
              <path
                d={selectedClosedStrip.pathData}
                transform={`translate(${selectedClosedStrip.x || 0} ${selectedClosedStrip.y || 0})`}
                fill="transparent"
                stroke="none"
                pointerEvents="fill"
                aria-hidden="true"
                data-strip-interior={selectedClosedStrip.id}
                onPointerDown={event => startStripMove(event, selectedClosedStrip)}
                onClick={event => {
                  event.stopPropagation();
                  if (!stripDragSuppressClickRef.current) selectStrip(selectedClosedStrip.id);
                }}/>
            )}
            {/* Give the selected strip the topmost path target when nearby
                screen-sized hit corridors overlap. Its visual rail also stays
                above neighbouring strips while it is being dragged. */}
            {[...strips].sort((a, b) => Number(a.id === selStripId) - Number(b.id === selStripId)).map(s => {
              const isSel = s.id === selStripId;
              const inSelection = selectedStripIdSet.has(s.id);
              const isHid = !!hidden[s.id];
              const isMoving = movingStripIds.includes(s.id);
              const stripFrame = layoutPatternFrame.get(s.id);
              // Lit, the line follows its strip's light down to a dark line, never back to the strip's own colour.
              const stripLight = effectiveShowLight ? ledLight(stripFrame) : null;
              const stripColor = stripLight ? `color-mix(in srgb, ${stripLight.color} ${Math.round(stripLight.level * 100)}%, ${DARK_LINE})`
                : effectiveShowLight ? s.color : schematicColors.get(s.id);
              // Identity colors keep adjacent physical sections distinguishable
              // even when their LED dots are too small to resolve.
              // The symmetry view uses the side tint for its flow labels and rails.
              const sideOfStrip = !isHid && !effectiveShowLight && symmetry && mode === 'draw' ? sidePlaces.get(s.id) : null;
              const railColor = isHid
                ? 'oklch(40% 0.01 75)'
                : sideOfStrip ? sideTint(sideOfStrip.sideIndex) : stripColor;
              return (
                <g key={s.id} opacity={back(s.id)} transform={`translate(${s.x || 0} ${s.y || 0})`}>
                  <path d={s.pathData}
                        data-strip-path={s.id}
                        onPointerEnter={() => setHoverStripId(s.id)}
                        onPointerLeave={() => setHoverStripId(current => (current === s.id ? null : current))}
                        tabIndex="0"
                        role="button"
                        data-strip-hit={s.id}
                        aria-label={`Select ${s.name} strip`}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            cancelSvgWire?.();
                            selectStrip(s.id);
                          }
                        }}
                        fill="none"
                        stroke="white"
                        strokeOpacity="0.001"
                        strokeWidth={stripHitStrokeWidth}
                        strokeLinecap="round"
                        pointerEvents="visibleStroke"
                        style={{ cursor: toolCursor || (isMoving ? 'grabbing' : copyCursor || (isSel && mode === 'draw' ? 'grab' : 'pointer')) }}
                        onPointerDown={e => {
                          if (wireOverlayMode === 'chop') {
                            e.preventDefault();
                            e.stopPropagation();
                            return;
                          }
                          startStripMove(e, s);
                        }}
                        onClick={e => {
                          e.stopPropagation();
                          if (stripDragSuppressClickRef.current) return;
                          cancelSvgWire?.();
                          if (wireOverlayMode === 'chop') {
                            chopStripAtEvent(e, s);
                            return;
                          }
                          if (e.shiftKey || e.metaKey || e.ctrlKey) toggleStripSel(s.id);
                          else selectStrip(s.id);
                        }}
                        onDoubleClick={e => {
                          if (wireOverlayMode === 'chop' || stripDragSuppressClickRef.current || !openStripPop) return;
                          e.stopPropagation();
                          openStripPop(e, s);
                        }}/>
                  <path d={s.pathData}
                        stroke={railColor}
                        strokeWidth={isSel ? 5 : 3} fill="none"
                        strokeOpacity={isHid ? 0 : isSel ? 0.16 : 0.09}
                        strokeLinecap="round"
                        pointerEvents="none"/>
                  <path d={s.pathData}
                        data-strip-identity={s.id}
                        data-selected={inSelection || undefined}
                        data-twin={isTwin(s) ? s.twinOf : undefined}
                        stroke={railColor}
                        strokeDasharray={isTwin(s) ? `${annotationScale * 5} ${annotationScale * 3}` : undefined}
                        strokeWidth={annotationScale * (inSelection ? 2 : 1.6)} fill="none"
                        pointerEvents="none"
                        opacity={isHid ? 0.25 : isMoving ? 0.95 : inSelection ? 0.95 : 0.85}
                        style={{ filter: isSel && !isEditingGesture && selectionEdges ? `drop-shadow(0 0 3px ${stripColor})` : 'none' }}/>
                  {!isHid && hoverStripId === s.id && !inSelection && !isEditingGesture && !spaceHeld && (
                    <path className="lw-hover-pre" data-testid={`hover-pre-${s.id}`} d={s.pathData}
                          stroke={selectionColorOf(s.id)} strokeWidth={annotationScale * 2.5} aria-hidden="true"/>
                  )}
                  {!isHid && rowHoverIds.has(s.id) && !dropHoverIds.has(s.id) && (
                    <path className="lw-row-hover-halo" data-testid={`row-hover-halo-${s.id}`}
                          d={s.pathData} fill="none" strokeWidth={annotationScale * 6}
                          strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden="true"/>
                  )}
                  {!isHid && dropHoverIds.has(s.id) && (
                    <path className="lw-pattern-drop-halo" data-testid={`pattern-drop-halo-${s.id}`}
                          d={s.pathData} fill="none" strokeWidth={annotationScale * 7}
                          strokeLinecap="round" strokeLinejoin="round" pointerEvents="none"/>
                  )}
                  {!isHid && landedNow?.stripIds.includes(s.id) && (
                    <path key={`${landedNow.token}:${s.id}`} className="lw-pattern-landed" data-testid={`pattern-landed-${s.id}`}
                          d={s.pathData} fill="none" strokeWidth={annotationScale * 5}
                          strokeLinecap="round" strokeLinejoin="round" pathLength="1" strokeDasharray="0.22 1"
                          pointerEvents="none" aria-hidden="true"/>
                  )}
                  {!isHid && mode === 'draw' && sidePlaces.has(s.id) && (
                    <path
                      data-testid={`side-band-${s.id}`}
                      data-side-id={sidePlaces.get(s.id).sideId}
                      d={s.pathData}
                      fill="none"
                      stroke={sideTint(sidePlaces.get(s.id).sideIndex)}
                      // A quiet side marker: wide enough to read the side's colour, thin
                      // enough that zoomed far out it does not swallow the lights on it.
                      strokeWidth={annotationScale * 10}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pointerEvents="none"
                      opacity={0.38}
                    />
                  )}
                  {!isSel && mirrorFocusId === s.id && (
                    <path
                      data-testid={`mirror-echo-${s.id}`}
                      data-focused="true"
                      d={s.pathData}
                      fill="none"
                      stroke="oklch(66% 0.025 75)"
                      strokeWidth={annotationScale * 18}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pointerEvents="none"
                      opacity={0.42}
                    />
                  )}
                  {isSel && !isHid && selectionEdges && (
                    <>
                      {/* Thin translucent ribbon, not a thick tube — keeps LED dots readable */}
                      <path
                        data-testid="selected-strip-halo"
                        d={s.pathData}
                        fill="none"
                        stroke="oklch(66% 0.025 75)"
                        strokeWidth={annotationScale * 4.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pointerEvents="none"
                        opacity={0.55}
                      />
                      {/* Faint core spine, not a solid line — same readability goal */}
                      <path
                        data-testid="selected-strip-core"
                        d={s.pathData}
                        fill="none"
                        stroke="white"
                        strokeWidth={annotationScale * 2.25}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pointerEvents="none"
                        opacity={0.35}
                      />
                    </>
                  )}
                </g>
              );
            })}

            {mode === 'wire' && !isEditingGesture && visibleWirePathCanvasSegments.length > 0 && (
              <g className="lw-wire-canvas-segments" style={{ pointerEvents: 'none' }}>
                {visibleWirePathCanvasSegments.map(segment => (
                  <g key={segment.id}>
                    <polyline
                      points={pointsAttr(segment.points)}
                      className="lw-wire-canvas-segment"
                      style={{ '--wire-color': gpioColors.runColors.get(segment.id) || segment.color }}
                    />
                    {segment.linked && Number.isFinite(segment.order) && (
                      <g className="lw-route-badge">
                        <circle cx={segment.mid.x} cy={segment.mid.y} r={vbScale * 9}/>
                        <text x={segment.mid.x} y={segment.mid.y + vbScale * 3.5} fontSize={vbScale * 8}>
                          {segment.order + 1}
                        </text>
                      </g>
                    )}
                  </g>
                ))}
              </g>
            )}

            {mode === 'wire' && !isEditingGesture && wireRouteJumps.length > 0 && (
              <g className="lw-wire-route-jumps" style={{ pointerEvents: 'none' }}>
                {wireRouteJumps.map(jump => (
                  <line
                    key={jump.id}
                    className="lw-wire-route-jump"
                    x1={jump.from.x}
                    y1={jump.from.y}
                    x2={jump.to.x}
                    y2={jump.to.y}
                  />
                ))}
              </g>
            )}

            {mode === 'wire' && !isEditingGesture && wireCutMarkers.length > 0 && (
              <g className="lw-wire-cut-markers" style={{ pointerEvents: 'none' }}>
                {wireCutMarkers.map(marker => {
                  const notchSize = vbScale * (marker.selected ? 10 : 8);
                  const wing = notchSize * 0.48;
                  return (
                    <g
                      key={marker.id}
                      className={`lw-wire-cut-marker ${marker.selected ? 'selected' : ''}`}
                      transform={`translate(${marker.x} ${marker.y}) rotate(${marker.angle})`}
                      style={{ '--wire-color': marker.color }}
                    >
                      <path
                        className="lw-wire-cut-marker-notch"
                        d={`M 0 ${-notchSize} L 0 ${notchSize} M ${-wing} ${-notchSize * 0.62} L 0 0 L ${-wing} ${notchSize * 0.62}`}
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {selectedSeamPoint && (selectedPhysicalStrip?.closed || selectedPhysicalStrip?.isClosed || selectedPhysicalRun?.seamLed != null) && (
              <g
                data-testid="connector-seam-handle"
                role="slider"
                aria-label="Connector seam handle"
                aria-valuenow={selectedSeamLed}
                aria-disabled={wiring.locked || selectedPhysicalRun.verified || selectedPhysicalRun.directionPolicy === 'fixed'}
                tabIndex={0}
                className="lw-seam-handle"
                pointerEvents="all"
                transform={`translate(${selectedSeamPoint.x} ${selectedSeamPoint.y})`}
                onPointerDown={event => {
                  if (wiring.locked || selectedPhysicalRun.verified || selectedPhysicalRun.directionPolicy === 'fixed') return;
                  event.stopPropagation();
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                }}
                onPointerUp={event => {
                  if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
                  event.currentTarget.releasePointerCapture?.(event.pointerId);
                  onSeamMove(selectedPhysicalRun.id, event);
                }}
              >
                <circle r={vbScale * 9}/>
                <circle r={vbScale * 3}/>
              </g>
            )}

            {/* The selection under the lights, never over them: the LED dots below are drawn after it. */}
            {/* In Wiring the white chips with blue and red ends already show the selection, so the band steps aside. */}
            {selectionEdges && selectedLedOutlines.filter(({ id }) => !markerShows(id)).map(({ id, band, bandWidth }) => (
              <g key={id} className="lw-selected-leds" data-testid={`selected-leds-${id}`}
                 fill="none" pointerEvents="none" aria-hidden="true">
                {/* The selection colour used everywhere else on this canvas, as a soft band along the strip. */}
                <path d={band} stroke={selectionColorOf(id)} strokeWidth={bandWidth} strokeLinecap="round" strokeLinejoin="round" opacity={0.3}/>
              </g>
            ))}

            {/* Pointer away from the canvas, or Show selection off: one 1px line beside the strip, nothing over its lights. */}
            {!proto && !selectionEdges && !isEditingGesture && strips
              .filter(strip => selectedStripIdSet.has(strip.id) && !hidden[strip.id] && !markerShows(strip.id))
              .map(strip => {
                const d = offsetOutlinePath(strip.pixels, annotationScale * 10);
                return d ? (
                  <path key={`${strip.id}-thin`} data-testid={`selected-outline-${strip.id}`} className="lw-selected-outline" d={d}
                        fill="none" stroke={selectionColorOf(strip.id)} strokeWidth="1" vectorEffect="non-scaling-stroke"
                        strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden="true"/>
                ) : null;
              })}

            {/* ── What a tap lands on while an LED is being picked (LedDots.jsx) ── */}
            {showLedDots && strips.filter(s => !hidden[s.id] && (LED_DOTS_READABLE || firstLedPicker?.stripId === s.id || kaleidoscopeEditor?.stripId === s.id)).map(s => (
              <LedDots key={s.id + '-dots'} strip={s} leds={layoutPatternFrame.get(s.id)?.leds} selected={selectedStripIdSet.has(s.id)}
                       lit={effectiveShowLight} litActive={litActive} glowMode={effectiveGlowMode} restingColor={restingColor}
                       scale={annotationScale} vbScale={vbScale} selectedRadius={selectedDotRadius}
                       firstLedPicker={firstLedPicker} onFirstLedPick={onFirstLedPick}
                       kaleidoscopeEditor={kaleidoscopeEditor} onKaleidoscopeLedPick={onKaleidoscopeLedPick}/>
            ))}

            {ledStyle && showLedDots && !wallView && shownStrips.map(s => {
              const leds = effectiveShowLight ? layoutPatternFrame.get(s.id)?.leds : null;
              const marker = wiringMarker?.get(s.id) || null;
              const picked = selectedStripIdSet.has(s.id);
              const wire = s.pixels.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
              const chip = chipSize(ledSpacing, pitchOf(s.pixels), annotationScale);
              return (
                <g key={s.id + '-style'} opacity={back(s.id)} data-proto={picked ? proto : undefined} style={{ pointerEvents: 'none' }}>
                {proto === 'B' && picked && <g fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: 'var(--sel-bed)' }}>
                  <path d={wire} strokeWidth={chip * 4.4} opacity={0.26} style={{ filter: `blur(${chip * 1.1}px)` }}/>
                  <path d={wire} strokeWidth={chip * 1.8} opacity={0.2} style={{ filter: `blur(${chip * 0.4}px)` }}/>
                </g>}
                {proto === 'E' && picked && <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                  <path d={wire} strokeWidth={chip * 2.1} style={{ stroke: 'var(--sel-rim)' }}/>
                  <path d={wire} strokeWidth={chip * 1.92} style={{ stroke: 'var(--sel-sleeve)' }}/>
                </g>}
                <LedStyleStrip style={ledStyle} pixels={s.pixels} piece={ledSpacing} scale={annotationScale}
                               tint={proto === 'D' && picked ? 'var(--sel-rim)' : restingColor(s.id, 0)} selected={selectedStripIdSet.has(s.id)}
                               stripId={s.id} marker={marker} numbers={wireMarks}
                               lightsElsewhere={canvasLights} lit={Boolean(leds?.some(Boolean))} leds={canvasLights ? null : leds}/>
                {proto === 'D' && picked && <path d={chipOutlines(s.pixels, tangents(s.pixels), chip * 1.06).bodies} fill="none" strokeWidth={chip * 0.13} style={{ stroke: 'var(--sel-edge)' }}/>}
                {proto === 'A' && picked && <path d={chipOutlines(s.pixels, tangents(s.pixels), chip * 1.42).bodies} fill="none" strokeWidth={chip * 0.1} style={{ stroke: 'var(--sel-rim)' }}/>}
                </g>
              );
            })}
            {canvasLights && showLedDots && !wallView && (effectiveShowLight || markedStrips.length > 0) && <>
              <ChipLights strips={shownStrips} frame={effectiveShowLight ? layoutPatternFrame : null} markers={markedStrips.length ? wiringMarker : null}
                          area={labelBounds} piece={ledSpacing} scale={annotationScale}/>
              {markedStrips.map(s => (
                <StripEndMarks key={s.id + '-ends'} pixels={s.pixels} marker={wiringMarker.get(s.id)} piece={ledSpacing} scale={annotationScale}/>
              ))}
            </>}

            {kaleidoscopeEditor && !isEditingGesture && (() => {
              const strip = strips.find(item => item.id === kaleidoscopeEditor.stripId);
              if (!reflectionEditorPoints(strip).length || hidden[strip.id]) return null;
              const pointIndices = reflectionEditorPoints(strip);
              return (
                <g className="lw-kaleidoscope-markers">
                  {pointIndices.map((ledIndex, pointIndex) => {
                    const point = strip.pixels?.[ledIndex];
                    if (!point) return null;
                    const selected = pointIndex === kaleidoscopeEditor.selectedPointIndex;
                    return (
                      <g key={pointIndex}
                         data-testid="kaleidoscope-marker"
                         data-point-index={pointIndex}
                         role="slider"
                         tabIndex={0}
                         aria-label={`Reflection point ${pointIndex + 1}, LED ${ledIndex + 1}`}
                         aria-valuenow={ledIndex + 1}
                         transform={`translate(${point.x} ${point.y})`}
                         className={selected ? 'selected' : ''}
                         style={{ cursor: 'grab', pointerEvents: 'all' }}
                         onClick={event => {
                           event.stopPropagation();
                           onKaleidoscopeSelectPoint(pointIndex);
                         }}
                         onKeyDown={event => {
                           if (event.key === 'Enter' || event.key === ' ') {
                             event.preventDefault();
                             onKaleidoscopeSelectPoint(pointIndex);
                           }
                         }}
                         onPointerDown={event => {
                           event.preventDefault();
                           event.stopPropagation();
                           onKaleidoscopeSelectPoint(pointIndex);
                           event.currentTarget.dataset.historyPushed = 'false';
                           event.currentTarget.setPointerCapture?.(event.pointerId);
                         }}
                         onPointerMove={event => {
                           if (!event.currentTarget.hasPointerCapture?.(event.pointerId) || !svgRef.current) return;
                           const cursor = svgPt(svgRef.current, event.clientX, event.clientY);
                           let nearest = 0;
                           strip.pixels.forEach((pixel, index) => {
                             if (Math.hypot(cursor.x - pixel.x, cursor.y - pixel.y)
                               < Math.hypot(cursor.x - strip.pixels[nearest].x, cursor.y - strip.pixels[nearest].y)) nearest = index;
                           });
                           const recordHistory = event.currentTarget.dataset.historyPushed !== 'true';
                           const accepted = onKaleidoscopeLedPick(strip.id, nearest, pointIndex, { recordHistory });
                           if (accepted) event.currentTarget.dataset.historyPushed = 'true';
                         }}
                         onPointerUp={event => event.currentTarget.releasePointerCapture?.(event.pointerId)}>
                        <circle r={vbScale * (selected ? 9 : 7)} />
                        <text textAnchor="middle" dominantBaseline="central" fontSize={vbScale * 8}>{pointIndex + 1}</text>
                      </g>
                    );
                  })}
                </g>
              );
            })()}

            {/* ── Symmetry: the mirror line with its two sides named, and each
                   side strip's flow number (in its label, or just before its
                   first LED). A number is a strip handle: tapping selects. ── */}
            {symmetry && mode === 'draw' && !isEditingGesture && (
              <g className="lw-symmetry-marks">
                {axisLine && (() => {
                  const vertical = Math.abs(axisLine.y2 - axisLine.y1) >= Math.abs(axisLine.x2 - axisLine.x1);
                  const start = vertical
                    ? (axisLine.y1 <= axisLine.y2 ? { x: axisLine.x1, y: axisLine.y1 } : { x: axisLine.x2, y: axisLine.y2 })
                    : (axisLine.x1 <= axisLine.x2 ? { x: axisLine.x1, y: axisLine.y1 } : { x: axisLine.x2, y: axisLine.y2 });
                  const mid = { x: (axisLine.x1 + axisLine.x2) / 2, y: (axisLine.y1 + axisLine.y2) / 2 };
                  return <>
                    <line data-testid="symmetry-axis" x1={axisLine.x1} y1={axisLine.y1} x2={axisLine.x2} y2={axisLine.y2}
                          stroke="oklch(72% 0.012 75)" strokeWidth={annotationScale * 1.2}
                          strokeDasharray={`${annotationScale * 4} ${annotationScale * 5}`}
                          opacity={0.55} pointerEvents="none"/>
                    {symmetry.sides.map((side, index) => {
                      const toward = axisLine.middles[index];
                      const dx = toward.x - mid.x; const dy = toward.y - mid.y;
                      const length = Math.hypot(dx, dy) || 1;
                      const gap = annotationScale * 10;
                      const x = start.x + dx / length * gap;
                      const y = start.y + dy / length * gap + (vertical ? annotationScale * 4 : 0);
                      return (
                        <text key={side.id} data-testid={`symmetry-side-label-${side.id}`}
                              x={x} y={y} fontSize={annotationScale * 11} fontWeight="600"
                              fontFamily="var(--font-ui, sans-serif)"
                              textAnchor={vertical ? (dx < 0 ? 'end' : 'start') : 'start'}
                              dominantBaseline={vertical ? 'auto' : (dy < 0 ? 'auto' : 'hanging')}
                              fill={sideTint(index)} pointerEvents="none" style={{ userSelect: 'none' }}>
                          {side.label}
                        </text>
                      );
                    })}
                  </>;
                })()}
              </g>
            )}

            {/* ── Placed look: its frame and corner handles. Under the
                   symmetry centre mark, so the mark still drags. ── */}
            {!wirePicture && placedActive && !isEditingGesture && (
              <PlacedLookFrame look={placedLook} svgRef={svgRef} scale={annotationScale} spaceRef={spaceRef}/>
            )}
            {!wirePicture && overlayActive && overlayCanvas.selected && overlayCanvas.selected.picture.mode !== 'take' && !isEditingGesture && (
              <PlacedLookFrame look={overlayCanvas.selected.picture} svgRef={svgRef} scale={annotationScale} spaceRef={spaceRef}
                               onChange={overlayCanvas.onFrameChange} snapTo={overlaySnap}
                               locked={overlayCanvas.selected.locked === true} onLockChange={overlayCanvas.onLockChange}/>
            )}
            {paintOn && (
              <PaintLiveTouch svgRef={svgRef} scale={annotationScale} spaceRef={spaceRef} strips={paintStrips} centre={paintBounds?.centre}/>
            )}
            {flowCanvas && !isEditingGesture && (
              <FlowOverlay flow={flowCanvas.flow} pixels={flowCanvas.pixels} svgRef={svgRef} scale={annotationScale} spaceRef={spaceRef}
                           onChange={flowCanvas.onChange}/>
            )}

            {/* ── Symmetry by eye: side 1 copied onto the other sides, the
                   side the pulse is on, and the centre mark. Shown only while
                   the owner is choosing; none of it takes a click from a strip. ── */}
            {focusActive && focusCentre && !isEditingGesture && (
              <g className="lw-symmetry-focus" data-testid="symmetry-copies" data-count={focusCopies.length} data-fits={focusFits ? 'true' : 'false'}>
                {focusCopies.map((copy, index) => (
                  <polyline key={`${copy.sourceId}-${index}`} points={polyline(copy.points)} fill="none"
                            stroke="var(--layer-1)" strokeWidth={annotationScale * (focusFits ? 3.2 : 1.8)}
                            strokeLinecap="round" strokeLinejoin="round"
                            opacity={focusFits ? 0.9 : 0.62} pointerEvents="none"/>
                ))}
                {pulseStripIds && strips.filter(s => pulseStripIds.has(s.id) && !hidden[s.id] && s.pixels?.length > 1).map(s => (
                  <polyline key={`${s.id}-pulse`} data-testid={`symmetry-pulse-${s.id}`} points={polyline(s.pixels)} fill="none"
                            stroke="var(--text-hi)" strokeWidth={annotationScale * 4.5}
                            strokeLinecap="round" strokeLinejoin="round" pointerEvents="none"/>
                ))}
                <g className="lw-symmetry-centre" data-testid="symmetry-centre" tabIndex={0} role="slider"
                   aria-label="Centre of the piece. Drag it, or use the arrow keys."
                   aria-valuetext={symmetryFocus.centre ? 'Moved' : 'Where Studio put it'}
                   transform={`translate(${focusCentre.x} ${focusCentre.y})`}
                   style={{ cursor: 'grab', touchAction: 'none' }} {...centreHandlers}>
                  <circle r={annotationScale * 26} fill="transparent"/>
                  <circle r={annotationScale * 12} fill="var(--bg-canvas)" stroke="var(--accent-hi)" strokeWidth={annotationScale * 2.5}/>
                  <circle r={annotationScale * 2.5} fill="var(--accent-hi)" pointerEvents="none"/>
                  {[[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => (
                    <line key={`${dx}:${dy}`} x1={dx * annotationScale * 12} y1={dy * annotationScale * 12}
                          x2={dx * annotationScale * 24} y2={dy * annotationScale * 24}
                          stroke="var(--accent-hi)" strokeWidth={annotationScale * 1.5} pointerEvents="none"/>
                  ))}
                </g>
              </g>
            )}

            {/* One small numbered dot per strip at its first light; the name is a
                chip for the selected and the hovered strip only. */}
            {labelsShown && strips.filter(s => !hidden[s.id] && s.pixels?.length > 0).map(s => {
              const partName = canvasStripLabel(s, sectionFamilies);
              const place = symmetry && mode === 'draw' ? sidePlaces.get(s.id) : null;
              const number = place ? place.position : strips.findIndex(item => item.id === s.id) + 1;
              const tint = place ? sideTint(place.sideIndex) : schematicColors.get(s.id);
              const label = place
                ? `${partName} · ${place.label}, ${place.position} of ${place.count} · ${s.pixelCount} LEDs`
                : `${partName} · ${s.pixelCount} LEDs`;
              const dot = stripDotAt(s, annotationScale);
              const showChip = (s.id === selStripId && selectionEdges) || s.id === hoverStripId;
              const chipText = place ? `${partName} · ${place.label}` : partName;
              const chipName = chipText.length > 24 ? `${chipText.slice(0, 23).trimEnd()}…` : chipText;
              // Leave room for the selected chip’s stroke within the 150px painted limit.
              const chipWidth = Math.min(148, 14 + chipName.length * 6.4);
              // Anchored just past the strip's outer end (the end farthest from the
              // piece centre), on the side away from the strip, kept inside the canvas.
              const outer = stripOuterEnd(s, pieceCentre, annotationScale);
              // When the outer end is LED 1, the number dot is already there: start the chip past the dot.
              const first = s.pixels[0];
              const atDot = Math.hypot(outer.x - first.x, outer.y - first.y) < Math.hypot(outer.x - s.pixels[s.pixels.length - 1].x, outer.y - s.pixels[s.pixels.length - 1].y);
              const push = atDot ? (DOT_REACH - 4) * annotationScale : 0;
              const anchor = { ...outer, x: outer.x + outer.dx * push, y: outer.y + outer.dy * push };
              let toRight = anchor.dx >= 0;
              if (toRight && anchor.x + (chipWidth + 6) * annotationScale > labelBounds.x + labelBounds.w) toRight = false;
              if (!toRight && anchor.x - (chipWidth + 6) * annotationScale < labelBounds.x) toRight = true;
              const preferredX = anchor.x + (toRight ? 4 : -4 - chipWidth) * annotationScale;
              const leftLimit = labelBounds.x + 4 * annotationScale;
              const rightLimit = labelBounds.x + labelBounds.w - (chipWidth + 4) * annotationScale;
              const chipX = s.id === selStripId ? Math.max(leftLimit, Math.min(rightLimit, preferredX)) : preferredX;
              const topLimit = labelBounds.y + 4 * annotationScale;
              const bottomLimit = labelBounds.y + labelBounds.h - 24 * annotationScale;
              const chipY = Math.max(topLimit, Math.min(bottomLimit, anchor.y - 10 * annotationScale));
              return (
                <g key={s.id + '-callout'} className="lw-strip-callout"
                   data-testid={`strip-callout-${s.id}`}
                   data-strip-callout={s.id}
                   data-selected={s.id === selStripId || undefined}
                   aria-label={label}
                   style={{ pointerEvents: canDragStrip ? 'all' : 'none', cursor: movingStripIds.includes(s.id) ? 'grabbing' : 'grab', userSelect: 'none' }}
                   onPointerDown={event => startStripMove(event, s)}
                   onPointerEnter={() => setHoverStripId(s.id)}
                   onPointerLeave={() => setHoverStripId(current => (current === s.id ? null : current))}
                   onClick={event => {
                     event.stopPropagation();
                     if (stripDragSuppressClickRef.current) return;
                     cancelSvgWire?.();
                     if (event.shiftKey || event.metaKey || event.ctrlKey) toggleStripSel(s.id);
                     else selectStrip(s.id);
                   }}>
                  <title>{label}</title>
                  {showChip && (
                    <g className={`lw-strip-chip${selectedHasSvgPorts && s.id === selStripId ? ' la-svg-port-alternate' : ''}`}
                       data-testid={`strip-chip-${s.id}`}
                       transform={`translate(${chipX} ${chipY}) scale(${annotationScale})`}
                       pointerEvents="none">
                      <rect width={chipWidth} height="20" rx="4"
                            fill="var(--bg-panel)" stroke={tint} strokeWidth={s.id === selStripId ? 1.5 : 0.7}/>
                      <text className="lw-strip-label-name" x="7" y="14" fontFamily="var(--font-ui, sans-serif)" fontSize="11"
                            fontWeight={s.id === selStripId ? 600 : 400} fill="var(--text-hi)">{chipName}</text>
                    </g>
                  )}
                  {(wireMarks || place) && <g className="lw-strip-dot" data-testid={place ? `flow-mark-${s.id}` : `strip-dot-${s.id}`}
                     data-flow-position={place ? place.position : undefined}
                     pointerEvents={!place && stripDotsOverLeds.has(s.id) ? 'none' : undefined}
                     transform={`translate(${dot.x} ${dot.y}) scale(${annotationScale})`}>
                    <circle r="9" fill="var(--bg-panel)" stroke={tint} strokeWidth={s.id === selStripId ? 1.6 : 1}/>
                    <text textAnchor="middle" dominantBaseline="central" fontSize="12" fontWeight="600" fontFamily="var(--font-mono, monospace)"
                          fill="var(--text-hi)" style={{ userSelect: 'none' }}>{number}</text>
                  </g>}
                </g>
              );
            })}

            {mode === 'draw' && !drawMode && selectedSeamPoint && !hidden[selectedPhysicalStrip.id] && (calloutShown || firstLedPicker) && (() => {
              const { x, y } = selectedSeamPoint;
              const halfWidth = dataAngle == null ? 20 : 30;
              const left = (labelBounds.x - x) / annotationScale + halfWidth + 2;
              const right = (labelBounds.x + labelBounds.w - x) / annotationScale - halfWidth - 2;
              const badgeX = Math.max(left, Math.min(right, 0));
              const badgeY = y - labelBounds.y > 36 * annotationScale ? -26 : 26;
              // The leader starts outside the first LED's halo, so nothing is drawn over the LED itself.
              const lead = Math.hypot(badgeX, badgeY) || 1;
              const startGap = Math.min(11, lead);
              return (
                <g className={selectedHasSvgPorts ? 'la-svg-port-alternate' : undefined} data-testid="first-led-marker" role="img"
                   aria-label={`LED 1, data input for ${canvasStripLabel(selectedPhysicalStrip, sectionFamilies)}`}
                   transform={`translate(${x} ${y})`} style={{ pointerEvents: 'none' }}>
                  <g transform={`scale(${annotationScale})`} fill="var(--bg-canvas)" stroke={FIRST_LED_MARK}>
                    <path d={`M ${badgeX / lead * startGap} ${badgeY / lead * startGap} L ${badgeX} ${badgeY - Math.sign(badgeY) * 10}`} strokeWidth="1.2" opacity={0.7}/>
                    <g transform={`translate(${badgeX} ${badgeY})`}>
                      <rect x={-halfWidth} y="-10" width={halfWidth * 2} height="20" rx="4"/>
                      <text x={dataAngle == null ? 0 : -10} textAnchor="middle" dominantBaseline="central" stroke="none"
                            fill={FIRST_LED_MARK} fontSize="11" fontFamily="var(--font-ui, sans-serif)" fontWeight="700">LED 1</text>
                      {dataAngle != null && <g data-testid="strip-data-arrow" transform={`translate(17 0) rotate(${dataAngle})`}>
                        <path d="M -6 0 H 6 M 1 -5 L 6 0 L 1 5" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                      </g>}
                    </g>
                  </g>
                </g>
              );
            })()}

            {/* ── Reverse, beside the picked strip's LED 1 (Wiring): off the row, where a
                   drag or a count tap cannot bump it. ── */}
            {countChipStripId && onStripReverse && !isEditingGesture && !hidden[countChipStripId] && (() => {
              const strip = strips.find(item => item.id === countChipStripId);
              const marks = wiringMarker?.get(countChipStripId) || [];
              const startIndex = marks.indexOf('blue');
              const points = strip?.pixels || [];
              const at = points[startIndex >= 0 ? startIndex : 0];
              if (!at) return null;
              const info = reverseInfo?.(strip.id) || { flipped: false, reason: '' };
              const off = Boolean(info.reason);
              let cx = at.x; let cy = at.y + 30 * annotationScale;
              if (renderedBounds && cy > renderedBounds.y + renderedBounds.h - 16 * annotationScale) cy = at.y - 30 * annotationScale;
              if (renderedBounds) cx = Math.max(renderedBounds.x + 40 * annotationScale, Math.min(renderedBounds.x + renderedBounds.w - 40 * annotationScale, cx));
              const stop = event => event.stopPropagation();
              const press = event => { event.stopPropagation(); event.preventDefault(); if (!off) onStripReverse(strip.id); };
              return (
                <g data-testid="reverse-chip" role="button" tabIndex={0} aria-pressed={info.flipped} aria-disabled={off || undefined}
                   aria-label={`Reverse ${strip.name}`} transform={`translate(${cx} ${cy}) scale(${annotationScale})`}
                   style={{ cursor: off ? 'default' : 'pointer' }} opacity={off ? 0.4 : 1}
                   onPointerDown={stop} onDoubleClick={stop} onClick={press}
                   onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') press(event); }}>
                  <title>{info.reason || 'Swap which end is LED 1'}</title>
                  <rect x="-36" y="-11" width="72" height="22" rx="4" fill="var(--bg-elev-2)" stroke={FIRST_LED_MARK} strokeOpacity="0.7"/>
                  <path d="M -26 -3 h 10 m -3 -3 3 3 -3 3 M -16 3 h -10 m 3 -3 -3 3 3 3" fill="none" stroke={FIRST_LED_MARK} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                  <text x="7" textAnchor="middle" dominantBaseline="central" fill="var(--text-hi)" fontSize="11" fontWeight="600"
                        fontFamily="var(--font-ui, sans-serif)" style={{ pointerEvents: 'none' }}>Reverse</text>
                </g>
              );
            })()}

            {/* ── Direction arrows (all visible strips) ── */}
            {mode === 'wire' && !isEditingGesture && strips.filter(s => !hidden[s.id]).map(s => {
              const arrow = stripArrows[s.id];
              if (!arrow) return null;
              const isSel = s.id === selStripId;
              return (
                <g key={s.id + '-arrow'} style={{ pointerEvents: 'none' }} opacity={isSel ? 1 : 0.55}>
                  <polygon
                    points={`${arrow.tip.x},${arrow.tip.y} ${arrow.left.x},${arrow.left.y} ${arrow.right.x},${arrow.right.y}`}
                    fill={gpioStripColors.get(s.id)} opacity={0.9}/>
                  <circle cx={arrow.start.x} cy={arrow.start.y} r={vbScale * 4} fill="oklch(0.745 0.095 150)" opacity={0.9}/>
                </g>
              );
            })}

            {/* ── Selection frame — mockup clay corner-tick frame (not a blue/green box) ── */}
            {selStripId && !isEditingGesture && selectionEdges && !markerShows(selStripId) && (() => {
              const s = strips.find(st => st.id === selStripId);
              if (!s || !s.pixels?.length) return null;
              const xs = s.pixels.map(p => p.x);
              const ys = s.pixels.map(p => p.y);
              const pad = vbScale * 14;
              const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
              const w = (Math.max(...xs) - Math.min(...xs)) + pad * 2;
              const h = (Math.max(...ys) - Math.min(...ys)) + pad * 2;
              const t = Math.min(w, h) * 0.18 || vbScale * 13;
              const corners = [
                [x, y, x + t, y, x, y + t],
                [x + w, y, x + w - t, y, x + w, y + t],
                [x, y + h, x + t, y + h, x, y + h - t],
                [x + w, y + h, x + w - t, y + h, x + w, y + h - t],
              ];
              return (
                <g key="sel-frame" style={{ pointerEvents: 'none' }}>
                  <rect x={x} y={y} width={w} height={h} rx={vbScale * 6} fill="none"
                        stroke="var(--accent-line)" strokeWidth={vbScale} strokeDasharray={`${vbScale * 2} ${vbScale * 5}`}/>
                  {corners.map((c, i) => (
                    <path key={i} d={`M${c[2]} ${c[3]} L${c[0]} ${c[1]} L${c[4]} ${c[5]}`} fill="none"
                          stroke="var(--accent)" strokeWidth={vbScale * 2} strokeLinecap="round"/>
                  ))}
                </g>
              );
            })()}

            {/* ── Starter primitive ghost — live preview of the shape the
                   starter panel will create (dimmed rail + LED dots, no glow) ── */}
            {starterGhost && (
              <g className="lw-starter-ghost" data-testid="starter-ghost" aria-hidden="true">
                <path d={starterGhost.pathData} fill="none"
                      stroke="oklch(62% 0.012 75)" strokeWidth="1.5"
                      strokeDasharray="5 3" strokeLinecap="round"/>
                {starterGhost.pixels.map((px, i) => (
                  <circle key={i} cx={px.x} cy={px.y} r={vbScale * 3.2}
                          fill="oklch(58% 0.04 70)"/>
                ))}
              </g>
            )}

            {showSvgWiring && !isEditingGesture && !focusActive && svgWireGeometry?.ports.size > 0 &&
              <SvgWirePorts ports={svgWireGeometry.ports} selected={selStripId} source={svgWireSource} runColors={gpioColors.runColors}
                            scale={annotationScale} bounds={labelBounds} onPort={activateSvgWirePort}/>}

            {/* ── Draw mode ghost ── */}
            {drawMode && ghostD && (
              <path d={ghostD} style={{ stroke: 'var(--accent-hi)' }} strokeWidth="1.5" fill="none"
                    strokeDasharray="5 3" strokeLinecap="round" pointerEvents="none"/>
            )}
            {drawMode && waypoints.filter(pt => Number.isFinite(pt.hx)).map((pt, i) => (
              <g key={`handle-${i}`} pointerEvents="none" stroke="oklch(0.615 0.112 57)" strokeWidth={vbScale * 1}>
                <line x1={2 * pt.x - pt.hx} y1={2 * pt.y - pt.hy} x2={pt.hx} y2={pt.hy} opacity={0.7}/>
                <circle cx={pt.hx} cy={pt.hy} r={vbScale * 2.5} fill="var(--bg-panel, #111)"/>
                <circle cx={2 * pt.x - pt.hx} cy={2 * pt.y - pt.hy} r={vbScale * 2.5} fill="var(--bg-panel, #111)"/>
              </g>
            ))}
            {drawMode && waypoints.map((pt, i) => (
              <circle key={i} cx={pt.x} cy={pt.y} r={vbScale * 4} style={{ fill: 'var(--accent-hi)' }}
                      opacity={0.9} pointerEvents="none"/>
            ))}
            {/* The shape being dragged out by the Add strip tool */}
            {addStrip?.preview?.paths.map((d, index) => (
              <path key={index} className="add-strip-preview" data-testid="add-strip-preview" d={d}/>
            ))}
            {/* The point the pen or line would snap to */}
            {addStrip?.snapMarker && (
              <circle className="add-strip-snap" data-testid="add-strip-snap" cx={addStrip.snapMarker.x} cy={addStrip.snapMarker.y}
                      r={vbScale * 5} fill="none" stroke="oklch(0.615 0.112 57)" strokeWidth={vbScale * 1.5}
                      pointerEvents="none"/>
            )}
            {/* Smart guides: thin lines while a dragged strip is snapped to another */}
            {guides.map(guide => {
              if (guide.axis === 'x') return <line key={`x${guide.pos}`} className="la-smart-guide" data-testid="smart-guide" x1={guide.pos} x2={guide.pos} y1={guide.from} y2={guide.to}/>;
              if (guide.axis === 'y') return <line key={`y${guide.pos}`} className="la-smart-guide" data-testid="smart-guide" y1={guide.pos} y2={guide.pos} x1={guide.from} x2={guide.to}/>;
              // A measured gap: a line between the two, ticks at its ends, and the distance in mm.
              const across = guide.axis === 'gapx';
              const scale = Number(chrome?.pxPerMm) > 0 ? Number(chrome.pxPerMm) : 3.7795;
              const mm = (guide.to - guide.from) / scale;
              const label = `${mm >= 100 ? Math.round(mm) : Math.round(mm * 10) / 10} mm`;
              const u = annotationScale;
              const mid = (guide.from + guide.to) / 2;
              const [x1, y1, x2, y2] = across ? [guide.from, guide.pos, guide.to, guide.pos] : [guide.pos, guide.from, guide.pos, guide.to];
              const tick = across
                ? [`M ${x1} ${y1 - u * 4} V ${y1 + u * 4}`, `M ${x2} ${y2 - u * 4} V ${y2 + u * 4}`]
                : [`M ${x1 - u * 4} ${y1} H ${x1 + u * 4}`, `M ${x2 - u * 4} ${y2} H ${x2 + u * 4}`];
              const lx = across ? mid : guide.pos + u * 6;
              const ly = across ? guide.pos - u * 6 : mid;
              const w = u * (label.length * 5.6 + 8);
              return (
                <g key={`${guide.axis}${guide.from}`} className="la-gap-guide" data-testid="smart-gap" data-mm={label} pointerEvents="none">
                  <line x1={x1} y1={y1} x2={x2} y2={y2}/>
                  <path d={tick.join(' ')}/>
                  <rect x={across ? lx - w / 2 : lx} y={ly - u * 7} width={w} height={u * 14} rx={u * 3}/>
                  <text x={across ? lx : lx + w / 2} y={ly} fontSize={u * 9.5} textAnchor="middle" dominantBaseline="central">{label}</text>
                </g>
              );
            })}
            {/* Draw cursor dot before first waypoint */}
            {drawMode && ghostPt && waypoints.length === 0 && (
              <circle cx={ghostPt.x} cy={ghostPt.y} r={vbScale * 3}
                      style={{ fill: 'var(--accent-hi)' }} opacity={0.5} pointerEvents="none"/>
            )}

            {/* ── Selection box and rotate corners (Draw mode, Selection tool) ── */}
            <SelectionBox color={selectionBoxColor} box={selectionEdges ? selectionBox : null} rotateDrag={rotateDrag} scaleDrag={scaleDrag} unit={annotationScale}
                          showHandles={boundingBox && tool === 'select'} scaling={tool === 'select'}
                          disabled={spaceHeld || isPanning} onRotateStart={startSelectionRotate} onScaleStart={startSelectionScale}/>
            {wiringToolsOn && <WireJumperLayer compiled={compiledWiring} show={wirePrefs.wires} tool={tool} drag={wireGestures.drag} unit={annotationScale}/>}
            <JoinLine line={join.line} unit={annotationScale}/>
            {tool === 'rotate' && selectionBox && <PivotMark pivot={pivot} unit={annotationScale}/>}
            {stripPop && popLine && <ReflectLine line={popLine} unit={annotationScale}/>}
            {tool === 'reflect' && (reflectDrag || reflectPending) && <ReflectLine line={reflectDrag || reflectPending.line} unit={annotationScale}/>}
            <StripEndHandles color={stripEndHandles ? selectionColorOf(stripEndHandles.id) : undefined} handles={selectionEdges ? stripEndHandles : null} endDrag={endDrag} unit={annotationScale}
                             disabled={spaceHeld || isPanning || Boolean(rotateDrag)} onStart={startStripEndDrag}/>

            {/* ── Empty state (hidden while the starter ghost previews a shape) ── */}
            {!svgText && strips.length === 0 && !starterGhost && (
              <>
                <rect x="1" y="1" width="638" height="398" rx="4" className="la-canvas-empty-frame" data-testid="canvas-empty"/>
                <text x="320" y="192" textAnchor="middle" fontSize="14" className="la-canvas-empty-title">
                  Drop your artwork here
                </text>
                <text x="320" y="212" textAnchor="middle" fontSize="11" className="la-canvas-empty-note">
                  An SVG from Illustrator keeps its layers (File, Export As, SVG)
                </text>
              </>
            )}
          </svg>

          {stripPop && <StripPopover pop={stripPop} onAim={setPopSide} onChoose={chooseStripPop} onCancel={closeStripPop}/>}
          {tool === 'reflect' && reflectPending && <ReflectPopover at={reflectPending.at} onChoose={applyReflect} onCancel={cancelReflect}/>}

          {/* ── Rubber-band lasso overlay (absolute inside viewport — position:fixed breaks with backdrop-filter ancestors) ── */}
          {addStrip?.readout && <AddStripReadout {...addStrip.readout}/>}
          {rubberBand && (
            <div style={{
              position: 'absolute',
              left:   Math.min(rubberBand.x1, rubberBand.x2),
              top:    Math.min(rubberBand.y1, rubberBand.y2),
              width:  Math.abs(rubberBand.x2 - rubberBand.x1),
              height: Math.abs(rubberBand.y2 - rubberBand.y1),
              border: '1px dashed var(--accent)',
              background: 'var(--accent-soft)',
              pointerEvents: 'none',
              zIndex: 9999,
              userSelect: 'none',
            }}/>
          )}
        </div>
        {addStrip?.open && addStrip.tray}
        {!wirePicture && overlayActive && overlayCanvas.selected && !wallView && !paintOn && !isEditingGesture && compsView !== 'all' && (
          <OverlayBar canvas={overlayCanvas} strips={hardware} svgRef={svgRef} stageRef={stageRef}/>
        )}
        {!wirePicture && compsView === 'all' && draw.mode === 'draw' && !draw.drawMode && !paintOn && <AllCompsBoards strips={paintStrips} art={compArt} viewBox={viewBox}/>}
        </div>{/* .stage */}

        {showSvgWiring && svgWireMessage && <p className="la-svg-wire-feedback" role="status">{svgWireMessage}</p>}

        {/* One card at a time: a show being offered or tried comes before the symmetry question. */}
        {stageCard}
        {offer && !stageCard && (
          <SymmetryOffer suggestion={offer} strips={hardware}
                         onMirror={applyOffer}
                         onChoose={() => {
                           applyOffer();
                           // Bring the inspector up (it may be folded away on a
                           // phone) and its sides into view.
                           const handle = document.querySelector('[data-testid="layout-sheet-handle"][aria-expanded="false"]');
                           handle?.click();
                           requestSymmetryReveal();
                         }}
                         onKeep={() => setLayoutSymmetryOfferDismissed?.(true)}/>
        )}

        {focusActive && focusCentre && !offer && !stageCard && (
          <SymmetryFocusCard fold={focusFold} fits={focusFits} dealt={Boolean(focusSuggestion?.dealt)} moved={Boolean(symmetryFocus.centre)}
                             onDone={() => { stopPulse(); setPulseSide(null); setSymmetryFocus(null); }}
                             onPulse={runPulse}
                             onRecentre={() => { setSymmetryFocus({ centre: null }); placeSidesAbout(null); }}/>
        )}


        {/* With the panels hidden, one quiet way to bring them back. */}
        {viewOptions?.panelsHidden && (
          <button type="button" className="la-show-panels" data-testid="layout-show-panels"
                  onClick={viewOptions.onTogglePanels}>Show panels</button>
        )}

        {/* A quiet note after something is deleted, with the way back. */}
        {note && (
          <div key={note.id} className={`la-canvas-note${note.undo ? '' : ' is-brief'}`} role="status" data-testid="canvas-note">
            <span>{note.text}</span>
            {note.undo && <button type="button" onClick={onNoteUndo}>Undo</button>}
          </div>
        )}

        {/* ── The status bar along the bottom of the canvas (Illustrator's status area):
             zoom, cursor in mm, what is selected, and the counts. The counts keep
             the old chip: hovering or focusing it opens the full readouts upward. ── */}
        {chrome ? (
          <div className="lw-status-bar" data-testid="canvas-status-bar" role="group" aria-label="Canvas status">
            <span className="sb-seg sb-zoom"><ZoomMenu zoom={zoom} above testId="layout-canvas-zoom" items={viewItems}/></span>
            <span className="sb-seg sb-cursor" data-testid="canvas-status-cursor">{cursorMm ? <>X <b>{cursorMm.x}</b> Y <b>{cursorMm.y}</b> mm</> : <span className="sb-dim">X – Y – mm</span>}</span>
            <span className="sb-seg sb-selection" data-testid="canvas-status-selection">{selectionSummary}</span>
            {wireHint && <span className="sb-seg sb-hint" data-testid="canvas-status-hint">{wireHint}</span>}
            <span className="sb-grow"/>
            <div className="la-chip" tabIndex={0} role="group" aria-label="Canvas readout" data-la-chip="">
              <div className="la-chip-more">
                <div className="la-chip-more-in">
                  <div className="la-overlay tl">
                    <div><span className="k">artwork</span><span className="v">{parsedVb(viewBox).w} × {parsedVb(viewBox).h}</span></div>
                    {layers.length > 0 && <div><span className="k">layers</span><span className="v">{layers.length}</span></div>}
                    <div><span className="k">strips</span><span className="v">{strips.length}</span></div>
                    <div><span className="k">leds</span><span className="v">{totalLeds.toLocaleString()}</span></div>
                  </div>
                  <div className="la-overlay br">
                    <div title="Emit: which way the LEDs point"><span className="k">facing</span><span className="v">{existingStrip ? (stripFacingAngle(existingStrip) === null ? 'all around' : `${stripFacingAngle(existingStrip)}°`) : '—'}</span></div>
                  </div>
                </div>
              </div>
              <span className="la-chip-line" data-testid="canvas-status-chip">
                {totalLeds.toLocaleString()} {totalLeds === 1 ? 'LED' : 'LEDs'} · {strips.length} {strips.length === 1 ? 'strip' : 'strips'}
              </span>
            </div>
          </div>
        ) : (
        <div className="la-chip" tabIndex={0} role="group" aria-label="Canvas readout" data-la-chip="">
          <div className="la-chip-more">
            <div className="la-chip-more-in">
              <div className="la-overlay tl">
                <div><span className="k">artwork</span><span className="v">{parsedVb(viewBox).w} × {parsedVb(viewBox).h}</span></div>
                {layers.length > 0 && <div><span className="k">layers</span><span className="v">{layers.length}</span></div>}
                <div><span className="k">strips</span><span className="v">{strips.length}</span></div>
                <div><span className="k">leds</span><span className="v">{totalLeds.toLocaleString()}</span></div>
              </div>
              <div className="la-overlay br">
                <div title="Emit: which way the LEDs point"><span className="k">facing</span><span className="v">{existingStrip ? (stripFacingAngle(existingStrip) === null ? 'all around' : `${stripFacingAngle(existingStrip)}°`) : '—'}</span></div>
                {cursorSvgPt && (
                  <div className="la-canvas-cursor"><span className="k">cursor</span><span className="v">{cursorSvgPt.x.toFixed(0)} · {cursorSvgPt.y.toFixed(0)}</span></div>
                )}
                <div><span className="k">zoom</span><span className="v"><ZoomMenu zoom={zoom} above testId="layout-canvas-zoom" items={viewItems}/></span></div>
              </div>
            </div>
          </div>
          <span className="la-chip-line" data-testid="canvas-status-chip">
            {totalLeds.toLocaleString()} {totalLeds === 1 ? 'LED' : 'LEDs'} · {strips.length} {strips.length === 1 ? 'strip' : 'strips'} · {Math.round(zoom * 100)}%
          </span>
        </div>
        )}
        <div className="la-overlay la-fit-corner">
          <div className="la-canvas-view-actions">
            {onZoomBy && <>
              <button type="button" className="la-fit-board" aria-label="Zoom out" title="Zoom out" onClick={() => onZoomBy(1 / 1.25)}>
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12"/></svg>
              </button>
              <button type="button" className="la-fit-board" aria-label="Zoom in" title="Zoom in" onClick={() => onZoomBy(1.25)}>
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M10 4v12"/></svg>
              </button>
            </>}
            <button
              type="button"
              className="la-fit-board"
              aria-label="Fit board"
              title={tip('zoom-fit', 'Fit board')}
              onClick={onFitBoard}>
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M7 3H3v4M13 3h4v4M17 13v4h-4M7 17H3v-4"/>
              </svg>
            </button>
          </div>
        </div>
      </main>
  );
}
