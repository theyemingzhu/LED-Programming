import { showCompBoards } from './pattern-tabs.js';
import { LayoutPrompt } from './CreativeStates.jsx';
import { pixelsInPlaybackOrder } from '../lib/wiringCompiler.js';
import { beginCardAction, finishCardAction, noteCardAction, subscribeCardActionTrail } from '../lib/cardActionTrail.js';
import { actionTarget, beginCompAction, beginCompositionSwitch, beginEditorSave, storedByCard, manualLayoutIssue } from '../lib/editorTrail.js';
import { UiCard } from '../components/ui/UiCard.jsx';
/* Light Weaver v3 — Patterns & Mixes (faithful to v3, cleaned + recolored) */
/* Exact mockup file, converted from window-global script to ES module.
   The visual body (helpers + JSX structure + class names) is the mockup's own.
   Only data + handlers are real now: the SAMPLE bank/mixes/local useState that
   drove the mockup are replaced with the live pattern bank, ProjectContext, and
   the real handlers ported from the old PatternsScreen. No visual markup, class
   names, or LED-render helpers changed. */
import React, { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { saveCardBackupAfterInstall, useOpenCardProject } from './CardPickup.jsx';
import { useCardTabs } from './CardTabsContext.jsx';
import { cardSwitchPending } from '../lib/cardSwitch.js';
import { LAYOUT_BACKUP_TOO_BIG_SENTENCE } from '../lib/cardLayoutBackup.js';
import { awaitingPatternSave, passivePatternAccessLoss, splitPatternCardNotice, shouldClearRecoveryGate, shouldRetryAfterTransientFailure, cardChangedSinceSeen, TRANSIENT_RETRY_WINDOW_MS } from '../lib/patternGate.js';
import { bindRestartPreview, capturePreviewCheck, previewAfterInterruption, previewAfterPickup, previewAfterRestore, previewAfterSave, trustedRestoreTile } from '../lib/restartPatternPreview.js';
import { canRetryPreviewTile, stockPreviewKey } from '../lib/previewRecovery.js';
import { cardPickupKey } from '../lib/cardPickup.js';
import { firstRunLookKey, playStarterPattern, starterPatternKey } from '../lib/firstRunLook.js';
import { checkingFirstLights } from '../lib/firstInstallState.js';
import { getLightsDirector } from '../lib/lightsDirector.js';
import { I, LedRow, PATTERN_CATS, SWATCHES, GEOMETRY } from './lw-shared.jsx';
import PatternShapeTile from './PatternShapeTile.jsx';
import { createTilePieceSelector, createTileYield } from '../lib/carvedTile.js';
import { compactBankContext, PatternCategories, SectionPatternName } from './PatternControls.jsx';
import { PieceCaption, PreviewMeta, readStageView, writeStageView } from './PieceCaption.jsx';
import { SetupJourneyChip } from '../components/SetupJourneyChip.jsx';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID, adaptPattern, adaptSavedLook, defaultWarmPatternId } from './v3-data.js';
import { useProject } from '../state/ProjectContext.jsx';
import { isNewLayoutEmpty } from '../lib/projectModel.js';
import ListenToggle, { cardLacksCapability } from './ListenToggle.jsx';
import { useCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { bankPreviewPatternId, getCardPatternById } from '../lib/cardPatternBank.js';
import { getPatternById } from '../lib/patternRegistry.js';
import { CUSTOM_PATTERNS_EVENT, loadCustomPatterns } from '../lib/customPatterns.js';
import { compilePattern, normalizePalette, renderPixelFrame } from '../lib/frameEngine.js';
import { applyLookColorModifiers, tintPaletteForLook, LW_DEFAULT_CUSTOM_SATURATION } from '../lib/previewColorModifiers.js';
import {
  LOOK_SPEED_SLIDER_MAX,
  LOOK_SPEED_SLIDER_MIN,
  lookSpeedToSliderValue,
  sliderValueToLookSpeed,
} from '../lib/controlScale.js';
import {
  DEFAULT_CARD_VISUAL_LOOK,
  cardColorToHex,
  cardHueToDegrees,
  cardSaturationToChroma,
  hexToCardColor,
} from '../lib/cardVisualLook.js';
import { readProjectStackDraft, writeProjectStackDraft, clearProjectStackDraft, migrateLegacyPatternDraft, writePatternLabEditHandoff } from '../lib/patternEditSession.js';
import { localStudioHandoffCandidate } from '../lib/cardStudioHandoff.js';
import { localNetworkAnswer } from '../lib/placeSession.js';
import { recipeFromLook } from '../lib/patternLabFromLook.js';
import { normalizePatchBoard } from '../lib/patchBoard.js';
import {
  ALL_SECTIONS_TARGET_ID,
  MAX_SAVED_LOOKS,
  applyLookToPatchBoard,
  applySavedLookToPatchBoard,
  copyLookToAllSections,
  deriveSectionTargets,
  deleteSavedLookFromController,
  findSavedSectionLook,
  normalizeSavedLooks,
  normalizeSectionVisualLook,
  saveCurrentLookToController,
  targetLabel,
} from '../lib/sectionLookModel.js';
import {
  derivePlaylistLookIds,
  patternPickerPlaylist,
  makeComboPlaylistItem,
  makePatternPlaylistItem,
  normalizeCardPlaylist,
  playlistContainsCombo,
  playlistContainsPattern,
} from '../lib/cardPlaylist.js';
import { promotePatternFirst } from '../lib/installController.js';
import {
  cardConnectionOptionsFor,
  cardHostToUrl,
  discoverCardStatus,
  isLocalCardHost,
  normalizeCardHost,
  readStoredCardHost,
  statusReadBefore,
  writeStoredCardHost,
} from '../lib/cardConnection.js';
import { isCardTransportConnected } from '../lib/cardConnectionFlow.js';
import { playingAfterPlaceLook, watchPlaceLooks } from '../lib/placeLook.js';
import { editorPaused, resumeEditor, useEditorPaused } from '../lib/installedLook.js';
import { buildCardRuntimePackageFromProject } from '../lib/cardRuntimeProject.js';
import { classifyCardReadiness, installedProjectIdFromCardStatus } from '../lib/cardReadiness.js';
import { cardEditTarget, cardEditTargetChanged, markCardEditIntentAbandoned, readCardEditIntent } from '../lib/cardEditIntent.js';
import { openCardFlow } from '../lib/cardFlowEntry.js';
import { deriveCardAccess } from '../lib/cardAccess.js';
import { evaluateCardInstallGate, STAGED_WIRING_CONFLICT_MESSAGE } from '../lib/cardInstallGate.js';
import { currentInstallation, lifecycleLabel, sameLiveProject, structurallyInstalledRecord } from '../lib/projectLifecycle.js';
import { sanitizeProjectId } from '../lib/projectIdentity.js';
import { clearLooksRemovedByOwner, mergeCardLooksIntoController, noteLooksRemovedByOwner, readCardLooksController } from '../lib/lookLossGuard.js';
import {
  clearPendingCardSave, newSaveAttemptId, pendingDraftFingerprint, pendingSaveHeldByCard, readPendingCardSave, writePendingCardSave,
} from '../lib/pendingCardSave.js';
import {
  consumeCardEditAuthorization,
  currentCardProjectAuthorizationExpiresAt,
  ensureCardEditAuthorization,
  renewCardEditAuthorization,
} from '../lib/cardEditAuthorization.js';
import { cardRewire } from '../lib/cardRewireRule.js';
import { cardSaveLightTestSentence } from '../lib/cardSaveOutcome.js';
import { buildCardConfigHandoffUrl, cardConfigRequiresWiringTest, cardStorageJson, pushConfigToCard, readCardProjectEvidence, readCardStatusEnvelope, withCardReadRetry, CARD_READ_RETRY, cardGaveNoAnswer } from '../lib/cardPushClient.js';
import { getCardLinkState, isCardLinkUserDisconnected, noteCardCheckHold, noteCardCheckRelease, noteCardRestartPlanned, noteCardRestartSettled, reportDirectCardStatus } from '../lib/cardLink.js';
import { prepareCardStoragePayload } from '../lib/cardStoragePayload.js';
import { connectedCardConfigLimitBytes, connectedCardEvidence, connectedCardTableLimits, studioFingerprintsForCard } from '../lib/cardCapabilityEvidence.js';
import { reconcileCardProjectFingerprint } from '../lib/cardProjectResolver.js';
import { assertCardDeploymentPreflightIdentity, CARD_RESTART_WAIT_MS, prepareCardDeployment, waitForCardDeploymentVerification } from '../lib/cardDeployment.js';
import { getCardWiringStatus } from '../lib/cardWiringSafety.js';
import { runtimePackageForCardOperation } from '../lib/testStrip.js';
import { captureCardOwnLook, releasePatternPreview } from '../lib/patternPreviewRelease.js';
import { decideLiveControlProjectAuthority, cardZoneRangesMatch, pushLivePreviewToCard, readBackLivePreview, readRestartedPreview, flashSectionOnCard } from '../lib/cardLiveControl.js';
import { freshJourneyEvidence } from '../lib/cardJourneyEvidence.js';
import { useCardJourneyEvidence } from '../hooks/useSetupJourney.js';
import { cardSectionSummary } from '../lib/cardSectionSync.js';
import { connectCardTransport, getActiveCardTransportAuthority, probeKnownStation, readPersistedCardIdentity } from '../lib/cardTransport.js';
import { previewReplyTimeout } from '../lib/cardIdentity.js';
import { retryWhileTransient } from '../lib/cardTransientFailure.js';
import { recoverCardLightsVerified } from '../lib/cardRecoverLights.js';
import { withStudioHardwareOperation } from '../lib/studioHardwareOperation.js';
import { useSetupJourney } from '../hooks/useSetupJourney.js';
import {
  cardActionReducer,
  physicalPreviewState,
  unverifiedDraftTargets,
  classifyCardActionFailure,
  createCardActionState,
} from '../lib/cardAction.js';
import { dismissNoticeKey, publishNotice } from '../lib/noticeLayer.js';
import { createProjectPreviewStrip, previewTouchSegments } from '../lib/previewVisuals.js';
import { shownTwins, withTwinSegments } from '../lib/stripTwins.js';
import {
  preparePatternPreviewSegments,
  fitPreviewViewBox,
  readPatternPreviewUiState,
  writePatternPreviewUiState,
  segmentsReactToSound,
} from '../lib/patternPiecePreview.js';
import {
  CARD_BRIDGE_CHANGED_EVENT,
  acquireCardBridgeFromGesture,
  cardBridgeFeatureGap,
  getCardBridgeState,
  takePopupEdit,
  hasCardBridge,
  sendCardBridgeRequest,
  openLocalCardPage } from '../lib/cardBridge.js';
import { computeSymmetryFit } from '../lib/symmetry.js';
import { StripColorOrderCheck } from '../components/layout/wire/StripColorOrderCheck.jsx';
import { stripColorPath } from '../lib/stripColorTest.js';
import { PatternPreview } from './PatternPreview.jsx';
import { CompCardPreview } from './CompCardPreview.jsx';
import { lightsHeld, onLightsLetGo, suspendLights } from '../lib/lightsHold.js';
import { deriveSectionPresentationRows, sectionPatternSource } from '../lib/sectionPresentation.js';
import { ProjectStackSummary } from '../components/patterns/ProjectStackSummary.jsx';
import { StackLibraryTabs, stackLibraryPanelId, stackLibraryTabId } from '../components/patterns/StackLibraryTabs.jsx';
import { activateStackCardControl } from '../components/patterns/activateStackCardControl.js';
import {
  addProjectStacksToPlaylist,
  createProjectStackId,
  duplicateProjectStack,
  getProjectStackCompatibility,
  getProjectStackReview,
  renameProjectStack,
  repairProjectStack,
  suggestProjectStackName,
  summarizeProjectStack,
} from '../lib/projectStacks.js';
import {
  SIDES_HEADING,
  SIDES_OPTIONS,
  hasSymmetrySides,
  isSideTarget,
  sectionLabelCopy,
  sectionMetaCopy,
  sidesHintCopy,
} from '../lib/mirrorSectionCopy.js';
import { groupSectionRows, sectionRegisterScale } from '../lib/sectionHierarchy.js';
import { LookArtwork } from '../components/patterns/LookArtwork.jsx';
import { useGroupings } from '../components/layout/hooks/useGroupings.js';
import { groupingReactsToSound } from '../lib/soundSpread.js';
import { earlierLooks, lookToComp } from '../lib/lookToComp.js';
import { CompShelf, compPreviewSegments, openComp, playingComps } from './lw-pattern-comps.jsx';
import { PatternsDock, PatternsTarget } from './patterns-dock.jsx';
import { IdeasPanel, PatternTabs, YoursShelf } from './patterns-tabs.jsx';
import { createGpioColors } from '../components/layout/shared/gpioColors.js';
import { AllCompsBoards } from '../components/layout/comps/AllCompsBoards.jsx';
import { CompsGrid, spineColours } from '../components/layout/comps/CompsGrid.jsx';
import { useMediaMatch } from '../lib/useMediaMatch.js';
import { useRowSelection } from '../components/layout/comps/rowSelectionStore.js';
import { carryLooks, ownSwatchIdOf, playOnRows, readAdjust, rowsInWords, shortSwatchName } from '../lib/adjust.js';
import { activeColumnId, columnView, columnsOf } from '../lib/compColumns.js';
import { WHOLE_ROW, gridLayerRows } from '../lib/compGrid.js';
import { WHOLE_PIECE, activeGrouping, findLayer, groupingsAreEmpty, groupingsForProject, layerRef, parseRef, swatchOf } from '../lib/groupings.js';
import { columnLocked } from '../lib/compLock.js';
import { editorGroupings } from '../lib/editorGroupings.js';
import { legacyInspectorDefault } from '../lib/layoutSideTab.js';
import { writeLayoutMode } from '../lib/layoutMode.js';
import { keepPieceLit } from '../lib/litPiece.js';
import { BeforeHold } from '../components/ui/BeforeHold.jsx';
import { FIND_PATTERN_EVENT } from '../components/find/findStore.js';
import { fitParts } from '../lib/fitParts.js';
import { PieceTouch } from './PieceTouch.jsx';
import { layerChips } from '../components/layout/timeline/layerChips.js';
import './patterns-workspace.css';
import '../styles/project-stacks.css';
import './patterns-studio.css';
import './patterns-page.css';
import { PaneDock, PanesMenu, usePanesFit } from './PaneDock.jsx';
import { PATTERN_PANES } from '../lib/panePages.js';
import { PaceLine } from '../components/layout/layers/PatternPanel.jsx';
import { SwatchFilter } from '../components/layout/layers/SwatchFilter.jsx';
import { matchesFilters, matchesSearch, swatchFacets } from '../lib/swatchFilter.js';
import { STUDIO_ROUTE_EVENT } from '../lib/studioRoute.js';
import { RoomSlot } from '../components/RoomSlot.jsx';
import { SaveToCardButton } from '../components/topbar/SaveToCardButton.jsx';
import { PieceStatus } from '../components/topbar/PieceStatus.jsx';
import { CardCheckDialog } from '../components/card/CardActionTrail.jsx';
import { useWiringNeedsTest } from '../lib/followState.js';
import { useKeepOnPiece } from '../hooks/useKeepOnPiece.js';
import { canControlCard, controllerLink, getCardController, knownController, noteControllerScreen, requestCardControl } from '../lib/cardController.js';
import { claimEditor, currentPatternPress, editorHistoryAction, editorLeads, editorMaySend, prepareEditorSave, useCheckingLights, useEditorController } from '../lib/editorControl.js';
import { compSource } from '../lib/whatPlays.js';
import { swatchLabel } from '../components/layout/timeline/timelineColours.js';
import { patternStorageTarget } from '../lib/viewerSave.js';
import { holdUpdateForCardSave, stillHoldsDesign } from '../lib/keepOnPiece.js';

const SAVE_RESTART_NOTICE = 'Restarting the card…';

// Opening a saved look writes its section looks onto the patch board. A side is
// not a patch, so its look is written through the symmetry, the way the look
// itself plays its sides (mirrored unless the look says otherwise).
function applySavedLookWithSides({ patchBoard, strips, savedLook, symmetry = null }) {
  let next = applySavedLookToPatchBoard({ patchBoard, strips, savedLook });
  const sides = Array.isArray(symmetry?.sides) ? symmetry.sides : [];
  if (!savedLook || !sides.length) return next;
  for (const [targetId, sectionLook] of Object.entries(savedLook.sectionLooks || {})) {
    if (!sides.some(side => side.id === targetId)) continue;
    next = applyLookToPatchBoard({ patchBoard: next, strips, targetId, look: sectionLook, symmetry, sidesMirrored: savedLook.sidesMirrored !== false });
  }
  return next;
}

// Deleting a look changes these fields together. The controller provider
// independently retains hardware verification and may normalize other fields.
function lookDeletionState({ looks, playlist, activeLookId, controls }) {
  return { looks, playlist, activeLookId, patternCycleIds: controls?.encoder?.patternCycleIds };
}

function StackSectionFix({ savedLook, targets, review, defaultPatternName, onUpdate, showName = false, quiet, testId, disabled }) {
  const consequenceId = useId();
  const sections = targets.filter(target => target.kind === 'section');
  const matching = sections.filter(target => findSavedSectionLook(savedLook, target)).length;
  const consequence = [
    matching > 0 && 'Keeps matching settings.',
    matching < sections.length && `New sections use ${defaultPatternName}.`,
    review.removedSectionIds.length > 0 && 'Drops removed assignments.',
  ].filter(Boolean).join(' ');
  return <div className="project-stack-review" data-testid={testId}>
    <div>
      <strong>{showName ? savedLook.label : 'Sections changed'}</strong>
      {consequence && <p id={consequenceId} className={quiet ? 'sr-only' : undefined}>{consequence}</p>}
    </div>
    <button type="button" className="btn" aria-label={`Update sections for ${savedLook.label}`}
      aria-describedby={consequence ? consequenceId : undefined} title={quiet ? consequence : undefined}
      disabled={disabled} onClick={onUpdate}>Update sections</button>
  </div>;
}

const sectionOrderKey = projectId => `lw_pattern_section_display_v1:${String(projectId || 'default')}`;
const PATTERN_DRAG_TYPE = 'application/x-lightweaver-pattern';
const BROWSE_REPEAT_CLICK_MS = 500;
function readSectionDisplayOrder(projectId) {
  try {
    const value = JSON.parse(window.localStorage.getItem(sectionOrderKey(projectId)) || '[]');
    return Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
function writeSectionDisplayOrder(projectId, ids) {
  try { window.localStorage.setItem(sectionOrderKey(projectId), JSON.stringify(ids)); } catch { /* Optional UI preference. */ }
}

// How fast a pattern is, in words.
const SPEED_WORDS = { SLOW: 'Slow', MED: 'Medium', FAST: 'Fast' };
// Mockup geometry id -> live symSettings.
// Problems the owner has read and put away, until the page is loaded again.
const putAwayIssues = new Set();
const STAR_ICON = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.6 6 .7-4.4 4.1 1.2 6L12 16.8 6.6 19.4l1.2-6L3.4 9.3l6-.7z" /></svg>;
  const PLUS_ICON = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
  const GEOMETRY_SETTINGS = {
    none: { enabled: false, type: 'none' },
    mirror: { enabled: true, type: 'mirror-hv' },
    mandala: { enabled: true, type: 'radial', count: 8, twist: 0 },
    kaleido: { enabled: true, type: 'kaleido', slices: 6 },
  };
  function geometryIdFromSettings(settings = {}) {
    if (!settings?.enabled || settings.type === 'none') return 'none';
    if (String(settings.type).startsWith('mirror')) return 'mirror';
    if (settings.type === 'radial') return 'mandala';
    if (settings.type === 'kaleido') return 'kaleido';
    return 'none';
  }

  // Label left, bar right. The name and its one-line hint explain the control
  // on the left of the row; the fader and the number it is currently reading
  // sit together on the right, because the value belongs to the bar and not to
  // the word. The readout keeps its `-readout` test id where it moved to.
  function Slider({ k, hint, v, value, min, max, step, onChange, testId }) {
    return (
      <div className="slider-row">
        <div className="lab"><span className="k">{k}</span>{hint ? <span className="hint">{hint}</span> : null}</div>
        <div className="sl-bar">
          <input className="lw" type="range" aria-label={k} style={{ '--fill': `${Math.round(((value - min) / ((max - min) || 1)) * 100)}%` }} min={min} max={max} step={step} value={value} data-testid={testId ? `${testId}-slider` : undefined} onChange={(e) => onChange(parseFloat(e.target.value))} />
          <span className="v" data-testid={testId ? `${testId}-readout` : undefined}>{v}</span>
        </div>
      </div>);

  }

  // small glowing sine strand for the Color & motion preview
  function Strand({ tint }) {
    return (
      <svg viewBox="0 0 320 96" preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: "100%" }}>
        <defs>
          <filter id="pm-glow" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="3.4" /></filter>
        </defs>
        <path d="M14 58 C 70 22, 110 22, 160 50 C 210 78, 250 78, 306 42" fill="none" stroke={tint} strokeWidth="6"
        strokeLinecap="round" strokeDasharray="0.1 9.2" opacity="0.9" filter="url(#pm-glow)" />
        <path d="M14 58 C 70 22, 110 22, 160 50 C 210 78, 250 78, 306 42" fill="none" stroke="oklch(0.99 0.02 90)" strokeWidth="2"
        strokeLinecap="round" strokeDasharray="0.1 9.2" />
      </svg>);

  }

  // Live version of the Color & motion strand: paints a flowing gradient sampled
  // from the REAL pattern frame, so switching patterns and tuning the sliders is
  // reflected here too. Falls back to the static strand when there's no code.
  function LiveStrand({ patternId, pal, tint, look }) {
    const gradId = useId();
    const codeId = useMemo(() => resolveCodePatternId(patternId), [patternId]);
    const fn = useMemo(() => (codeId ? compilePattern(codeId) : null), [codeId]);
    const paletteNorm = useMemo(() => normalizePalette(pal), [pal]);
    const N = 16;
    const strip = useMemo(() => buildPreviewStrip(N), []);
    const stopRefs = useRef([]);
    const live = useRef({});
    live.current = { fn, codeId, paletteNorm, strip, look };

    useEffect(() => {
      if (!fn) return undefined;
      let raf = 0;
      let start = null;
      const tick = (now) => {
        if (start === null) start = now;
        const s = live.current;
        const tMs = now - start;
        const px = applyLookColorModifiers(renderPixelFrame({
          t: tMs / 1000,
          strips: [s.strip],
          patternId: s.codeId,
          activeFn: s.fn,
          paletteNorm: s.paletteNorm,
          masterBrightness: s.look?.brightness ?? 1,
          masterSpeed: s.look?.speed ?? 1,
        }).pixels, tMs, s.look || {});
        for (let i = 0; i < N; i++) {
          const el = stopRefs.current[i];
          if (!el) continue;
          const c = px[i] || { r: 0, g: 0, b: 0 };
          el.setAttribute('stop-color', `rgb(${c.r},${c.g},${c.b})`);
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }, [fn]);

    if (!fn) return <Strand tint={tint} />;

    return (
      <svg viewBox="0 0 320 96" preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: "100%" }}>
        <defs>
          <filter id={`glow-${gradId}`} x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="3.4" /></filter>
          <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1="14" y1="0" x2="306" y2="0">
            {Array.from({ length: N }, (_, i) =>
              <stop key={i} ref={(el) => { stopRefs.current[i] = el; }} offset={`${(i / (N - 1)) * 100}%`} stopColor="#000" />
            )}
          </linearGradient>
        </defs>
        <path d="M14 58 C 70 22, 110 22, 160 50 C 210 78, 250 78, 306 42" fill="none" stroke={`url(#${gradId})`} strokeWidth="6"
        strokeLinecap="round" strokeDasharray="0.1 9.2" opacity="0.95" filter={`url(#glow-${gradId})`} />
      </svg>);

  }

  // ledColors + LedRow moved to lw-shared.jsx so Playlist can draw the same
  // bead strand for the same pattern instead of a flat gradient block.
  // Resolve a card-bank pattern id to the real library pattern that actually
  // has runnable per-pixel code. Card ids either match a library pattern
  // directly (sparkle, aurora…) or point at one via previewPatternId/preset.
  function resolveCodePatternId(patternId) {
    if (!patternId) return null;
    // Connected to a card that plays bank 2: show what that card plays for the name.
    const bank = bankPreviewPatternId(patternId);
    if (bank) return bank;
    if (getPatternById(patternId)) return patternId;
    const card = getCardPatternById(patternId);
    const candidate = card?.previewPatternId || card?.preset;
    if (candidate && getPatternById(candidate)) return candidate;
    return null;
  }

  // Synthetic horizontal strip so the frame engine has geometry to render onto.
  function buildPreviewStrip(n) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const p = n > 1 ? i / (n - 1) : 0.5;
      pts.push({ x: p, y: 0.5, p });
    }
    return { id: 'preview', pts, brightness: 1, speed: 1 };
  }

  // The wiring compiler keeps source LEDs in canonical order and records the
  // physical direction on each compiled run. Apply that metadata only for the
  // visual preview so its bead order matches the real wire without changing
  // the runtime package consumed by the card.
  function wiringInPhysicalPreviewOrder(compiledWiring) {
    if (!compiledWiring?.pixels?.length || !compiledWiring?.runs?.length) return compiledWiring;
    return { ...compiledWiring, pixels: pixelsInPlaybackOrder(compiledWiring) };
  }

  // Runs the REAL compiled pattern through the frame engine on a rAF loop, applies
  // the card's exact color post-pass (hue/saturation/breathe/drift), and paints
  // each bead per frame — so Sparkle sparkles, Fire flickers, and every slider
  // recolors the preview the way the card will. Falls back to the static palette
  // strand only when a pattern has no runnable code.
  function LivePreviewRow({ patternId, pal, look, previewStrip, n = 22, big = false, symSettings }) {
    const codeId = useMemo(() => resolveCodePatternId(patternId), [patternId]);
    const fn = useMemo(() => (codeId ? compilePattern(codeId) : null), [codeId]);
    const paletteNorm = useMemo(() => normalizePalette(pal), [pal]);
    const strip = previewStrip || buildPreviewStrip(n);
    n = strip.pts.length || n;
    const beadRefs = useRef([]);
    const live = useRef({});
    live.current = { fn, codeId, paletteNorm, strip, look, n, big, symSettings };

    useEffect(() => {
      if (!fn) return undefined;
      let raf = 0;
      let start = null;
      const tick = (now) => {
        if (start === null) start = now;
        const s = live.current;
        const tMs = now - start;
        const frame = renderPixelFrame({
          t: tMs / 1000,
          strips: [s.strip],
          patternId: s.codeId,
          activeFn: s.fn,
          paletteNorm: s.paletteNorm,
          masterBrightness: s.look?.brightness ?? 1,
          masterSpeed: s.look?.speed ?? 1,
          symSettings: s.symSettings,
        });
        const px = applyLookColorModifiers(frame.pixels, tMs, s.look || {});
        const offIndexes = new Set(s.strip.offIndexes || []);
        for (let i = 0; i < s.n; i++) {
          const el = beadRefs.current[i];
          if (!el) continue;
          const c = offIndexes.has(i) ? { r: 0, g: 0, b: 0 } : (px[i] || { r: 0, g: 0, b: 0 });
          const col = `rgb(${c.r},${c.g},${c.b})`;
          el.style.background = col;
          el.style.boxShadow = `0 0 ${s.big ? 9 : 5}px ${col}, 0 0 ${s.big ? 20 : 11}px ${col}`;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }, [fn]);

    // No runnable code for this pattern → keep the old palette strand.
    if (!fn) return <LedRow pal={pal} n={n} big={big} wave />;

    return (
      <div className={"ledrow" + (big ? " big" : "")}>
        {Array.from({ length: n }, (_, i) =>
          <span key={i} ref={(el) => { beadRefs.current[i] = el; }} className="led" style={{ background: "#000" }} />
        )}
      </div>);
  }

  function LedStage({ patternId, pal, look, previewStrip, symSettings }) {
    return (
      <div className="pm-led-stage" data-testid="pattern-project-preview" data-preview-led-count={previewStrip?.pts?.length || 22} data-preview-order={(previewStrip?.order || []).join(',')} data-preview-symmetry={symSettings?.enabled ? symSettings.type : 'none'}>
        <LivePreviewRow patternId={patternId} pal={pal} look={look} previewStrip={previewStrip} n={22} big symSettings={symSettings} />
        <span className="sheen" />
      </div>);
  }

  // One wording for a refused tap, shared by the hero status line and the
  // notice rendered next to the pattern grid.
  function patternGateMessage(gate) {
    if (gate === 'blank') return 'This card has no project yet. Set up its LED strips, then install this Studio project.';
    if (gate === 'project') return 'Open Card and verify that this exact Studio project is still installed on this card before sending lights.';
    if (gate === 'restarting') return 'The card is restarting to apply your save. Your pick is kept in Studio; tap it again once the card is back.';
    return 'This card is not ready for pattern commands. Recover and verify it before sending lights.';
  }

  // F17-A: whether a live-preview send should go through the legacy bridge
  // pop-up, or can reach the card directly with no pop-up at all.
  //
  // An established bridge transport (from Connect, or an earlier fallback on
  // this exact card) always stays on the bridge — the same rule
  // CardControlDrawer uses (`preferBridge: link.transport === 'bridge'`,
  // with no https clause). Off that, https used to force the bridge
  // unconditionally, because a public Studio origin could not reach the
  // card directly. Chrome's Local Network Access rules changed that: a
  // private-network fetch/preflight now succeeds straight from the https
  // origin against a real card (measured against firmware 1548). So https
  // no longer means "must go through the pop-up" — it means "try a direct
  // transport probe first, and only fall back to the bridge when that
  // probe genuinely could not connect".
  //
  // `connectCardTransport` is the same entry point Connect uses
  // (cardTransport.js): a successful probe leaves the module's shared
  // authority set, so every later send finds it via
  // `getActiveCardTransportAuthority(host)` and goes direct without
  // probing again. The probe is bounded by its own internal
  // AbortController (~4s) and always resolves rather than hanging; a
  // rejection (an unreachable host, a pending or refused Local Network
  // Access permission) is treated the same as a refusal — fall back to the
  // bridge.
  //
  // F20/F21: the FIRST tap after a hard load can land before `cardLink` has
  // absorbed a single status read — `readiness === null`, `transport ===
  // ''`, `expectedCard === null`, exactly `initialCardLinkState()`. Reading
  // `!expectedCardId` there as "no card to probe" (the old behaviour) is
  // wrong: it is "no data yet", not "confirmed no identity". A persisted
  // identity from an earlier session (`lw_card_identity_v1`, synchronous in
  // localStorage) still names the card this owner expects, so probe with
  // THAT instead of forcing the pop-up on every fresh load —
  // `connectCardTransport`'s own `wrong-card` refusal already protects
  // against a stale persisted id. A card genuinely never paired (no
  // persisted identity either) still forces the bridge, unchanged.
  //
  // Returns `directProbeReady: true` only when THIS call's own probe just
  // came back connected — the signal `scheduleBrowseLivePreview`'s gate
  // needs to accept this exact tap without waiting for `cardLink.readiness`
  // to catch up (the dispatch the probe triggers lands in a later render,
  // not this microtask).
  async function resolveCardBridgePreference({ cardLink, cardHost }) {
    if (cardLink?.transport === 'bridge') return { needsBridge: true, directProbeReady: false };
    if (typeof window === 'undefined' || window.location?.protocol !== 'https:') {
      return { needsBridge: false, directProbeReady: false };
    }
    if (getActiveCardTransportAuthority(cardHost)) return { needsBridge: false, directProbeReady: false };
    const expectedCard = cardLink?.expectedCard || cardLink?.card || null;
    let expectedCardId = String(expectedCard?.id || expectedCard?.cardId || '').trim();
    if (!expectedCardId) {
      const bootstrapping = cardLink?.readiness == null && cardLink?.transport === '';
      const persistedId = bootstrapping ? String(readPersistedCardIdentity()?.id || '').trim() : '';
      if (!persistedId) return { needsBridge: true, directProbeReady: false };
      expectedCardId = persistedId;
    }
    // transport: n/a (this probe IS how resolveCardBridgePreference discovers whether direct works; F17-A/F21 preview routing, excluded by F36's own brief)
    const probed = await connectCardTransport({ host: cardHost, expectedCardId }).catch(error => ({ reason: error?.reason }));
    const connected = Boolean(probed?.connected);
    const localHandoff = !connected && !['wrong-card', 'firmware-incompatible', 'identity-missing'].includes(probed?.reason)
      ? localStudioHandoffCandidate(cardHost) : null;
    return { needsBridge: !connected, directProbeReady: connected, localHandoff };
  }

  // Card can return to Patterns before its independent layout read finishes.
  function ManualLayoutWarning({ link, projectId, installation, generation }) {
    const issue = React.useSyncExternalStore(subscribeCardActionTrail,
      () => manualLayoutIssue(link, projectId, installation, generation));
    return issue ? (
      <div role="status" data-testid="card-layout-warning">
        <UiCard tone="warning" title={issue === 'full' ? LAYOUT_BACKUP_TOO_BIG_SENTENCE : 'Studio could not verify the offline layout copy.'} />
      </div>
    ) : null;
  }

  // Mount neither the previous piece's preview nor its card controls while
  // the new drawing is empty. Its first real strip starts a fresh editor.
  function PatternScreen(props) {
    const { currentProject, active, connected, go } = props;
    if (!isNewLayoutEmpty(currentProject?.layout)) return <PatternEditor {...props} />;
    return (
      <div className="screen">
        <div className="screen-scroll pm-new-layout" data-testid="patterns-empty">
          <RoomSlot name="status" active={active}>
            <strong className="pm-artwork-name" data-testid="patterns-artwork-name">{currentProject.name}</strong>
          </RoomSlot>
          <RoomSlot name="save" active={active}>
            <SaveToCardButton connected={connected} disabled data-testid="pattern-install-on-card" />
          </RoomSlot>
          <h1 className="sr-only" tabIndex={-1}>Patterns</h1>
          <LayoutPrompt onOpen={() => go('layout')}/>
        </div>
      </div>
    );
  }

  function PatternEditor({ connected, cardLink, cardLifecycle, restoringCardConnection, currentProject, go, roomTab = '', onRoomTabChange, onOpenLocalHandoff, active = true }) {
    const cardTabs = useCardTabs();
    const switchingCard = Boolean(cardTabs?.switchingCard);
    const { workspaceAssets, session: cloudSession, capturePatternInstall } = useCloudLibrary();
    // F16: the shared journey is the one place that knows whether the card's
    // zones report a blackout — read here so the hero status line can say so
    // and the existing Recover lights button (data-testid="recover-lights",
    // below) can read as the primary action, without a second control.
    const patternsJourney = useSetupJourney({ cardLink, cardLifecycle, project: currentProject });
    const cardBlackedOut = patternsJourney.blackout === true;
    const {
      projectId,
      projectName,
      projectRevision,
      projectLifecycle,
      readProjectLifecycle,
      readStudioFingerprints,
      layoutHasLights,
      strips,
      layoutLayers: layers,
      updateLayoutGroupings,
      selectStrip,
      hidden,
      setStrips,
      viewBox,
      svgText,
      patchBoard,
      wiring,
      compiledWiring,
      layoutSymmetry,
      allStrips,
      sidesMirrored,
      setSidesMirrored,
      sectionTargets: projectSectionTargets,
      sectionFamilies,
      layoutLayerGroups,
      undoLayout,
      redoLayout,
      deriveProjectSectionTargets,
      setPatchBoard,
      standaloneController,
      setStandaloneController,
      markProjectEdited,
      markProjectInstalled,
      isProjectLifecycleMarkerCurrent,
      commitProjectStateWithoutEdit,
      markCardLookConfirmed,
      symSettings,
      setSymSettings,
      bpm,
      patternParams,
      activePatternId,
      setActivePatternId,
      gammaEnabled,
      gammaValue,
      serializeProject,
      flushProjectAutosave,
    } = useProject();
    // Comps: Layout arrangements played from the playlist, by reference.
    // Rows picked in Layout stay picked here, also when the piece has no comp yet:
    // the page then shows the rows Layout offers, and the first pattern makes the comp.
    // Once an owner has had Layout open the two pages stay on those rows, so what is
    // chosen on one is what the other shows.
    const [rowSelection, setRowSelection] = useRowSelection(projectId, projectLifecycle.generation);
    const [ownerLayout] = useState(() => !legacyInspectorDefault(import.meta.env));
    // An owner meets one Patterns page, whether Layout was opened before or not. A piece
    // with no artwork yet, or one folded by the older Geometry choice, keeps its own page.
    const carriesRows = Boolean((rowSelection && ((rowSelection.picked && rowSelection.refs.length) || (ownerLayout && rowSelection.by === 'layout')))
      || (ownerLayout && strips.length > 0 && !currentProject?.layout?.starterPending && !symSettings?.enabled && !layoutSymmetry));
    const offeredRows = useMemo(() => (carriesRows ? { gpioColors: wiring?.outputs ? createGpioColors(wiring, strips) : null, layers } : null), [carriesRows, wiring, strips, layers]);
    const [arrangements, updateArrangements, savedArrangements] = useGroupings(projectId, strips, offeredRows);
    const arrangementIds = useMemo(() => arrangements.groupings.map(grouping => grouping.id), [arrangements]);
    // The comp this page fills is the arrangement open in Layout, whenever it has
    // layers: the same record, so the two pages show one comp. With no layers the
    // page keeps its whole-piece behaviour.
    const openArrangement = activeGrouping(arrangements);
    const layerRows = useMemo(() => gridLayerRows(openArrangement), [openArrangement]);
    // An explicit Layout section edit owns its patch, even when importing
    // the artwork also created a layer for the entire output.
    const [layoutReturnStrip, setLayoutReturnStrip] = useState('');
    const [layoutReturnTargetId, setLayoutReturnTargetId] = useState('');
    const editingLayoutSection = layoutReturnStrip && projectSectionTargets.some(
      target => target.kind === 'section' && target.id === layoutReturnTargetId,
    );
    // Ideas plays on the rows of a comp, so opening it leaves a section edit.
    const paneTab = roomTab === 'ideas' ? roomTab : '';
    const layersMode = layerRows.length > 0 && (!editingLayoutSection || Boolean(paneTab));
    const onPhone = useMediaMatch('(max-width: 760px)');
    const panesOn = usePanesFit() && layersMode;
    // A piece with no comp yet offers its rows here, as Layout does; the first change makes the comp.
    const offersComp = Boolean(paneTab) && !layersMode && strips.length > 0;
    useEffect(() => {
      if (active && offersComp && openArrangement) setRowSelection({ groupingId: openArrangement.id, refs: [layerRef(WHOLE_PIECE)], by: 'patterns' });
    }, [active, offersComp, openArrangement?.id, projectId, projectLifecycle.generation]); // eslint-disable-line react-hooks/exhaustive-deps
    // The piece is lit here; Layout, opened next, keeps it lit with the same rows selected.
    useEffect(() => {
      if (active && ownerLayout && layersMode) keepPieceLit(projectId, projectLifecycle.generation);
    }, [active, ownerLayout, layersMode, projectId, projectLifecycle.generation]);
    // Comp edits use the same history on both pages. Layout's canvas handles
    // these shortcuts only while Layout is open.
    useEffect(() => {
      if (!active || !layersMode) return undefined;
      const onKeyDown = event => {
        const history = editorHistoryAction(event, 'pattern');
        if (!history) return;
        event.preventDefault();
        if (history === 'undo') undoLayout();
        else redoLayout();
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [active, layersMode, undoLayout, redoLayout]);
    const compId = layersMode ? openArrangement.id : null;
    const source = useMemo(() => compId ? compSource(arrangements, strips, swatchLabel) : '', [compId, arrangements, strips]);
    const compFrame = useRef(null);
    const compAction = useRef(null);
    const replayComp = useRef(null);
    const [previewRetry, setPreviewRetry] = useState(0);
    const compHoldingLights = useRef(false);
    const [compPreviewError, setCompPreviewError] = useState(null);
    const reportCompPreview = useCallback(error => {
      if (error) compFrame.current = null;
      setCompPreviewError(error);
    }, []);
    const openColumnId = openArrangement ? activeColumnId(openArrangement) : null;
    // A pattern goes on the rows selected here or in Layout (one selection, both
    // pages), and on the whole piece while nothing is selected.
    const targetRefs = useMemo(() => {
      if (!layersMode) return [];
      const known = rowSelection?.groupingId === compId ? rowSelection.refs.filter(ref => {
        const row = parseRef(ref);
        return row?.type === 'strip' ? strips.some(strip => strip.id === row.id) : row && (row.id === WHOLE_PIECE || findLayer(openArrangement, row.id));
      }) : [];
      return known.length ? known : [layerRef(WHOLE_PIECE)];
    }, [layersMode, rowSelection, compId, openArrangement, strips]);
    const selectRows = refs => setRowSelection({ groupingId: compId, refs, by: 'patterns' });
    const nameOfRow = ref => {
      const row = parseRef(ref);
      if (row?.type === 'strip') return strips.find(strip => strip.id === row.id)?.name || row.id;
      return row?.id === WHOLE_PIECE ? WHOLE_ROW.name : findLayer(openArrangement, row?.id)?.name || '';
    };
    const targetName = !layersMode ? '' : targetRefs.length === 1 ? nameOfRow(targetRefs[0]) : rowsInWords(targetRefs);
    // The selection as one thing. Its id changes with any row in it, so a pattern
    // press that has to wait can tell that something else was selected since.
    const targetRow = layersMode ? { id: targetRefs.join(' ') } : null;
    const stripIdList = useMemo(() => strips.map(strip => strip.id), [strips]);
    // The one swatch the selected rows play, else none: that tile is marked.
    const targetSwatchId = useMemo(() => {
      if (!layersMode) return '';
      const rows = targetRefs.map(ref => ownSwatchIdOf(openArrangement, ref));
      if (rows.every(id => id === rows[0])) return rows[0] || (targetRefs[0] === layerRef(WHOLE_PIECE) ? '' : readAdjust(arrangements, compId, targetRefs, { stripIds: stripIdList }).swatchIds[0] || '');
      return '';
    }, [layersMode, targetRefs, openArrangement, arrangements, compId, stripIdList]);
    const targetPatternId = targetSwatchId ? swatchOf(arrangements, targetSwatchId)?.patternId || '' : '';
    const compNameOpen = openArrangement ? (columnsOf(openArrangement).find(column => column.id === openColumnId)?.name || openArrangement.name) : '';
    const compSpine = useMemo(() => (layersMode ? spineColours(arrangements, columnView(arrangements, compId, openColumnId), layerRows) : []),
      [arrangements, layersMode, layerRows, compId, openColumnId]);
    const targetLayerColour = useMemo(() => {
      const row = targetRefs.length === 1 ? parseRef(targetRefs[0]) : null;
      return row?.type === 'layer' ? layerChips(openArrangement, strips, null).get(row.id)?.colour : null;
    }, [openArrangement, targetRefs, strips]);
    const [starOnly, setStarOnly] = useState(false);
    const compStripName = id => strips.find(strip => strip.id === id)?.name || id;
    // Drawn wherever the piece is drawn here; the lights and the card never count them.
    const twins = useMemo(() => shownTwins(allStrips, hidden), [allStrips, hidden]);
    const projectPreviewStrip = useMemo(
      () => createProjectPreviewStrip({ compiledWiring: wiringInPhysicalPreviewOrder(compiledWiring), strips, hidden, twins }),
      [projectRevision, compiledWiring, strips, hidden, twins],
    );

    // ── browse / ui state ───────────────────────────────────────────────
    const [q, setQ] = useState("");
    const [feelFilters, setFeelFilters] = useState(() => new Set());
    const [cat, setCat] = useState("all");
    // Looks › Choose / Stacks is part of the URL (&tab=stacks), so reload, Back and
    // bookmarks land on the same list. Without a room shell (tests that mount
    // the screen alone) it falls back to local state.
    const [localLibraryTab, setLocalLibraryTab] = useState('patterns');
    const libraryTab = onRoomTabChange ? (roomTab === 'stacks' ? 'stacks' : 'patterns') : localLibraryTab;
    const setLibraryTab = useCallback(next => {
      const value = typeof next === 'function' ? next(libraryTab) : next;
      if (onRoomTabChange) onRoomTabChange(value === 'stacks' ? 'stacks' : '');
      else setLocalLibraryTab(value === 'stacks' ? 'stacks' : 'patterns');
    }, [libraryTab, onRoomTabChange]);
    const [expandedStackId, setExpandedStackId] = useState(null);
    const [newStackResumeMessage, setNewStackResumeMessage] = useState('');
    const workspaceScrollRef = useRef(null);
    const previewPaneRef = useRef(null);
    const stackEditorRef = useRef(null);
    const focusSectionFixRef = useRef(false);
    const revealLookPreview = useCallback(() => {
      const viewport = workspaceScrollRef.current;
      const preview = previewPaneRef.current;
      if (!viewport || !preview) return;
      viewport.scrollTop += preview.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    }, []);
    useEffect(() => {
      if (expandedStackId === null || libraryTab !== 'stacks') return;
      const frame = requestAnimationFrame(() => {
        if (focusSectionFixRef.current) {
          focusSectionFixRef.current = false;
          const updateButton = stackEditorRef.current?.querySelector('[data-testid="stack-review"] button');
          if (updateButton) { updateButton.focus(); return; }
        }
        revealLookPreview();
        stackEditorRef.current?.querySelector('[data-testid="look-name"]')?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }, [expandedStackId, libraryTab, revealLookPreview]);
    const [menuOpen, setMenuOpen] = useState(false);
    const [checkOpen, setCheckOpen] = useState(false);
    useEffect(() => { if (!active) setCheckOpen(false); }, [active]);
    const menuButtonRef = useRef(null);
    const menuRef = useRef(null);
    const [colorOrderOpen, setColorOrderOpen] = useState(false);
    const [testPicture, setTestPicture] = useState(null);
    const colorOrderButtonRef = useRef(null);
    const colorOrderPopoverRef = useRef(null);
    const [mixName, setMixName] = useState("");

    // Show-more pagination so the browser isn't 130+ cards tall (which buries the
    // preview on narrow screens). Resets whenever the filter or search changes.
    const PATTERN_PAGE = 24;
    const [visibleCount, setVisibleCount] = useState(PATTERN_PAGE);
    // Beads or gradient for the bank's swatches. Same colours either way —
    // ledColors interpolates each pattern's own palette — so this is a
    // rendering choice, not two sets of artwork. Remembered per browser
    // because it is a preference about how you read the bank, not a property
    // of the project.
    const tilePiece = useMemo(createTilePieceSelector, []);
    const waitForPicture = useMemo(() => createTileYield(() => compAction.current), []);
    const pieceOnTiles = useMemo(() => tilePiece(projectPreviewStrip), [tilePiece, projectPreviewStrip]);
    const hasPlacedLights = Boolean(pieceOnTiles);
    // The large picture: the piece as carved wood, or its single lights.
    const [stageView, setStageView] = useState(readStageView);
    const [storedLedMode, setStoredLedMode] = useState(() => {
      // An explicit choice is remembered. With none, tiles follow the piece:
      // its own shape when lights are placed, else the gradient the board draws.
      try {
        const saved = localStorage.getItem('lw_led_mode');
        return saved === 'beads' || saved === 'gradient' || saved === 'shape' ? saved : '';
      } catch { return ''; }
    });
    const ledMode = storedLedMode === 'shape' && !hasPlacedLights ? 'gradient'
      : storedLedMode || (hasPlacedLights ? 'shape' : 'gradient');
    const chooseLedMode = mode => {
      setStoredLedMode(mode);
      try { localStorage.setItem('lw_led_mode', mode); } catch { /* private mode */ }
    };
    const [hoverTileId, setHoverTileId] = useState('');
    // Pointing at a Library tile with a mouse plays it on the selected lights
    // until the pointer leaves. Nothing is chosen or saved by it.
    const [tryTileId, setTryTileId] = useState('');
    const tryTimer = useRef(0);
    const tryWanted = useRef('');
    const tryPointer = useRef('');
    const tryTile = id => {
      if (id === tryWanted.current) return;
      tryWanted.current = id;
      clearTimeout(tryTimer.current);
      if (id) tryTimer.current = setTimeout(() => setTryTileId(id), 220);
      else setTryTileId('');
    };
    // Tiles that slide under a resting pointer must not start a try: only a
    // mouse that really moved does.
    const pointerMoved = event => `${event.clientX},${event.clientY}` !== tryPointer.current;
    useEffect(() => {
      let last = '';
      const note = event => { tryPointer.current = last; last = `${event.clientX},${event.clientY}`; };
      document.addEventListener('pointermove', note, true);
      return () => document.removeEventListener('pointermove', note, true);
    }, []);
    useEffect(() => () => clearTimeout(tryTimer.current), []);
    const [tileShape, setTileShape] = useState(() => {
      try { return localStorage.getItem('lw_pattern_tile_shape') === 'square' ? 'square' : 'horizontal'; }
      catch { return 'horizontal'; }
    });
    const chooseTileShape = shape => {
      setTileShape(shape);
      try { localStorage.setItem('lw_pattern_tile_shape', shape); } catch { /* private mode */ }
    };
    const patternSentinelRef = useRef(null);
    useEffect(() => { setVisibleCount(PATTERN_PAGE); }, [cat, q, feelFilters]);
    useEffect(() => {
      if (!menuOpen) return undefined;
      [...(menuRef.current?.querySelectorAll('button:not(:disabled)') || [])]
        .find(button => button.getClientRects().length)?.focus();
      const onKeyDown = event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        setMenuOpen(false);
        requestAnimationFrame(() => menuButtonRef.current?.focus());
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [menuOpen]);
    const closeColorOrder = useCallback((restoreFocus = true) => {
      setColorOrderOpen(false);
      if (restoreFocus) requestAnimationFrame(() => {
        const opener = colorOrderButtonRef.current;
        (opener?.getClientRects().length ? opener : menuButtonRef.current)?.focus();
      });
    }, []);
    useEffect(() => {
      if (!colorOrderOpen) return undefined;
      if (cardBlackedOut) { closeColorOrder(false); return undefined; }
      colorOrderPopoverRef.current?.querySelector('button:not(:disabled)')?.focus();
      const onKeyDown = event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        closeColorOrder();
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [closeColorOrder, colorOrderOpen, cardBlackedOut]);

    // ── real engine state ───────────────────────────────────────────────
    const [rememberedHost, setCardHost] = useState(readStoredCardHost);
    // Background discovery can verify the paired card at a new address after this screen mounts.
    const cardHost = isCardTransportConnected(cardLink) ? cardLink.host || rememberedHost : rememberedHost;
    const [status, setStatus] = useState("");
    const [statusKind, setStatusKind] = useState("");
    const [recoveryConfirmation, setRecoveryConfirmation] = useState('');
    const [cardSave, dispatchCardSave] = useReducer(cardActionReducer, undefined, createCardActionState);
    const [previewAction, dispatchPreviewAction] = useReducer(cardActionReducer, undefined, createCardActionState);
    const [previewFailure, setPreviewFailure] = useState(null);
    const [patternCardGate, setPatternCardGate] = useState('');
    const [handoffUrl, setHandoffUrl] = useState("");
    const [sameTabPreviewCard, setSameTabPreviewCard] = useState(null);
    const [selectedTargetId, setSelectedTargetId] = useState(ALL_SECTIONS_TARGET_ID);
    const [handoffInvalid, setHandoffInvalid] = useState(false);
    const [bankOriginId, setBankOriginId] = useState('');
    const [draftLooks, setDraftLooks] = useState({});
    const [previewChecks, setPreviewChecks] = useState({});
    const [scratchScope, setScratchScope] = useState('');
    const [scratchError, setScratchError] = useState('');
    const migratedDraftProjects = useRef(new Set());
    const [lookSaveState, setLookSaveState] = useState('');
    const [pendingLookSave, setPendingLookSave] = useState(null);
    const [failedLookSave, setFailedLookSave] = useState(null);
    const [sectionFixFeedback, setSectionFixFeedback] = useState(null);
    const [dismissedInstallBlockers, setDismissedInstallBlockers] = useState('');
    const [stackSearch, setStackSearch] = useState('');
    const [renamingStackId, setRenamingStackId] = useState('');
    const [renameDraft, setRenameDraft] = useState('');
    const [copyToSectionsOpen, setCopyToSectionsOpen] = useState(false);
    const [copyDestinations, setCopyDestinations] = useState([]);
    const [copyUndo, setCopyUndo] = useState(null);
    const [deletedLook, setDeletedLook] = useState(null);
    const livePreviewTimer = useRef(null);
    const livePreviewSeq = useRef(0);
    const browsePreviewSeq = useRef(0);
    const cardReturnConsumed = useRef(false);
    const latestPreviewIntent = useRef(null);
    const cardReadingRef = useRef(null);
    const failedReadingRef = useRef(null);
    const transientRetriedRef = useRef(false);
    const failedAtRef = useRef(null);
    const latestPreviewDelivery = useRef(null);
    const installIntentRef = useRef(null);
    const pendingSaveRef = useRef(null);
    const restartingSave = useRef(null);
    const [restartPick, setRestartPick] = useState(null);
    const restartPickEpoch = useRef(0);
    const restartStatusRead = useRef(null);
    const cancelRestartPick = useCallback(() => {
      restartPickEpoch.current++;
      setRestartPick(null);
    }, []);

    // Reuse only the structural comparison. The current record, card and
    // authorization are checked separately, including after a fresh reply.
    const studioFingerprints = readStudioFingerprints?.(serializeProject, cardLink, projectLifecycle)
      ?? studioFingerprintsForCard(serializeProject(), cardLink);
    const installedStructure = structurallyInstalledRecord(projectLifecycle, studioFingerprints);
    const studioProjectFingerprint = installedStructure?.projectFingerprint
      || reconcileCardProjectFingerprint(studioFingerprints, cardLink?.readiness?.projectFingerprint);
    const patternAuthorizationBinding = useMemo(() => {
      const readiness = cardLink?.readiness || {};
      const card = cardLink?.card || {};
      return {
        cardId: readiness.cardId || card.id || card.cardId || '',
        firmwareVersion: readiness.firmwareVersion || card.firmwareVersion || '',
        buildId: readiness.buildId || card.buildId || '',
        bootId: readiness.bootId || cardLink?.validatedBootId || '',
        installedProjectId: installedProjectIdFromCardStatus(readiness),
        installedProjectFingerprint: readiness.projectFingerprint || '',
        studioProjectId: projectId,
        // A verified installation record binds THIS project to the card and
        // carries the fingerprint the card itself reported when the binding was
        // made. Recomputing one from a project adopted back off a card produces
        // a different hash than the card holds, which made
        // `issueCardEditAuthorization` refuse a correctly installed card
        // permanently. The record only stands in while the project structure it
        // named is unchanged (see `structurallyInstalledRecord`), so a rewire
        // falls straight back to the computed fingerprint and the grant lapses.
        studioProjectFingerprint,
        projectGeneration: projectLifecycle.generation,
      };
    }, [cardLink?.card, cardLink?.readiness, cardLink?.validatedBootId, projectId, projectLifecycle.generation, studioProjectFingerprint]);
    const lastExactPatternAuthorizationBindingRef = useRef(null);
    const exactAuthorizationExpiresAt = currentCardProjectAuthorizationExpiresAt(patternAuthorizationBinding);
    if (exactAuthorizationExpiresAt > 0) {
      lastExactPatternAuthorizationBindingRef.current = patternAuthorizationBinding;
    }
    const lastExactBinding = lastExactPatternAuthorizationBindingRef.current;
    const canRetainAuthorizationDuringBridgeCheck = !cardLink?.readiness
      && lastExactBinding
      && patternAuthorizationBinding.studioProjectId === lastExactBinding.studioProjectId
      && patternAuthorizationBinding.studioProjectFingerprint === lastExactBinding.studioProjectFingerprint
      && patternAuthorizationBinding.projectGeneration === lastExactBinding.projectGeneration
      && (!patternAuthorizationBinding.cardId || patternAuthorizationBinding.cardId === lastExactBinding.cardId)
      && (!patternAuthorizationBinding.firmwareVersion || patternAuthorizationBinding.firmwareVersion === lastExactBinding.firmwareVersion)
      && (!patternAuthorizationBinding.buildId || patternAuthorizationBinding.buildId === lastExactBinding.buildId)
      && (!patternAuthorizationBinding.bootId || patternAuthorizationBinding.bootId === lastExactBinding.bootId);
    const effectivePatternAuthorizationBinding = exactAuthorizationExpiresAt > 0
      ? patternAuthorizationBinding
      : canRetainAuthorizationDuringBridgeCheck
        ? lastExactBinding
        : patternAuthorizationBinding;
    const patternAuthorizationRef = useRef(effectivePatternAuthorizationBinding);
    patternAuthorizationRef.current = effectivePatternAuthorizationBinding;
    const [, refreshPatternAuthorization] = useReducer(value => value + 1, 0);
    const authorizationExpiresAt = currentCardProjectAuthorizationExpiresAt(effectivePatternAuthorizationBinding);
    const projectAuthorizationCurrent = authorizationExpiresAt > 0;
    useEffect(() => {
      if (!authorizationExpiresAt) return undefined;
      const timeout = setTimeout(
        () => refreshPatternAuthorization(),
        Math.max(0, authorizationExpiresAt - Date.now()) + 1,
      );
      return () => clearTimeout(timeout);
    }, [authorizationExpiresAt]);

    // The playback gate, extracted verbatim into lib/cardAccess.js (phase 6):
    // patterns, brightness, and scenes stay available while the card's radio
    // reassociates, even though the command gate (`connected`) is shut.
    // Installs from here re-check the command gate themselves.
    const patternCardAccess = useMemo(
      () => deriveCardAccess(cardLink, { connected }).playback,
      [cardLink, connected],
    );
    const patternAccessRef = useRef(patternCardAccess);
    // During a tab change the old design and the next card can briefly be
    // present together. Already-scheduled callbacks also read this gate.
    patternAccessRef.current = switchingCard ? 'recovery' : patternCardAccess;
    cardReadingRef.current = cardLink?.readiness || null;
    const previousPatternAccessRef = useRef(patternCardAccess);
    const patternPreviewAuthorityKey = [
      patternCardAccess,
      cardLink?.readiness?.cardId || cardLink?.card?.id || cardLink?.card?.cardId || '',
      cardLink?.readiness?.firmwareVersion || cardLink?.card?.firmwareVersion || '',
      cardLink?.readiness?.buildId || cardLink?.card?.buildId || '',
      cardLink?.readiness?.bootId || cardLink?.validatedBootId || '',
    ].join('|');
    const previousPatternAuthorityKeyRef = useRef(patternPreviewAuthorityKey);

    // Live, un-retained card evidence for `ensureCardEditAuthorization`. This
    // deliberately reads `cardLink.readiness` directly rather than the
    // effective binding: during a bridge re-check the binding may be the
    // retained last-exact one, and a retained binding must never be able to
    // mint a new grant off itself.
    const liveCardEvidence = useMemo(() => {
      const readiness = cardLink?.readiness;
      if (!readiness) return null;
      const card = cardLink?.card || {};
      return {
        cardId: readiness.cardId || card.id || card.cardId || '',
        firmwareVersion: readiness.firmwareVersion || card.firmwareVersion || '',
        buildId: readiness.buildId || card.buildId || '',
        bootId: readiness.bootId || cardLink?.validatedBootId || '',
        projectId: installedProjectIdFromCardStatus(readiness),
        projectFingerprint: readiness.projectFingerprint || '',
        projectRevision: readiness.projectRevision,
      };
    }, [cardLink?.card, cardLink?.readiness, cardLink?.validatedBootId]);
    // Only an installation record that still describes the project as it stands
    // can support a derived authorization: either the structure it named is
    // unchanged (a card-adopted project, whose fingerprints legitimately
    // differ), or nothing at all has been edited since the install.
    const installationRecord = installedStructure || currentInstallation(projectLifecycle);
    const authorizationEvidenceRef = useRef(null);
    authorizationEvidenceRef.current = { cardEvidence: liveCardEvidence, installation: installationRecord };

    // Was: a bare `hasCurrentCardProjectAuthorization` read, which meant the
    // ONLY way to authorize pattern commands was the Setup-screen "load the
    // card's project" button — an in-memory grant that a reload erased. An
    // owner with a connected, verified card whose installed project matches the
    // open one clicked a pattern and nothing at all was sent. Deriving the
    // grant from that same evidence (see `ensureCardEditAuthorization`) removes
    // the button press without removing a single check.
    const hasCurrentProjectAuthorization = useCallback(() => (
      ensureCardEditAuthorization({
        binding: patternAuthorizationRef.current,
        cardEvidence: authorizationEvidenceRef.current?.cardEvidence || null,
        installation: authorizationEvidenceRef.current?.installation || null,
        linkReady: patternAccessRef.current === 'ready',
      })
    ), []);
    const currentPatternCardAccess = useCallback(() => {
      const access = patternAccessRef.current;
      if (access !== 'ready') return access;
      if (!hasCurrentProjectAuthorization()) return 'project';
      const binding = patternAuthorizationRef.current;
      const readiness = cardLink?.readiness || {};
      const authority = decideLiveControlProjectAuthority({
        connected: true,
        studioProject: {
          projectId: binding.studioProjectId,
          projectFingerprint: binding.studioProjectFingerprint,
        },
        cardStatus: {
          ...readiness,
          runtimePhase: readiness.runtimePhase || 'ready',
          playbackReady: readiness.playbackReady ?? true,
          projectId: binding.installedProjectId,
          projectFingerprint: binding.installedProjectFingerprint,
        },
      });
      if (authority.ok) return 'ready';
      return authority.state === 'project-mismatch' ? 'project' : 'recovery';
    }, [cardLink?.readiness, hasCurrentProjectAuthorization]);
    // A saved look changes the Studio fingerprint before it can be installed,
    // and a reload no longer carries the old installation record. The Card
    // status Save to card path accepts this same-project edit from fresh card
    // evidence. Patterns uses that rule too while keeping live controls on the
    // exact installed-fingerprint grant above. The config client still refuses
    // project and pin-layout changes independently before writing.
    const matchesSameProjectCardEvidence = useCallback((evidence = {}) => {
      const readiness = cardLink?.readiness || {};
      const expectedCardId = String(cardLink?.expectedCard?.id || cardLink?.expectedCard?.cardId || '').trim().toLowerCase();
      return Boolean(expectedCardId && projectId)
        && String(evidence.cardId || '').trim().toLowerCase() === expectedCardId
        && String(readiness.cardId || '').trim().toLowerCase() === expectedCardId
        && String(evidence.firmwareVersion || '').trim() === String(readiness.firmwareVersion || '').trim()
        && String(evidence.buildId || '').trim() === String(readiness.buildId || '').trim()
        && String(evidence.projectId || '').trim() === String(projectId || '').trim()
        && installedProjectIdFromCardStatus(readiness) === String(projectId || '').trim()
        && (!readiness.projectFingerprint || String(evidence.projectFingerprint || '').trim().toLowerCase() === String(readiness.projectFingerprint).trim().toLowerCase())
        && (readiness.projectRevision == null || Number(evidence.projectRevision) === Number(readiness.projectRevision));
    }, [cardLink?.expectedCard, cardLink?.readiness, projectId]);
    const currentPatternInstallAccess = useCallback(() => {
      if (cardSwitchPending()) return 'recovery';
      if (patternAccessRef.current !== 'ready') return patternAccessRef.current;
      if (currentPatternCardAccess() === 'ready') return 'ready';
      return matchesSameProjectCardEvidence({
        ...cardLink?.readiness,
        projectId: installedProjectIdFromCardStatus(cardLink?.readiness),
      }) ? 'ready' : 'project';
    }, [cardLink?.readiness, currentPatternCardAccess, matchesSameProjectCardEvidence]);
    // Preview authority, deliberately weaker than install authority.
    //
    // A live preview writes nothing: the card holds it in RAM, a reboot
    // restores the installed startup look, and the firmware accepts any of its
    // compiled-in patterns whatever project is stored (`isSupportedCompiledPattern`,
    // main.cpp). So a preview needs only the right card, ready to play. It does
    // NOT need proof that this Studio project is the one installed — requiring
    // that turned the pattern grid, which exists to try patterns, into a
    // surface that refused every tap until the owner installed first.
    //
    // `currentPatternCardAccess` above keeps the full project gate for live
    // controls. Explicit installs can use the verified prior installation
    // card checked by `currentPatternInstallAccess`.
    const currentPatternPreviewAccess = useCallback(() => cardSwitchPending() ? 'recovery' : patternAccessRef.current, []);

    // What the card holds, from the shared journey evidence (one /api/zones
    // read per card and boot, made by the journey refresh every screen
    // already runs), never an extra passive read: a passive fact must not
    // pay the identity-mutation guard, and a second reader must not add a
    // second request to a card on somebody's shelf. Null until read.
    const journeyEvidence = useCardJourneyEvidence();
    const cardZonesPayload = useMemo(() => {
      if (patternCardAccess !== 'ready') return null;
      const fresh = freshJourneyEvidence(journeyEvidence, cardLink);
      return Array.isArray(fresh.zones) ? { zones: fresh.zones } : null;
    }, [patternCardAccess, journeyEvidence, cardLink]);
    const matchesCurrentCardProjectEvidence = useCallback((evidence = {}) => {
      const binding = patternAuthorizationRef.current;
      const matches = hasCurrentProjectAuthorization()
        && String(evidence.cardId || '').trim().toLowerCase() === String(binding.cardId || '').trim().toLowerCase()
        && String(evidence.firmwareVersion || '').trim() === String(binding.firmwareVersion || '').trim()
        && String(evidence.buildId || '').trim() === String(binding.buildId || '').trim()
        && String(evidence.projectId || '').trim() === String(binding.installedProjectId || '').trim()
        && String(evidence.projectFingerprint || '').trim().toLowerCase() === String(binding.installedProjectFingerprint || '').trim().toLowerCase();
      // This ran against a fresh /api/firmware-info read, so a match is the
      // strongest proof available that the authorization's claim still holds.
      // Renew the staleness window off it rather than let a clock revoke a
      // fact the card just re-confirmed. Never called during render.
      if (matches) renewCardEditAuthorization(binding);
      return matches;
    }, [hasCurrentProjectAuthorization]);

    const recoverySeq = useRef(0);
    const invalidatePendingPreview = useCallback(() => {
      finishCardAction(latestPreviewDelivery.current?.actionId, 'cancelled', { code: 'superseded' });
      browsePreviewSeq.current += 1;
      livePreviewSeq.current += 1;
      if (livePreviewTimer.current) {
        clearTimeout(livePreviewTimer.current);
        livePreviewTimer.current = null;
      }
      dispatchPreviewAction({ type: 'reset' });
      setPreviewFailure(null);
    }, []);
    // Looks keeps Patterns loaded behind the Lab tab. A hidden Patterns must
    // not keep a preview in flight: Lab owns the card preview while it shows.
    useEffect(() => {
      if (!active || switchingCard) {
        invalidatePendingPreview();
        setColorOrderOpen(false);
        compFrame.current = null;
      }
    }, [active, switchingCard, invalidatePendingPreview]);

    // A try-out on the lights is not kept. While this screen is in front and
    // nothing has been tried, the card's own look is read; the first try marks
    // the screen dirty; leaving (or unmounting) puts the card's look back.
    const previewRestoreRef = useRef({ captured: null, dirty: false, capturing: null, pending: null, returning: null });
    const previewRestoreReady = patternCardAccess === 'ready';
    const [placeLook, setPlaceLook] = useState(null);
    const placeCardId = cardLink?.readiness?.cardId;
    const control = useEditorController(placeCardId);
    const lightCheck = useCheckingLights(placeCardId);
    useEffect(() => {
      if (!lightCheck && !control.busy && !['other', 'view', 'busy'].includes(control.state)) return;
      invalidatePendingPreview();
      latestPreviewDelivery.current = null;
      previewRestoreRef.current.dirty = false;
      cancelRestartPick();
    }, [control.state, control.busy, lightCheck, invalidatePendingPreview, cancelRestartPick]);
    const pausedByLook = useEditorPaused(placeCardId, projectId);
    const placeBootId = cardLink?.validatedBootId;
    useEffect(() => () => {
      compAction.current?.finish('cancelled', 'superseded');
      compAction.current = null;
    }, [active, projectId, projectLifecycle.generation, placeCardId, placeBootId, switchingCard]);
    useEffect(() => {
      // A choice in All comps may itself open a different arrangement.
      if (compAction.current?.selectedGroup === compId) return;
      compAction.current?.finish('cancelled', 'superseded');
      compAction.current = null;
    }, [compId]);
    const placeGeneration = cardLink?.operationGeneration;
    const placeScope = active && connected && previewRestoreReady && !compId && !switchingCard
      && placeCardId && placeBootId && placeBootId === cardLink?.readiness?.bootId
      ? [projectId, projectLifecycle.generation, placeCardId, placeBootId, cardHost, placeGeneration].join('|') : '';
    const appliedInPlace = placeScope && placeLook?.scope === placeScope ? placeLook : null;
    const previewRestoreLook = playingAfterPlaceLook(cardLink?.readiness, appliedInPlace);
    // The first tap awaits capturing. Set that promise before paint, but
    // never start a capture between selecting a card and opening its editor.
    React.useLayoutEffect(() => {
      if (!active || switchingCard || cardSwitchPending({ generation: projectLifecycle.generation }, readProjectLifecycle?.())
        || !previewRestoreReady || !cardHost) return undefined;
      const state = previewRestoreRef.current;
      if (state.dirty) return undefined;
      let current = true;
      state.captured = null;
      state.capturing = Promise.resolve(state.returning).then(() => {
        if (!current || state.dirty || cardSwitchPending()) return null;
        // An idle read must not declare a just-opening card page closed.
        if (cardLink?.transport === 'bridge' && !(hasCardBridge() && getCardBridgeState()?.verified)) return null;
        return captureCardOwnLook({ host: cardHost, transport: cardLink?.transport === 'bridge' ? 'bridge' : undefined });
      }).then(captured => {
        if (current && !state.dirty) state.captured = captured;
      });
      return () => { current = false; };
    }, [active, switchingCard, projectLifecycle.generation, readProjectLifecycle, placeCardId, placeBootId,
      previewRestoreReady, cardHost, cardLink?.transport, cardLink?.bridgeLifecycle, previewRestoreLook]);
    const releaseTriedLook = useCallback(() => {
      const state = previewRestoreRef.current;
      if (!state.dirty) return;
      const { captured, host, transport, pending, intent, disconnectGeneration, controllerGeneration } = state;
      state.dirty = false;
      state.captured = null;
      state.pending = null;
      latestPreviewDelivery.current = null;
      // The card can accept the final tap after the owner leaves Patterns.
      // Finish that delivery first, including a possible lost acknowledgement.
      const isCurrent = () => !state.dirty && !cardSwitchPending() && !isCardLinkUserDisconnected()
        && canControlCard(getCardLinkState()) && !getCardController(captured?.status?.cardId).busy
        && getCardController(captured?.status?.cardId).generation === controllerGeneration
        && !editorPaused(captured?.status?.cardId, captured?.status?.projectId)
        && getCardLinkState().disconnectGeneration === disconnectGeneration
        && readPersistedCardIdentity()?.id === captured?.status?.cardId;
      state.returning = Promise.resolve(pending).catch(() => {}).then(() => {
        if (!isCurrent()) return;
        return releasePatternPreview(captured, { host, transport, preferBridge: transport === 'bridge', intent, isCurrent });
      });
    }, []);
    useEffect(() => { if (!active) releaseTriedLook(); }, [active, releaseTriedLook]);
    useEffect(() => releaseTriedLook, [releaseTriedLook]);

    // True only when the current refusal was raised while the card was NOT
    // ready. A refusal raised while access reads 'ready' (stale authority,
    // bridge not fresh) is about something else and must stay visible.
    const gateRaisedWhileUnreadyRef = useRef(false);
    const gateTargetRef = useRef(null);
    const blockPatternCardEffect = useCallback((access = patternAccessRef.current) => {
      // Designing with no card at all is not a refused tap: there is nothing
      // to recover and nothing was meant to be sent. The preview stays in
      // Studio and says so. Every refusal for a card Studio knows is unchanged.
      const link = getCardLinkState();
      const knownCard = link?.expectedCard || link?.card || readPersistedCardIdentity() || null;
      if (access !== 'ready' && !String(knownCard?.id || knownCard?.cardId || '').trim()) {
        invalidatePendingPreview();
        return;
      }
      gateRaisedWhileUnreadyRef.current = access !== 'ready';
      gateTargetRef.current = cardEditTarget(link);
      invalidatePendingPreview();
      // A card that is not ready because a save just restarted it on purpose
      // is not a card to recover (interruption test D4,
      // todo/plans/practice-card-interruptions.md).
      const restartingOnPurpose = Number(getCardLinkState()?.plannedRestartUntil || 0) > Date.now();
      const gate = access === 'blank' ? 'blank' : access === 'project' ? 'project' : restartingOnPurpose ? 'restarting' : 'recovery';
      setPatternCardGate(gate);
      setHandoffUrl('');
      setStatusKind(gate === 'restarting' ? 'info' : 'err');
      setStatus(patternGateMessage(gate));
    }, [invalidatePendingPreview]);

    // A "not ready" refusal describes the card at the moment of the tap. When
    // the card comes back by itself (a Wi-Fi blip, a restart), the refusal is
    // no longer true, so it steps down without the owner pressing anything.
    // 'blank' and 'project' refusals stay with the card and project they describe.
    useEffect(() => {
      if (!patternCardGate) return;
      const target = cardEditTarget(cardLink);
      const moved = cardEditTargetChanged(gateTargetRef.current, target);
      // A direct link can be refused before the first status is available.
      if (target && !moved && !gateTargetRef.current?.projectId) gateTargetRef.current = target;
      if (!moved && !shouldClearRecoveryGate({ access: patternCardAccess, gate: patternCardGate, raisedWhileUnready: gateRaisedWhileUnreadyRef.current })) return;
      gateRaisedWhileUnreadyRef.current = false;
      gateTargetRef.current = null;
      setPatternCardGate('');
      if (moved && status !== patternGateMessage(patternCardGate)) return;
      setStatusKind('');
      setStatus('');
    }, [patternCardAccess, patternCardGate, cardLink, status]);

    // Was: a scrollIntoView effect keyed on patternCardGateSeq, bringing the
    // in-flow refusal notice back into view on a repeated tap because the
    // hero status sits far above the pattern grid. The refusal now floats in
    // the notice layer (see the 'pattern-gate-notice' publish effect), so it
    // is always visible and never needs scrolling to.

    useEffect(() => {
      // Every readiness poll that still reports the exact bound card, boot,
      // and installed project is fresh evidence that the authorization's claim
      // holds, so it renews the window. This can only renew, never issue:
      // renewCardEditAuthorization re-checks the full identity binding, so a
      // poll describing a different card or a diverged project fingerprint
      // renews nothing and the authorization lapses exactly as before.
      if (patternCardAccess !== 'ready') return;
      renewCardEditAuthorization(effectivePatternAuthorizationBinding);
    }, [patternCardAccess, effectivePatternAuthorizationBinding]);

    // Derive the grant as soon as the evidence supports it, not only at the
    // moment of a click, so the screen renders as authorized (no "verify this
    // project" banner over a card that is demonstrably holding it) and the
    // first pattern tap of a session goes straight out.
    useEffect(() => {
      if (patternCardAccess !== 'ready' || projectAuthorizationCurrent) return;
      if (hasCurrentProjectAuthorization()) refreshPatternAuthorization();
    }, [currentInstallation, hasCurrentProjectAuthorization, liveCardEvidence, patternCardAccess, projectAuthorizationCurrent]);

    // Read inside async callbacks, where the closed-over value is whatever it
    // was when the request was ISSUED — which is exactly the thing a stale
    // response must not act on.
    const projectAuthorizationRef = useRef(projectAuthorizationCurrent);
    projectAuthorizationRef.current = projectAuthorizationCurrent;
    const previousProjectAuthorizationRef = useRef(projectAuthorizationCurrent);
    const activeSave = installIntentRef.current?.save;
    const previousArrangements = useRef(arrangements);
    const splitCardNotice = active && connected && patternCardAccess === 'ready'
      ? splitPatternCardNotice(cardTabs, cardLink, projectId) : '';
    useEffect(() => {
      const previous = previousProjectAuthorizationRef.current;
      previousProjectAuthorizationRef.current = projectAuthorizationCurrent;
      const changedComp = compId && previousArrangements.current !== arrangements;
      previousArrangements.current = arrangements;
      if (previous && !projectAuthorizationCurrent && patternAccessRef.current === 'ready') {
        // A grant that merely aged out while the card kept proving the same
        // facts is not a loss of authority — re-derive it before telling the
        // owner to go verify something that never stopped being true.
        if (hasCurrentProjectAuthorization()) {
          previousProjectAuthorizationRef.current = true;
          refreshPatternAuthorization();
          return;
        }
        // The save's configuration and the shared card status update
        // independently. Recheck the warning when either changes or the
        // save finishes. Never clear an existing refusal or error.
        if (previous === 'saving' && cardSave.status === 'failed') return;
        if (awaitingPatternSave(activeSave, { link: cardLink, projectId, lifecycle: projectLifecycle, drafts: draftLooks })) {
          previousProjectAuthorizationRef.current = 'saving';
          return;
        }
        // A local composition edit changes the draft fingerprint. If the
        // card still proves the very same installation, Save to card is
        // already available. Do not send the owner away to verify again.
        // This changes only the notice, never a grant or a write check.
        if (changedComp && !colorOrderOpen && !installIntentRef.current
          && currentPatternInstallAccess() === 'ready'
          && ['cardId', 'firmwareVersion', 'buildId', 'bootId', 'installedProjectId', 'installedProjectFingerprint', 'studioProjectId']
            .every(key => lastExactBinding?.[key] && patternAuthorizationBinding[key] === lastExactBinding[key])) return;
        // Losing the grant closes the install-shaped controls and says so.
        // It is NOT a refused tap: previews no longer ride on this
        // authorization, so raising the grid's "that tap was not sent to the
        // card" notice here would be a false alarm over a grid whose taps
        // still reach the strip. Say the true thing — installs need
        // revalidating — and leave the pattern grid alone.
        setColorOrderOpen(false);
        // Connect may deliberately leave an edited draft on another card.
        // Describe that pairing only while it is current, without a sticky
        // installation warning or any change to the authorization itself.
        if (splitCardNotice && !installIntentRef.current) return;
        setStatusKind('err');
        setStatus(patternGateMessage('project'));
      }
    }, [arrangements, colorOrderOpen, compId, currentPatternInstallAccess, hasCurrentProjectAuthorization,
      lastExactBinding, patternAuthorizationBinding, projectAuthorizationCurrent, splitCardNotice,
      activeSave, cardLink, cardSave.status, draftLooks, projectId, projectLifecycle]);

    useEffect(() => {
      // Card authority is tied to the exact readiness envelope that existed
      // when the gesture began. A reboot, disconnect, or recovery transition
      // must invalidate an in-flight bridge acquisition so its late promise
      // cannot replay the old selection after authority has been lost.
      const previousAccess = previousPatternAccessRef.current;
      previousPatternAccessRef.current = patternCardAccess;
      const linkState = String(cardLink?.state || '');
      const transitionalBridgeCheck = linkState === 'connecting'
        || linkState === 'revalidating'
        || linkState === 'reconnecting-bridge'
        || (linkState === 'connected-bridge' && !cardLink?.readiness);
      const readiness = cardLink?.readiness && classifyCardReadiness(cardLink.readiness, { expectedCard: cardLink.expectedCard || null });
      const loss = passivePatternAccessLoss({
        previousAccess, access: patternCardAccess, transitionalBridgeCheck, explicitReadinessLoss: Boolean(readiness) && readiness.playbackAccess !== 'ready',
        switchingCard: switchingCard || cardSwitchPending(), userDisconnected: isCardLinkUserDisconnected(cardLink),
        saving: cardSave.status === 'pending' && activeSave && readiness?.reason === 'runtime-not-ready'
          ? { save: activeSave, link: cardLink, projectId, lifecycle: projectLifecycle, drafts: draftLooks } : null,
      });
      if (loss) {
        previousPatternAuthorityKeyRef.current = patternPreviewAuthorityKey;
        setColorOrderOpen(false);
        if (loss === 'warn') blockPatternCardEffect(patternCardAccess);
        else {
          invalidatePendingPreview();
          setHandoffUrl('');
        }
        return;
      }
      // Routine status polling replaces the readiness envelope even when it
      // confirms the same exact card and boot. Cancelling on every replacement
      // erased the 80 ms pattern-send timer, so a tap changed Studio while the
      // strip did nothing. Only an actual authority change invalidates a send.
      if (!transitionalBridgeCheck
        && previousPatternAuthorityKeyRef.current !== patternPreviewAuthorityKey) {
        previousPatternAuthorityKeyRef.current = patternPreviewAuthorityKey;
        invalidatePendingPreview();
      }
      if (patternCardAccess !== 'ready' && !transitionalBridgeCheck) setHandoffUrl('');
    }, [blockPatternCardEffect, cardLink, invalidatePendingPreview, patternCardAccess, patternPreviewAuthorityKey, switchingCard,
      activeSave, cardSave.status, projectId, projectLifecycle, draftLooks]);

    // Warm default so first load reads warm (Lava Lamp-like) like the mockup,
    // unless a real saved default look exists.
    //
    // Distinguishing factory aurora from a user-picked pattern: a fresh project
    // is always seeded with a defaultLook of patternId 'aurora' (the factory
    // default), so the presence of a defaultLook alone does not prove the user
    // chose anything. We treat the saved pattern as a real, deliberate choice
    // only when at least one of these is true:
    //   - the resolved patternId is something other than the factory 'aurora'
    //   - the user named the project (name is not the default 'Untitled Project')
    //   - the project already has saved looks (the user has saved at least once)
    // When none hold, this looks like an untouched factory project, so we prefer
    // the warm default for the INITIAL preview only and never mutate saved state.
    const warmDefaultPatternId = useMemo(() => defaultWarmPatternId(), []);
    const FACTORY_DEFAULT_PATTERN_ID = 'aurora';
    const savedDefaultPatternId = standaloneController?.defaultLook?.patternId;
    const hasNamedProject = Boolean(projectName) && projectName !== 'Untitled Project';
    const hasSavedLooks = Array.isArray(standaloneController?.looks) && standaloneController.looks.length > 0;
    const looksLikeFactoryProject =
      savedDefaultPatternId === FACTORY_DEFAULT_PATTERN_ID && !hasNamedProject && !hasSavedLooks;
    const hasSavedDefaultPattern = Boolean(
      standaloneController?.defaultLook &&
      (getCardPatternById(savedDefaultPatternId)
        || (workspaceAssets.ready && getPatternById(savedDefaultPatternId))) &&
      !looksLikeFactoryProject,
    );
    // On the rows of a comp the page shows what Layout shows and a card would play, so
    // walking from one to the other never changes the picture.
    const savedGlobalLook = normalizeSectionVisualLook(
      hasSavedDefaultPattern || (ownerLayout && carriesRows && standaloneController?.defaultLook)
        ? standaloneController?.defaultLook
        : { ...(standaloneController?.defaultLook || {}), patternId: warmDefaultPatternId },
    );
    const savedLooks = normalizeSavedLooks(standaloneController?.looks);
    const activeLookId = standaloneController?.activeLookId || '';
    const editingSavedLook = savedLooks.find(item => item.id === activeLookId) || null;
    const editingColorJourney = editingSavedLook?.patternLabRecipe?.base?.kind === 'color-journey';
    const editingProjectOnly = editingSavedLook?.projectOnly === true;
    const editingLayered = (editingSavedLook?.patternLabRecipe?.layers?.length || 0) > 0;
    const editingLabAuthored = editingColorJourney || editingProjectOnly;
    // Read the saved choice from the stored look itself: it is a plain boolean
    // on looks[], so it does not depend on the look normalizer carrying it.
    const savedLookSidesMirrored = (Array.isArray(standaloneController?.looks) ? standaloneController.looks : [])
      .find(item => item && item.id === activeLookId)?.sidesMirrored;
    const sidesSaved = typeof savedLookSidesMirrored === 'boolean' ? savedLookSidesMirrored : null;
    const showSides = hasSymmetrySides(layoutSymmetry);
    // Opening a saved look brings back how it plays its sides. Keyed on the
    // look id only, so choosing the other option while editing is never undone.
    useEffect(() => {
      if (!activeLookId || !showSides || sidesSaved === null) return;
      if ((sidesMirrored !== false) !== sidesSaved) setSidesMirrored?.(sidesSaved);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeLookId, showSides]);
    const board = useMemo(() => normalizePatchBoard(patchBoard, strips), [patchBoard, strips]);
    const latestBoardRef = useRef(board);
    const latestControllerRef = useRef(standaloneController);
    latestBoardRef.current = board;
    latestControllerRef.current = standaloneController;

    // The project derives the section list once (ProjectContext). Patterns
    // only departs from it when the saved default pattern is unknown to this
    // card and a warm default stands in; the sections, order and names are
    // still the project's, because the structural inputs are the same.
    const savedGlobalLookKey = JSON.stringify(savedGlobalLook);
    const sectionTargets = useMemo(
      () => (hasSavedDefaultPattern ? projectSectionTargets : deriveProjectSectionTargets(savedGlobalLook)),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [hasSavedDefaultPattern, projectSectionTargets, deriveProjectSectionTargets, savedGlobalLookKey],
    );
    const liveSidesMirrored = sidesMirrored !== false;
    // The comps sheet shows each layer's output chip, so it needs the pin colours the Layout screen uses.
    const compsGpioColors = useMemo(() => (wiring?.outputs ? createGpioColors(wiring, strips) : null), [wiring, strips]);
    const otherModeTargets = useMemo(() => showSides
      ? deriveSectionTargets({
          strips, patchBoard: board, wiring, compiledWiring, symmetry: layoutSymmetry,
          sidesMirrored: !liveSidesMirrored,
        })
      : sectionTargets, [board, compiledWiring, layoutSymmetry, liveSidesMirrored, sectionTargets, showSides, strips, wiring]);
    const targetsForSavedLook = saved =>
      (saved.sidesMirrored !== false) === liveSidesMirrored ? sectionTargets : otherModeTargets;
    const savedLookTargets = editingSavedLook ? targetsForSavedLook(editingSavedLook) : sectionTargets;
    const savedLookReview = editingSavedLook && getProjectStackReview(editingSavedLook, savedLookTargets);
    const hasChangedAssignments = Object.entries(draftLooks).some(([id, value]) => {
      const target = sectionTargets.find(row => row.id === id) || savedLookTargets.find(row => row.id === id) || { id };
      const saved = id === ALL_SECTIONS_TARGET_ID
        ? editingSavedLook?.defaultLook || standaloneController?.defaultLook
        : findSavedSectionLook(editingSavedLook, target) || editingSavedLook?.defaultLook;
      return JSON.stringify(normalizeSectionVisualLook(value)) !== JSON.stringify(normalizeSectionVisualLook(saved));
    });
    const hasUnsavedLookChanges = hasChangedAssignments
      || Boolean(mixName.trim() && mixName.trim() !== editingSavedLook?.label)
      || (showSides && sidesSaved !== null && sidesSaved !== liveSidesMirrored);

    const selectedTarget = sectionTargets.find(target => target.id === selectedTargetId) || sectionTargets[0];
    const savedTargetLook = normalizeSectionVisualLook(selectedTarget?.look || savedGlobalLook);
    const draftDefaultLook = normalizeSectionVisualLook(draftLooks[ALL_SECTIONS_TARGET_ID] || savedGlobalLook);
    const resolveDraftTargetLook = useCallback((target) => {
      if (!target) return draftDefaultLook;
      const targetDraft = draftLooks[target.id];
      if (targetDraft) return normalizeSectionVisualLook(targetDraft);
      if (target.kind === 'section' && draftLooks[ALL_SECTIONS_TARGET_ID]) return draftDefaultLook;
      return normalizeSectionVisualLook(target.look || draftDefaultLook);
    }, [draftDefaultLook, draftLooks]);
    const effectiveSectionTargets = useMemo(
      () => sectionTargets.map(target => ({ ...target, look: resolveDraftTargetLook(target) })),
      [resolveDraftTargetLook, sectionTargets],
    );
    const lookOnStrip = stripId => effectiveSectionTargets.find(target => target.kind === 'section' && target.stripId === stripId)?.look || draftDefaultLook;
    // Looks tried here before the piece had a comp move onto its first one, so
    // Layout shows them too: on the way to Layout, and on coming back from it.
    const carryDrafts = () => {
      if (!ownerLayout || editingSavedLook || editingLayoutSection || currentProject?.layout?.starterPending
        || !Object.keys(draftLooks).length || !groupingsAreEmpty(savedArrangements)) return;
      const view = { gpioColors: compsGpioColors, layers };
      const rows = editorGroupings(savedArrangements, strips, view.gpioColors, view.layers);
      if (!gridLayerRows(activeGrouping(rows)).length) return;
      updateLayoutGroupings(carryLooks(rows, activeGrouping(rows).id, stripIdList, lookOnStrip));
      writeProjectStackDraft(projectId, activeLookId, { draftLooks: {}, mixName, selectedTargetId, previewChecks: {} });
      setDraftLooks({});
    };
    const carryDraftsRef = useRef(null);
    carryDraftsRef.current = carryDrafts;
    useEffect(() => { if (carriesRows && layersMode) carryDraftsRef.current(); }, [carriesRows, layersMode, draftLooks]);
    useEffect(() => () => { if (/screen=layout\b/.test(window.location.hash)) carryDraftsRef.current(); }, []);
    const uniformSectionLook = (() => {
      const sectionLooks = effectiveSectionTargets.filter(target => target.kind === 'section').map(target => target.look);
      return sectionLooks.length && sectionLooks.every(value => JSON.stringify(value) === JSON.stringify(sectionLooks[0]))
        ? sectionLooks[0] : null;
    })();
    const look = normalizeSectionVisualLook(
      draftLooks[selectedTarget?.id] ||
      (selectedTarget?.kind === 'all' && uniformSectionLook) ||
      (selectedTarget?.kind === 'section' && draftLooks[ALL_SECTIONS_TARGET_ID] ? draftDefaultLook : savedTargetLook),
    );
    const breatheSummary = !look.customBreathe
      ? 'Breathe off'
      : look.breatheLowerPct === look.breatheUpperPct
        ? `Breathe · ${look.breatheLowerPct}% steady`
        : `Breathe · ${look.breatheLowerPct}–${look.breatheUpperPct}% · ${look.breatheCycleSeconds}s`;
    const previewCardId = placeCardId || cardTabs?.edited?.id || cardLink?.expectedCard?.id;
    const bindPreviewLooks = useMemo(
      () => preparePatternPreviewSegments({
        previewPlaybackDirection: true,
        strips,
        patchBoard: board,
        wiring,
        compiledWiring,
        symmetry: layoutSymmetry,
        sidesMirrored,
        resolvePatternId: resolveCodePatternId,
        paletteForPattern: patternId => (
          REAL_PATTERN_BY_ID.get(patternId)?.pal || adaptPattern(patternId)?.pal
        ),
      }),
      [board, compiledWiring, layoutSymmetry, sidesMirrored, strips, wiring, projectId, projectLifecycle.generation, previewCardId],
    );
    const patternPreviewSegments = useMemo(
      () => bindPreviewLooks(effectiveSectionTargets),
      [bindPreviewLooks, effectiveSectionTargets],
    );
    const previewTargetIds = useMemo(
      () => patternPreviewSegments.map(segment => segment.id),
      [patternPreviewSegments],
    );
    const sectionGpioLabels = useMemo(() => {
      if (!compiledWiring?.ok) return new Map();
      const pinByOutput = new Map(compiledWiring.outputs.map(output => [output.id, output.pin]));
      return new Map(sectionTargets.filter(target => target.kind === 'section').map(target => {
        const pins = new Set();
        for (const range of target.ranges || []) {
          for (let index = range.start; index < range.start + range.count; index += 1) {
            const pin = pinByOutput.get(compiledWiring.pixels[index]?.outputId);
            if (pin != null) pins.add(pin);
          }
        }
        return [target.id, [...pins].map(pin => `GPIO ${pin}`).join(' · ')];
      }));
    }, [compiledWiring, sectionTargets]);
    const previewTargetKey = previewTargetIds.join('|');
    const [previewUiState, setPreviewUiState] = useState(() => ({
      projectId,
      ...readPatternPreviewUiState({ projectId, targetIds: previewTargetIds }),
    }));
    useEffect(() => {
      setPreviewUiState(previous => {
        if (previous.projectId !== projectId) {
          return {
            projectId,
            ...readPatternPreviewUiState({ projectId, targetIds: previewTargetIds }),
          };
        }
        if (previewTargetIds.includes(previous.lastTargetId)) return previous;
        return { ...previous, lastTargetId: previewTargetIds[0] || '' };
      });
    }, [projectId, previewTargetKey]); // eslint-disable-line react-hooks/exhaustive-deps
    const previewMode = previewUiState.projectId === projectId && previewUiState.mode === 'piece'
      ? 'piece'
      : 'strip';
    const lastPreviewTargetId = previewTargetIds.includes(previewUiState.lastTargetId)
      ? previewUiState.lastTargetId
      : (previewTargetIds[0] || '');
    useEffect(() => {
      if (previewUiState.projectId !== projectId) return;
      writePatternPreviewUiState({
        projectId,
        state: { mode: previewMode, lastTargetId: lastPreviewTargetId },
      });
    }, [lastPreviewTargetId, previewMode, previewUiState.projectId, projectId]);
    const compPreviewOptions = useMemo(() => ({
      paletteForPattern: patternId => REAL_PATTERN_BY_ID.get(patternId)?.pal || adaptPattern(patternId)?.pal,
      resolvePatternId: resolveCodePatternId,
    }), []);
    const tryingId = active && layersMode && compId && tryTileId && tryTileId !== targetPatternId
      && REAL_PATTERN_BY_ID.has(tryTileId) && swatchOf(arrangements, tryTileId) ? tryTileId : '';
    const shownArrangements = useMemo(
      () => (tryingId ? playOnRows(arrangements, compId, targetRefs, tryingId) : arrangements),
      [tryingId, arrangements, compId, targetRefs],
    );
    const comp = useMemo(
      () => (compId ? compPreviewSegments(patternPreviewSegments, shownArrangements, compId, compPreviewOptions) : null),
      [compId, patternPreviewSegments, shownArrangements, compPreviewOptions],
    );
    // The open comp has a swatch that reacts: Listen shows, and the preview hears it.
    const visiblePatternPreviewSegments = useMemo(() => comp || (previewMode === 'piece'
      ? patternPreviewSegments
      : patternPreviewSegments.filter(segment => segment.id === lastPreviewTargetId)),
    [comp, previewMode, patternPreviewSegments, lastPreviewTargetId]);
    // Keep an opening view stable through connection checks. A new selected
    // document, card or comp must not inherit the previous canvas or error.
    const previewKey = projectId ? stockPreviewKey(visiblePatternPreviewSegments, [projectId, projectLifecycle.generation,
      previewCardId, compId, openColumnId]) : null;
    const opening = useMemo(() => active && !switchingCard && previewKey ? {} : null,
      [active, switchingCard, previewKey, projectLifecycle.editedRevision, previewRetry]);
    // The sandbox can outlive a look, but never a different piece, session or retry.
    const sandbox = useMemo(() => active && !switchingCard && previewKey ? {} : null,
      [active, switchingCard, connected, previewKey, placeBootId, placeGeneration, cardHost, control.generation, previewRetry]);
    // A late sample belongs to one screen, look and live connection only.
    const previewOwner = useMemo(() => ({ opening, sandbox }), [opening, sandbox, active, connected, switchingCard, projectId,
      projectLifecycle.generation, projectLifecycle.editedRevision, placeCardId, placeBootId,
      placeGeneration, cardHost, control.generation, compId, arrangements, draftLooks, previewMode,
      lastPreviewTargetId, previewRetry]);
    React.useLayoutEffect(() => {
      compFrame.current = null;
      const clear = () => { compFrame.current = null; };
      document.addEventListener('visibilitychange', clear);
      return () => document.removeEventListener('visibilitychange', clear);
    }, [previewOwner]);
    // A section whose own look reacts (a swatch with a reaction placed on it in
    // Layout) is heard too, not only an open comp.
    const sectionsReact = segmentsReactToSound(visiblePatternPreviewSegments);
    const compReacts = (Boolean(compId) && groupingReactsToSound(arrangements, compId)) || sectionsReact;
    const touchSegments = useMemo(() => previewTouchSegments(visiblePatternPreviewSegments, twins), [visiblePatternPreviewSegments, twins]);
    const patternPreviewViewBox = useMemo(() => fitPreviewViewBox(touchSegments, viewBox), [touchSegments, viewBox]);
    const lookArtSegments = useMemo(() => withTwinSegments(patternPreviewSegments, twins), [patternPreviewSegments, twins]);
    // A temporary test covers the whole card. Leave the ordinary renderer
    // and compFrame independent so its draft is ready when the test ends.
    const shiftPicture = active && !switchingCard && !cardBlackedOut && control.busy && colorOrderOpen
      && colorOrderOpen.link.card?.id === placeCardId && colorOrderOpen.link.validatedBootId === placeBootId
      && colorOrderOpen.link.readiness?.projectId === projectId ? testPicture : null;
    const shiftPath = useMemo(() => stripColorPath(patternPreviewSegments, twins, compiledWiring,
      cardLink?.readiness?.outputs, shiftPicture?.pixelCount),
    [patternPreviewSegments, twins, compiledWiring, cardLink?.readiness?.outputs, shiftPicture?.pixelCount]);
    const shiftLabel = shiftPicture?.hex === '400000' ? 'Test color sent · Red'
      : shiftPicture?.hex === '004000' ? 'Test color sent · Green' : 'Waiting for the test color…';
    const previewFocusId = previewMode === 'piece' && !handoffInvalid && selectedTarget?.kind === 'section'
      ? selectedTarget.id : '';
    const dimmedPreviewSegmentIds = useMemo(() => previewFocusId
      ? new Set(patternPreviewSegments.filter(segment => segment.id !== previewFocusId).map(segment => segment.id))
      : null, [patternPreviewSegments, previewFocusId]);
    const previewNeedsLab = editingColorJourney || editingProjectOnly || editingLayered;
    const previewTargetName = comp
      ? `Comp ${compNameOpen}`.trim()
      : previewMode === 'piece'
      ? 'Whole piece'
      : (visiblePatternPreviewSegments[0]?.label || 'LED strip');

    const pickerOptions = { savedLooks, groupingIds: arrangementIds, sequenceAssets: standaloneController?.sequenceAssets };
    const playlist = patternPickerPlaylist(standaloneController?.playlist, pickerOptions);

    // Saved arrangements are browsed in Saved looks; this bank is reusable patterns.
    // Opening a project can restore custom patterns this browser lacked; the
    // bank has to follow that without leaving the screen.
    const [customPatternsTick, setCustomPatternsTick] = useState(0);
    useEffect(() => {
      const bump = () => setCustomPatternsTick(tick => tick + 1);
      window.addEventListener(CUSTOM_PATTERNS_EVENT, bump);
      return () => window.removeEventListener(CUSTOM_PATTERNS_EVENT, bump);
    }, []);
    const customPatterns = useMemo(() => (
      workspaceAssets.ready
        ? loadCustomPatterns().map(pattern => adaptPattern({
          ...pattern,
          label: pattern.name || pattern.label || pattern.id,
          description: pattern.description || 'Custom pattern',
        }))
        : []
    ), [workspaceAssets.generation, workspaceAssets.ready, customPatternsTick]);
    const customPatternById = useMemo(
      () => new Map(customPatterns.map(pattern => [pattern.id, pattern])),
      [customPatterns],
    );
    const ALL = useMemo(() => [...customPatterns, ...REAL_PATTERNS], [customPatterns]);
    // Map an adapted mix-card id back to its real saved look (adaptSavedLook
    // sets the card id to look.id when present, else `mix-${patternId}`).
    const findSavedLook = useCallback(
      (cardId) => savedLooks.find(l => (l.id || `mix-${l.patternId}`) === cardId),
      [savedLooks],
    );
    // A card-returned saved look is selected by its canonical Studio look ID;
    // ordinary pattern edits continue to follow the live pattern itself.
    // A saved stack keeps its identity while its working copy is edited, but
    // the preview and tuning controls must describe the draft on the selected
    // target. Otherwise a newly chosen pattern can light the card while the
    // preview still names the stack's previous pattern.
    const selectedTargetHasDraft = Boolean(draftLooks[selectedTarget?.id]
      || (selectedTarget?.kind === 'section' && draftLooks[ALL_SECTIONS_TARGET_ID]));
    // Two windows are two remotes. When another window (or the card's own
    // playlist) changes what the card plays, this window's highlight follows
    // the card, unless the owner is mid-edit here.
    const cardPlayingId = connected ? previewRestoreLook : '';
    const knownCardPattern = Boolean(cardPlayingId && cardPlayingId !== 'blackout'
      && (REAL_PATTERN_BY_ID.has(cardPlayingId) || customPatternById.has(cardPlayingId)));
    // The card moved to something this window did not send (another window,
    // the playlist). Until the owner picks again here, show the card's choice
    // and drop the "Preview sent to card" claim, which is no longer true.
    const [cardMovedTo, setCardMovedTo] = useState('');
    const lastCardPlayingRef = useRef(cardPlayingId);
    // Projects and card controls open above this editor. Their installed
    // looks supersede the try-out without replacing the editable draft.
    useEffect(() => {
      if (!placeScope) return;
      const selection = () => {
        const link = getCardLinkState();
        if (cardSwitchPending() || !isCardTransportConnected(link) || link.card?.id !== placeCardId
          || link.validatedBootId !== placeBootId || link.operationGeneration !== placeGeneration
          || normalizeCardHost(link.host) !== normalizeCardHost(cardHost)) return null;
        return `${restartPickEpoch.current}|${livePreviewSeq.current}|${browsePreviewSeq.current}`;
      };
      return watchPlaceLooks({ cardId: placeCardId, bootId: placeBootId, host: cardHost }, selection, patternId => {
        invalidatePendingPreview();
        cancelRestartPick();
        latestPreviewDelivery.current = null;
        latestPreviewIntent.current = null;
        // Leaving Patterns must never restore an older look over this choice.
        Object.assign(previewRestoreRef.current, { dirty: false, captured: null, pending: null, intent: null });
        lastCardPlayingRef.current = patternId;
        setCardMovedTo(patternId);
        setPlaceLook({ scope: placeScope, patternId, confirmedAt: performance.now(), before: getCardLinkState().readiness });
      });
    }, [placeScope, placeCardId, placeBootId, placeGeneration, cardHost, invalidatePendingPreview, cancelRestartPick]);
    useEffect(() => {
      const previous = lastCardPlayingRef.current;
      // A status poll can still describe the previous tap while the next
      // preview is in flight. Don't discard the pending confirmation or
      // consume that reading as a move from another window. A fresh poll
      // after delivery must still count even when it repeats the same ID.
      const delivery = latestPreviewDelivery.current;
      if (knownCardPattern && delivery?.browseClick && delivery.sequence === livePreviewSeq.current
        && latestPreviewIntent.current?.look?.patternId === look.patternId
        && (previewAction.pendingRevision === delivery.sequence
          || statusReadBefore(cardLink?.readiness, delivery.confirmedAt))) return;
      lastCardPlayingRef.current = cardPlayingId;
      if (!knownCardPattern || !previous || previous === cardPlayingId) return;
      if (cardPlayingId === look.patternId) { setCardMovedTo(''); return; }
      setCardMovedTo(cardPlayingId);
      dispatchPreviewAction({ type: 'reset' });
    }, [cardPlayingId, cardLink?.readiness]);
    useEffect(() => { setCardMovedTo(''); }, [look.patternId]);
    const followCard = knownCardPattern && (!selectedTargetHasDraft || cardMovedTo === cardPlayingId);
    const selId = followCard ? cardPlayingId : selectedTargetHasDraft
      ? look.patternId
      : savedLooks.some(savedLook => savedLook.id === activeLookId)
        ? activeLookId
        : (customPatternById.has(activePatternId) ? activePatternId : look.patternId);
    const sel = REAL_PATTERN_BY_ID.get(selId) || customPatternById.get(selId) || adaptPattern(selId) || ALL[0];
    const comboLabel = selectedTargetHasDraft ? sel.label : editingSavedLook?.label || sel.label;
    const sectionSource = editingSavedLook && !selectedTargetHasDraft && !layersMode && !previewNeedsLab
      ? sectionPatternSource({ saved: editingSavedLook, target: selectedTarget, targets: effectiveSectionTargets, look }) : null;
    const displayPattern = sectionSource
      ? REAL_PATTERN_BY_ID.get(sectionSource.patternId) || customPatternById.get(sectionSource.patternId) || adaptPattern(sectionSource.patternId)
      : sel;
    const selectedDisplayLabel = sectionSource ? sectionSource.savedName || displayPattern.label : comboLabel;
    const patternNameFor = useCallback((patternId) => {
      if (!patternId) return '';
      const entry = REAL_PATTERN_BY_ID.get(patternId) || customPatternById.get(patternId) || adaptPattern(patternId) || getCardPatternById(patternId);
      return entry?.label || entry?.name || String(patternId);
    }, [customPatternById]);
    // The selected tile can follow the card. The preview caption always
    // describes the segments Studio is actually rendering.
    const previewDiffers = !comp && followCard && previewAction.status === 'idle'
      && visiblePatternPreviewSegments.some(segment => segment.sourcePatternId && segment.sourcePatternId !== cardPlayingId);
    const renderedId = visiblePatternPreviewSegments[0]?.sourcePatternId;
    const captionPatternId = !previewDiffers ? displayPattern.id
      : visiblePatternPreviewSegments.every(segment => segment.sourcePatternId === renderedId) ? renderedId : '';
    const previewCaption = !previewDiffers ? selectedDisplayLabel
      : captionPatternId ? patternNameFor(captionPatternId) : 'Multiple looks';
    const showPieceCaption = !shiftPicture && previewMode === 'piece' && !previewNeedsLab && visiblePatternPreviewSegments.length > 0;
    const pieceTitle = !showPieceCaption ? '' : tryingId ? `Trying ${REAL_PATTERN_BY_ID.get(tryingId).label}`
      : layersMode && targetSwatchId ? shortSwatchName(swatchOf(arrangements, targetSwatchId)) : previewCaption;
    const tuningScope = selectedTarget?.kind === 'section' ? targetLabel(selectedTarget) : 'All sections';
    const tuningPattern = selectedTarget?.kind === 'section' ? patternNameFor(look.patternId) : selectedDisplayLabel;
    const presentationRows = useMemo(() => deriveSectionPresentationRows({
      targets: effectiveSectionTargets,
      compiledWiring,
      patternNameFor,
    }), [effectiveSectionTargets, compiledWiring, patternNameFor]);
    const [sectionDisplayOrder, setSectionDisplayOrder] = useState(() => ({ projectId, ids: readSectionDisplayOrder(projectId) }));
    useEffect(() => {
      setSectionDisplayOrder({ projectId, ids: readSectionDisplayOrder(projectId) });
    }, [projectId]);
    const displayedSectionRows = useMemo(() => {
      const rows = presentationRows.filter(row => row.id === ALL_SECTIONS_TARGET_ID || previewTargetIds.includes(row.id));
      const savedOrder = sectionDisplayOrder.projectId === projectId ? sectionDisplayOrder.ids : readSectionDisplayOrder(projectId);
      const positions = new Map(savedOrder.map((id, index) => [id, index]));
      const natural = new Map(rows.map((row, index) => [row.id, index]));
      return rows.sort((a, b) => {
        if (a.id === ALL_SECTIONS_TARGET_ID) return -1;
        if (b.id === ALL_SECTIONS_TARGET_ID) return 1;
        return (positions.get(a.id) ?? (savedOrder.length + natural.get(a.id)))
          - (positions.get(b.id) ?? (savedOrder.length + natural.get(b.id)));
      });
    }, [presentationRows, previewTargetKey, sectionDisplayOrder, projectId]);
    // The piece's real hierarchy: a divided strip's connected sections sit
    // together under its name. Display only; every write still keys off the
    // section's own id.
    const sectionGroups = useMemo(() => groupSectionRows({
      rows: displayedSectionRows, targets: sectionTargets, sectionFamilies, layerGroups: layoutLayerGroups,
    }), [displayedSectionRows, sectionTargets, sectionFamilies, layoutLayerGroups]);
    const sectionScale = sectionRegisterScale(sectionGroups);
    const sectionListRef = useRef(null);
    const sectionDragRef = useRef(null);
    const [sectionDropTarget, setSectionDropTarget] = useState('');
    useEffect(() => () => {
      cancelAnimationFrame(sectionDragRef.current?.frame);
      sectionDragRef.current = null;
    }, [projectId]);
    const [patternDropTargetId, setPatternDropTargetId] = useState('');
    const moveDisplayedSection = (sourceId, targetId) => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      const ids = displayedSectionRows.filter(row => row.id !== ALL_SECTIONS_TARGET_ID).map(row => row.id);
      const from = ids.indexOf(sourceId);
      const to = ids.indexOf(targetId);
      if (from < 0 || to < 0) return;
      ids.splice(from, 1);
      ids.splice(to, 0, sourceId);
      setSectionDisplayOrder({ projectId, ids });
      writeSectionDisplayOrder(projectId, ids);
    };
    const nudgeDisplayedSection = (id, direction) => {
      const ids = displayedSectionRows.filter(row => row.id !== ALL_SECTIONS_TARGET_ID).map(row => row.id);
      const index = ids.indexOf(id);
      if (index < 0 || index + direction < 0 || index + direction >= ids.length) return;
      moveDisplayedSection(id, ids[index + direction]);
      requestAnimationFrame(() => sectionRowRefs.current.get(id)?.parentElement?.querySelector('.pm-section-grip')?.focus());
    };
    const updateSectionDropTarget = (drag) => {
      const list = sectionListRef.current;
      const row = document.elementFromPoint(drag.x, drag.y)?.closest('[data-section-order-id]');
      const targetId = list?.contains(row) ? row.dataset.sectionOrderId : '';
      if (targetId === drag.targetId) return;
      drag.targetId = targetId;
      setSectionDropTarget(targetId === drag.sourceId ? '' : targetId);
    };
    const startSectionDrag = (event, sourceId) => {
      if (!event.isPrimary || event.button !== 0 || sectionDragRef.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const drag = { pointerId: event.pointerId, sourceId, targetId: sourceId, x: event.clientX, y: event.clientY, frame: 0 };
      sectionDragRef.current = drag;
      const scrollAtEdge = () => {
        const list = sectionListRef.current;
        if (sectionDragRef.current !== drag || !list) return;
        const { top, bottom, left, right } = list.getBoundingClientRect();
        if (drag.x >= left && drag.x <= right && drag.y >= top && drag.y <= bottom) {
          const step = drag.y < top + 14 ? -5 : drag.y > bottom - 14 ? 5 : 0;
          if (step) {
            list.scrollTop += step;
            updateSectionDropTarget(drag);
          }
        }
        drag.frame = requestAnimationFrame(scrollAtEdge);
      };
      drag.frame = requestAnimationFrame(scrollAtEdge);
    };
    const moveSectionDrag = (event) => {
      const drag = sectionDragRef.current;
      if (drag?.pointerId !== event.pointerId) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      updateSectionDropTarget(drag);
    };
    const endSectionDrag = (event, commit = false) => {
      const drag = sectionDragRef.current;
      if (drag?.pointerId !== event.pointerId) return;
      sectionDragRef.current = null;
      cancelAnimationFrame(drag.frame);
      setSectionDropTarget('');
      if (commit) moveDisplayedSection(drag.sourceId, drag.targetId);
    };
    const sectionRowRefs = useRef(new Map());
    const bankRef = useRef(null);
    const patternSearchRef = useRef(null);
    const bankOriginRef = useRef(null);
    const cardHoldsLine = useMemo(() => cardSectionSummary(sectionTargets, cardZonesPayload), [sectionTargets, cardZonesPayload]);
    const sectionCount = sectionTargets.filter(target => target.kind === 'section').length;
    const showCopyToSections = selectedTarget?.kind === 'section' && sectionCount > 1;
    const openSectionLayout = () => {
      if (layoutReturnStrip) {
        selectStrip(layoutReturnStrip);
        window.location.hash = `#screen=layout&mode=draw&focusTarget=${encodeURIComponent(layoutReturnTargetId)}&project=${encodeURIComponent(projectId)}&generation=${encodeURIComponent(projectLifecycle?.generation ?? 0)}`;
      } else {
        window.location.hash = '#screen=layout&mode=draw';
      }
    };
    const currentComboLabel = (() => {
      const sections = effectiveSectionTargets.filter(t => t.kind === 'section');
      if (sections.length > 2) return `${sections.length}-layer mix`;
      if (sections.length) {
        return sections.map(t => `${targetLabel(t)} ${getCardPatternById(t.look?.patternId)?.label || t.look?.patternId}`).join(' + ');
      }
      return `${comboLabel} whole piece`;
    })();

    const tileFacets = p => swatchFacets({ patternId: p.mix ? p.base : p.id, palette: p.pal });
    const filtered = ALL.filter((p) => {
      if (cat === "mix") { if (!p.mix) return false; } else if (cat !== "all" && p.cat !== cat && p.mood !== cat) return false;
      if (!matchesSearch(p.label, q, () => tileFacets(p))) return false;
      if (feelFilters.size && !matchesFilters(tileFacets(p), feelFilters)) return false;
      if (starOnly) {
        const saved = p.mix ? findSavedLook(p.id) : null;
        if (!(p.mix ? (saved && playlistContainsCombo(playlist, saved.id)) : playlistContainsPattern(playlist, p.id))) return false;
      }
      return true;
    });
    // The signature collection is short and shown in its groups, so it comes whole.
    const shownCount = cat === 'signature' ? filtered.length : visibleCount;
    // Page in the next block when the reader ARRIVES at the end of the list —
    // not merely whenever we happen to be observing while already there.
    //
    // IntersectionObserver reports the current state the moment you observe, and
    // this effect re-observes on every change to `filtered.length`. Saving a look
    // changes that length, so the re-observe reported "still intersecting" and
    // paged in another 24 for an action that has nothing to do with scrolling.
    // The sentinel only came within the 600px margin at rest once the design
    // target moved below the bank and the grid rose up the page; before that the
    // bug was simply out of reach.
    //
    // So: fire on the EDGE, not the level. A first report is remembered, never
    // acted on; paging happens when the sentinel goes from out of range to in.
    // The "Show more" and "Show all" buttons remain for anyone already at the
    // end, so nothing is unreachable without scrolling.
    useEffect(() => {
      const node = patternSentinelRef.current;
      if (!node || typeof IntersectionObserver === 'undefined') return undefined;
      // An observer reports the current state the instant you observe, and this
      // effect re-observes on every change to `filtered.length`. Saving a look
      // changes that length, so the re-observe answered "you are at the end" and
      // paged in another 24 for an action that involved no scrolling at all.
      // That only became reachable once the design target moved below the bank
      // and the grid rose into the 600px margin; the bug predates the move.
      //
      // The opening report describes where the reader already is, not somewhere
      // they have arrived, so it is recorded and never acted on. Every later
      // report is a real scroll. "Show more" and "Show all" stay for anyone
      // sitting at the end already, so nothing needs scrolling to be reached.
      let primed = false;
      const observer = new IntersectionObserver(entries => {
        const atEnd = entries.some(entry => entry.isIntersecting);
        if (!primed) { primed = true; return; }
        if (atEnd) {
          setVisibleCount(count => Math.min(filtered.length, count + PATTERN_PAGE));
        }
      }, { rootMargin: '600px 0px' });
      observer.observe(node);
      return () => observer.disconnect();
    }, [cat, q, feelFilters, filtered.length]);
    const playlistSize = playlist.length;

    // ── controller / preview helpers (ported from PatternsScreen) ───────
    const runtimeBuild = useMemo(() => {
      try {
        return {
          runtimePackage: buildCardRuntimePackageFromProject({ projectId, projectName, strips, patchBoard: board, wiring, compiledWiring, symmetry: layoutSymmetry, sidesMirrored, symSettings, standaloneController }),
          error: null,
        };
      } catch (error) {
        return { runtimePackage: null, error };
      }
    }, [projectId, projectName, strips, board, wiring, compiledWiring, layoutSymmetry, sidesMirrored, symSettings, standaloneController]);
    const runtimePackage = runtimeBuild.runtimePackage;
    const hardwareConfigurationIssue = runtimeBuild.error
      ? String(runtimeBuild.error.message || runtimeBuild.error).replace('is already owned by an LED output or another control', 'is already used by an LED output or another control')
      : '';
    const stackInstallBlockerIds = runtimeBuild.error?.code === 'stack-sections-changed'
      ? runtimeBuild.error.lookIds
      : null;
    const installBlockerKey = JSON.stringify([projectId, stackInstallBlockerIds]);
    const installWarningDismissed = installBlockerKey === dismissedInstallBlockers;
    const safeProjectName = (projectName || 'lightweaver-piece').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();

    const updateController = (patch) => {
      return setStandaloneController(prev => {
        const current = prev || {};
        return {
          ...current,
          ...patch,
          led: patch.led ? { ...(current.led || {}), ...patch.led } : current.led,
          defaultLook: patch.defaultLook
            ? normalizeSectionVisualLook({ ...(current.defaultLook || {}), ...patch.defaultLook })
            : current.defaultLook,
          controls: patch.controls
            ? {
                ...(current.controls || {}),
                ...patch.controls,
                encoder: patch.controls.encoder
                  ? { ...(current.controls?.encoder || {}), ...patch.controls.encoder }
                  : current.controls?.encoder,
              }
            : current.controls,
        };
      });
    };

    const scheduleLivePreview = useCallback((nextLook, target = selectedTarget, delayMs = 0, {
      bridgeAuthority = null, expectedControlPatch = null, browseClick = false, actionId,
      afterRestart = null, previousHost = '', verifyBeforeResend = false, automaticRetry = false, grant = null,
    } = {}) => {
      let generation;
      const cancelled = () => finishCardAction(actionId, 'cancelled', { code: 'superseded' });
      const blocked = () => finishCardAction(actionId, 'blocked', { code: 'not-ready' });
      const owned = () => editorMaySend(placeCardId, projectId, 'pattern', generation);
      const hasCurrentAuthority = () => {
        if (generation !== undefined && !owned()) return false;
        if (currentPatternPreviewAccess() !== 'ready') return false;
        if (patternAccessRef.current === 'ready') return true;
        if (!bridgeAuthority) return false;
        const state = getCardBridgeState();
        return Boolean(
          state.verified
          && state.identityVerified
          && state.runtimePlaybackReady
          && state.lifecycle === bridgeAuthority.lifecycle
          && normalizeCardHost(state.host) === bridgeAuthority.host
          && state.card?.id === bridgeAuthority.cardId
          && state.card?.firmwareVersion === bridgeAuthority.firmwareVersion
          && state.card?.buildId === bridgeAuthority.buildId
        );
      };
      if (!hasCurrentAuthority()) {
        blocked();
        blockPatternCardEffect(currentPatternPreviewAccess());
        return;
      }
      const currentControl = getCardController(placeCardId);
      if (currentControl.busy || ['other', 'view', 'busy'].includes(currentControl.state)) return blocked();
      setPatternCardGate('');
      setHandoffUrl('');
      const zone = target?.kind === 'section' ? target.zoneId || target.id : '';
      const signature = JSON.stringify({ look: nextLook, zone, ranges: zone ? target.ranges : null, patch: expectedControlPatch });
      const previous = latestPreviewDelivery.current;
      // While sending, identical requests share a delivery. Measure the
      // repeat-click window from the acknowledgement so a slow response
      // can't turn a second tap at confirmation into another command.
      if (previous?.sequence === livePreviewSeq.current && previous.signature === signature
        && (previous.confirmedAt === null
          || (browseClick && previous.browseClick && performance.now() - previous.confirmedAt < BROWSE_REPEAT_CLICK_MS))) {
        finishCardAction(actionId, 'cancelled', { code: 'same-choice' });
        return;
      }
      if (previous?.actionId !== actionId) finishCardAction(previous?.actionId, 'cancelled', { code: 'superseded' });
      if (livePreviewTimer.current) clearTimeout(livePreviewTimer.current);
      const permission = grant ?? (automaticRetry || afterRestart
        ? Promise.resolve(currentControl.generation) : claimEditor(placeCardId, projectId, 'pattern'));
      if (automaticRetry || afterRestart) {
        if (editorPaused(placeCardId, projectId)) return cancelled();
      } else resumeEditor(placeCardId, projectId);
      const sequence = ++livePreviewSeq.current;
      setPlaceLook(null);
      setCardMovedTo('');
      const delivery = { signature, sequence, browseClick, actionId, confirmedAt: null };
      latestPreviewDelivery.current = delivery;
      const epoch = restartPickEpoch.current;
      const issuedAt = Date.now();
      // The world this request was issued into. If the project authorization
      // changes before it lands, the response describes a world that no longer
      // exists and must not speak for the present — see the status write below.
      const authorizationAtRequest = projectAuthorizationRef.current;
      const transportAtRequest = getActiveCardTransportAuthority(cardHost);
      latestPreviewIntent.current = { look: nextLook, target, expectedControlPatch, sequence, cardId: placeCardId, browseClick };
      // A working copy survives a round trip through Layout. Keep the
      // outstanding check with its target until this exact tap is verified.
      const targetId = target?.id;
      const previewCheck = placeCardId && targetId ? { cardId: placeCardId, look: JSON.stringify(nextLook) } : null;
      if (previewCheck) setPreviewChecks(current => ({ ...current, [targetId]: previewCheck }));
      dispatchPreviewAction({ type: 'start', revision: sequence });
      setPreviewFailure(null);
      livePreviewTimer.current = setTimeout(async () => {
        generation = await permission;
        if (sequence !== livePreviewSeq.current) return cancelled();
        if (!owned()) {
          blocked();
          latestPreviewDelivery.current = null;
          dispatchPreviewAction({ type: 'reset' });
          return;
        }
        setHandoffUrl('');
        let check = null;
        const waitForReading = error => check && ['timeout', 'card-restarted'].includes(classifyCardActionFailure(error).code);
        if (!hasCurrentAuthority()) {
          blocked();
          if (latestPreviewDelivery.current === delivery) latestPreviewDelivery.current = null;
          blockPatternCardEffect(currentPatternPreviewAccess());
          return;
        }
        try {
          // A divided draft may reuse an installed zone ID with a different
          // extent. Verify its exact ranges before a native section command;
          // missing or stale sections must never become a whole-piece edit.
          // A tap that lands while the card is still starting used to become a
          // failure message. The card answers 423 for a second or two after a
          // boot or a config write, and readiness is polled far less often than
          // an owner taps, so the request goes out and is refused — about a
          // moment that has passed by the time anyone reads the message.
          //
          // Safe to repeat: setting THIS pattern means the same thing twice,
          // and a newer tap makes the intent check throw a non-transient error,
          // which stops the retry immediately rather than fighting it.
          //
          // But a reply LOST after the card applied the command is not a card
          // that never heard it, and sending again in that case is a second
          // real command. Before any retry the card is read back; if it
          // already shows this pattern, that read is the acknowledgement.
          const previewLook = { ...nextLook, zone, syncZones: target?.kind === 'section' ? false : true };
          // The probe inside this can take a moment; a newer preview
          // superseding this one while it runs is not a new risk it
          // introduces — `pushLivePreviewToCard`'s own "latest wins"
          // arbitration and `requireCurrentPreviewIntent` already cancel a
          // superseded send, exactly as they did before this existed.
          const preferBridge = !afterRestart && (await resolveCardBridgePreference({ cardLink, cardHost })).needsBridge;
          if (browseClick && !afterRestart && !preferBridge && !bridgeAuthority && !expectedControlPatch
            && target?.id && REAL_PATTERN_BY_ID.has(nextLook.patternId) && !document.hidden) {
            check = capturePreviewCheck(getCardLinkState(), readPersistedCardIdentity(), cardHost, previewEditor.current);
          }
          // A slow POST can still reach the card after a faster status read
          // has returned the previous pattern. On a verified direct website
          // tap allow the same six seconds as the direct connection probe.
          // A real connection reset still starts verification immediately.
          const replyMs = check && window.location.protocol === 'https:' ? 6000 : 2200;
          const previewOptions = {
            host: cardHost,
            previewStillCurrent: () => sequence === livePreviewSeq.current && owned() && (!afterRestart || afterRestart()),
            ...(check ? { autoDiscover: false, checkOnInterruption: true } : {}),
            timeoutMs: preferBridge ? 2200 : previewReplyTimeout(cardHost, replyMs),
            previewReadMs: preferBridge ? 1200 : previewReplyTimeout(cardHost, 1200),
            ...(target?.kind === 'section' ? { expectedZoneRanges: target.ranges || [] } : {}),
            preferBridge,
            revision: sequence,
            ...(expectedControlPatch ? { expectedControlPatch } : {}),
          };
          const restore = previewRestoreRef.current;
          if (!restore.dirty) await restore.capturing;
          if (sequence !== livePreviewSeq.current || !hasCurrentAuthority() || editorPaused(placeCardId, projectId)) return cancelled();
          if (afterRestart) {
            const authority = afterRestart() && bindRestartPreview(getCardLinkState(), cardHost, { previousHost });
            if (!authority) {
              cancelled();
              if (latestPreviewDelivery.current === delivery) latestPreviewDelivery.current = null;
              dispatchPreviewAction({ type: 'reset' });
              return;
            }
            Object.assign(previewOptions, {
              authority, pinTransport: true, autoDiscover: false, expectedCardId: authority.cardId, verifyBeforeResend,
            });
          } else if ((transportAtRequest || getActiveCardTransportAuthority(cardHost))?.retireSupersededRoute()) {
            // No request has started. A changed connection needs a fresh tap,
            // never a retry or a restore of a look we did not send.
            cancelled();
            latestPreviewDelivery.current = null;
            blockPatternCardEffect(currentPatternPreviewAccess());
            return;
          }
          restore.dirty = true;
          restore.controllerGeneration = generation;
          restore.intent = previewLook;
          restore.host = cardHost;
          restore.transport = preferBridge ? 'bridge' : undefined;
          restore.disconnectGeneration = getCardLinkState().disconnectGeneration;
          if (actionId) noteCardAction(actionId, 'checking', { cardId: placeCardId, patternId: nextLook.patternId });
          restore.pending = retryWhileTransient(
            () => {
              if (sequence !== livePreviewSeq.current || !hasCurrentAuthority() || editorPaused(placeCardId, projectId)) {
                throw Object.assign(new Error('Preview changed.'), { reason: 'superseded' });
              }
              return pushLivePreviewToCard(previewLook, previewOptions);
            },
            {
              attempts: afterRestart ? 1 : 3,
              // A silent card may still receive the first POST. Keep the
              // tap visible until a fresh reading can settle its delivery.
              canRetry: error => !waitForReading(error),
              delayMs: 350,
              readBack: () => (sequence === livePreviewSeq.current
                ? readBackLivePreview(previewLook, { ...previewOptions, timeoutMs: previewOptions.previewReadMs })
                : null),
            },
          );
          const receipt = await restore.pending;
          delivery.confirmedAt = performance.now();
          if (sequence === livePreviewSeq.current && hasCurrentAuthority()) {
            if (actionId) finishCardAction(actionId, 'ok', {
              ...actionTarget(getCardLinkState()), code: receipt?.readBack ? 'readback-match' : 'command-accepted',
            });
            noteControllerScreen(getCardLinkState(), 'Patterns', { source: REAL_PATTERN_BY_ID.get(nextLook.patternId)?.label || nextLook.patternId });
            // A second remote can switch straight back to the old pattern
            // before our first poll. Compare against what we just sent.
            if (browseClick && !zone) lastCardPlayingRef.current = nextLook.patternId;
            if (previewCheck) setPreviewChecks(current => {
              if (current[targetId] !== previewCheck) return current;
              const next = { ...current };
              delete next[targetId];
              return next;
            });
            dispatchPreviewAction({ type: 'confirm', revision: sequence });
            setPreviewFailure(null);
            markCardLookConfirmed({ ...nextLook, zone, syncZones: target?.kind === 'section' ? false : true });
            if (projectAuthorizationRef.current === authorizationAtRequest) {
              setStatusKind('');
              setStatus('');
            }
          } else cancelled();
        } catch (error) {
          if (latestPreviewDelivery.current === delivery) latestPreviewDelivery.current = null;
          if (error?.reason === 'superseded' || !owned()) {
            cancelled();
            if (sequence === livePreviewSeq.current) dispatchPreviewAction({ type: 'reset' });
            return;
          }
          if (sequence !== livePreviewSeq.current) cancelled();
          if (sequence === livePreviewSeq.current) {
            if (waitForReading(error)) {
              dispatchPreviewAction({ type: 'reset' });
              if (epoch === restartPickEpoch.current && !document.hidden) {
                noteCardAction(actionId, 'waiting', { cardId: placeCardId, code: 'no-reply' });
                setRestartPick({
                  plan: check, look: nextLook, targetId: target.id, ranges: target.ranges, actionId,
                  epoch, time: issuedAt, checkFirst: true, previewCheck, zone,
                });
              } else cancelled();
              return;
            }
            const failure = classifyCardActionFailure(error);
            finishCardAction(actionId, 'failed', { code: 'unconfirmed' });
            if (previewCheck) setPreviewChecks(current => current[targetId] !== previewCheck ? current
              : { ...current, [targetId]: { ...previewCheck, failure: failure.code } });
            dispatchPreviewAction({ type: 'fail', revision: sequence, error: failure.message });
            failedReadingRef.current = cardReadingRef.current;
            failedAtRef.current = Date.now();
            transientRetriedRef.current = Boolean(afterRestart || automaticRetry);
            setPreviewFailure(failure);
            setStatusKind('err');
            if (error?.reason === 'mixed-content') {
              setHandoffUrl(buildCardConfigHandoffUrl(cardHost, runtimePackage));
            }
            setStatus(failure.message);
          }
        }
      }, delayMs);
    }, [blockPatternCardEffect, cardHost, cardLink?.transport, currentPatternPreviewAccess, markCardLookConfirmed, selectedTarget, placeCardId, projectId]);

    const retryLatestPreview = useCallback((automaticRetry = false) => {
      const latest = latestPreviewIntent.current;
      if (!latest || latest.sequence !== livePreviewSeq.current
        || (latest.cardId && latest.cardId !== getCardLinkState().card?.id)) return;
      // An old notice must never repeat a different tap, even if the new
      // selection has the same pattern name.
      if (!automaticRetry && latest.sequence !== previewAction.pendingRevision) return;
      scheduleLivePreview(latest.look, latest.target, 0, {
        expectedControlPatch: latest.expectedControlPatch, automaticRetry, browseClick: latest.browseClick && !automaticRetry,
      });
    }, [scheduleLivePreview, previewAction.pendingRevision]);

    // A slow reply, a restart or a busy card is not a fault once the card
    // answers again. The next fresh reading that shows it ready resends the
    // owner's last tap once; success clears the message by itself.
    useEffect(() => {
      if (!shouldRetryAfterTransientFailure({
        access: patternCardAccess,
        failure: previewAction.status === 'failed' ? previewFailure : null,
        failedReading: failedReadingRef.current,
        reading: cardLink?.readiness,
        alreadyRetried: transientRetriedRef.current,
        failedAt: failedAtRef.current,
        now: Date.now(),
      })) return;
      transientRetriedRef.current = true;
      retryLatestPreview(true);
    }, [cardLink?.readiness, patternCardAccess, previewAction.status, previewFailure, retryLatestPreview]);

    const openConnectionCenter = useCallback(() => {
      // Reached only from reconnect/pairing failure paths, where the card is
      // not ready — the connect intent opens the Connection Center via the
      // shell's connect-panel event instead of DOM-clicking the footer chip.
      openCardFlow('connect');
    }, []);

    useEffect(() => () => {
      invalidatePendingPreview();
    }, [invalidatePendingPreview]);

    useEffect(() => {
      if (sectionTargets.some(target => target.id === selectedTargetId)) return;
      setSelectedTargetId(ALL_SECTIONS_TARGET_ID);
    }, [sectionTargets, selectedTargetId]);

    useEffect(() => {
      invalidatePendingPreview();
      setHandoffUrl('');
      setStatusKind('');
      setStatus('');
      const migration = migratedDraftProjects.current.has(projectId) ? null : migrateLegacyPatternDraft(projectId, activeLookId);
      migratedDraftProjects.current.add(projectId);
      const scratch = migration?.value || readProjectStackDraft(projectId, activeLookId);
      setDraftLooks(scratch?.draftLooks || {});
      setPreviewChecks(scratch?.previewChecks || {});
      setMixName(scratch?.mixName ?? editingSavedLook?.label ?? '');
      setSelectedTargetId(scratch?.selectedTargetId || ALL_SECTIONS_TARGET_ID);
      setScratchScope(`${projectId}:${activeLookId}`);
      if (migration && !migration.ok) setScratchError(migration.error);
      setLookSaveState('');
    }, [invalidatePendingPreview, projectId, activeLookId]);

    useEffect(() => {
      if (scratchScope !== `${projectId}:${activeLookId}`) return;
      const result = writeProjectStackDraft(projectId, activeLookId, { draftLooks, mixName, selectedTargetId, previewChecks });
      setScratchError(result.ok ? '' : result.error);
    }, [draftLooks, mixName, selectedTargetId, previewChecks, scratchScope, projectId, activeLookId]);

    useEffect(() => {
      if (!pendingLookSave) return;
      if (pendingLookSave.projectId !== projectId) {
        setFailedLookSave(pendingLookSave);
        setPendingLookSave(null);
        return;
      }
      const ok = flushProjectAutosave();
      let verified = false;
      if (ok) {
        try {
          const persisted = JSON.parse(window.localStorage.getItem('lw_autosave_v3') || 'null');
          const held = persisted?.devices?.standaloneController;
          verified = persisted?.id === pendingLookSave.projectId
            && JSON.stringify(normalizeSavedLooks(held?.looks)) === JSON.stringify(pendingLookSave.expectedLooks)
            && JSON.stringify(normalizeCardPlaylist(held?.playlist, { savedLooks: normalizeSavedLooks(held?.looks), sequenceAssets: held?.sequenceAssets, allowEmpty: true })) === JSON.stringify(pendingLookSave.expectedPlaylist);
        } catch { verified = false; }
      }
      setPendingLookSave(null);
      if (verified) {
        setFailedLookSave(null);
        for (const id of pendingLookSave.clearDraftIds) clearProjectStackDraft(projectId, id);
        if (pendingLookSave.resetActiveDraft) setDraftLooks({});
      } else {
        clearLooksRemovedByOwner(pendingLookSave.removedPlaylist);
        setFailedLookSave(pendingLookSave);
      }
      const message = verified ? pendingLookSave.message : 'Could not save this project in browser storage. Retry after freeing space.';
      if (pendingLookSave.sectionFix) {
        setSectionFixFeedback({ ...pendingLookSave.sectionFix, projectId, message });
      } else {
        setLookSaveState(message);
      }
    }, [pendingLookSave, flushProjectAutosave, projectId]);

    useEffect(() => {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const requestedId = params.get('editStack');
      if (params.get('screen') !== 'pattern' || !requestedId) return;
      if (scratchScope !== `${projectId}:${activeLookId}` || pendingLookSave) return;
      const saved = savedLooks.find(item => item.id === requestedId);
      if (!saved) return;
      const stale = getProjectStackReview(saved, targetsForSavedLook(saved)).needsReview;
      focusSectionFixRef.current = stale;
      selectSavedStack(saved, stale, 'edit');
      // Re-read the hash: opening the stack just moved the URL to the Stacks
      // tab, and writing the copy read above would put the old tab back.
      const after = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      after.delete('editStack');
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${after.toString()}`);
      window.dispatchEvent(new Event(STUDIO_ROUTE_EVENT));
    }, [savedLooks, scratchScope, pendingLookSave]);

    useEffect(() => {
      // The card handoff (?editPattern / ?editLook) is claimed by the Patterns
      // the owner is looking at, never by one kept loaded behind another tab.
      if (!active || cardReturnConsumed.current || typeof window === 'undefined') return;
      const link = getCardLinkState();
      const popup = takePopupEdit(link);
      if (!popup && !readCardEditIntent(window.location.search, link)) return;
      const params = new URLSearchParams(window.location.search);
      const requestedPatternValue = popup?.editPattern ?? String(params.get('editPattern') || '').trim();
      const requestedLookValue = popup?.editLook ?? String(params.get('editLook') || '').trim();
      const requestedPatternId = requestedPatternValue.toLowerCase();
      const requestedLookId = requestedLookValue.toLowerCase();
      if (!requestedPatternId && !requestedLookId) return;
      const requestedIntent = requestedPatternValue
        ? `pattern:${requestedPatternValue}`
        : `look:${requestedLookValue}`;
      if (popup?.refused || !consumeCardEditAuthorization({
        ...patternAuthorizationRef.current,
        intent: requestedIntent,
      })) {
        cardReturnConsumed.current = true;
        invalidatePendingPreview();
        // Record the failure where remounting cannot forget it. The card
        // auto-opens Patterns for as long as it can read an intent, so without
        // this the claim we just lost is retried the instant we land back
        // there — and both screens remount on the way, resetting every
        // once-only guard either of them owns. The intent itself stays in the
        // URL: it is still what the owner asked for, and loading the matching
        // project by hand can still honour it.
        if (!popup) markCardEditIntentAbandoned(requestedIntent);
        // An expired handoff may remain in the URL when the owner later
        // chooses Patterns in the sidebar, including while the card is
        // unreachable. Refusing that edit must not undo their navigation.
        // Keep browsing local and explain the missing project verification;
        // this still neither selects the requested look nor grants a write.
        blockPatternCardEffect('project');
        return;
      }
      cardReturnConsumed.current = true;

      const returnedHost = popup ? '' : params.get('cardHost') || '';
      if (isLocalCardHost(returnedHost)) {
        const normalizedHost = normalizeCardHost(returnedHost);
        writeStoredCardHost(normalizedHost);
        setCardHost(normalizedHost);
      }

      if (requestedPatternId && getCardPatternById(requestedPatternId)) {
        setSelectedTargetId(ALL_SECTIONS_TARGET_ID);
        setDraftLooks({
          [ALL_SECTIONS_TARGET_ID]: normalizeSectionVisualLook({
            ...savedGlobalLook,
            patternId: requestedPatternId,
          }),
        });
        setStatusKind('ok');
        setStatus(`Opened ${getCardPatternById(requestedPatternId)?.label || requestedPatternId} from the card. Adjust it here, then install when ready.`);
      } else if (requestedLookId) {
        const returnedLook = savedLooks.find(savedLook => String(savedLook.id || '').toLowerCase() === requestedLookId);
        if (returnedLook) {
          setPatchBoard(applySavedLookWithSides({ patchBoard: board, strips, savedLook: returnedLook, symmetry: layoutSymmetry }));
          setStandaloneController(previous => ({
            ...(previous || {}),
            defaultLook: returnedLook.defaultLook,
            activeLookId: returnedLook.id,
            looks: savedLooks,
          }));
          setSelectedTargetId(ALL_SECTIONS_TARGET_ID);
          setDraftLooks({});
          setStatusKind('ok');
          setStatus(`Opened ${returnedLook.label || returnedLook.id} from the card. Adjust it here, then install when ready.`);
        } else {
          setStatusKind('err');
          setStatus('That saved card look is not in this Studio project. Open the matching project, then return from the card again.');
        }
      } else {
        setStatusKind('err');
        setStatus('That card pattern is not supported by this Studio build. Update Studio or choose another card pattern.');
      }

      if (popup) return; // The one-shot popup request never entered the URL.
      params.delete('editPattern');
      params.delete('editLook');
      const search = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
    }, [active, blockPatternCardEffect, board, cardLink, go, invalidatePendingPreview, projectId, savedGlobalLook, layoutSymmetry, savedLooks, setPatchBoard, setStandaloneController, strips]);

    // "Use on every section": the selected section's look becomes every
    // section's draft and the piece's default in one tap, and the whole piece
    // previews it. Nothing is saved until Keep this look, as with any draft.
    const useLookOnEverySection = () => {
      if (!selectedTarget || selectedTarget.kind !== 'section') return;
      const shared = normalizeSectionVisualLook(look);
      setDraftLooks(prev => copyLookToAllSections(prev, shared, sectionTargets));
      setLookSaveState('');
      const allTarget = sectionTargets.find(target => target.kind === 'all');
      if (allTarget && connected) scheduleLivePreview(shared, allTarget, 80);
    };

    const updatePreviewLook = (patch, { push = true, target = selectedTarget } = {}) => {
      if (editingColorJourney) {
        setLookSaveState('Open this Color Journey in Lab to change its colors, timing, or movement.');
        return null;
      }
      if (!target) return null;
      const previousLook = target.id === selectedTarget?.id ? look : resolveDraftTargetLook(target);
      const nextLook = normalizeSectionVisualLook({ ...previousLook, ...patch });
      setDraftLooks(prev => ({ ...prev, [target.id]: nextLook }));
      setLookSaveState('');
      if (push) scheduleLivePreview(nextLook, target, 80, { expectedControlPatch: patch });
      return nextLook;
    };

    const scheduleBrowseLivePreview = useCallback((nextLook, target) => {
      if (!nextLook) return;
      const actionId = beginCardAction('pattern', { ...actionTarget(cardLink), screen: 'pattern', projectId, patternId: nextLook.patternId });
      const refused = () => finishCardAction(actionId, 'blocked', { code: 'not-ready' });
      setSameTabPreviewCard(null);
      // A connection check can finish after another tap or a confirmed
      // installed look. The old choice must not start a new preview then.
      const epoch = restartPickEpoch.current;
      const grant = currentPatternPreviewAccess() === 'ready' ? claimEditor(placeCardId, projectId, 'pattern') : null;
      void resolveCardBridgePreference({ cardLink, cardHost }).then(async ({ needsBridge, directProbeReady, localHandoff }) => {
        if (epoch !== restartPickEpoch.current || cardSwitchPending()) {
          finishCardAction(actionId, 'cancelled', { code: 'superseded' });
          return;
        }
        // On https the card link cannot become ready until the card page is
        // open, and the card page only opens further down THIS function. Gating
        // the whole path on readiness therefore closed a loop: every tap was
        // refused for a lack of readiness that only a tap could establish, so
        // Patterns previewed in Studio forever and the strip never moved.
        //
        // The gate protects SENDING light to a card Studio has not verified.
        // Opening the card page is not sending — and the send below is still
        // guarded by `exactFreshAuthority`, which re-reads the card's own status
        // and checks id, firmware, build and boot before a single frame goes out.
        const openingTheBridge = needsBridge && !(hasCardBridge() && getCardBridgeState()?.verified);
        // F20: `currentPatternPreviewAccess()` reads `patternAccessRef`, which
        // is only ever updated by a RENDER — and the probe above just
        // dispatched a fresh readiness envelope into `cardLink` that this
        // component has not re-rendered against yet (that dispatch's re-render
        // lands after this microtask, not inside it). Treating that stale ref
        // as authoritative refused a tap the probe itself had just proven safe
        // — the "not ready for pattern commands" toast on a card that was, in
        // fact, ready. `directProbeReady` is the outcome of THIS call's own
        // probe, not a snapshot, so it is sufficient for THIS tap on its own,
        // the same way `openingTheBridge` already is for the bridge path.
        if (currentPatternPreviewAccess() !== 'ready' && !openingTheBridge && !directProbeReady) {
          refused();
          blockPatternCardEffect(currentPatternPreviewAccess());
          return;
        }
        setPatternCardGate('');
        if (!needsBridge) {
          scheduleLivePreview(nextLook, target, 0, { browseClick: true, grant, actionId });
          return;
        }

        const sequence = ++browsePreviewSeq.current;
        if (openingTheBridge && localHandoff && onOpenLocalHandoff) {
          const denied = await localNetworkAnswer() === 'denied';
          if (sequence !== browsePreviewSeq.current) return;
          if (denied && !(hasCardBridge() && getCardBridgeState()?.verified)) {
            refused();
            setSameTabPreviewCard({ ...localHandoff, projectId });
            setStatusKind('err');
            setStatus('Local network access was denied. You can open the selected card in this tab.');
            return;
          }
        }
        const scheduleVerifiedBridgePreview = async () => {
          const firmwareGap = cardBridgeFeatureGap('frame');
          if (firmwareGap) {
            refused();
            setHandoffUrl('');
            setStatusKind('err');
            setStatus(firmwareGap.message);
            return;
          }
          const expectedCard = cardLink?.expectedCard || cardLink?.card || null;
          const originalBootId = String(cardLink?.validatedBootId || cardLink?.readiness?.bootId || '');
          const status = await sendCardBridgeRequest('status', { cache: 'no-store', nonce: Date.now() }, {
            host: cardHost,
            retryOnTimeout: false,
          });
          const readiness = classifyCardReadiness(status, { expectedCard });
          const bridgeState = getCardBridgeState();
          const exactFreshAuthority = readiness.playbackAccess === 'ready'
            && readiness.cardId === String(expectedCard?.id || expectedCard?.cardId || '')
            && (!expectedCard?.firmwareVersion || status.firmwareVersion === expectedCard.firmwareVersion)
            && (!expectedCard?.buildId || status.buildId === expectedCard.buildId)
            && Boolean(originalBootId)
            && readiness.bootId === originalBootId
            && bridgeState.verified
            && bridgeState.identityVerified
            && bridgeState.runtimePlaybackReady
            && normalizeCardHost(bridgeState.host) === normalizeCardHost(cardHost);
          if (sequence !== browsePreviewSeq.current || epoch !== restartPickEpoch.current) return;
          if (!exactFreshAuthority) {
            refused();
            blockPatternCardEffect(currentPatternPreviewAccess());
            return;
          }
          setStatusKind('');
          setStatus('');
          scheduleLivePreview(nextLook, target, 0, {
            browseClick: true, grant, actionId,
            bridgeAuthority: {
              lifecycle: bridgeState.lifecycle,
              host: normalizeCardHost(bridgeState.host),
              cardId: readiness.cardId,
              firmwareVersion: status.firmwareVersion,
              buildId: status.buildId,
              bootId: readiness.bootId,
            },
          });
        };
        const bridgeOpen = hasCardBridge();
        const bridgeState = getCardBridgeState();
        if (
          bridgeOpen && bridgeState.verified && bridgeState.identityVerified && bridgeState.runtimePlaybackReady &&
          normalizeCardHost(bridgeState.host) === normalizeCardHost(cardHost)
        ) {
          void scheduleVerifiedBridgePreview().catch(error => {
            refused();
            if (sequence !== browsePreviewSeq.current) return;
            setStatusKind('err');
            setStatus(error?.message || 'The local card did not reverify as Ready. Recover it before sending lights.');
          });
          return;
        }

        const attempt = acquireCardBridgeFromGesture(cardHost, {
          studioUrl: typeof window !== 'undefined' ? window.location.href : '',
          timeoutMs: 10000,
        });
        setHandoffUrl('');
        setStatusKind('');
        setStatus('Connecting to the local Lightweaver card…');
        const onBridgeChanged = () => {
          const state = getCardBridgeState();
          if (!state.verified) return;
          const firmwareGap = cardBridgeFeatureGap('frame');
          if (!firmwareGap) return;
          // Acquisition revalidation can cancel this tap before identity arrives.
          // It must still explain the unsupported bridge; it never resumes a command.
          const expectedCard = cardLink?.expectedCard || cardLink?.card;
          const sameVerifiedCard = state.identityVerified
            && normalizeCardHost(state.host) === normalizeCardHost(cardHost)
            && state.card?.id === expectedCard?.id
            && state.card?.firmwareVersion === expectedCard?.firmwareVersion
            && state.card?.buildId === expectedCard?.buildId;
          if (sequence !== browsePreviewSeq.current && !sameVerifiedCard) return;
          refused();
          browsePreviewSeq.current += 1;
          window.removeEventListener(CARD_BRIDGE_CHANGED_EVENT, onBridgeChanged);
          setPatternCardGate('');
          setStatusKind('err');
          setStatus(firmwareGap.message);
        };
        window.addEventListener(CARD_BRIDGE_CHANGED_EVENT, onBridgeChanged);
        void attempt.ready.then(() => {
          window.removeEventListener(CARD_BRIDGE_CHANGED_EVENT, onBridgeChanged);
          if (sequence !== browsePreviewSeq.current) return;
          void scheduleVerifiedBridgePreview().catch(error => {
            refused();
            if (sequence !== browsePreviewSeq.current) return;
            setStatusKind('err');
            setStatus(error?.message || 'The local card did not reverify as Ready. Recover it before sending lights.');
          });
        }).catch(error => {
          window.removeEventListener(CARD_BRIDGE_CHANGED_EVENT, onBridgeChanged);
          refused();
          if (sequence !== browsePreviewSeq.current) return;
          setStatusKind('err');
          if (error?.reason === 'popup-blocked') {
            setSameTabPreviewCard(localHandoff ? { ...localHandoff, projectId } : null);
            setStatus(localHandoff
              ? 'The card window was blocked. You can open the selected card in this tab.'
              : 'Allow the Lightweaver card window, then try the pattern again.');
          } else if (error?.reason === 'bridge-timeout') {
            setStatus('The card page opened but did not answer. Check that this device is on the card\'s Wi-Fi.');
          } else {
            setStatus(error?.message || 'The local card did not connect. Open Flash to update the card, then try again.');
          }
        });
      });
    }, [blockPatternCardEffect, cardHost, cardLink?.transport, currentPatternPreviewAccess, onOpenLocalHandoff, projectId, placeCardId, scheduleLivePreview]);

    // Clicking a target tab pushes that target's current look to its zone
    // (debounced) so the physical strip follows the selection.
    // "Show me which one": a tapped section stands out on the piece for a
    // second (the others dim, never black), so the owner learns which physical
    // part "Ring 3" is without a trip to the wall. Brightness-only posts, so a
    // running playlist keeps running. One flash at a time; a tap during a
    // flash is simply not flashed.
    const flashInFlightRef = useRef(false);
    const [flashNote, setFlashNote] = useState(null);
    const flashSection = (target) => {
      if (target?.kind !== 'section' || !target.zoneId) return;
      if (patternAccessRef.current !== 'ready' || flashInFlightRef.current || cardBlackedOut) return;
      const heldZones = Array.isArray(cardZonesPayload?.zones) ? cardZonesPayload.zones : null;
      if (!heldZones || heldZones.length < 2 || sectionTargets.filter(item => item.kind === 'section')
        .some(item => !cardZoneRangesMatch(item.ranges, heldZones.find(zone => zone.id === item.zoneId)?.ranges))) return;
      const expectedCardId = cardLink?.readiness?.cardId || cardLink?.card?.id || cardLink?.card?.cardId || '';
      const expectedBootId = cardLink?.validatedBootId;
      if (!expectedCardId || !expectedBootId) return;
      const sequence = livePreviewSeq.current;
      const current = () => sequence === livePreviewSeq.current && currentPatternPreviewAccess() === 'ready'
        && previewEditor.current?.active && !previewEditor.current.cardBlackedOut && !document.hidden
        && getCardLinkState().card?.id === expectedCardId && getCardLinkState().validatedBootId === expectedBootId;
      flashInFlightRef.current = true;
      flashSectionOnCard({
        ...cardConnectionOptionsFor(cardLink, cardHost),
        expectedCardId, expectedBootId, previewStillCurrent: current,
        zoneId: target.zoneId,
        zones: heldZones,
        timeoutMs: 1500,
      }).then(result => {
        if (!current()) return;
        if (result.reason === 'levels-unverified') {
          setFlashNote({ sequence, text: 'Studio could not check the other sections’ brightness, so it skipped the highlight.' });
        } else if (result.dimmed.length !== result.restored.length) {
          setFlashNote({ sequence, text: 'Studio could not confirm the other sections returned to their original brightness.' });
        }
      }).catch(() => {
        if (current()) setFlashNote({ sequence, text: 'Studio could not confirm the section highlight.' });
      }).finally(() => { flashInFlightRef.current = false; });
    };

    const selectTarget = (target, { preview = true } = {}) => {
      if (!target) return;
      invalidatePendingPreview();
      setSelectedTargetId(target.id);
      setPreviewUiState(previous => ({
        ...previous,
        projectId,
        mode: target.kind === 'all' ? 'piece' : previous.mode,
        lastTargetId: target.kind === 'section' && previewTargetIds.includes(target.id)
          ? target.id
          : (previewTargetIds.includes(previous.lastTargetId) ? previous.lastTargetId : previewTargetIds[0] || ''),
      }));
      if (!preview) return;
      if (!connected) {
        setStatusKind('err');
        setStatus(`Not connected to the card, so the lights can't follow this selection. Use Connect to card in the bottom bar.`);
        return;
      }
      const scopeLook = target.kind === 'all' && uniformSectionLook && !draftLooks[ALL_SECTIONS_TARGET_ID]
        ? uniformSectionLook
        : resolveDraftTargetLook(target);
      scheduleLivePreview(scopeLook, target, 150);
      flashSection(target);
    };
    const chooseSectionLook = (target, { preview = true } = {}) => {
      setHandoffInvalid(false);
      bankOriginRef.current = target.id;
      setBankOriginId(target.id);
      selectTarget(target, { preview });
      requestAnimationFrame(() => {
        bankRef.current?.focus({ preventScroll: true });
        bankRef.current?.querySelector('.sec-h')?.scrollIntoView({ block: 'nearest' });
      });
    };
    useEffect(() => {
      setLayoutReturnStrip('');
      setLayoutReturnTargetId('');
      setHandoffInvalid(false);
    }, [active, projectId, projectLifecycle?.generation]);
    useEffect(() => {
      if (!active) return;
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      if (params.get('screen') !== 'pattern' || !params.has('target')) return;
      const requestedId = params.get('target');
      const sameProject = params.get('project') === projectId
        && params.get('generation') === String(projectLifecycle?.generation ?? 0);
      const target = sameProject ? sectionTargets.find(item => item.id === requestedId && item.kind === 'section') : null;
      setLayoutReturnStrip(sameProject ? (params.get('returnStrip') || '') : '');
      setLayoutReturnTargetId(sameProject ? requestedId : '');
      if (target) {
        setHandoffInvalid(false);
        setSelectedTargetId(target.id);
        setPreviewUiState(previous => ({ ...previous, projectId, mode: 'piece', lastTargetId: target.id }));
        bankOriginRef.current = target.id;
        setBankOriginId(target.id);
        requestAnimationFrame(() => {
          bankRef.current?.focus({ preventScroll: true });
          bankRef.current?.querySelector('.sec-h')?.scrollIntoView({ block: 'nearest' });
        });
      } else {
        setHandoffInvalid(true);
        setStatusKind('err');
        setStatus('That section changed in Layout. Choose a current section before selecting a pattern.');
      }
      params.delete('target');
      params.delete('project');
      params.delete('generation');
      params.delete('returnStrip');
      window.history.replaceState(null, '', `#${params.toString()}`);
    }, [active, projectId, projectLifecycle?.generation, sectionTargets]);

    const choosePatternPreviewTarget = (value) => {
      if (value === 'piece') {
        setPreviewUiState(previous => ({ ...previous, projectId, mode: 'piece' }));
        return;
      }
      const target = sectionTargets.find(candidate => candidate.id === value && candidate.kind === 'section');
      if (target && previewTargetIds.includes(target.id)) {
        setPreviewUiState(previous => ({ ...previous, projectId, mode: 'strip', lastTargetId: target.id }));
      }
    };

    const stepPatternPreviewTarget = (direction) => {
      if (previewMode !== 'strip') return;
      const currentIndex = previewTargetIds.indexOf(lastPreviewTargetId);
      const nextId = previewTargetIds[currentIndex + direction];
      if (nextId) choosePatternPreviewTarget(nextId);
    };

    const togglePatternPiecePreview = () => {
      const nextMode = previewMode === 'piece' ? 'strip' : 'piece';
      setPreviewUiState(previous => ({
        ...previous,
        projectId,
        mode: nextMode,
        lastTargetId: previewTargetIds.includes(previous.lastTargetId)
          ? previous.lastTargetId
          : previewTargetIds[0] || '',
      }));
    };

    const buildCurrentHardwareState = ({ saveNamedLook = false, label = '', uniqueLookId = false } = {}) => {
      const nextLook = normalizeSectionVisualLook(look);
      const selectedTargetDrafted = Boolean(
        selectedTarget?.id && Object.prototype.hasOwnProperty.call(draftLooks, selectedTarget.id),
      );
      const draftLookEntries = {
        ...draftLooks,
        ...(selectedTargetDrafted ? { [selectedTarget.id]: nextLook } : {}),
      };
      const validTargetIds = new Set(sectionTargets.map(target => target.id));
      const normalizedDraftLooks = Object.fromEntries(
        Object.entries(draftLookEntries)
          .filter(([targetId]) => validTargetIds.has(targetId))
          .map(([targetId, draftLook]) => [targetId, normalizeSectionVisualLook(draftLook)]),
      );
      const nextDefaultLook = normalizeSectionVisualLook(normalizedDraftLooks[ALL_SECTIONS_TARGET_ID] || savedGlobalLook);
      let nextBoard = board;
      if (normalizedDraftLooks[ALL_SECTIONS_TARGET_ID]) {
        nextBoard = applyLookToPatchBoard({ patchBoard: nextBoard, strips, targetId: ALL_SECTIONS_TARGET_ID, look: nextDefaultLook, symmetry: layoutSymmetry, sidesMirrored });
      }
      for (const target of sectionTargets) {
        if (target.kind !== 'section' || !normalizedDraftLooks[target.id]) continue;
        nextBoard = applyLookToPatchBoard({ patchBoard: nextBoard, strips, targetId: target.id, look: normalizedDraftLooks[target.id], symmetry: layoutSymmetry, sidesMirrored });
      }
      const nextTargets = deriveSectionTargets({ strips, patchBoard: nextBoard, wiring, compiledWiring, symmetry: layoutSymmetry, sidesMirrored, defaultLook: nextDefaultLook });
      let nextController = { ...(standaloneController || {}), defaultLook: nextDefaultLook };
      if (!saveNamedLook) return { nextLook, nextBoard, nextController, nextTargets };
      const resolvedLabel = label || mixName.trim() || currentComboLabel;
      nextController = saveCurrentLookToController(standaloneController, {
        lookId: uniqueLookId || !editingSavedLook ? createProjectStackId(savedLooks) : editingSavedLook.id,
        label: resolvedLabel,
        defaultLook: nextDefaultLook,
        targets: nextTargets,
        patternLabRecipe: editingSavedLook?.patternLabRecipe ? recipeFromLook({ ...editingSavedLook, label: resolvedLabel, defaultLook: nextDefaultLook, sectionLooks: Object.fromEntries(nextTargets.filter(target => target.kind === 'section').map(target => [target.id, target.look])) }) : null,
        symmetry: layoutSymmetry,
        sidesMirrored: showSides ? sidesMirrored !== false : undefined,
      });
      return { nextLook, nextBoard, nextController, nextTargets };
    };

    const completeCurrentStackDraft = () => {
      const { nextController, nextTargets } = buildCurrentHardwareState();
      return {
        [ALL_SECTIONS_TARGET_ID]: nextController.defaultLook,
        ...Object.fromEntries(nextTargets.filter(target => target.kind === 'section').map(target => [
          target.id,
          target.look,
        ])),
      };
    };
    const keepCurrentStackDraft = () => {
      if (pendingLookSave || scratchScope !== `${projectId}:${activeLookId}`) {
        setLookSaveState('Wait for the current stack to finish saving before switching.');
        setExpandedStackId(activeLookId);
        setLibraryTab('stacks');
        return false;
      }
      const value = activeLookId === '' && (Object.keys(draftLooks).length || mixName.trim())
        ? { draftLooks: completeCurrentStackDraft(), mixName, selectedTargetId }
        : { draftLooks, mixName, selectedTargetId };
      const result = writeProjectStackDraft(projectId, activeLookId, { ...value, previewChecks });
      if (result.ok) return true;
      setScratchError(result.error);
      setLookSaveState(result.error);
      setExpandedStackId(activeLookId);
      setLibraryTab('stacks');
      return false;
    };
    const startNewStack = () => {
      if (editingLabAuthored) { openLookInLab(); return; }
      if (activeLookId === '') {
        if (!keepCurrentStackDraft()) return;
        if (!Object.keys(draftLooks).length && !mixName.trim()) {
          const fullDraft = completeCurrentStackDraft();
          const written = writeProjectStackDraft(projectId, '', { draftLooks: fullDraft, mixName: '', selectedTargetId: ALL_SECTIONS_TARGET_ID });
          if (!written.ok) { setScratchError(written.error); setLookSaveState(written.error); setExpandedStackId(''); setLibraryTab('stacks'); return; }
          setDraftLooks(fullDraft);
        }
        setExpandedStackId(''); setLibraryTab('stacks');
        return;
      }
      if (!keepCurrentStackDraft()) return;
      const existing = readProjectStackDraft(projectId, '');
      if (!existing || (!existing.mixName?.trim() && !Object.keys(existing.draftLooks || {}).length)) {
        const snapshot = {
          draftLooks: completeCurrentStackDraft(),
          mixName: '',
          selectedTargetId: ALL_SECTIONS_TARGET_ID,
        };
        const written = writeProjectStackDraft(projectId, '', snapshot);
        if (!written.ok) {
          setScratchError(written.error);
          setLookSaveState(written.error);
          setExpandedStackId(activeLookId);
          setLibraryTab('stacks');
          return;
        }
      }
      setNewStackResumeMessage(existing && (existing.mixName?.trim() || Object.keys(existing.draftLooks || {}).length) ? 'Resumed your unfinished look.' : '');
      setStandaloneController(previous => ({ ...previous, activeLookId: '' }));
      setExpandedStackId('');
      setLibraryTab('stacks');
    };
    // Where the piece has comps, an earlier saved look plays as one: it is opened as a locked comp, once.
    const shelfLooks = layersMode ? earlierLooks(arrangements, savedLooks) : savedLooks;
    const openLookAsComp = saved => {
      const context = { stripIds: strips.map(strip => strip.id), patchBoard, symmetry: layoutSymmetry };
      if (!layersMode || !lookToComp(arrangements, compId, saved, context)) return false;
      updateArrangements(current => lookToComp(current, compId, saved, context)?.state || current);
      return true;
    };
    const selectSavedStack = (saved, needsReview, action = 'select') => {
      if (action !== 'edit' && openLookAsComp(saved)) return;
      if (action === 'edit' && expandedStackId === saved.id) return;
      if (action === 'preview' && activeLookId === saved.id) {
        setPreviewUiState(previous => ({ ...previous, projectId, mode: 'piece' }));
        revealLookPreview();
        return;
      }
      if (activeLookId !== saved.id && !keepCurrentStackDraft()) return;
      if (activeLookId !== saved.id) {
        if (needsReview) setStandaloneController(previous => ({ ...previous, activeLookId: saved.id }));
        else selectCard(adaptSavedLook(saved), { preview: false });
      }
      if (action === 'preview' || action === 'edit') {
        setPreviewUiState(previous => ({ ...previous, projectId, mode: 'piece' }));
        if (action === 'preview') revealLookPreview();
      }
      setNewStackResumeMessage('');
      setExpandedStackId(action === 'edit' ? saved.id : null);
      setLibraryTab('stacks');
    };
    const boardsOpen = layersMode && showCompBoards(libraryTab, expandedStackId);
    const toggleCompBoards = shown => {
      if (shown && expandedStackId !== null) {
        if (!keepCurrentStackDraft()) return;
        setExpandedStackId(null);
      }
      setLibraryTab(shown ? 'stacks' : 'patterns');
    };
    const closeStackEditor = () => {
      if (!keepCurrentStackDraft()) return;
      setExpandedStackId(null);
      requestAnimationFrame(() => {
        const stackCard = [...(bankRef.current?.querySelectorAll('[data-stack-id]') || [])]
          .find(card => card.dataset.stackId === activeLookId);
        (stackCard?.querySelector('button[aria-controls="stack-editor"]')
          || bankRef.current?.querySelector('[data-testid="stack-new"]'))?.focus();
      });
    };
    // ── handlers ────────────────────────────────────────────────────────
    // promotePatternFirst lives in lib/installController.js so Layout's install
    // builds the same body.

    const offerCardHandoff = (runtimePackageForCard, message) => {
      setHandoffUrl(buildCardConfigHandoffUrl(cardHost, runtimePackageForCard));
      setStatusKind('err');
      setStatus(message);
    };
    const reportCardPageOpenResult = (result) => {
      if (result?.ok) return true;
      setStatusKind('err');
      setStatus(result?.reason === 'popup-blocked'
        ? 'The browser blocked the card window. Allow popups for Studio, then try again.'
        : 'The card address is not a valid local Lightweaver address. Check it, then try again.');
      return false;
    };
    const openCardInstaller = async () => {
      if (!handoffUrl) return;
      if (currentPatternInstallAccess() !== 'ready') {
        blockPatternCardEffect(currentPatternInstallAccess());
        return;
      }
      try {
        const evidence = await readCardProjectEvidence({ host: cardHost, transport: cardLink?.transport });
        if (!matchesCurrentCardProjectEvidence(evidence) && !matchesSameProjectCardEvidence(evidence)) {
          blockPatternCardEffect('project');
          return;
        }
      } catch (error) {
        setStatusKind('err');
        setStatus(error?.message || 'The card could not be reverified before opening the installer.');
        return;
      }
      const url = new URL(handoffUrl);
      reportCardPageOpenResult(openLocalCardPage(cardHost, {
        path: `${url.pathname}${url.search}${url.hash}`,
        reason: 'card-installer',
      }));
    };

    const checkCardLayoutWriteSafety = async (runtimePackageForCard, actionLabel = 'saving', forSave = false) => {
      const localPixels = Number(runtimePackageForCard?.config?.led?.pixels) || 0;
      const discovered = await discoverCardStatus({ preferredHost: cardHost, timeoutMs: 650, persist: true,
        activeLink: forSave ? getCardLinkState() : null });
      if (!discovered.connected) return { ok: true, host: cardHost };
      if (discovered.host) { setCardHost(discovered.host); writeStoredCardHost(discovered.host); }
      const cardPixels = Number(discovered.status?.led?.pixels);
      if (!Number.isFinite(cardPixels) || cardPixels <= 0 || localPixels <= 0 || cardPixels < localPixels * 2) {
        return { ok: true, host: discovered.host || cardHost };
      }
      setStatusKind('err');
      setStatus(`Stopped before ${actionLabel}: this project is the default ${localPixels}-pixel layout, but the card is configured for ${cardPixels} pixels. Load the real project or set the LED counts before saving to the card.`);
      return { ok: false, host: discovered.host || cardHost };
    };

    // The press shows at once that it is working. The checks before the write
    // (layout safety, project evidence, card and wiring status) are three card
    // reads, and on a slow card the button sat unchanged for seconds.
    const [installPreparing, setInstallPreparing] = useState(false);
    const [savingLayoutCopy, setSavingLayoutCopy] = useState(false);
    // The save's own outcome on its own button: "Restarting card…" while the
    // card restarts on purpose, then "Saved" for a few seconds. A status line
    // elsewhere can be replaced by another screen's notice; the button cannot.
    const [saveRestarting, setSaveRestarting] = useState(false);
    // A pick made during a save waits for the verified new boot. An
    // interrupted pick waits for a read before considering another send.
    // Neither can queue a save or follow the owner out of this editor.
    const previewEditor = useRef(null);
    const untouchedStarter = currentProject?.id === projectId && currentProject.layout?.starterPending === true
      && lifecycleLabel(projectLifecycle) === 'New project' && !hasUnsavedLookChanges && !selectedTargetHasDraft;
    previewEditor.current = { active, projectId, generation: projectLifecycle.generation, selectedTarget, look, cardBlackedOut, comp, untouchedStarter };
    useEffect(() => {
      const hide = () => { if (document.hidden) cancelRestartPick(); };
      const unsubscribe = onLightsLetGo(cancelRestartPick);
      document.addEventListener('visibilitychange', hide);
      return () => {
        restartPickEpoch.current++;
        unsubscribe();
        document.removeEventListener('visibilitychange', hide);
      };
    }, [cancelRestartPick]);
    useEffect(() => {
      if (!restartPick) return;
      const timer = setTimeout(() => {
        if (restartPick.epoch !== restartPickEpoch.current) return;
        if (restartPick.checkFirst || restartPick.pickup) {
          setStatusKind('err');
          setStatus('Studio could not verify playback. Check the card and select the pattern again.');
        }
        cancelRestartPick();
      }, Math.max(0, restartPick.time + TRANSIENT_RETRY_WINDOW_MS - Date.now()));
      return () => {
        clearTimeout(timer);
        restartStatusRead.current?.abort();
        restartStatusRead.current = null;
      };
    }, [restartPick, cancelRestartPick]);
    useEffect(() => {
      if (!restartPick || restartPick.pickup) return;
      const decision = () => {
        const editor = previewEditor.current;
        const evaluate = restartPick.restoring ? previewAfterRestore : restartPick.checkFirst ? previewAfterInterruption : previewAfterSave;
        return evaluate(restartPick, {
          restoring: restoringCardConnection,
          link: getCardLinkState(), paired: readPersistedCardIdentity(),
          epoch: restartPickEpoch.current, control: getCardController(restartPick.plan.cardId),
          untouched: editor.untouchedStarter,
          projectId: editor.projectId, generation: editor.generation,
          active: editor.active && !document.hidden && !editor.cardBlackedOut && !editor.comp && !lightsHeld()
            && restartPick.epoch === restartPickEpoch.current
            && editor.selectedTarget?.id === restartPick.targetId
            && JSON.stringify(editor.selectedTarget?.ranges) === JSON.stringify(restartPick.ranges)
            && JSON.stringify(editor.look) === JSON.stringify(restartPick.beforeLook || restartPick.look),
          ready: currentPatternPreviewAccess() === 'ready',
        });
      };
      const action = decision();
      if (action === 'ignore') return;
      if (action === 'wait') {
        // The HTTPS site has no local status poll. After losing a direct
        // reply, request the fresh reading the same-card check needs.
        // Never search for another host or repeat the command here.
        // This read belongs to the pending pick. A redraw (for example,
        // resizing the preview) must not abort it and start another read
        // that could win before the owner can press Stop checking.
        if (!restartPick.checkFirst || window.location.protocol !== 'https:' || restartStatusRead.current) return;
        const { cardId, host, previousReading } = restartPick.plan;
        const controller = new AbortController();
        const current = () => !controller.signal.aborted && decision() === 'wait'
          && getCardLinkState().readiness === previousReading;
        if (!current()) return;
        restartStatusRead.current = controller;
        void probeKnownStation({ host, expectedCardId: cardId, signal: controller.signal }, current)
          .catch(() => null).then(result => {
            if (restartStatusRead.current !== controller) return;
            restartStatusRead.current = null;
            if (!current()) return;
            if (result?.connected && result.card?.id === cardId && result.host === host) {
              reportDirectCardStatus({ connected: true, host, status: result.readiness });
            } else {
              cancelRestartPick();
              setStatusKind('err');
              setStatus('Studio could not verify playback. Check the card and select the pattern again.');
            }
          });
        return;
      }
      // The link can move to the card's other address just before this screen
      // redraws with it. Send only once both name the same address.
      const link = getCardLinkState();
      if (['check', 'pickup', 'claim'].includes(action) && link.host !== cardHost) return;
      if (action === 'pickup') {
        const live = link.readiness;
        setRestartPick({ ...restartPick, pickup: true, plan: { ...restartPick.plan,
          starterId: restartPick.plan.projectId, host: link.host, priorBoot: live.bootId,
          projectId: live.projectId, projectRevision: live.projectRevision, projectFingerprint: live.projectFingerprint,
        } });
        return;
      }
      const checkedBoot = link.validatedBootId;
      if (action === 'check' && checkedBoot !== restartPick.plan.bootId) {
        // A new boot invalidates the old grant. It does not invalidate a
        // read of the result of this exact tap. Never enter the send queue.
        if (restartStatusRead.current) return;
        const { plan, zone, previewCheck, targetId } = restartPick;
        const sequence = livePreviewSeq.current;
        const binding = firstRunLookKey(link);
        const generation = getCardController(plan.cardId).generation;
        const controller = new AbortController();
        const current = () => {
          const now = getCardLinkState();
          const access = getCardController(plan.cardId);
          const owner = now.readiness?.controller;
          return !controller.signal.aborted && sequence === livePreviewSeq.current && !cardSwitchPending()
            && !editorPaused(plan.cardId, plan.projectId) && decision() === 'check'
            && Boolean(binding) && firstRunLookKey(now) === binding
            && access.state === 'free' && !access.busy && access.generation === generation
            && !owner?.active && !owner?.busy && owner?.generation === link.readiness.controller?.generation;
        };
        const authority = current() && bindRestartPreview(link, cardHost);
        if (!authority) { setRestartPick(null); return; }
        restartStatusRead.current = controller;
        const previewLook = { ...restartPick.look, zone, syncZones: !zone };
        const stillCurrent = () => current() && getActiveCardTransportAuthority(cardHost) === authority;
        void readRestartedPreview(previewLook, {
          host: cardHost, plan, authority, signal: controller.signal, previewStillCurrent: stillCurrent,
          expectedCardId: plan.cardId, expectedBootId: checkedBoot, priorPatternId: link.readiness.currentPatternId,
          pinTransport: true, autoDiscover: false, verifyBeforeResend: true,
          ...(zone ? { expectedZoneRanges: restartPick.ranges || [] } : {}),
        }).catch(() => null).then(receipt => {
          if (restartStatusRead.current !== controller) return;
          restartStatusRead.current = null;
          setRestartPick(pick => pick === restartPick ? null : pick);
          if (!receipt?.readBack || !stillCurrent()) {
            finishCardAction(restartPick.actionId, 'failed', { code: 'unconfirmed' });
            return;
          }
          finishCardAction(restartPick.actionId, 'ok', { ...actionTarget(link), code: 'readback-match' });
          if (!zone) lastCardPlayingRef.current = previewLook.patternId;
          latestPreviewDelivery.current = { sequence, browseClick: true, confirmedAt: performance.now() };
          setCardMovedTo('');
          setPreviewChecks(checks => {
            if (checks[targetId] !== previewCheck) return checks;
            const next = { ...checks };
            delete next[targetId];
            return next;
          });
          dispatchPreviewAction({ type: 'start', revision: sequence });
          dispatchPreviewAction({ type: 'confirm', revision: sequence });
          markCardLookConfirmed(previewLook);
        });
        return;
      }
      setRestartPick(null);
      if (action === 'unavailable') {
        finishCardAction(restartPick.actionId, 'failed', { code: 'unconfirmed' });
        setStatusKind('err');
        setStatus('Studio could not verify playback. Check the card and select the pattern again.');
        return;
      }
      if (action === 'preview' || action === 'check' || action === 'claim') scheduleLivePreview(restartPick.look, selectedTarget, 0, {
        browseClick: true, actionId: restartPick.actionId, verifyBeforeResend: action === 'check', previousHost: restartPick.plan.host,
        // An unsent trusted tap can ask for the same editor's permission.
        // A save restart or a lost command can only reuse an existing grant.
        grant: action === 'claim' ? claimEditor(placeCardId, projectId, 'pattern') : null,
        afterRestart: () => decision() === action && getCardLinkState().validatedBootId === checkedBoot,
      });
    }, [restartPick, restoringCardConnection, cardLink, cardHost, active, projectId, projectLifecycle.generation, selectedTarget, look,
      cardBlackedOut, comp, currentPatternPreviewAccess, scheduleLivePreview, cancelRestartPick, placeCardId, untouchedStarter, markCardLookConfirmed]);
    // A save can finish after the next pattern is already on screen.
    // Limit its confirmation to the exact draft that was sent.
    const [savedDraft, setSavedDraft] = useState(null);
    const currentSave = savedDraft && savedDraft.id === projectId
      && savedDraft.generation === projectLifecycle.generation
      && savedDraft.revision === projectLifecycle.editedRevision
      && !hasChangedAssignments && cardSave.status === 'confirmed';
    useEffect(() => {
      if (!savedDraft) return undefined;
      if (!currentSave) { setSavedDraft(null); return undefined; }
      const timer = setTimeout(() => setSavedDraft(null), 6000);
      return () => clearTimeout(timer);
    }, [savedDraft, currentSave]);
    const preparePatternSave = revision => {
      const { nextLook, nextBoard, nextController: draftController } = buildCurrentHardwareState();
      const nextController = promotePatternFirst(draftController, nextLook.patternId);
      const prepared = prepareCardDeployment({
        projectId, projectName, projectRevision: revision, strips,
        patchBoard: nextBoard, compiledWiring, standaloneController: nextController,
      }, connectedCardEvidence());
      return { nextLook, nextBoard, nextController, prepared };
    };
    // A lost reply is settled by a fresh card report and a matching draft.
    // Always rebuild from this editor, never restore a board from storage.
    const liveCardId = String(cardLink?.card?.id || cardLink?.readiness?.cardId || '');
    useEffect(() => {
      if (!active || !connected || switchingCard || cardSwitchPending()
        || cardSave.status === 'pending' || installPreparing || scratchScope !== `${projectId}:${activeLookId}`
        || !sameLiveProject({ projectId, cardLink, cardLifecycle }) || !liveCardEvidence?.projectFingerprint
        || !Number.isSafeInteger(liveCardEvidence.projectRevision) || liveCardEvidence.projectRevision < 0
        || cardLink.readiness.wiringProbation?.active || cardLink.readiness.hasCandidate) return;
      const pending = readPendingCardSave({ cardId: liveCardId });
      if (!pending || pending.projectId !== projectId || pending.projectFingerprint !== liveCardEvidence.projectFingerprint) return;
      const local = pendingSaveRef.current;
      if (local?.reading === cardLink.readiness || (cardSave.status === 'failed' && local?.attemptId !== pending.attemptId)) return;
      const { generation, editedRevision } = projectLifecycle;
      if (!pendingSaveHeldByCard(pending, liveCardEvidence, {
        projectId, generation, editedRevision, openedAt: performance.timeOrigin,
        attemptId: local?.cardId === liveCardId ? local.attemptId : '',
        draftFingerprint: pendingDraftFingerprint(board, standaloneController, draftLooks),
      })) return;
      let saved;
      try { saved = preparePatternSave(liveCardEvidence.projectRevision); }
      catch { return; }
      const { nextBoard, nextController, prepared } = saved;
      if (prepared.config.projectFingerprint !== pending.projectFingerprint
        || !isProjectLifecycleMarkerCurrent({ generation, revision: editedRevision })
        || !clearPendingCardSave({ pending })) return;
      commitProjectStateWithoutEdit(() => {
        setPatchBoard(nextBoard);
        setStandaloneController(nextController);
      });
      setDraftLooks(current => current === draftLooks ? {} : current);
      markProjectInstalled({
        generation, revision: editedRevision, cardId: liveCardId,
        projectRevision: liveCardEvidence.projectRevision, projectFingerprint: pending.projectFingerprint,
      });
      if (cardSave.status === 'failed') {
        dispatchCardSave({ type: 'confirm', revision: editedRevision });
        setSavedDraft({ id: projectId, generation, revision: editedRevision });
        setStatusKind('ok');
        setStatus('Saved to the card.');
      }
    }, [active, connected, cardLink, cardLifecycle, switchingCard, cardSave.status, installPreparing, scratchScope, activeLookId,
      liveCardEvidence, liveCardId, projectId, projectLifecycle, board, standaloneController, draftLooks]);
    // Another window saved to this card since this window last saw it. Held
    // until the owner chooses: open the card's version, or save this one anyway.
    const [staleCardConflict, setStaleCardConflict] = useState(false);
    const saveAnywayRef = useRef(false);
    // L1: a save that would remove looks from the card stops here and asks.
    const [lookLoss, setLookLoss] = useState(null);
    // The outcome of "Keep the card's looks", shown where the banner was. It
    // is its own state, not `status`: changing the project's looks re-runs the
    // screen's look effects, which clear `status`, and the confirmation
    // vanished the moment it was set (L1, GitHub run 45270603214).
    const [lookKeepOutcome, setLookKeepOutcome] = useState(null);
    const openCardProject = useOpenCardProject();
    // Keep the card's looks: re-read them from the card and add the ones this
    // draft lacks, keeping every other edit. The owner then saves again (L1).
    const keepCardLooks = async () => {
      const host = cardLink?.host || cardHost;
      try {
        const cardController = await readCardLooksController({ host, cardId: cardLink?.card?.id || '', transport: cardLink?.transport, skeleton: { strips, patchBoard: board, wiring } });
        const merged = mergeCardLooksIntoController(standaloneController, cardController);
        const added = (merged.looks?.length || 0) - (standaloneController?.looks?.length || 0);
        setStandaloneController(merged);
        setLookLoss(null);
        setLookKeepOutcome({ kind: 'ok', text: added > 0
          ? `Kept the card's looks. Added ${added} to your project. Save the project to the card to apply them.`
          : 'Your project already has the card\'s looks. Save the project to the card to apply it.' });
      } catch (error) {
        setLookKeepOutcome({ kind: 'err', text: `Studio could not read the card's looks (${error?.message || 'no answer'}). Nothing was changed.` });
      }
    };
    // A quiet interval belongs to one edit. A comp or section draft can
    // change while the card is being checked, even before a revision bump.
    const quietEdit = useMemo(() => active ? {
      generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision,
    } : null, [active, projectId, projectLifecycle.generation, projectLifecycle.editedRevision,
      compId, openColumnId, activeLookId, draftLooks]);
    const currentQuietEdit = useRef(null);
    const quietWiringNotice = useRef(null);
    React.useLayoutEffect(() => {
      currentQuietEdit.current = quietEdit;
      return () => { currentQuietEdit.current = null; };
    }, [quietEdit]);
    const savePreviewToCard = async ({ byItself = false, replaceLooks } = {}) => {
      if (!layoutHasLights || installPreparing || cardSwitchPending()) return;
      const saveAction = beginEditorSave(cardLink, 'pattern', byItself);
      if (staleCardConflict) setStaleCardConflict(false);
      if (lookLoss) setLookLoss(null);
      if (lookKeepOutcome) setLookKeepOutcome(null);
      setSavedDraft(null);
      setInstallPreparing(true);
      // While the save checks a slow card, the footer does not call it gone.
      noteCardCheckHold();
      // The countdown ends before this preflight. Keep the update deferred
      // through the independent layout readback, even if the editor closes.
      const releaseUpdate = holdUpdateForCardSave();
      // The owner's "Save mine anyway" covers exactly one attempt, however it ends.
      try {
        const stillOurs = await prepareEditorSave(cardLink, byItself);
        if (!stillOurs) {
          if (byItself) finishCardAction(saveAction, 'blocked', { code: 'not-ready', saveReason: 'control-unverified' });
          return reportStoppedSave(byItself);
        }
        if (compHoldingLights.current) await suspendLights('save');
        await savePreviewToCardRun(byItself === true, stillOurs, saveAction, byItself ? undefined : replaceLooks);
      } catch (error) {
        finishCardAction(saveAction, 'blocked', { code: 'denied' });
        if (!byItself) return reportStoppedSave(false, error.message);
        setStatusKind('err');
        setStatus(error.message);
      } finally {
        releaseUpdate();
        // An early preflight return has no receipt. Finished attempts are ignored.
        finishCardAction(saveAction, 'blocked', { code: 'not-ready' });
        noteCardCheckRelease(); setInstallPreparing(false); setSavingLayoutCopy(false); saveAnywayRef.current = false;
      }
    };
    // A cancelled press must not settle on the previous install's badge.
    // Never transfer that message to a different card or editor.
    const reportStoppedSave = (byItself, refusal) => {
      const editor = previewEditor.current;
      if (byItself || !editor?.active || editor.projectId !== projectId || editor.generation !== projectLifecycle.generation
        || cardSwitchPending() || (cardReadingRef.current?.cardId && cardReadingRef.current.cardId !== liveCardId)) return;
      const message = refusal || 'Studio could not confirm control of this card. Nothing was sent. Check the card before saving again.';
      dispatchCardSave({ type: 'fail', error: message });
      setStatusKind('err');
      setStatus(message);
    };
    const savePreviewToCardRun = async (byItself, stillOurs, saveAction, replaceLooks) => {
      if (editingProjectOnly) {
        setStatusKind('info');
        setStatus('This Lab design stays in Studio and Patterns. It cannot be installed on the card yet.');
        return;
      }
      if (currentPatternInstallAccess() !== 'ready') {
        blockPatternCardEffect(currentPatternInstallAccess());
        return;
      }
      if (installIntentRef.current) return;
      // The world this save was started in. Everything below is a long chain of
      // awaits — a deployment verification, an evidence read, and a live
      // preview push with a 2.2s timeout — so by the time it finishes, the
      // authorization it began under may be gone. See the clear at the end.
      const authorizationAtSave = projectAuthorizationRef.current;
      const installIntent = {};
      installIntentRef.current = installIntent;
      pendingSaveRef.current = null;
      cancelRestartPick();
      let packageForCard = null;
      let pending = null;
      let restartPlanned = false;
      try {
        const requestedRevision = projectLifecycle.editedRevision;
        const requestedGeneration = projectLifecycle.generation;
        const rememberPlayback = capturePatternInstall?.(projectId);
        const requestedDraftLooks = { ...draftLooks };
        const requestedBoard = board;
        const requestedController = standaloneController;
        const snapshot = serializeProject();
        const { nextLook, nextBoard, nextController, prepared } = preparePatternSave(requestedRevision);
        const nextPackage = prepared.runtimePackage;
        // Saving a pattern is authoritative project installation. The
        // test-strip override is reserved for explicit previews only.
        packageForCard = runtimePackageForCardOperation(nextPackage, { operation: 'save' });
        setHandoffUrl('');
        setStatusKind('');
        setStatus('');
        prepareCardStoragePayload(packageForCard, { maxBytes: connectedCardConfigLimitBytes() });
        if (!stillOurs()) return reportStoppedSave(byItself);
        const safety = await checkCardLayoutWriteSafety(packageForCard, 'saving', true);
        if (!safety.ok) return;
        if (currentPatternInstallAccess() !== 'ready') {
          blockPatternCardEffect(currentPatternInstallAccess());
          return;
        }
        // A quiet card (its Wi-Fi re-associating) is asked again before
        // Studio says anything; the button keeps saying "Checking card…".
        let checkingShown = false;
        const keepChecking = () => { checkingShown = true; setStatusKind('info'); setStatus('Checking card…'); };
        const editCurrent = () => quietEdit && currentQuietEdit.current === quietEdit && isProjectLifecycleMarkerCurrent(quietEdit);
        const superseded = () => {
          finishCardAction(saveAction, 'cancelled', { code: 'superseded' });
          if (checkingShown) setStatus(message => message === 'Checking card…' ? '' : message);
        };
        const before = await withCardReadRetry(
          () => readCardProjectEvidence({ host: safety.host || cardHost, transport: cardLink?.transport, timeoutMs: CARD_READ_RETRY.timeoutMs }),
          { onRetry: keepChecking },
        );
        if (!matchesCurrentCardProjectEvidence(before) && !matchesSameProjectCardEvidence(before)) {
          blockPatternCardEffect('project');
          return;
        }
        const seenRecord = structurallyInstalledRecord(projectLifecycle, studioFingerprintsForCard(serializeProject()))
          || currentInstallation(projectLifecycle) || projectLifecycle?.installation;
        if (!saveAnywayRef.current && cardChangedSinceSeen(seenRecord, before)) {
          setStaleCardConflict(true);
          return;
        }
        saveAnywayRef.current = false;
        const [cardStatus, wiringStatus] = await withCardReadRetry(() => Promise.all([
          readCardStatusEnvelope({ host: safety.host || cardHost, transport: cardLink?.transport, timeoutMs: CARD_READ_RETRY.timeoutMs }),
          getCardWiringStatus({ host: safety.host || cardHost, transport: cardLink?.transport, timeoutMs: CARD_READ_RETRY.timeoutMs }),
        ]), { onRetry: keepChecking });
        assertCardDeploymentPreflightIdentity(before, cardStatus);
        if (byItself && !stillHoldsDesign(cardLink, projectLifecycle.installation, projectId, before, cardStatus)) {
          finishCardAction(saveAction, 'blocked', { code: 'not-ready', saveReason: 'copy-unverified' });
          return;
        }
        if ((wiringStatus.cardId && wiringStatus.cardId !== before.cardId)
          || (wiringStatus.buildId && wiringStatus.buildId !== before.buildId)) {
          throw new Error('The card changed during the wiring check. Nothing was sent.');
        }
        const wiringNeedsTest = cardConfigRequiresWiringTest(
          { ...cardStatus, outputs: wiringStatus.outputs }, packageForCard,
        );
        if (wiringStatus.hasCandidate || wiringNeedsTest) {
          // A store nobody pressed never takes the owner to another page.
          if (byItself) {
            finishCardAction(saveAction, 'blocked', { code: 'not-ready', saveReason: 'wiring-check' });
            // A retry of this same edit must not repeat the notice or open the test.
            const shown = quietWiringNotice.current;
            if (editCurrent() && stillOurs() && cardReadingRef.current?.cardId === before.cardId
              && (shown?.edit !== quietEdit || shown.cardId !== before.cardId)) {
              quietWiringNotice.current = { edit: quietEdit, cardId: before.cardId };
              setStatusKind('info');
              setStatus('Not saved to the card. Use the save button to review the wiring and start a light test.');
            }
            return;
          }
          // The Card status installer owns staging, activation, the timed real-
          // light test, and confirmation. Patterns has no authority to confirm
          // a changed physical section layout or re-post an existing candidate.
          setStatusKind('info');
          setStatus(wiringStatus.hasCandidate
            ? 'A wiring change is waiting for its light test. Opening it now.'
            : cardSaveLightTestSentence({
              reason: 'layout-mismatch',
              rewireReasons: cardRewire({ ...cardStatus, outputs: wiringStatus.outputs }, packageForCard, cardStatus.capabilities).reasons,
            }));
          window.location.hash = wiringStatus.hasCandidate
            ? '#screen=card&section=setup&task=install-project&next=patterns&resume=candidate'
            : '#screen=card&section=setup&task=install-project&next=patterns';
          return;
        }
        // The card may still be ours but the user has moved to another comp.
        if (byItself && !editCurrent()) return superseded();
        // The selected tab can change during the last wiring/status read.
        if (!stillOurs() || (cardReadingRef.current?.cardId && cardReadingRef.current.cardId !== before.cardId)) {
          return reportStoppedSave(byItself);
        }
        const exactPrepared = { ...prepared, cardId: before.cardId };
        // A save whose reply is lost (reload, closed tab, card back after the
        // restart wait) must still be recognised once the card holds it. Note
        // exactly what is being sent; the note becomes the project only when
        // the card is read holding this fingerprint, and a refusal clears it,
        // so a rejected save still leaves the pick a draft.
        // Interruption tests D1/D2, todo/plans/practice-card-interruptions.md.
        const receipt = {
          projectId,
          attemptId: newSaveAttemptId(),
          generation: requestedGeneration,
          cardId: before.cardId,
          projectRevision: exactPrepared.config.projectRevision,
          projectFingerprint: exactPrepared.config.projectFingerprint,
          draftFingerprint: pendingDraftFingerprint(requestedBoard, requestedController, requestedDraftLooks),
        };
        pendingSaveRef.current = { ...receipt, reading: cardReadingRef.current };
        installIntent.save = { receipt, link: cardLink, before: cardStatus, drafts: draftLooks };
        if (writePendingCardSave(receipt)) pending = receipt;
        dispatchCardSave({ type: 'start', revision: requestedRevision });
        noteCardAction(saveAction, 'storing', { cardId: before.cardId, projectId, revision: receipt.projectRevision });
        if (checkingShown) { setStatusKind(''); setStatus(''); }
        let response;
        let editChanged = false;
        try {
          response = await pushConfigToCard(packageForCard, {
            host: safety.host || cardHost,
            transport: cardLink?.transport,
            canApply: byItself ? evidence => {
              if (!stillOurs() || !stillHoldsDesign(cardLink, projectLifecycle.installation, projectId, evidence)) return false;
              editChanged = !editCurrent();
              return !editChanged;
            } : undefined,
            timeoutMs: 6000,
            reboot: 'if-needed',
            allowLayoutChange: undefined,
            allowProjectChange: undefined,
            replaceLooks,
            lookEdit: { playlist: requestedController?.playlist, projectId, generation: requestedGeneration, revision: requestedRevision,
              selection: quietEdit, isCurrent: () => stillOurs() && editCurrent() },
          });
        } catch (pushError) {
          // The sender also reads before dispatch. Only retire our own
          // unsent receipt. A lost reply still needs normal verification.
          if (editChanged && pushError?.delivery === 'not-sent' && pushError.reason === 'project-changed') {
            if (pending) clearPendingCardSave({ pending });
            if (pendingSaveRef.current?.attemptId === receipt.attemptId) pendingSaveRef.current = null;
            dispatchCardSave({ type: 'reset' });
            return superseded();
          }
          // The write went out and no answer came back. A real card restarts
          // the moment it stores a save, so a lost reply is usually a save
          // that landed. Read the card back before saying anything.
          const replyLost = ['offline', 'timeout', 'bridge-timeout'].includes(pushError?.reason);
          if (!replyLost || pushError?.delivery === 'not-sent' || pushError?.delivery === 'rejected') throw pushError;
          response = { ok: true, rebooting: true, replyLost: true };
        }
        if (response?.state === 'staged') {
          if (pending) clearPendingCardSave({ pending });
          if (byItself) return;
          setStatusKind('info');
          setStatus('The card kept this change for its light test. Opening it now.');
          window.location.hash = '#screen=card&section=setup&task=install-project&next=patterns&resume=candidate';
          return;
        }
        if (response?.rebooting) {
          noteCardAction(saveAction, 'waiting', { cardId: before.cardId, bootId: before.bootId,
            ...(response.replyLost ? { code: 'no-reply' } : {}) });
          // Every accepted save restarts the card; it is quiet for about 14 s.
          noteCardRestartPlanned({ waitMs: CARD_RESTART_WAIT_MS });
          restartPlanned = true;
          if (!response.replyLost && cardLink?.transport === 'direct' && before.bootId && !cardBlackedOut) {
            restartingSave.current = {
              cardId: before.cardId, bootId: before.bootId, firmwareVersion: before.firmwareVersion, buildId: before.buildId,
              host: safety.host || cardHost, picker: readPersistedCardIdentity()?.pickerSelectionId || '',
              disconnect: cardLink.disconnectGeneration, projectId, generation: requestedGeneration,
              projectRevision: exactPrepared.config.projectRevision, projectFingerprint: exactPrepared.config.projectFingerprint,
              savedPattern: exactPrepared.config.startupPatternId || nextLook.patternId,
            };
          }
          setSaveRestarting(true);
          setStatusKind('info');
          setStatus(SAVE_RESTART_NOTICE);
        }
        const postWriteWiring = response?.rebooting
          ? null
          : await getCardWiringStatus({ host: safety.host || cardHost, transport: cardLink?.transport }).catch(() => null);
        if (postWriteWiring?.hasCandidate) {
          // Some card builds acknowledge /api/config before the candidate is
          // exposed in that reply. The Card status flow can resume the exact
          // candidate; never re-post this installation from Patterns.
          if (pending) clearPendingCardSave({ pending });
          if (byItself) return;
          window.location.hash = '#screen=card&section=setup&task=install-project&next=patterns&resume=candidate';
          return;
        }
        let evidence;
        const verification = await waitForCardDeploymentVerification(exactPrepared, {
          readEvidence: async () => {
            evidence = await readCardProjectEvidence({ host: safety.host || cardHost, transport: cardLink?.transport });
            return evidence;
          },
          ...(response?.rebooting ? {
            restartWaitMs: CARD_RESTART_WAIT_MS,
            restartFromBootId: before.bootId || '',
            intervalMs: 800,
          } : {}),
        });
        if (evidence?.projectId && sanitizeProjectId(evidence.projectId) !== sanitizeProjectId(projectId)) {
          throw Object.assign(new Error('The card reported a different project after saving. Check the card before trying again.'),
            { reason: 'project-mismatch' });
        }
        setSaveRestarting(false);
        // The restart is verified. Leave any newer warning in place.
        setStatus(message => message === SAVE_RESTART_NOTICE ? '' : message);
        if (pending && !clearPendingCardSave({ pending })) {
          finishCardAction(saveAction, 'cancelled', { code: 'superseded' });
          dispatchCardSave({ type: 'reset' });
          return;
        }
        const layoutReport = storedByCard(saveAction, verification.cardId, exactPrepared.config, evidence?.bootId);
        dispatchCardSave({ type: 'confirm' });
        setSavingLayoutCopy(true);
        const sameBoard = JSON.stringify(latestBoardRef.current) === JSON.stringify(requestedBoard);
        const sameController = JSON.stringify(latestControllerRef.current) === JSON.stringify(requestedController);
        const commitBoard = sameBoard && JSON.stringify(requestedBoard) !== JSON.stringify(nextBoard);
        const commitController = sameController && JSON.stringify(requestedController) !== JSON.stringify(nextController);
        if (commitBoard || commitController) {
          commitProjectStateWithoutEdit(() => {
            if (commitBoard) setPatchBoard(nextBoard);
            if (commitController) setStandaloneController(nextController);
          });
        }
        setDraftLooks(currentDrafts => Object.fromEntries(
          Object.entries(currentDrafts).filter(([targetId, currentLook]) => (
            !Object.prototype.hasOwnProperty.call(requestedDraftLooks, targetId)
            || JSON.stringify(currentLook) !== JSON.stringify(requestedDraftLooks[targetId])
          )),
        ));
        const installed = markProjectInstalled({
          revision: requestedRevision,
          generation: requestedGeneration,
          cardId: verification.cardId,
          projectRevision: exactPrepared.config.projectRevision,
          projectFingerprint: exactPrepared.config.projectFingerprint,
        });
        if ((commitBoard || commitController) && sameBoard && sameController && editCurrent()) {
          rememberPlayback?.(installed);
        }
        markCardLookConfirmed({
          ...nextLook,
          zone: selectedTarget?.kind === 'section' ? selectedTarget.zoneId || selectedTarget.id : '',
          syncZones: selectedTarget?.kind !== 'section',
        });
        // A live save already started the verified look. Replaying the editor
        // selection here can replace a combined startup look with one section.
        if (!response.rebooting && response.liveLookSaved !== true) {
          const zone = selectedTarget?.kind === 'section' ? selectedTarget.zoneId || selectedTarget.id : '';
          if (currentPatternCardAccess() === 'ready' && stillOurs()) {
            await pushLivePreviewToCard(
              { ...nextLook, zone, syncZones: selectedTarget?.kind !== 'section' },
              { host: safety.host || cardHost, preferBridge: cardLink?.transport === 'bridge', timeoutMs: 2200, ...(zone ? { expectedZoneRanges: selectedTarget.ranges || [] } : {}) },
            ).catch(() => null);
          }
        }
        // "Finished, so nothing to report" is only true if nothing happened
        // while we were working. Losing the project authorization mid-save
        // raises "Open Card and verify that this exact Studio project is
        // still installed before sending lights", and this clear used to wipe
        // it about 12ms after it appeared — leaving the owner with no warning
        // at all and a card that may no longer hold their project. A finished
        // save may report its own success; it may not erase someone else's
        // warning.
        // A new browser opens the card's layout copy. Keep it in sync with
        // the exact draft just verified, even if another edit is in progress.
        const backup = await saveCardBackupAfterInstall({
          layoutCheck: layoutReport?.check,
          host: safety.host || cardHost, prepared: exactPrepared, previousStatus: cardStatus, session: cloudSession,
          verifiedBootId: response.rebooting ? evidence?.bootId : undefined,
          sameBootSave: response.rebooting ? null : {
            link: cardLink, evidence,
            current: () => installIntentRef.current === installIntent && !cardSwitchPending() && previewEditor.current?.active,
          },
          project: {
            ...snapshot,
            layout: { ...snapshot.layout, patchBoard: nextBoard },
            devices: { ...snapshot.devices, standaloneController: nextController },
          },
        }).catch(() => ({ ok: false, reason: 'failed' }));
        layoutReport?.finish(backup);
        setSavedDraft({ id: projectId, generation: requestedGeneration, revision: requestedRevision });
        const plan = restartingSave.current;
        if (plan && evidence?.bootId && evidence.bootId !== plan.bootId) {
          setRestartPick(pick => pick?.plan === plan ? { ...pick, verifiedBoot: evidence.bootId } : null);
        }
        if (projectAuthorizationRef.current === authorizationAtSave && !backup.ok) {
          if (backup.reason === 'too-big') setStatus(LAYOUT_BACKUP_TOO_BIG_SENTENCE);
          else if (!['touch-required', 'missing-evidence', 'card-changed', 'project-changed'].includes(backup.reason)) {
            setStatusKind('info');
            setStatus('The lights are updated. The offline layout copy was not refreshed.');
          }
        }
      } catch (error) {
        finishCardAction(saveAction, 'failed', { code: 'unconfirmed' });
        dispatchCardSave({ type: 'fail', error: error?.message });
        // Even a 503 can leave the negotiated look on the card. Keep the
        // pending receipt for an independent check of this exact draft.
        if (error?.reason === 'live-look-unconfirmed') {
          setStatusKind('err');
          setStatus(error.message);
          return;
        }
        // The card answered and said no, or nothing was sent: the save did not
        // land, so there is nothing to recognise later.
        if (Number(error?.status) >= 400 || error?.delivery === 'not-sent' || error?.delivery === 'rejected'
          || ['layout-mismatch', 'project-mismatch', 'config-too-large', 'save-not-applied', 'mixed-content'].includes(error?.reason)) {
          if (pending) clearPendingCardSave({ pending });
        }
        if (error?.reason === 'looks-would-drop') {
          setLookLoss(error.droppedLooks || null);
          setStatusKind('err');
          setStatus(error.message);
          return;
        }
        if (error?.reason === 'restart-timeout' || error?.reason === 'looks-unreadable') {
          setStatusKind('err');
          setStatus(error.message);
          return;
        }
        if (error?.reason === 'mixed-content') {
          offerCardHandoff(packageForCard, 'Saved in Studio. The browser blocked direct local-card access, so open the card installer to finish saving it on the card.');
        } else if (['layout-mismatch', 'project-mismatch', 'config-too-large', 'warm-fade-unsupported'].includes(error?.reason)) {
          setStatusKind('err');
          setStatus(error.message);
        } else if (Number(error?.status) >= 400) {
          // The card WAS reached — it answered, and said no. Reporting that as
          // "could not reach the card" is untrue, and the remedy it offered
          // (paste the setup on the card page) fails in exactly the same way,
          // so the owner is sent to do work that cannot succeed.
          setStatusKind('err');
          setStatus(error.message);
        } else if (cardGaveNoAnswer(error) || !error?.message) {
          setStatusKind('err');
          setStatus('Not saved to the card: it did not answer. Your work is kept in Studio. Check the card has power and is on this Wi-Fi, then try again.');
        } else {
          // The card answered, and what it said stopped the save (a different
          // project or boot than Studio adopted, an identity change). Say that,
          // not "it did not answer" (F-D3, todo/plans/false-failures.md).
          setStatusKind('err');
          setStatus(`Not saved to the card: ${String(error.message).replace(/^Stopped before saving:\s*/i, '')}`);
        }
      } finally {
        if (restartPlanned) {
          restartingSave.current = null;
          setRestartPick(pick => pick?.verifiedBoot ? pick : null);
          noteCardRestartSettled();
          setSaveRestarting(false);
        }
        if (installIntentRef.current === installIntent) installIntentRef.current = null;
      }
    };

    const saveReceipt = (controller, message, { clearDraftIds = [activeLookId, controller.activeLookId || ''], resetActiveDraft = true } = {}) => ({
      projectId,
      lookId: controller.activeLookId || '',
      clearDraftIds: [...new Set(clearDraftIds)],
      resetActiveDraft,
      expectedLooks: normalizeSavedLooks(controller.looks),
      expectedPlaylist: normalizeCardPlaylist(controller.playlist, { savedLooks: normalizeSavedLooks(controller.looks), sequenceAssets: controller.sequenceAssets, allowEmpty: true }),
      message,
    });
    const saveLook = (saveAsNew = false, addToPlaylist = false) => {
      try {
        if (savedLookReview?.needsReview || pendingLookSave) return;
        const label = mixName.trim() || (saveAsNew ? suggestProjectStackName(savedLooks) : editingSavedLook?.label || suggestProjectStackName(savedLooks));
        const { nextController: savedController, nextBoard } = buildCurrentHardwareState({ saveNamedLook: true, label, uniqueLookId: saveAsNew });
        const savedId = savedController.activeLookId;
        let nextController = savedController;
        let additionError = '';
        if (addToPlaylist) {
          try { nextController = addProjectStacksToPlaylist(savedController, [savedId], { playlistEntryLimit: connectedCardTableLimits().playlistEntries }); }
          catch (error) { additionError = error.message || 'Could not add the stack to the timeline.'; }
        }
        setPatchBoard(nextBoard);
        setStandaloneController(nextController);
        setFailedLookSave(null);
        setMixName(label);
        setLookSaveState('Saving…');
        setPendingLookSave(saveReceipt(nextController, additionError ? `Saved in project: ${projectName || 'this project'}. ${additionError}` : addToPlaylist ? `Saved in project: ${projectName || 'this project'} and added to timeline.` : `Saved in project: ${projectName || 'this project'}.`));
        setLibraryTab('stacks');
        setExpandedStackId(savedId);
        setNewStackResumeMessage('');
        setDeletedLook(null);
        setStatusKind('');
        setStatus('');
      } catch (error) {
        setLookSaveState(error.message || 'Could not save this look.');
        setStatusKind('err');
        setStatus(error.message || 'Could not save this look.');
      }
    };
    const savePreset = () => editingLabAuthored ? openLookInLab() : saveLook();
    const renameLook = (savedLook = editingSavedLook, nextLabel = mixName) => {
      if (!savedLook || !nextLabel.trim()) return;
      const label = nextLabel.trim();
      const next = renameProjectStack(standaloneController, savedLook.id, label);
      setStandaloneController(next);
      if (savedLook.id === activeLookId) setMixName(label);
      setRenamingStackId('');
      setPendingLookSave(saveReceipt(next, `Saved in project: ${projectName || 'this project'}.`, { clearDraftIds: [], resetActiveDraft: false }));
      setLookSaveState('Saving…');
    };
    const rememberRemoval = (after, removedIds) => noteLooksRemovedByOwner({
      before: standaloneController.playlist, after, removedIds, projectId, lifecycle: projectLifecycle,
      readLifecycle: readProjectLifecycle, readLink: getCardLinkState,
    });
    const deleteLook = (savedLook = editingSavedLook) => {
      if (!savedLook) return;
      const next = deleteSavedLookFromController(standaloneController, savedLook.id);
      const wasActive = savedLook.id === activeLookId;
      if (!setStandaloneController(next)?.ok) {
        setLookSaveState('Could not delete this look. Check the project and try again.');
        return;
      }
      rememberRemoval(next.playlist, derivePlaylistLookIds(playlist.filter(item => item.type === 'combo' && item.lookId === savedLook.id)));
      setDeletedLook({
        projectId, previous: lookDeletionState(standaloneController), next: lookDeletionState(next),
        label: savedLook.label, wasActive,
      });
      if (wasActive) { setDraftLooks({}); setMixName(''); }
      setPendingLookSave({ ...saveReceipt(next, `Deleted from ${projectName || 'this project'}.`, { clearDraftIds: [savedLook.id], resetActiveDraft: wasActive }),
        removedPlaylist: next.playlist });
      setLookSaveState('Saving…');
    };
    const undoDeleteLook = () => {
      if (!deletedLook || deletedLook.projectId !== projectId) return;
      if (JSON.stringify(lookDeletionState(standaloneController)) !== JSON.stringify(deletedLook.next)) {
        setLookSaveState('The looks or timeline changed after deletion. Undo is unavailable to protect your newer edits.');
        return;
      }
      const { patternCycleIds, ...previous } = deletedLook.previous;
      const restored = {
        ...standaloneController,
        ...previous,
        controls: {
          ...standaloneController.controls,
          encoder: { ...standaloneController.controls?.encoder, patternCycleIds },
        },
      };
      if (!setStandaloneController(restored)?.ok) {
        setLookSaveState('Could not restore this look. Check the project and try again.');
        return;
      }
      clearLooksRemovedByOwner(standaloneController.playlist);
      if (deletedLook.wasActive) setMixName(deletedLook.label);
      setDeletedLook(null);
      setPendingLookSave(saveReceipt(restored, `Restored in ${projectName || 'this project'}.`, { clearDraftIds: [], resetActiveDraft: false }));
      setLookSaveState('Saving…');
    };
    const duplicateStack = (savedLook) => {
      try {
        const next = duplicateProjectStack(standaloneController, savedLook.id);
        setStandaloneController(next);
        setExpandedStackId(next.activeLookId);
        setPatchBoard(applySavedLookWithSides({ patchBoard: board, strips, savedLook: next.looks.find(item => item.id === next.activeLookId), symmetry: layoutSymmetry }));
        setLookSaveState('Saving…');
        setPendingLookSave(saveReceipt(next, `Duplicated in ${projectName || 'this project'}.`, { clearDraftIds: [next.activeLookId], resetActiveDraft: false }));
      } catch (error) { setLookSaveState(error.message || 'Could not duplicate stack.'); }
    };
    const revertStackChanges = () => {
      clearProjectStackDraft(projectId, activeLookId);
      setDraftLooks({});
      setMixName(editingSavedLook?.label || '');
      setCopyUndo(null);
      setLookSaveState(editingSavedLook ? 'Reverted to saved stack.' : 'Draft cleared.');
    };
    const updateSavedStackSections = (savedLook, targets, source, focusAfterUpdate) => {
      if (pendingLookSave || !getProjectStackReview(savedLook, targets).needsReview) return;
      const sectionFix = { lookId: savedLook.id, source };
      try {
        const repaired = repairProjectStack(savedLook, targets);
        const updateWorkingLook = repaired.id === activeLookId && !editingProjectOnly;
        const nextBoard = updateWorkingLook
          ? applySavedLookWithSides({ patchBoard: board, strips, savedLook: repaired, symmetry: layoutSymmetry })
          : null;
        const nextController = {
          ...standaloneController,
          looks: standaloneController.looks.map(item => item.id === repaired.id ? repaired : item),
          ...(updateWorkingLook ? { defaultLook: repaired.defaultLook } : {}),
        };
        if (!setStandaloneController(nextController)?.ok) throw new Error('Could not update sections. Check the project and try again.');
        if (nextBoard) setPatchBoard(nextBoard);
        // Updating the saved section map must leave working assignments and the
        // draft name intact, including any work on another active look.
        setFailedLookSave(null);
        setSectionFixFeedback({ ...sectionFix, projectId, message: 'Saving…' });
        setPendingLookSave({
          ...saveReceipt(nextController, `Sections updated for ${savedLook.label}.`, { clearDraftIds: [], resetActiveDraft: false }),
          sectionFix,
        });
        requestAnimationFrame(() => focusAfterUpdate?.());
      } catch (error) {
        setSectionFixFeedback({ ...sectionFix, projectId, message: error.message });
      }
    };
    const sectionFixResult = (source, lookId) => {
      if (sectionFixFeedback?.projectId !== projectId || sectionFixFeedback.source !== source
        || (lookId && sectionFixFeedback.lookId !== lookId)) return null;
      const canRetry = failedLookSave?.projectId === projectId
        && failedLookSave.sectionFix?.lookId === sectionFixFeedback.lookId;
      return <div className="project-stack-fix-result">
        <span>{sectionFixFeedback.message}</span>
        {canRetry ? <button type="button" className="btn" onClick={() => {
          setSectionFixFeedback({ ...sectionFixFeedback, message: 'Retrying…' });
          setPendingLookSave(failedLookSave);
        }}>Retry project save</button>
          : !pendingLookSave && <button type="button" className="wordlink" onClick={() => setSectionFixFeedback(null)}>Dismiss</button>}
      </div>;
    };
    const renderSectionFix = (savedLook, { source, testId, showName, quiet, focusAfterUpdate } = {}) => {
      const targets = targetsForSavedLook(savedLook);
      const review = getProjectStackReview(savedLook, targets);
      if (!review.needsReview) return null;
      const defaultLook = savedLook.defaultLook;
      const defaultPatternName = ['off', 'blackout'].includes(defaultLook.patternId) || defaultLook.brightness === 0
        ? 'Off' : patternNameFor(defaultLook.patternId) || 'the look default';
      return <StackSectionFix key={savedLook.id} savedLook={savedLook} targets={targets} review={review} showName={showName} quiet={quiet} testId={testId} defaultPatternName={defaultPatternName}
        disabled={Boolean(pendingLookSave)} onUpdate={event => {
          const returnFocus = focusAfterUpdate?.(event.currentTarget);
          updateSavedStackSections(savedLook, targets, source, returnFocus);
        }} />;
    };
    const copySettingsToSections = () => {
      if (selectedTarget?.kind !== 'section' || !copyDestinations.length) return;
      const shared = normalizeSectionVisualLook(look);
      setCopyUndo(draftLooks);
      setDraftLooks(previous => ({ ...previous, ...Object.fromEntries(copyDestinations.map(id => [id, { ...shared }])) }));
      setCopyToSectionsOpen(false);
      setCopyDestinations([]);
      setLookSaveState('Copied to selected sections. Save the look in this project to keep these changes.');
    };
    // The selected section's group, when it belongs to a divided strip.
    const selectedGroup = selectedTarget?.kind === 'section'
      ? sectionGroups.find(group => group.kind === 'family' && group.rows.length > 1 && group.rows.some(row => row.id === selectedTarget.id)) || null
      : null;
    // Same write as "Copy settings to sections" with the group's other
    // sections as the destinations, so it shares that action's undo.
    const useLookOnGroup = () => {
      if (!selectedGroup || selectedTarget?.kind !== 'section') return;
      const shared = normalizeSectionVisualLook(look);
      const destinations = selectedGroup.rows.map(row => row.id).filter(id => id !== selectedTarget.id);
      setCopyUndo(draftLooks);
      setDraftLooks(previous => ({ ...previous, ...Object.fromEntries(destinations.map(id => [id, { ...shared }])) }));
      setLookSaveState(`Copied to the rest of ${selectedGroup.label}. Save the look in this project to keep these changes.`);
    };
    // One section takes its settings from a saved look; every other section
    // keeps what it has. It edits the open look's working copy exactly as a
    // pattern tap does, so nothing is saved until the owner saves the look.
    const canUseSavedLookOnSection = saved => selectedTarget?.kind === 'section' && !handoffInvalid
      && !editingColorJourney && !saved.projectOnly && !(saved.patternLabRecipe?.layers?.length > 0);
    const useSavedLookOnSection = (saved) => {
      if (!canUseSavedLookOnSection(saved)) return;
      const target = selectedTarget;
      const source = findSavedSectionLook(saved, target) || saved.defaultLook;
      if (!source) return;
      // Same send path as a pattern tap: previews in Studio when no card is
      // ready, instead of raising a refused-tap notice.
      const applied = updatePreviewLook(normalizeSectionVisualLook(source), { push: false, target });
      if (applied) scheduleBrowseLivePreview(applied, target);
      if (applied) setLookSaveState(`${targetLabel(target)} now uses its part of ${saved.label}. The other sections kept theirs.`);
    };
    const openLookInLab = () => {
      if (editingProjectOnly) {
        const result = writePatternLabEditHandoff(projectId, editingSavedLook);
        if (!result.ok) { setLookSaveState(result.error); return; }
        window.location.hash = '#screen=pattern-lab';
        return;
      }
      const { nextController, nextTargets } = buildCurrentHardwareState();
      const value = {
        ...(editingSavedLook || {}),
        id: editingSavedLook?.id || '',
        label: mixName.trim() || editingSavedLook?.label || sel.label,
        defaultLook: nextController.defaultLook,
        selectedTargetId,
        sectionLooks: Object.fromEntries(nextTargets.filter(target => target.kind === 'section').map(target => [target.id, target.look])),
      };
      const result = writePatternLabEditHandoff(projectId, value);
      if (!result.ok) { setLookSaveState(result.error); return; }
      window.location.hash = '#screen=pattern-lab';
    };

    const writePlaylist = (nextItems) => {
      const normalized = patternPickerPlaylist(nextItems, pickerOptions);
      const edited = updateController({
        playlist: normalized,
        controls: { encoder: { patternCycleIds: derivePlaylistLookIds(normalized) } },
      });
      if (!edited?.ok) return;
      const kept = new Set(derivePlaylistLookIds(nextItems));
      rememberRemoval(normalized, derivePlaylistLookIds(playlist).filter(id => !kept.has(id)));
      setStatusKind('');
      setStatus('');
    };

    const setPatternInPlaylist = (patternId, enabled) => {
      const next = enabled
        ? playlistContainsPattern(playlist, patternId)
          ? playlist
          : [...playlist, makePatternPlaylistItem(patternId)].filter(Boolean)
        : playlist.filter(item => !(item.type === 'pattern' && item.patternId === patternId));
      writePlaylist(next);
    };

    const setSavedLookInPlaylist = (savedLook, enabled) => {
      const next = enabled
        ? playlistContainsCombo(playlist, savedLook.id)
          ? playlist
          : [...playlist, makeComboPlaylistItem(savedLook)].filter(Boolean)
        : playlist.filter(item => !(item.type === 'combo' && item.lookId === savedLook.id));
      writePlaylist(next);
    };

    // Toggle playlist membership for any browse card (pattern or saved mix).
    const togglePl = (patternCard, e) => {
      e.stopPropagation();
      if (!patternCard.mix) {
        setPatternInPlaylist(patternCard.id, !playlistContainsPattern(playlist, patternCard.id));
        return;
      }
      // saved mix card: id is the adapted look id; find the real saved look.
      const realLook = findSavedLook(patternCard.id);
      if (realLook?.projectOnly) return;
      if (realLook) setSavedLookInPlaylist(realLook, !playlistContainsCombo(playlist, realLook.id));
    };
    const inPlaylist = (patternCard) => {
      if (!patternCard.mix) return playlistContainsPattern(playlist, patternCard.id);
      const realLook = findSavedLook(patternCard.id);
      return realLook ? playlistContainsCombo(playlist, realLook.id) : false;
    };

    // A tile fits a comp cell when it is a plain library pattern: a swatch. Colour
    // journeys, Lab recipes and saved mixes bake to recordings or whole looks.
    const tileFitsCell = p => !p.mix && !p.projectOnly && REAL_PATTERN_BY_ID.has(p.id) && Boolean(swatchOf(arrangements, p.id));
    const newLookButton = () => (
      <button type="button" className="pl-icon-btn project-stack-new" data-testid="stack-new" aria-label={canResumeNewDraft ? 'Resume new draft' : '+ New look'}
              title={canResumeNewDraft ? 'Resume new draft' : 'New look'} onClick={startNewStack}>{PLUS_ICON}<span className="sr-only">{canResumeNewDraft ? 'Resume new draft' : '+ New look'}</span></button>
    );
    const openingStarter = link => cardPickupKey({
      project: currentProject, projectLifecycle, connected: link.state === 'connected-direct',
      readiness: link.readiness, cardId: link.card?.id,
    });
    // The paired card, at the address it answers on when none is remembered yet.
    const pairedAt = link => {
      const paired = readPersistedCardIdentity();
      return paired?.id ? { ...paired, address: paired.address || link?.host || '' } : paired;
    };
    // Select a browse card: pattern -> preview; saved mix -> apply look.
    const selectCard = (p, { preview = true, target = selectedTarget, trustedTile = false } = {}) => {
      if (handoffInvalid) return;
      cancelRestartPick();
      if (preview && !p.mix && REAL_PATTERN_BY_ID.has(p.id) && !saveRestarting && !editingSavedLook
        && active && !document.hidden && !comp && target?.id === ALL_SECTIONS_TARGET_ID) {
        const link = getCardLinkState();
        const live = link.readiness;
        const paired = pairedAt(link);
        if (trustedTile && untouchedStarter && !cardBlackedOut && !layersMode && !lightsHeld() && !cardSwitchPending()
          && restoringCardConnection && !isCardTransportConnected(link) && paired?.id && paired.address) {
          // This workspace must stay pristine until the project pickup can
          // run. Keep only the latest choice, never the starter's settings.
          invalidatePendingPreview();
          setPatternCardGate('');
          setRestartPick({
            restoring: true, starter: true, trustedTile, look: { patternId: p.id }, beforeLook: look,
            targetId: target.id, ranges: target.ranges, epoch: restartPickEpoch.current, time: Date.now(),
            plan: { cardId: paired.id, picker: paired.pickerSelectionId || '', disconnect: link.disconnectGeneration,
              priorBoot: link.state === 'reconnecting' ? link.validatedBootId : '',
              projectId, generation: projectLifecycle.generation },
          });
          return;
        }
        const darkAtPress = trustedTile && cardLink?.readiness?.currentPatternId === 'blackout'
          && live?.currentPatternId === 'blackout' && Boolean(firstRunLookKey(link))
          && firstRunLookKey(cardLink) === firstRunLookKey(link);
        if ((!cardBlackedOut || darkAtPress) && paired?.id && openingStarter(link) && live.projectId !== projectId && live.cardId === paired.id
          && link.host === paired.address && link.validatedBootId === live.bootId) {
          invalidatePendingPreview();
          setPatternCardGate('');
          setRestartPick({
            pickup: true, look: { patternId: p.id }, targetId: target.id, epoch: restartPickEpoch.current,
            time: Date.now(), plan: {
              starterId: projectId, generation: projectLifecycle.generation, host: link.host, darkAtPress,
              cardId: paired.id, picker: paired.pickerSelectionId || '', priorBoot: live.bootId,
              disconnect: link.disconnectGeneration, projectId: live.projectId,
              projectRevision: live.projectRevision, projectFingerprint: live.projectFingerprint,
            },
          });
          return;
        }
      }
      if (p.mix) {
        const realLook = findSavedLook(p.id);
        if (realLook) {
          if (realLook.projectOnly) {
            setStandaloneController(prev => ({
              ...(prev || {}),
              activeLookId: realLook.id,
              looks: savedLooks,
            }));
            setDraftLooks({});
            setMixName(realLook.label);
            setLookSaveState('Studio only · kept in Patterns; open it in Lab to preview or edit.');
            setSelectedTargetId(ALL_SECTIONS_TARGET_ID);
            invalidatePendingPreview();
            return;
          }
          const nextBoard = applySavedLookWithSides({ patchBoard: board, strips, savedLook: realLook, symmetry: layoutSymmetry });
          setPatchBoard(nextBoard);
          setStandaloneController(prev => ({
            ...(prev || {}),
            defaultLook: realLook.defaultLook,
            activeLookId: realLook.id,
            looks: savedLooks,
          }));
          setDraftLooks({});
          setMixName(realLook.label);
          setLookSaveState('');
          setSelectedTargetId(ALL_SECTIONS_TARGET_ID);
          if (preview) scheduleBrowseLivePreview(normalizeSectionVisualLook(realLook.defaultLook), sectionTargets[0]);
        }
        return;
      }
      // Keeping a whole pattern changes the installed default and sections,
      // but preserves the named stack. Replaying that exact saved look must
      // not draft it against the older stack and schedule another restart.
      if (trustedTile && preview && active && !document.hidden && !switchingCard && !cardSwitchPending()
        && !comp && !layersMode && !previewNeedsLab && REAL_PATTERN_BY_ID.has(p.id)
        && target?.id === ALL_SECTIONS_TARGET_ID && pieceHasLook && pieceIsOurs
        && !storing && !savingLayoutCopy && !saveRestarting && !holdPreviewSave && !appliedInPlace
        && !hasUnsavedLookChanges && !Object.keys(draftLooks).length
        && cardPlayingId === p.id && cardLink?.readiness?.currentPatternId === p.id
        && standaloneController?.defaultLook?.patternId === p.id && look.patternId === p.id
        && JSON.stringify(uniformSectionLook) === savedGlobalLookKey) {
        scheduleBrowseLivePreview(look, target);
        return;
      }
      // A pattern choice edits the open stack's working copy. Keep its stable
      // identity until Update stack or Save as new is explicitly chosen.
      if (!editingSavedLook) setStandaloneController(previous => ({ ...(previous || {}), activeLookId: '' }));
      setActivePatternId(p.id);
      if (!editingSavedLook) setMixName('');
      setLookSaveState('');
      const nextLook = updatePreviewLook({ patternId: p.id }, { push: false, target });
      if (nextLook && preview && saveRestarting && restartingSave.current && REAL_PATTERN_BY_ID.has(p.id)
        && active && !document.hidden && !cardBlackedOut && !comp && target?.id) {
        invalidatePendingPreview();
        setPatternCardGate('');
        setStatus(prev => prev === SAVE_RESTART_NOTICE || prev === patternGateMessage('restarting') ? '' : prev);
        setRestartPick({ plan: restartingSave.current, look: nextLook, targetId: target.id,
          ranges: target.ranges, epoch: restartPickEpoch.current, time: Date.now() });
        return;
      }
      // A verified return may be about to replace the remembered address.
      // Keep only the latest unsent tap instead of probing the old address
      // independently and opening a card window during that check.
      if (nextLook && preview && restoringCardConnection && !isCardTransportConnected(cardLink)
        && REAL_PATTERN_BY_ID.has(p.id) && active && !document.hidden && !cardBlackedOut && !comp && target?.id) {
        const paired = readPersistedCardIdentity();
        if (paired?.id && paired.address) {
          const prior = controllerLink(paired.id)?.readiness;
          invalidatePendingPreview();
          setPatternCardGate('');
          setRestartPick({
            restoring: true,
            trustedTile: trustedRestoreTile({ trusted: trustedTile && !p.mix, whole: target.id === ALL_SECTIONS_TARGET_ID,
              savedLook: editingSavedLook, origin: currentProject?.origin, layersMode, saveRestarting, prior, projectId }),
            plan: {
              cardId: paired.id, picker: paired.pickerSelectionId || '', disconnect: cardLink.disconnectGeneration,
              priorBoot: prior?.bootId || (cardLink.state === 'reconnecting' ? cardLink.validatedBootId : ''),
              projectRevision: prior?.projectRevision, projectFingerprint: prior?.projectFingerprint,
              host: paired.address,
              projectId, generation: projectLifecycle.generation,
            },
            look: nextLook, targetId: target.id, ranges: target.ranges,
            epoch: restartPickEpoch.current, time: Date.now(),
          });
          return;
        }
      }
      scheduleBrowseLivePreview(nextLook, target);
    };
    useEffect(() => {
      if (!restartPick?.pickup) return;
      const link = getCardLinkState();
      const decision = previewAfterPickup(restartPick, {
        epoch: restartPickEpoch.current,
        link, paired: pairedAt(link), projectId, generation: projectLifecycle.generation,
        control: getCardController(restartPick.plan.cardId), installation: currentInstallation(projectLifecycle),
        edited: projectLifecycle.editedRevision !== 0,
        untouched: Boolean(openingStarter(link)), ready: currentPatternPreviewAccess() === 'ready',
        active: active && !document.hidden && (!cardBlackedOut || restartPick.plan.darkAtPress) && !comp && !lightsHeld()
          && !handoffInvalid && !cardSwitchPending() && selectedTarget?.id === restartPick.targetId,
      });
      // Apply the tile through the normal editor only after its real project
      // and targets exist. This also leaves the starter's draft untouched.
      if (decision === 'preview') selectCard({ id: restartPick.look.patternId });
      else if (decision === 'cancel') cancelRestartPick();
    }, [restartPick, cardLink, projectLifecycle, projectId, currentProject, active, cardBlackedOut, comp,
      handoffInvalid, selectedTarget, currentPatternPreviewAccess, cancelRestartPick]);
    // With no installed fingerprint the starter must stay untouched. Only
    // the tile press itself can ask for one built-in, whole-piece look.
    const starterEditor = useRef(null);
    starterEditor.current = placeScope && currentProject?.id === projectId && !handoffInvalid
      && !layersMode && !comp && !editingSavedLook && !hasUnsavedLookChanges && !selectedTargetHasDraft
      && !lightCheck && !saveRestarting && !savingLayoutCopy && !installPreparing && !cardSave.conflictsDisabled
      ? { project: currentProject, projectLifecycle, targetId: selectedTarget?.id } : null;
    const tryStarterPattern = p => {
      if (!starterEditor.current || p.mix || !REAL_PATTERN_BY_ID.has(p.id)) return false;
      const target = link => {
        const id = link?.card?.id;
        if (!starterEditor.current || !knownController(id) || currentPatternPreviewAccess() !== 'ready'
          || document.hidden || lightsHeld() || checkingFirstLights(id) || getLightsDirector().getFrontScreen() !== 'pattern') return '';
        return starterPatternKey({ ...starterEditor.current, link, paired: pairedAt(link), control: getCardController(id) }, p.id);
      };
      const key = target(cardLink);
      if (!key) return false;
      cancelRestartPick();
      invalidatePendingPreview();
      setPatternCardGate('');
      const epoch = restartPickEpoch.current;
      const current = () => epoch === restartPickEpoch.current && target(getCardLinkState()) === key;
      void playStarterPattern({ link: cardLink, patternId: p.id, current }).then(() => {
        if (!current()) return;
        setPlaceLook({ scope: placeScope, patternId: p.id, confirmedAt: performance.now(), before: getCardLinkState().readiness });
        setStatusKind('ok');
        setStatus(`Playing ${p.label} on the card.`);
      }).catch(error => {
        if (!current() || error?.reason === 'superseded') return;
        setStatusKind('err');
        setStatus(error?.message || 'The card did not confirm playback. Check the card and choose the pattern again.');
      });
      return true;
    };
    // A click on a tile fills every selected row of the open comp: the same write
    // as Layout's Swatches panel. Anything that cannot
    // be a swatch, or a project with no layers, keeps the whole-piece behaviour.
    const pickTile = (p, event, handoff = false) => {
      const trusted = event?.isTrusted === true;
      if (!p.mix && active && !document.hidden && !switchingCard && !cardSwitchPending() && canRetryPreviewTile({
        trusted, error: compPreviewError, id: p.id, selected: layersMode ? targetPatternId : selId,
        strips: visiblePatternPreviewSegments,
      })) {
        // Repair the picture only. Never edit the cell, resend a command
        // or claim a card just to restart a failed isolated renderer.
        setPreviewRetry(value => value + 1);
        return;
      }
      if (targetRow && tileFitsCell(p)) {
        const observe = previous => {
          compAction.current?.finish('cancelled', 'superseded');
          compAction.current = trusted ? beginCompAction(cardLink, projectId, p.id, previous, !pieceIsOurs && !pieceHasLook) : null;
        };
        const apply = current => playOnRows(current, compId, targetRefs, p.id);
        // Only a true no-op may audition the open comp. Bringing a covered
        // row forward or turning one back on is still a real edit.
        if (trusted && targetSwatchId === p.id
          && !columnLocked(openArrangement, openColumnId)
          && JSON.stringify(groupingsForProject(apply(arrangements), strips)) === JSON.stringify(groupingsForProject(arrangements, strips))) {
          observe(null);
          // A yielded editor already holds a provisional local grant. Only
          // this explicit repeat can start it without making a new edit.
          if (handoff) void claimEditor(placeCardId, projectId, 'pattern');
          else replayComp.current?.(event);
          return;
        }
        observe(visiblePatternPreviewSegments);
        updateArrangements(apply);
        return;
      }
      if (!trusted || !tryStarterPattern(p)) selectCard(p, { trustedTile: trusted });
    };

    const targetPlace = targetRefs.length === 1 && targetRefs[0] === layerRef(WHOLE_PIECE) ? 'the whole piece' : targetName;

    // The pattern in the large picture, and the one before or after it in the library.
    const playingId = layersMode ? targetPatternId : selId;
    // A pattern picked in the Find box plays like a click on its tile.
    const findPick = useRef(null);
    findPick.current = event => {
      const tile = active ? ALL.find(p => p.id === event.detail?.id) : null;
      if (!tile) return;
      event.detail.handled = true;
      pickTile(tile);
    };
    useEffect(() => {
      const picked = event => findPick.current(event);
      window.addEventListener(FIND_PATTERN_EVENT, picked);
      return () => window.removeEventListener(FIND_PATTERN_EVENT, picked);
    }, []);

    const stepPattern = by => {
      const at = filtered.findIndex(p => p.id === playingId);
      pickTile(filtered[at < 0 ? 0 : (at + by + filtered.length) % filtered.length]);
    };

    const canDropPattern = (event, target) => target?.kind === 'section'
      && !handoffInvalid && !editingColorJourney
      && event.dataTransfer.types.includes(PATTERN_DRAG_TYPE);

    const dropPatternOnSection = (event, target) => {
      setPatternDropTargetId('');
      const patternId = event.dataTransfer.getData(PATTERN_DRAG_TYPE);
      const pattern = customPatternById.get(patternId) || REAL_PATTERN_BY_ID.get(patternId);
      if (!pattern || pattern.mix) return;
      setBankOriginId('');
      bankOriginRef.current = null;
      selectTarget(target, { preview: false });
      selectCard(pattern, { target });
    };

    const copyConfig = async () => {
      setHandoffUrl('');
      try {
        if (!runtimePackage) throw runtimeBuild.error;
        await navigator.clipboard.writeText(cardStorageJson(runtimePackage));
        setStatusKind('ok');
        setStatus('Setup JSON copied. Paste it into the card page on the same WiFi.');
      } catch (error) {
        setStatusKind('err');
        setStatus(error?.reason === 'config-too-large'
          ? error.message
          : 'Clipboard was blocked. Download the setup JSON instead.');
      }
    };

    const downloadConfig = () => {
      try {
        if (!runtimePackage) throw runtimeBuild.error;
        const blob = new Blob([cardStorageJson(runtimePackage)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeProjectName || 'lightweaver'}-chip-config.json`;
        a.click();
        URL.revokeObjectURL(url);
      } catch (error) {
        setStatusKind('err');
        setStatus(error?.reason === 'config-too-large'
          ? error.message
          : 'Could not prepare the setup download. Try again.');
      }
    };

    const repairLed = async () => {
      // F22b: recovering the lights sends a fixed warm-white frame and
      // asserts nothing about which project is installed — it is not a
      // pattern write and must not need the exact-fingerprint pattern-edit
      // authorization (`hasCurrentProjectAuthorization`,
      // `ensureCardEditAuthorization` in cardEditAuthorization.js) that
      // `currentPatternCardAccess()` demands below. That gate exists for
      // installs, which persist a structural claim onto the card; it has no
      // business refusing a recovery just because Studio's wiring has
      // drifted since install. When the card is reachable and paired
      // (`patternAccessRef`, the un-demoted playback fact — same evidence
      // `recoverLightsCardAccess` already enables the button on, F22) and
      // still holds the project open here right now
      // (`installedProjectIdFromCardStatus`, the same fact F18/F22 use, and
      // the same test lw-card.jsx's `cardHoldsOpenProject` makes), send the
      // recovery the same way Card Home's identical button already does
      // (recoverCardBlackout) — no evidence match, no authorization.
      const cardHoldsOpenProjectForRecovery = installedProjectIdFromCardStatus(cardLink?.readiness)
        === String(projectId || '').trim();
      const recoveryBypassesProjectAuthorization = patternAccessRef.current === 'ready'
        && cardHoldsOpenProjectForRecovery;
      if (!recoveryBypassesProjectAuthorization && currentPatternCardAccess() !== 'ready') {
        blockPatternCardEffect(currentPatternCardAccess());
        return;
      }
      if (livePreviewTimer.current) clearTimeout(livePreviewTimer.current);
      // Recover lights restarts the card on purpose, and the restart (a new
      // boot) cancels pending previews through livePreviewSeq. The recovery
      // keeps its own counter so its result is not thrown away by the very
      // restart it asked for (follow-up F-B2, todo/plans/false-failures.md).
      livePreviewSeq.current += 1;
      const sequence = ++recoverySeq.current;
      dispatchPreviewAction({ type: 'reset' });
      setPreviewFailure(null);
      setHandoffUrl('');
      setRecoveryConfirmation('');
      setStatusKind('');
      setStatus(`Sending warm-white LED repair to ${cardHostToUrl(cardHost)}...`);
      try {
        if (!recoveryBypassesProjectAuthorization) {
          const evidence = await readCardProjectEvidence({ host: cardHost, transport: cardLink?.transport });
          if (sequence !== recoverySeq.current) return;
          if (!matchesCurrentCardProjectEvidence(evidence)) {
            blockPatternCardEffect('project');
            return;
          }
        }
        // Wrapped so a finished recovery invalidates the shared journey
        // evidence (cardJourneyEvidence.js's hardware-operation listener) —
        // otherwise a cleared blackout would sit unreported until something
        // else happened to re-read the card (F16: "goes away without a
        // click").
        //
        // F33b: this was the one hardware-reaching call in this file that
        // never forwarded `transport` — it built a bare `{ host: cardHost }`
        // instead of the shared `cardConnectionOptionsFor()` that Card
        // Home's identical Recover lights button already used (F33). On the
        // live site (https) that meant `recoveryUsesBridge` in
        // cardLiveControl.js fell back to guessing "bridge" from the page
        // protocol — always true on https — even holding a genuine direct
        // link with no card-page bridge tab open, so the request had
        // nothing to answer it and timed out. Same fix, same shared builder.
        await withStudioHardwareOperation('recover-lights', () => recoverCardLightsVerified(
          { patternId: 'warm-white', brightness: 1, syncZones: true },
          { ...cardConnectionOptionsFor(cardLink, cardHost), timeoutMs: 3200, restartCard: true },
        ));
        if (sequence !== recoverySeq.current) return;
        setStatusKind('');
        setRecoveryConfirmation('pending');
        setStatus('Recovery frame sent. Do you see warm white on the real LEDs?');
      } catch (error) {
        if (sequence !== recoverySeq.current) return;
        setStatusKind('err');
        setRecoveryConfirmation('');
        if (error?.reason === 'identity-missing' || error?.reason === 'wrong-card') {
          // The write guard refuses an unpaired/wrong card. Surface it as the
          // one-tap pair affordance instead of a tiny reach-failure line.
          openConnectionCenter();
          setStatus('Pair this Lightweaver card before sending lights. Tap Connect in the card panel.');
        } else {
          setStatus(error?.message || `LED repair could not reach ${cardHostToUrl(cardHost)}. Check power and WiFi, then try again.`);
        }
      }
    };

    // TODO(test-strip): a "split" preview is inherently multi-zone (it shows
    // different sections different patterns at once), which has no coherent
    // meaning on a single collapsed bench-strip zone. This intentionally does
    // NOT apply applyTestStripToRuntimePackage — it already forces
    // allowLayoutChange: true (below) because committing a real split is
    // itself a real wiring change, so it pushes the actual design regardless
    // of test-strip mode. If bench-testing splits turns out to matter, the
    // real fix is a dedicated multi-output test rig, not a fake split on one
    // zone.
    const sendSplitPreview = async () => {
      if (currentPatternCardAccess() !== 'ready') {
        blockPatternCardEffect(currentPatternCardAccess());
        return;
      }
      const { nextLook, nextBoard, nextController } = buildCurrentHardwareState();
      const prepared = prepareCardDeployment({
        projectId,
        projectName,
        projectRevision: projectLifecycle.editedRevision,
        strips,
        patchBoard: nextBoard,
        compiledWiring,
        standaloneController: nextController,
      }, connectedCardEvidence());
      const nextPackage = prepared.runtimePackage;
      setHandoffUrl('');
      setStatusKind('');
      setStatus('');
      try {
        const safety = await checkCardLayoutWriteSafety(nextPackage, 'applying split preview');
        if (!safety.ok) return;
        const before = await readCardProjectEvidence({ host: safety.host || cardHost, transport: cardLink?.transport });
        if (!matchesCurrentCardProjectEvidence(before)) {
          blockPatternCardEffect('project');
          return;
        }
        const response = await pushConfigToCard(nextPackage, { host: safety.host || cardHost, transport: cardLink?.transport, timeoutMs: 6000, reboot: 'if-needed', allowLayoutChange: true });
        if (response?.state === 'staged') {
          // Converged on the shared refusal (was: "The split is staged but not
          // installed. …" — same meaning, unasserted by any test).
          throw new Error(STAGED_WIRING_CONFLICT_MESSAGE);
        }
        await waitForCardDeploymentVerification({ ...prepared, cardId: before.cardId }, {
          readEvidence: () => readCardProjectEvidence({ host: safety.host || cardHost, transport: cardLink?.transport }),
        });
        markCardLookConfirmed({ ...nextLook, zone: selectedTarget?.kind === 'section' ? selectedTarget.zoneId || selectedTarget.id : '', syncZones: selectedTarget?.kind !== 'section' });
        setPatchBoard(nextBoard);
        setStandaloneController(nextController);
        setDraftLooks({});
        if (!response.rebooting && currentPatternCardAccess() === 'ready') {
          const zone = selectedTarget?.kind === 'section' ? selectedTarget.zoneId || selectedTarget.id : '';
          await pushLivePreviewToCard({ ...nextLook, zone, syncZones: selectedTarget?.kind !== 'section' }, { host: safety.host || cardHost, preferBridge: cardLink?.transport === 'bridge', timeoutMs: 2200, ...(zone ? { expectedZoneRanges: selectedTarget.ranges || [] } : {}) }).catch(() => null);
        }
        setStatusKind('');
        setStatus('');
      } catch (error) {
        if (error?.reason === 'mixed-content') {
          offerCardHandoff(nextPackage, 'The browser blocked direct local-card access from this public page. Open the card installer to apply this split on the card.');
        } else if (error?.reason === 'identity-missing' || error?.reason === 'wrong-card') {
          openConnectionCenter();
          setStatusKind('err');
          setStatus('Pair this Lightweaver card before sending lights. Tap Connect in the card panel.');
        } else {
          setStatusKind('err');
          setStatus(error?.message || `Could not apply split preview to the card at ${cardHostToUrl(cardHost)}.`);
        }
      }
    };

    const openCardPage = () => {
      if (patternAccessRef.current !== 'ready') {
        blockPatternCardEffect(patternAccessRef.current);
        return;
      }
      if (typeof window !== 'undefined') reportCardPageOpenResult(openLocalCardPage(cardHost));
    };

    // ── color/geometry mapping for the mockup sliders ───────────────────
    const colorHex = cardColorToHex(look.customHue, look.customSaturation);
    const hueDeg = cardHueToDegrees(look.customHue);
    // Saturation is a SCALE on the pattern's own colors, not an absolute level:
    // the card divides by LW_DEFAULT_CUSTOM_SATURATION (230), so 230 means "leave
    // this pattern's colors alone". Showing 230/255 = 90% made the default look
    // like it had a tenth of the track still to climb, when in truth an already
    // saturated pixel is at its ceiling there and the whole useful travel runs
    // downward. Reading it against 230 puts the default at an honest 100%.
    const satPct = Math.round((look.customSaturation / LW_DEFAULT_CUSTOM_SATURATION) * 100);
    const briPct = Math.round(look.brightness * 100);
    const spd = look.speed;
    const speedSlider = lookSpeedToSliderValue(spd);
    const geo = geometryIdFromSettings(symSettings);
    const updateGeo = (id) => setSymSettings(prev => ({ ...(prev || {}), ...(GEOMETRY_SETTINGS[id] || GEOMETRY_SETTINGS.none) }));
    const patchGeo = (patch) => setSymSettings(prev => ({ ...(prev || {}), enabled: true, ...patch }));
    const fitGeo = () => {
      const points = (strips || []).flatMap(s => s.pixels || []);
      const fit = computeSymmetryFit(points, (strips || []).length);
      if (geo === 'kaleido') patchGeo({ center: fit.center, slices: fit.count });
      else if (geo === 'mandala') patchGeo({ center: fit.center, count: fit.count });
      else patchGeo({ center: fit.center });
    };

    const showFlashAction = statusKind === 'err' && status === cardBridgeFeatureGap('frame')?.message;
    // The gate's escape hatch, rendered in the notice beside the pattern grid.
    const patternGateActionLabel = patternCardGate === 'blank'
      ? 'Set up LED strips and install on card'
      : patternCardGate === 'project'
        // Verifying and recovering a card is the Card status board's job, not
        // the guided ladder's — so it names that section rather than riding the
        // card default, which now lands on Setup.
        ? 'Verify project in Card status'
        : 'Recover and verify card';
    const runPatternGateAction = () => (patternCardGate === 'blank'
      ? go?.('layout')
      : (window.location.hash = '#screen=card&section=overview'));
    const hasPreviewFailureAction = previewAction.status === 'failed' && Boolean(previewFailure?.actionId);
    // A card fresh out of strip discovery is holding Studio's own bench config,
    // so its project fingerprint cannot match the open project and the check
    // below downgrades it to 'project' — the "somebody else's artwork is
    // installed" verdict. That warning is wrong here: Studio put that config
    // there itself, minutes ago. deriveCardAccess's install verdict re-reads
    // the card's own project evidence (readCardAccessLevel) and upgrades
    // exactly that case to 'bench', so trying a look straight after discovery
    // is not refused as a mismatch.
    const authorizedPatternCardAccess = deriveCardAccess(cardLink, {
      connected,
      authorized: currentPatternInstallAccess() === 'ready',
    }).install;
    // Shared install precondition (src/lib/cardInstallGate.js). savePreviewToCard
    // only sets allowLayoutChange for the explicit bench test-strip override, and
    // it aborts if the card stages the write as a wiring change, so a normal
    // install from this screen cannot rewrite the physical layout and does not
    // carry the commissioning requirement.
    const installGate = evaluateCardInstallGate({
      hardwareIssue: hardwareConfigurationIssue,
      busy: cardSave.conflictsDisabled,
      cardAccess: authorizedPatternCardAccess,
    });
    // F22: `authorizedPatternCardAccess` (.install) can be demoted to 'project'
    // when the card holds another project. Recovering lights sends a
    // fixed warm-white frame and asserts nothing about which project is
    // installed. Gating the button on it hid the one working recovery action
    // (Card Home's identical button is not gated this way at all) behind the
    // same wiring drift that F22's bench report was about. While the shared
    // journey reports a blackout, the button reads `patternCardAccess`
    // instead — the un-demoted playback fact (exact card pairing + reachable,
    // src/lib/cardAccess.js) — so it enables on drift the same way Card
    // Home's does. Outside a blackout the install-level gate is unchanged.
    // Two quiet minutes after the last change here Studio stores the design on
    // the piece by itself, as it does from Layout (hooks/useKeepOnPiece.js).
    const recordedLook = !hasChangedAssignments && lifecycleLabel(projectLifecycle) === 'Installed on card';
    const pieceHasLook = recordedLook && lifecycleLabel(projectLifecycle, { projectId, cardLink, cardLifecycle }) === 'Installed on card';
    const pieceIsOurs = installGate.allowed && !editingProjectOnly && !handoffInvalid && !cardBlackedOut && !staleCardConflict && !lookLoss
      && patternStorageTarget({ layoutHasLights, installation: projectLifecycle.installation, readiness: cardLink?.readiness, cardId: liveCardId, projectId });
    const storing = cardSave.status === 'pending' || installPreparing;
    const wiringUntested = useWiringNeedsTest();
    const unchecked = unverifiedDraftTargets(previewChecks, draftLooks, liveCardId);
    const uncheckedHere = unchecked.includes(selectedTarget?.id);
    const preview = physicalPreviewState(previewAction, {
      cardPatternId: cardPlayingId, screenPatternId: look?.patternId, connected, lightsOff: cardBlackedOut,
      checking: Boolean(restartPick), unverified: uncheckedHere,
      autoStores: pieceIsOurs && !wiringUntested && !comp && !pausedByLook && !storing && cardSave.status !== 'failed',
      failure: previewFailure?.code || (uncheckedHere ? previewChecks[selectedTarget.id]?.failure : ''),
    });
    // A whole-project save includes the other sections, too.
    const foldContext = compactBankContext({
      connected, held: preview.held, label: preview.label, all: selectedTarget?.kind === 'all',
      origin: bankOriginId, invalid: handoffInvalid,
    }) && showPieceCaption && !previewDiffers;
    const holdPreviewSave = preview.held || unchecked.length > 0;
    const pendingTile = useRef(null);
    React.useLayoutEffect(() => {
      // In particular, an independently kept draft or recovered sample
      // never offers a change of controller. Its ordinary editing path stays local.
      pendingTile.current = active && connected && pieceIsOurs && authorizedPatternCardAccess === 'ready'
        && currentProject?.id === projectId && !currentProject.origin && !switchingCard && !lightCheck
        && !storing && !saveRestarting && !savingLayoutCopy && !wiringUntested && !holdPreviewSave
        && !colorOrderOpen && !compPreviewError && !appliedInPlace && !pausedByLook && !previewNeedsLab
        && !cardSave.conflictsDisabled && cardSave.status !== 'failed'
        ? { pickTile, key: JSON.stringify([projectLifecycle.generation, projectLifecycle.editedRevision,
          projectId, selectedTargetId, compId, openColumnId, targetRow?.id, activeLookId]) } : null;
      return () => { pendingTile.current = null; };
    });
    const pressPatternTile = (p, event) => {
      const key = pendingTile.current?.key;
      if (!key || !event?.isTrusted || event.type !== 'click' || p.mix || !REAL_PATTERN_BY_ID.has(p.id)
        || !control.localOnly || control.state !== 'other' || control.busy || control.recheck
        || (layersMode ? !targetRow || !tileFitsCell(p) || columnLocked(openArrangement, openColumnId)
          : comp || selectedTarget?.id !== ALL_SECTIONS_TARGET_ID)) return pickTile(p, event);
      const samePress = currentPatternPress(cardLink, placeCardId, projectId);
      const current = () => {
        const paired = readPersistedCardIdentity();
        return pendingTile.current?.key === key && !lightsHeld() && samePress()
          && paired?.id === placeCardId && paired.pickerSelectionId === cardLink.expectedCard?.pickerSelectionId;
      };
      if (!current()) return pickTile(p, event);
      void requestCardControl(cardLink, { patternChoice: {
        event, installation: projectLifecycle.installation, projectId, paired: readPersistedCardIdentity(), current,
      } }).then(result => {
        if (!current()) return;
        if (!result.ok) {
          setStatusKind('err');
          setStatus(result.message);
          return;
        }
        const grant = getCardController(placeCardId);
        if (grant.reason === 'handoff' && grant.generation === control.generation + 1 && canControlCard(cardLink)) {
          pendingTile.current.pickTile(p, event, true);
        }
      });
    };
    const observeCompChoice = (groupingId, columnId, event) => {
      compAction.current?.finish('cancelled', 'superseded');
      compAction.current = null;
      if (!event?.isTrusted || !active || switchingCard || !pieceIsOurs || storing) return;
      const current = currentPatternPress(cardLink, liveCardId, projectId);
      if (!current()) return;
      const group = arrangements.groupings.find(item => item.id === groupingId);
      if (!group) return;
      const choice = { groupingId, columnId: columnId || activeColumnId(group), current };
      if (groupingId === compId && choice.columnId === openColumnId) return;
      compAction.current = beginCompositionSwitch(cardLink, projectId, choice, visiblePatternPreviewSegments);
    };
    const editKey = `${projectLifecycle.editedRevision}|${JSON.stringify(draftLooks)}`;
    // Claiming control can rebuild the preview segments for the same edit.
    // Share an identity only while this particular choice stays on screen.
    const compEdit = useMemo(() => !compId || tryingId ? null : { groupingId: compId, columnId: openColumnId },
      [compId, openColumnId, tryingId, source, editKey, projectLifecycle.generation]);
    const keeping = useKeepOnPiece({
      compAction, compEdit,
      active: active && !switchingCard && !colorOrderOpen, projectId, projectName, cardId: liveCardId,
      editKey,
      loadKey: `${projectLifecycle.generation}|${scratchScope}`,
      pending: connected && pieceIsOurs && !recordedLook, stored: connected && pieceIsOurs && pieceHasLook,
      held: wiringUntested || Boolean(appliedInPlace) || holdPreviewSave || Boolean(comp && compPreviewError && !compPreviewError.waiting),
      rendererWaiting: Boolean(comp && compPreviewError?.waiting), saving: storing,
      save: () => { void savePreviewToCard({ byItself: true }); },
    });
    // A section preview can leave the installed document unchanged. A comp
    // changes it. Neither comparison describes a pending save. Once the
    // write starts, the busy install gate closes even for our own attempt.
    const pendingInstall = pendingSaveRef.current;
    const savingHere = cardSave.status === 'pending'
      ? pendingInstall?.cardId === liveCardId && pendingInstall.projectId === projectId
        && pendingInstall.generation === projectLifecycle.generation && pendingInstall.projectRevision === projectLifecycle.editedRevision
      : pieceIsOurs;
    const saveStatus = !active || switchingCard || !connected || !liveCardId || !projectId
      || cardLink?.readiness?.cardId !== liveCardId || cardLink.readiness.projectId !== projectId ? ''
      : storing && savingHere ? 'Saving changes…'
      : pieceIsOurs && keeping.waitingFor === 'card' ? 'Save waits for card'
      : pieceIsOurs && keeping.waitingFor === 'preview' ? 'Save waits for preview'
      : pieceIsOurs && keeping.waiting ? 'Save pending'
      : pieceIsOurs && hasChangedAssignments ? 'Not saved yet' : '';
    const keepsItself = layoutHasLights && !holdPreviewSave && cardSave.status !== 'failed' && (pieceHasLook || (pieceIsOurs && !wiringUntested && !keeping.failed));
    // A single look is played by the card itself, so "follows" means it plays this one.
    const lookOnCardNow = !previewDiffers && preview.following;
    const previewCue = !keeping.failed && preview.saveCue;
    const following = pausedByLook ? 'paused' : comp ? null : connected && !editorLeads(control) ? 'viewing'
      : preview.held ? previewCue || '' : lookOnCardNow ? 'follows' : null;
    const recoverLightsCardAccess = cardBlackedOut ? patternCardAccess : authorizedPatternCardAccess;
    // Whether Studio has a specific card in mind at all — the same
    // expectedCard-or-persisted-identity read used elsewhere in this file
    // (resolveCardBridgePreference above, the wrong-card checks below). This
    // is deliberately weaker than `connected`: a card can be paired and
    // reachable-in-principle while the command gate is shut (a WiFi
    // reassociation, a boot, a mismatch being resolved) — exactly the
    // uncertain states where Recover lights used to disappear instead of
    // offering the recovery it exists for.
    const pairedCardIdentity = cardLink?.expectedCard || cardLink?.card || null;
    const paired = Boolean(String(pairedCardIdentity?.id || pairedCardIdentity?.cardId || '').trim());
    const recoverLightsDisabledReason = (access) => {
      if (access === 'blank') return 'This card has no strips recorded yet. Find its strips before recovering lights.';
      if (access === 'recovery') return 'This card is not confirmed reachable right now. Reconnect it before recovering lights.';
      return 'This card cannot take a recovery command right now.';
    };
    const runPreviewFailureAction = () => {
      switch (previewFailure?.actionId) {
        case 'install-sections':
          window.location.hash = '#screen=card&section=setup&task=install-project&next=patterns';
          break;
        case 'update-card':
          window.location.hash = '#screen=flash';
          break;
        case 'reconnect-card':
          openConnectionCenter();
          break;
        case 'open-card-page':
          openCardPage();
          break;
        case 'retry':
          retryLatestPreview();
          break;
        case 'recover-lights':
          void repairLed();
          break;
        default:
          break;
      }
    };

    // ── screen-scoped messages into the notice layer ───────────────────────
    // The hero status used to be a static box in document flow, pushing the
    // pattern grid down every time it appeared. The physical-recovery
    // confirmation ('pending'/'dark') and everything else now float.
    const isPatternRecoveryConfirmFlow = recoveryConfirmation === 'pending' || recoveryConfirmation === 'dark';
    const obsoleteRestart = status === SAVE_RESTART_NOTICE && (!active || switchingCard || !saveRestarting);
    useEffect(() => {
      // While the pattern-gate notice (below) is up, it already carries this
      // exact refusal text as its own alert (blockPatternCardEffect sets both
      // `status` and `patternCardGate` to the same message). The old markup
      // solved the resulting double-announcement by downgrading this box's
      // role from 'alert' to 'status' while still showing both boxes; here
      // there is no role to downgrade, so this notice simply stands down and
      // lets the gate notice own the announcement — same fix, no duplicate.
      // The look-loss banner carries the same refusal with its own buttons;
      // the floating notice stood over "Keep the card's looks" (L1).
      if (!status && splitCardNotice && !isPatternRecoveryConfirmFlow && !patternCardGate && !lookLoss) {
        publishNotice({ key: 'pattern-card-status', testId: 'pattern-card-status', tone: 'info',
          title: splitCardNotice, source: 'pattern-status' });
        return () => dismissNoticeKey('pattern-card-status');
      }
      if (!status || obsoleteRestart || isPatternRecoveryConfirmFlow || patternCardGate || lookLoss) {
        dismissNoticeKey('pattern-card-status');
        return;
      }
      const isSendingStatus = /(…|\.\.\.)$/.test(status);
      const tone = statusKind === 'err' ? 'error' : statusKind === 'ok' ? 'success' : isSendingStatus ? 'progress' : 'info';
      // Priority when more than one would have rendered (handoffUrl and
      // hasPreviewFailureAction can co-occur on a mixed-content failure —
      // untested in combination, so this follows the boxes' own top-to-bottom
      // order): Open card installer > Open Flash > the preview failure's own
      // recovery action. Nothing here is ever dropped silently in a tested
      // combination — only the untested mixed-content pairing loses its
      // second button.
      let action = null;
      if (sameTabPreviewCard?.projectId === projectId && onOpenLocalHandoff) {
        action = { label: 'Open this card in this tab', onSelect: () => {
          const error = onOpenLocalHandoff(sameTabPreviewCard);
          if (error) setStatus(error);
        } };
      } else if (handoffUrl) {
        action = { label: 'Open card installer', onSelect: () => { void openCardInstaller(); } };
      } else if (showFlashAction) {
        action = { label: 'Open Flash', onSelect: () => { window.location.hash = '#screen=flash'; } };
      } else if (hasPreviewFailureAction) {
        action = { label: previewFailure.actionLabel, onSelect: runPreviewFailureAction };
      }
      publishNotice({
        key: 'pattern-card-status',
        testId: 'pattern-card-status',
        tone,
        title: status,
        source: 'pattern-status',
        action,
      });
      // Unlike an error this progress notice must not outlive its editor.
      if (status === SAVE_RESTART_NOTICE) return () => dismissNoticeKey('pattern-card-status');
    }, [status, statusKind, splitCardNotice, obsoleteRestart, isPatternRecoveryConfirmFlow, patternCardGate, lookLoss, handoffUrl, onOpenLocalHandoff, projectId, sameTabPreviewCard, showFlashAction, hasPreviewFailureAction, previewFailure]);

    useEffect(() => {
      if (!active || !hardwareConfigurationIssue || stackInstallBlockerIds) {
        dismissNoticeKey('hardware-configuration-warning');
        return undefined;
      }
      const partsProblem = runtimeBuild.error?.code === 'arrangement-zone-limit' ? runtimeBuild.error
        : compiledWiring?.errors?.length > 0 && compiledWiring.errors.every(error => error.code === 'zone-limit') ? compiledWiring.errors[0] : null;
      const tooManyParts = Boolean(partsProblem);
      const oldCard = runtimeBuild.error?.code === 'arrangement-set-unsupported';
      // Only when it matters: what a card can hold is no problem until there is a card, and a
      // message that was put away stays away until the problem is another one.
      const issueKey = `${projectId}|${hardwareConfigurationIssue}`;
      if ((oldCard && !connected) || putAwayIssues.has(issueKey)) {
        dismissNoticeKey('hardware-configuration-warning');
        return undefined;
      }
      const fit = tooManyParts ? fitParts(arrangements, compId, partsProblem.over) : null;
      const openLayers = () => { writeLayoutMode(projectId, 'arrange'); window.location.hash = '#screen=layout'; };
      publishNotice({
        key: 'hardware-configuration-warning',
        testId: 'hardware-configuration-warning',
        tone: tooManyParts || oldCard ? 'info' : 'error',
        title: tooManyParts ? 'Too many parts for one card.' : oldCard ? 'This card needs an update for your timeline.' : 'Hardware setup needs attention.',
        body: fit ? `${hardwareConfigurationIssue.split('. ')[0]}. The fix puts one pattern on ${fit.layers.join(' and ')} again.`
          : tooManyParts || oldCard ? hardwareConfigurationIssue : `${hardwareConfigurationIssue} Patterns are still available, but Lightweaver will not send an unsafe setup to the card.`,
        source: 'pattern-hardware',
        onDismiss: () => putAwayIssues.add(issueKey),
        action: fit ? { label: 'Fix it', testId: 'fix-parts', onSelect: () => {
          updateArrangements(fit.state);
          publishNotice({ key: 'hardware-fixed', testId: 'hardware-fixed', tone: 'info', title: `Fixed. One pattern again on ${fit.layers.join(' and ')}.`, source: 'pattern-hardware',
            action: { label: 'Undo', onSelect: () => { undoLayout(); dismissNoticeKey('hardware-fixed'); } } });
        } }
          : tooManyParts ? { label: 'Open the layers', onSelect: openLayers }
          : oldCard ? { label: 'Update the card', onSelect: () => { window.location.hash = '#screen=flash'; } }
          : { label: 'Fix wiring', onSelect: () => { window.location.hash = '#screen=layout&mode=draw'; } },
      });
      // It speaks about this page's save, so it leaves with the page.
      return () => dismissNoticeKey('hardware-configuration-warning');
    }, [active, hardwareConfigurationIssue, stackInstallBlockerIds, compiledWiring, projectId, connected, arrangements, compId]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
      if (!isPatternRecoveryConfirmFlow) {
        dismissNoticeKey('pattern-recovery-confirm');
        return;
      }
      if (recoveryConfirmation === 'pending') {
        publishNotice({
          key: 'pattern-recovery-confirm',
          testId: 'pattern-card-status',
          tone: statusKind === 'err' ? 'error' : statusKind === 'ok' ? 'success' : 'info',
          title: status,
          source: 'pattern-recovery',
          actions: [
            {
              label: 'Yes, warm white is visible',
              onSelect: () => {
                setRecoveryConfirmation('confirmed');
                setStatusKind('ok');
                setStatus('Warm white confirmed on the real LEDs.');
              },
            },
            {
              label: 'No, lights are still dark',
              onSelect: () => {
                setRecoveryConfirmation('dark');
                setStatusKind('err');
                setStatus('The card responded, but physical light is not confirmed.');
              },
            },
          ],
        });
        return;
      }
      publishNotice({
        key: 'pattern-recovery-confirm',
        testId: 'pattern-card-status',
        tone: 'error',
        title: status,
        source: 'pattern-recovery',
        action: {
          label: 'Find my LED wire',
          onSelect: () => { window.location.hash = '#screen=layout&mode=draw'; },
        },
      });
    }, [isPatternRecoveryConfirmFlow, recoveryConfirmation, status, statusKind]);

    // Was: published to the floating notice layer, which meant an
    // absolutely-positioned box over `.pm-target` — hiding Pixels driven and
    // the Save look row underneath it. This notice is about ONE tap on ONE
    // card, not the whole screen, so per noticeLayer.js's own scope rule
    // (screen-scoped floats, field-scoped reserves ground beside the thing
    // it is about) it renders in flow, directly above the Design target
    // card, instead. Content and single action are unchanged; only the
    // layout moved. See the render below (`pattern-gate-inline`).

    // F32 (2026-09-09): this used to publish a floating 'pattern-card-blackout'
    // notice here — "Lights are off on the card." sitting over `.pm-target`,
    // half hidden under the Connect dialog. Adrian: "yes it says it.. find
    // better place to say it". The fact now lives in the footer connection
    // chip (CardStatusControl.jsx), which is on every screen and already the
    // one authority for card state, and its one click runs the same recovery
    // this screen's toolbar button sends. The toolbar's Recover lights button
    // (data-testid="recover-lights", styled primary below) is unchanged and
    // stays the primary action while blacked out — only the floating notice
    // is gone.

    const activeStackPlaylistUseCount = editingSavedLook ? playlist.filter(item => item.lookId === editingSavedLook.id).length : 0;
    const lookIsSaving = Boolean(pendingLookSave);
    const lookSaveDisabled = savedLookReview?.needsReview || lookIsSaving;
    const sectionSaveStatus = scratchError || (lookSaveState && !/^Saved in /.test(lookSaveState) ? lookSaveState
      : hasUnsavedLookChanges && !lookIsSaving ? 'Unsaved look changes'
        : lookSaveState || (editingSavedLook ? 'Saved in project' : 'Draft in this browser'));
    const unfinishedNewDraft = activeLookId !== '' ? readProjectStackDraft(projectId, '') : null;
    const canResumeNewDraft = Boolean(unfinishedNewDraft?.mixName?.trim() || Object.keys(unfinishedNewDraft?.draftLooks || {}).length);
    const openColorOrder = () => {
      if (colorOrderOpen) {
        closeColorOrder();
        return;
      }
      if (currentPatternCardAccess() !== 'ready') {
        blockPatternCardEffect(currentPatternCardAccess());
        return;
      }
      setMenuOpen(false);
      // The mounted panel owns this one press, including the preflight.
      // Closing it cannot leave a delayed read that reopens the test.
      setColorOrderOpen({
        link: cardLink,
        onPicture: setTestPicture,
        current: () => !cardBlackedOut && currentPatternCardAccess() === 'ready',
        preflight: async () => {
          const evidence = await readCardProjectEvidence({ host: cardHost, transport: cardLink?.transport });
          if (!matchesCurrentCardProjectEvidence(evidence)) throw new Error(patternGateMessage('project'));
        },
      });
    };
    const stackSavePanel = (
                <div className="project-stack-save" data-testid="stack-save-bar" aria-label="Save complete look">
                  {editingSavedLook && renderSectionFix(editingSavedLook, { source: 'editor', testId: 'stack-review', focusAfterUpdate: () => () => stackEditorRef.current?.querySelector('[data-testid="look-save-preset"]')?.focus({ preventScroll: true }) })}
                  {sectionFixResult('editor', activeLookId)}
                  {newStackResumeMessage && !editingSavedLook && <p className="project-stack-resume-note">{newStackResumeMessage}</p>}
                  <label className="sr-only" htmlFor="project-stack-name">Look name</label>
                  <div className="project-stack-save-controls">
                    <input id="project-stack-name" className="pm-input" data-testid="look-name" aria-label="Look name" placeholder="Look name" value={mixName} onChange={event => { setMixName(event.target.value); setLookSaveState(''); }} />
                    <button type="button" className="btn primary" data-testid="look-save-preset" disabled={!editingLabAuthored && lookSaveDisabled} onClick={savePreset}>{editingLabAuthored ? 'Open in Lab' : editingSavedLook ? 'Update look in project' : 'Save look in project'}</button>
                    <button type="button" className="wordlink project-stack-close" data-testid="stack-close-editor" aria-label="Close look editor" onClick={closeStackEditor}>Close</button>
                  </div>
                  <div className="project-stack-save-footer">
                    <span role="status" data-testid="look-save-status" className={`project-stack-save-status${/could not|error|full/i.test(sectionSaveStatus) ? ' is-error' : ''}`}>{sectionSaveStatus}</span>
                    {failedLookSave?.projectId === projectId && !failedLookSave.sectionFix && <button type="button" className="btn" data-testid="stack-save-retry" onClick={() => { setLookSaveState('Retrying…'); setPendingLookSave(failedLookSave); }}>Retry project save</button>}
                    {!editingLabAuthored && (activeStackPlaylistUseCount
                      ? <a className="wordlink" data-testid="stack-arrange-playlist" href="#screen=layout&time=open">Timeline · {activeStackPlaylistUseCount} {activeStackPlaylistUseCount === 1 ? 'Moment' : 'Moments'}</a>
                      : <button type="button" className="wordlink" disabled={lookSaveDisabled} data-testid="stack-save-add" onClick={() => saveLook(false, true)}>Save look &amp; add to timeline</button>)}
                    {activeStackPlaylistUseCount > 0 && /^Saved in /.test(lookSaveState) && <span className="project-stack-use-note">Save the project to the card to update its timeline.</span>}
                  </div>
                  <div className="project-stack-composition" data-testid="stack-details">
                    <ProjectStackSummary sections={effectiveSectionTargets.filter(target => target.kind === 'section')}
                      patternName={patternNameFor} patternColor={id => REAL_PATTERN_BY_ID.get(id)?.pal?.[2]}
                      disabled={handoffInvalid || editingLabAuthored} onEditSection={target => {
                        setLibraryTab('patterns');
                        chooseSectionLook(target, { preview: false });
                      }} />
                  </div>
                  {editingSavedLook && <div className="project-stack-actions" role="group" aria-label="Look actions">
                    <button type="button" className="wordlink" title={editingProjectOnly ? undefined : 'Save a separate look in this project'} disabled={!editingLabAuthored && lookSaveDisabled} data-testid="look-save-as-new" onClick={editingLabAuthored ? openLookInLab : () => saveLook(true)}>{editingProjectOnly ? 'Duplicate in Lab' : 'Save as new look'}</button>
                    <button type="button" className="wordlink" aria-label="Duplicate look" disabled={lookIsSaving} onClick={() => duplicateStack(editingSavedLook)}>Duplicate</button>
                    <button type="button" className="wordlink" data-testid="stack-revert" disabled={!hasUnsavedLookChanges} onClick={revertStackChanges}>Revert</button>
                    <button type="button" className="wordlink" data-testid="look-rename" disabled={lookIsSaving || !mixName.trim() || mixName.trim() === editingSavedLook.label} onClick={() => renameLook()}>Rename</button>
                    <button type="button" className="wordlink" data-testid="look-delete" disabled={lookIsSaving} onClick={() => deleteLook()}>
                      {activeStackPlaylistUseCount ? <>Delete + {activeStackPlaylistUseCount} {activeStackPlaylistUseCount === 1 ? 'Moment' : 'Moments'}<span className="sr-only"> from timeline</span></> : 'Delete look'}
                    </button>
                  </div>}
                  {copyUndo && <button type="button" className="btn" data-testid="stack-copy-undo" onClick={() => { setDraftLooks(copyUndo); setCopyUndo(null); }}>Undo copy</button>}
                  {deletedLook?.projectId === projectId && <button type="button" className="btn" data-testid="look-delete-undo" onClick={undoDeleteLook}>Undo delete {deletedLook.label}</button>}
                </div>
    );

    const pieceNotices = (
      <>
                {/* Reserved ground above the Design target card: this used to
                    float over `.pm-target` (see the removed effect above) and
                    hide Pixels driven and the Save look row underneath it.
                    Content and single action are unchanged; it now pushes the
                    card down instead of covering it. */}
                {staleCardConflict &&
                  <div className="pattern-gate-inline lw-field" data-testid="stale-card-conflict" role="status">
                    <p className="pattern-gate-inline-title">This card was changed from another window.</p>
                    <div className="lw-setup-banner-actions">
                      <button type="button" className="btn primary" onClick={() => { setStaleCardConflict(false); void openCardProject({ keepCopy: true }); }}>Open the card&rsquo;s version</button>
                      <button type="button" className="btn" onClick={() => { saveAnywayRef.current = true; setStaleCardConflict(false); savePreviewToCard(); }}>Save mine anyway</button>
                    </div>
                  </div>
                }
                {lookLoss &&
                  <div className="lw-setup-banner" role="alert" data-testid="look-loss-guard">
                    <p>{status}</p>
                    <p className="hh">The card holds: {lookLoss.cardIds.join(', ')}. This save would send: {lookLoss.sentIds.join(', ') || 'no looks'}.</p>
                    <div className="lw-setup-banner-actions">
                      <button type="button" className="btn primary" data-testid="look-loss-keep" onClick={() => void keepCardLooks()}>Keep the card&rsquo;s looks</button>
                      <button type="button" className="btn" data-testid="look-loss-replace" onClick={() => savePreviewToCard({ replaceLooks: lookLoss })}>Replace anyway</button>
                    </div>
                  </div>
                }
                {lookKeepOutcome && !lookLoss &&
                  <div className="lw-setup-banner" role={lookKeepOutcome.kind === 'err' ? 'alert' : 'status'} data-testid="look-loss-kept">
                    <p>{lookKeepOutcome.text}</p>
                  </div>
                }
                {restartPick && <div className="lw-setup-banner" data-testid="restart-preview" role="status">
                  <p>{restartPick.pickup
                    ? `Opening the card’s project to preview ${patternNameFor(restartPick.look.patternId)}…`
                    : restartPick.restoring
                    ? `Connecting to preview ${patternNameFor(restartPick.look.patternId)}…`
                    : restartPick.checkFirst
                    ? `Checking whether the card is playing ${patternNameFor(restartPick.look.patternId)}…`
                    : `${patternNameFor(restartPick.look.patternId)} will preview after the card restarts.`}</p>
                  <button type="button" className="wordlink" onClick={cancelRestartPick}>{restartPick.checkFirst ? 'Stop checking' : 'Cancel preview'}</button>
                </div>}
                {!restartPick && patternCardGate &&
                  <div className="pattern-gate-inline lw-field" data-testid="pattern-gate-notice" role="alert" aria-live="assertive">
                    <p className="pattern-gate-inline-title">That tap was not sent to the card.</p>
                    <p className="pattern-gate-inline-body">{status || patternGateMessage(patternCardGate)}</p>
                    {patternCardGate !== 'restarting' && <button type="button" className="btn primary" onClick={runPatternGateAction}>{patternGateActionLabel}</button>}
                  </div>
                }
      </>
    );

    // Card tools closes only while a card write is in flight. When the wiring
    // needs fixing it stays open, because "Open card page" is a way out of
    // that state; only the items that send or export the setup wait.
    const cardToolsBusy = cardSave.conflictsDisabled || Boolean(hardwareConfigurationIssue);
    return (
      <div className="screen">
        {active && checkOpen && <CardCheckDialog link={connected && !switchingCard ? cardLink : null} onClose={() => {
          setCheckOpen(false);
          requestAnimationFrame(() => menuButtonRef.current?.focus({ preventScroll: true }));
        }} />}
        <div className="screen-scroll" ref={workspaceScrollRef}>
          <div className="pm pm-workspace pm-studio" data-section-scale={sectionScale} data-library={libraryTab} data-layers={layersMode ? 'true' : undefined} data-panes={panesOn ? 'true' : undefined}>
            <span className="sr-only" role="status">{sectionFixFeedback?.projectId === projectId ? sectionFixFeedback.message : ''}</span>
            {/* hero */}
            <header className="pm-hero">
              <RoomSlot name="status" active={active}>
              <div className="pm-title">
                {layersMode && !paneTab
                  ? <PatternsTarget compName={compNameOpen} layerName={targetName} layerColour={targetLayerColour} spine={compSpine}/>
                  : null}
                <strong className={`pm-artwork-name${layersMode || !hasNamedProject ? ' sr-only' : ''}`} data-testid="patterns-artwork-name" title={projectName || undefined}>{projectName || 'Untitled piece'}</strong>
                {/* The room tab already says where you are; the h1 stays for screen
                    readers and is named with the room's own word (GLOSSARY.md). */}
                <h1 tabIndex={-1} className="sr-only">Patterns</h1>
                {/* F18: while the pattern-gate notice is up, it already
                    carries this exact verdict as its own alert with the
                    actionable next step ("Verify project in Card status") —
                    the same stand-down this screen already applies to its
                    'pattern-card-status' notice a few effects down, extended
                    to the chip so an honoured edit intent does not read as
                    routed back to the setup ladder just because this chip's
                    taskId happens to match the ladder's own attribute. */}
                {!patternCardGate && (
                  <span className="pm-journey-chip"><SetupJourneyChip cardLink={cardLink} cardLifecycle={cardLifecycle} project={currentProject} saveStatus={saveStatus} /></span>
                )}
              </div>
              </RoomSlot>
              {/* Save to card sits in the top bar, in the place Layout has it. */}
              <RoomSlot name="save" active={active}>
                <PieceStatus testId="pattern-install-on-card" connected={connected} onPiece={pieceHasLook && cardSave.status !== 'failed'} needsSave={!keepsItself && !previewCue}
                  studioOnly={editingProjectOnly}
                  separateCompDraft={Boolean(comp && !pieceIsOurs && !pieceHasLook && !holdPreviewSave && cardSave.status !== 'failed'
                    && projectId && cardLink?.readiness?.projectId === projectId)}
                  allowViewerSave={pieceIsOurs && !holdPreviewSave && !colorOrderOpen && !switchingCard && !(comp && compPreviewError)}
                  saving={storing} following={following} frameDelayed={keeping.frameDelayed} onKeepNow={previewCue ? null : () => savePreviewToCard()}>
                {editingProjectOnly ? (
                  <button type="button" className="btn lw-save-card" data-testid="pattern-install-on-card" data-save-state="idle"
                    title="This Lab design stays in Studio and Patterns. It cannot be installed on the card yet."
                    disabled>Studio only</button>
                ) : <SaveToCardButton
                  connected={connected}
                  onCard={!hasUnsavedLookChanges && pieceHasLook && cardSave.status !== 'failed'}
                  quiet={cardBlackedOut}
                  aria-describedby={stackInstallBlockerIds?.length ? 'pattern-install-blockers' : undefined}
                  title="Install the current look on the card"
                  onClick={() => savePreviewToCard()}
                  disabled={handoffInvalid || !installGate.allowed || installPreparing}
                  aria-busy={installPreparing || cardSave.status === 'pending' ? 'true' : undefined}
                  data-testid="pattern-install-on-card"
                >{cardSave.status === 'pending' ? (saveRestarting ? 'Restarting card…' : 'Sending…') : savingLayoutCopy ? 'Saving layout…' : installPreparing ? 'Checking card…' : currentSave ? 'Saved to card' : cardSave.status === 'failed' ? 'Retry card save' : null}</SaveToCardButton>}
                </PieceStatus>
              </RoomSlot>
              <RoomSlot name="primary" active={active}>
              <div className="pm-actions">
                {panesOn && <PanesMenu set={PATTERN_PANES}/>}
                <ListenToggle pattern={sel} compReacts={compReacts} connected={connected} cardLink={cardLink} cardHost={cardHost} />
                {/* Renders whenever a card is paired, not only while
                    `connected` — the uncertain states (reassociating,
                    booting, a mismatch resolving) are exactly when an owner
                    needs this button, and it used to vanish there and leave
                    only the buried "Repair LED" menu item as a way back. It
                    disables with a reason instead of disappearing. */}
                {paired &&
                  <button
                    className={"btn" + (cardBlackedOut ? " primary" : "")}
                    title={recoverLightsCardAccess !== 'ready'
                      ? recoverLightsDisabledReason(recoverLightsCardAccess)
                      : cardSave.conflictsDisabled
                        ? 'Studio is busy sending another command to the card.'
                        : 'Bring the lights back with a warm-white recovery'}
                    data-testid="recover-lights"
                    aria-label="Recover lights"
                    onClick={repairLed}
                    disabled={recoverLightsCardAccess !== 'ready' || cardSave.conflictsDisabled}
                  >{I.wrench}<span className="pm-btn-label">Recover lights</span></button>
                }
                <div className="pm-color-order">
                  <button
                    ref={colorOrderButtonRef}
                    type="button"
                    className={"btn" + (colorOrderOpen ? " toggled" : "")}
                    aria-expanded={Boolean(colorOrderOpen)}
                    aria-haspopup="dialog"
                    disabled={authorizedPatternCardAccess !== 'ready' || cardBlackedOut}
                    onClick={openColorOrder}
                  >{I.refresh}Shift colors</button>
                  {colorOrderOpen && active && !switchingCard && !cardBlackedOut &&
                    <>
                      <div className="pm-menu-backdrop" aria-hidden="true" onClick={() => closeColorOrder()} />
                      <div ref={colorOrderPopoverRef} className="pm-color-order-pop" role="dialog" aria-label="Shift colors">
                        <StripColorOrderCheck
                          cardLink={cardLink}
                          intent={colorOrderOpen}
                          onStop={closeColorOrder}
                        />
                      </div>
                    </>
                  }
                </div>
                <div className="ag-conn pm-desktop-card-page">
                  <button className="btn" onClick={openCardPage}>{I.open}Open card page</button>
                </div>
                <div className="pm-menu">
                  <button ref={menuButtonRef} className="btn" aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => { setColorOrderOpen(false); setMenuOpen((o) => !o); }} disabled={cardSave.conflictsDisabled} aria-label="Card tools">{I.dots}<span className="pm-btn-label">Card tools</span><span className="pm-btn-chev">{I.chevronD}</span></button>
                  {menuOpen &&
                  <>
                      <div className="pm-menu-backdrop" aria-hidden="true" onClick={() => setMenuOpen(false)} />
                      <div ref={menuRef} className="pm-menu-pop" role="menu" aria-label="Card tools">
                        <button className="pm-menu-item pm-mobile-card-tool" role="menuitem" onClick={() => { setMenuOpen(false); openCardPage(); }}>{I.open}Open card page</button>
                        <button className="pm-menu-item pm-mobile-card-tool" role="menuitem" disabled={authorizedPatternCardAccess !== 'ready' || cardBlackedOut} onClick={openColorOrder}>{I.refresh}Shift colors</button>
                        {/* "Repair LED" removed: it called the identical
                            repairLed() handler as the toolbar's own
                            "Recover lights" button (now rendered whenever a
                            card is paired, see above) — one job, one name,
                            one control. */}
                        <button role="menuitem" className="pm-menu-item" disabled={cardToolsBusy} onClick={() => { setMenuOpen(false); sendSplitPreview(); }}>{I.target}Send split preview</button>
                        <div className="pm-menu-sep" />
                        <button role="menuitem" className="pm-menu-item" disabled={cardToolsBusy} onClick={() => { setMenuOpen(false); copyConfig(); }}>{I.copy}Copy setup</button>
                        <button role="menuitem" className="pm-menu-item" disabled={cardToolsBusy} onClick={() => { setMenuOpen(false); downloadConfig(); }}>{I.download}Download setup</button>
                        <div className="pm-menu-sep" />
                        <button role="menuitem" className="pm-menu-item" onClick={() => { setMenuOpen(false); setCheckOpen(true); }}>Recent check</button>
                      </div>
                    </>
                  }
                </div>
              </div>
              </RoomSlot>
              {(stackInstallBlockerIds?.length > 0 || (sectionFixFeedback?.projectId === projectId && sectionFixFeedback.source === 'install')) &&
                <div className="project-stack-install-fixes" id="pattern-install-blockers" data-testid="pattern-install-blockers">
                  {stackInstallBlockerIds?.length > 0 && !installWarningDismissed && <div className="project-stack-fix-title">
                    <strong>Layout changed</strong>
                    <button type="button" className="wordlink" data-testid="dismiss-stack-install-warning" aria-label="Dismiss card save warning" onClick={event => {
                      const panel = event.currentTarget.parentElement.parentElement;
                      setDismissedInstallBlockers(installBlockerKey);
                      panel.querySelector('.project-stack-review button:enabled')?.focus({ preventScroll: true });
                    }}>Dismiss</button>
                  </div>}
                  {stackInstallBlockerIds?.map(id => {
                    const saved = savedLooks.find(item => item.id === id);
                    return saved && renderSectionFix(saved, { source: 'install', showName: true, quiet: installWarningDismissed, focusAfterUpdate: button => {
                      const panel = button.closest('[data-testid="pattern-install-blockers"]');
                      const hero = panel?.closest('header');
                      return () => (panel?.querySelector('.project-stack-review button:enabled')
                        || hero?.querySelector('[data-testid="pattern-install-on-card"]:enabled')
                        || hero?.querySelector('h1'))?.focus({ preventScroll: true });
                    } });
                  })}
                  {sectionFixResult('install')}
                </div>}
            </header>

            <nav className="pm-jump" aria-label="Jump to part of Patterns">
              {[['Artwork', '.pm-preview-pane'], ['Sections', '.pm-section-register'], ['Library', '.pm-browse'], ['Tune', '.pm-instrument']].map(([label, selector]) => (
                <button key={label} type="button" onClick={event => {
                  const part = workspaceScrollRef.current?.querySelector(selector);
                  if (!part) return;
                  part.scrollIntoView({ block: 'start' });
                  if (!event.detail) part.querySelector('button:enabled, input:enabled, select:enabled')?.focus({ preventScroll: true });
                }}>{label}</button>
              ))}
            </nav>
            <div className="pm-grid">
              {/* MAIN */}
              <section className="pm-main">
                <div className="pm-piece-col">
                <div className="pl-stage">
                {active && connected && !switchingCard && <ManualLayoutWarning
                  link={cardLink} projectId={projectId} installation={currentInstallation(projectLifecycle)} generation={projectLifecycle.generation} />}
                {editingSavedLook && (expandedStackId !== activeLookId || libraryTab !== 'stacks')
                  && !stackInstallBlockerIds?.includes(activeLookId) && renderSectionFix(editingSavedLook, { source: 'assignments', showName: true, testId: 'stack-assignment-section-fix', focusAfterUpdate: () => () => previewPaneRef.current?.querySelector('button')?.focus({ preventScroll: true }) })}
                {sectionFixResult('assignments', activeLookId)}
                {/* design target */}
                <div className="pm-target">
                <div className="card pm-pane pm-preview-pane" ref={previewPaneRef}>
                  <div className="pm-preview-controls" aria-label="Pattern preview controls">
                    <PreviewMeta connected={connected} target={previewTargetName} selection={previewCaption} caption={pieceTitle} shift={shiftPicture ? shiftLabel : null}/>
                    <div className="pm-preview-nav" role="group" aria-label="Preview navigation">
                    <button
                      type="button"
                      className={`pm-piece-toggle${previewMode === 'piece' ? ' on' : ''}`}
                      aria-pressed={previewMode === 'piece'}
                      onClick={togglePatternPiecePreview}
                    >{connected ? 'On my piece' : 'Piece layout'}</button>
                    <button
                      type="button"
                      className="pm-preview-step"
                      aria-label="Previous LED target"
                      disabled={previewMode !== 'strip' || previewTargetIds.indexOf(lastPreviewTargetId) <= 0}
                      onClick={() => stepPatternPreviewTarget(-1)}
                    ><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 4-4 4 4 4" /></svg></button>
                    <label className="pm-preview-select">
                      <span className="sr-only">Preview target</span>
                      <select
                        aria-label="Preview target"
                        value={previewMode === 'piece' ? 'piece' : lastPreviewTargetId}
                        onChange={event => choosePatternPreviewTarget(event.target.value)}
                      >
                        <option value="piece">Whole piece</option>
                        {patternPreviewSegments.map(segment => (
                          <option key={segment.id} value={segment.id}>{segment.label}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="pm-preview-step"
                      aria-label="Next LED target"
                      disabled={previewMode !== 'strip' || previewTargetIds.indexOf(lastPreviewTargetId) >= previewTargetIds.length - 1}
                      onClick={() => stepPatternPreviewTarget(1)}
                    ><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg></button>
                    </div>
                  </div>
                  <div
                    className="pm-project-preview"
                    data-testid="pattern-project-preview"
                    data-preview-led-count={projectPreviewStrip?.pts?.length || 0}
                    data-preview-order={(projectPreviewStrip?.order || []).join(',')}
                    data-preview-symmetry={symSettings?.enabled ? symSettings.type : 'none'}
                  >
                    <div
                      className="pm-piece-stage"
                      data-testid="pattern-piece-preview"
                      data-light-source={shiftPicture ? 'shift-colors' : undefined}
                      data-test-color={shiftPicture?.hex}
                      data-preview-mode={shiftPicture ? 'piece' : previewMode}
                      data-preview-target={previewMode === 'piece' ? 'piece' : lastPreviewTargetId}
                      data-preview-focus={previewFocusId || undefined}
                      data-preview-led-count={visiblePatternPreviewSegments.reduce((sum, segment) => sum + segment.pixels.length, 0)}
                      data-preview-view-box={patternPreviewViewBox}
                      data-preview-targets={visiblePatternPreviewSegments.map(segment => segment.id).join(',')}
                      data-preview-patterns={visiblePatternPreviewSegments.map(segment => segment.sourcePatternId).join(',')}
                    >
                      {previewNeedsLab ? (
                        <div className="pm-preview-empty pm-lab-preview">
                          <span>{editingColorJourney ? 'Color Journey' : editingLayered ? 'Layered look' : 'Lab design'}</span>
                          <button type="button" className="btn" onClick={openLookInLab}>Preview in Lab</button>
                        </div>
                      ) : visiblePatternPreviewSegments.length ? (
                        <PieceTouch
                          enabled={Boolean(comp) && !shiftPicture && !handoffInvalid} segments={touchSegments} viewBox={patternPreviewViewBox}
                          groupings={arrangements} groupingId={compId} refs={targetRefs} nameOf={nameOfRow} stripIds={stripIdList}
                          playlist={standaloneController?.playlist} update={updateArrangements} lookOf={lookOnStrip} onSelect={selectRows}
                        ><PatternPreview
                          key={previewKey}
                          strips={visiblePatternPreviewSegments}
                          previewOwner={previewOwner}
                          previewRetry={previewRetry}
                          overlayGrouping={comp ? openArrangement : null}
                          twins={twins}
                          compactRibbon={previewMode === 'strip'}
                          carved={stageView === 'wood'}
                          dimmedStripIds={dimmedPreviewSegmentIds}
                          symmetry={layoutSymmetry}
                          sidesMirrored={sidesMirrored}
                          viewBox={patternPreviewViewBox}
                          patternId={visiblePatternPreviewSegments[0].patternId}
                          playing={true}
                          palette={visiblePatternPreviewSegments[0].palette}
                          params={patternParams?.[visiblePatternPreviewSegments[0].patternId] || {}}
                          patternParamsById={patternParams}
                          bpm={bpm}
                          masterSpeed={1}
                          masterBrightness={1}
                          masterSaturation={1}
                          masterHueShift={0}
                          gammaEnabled={gammaEnabled}
                          gammaValue={gammaValue}
                          symSettings={symSettings?.enabled ? symSettings : null}
                          glow={1.1}
                          dotSize={3}
                          motionSmoothing="soft"
                          targetFps={30}
                          reactToSound={Boolean(comp) || sectionsReact}
                          onPreviewError={reportCompPreview}
                          onFrame={comp && active && connected && !switchingCard
                            ? pixels => {
                              compFrame.current = { segments: visiblePatternPreviewSegments, pixels };
                              if (compAction.current?.awaitingFrame) getLightsDirector().patternFrameReady(compAction.current, source);
                            } : null}
                          ariaLabel={`${previewTargetName} animated LED preview`}
                        /></PieceTouch>
                      ) : (
                        <p className="pm-preview-empty">Add LEDs in Layout to preview this piece.</p>
                      )}
                      {shiftPicture && <div className="pm-color-test" data-testid="shift-color-preview"
                        data-geometry={shiftPath ? 'piece' : 'swatch'} role="img" aria-label={shiftLabel}>
                        {shiftPath
                          ? <svg viewBox={fitPreviewViewBox(lookArtSegments, viewBox)} aria-hidden="true">
                              <path d={shiftPath} stroke={'#' + shiftPicture.hex} strokeLinecap="round" fill="none"
                                vectorEffect="non-scaling-stroke" strokeWidth={Math.min(9, Math.max(3, 130 / Math.sqrt(shiftPicture.pixelCount)))} />
                            </svg>
                          : shiftPicture.hex && <span style={{ background: '#' + shiftPicture.hex }} />}
                        <b>{shiftLabel}</b>
                      </div>}
                      {active && !switchingCard && comp && !previewNeedsLab && connected && cardLink && (
                        <CompCardPreview
                          key={JSON.stringify([projectId, cardLink.card?.id, cardLink.readiness?.bootId])}
                          frame={compFrame} design={comp} holding={compHoldingLights} segments={visiblePatternPreviewSegments}
                          replayRef={replayComp} compAction={compAction} compEdit={compEdit}
                          replayScope={installGate.allowed && !editingProjectOnly && !handoffInvalid && !staleCardConflict && !lookLoss
                            && !wiringUntested && !holdPreviewSave && !storing && !saveRestarting && !savingLayoutCopy && !colorOrderOpen
                            && currentProject?.id === projectId && !currentProject.origin
                            ? JSON.stringify([projectLifecycle.generation, projectLifecycle.editedRevision, compId, openColumnId]) : ''}
                          previewError={compPreviewError} source={source}
                          compiled={compiledWiring} cardLink={cardLink} projectId={projectId}
                          permitted={authorizedPatternCardAccess === 'ready'} blackout={cardBlackedOut}
                          busy={installPreparing || cardSave.conflictsDisabled}
                        />
                      )}
                    </div>
                    {/* Every comp side by side, playing: click the one you like, double-click to go back to it alone. */}
                    {boardsOpen && !shiftPicture && <AllCompsBoards strips={strips} viewBox={viewBox} onOpen={() => setLibraryTab('patterns')}/>}
                    {!shiftPicture && previewFocusId && !previewNeedsLab && visiblePatternPreviewSegments.length > 0 &&
                      <div className="pm-piece-focus">Focus · {targetLabel(selectedTarget)}</div>}
                  </div>
                  {showPieceCaption && <PieceCaption
                    name={pieceTitle}
                    text={tryingId ? `On ${targetPlace}. Click to keep it; move away to go back.` : (REAL_PATTERN_BY_ID.get(layersMode ? playingId : captionPatternId) || customPatternById.get(layersMode ? playingId : captionPatternId))?.desc}
                    view={stageView} onView={view => setStageView(writeStageView(view))}
                    onStep={filtered.length > 1 ? stepPattern : null}
                    before={layersMode ? <BeforeHold className="pl-icon-btn"/> : null}
                  />}
                </div>

                  <div className={`pm-section-register${sectionCount >= 9 ? ' is-dense' : ''}`}>
                   <div className="sec-h pm-section-head"><span className="t">Sections</span><span className="m">{sectionCount} on this piece{sectionGroups.some(group => group.kind === 'family') ? ` · ${sectionGroups.length} groups` : ''}</span><span className="line" /></div>
                   {showSides && <>
                     <div className="sec-h"><span className="t">{SIDES_HEADING}</span><span className="line" /></div>
                     <div className="geo-seg" data-testid="pattern-sides" role="group" aria-label={SIDES_HEADING} style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                       {SIDES_OPTIONS.map(option => {
                         const on = (sidesMirrored !== false) === option.mirrored;
                         return <button
                           key={String(option.mirrored)}
                           type="button"
                           className={on ? 'on' : ''}
                           aria-pressed={on}
                           data-testid={option.mirrored ? 'sides-mirrored' : 'sides-own'}
                           onClick={() => { if (!on) { setSidesMirrored?.(option.mirrored); setLookSaveState(''); } }}
                         >{option.label}</button>;
                       })}
                     </div>
                     <p className="pm-section-help" data-testid="sides-hint">{sidesHintCopy({ symmetry: layoutSymmetry, sidesMirrored: sidesMirrored !== false })}</p>
                   </>}
                   <span className="sr-only" id="pattern-section-order-help">Drag to reorder, or use the Up and Down keys. Display order only.</span>
                   <div className="pm-section-list" data-shared-pair={sectionGroups.length === 2 && sectionGroups.every(group => group.kind === 'single')
                     && displayedSectionRows[0]?.id === ALL_SECTIONS_TARGET_ID && Boolean(displayedSectionRows[0].patternId) || undefined} data-testid="pattern-section-list" aria-label="Pattern target sections" ref={sectionListRef} hidden={comp ? true : undefined}>
                     {(() => {
                     const allRow = displayedSectionRows.find(row => row.id === ALL_SECTIONS_TARGET_ID);
                     const renderSectionEntry = (row, index, group = null) => {
                       const target = sectionTargets.find(item => item.id === row.id);
                       const sidesMeta = showSides ? sectionMetaCopy({ target, symmetry: layoutSymmetry, strips, ledCount: row.pixelCount }) : null;
                       const rowLabel = showSides ? sectionLabelCopy({ target, symmetry: layoutSymmetry }) || row.label : row.label;
                       const shortLabel = group?.kind === 'family' && row.shortLabel && rowLabel === row.label && rowLabel.endsWith(row.shortLabel) ? row.shortLabel : rowLabel;
                       const labelPrefix = rowLabel.slice(0, rowLabel.length - shortLabel.length);
                       const selected = !handoffInvalid && row.id === selectedTarget?.id;
                       const canReorder = row.id !== ALL_SECTIONS_TARGET_ID;
                       const palette = tintPaletteForLook(REAL_PATTERN_BY_ID.get(row.patternId)?.pal || customPatternById.get(row.patternId)?.pal, row.look);
                       const paletteFill = palette?.length > 1 ? `linear-gradient(90deg, ${palette.join(', ')})` : palette?.[0];
                       return <div
                         key={row.id}
                         className={`pm-section-entry${selected ? ' on' : ''}${patternDropTargetId === row.id ? ' is-pattern-drop-target' : ''}`}
                         data-section-order-id={canReorder ? row.id : undefined}
                         data-drop-target={sectionDropTarget === row.id || undefined}
                         onDragOver={event => {
                           if (!canDropPattern(event, target)) return;
                           event.preventDefault();
                           event.dataTransfer.dropEffect = 'copy';
                           setPatternDropTargetId(row.id);
                         }}
                         onDragLeave={event => {
                           if (!event.currentTarget.contains(event.relatedTarget)) {
                             setPatternDropTargetId(previous => previous === row.id ? '' : previous);
                           }
                         }}
                         onDrop={event => {
                           if (!canDropPattern(event, target)) return;
                           event.preventDefault();
                           dropPatternOnSection(event, target);
                         }}
                       ><button
                         type="button"
                         ref={node => { if (node) sectionRowRefs.current.set(row.id, node); else sectionRowRefs.current.delete(row.id); }}
                         data-testid={`section-target-${row.id}`}
                         className={`pm-section-item${selected ? ' on' : ''}`}
                         aria-pressed={selected}
                         onClick={() => chooseSectionLook(target)}
                       >
                         <span className="pm-section-identity"><strong title={rowLabel}>{labelPrefix && <span className="sr-only">{labelPrefix}</span>}{shortLabel}</strong><small data-testid={sidesMeta ? `section-meta-${row.id}` : undefined}>{sidesMeta || (row.id === ALL_SECTIONS_TARGET_ID ? `${row.pixelCount} LEDs` : <>{row.routeLabel || 'Output not mapped'} · <span className="pm-led-count">{row.pixelCount} LEDs</span></>)}</small></span>
                         <span className="pm-section-look">
                           {paletteFill && <span className="pm-section-palette" data-pattern-id={row.patternId} style={{ background: paletteFill }} title={`${row.lookLabel} palette`} aria-hidden="true" />}
                           <SectionPatternName row={row} all={allRow} />
                         </span>
                         {row.routeLabel && <span className="sr-only" data-testid={`section-gpio-${row.id}`}>{row.routeLabel}</span>}
                       </button>{canReorder && sectionCount > 1 && (
                         <button
                           type="button"
                           className="pm-section-grip"
                           aria-label={`Reorder ${rowLabel}`}
                           aria-describedby="pattern-section-order-help"
                           aria-keyshortcuts="ArrowUp ArrowDown"
                           title="Drag to reorder. Display order only."
                           onPointerDown={event => startSectionDrag(event, row.id)}
                           onPointerMove={moveSectionDrag}
                           onPointerUp={event => endSectionDrag(event, true)}
                           onPointerCancel={endSectionDrag}
                           onLostPointerCapture={endSectionDrag}
                           onKeyDown={event => {
                             if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                             event.preventDefault();
                             nudgeDisplayedSection(row.id, event.key === 'ArrowUp' ? -1 : 1);
                           }}
                         >
                           <span aria-hidden="true">{index + (displayedSectionRows[0]?.id === ALL_SECTIONS_TARGET_ID ? 0 : 1)}</span>
                         </button>
                       )}</div>;
                     };
                     const positions = new Map(displayedSectionRows.map((row, index) => [row.id, index]));
                     return <>
                       {allRow && renderSectionEntry(allRow, positions.get(allRow.id))}
                       {sectionGroups.map(group => (
                         <div key={group.id} className="pm-section-group" data-group-kind={group.kind} data-group-size={group.rows.length} role="group" aria-label={group.label}>
                           {group.kind === 'family' && <span className="pm-section-group-label" title={`${group.label} · ${group.rows.length} sections`}><b>{group.label}</b><small>{group.rows.length}</small></span>}
                           <div className="pm-section-group-cells">{group.rows.map(row => renderSectionEntry(row, positions.get(row.id), group))}</div>
                         </div>
                       ))}
                     </>; })()}
                   </div>
                  {selectedTarget?.kind === 'section' && !isSideTarget(selectedTarget, layoutSymmetry) && sectionGpioLabels.get(selectedTarget.id)?.includes(' · ') &&
                    <p className="pm-section-help" data-testid="section-spans-gpios">
                      This section spans {sectionGpioLabels.get(selectedTarget.id)}; these GPIOs share this section&apos;s pattern.{' '}
                      <button type="button" className="wordlink" data-testid="open-spanning-section-in-layout"
                              onClick={() => { selectStrip(selectedTarget.stripId); window.location.hash = '#screen=layout&mode=draw'; }}>
                        Open this strip in Layout
                      </button>{' '}to make separate named sections. If Add split is unavailable, adjust its Advanced wiring runs first.
                    </p>}
                  </div>
                  <div className="pm-section-footer">
                    {selectedTarget?.kind === 'section' && !handoffInvalid && (() => {
                      const row = displayedSectionRows.find(item => item.id === selectedTarget.id);
                      const group = sectionGroups.find(item => item.rows.some(entry => entry.id === selectedTarget.id));
                      if (!row) return null;
                      return <p className="pm-section-detail" data-testid="selected-section-detail">
                        <strong>{group?.kind === 'family' ? `${group.label} / ${group.rows.find(entry => entry.id === row.id)?.shortLabel || row.label}` : targetLabel(selectedTarget)}</strong>
                        <span>{row.lookLabel || 'No pattern'}</span>
                        <span>{row.routeLabel || 'Output not mapped'}</span>
                        <span>{row.pixelCount} LEDs</span>
                      </p>;
                    })()}
                    {flashNote?.sequence === livePreviewSeq.current && <span className="pm-cardholds" role="status">{flashNote.text}</span>}
                    {layoutHasLights && !previewCue && cardHoldsLine && <span className="pm-cardholds" data-testid="card-holds" title={cardHoldsLine}>{cardHoldsLine}</span>}
                    <button
                      type="button"
                      className="wordlink"
                      // Arriving from a Layout section, the way back comes first, whatever
                      // the section count (90916add's order, lost in the 17 Nov merge
                      // c365d5fe; layout-section-overview.spec.ts:7).
                      data-testid={layoutReturnStrip ? 'return-to-layout-section' : sectionCount <= 1 ? 'divide-in-layout' : 'edit-section-layout'}
                      onClick={openSectionLayout}
                    >{layoutReturnStrip ? 'Back to Layout' : sectionCount <= 1 ? 'Divide in Layout' : 'Edit layout'}</button>
                    {selectedGroup && <button type="button" className="wordlink" data-testid="use-on-group" onClick={useLookOnGroup}>Copy to rest of {selectedGroup.label}</button>}
                    {showCopyToSections && <button type="button" className="wordlink" data-testid="stack-copy-open" onClick={() => { setCopyToSectionsOpen(true); setCopyDestinations([]); }}>Copy settings to sections…</button>}
                  </div>
                  {copyToSectionsOpen && <div className="project-stack-copy" data-testid="stack-copy-panel">
                    <strong>Copy {targetLabel(selectedTarget)} settings to:</strong>
                    {sectionTargets.filter(target => target.kind === 'section' && target.id !== selectedTargetId).map(target => <label key={target.id}>
                      <input type="checkbox" checked={copyDestinations.includes(target.id)} onChange={event => setCopyDestinations(previous => event.target.checked ? [...previous, target.id] : previous.filter(id => id !== target.id))} />{targetLabel(target)}
                    </label>)}
                    <button type="button" className="btn" disabled={!copyDestinations.length} onClick={copySettingsToSections}>Copy settings</button>
                    <button type="button" className="btn" onClick={() => setCopyToSectionsOpen(false)}>Cancel</button>
                  </div>}
                </div>
                <div className="pm-notices">{pieceNotices}</div>
                </div>
                {layersMode && <div className="pl-comps" data-testid="patterns-comps"><CompsGrid key={`${projectId}:${projectLifecycle.generation}`} state={{ strips, gpioColors: compsGpioColors, offered: offeredRows }} showTarget pinOpen={!onPhone} onChooseComp={observeCompChoice} onAll={toggleCompBoards} allShown={boardsOpen} hasEarlierLooks={shelfLooks.length > 0}/></div>}
                </div>

                <div className="pm-library-col" data-pane={paneTab || 'library'}>
                {onRoomTabChange && <PatternTabs tab={roomTab === 'stacks' ? '' : roomTab} onTab={onRoomTabChange}/>}
                {paneTab && !layersMode && <p className="pt-empty">Add a strip in Layout to get pattern ideas.</p>}
                {paneTab && layersMode && <IdeasPanel groupings={arrangements} groupingId={compId} refs={targetRefs} place={targetName} arrangement={onPhone ? undefined : compNameOpen} piece={pieceOnTiles} playlist={standaloneController?.playlist}
                  update={updateArrangements} onOpenFull={() => { window.location.hash = '#screen=look-design'; }}/>}
                {expandedStackId !== null && libraryTab === 'stacks' && (
                  <div className="project-stack-inline-editor" id="stack-editor" ref={stackEditorRef}>
                    {stackSavePanel}
                  </div>
                )}

                {/* browse */}
                 <div className={`pm-browse ${libraryTab === 'patterns' ? 'is-pattern-library' : 'is-stack-library'}`} data-testid="pattern-library" ref={bankRef} tabIndex={-1} hidden={Boolean(paneTab)} inert={handoffInvalid ? '' : undefined} onKeyDown={event => { if (event.key === 'Escape' && bankOriginRef.current) { sectionRowRefs.current.get(bankOriginRef.current)?.focus(); bankOriginRef.current = null; } }}>
                  {/* Saved looks sit beside Patterns as one compact pair of chips; both stay reachable. */}
                  {!(layersMode && libraryTab === 'patterns') && <div className="project-stack-library-head">
                    {layersMode ? <strong className="pl-library-name">All comps</strong> : <StackLibraryTabs scope="lighting-library" label="Lighting library" value={libraryTab} onChange={setLibraryTab} lookCount={savedLooks.length + playingComps(arrangements).length} patternsLabel="Patterns" />}
                    {libraryTab === 'stacks' && !layersMode && newLookButton()}
                  </div>}
                  {expandedStackId === null && (scratchError || /could not|wait for|error/i.test(lookSaveState)) && <p className="project-stack-launch-error" role="alert">{scratchError || lookSaveState}</p>}
                  {libraryTab === 'patterns' && expandedStackId !== null && <div className="project-stack-howto"><button type="button" className="wordlink" data-testid="stack-return-save" onClick={() => setLibraryTab('stacks')}>Back to look</button></div>}
                  {libraryTab === 'stacks' ? <div className="project-stack-library" role="tabpanel" id={stackLibraryPanelId('lighting-library', 'stacks')} aria-label="Saved looks">
                    {!layersMode && <label className="search"><span className="sr-only">Search saved looks</span>{I.search}<input value={stackSearch} onChange={event => setStackSearch(event.target.value)} placeholder={`Search looks in ${projectName || 'this project'}`} /></label>}
                    <CompShelf groupings={arrangements} update={updateArrangements}
                               standaloneController={standaloneController} setStandaloneController={setStandaloneController}
                               selectedId={compId} onSelect={(id, columnId, event) => {
                                 if (!id) return;
                                 observeCompChoice(id, columnId, event);
                                 updateArrangements(current => openComp(current, id, columnId));
                               }} segments={patternPreviewSegments} twins={twins} viewBox={viewBox}
                               previewOptions={compPreviewOptions} stripName={id => strips.find(strip => strip.id === id)?.name || id}/>
                    {layersMode && shelfLooks.length > 0 && <h3 className="pm-cards-group" data-testid="earlier-looks">Earlier looks</h3>}
                    <div className="project-stack-shelf">
                      {shelfLooks.filter(saved => saved.label.toLowerCase().includes(stackSearch.toLowerCase())).map(saved => {
                        const summary = summarizeProjectStack(saved, targetsForSavedLook(saved));
                        const compatibility = getProjectStackCompatibility(saved);
                        const useCount = playlist.filter(item => item.lookId === saved.id).length;
                        return <article key={saved.id} className={`project-stack-card${saved.id === activeLookId ? ' is-active' : ''}`} data-testid="project-stack-card" data-stack-id={saved.id}
                          onClick={event => {
                            if (saved.id !== activeLookId) activateStackCardControl(event, '.project-stack-name-button');
                          }}>
                          <button type="button" className="project-stack-name-button project-stack-card-head" aria-label={`Select ${saved.label}`} aria-pressed={saved.id === activeLookId} onClick={() => selectSavedStack(saved, summary.review.needsReview)}>
                            <strong>{saved.label}</strong>
                            <small>{summary.sections.length} {summary.sections.length === 1 ? 'section' : 'sections'}</small>
                          </button>
                          <div className="project-stack-art" aria-hidden="true">
                            <LookArtwork segments={lookArtSegments} viewBox={viewBox} colorsForTarget={id => {
                              const section = summary.sections.find(item => item.id === id);
                              if (!section || ['off', 'blackout'].includes(section.patternId) || Number(section.look?.brightness) === 0) return null;
                              return tintPaletteForLook(REAL_PATTERN_BY_ID.get(section.patternId)?.pal || adaptPattern(section.patternId)?.pal || null, section.look);
                            }} />
                          </div>
                          <div className="project-stack-thumbnails" aria-label={`${saved.label} section colors`}>{summary.sections.map(section => {
                            const off = ['off', 'blackout'].includes(section.patternId) || Number(section.look?.brightness) === 0;
                            const palette = tintPaletteForLook(REAL_PATTERN_BY_ID.get(section.patternId)?.pal || adaptPattern(section.patternId)?.pal || ['#8398aa'], section.look);
                            const colors = Array.isArray(palette) && palette.length ? palette : ['#8398aa'];
                            const gradient = off ? '#252b30' : `linear-gradient(135deg, ${colors.join(', ')})`;
                            return <span key={section.id} role="img" className={`project-stack-thumbnail${off ? ' is-off' : ''}`} style={{ '--stack-gradient': gradient }} title={`${section.label}: ${off ? 'Off' : patternNameFor(section.patternId)}`} aria-label={`${section.label}: ${off ? 'Off' : patternNameFor(section.patternId)}`} />;
                          })}</div>
                          <div className="project-stack-card-actions">
                            <button type="button" className="btn" disabled={!compatibility.ok || summary.review.needsReview} aria-label={`Preview ${saved.label}`} onClick={() => selectSavedStack(saved, summary.review.needsReview, 'preview')}>Preview</button>
                            <button type="button" className="btn" aria-label={`Edit ${saved.label}`} aria-expanded={expandedStackId === saved.id} aria-controls="stack-editor" onClick={() => selectSavedStack(saved, summary.review.needsReview, 'edit')}>Edit</button>
                            {selectedTarget?.kind === 'section' && <button type="button" className="btn project-stack-use-section" data-testid="stack-use-on-section" disabled={!compatibility.ok || summary.review.needsReview || !canUseSavedLookOnSection(saved)} aria-label={`Use ${saved.label} on ${targetLabel(selectedTarget)} only`} title={`${targetLabel(selectedTarget)} takes its settings from this look. Other sections keep theirs.`} onClick={() => useSavedLookOnSection(saved)}>Use on {targetLabel(selectedTarget)}</button>}
                            {useCount ? <span className="project-stack-in-playlist" role="status" aria-label="In timeline">Timeline</span> : <button type="button" className="btn" disabled={!compatibility.ok || summary.review.needsReview} aria-label={`Add ${saved.label} to timeline`} onClick={() => setSavedLookInPlaylist(saved, true)}>Timeline</button>}
                          </div>
                          {!compatibility.ok && <div className="project-stack-card-warning">{compatibility.reason}</div>}
                          {(expandedStackId !== saved.id || libraryTab !== 'stacks') && renderSectionFix(saved, { source: 'library', testId: 'stack-card-section-fix', focusAfterUpdate: button => {
                            const card = button.closest('article');
                            return () => card?.querySelector('.project-stack-name-button')?.focus({ preventScroll: true });
                          } })}
                          {sectionFixResult('library', saved.id)}
                        </article>;
                      })}
                      {!savedLooks.length && !layersMode && <div className="project-stack-empty">
                        <strong>No saved looks yet</strong>
                        <span>{sectionCount ? `Includes ${sectionCount} ${sectionCount === 1 ? 'section' : 'sections'} in this project.` : 'Includes the whole piece in this project.'}</span>
                        <button type="button" className="btn primary" data-testid="save-current-look" disabled={lookSaveDisabled || handoffInvalid} onClick={savePreset}>Save current look</button>
                      </div>}
                    </div>
                  </div> : <div className="pm-pattern-bank" role="tabpanel" id={stackLibraryPanelId('lighting-library', 'patterns')} aria-labelledby={stackLibraryTabId('lighting-library', 'patterns')}>
                  <div className="pm-bank-bar">
                  <div className={foldContext ? 'sr-only' : 'pm-bank-context'}><p className="pm-bank-scope" data-testid="pattern-bank-scope">
                    <strong>{handoffInvalid ? 'Choose a current section' : `Editing: ${selectedTarget?.kind === 'section'
                      ? `${targetLabel(selectedTarget)}${sectionGpioLabels.get(selectedTarget.id) ? ` · ${sectionGpioLabels.get(selectedTarget.id)}` : ''}`
                      : 'All sections'}`}</strong>
                    {handoffInvalid ? ' · Layout changed; select a section above to continue.' : <span className="sr-only">{selectedTarget?.kind === 'section'
                      ? 'A pattern choice changes only this section; the others keep their patterns.'
                      : 'A pattern choice gives every section the same pattern.'}</span>}
                    {bankOriginId && !handoffInvalid && <button type="button" className="wordlink pm-back-sections" data-testid="back-to-sections" onClick={() => { const row = sectionRowRefs.current.get(bankOriginId); row?.scrollIntoView({ block: 'nearest' }); row?.focus(); bankOriginRef.current = null; setBankOriginId(''); }}>Done choosing</button>}
                  </p>
                  {sectionCount > 1 && selectedTarget?.kind === 'section' && <button type="button" className="wordlink pm-apply-all" data-testid="use-on-every-section" onClick={useLookOnEverySection}>Apply to all sections</button>}

                  {/* Was: a "Preview taps on the LED card" checkbox. There is no
                      moment in this screen's job where a tap should not reach the
                      card — it is the scratchpad for trying patterns on the real
                      strip — and an off checkbox only produced taps that looked
                      broken. Every tap sends. */}
                    <span className="pm-saved" data-testid="physical-preview-status">{previewDiffers && !cardBlackedOut && !preview.held
                      ? `Playing ${patternNameFor(cardPlayingId)} on the card`
                      : preview.label}</span>
                  </div>
                  <div className="sec-h"><span className="m">{playlistSize} in timeline</span>
                    <div className="pm-ledmode" role="group" aria-label="Swatch style">
                      {hasPlacedLights && <button type="button" aria-pressed={ledMode === 'shape'}
                              className={ledMode === 'shape' ? 'on' : undefined}
                              data-testid="led-mode-shape"
                              onClick={() => chooseLedMode('shape')}>Shape</button>}
                      <button type="button" aria-pressed={ledMode === 'beads'}
                              className={ledMode === 'beads' ? 'on' : undefined}
                              onClick={() => chooseLedMode('beads')}>Beads</button>
                      <button type="button" aria-pressed={ledMode === 'gradient'}
                              className={ledMode === 'gradient' ? 'on' : undefined}
                              onClick={() => chooseLedMode('gradient')}>Gradient</button>
                    </div>
                  </div>
                  </div>
                  <div className="pm-bank-filters">
                  <div className="pl-searchrow">
                  <div className="search">{I.search}<input ref={patternSearchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${filtered.length === 1 ? '1 pattern' : `${filtered.length} patterns`}`} aria-label="Search patterns" /></div>
                  <button type="button" className={`pl-icon-btn${starOnly ? ' on' : ''}`} aria-pressed={starOnly} data-testid="patterns-star-filter" title="Only patterns in the Timeline" aria-label="Only patterns in the Timeline" onClick={() => setStarOnly(on => !on)}>{STAR_ICON}</button>
                  <SwatchFilter className="pl-icon-btn" testId="patterns-feel-filter" selected={feelFilters} onChange={setFeelFilters} facetsList={() => ALL.map(tileFacets)} />
                  {!layersMode && newLookButton()}
                  </div>
                  <PatternCategories categories={PATTERN_CATS.filter(c => c.id !== 'mix')} selected={cat} onSelect={setCat} />
                  </div>
                  {/* This refusal now floats (see the 'pattern-gate-notice'
                      effect above) instead of living in document flow here,
                      so it no longer needs scrolling into view when the hero
                      status is off-screen — it is always visible. */}
                  {layersMode && cat === 'all' && !starOnly && !feelFilters.size && <YoursShelf groupings={arrangements} selectedId={targetSwatchId} piece={ledMode === 'shape' ? pieceOnTiles : null} query={q}
                    onPick={id => updateArrangements(current => playOnRows(current, compId, targetRefs, id))}/>}
                  <div className={`pm-cards${tileShape === 'square' ? ' is-square' : ''}`}>
                     {filtered.slice(0, shownCount).map((p, index) => {
                       const selectedTile = layersMode && tileFitsCell(p) ? p.id === targetPatternId : p.id === selId;
                       const cardInPlaylist = inPlaylist(p);
                       const savedMix = p.mix ? findSavedLook(p.id) : null;
                       const mixPairs = Object.entries(savedMix?.sectionLooks || {}).map(([id, sectionLook]) => {
                         const section = sectionTargets.find(target => target.id === id);
                         const tuning = [];
                         if (sectionLook?.brightness !== savedMix?.defaultLook?.brightness && Number.isFinite(Number(sectionLook?.brightness))) tuning.push(`${Math.round(sectionLook.brightness * 100)}%`);
                         if (sectionLook?.speed !== savedMix?.defaultLook?.speed && Number.isFinite(Number(sectionLook?.speed))) tuning.push(`${Number(sectionLook.speed).toFixed(1)}×`);
                         if (sectionLook?.customHue !== savedMix?.defaultLook?.customHue) tuning.push('tuned color');
                         return `${section?.label || id}: ${patternNameFor(sectionLook?.patternId)}${tuning.length ? ` (${tuning.join(', ')})` : ''}`;
                       });
                       const mixSummary = (savedMix?.patternLabRecipe?.layers?.length || 0) > 0
                         ? 'Layered look · open in Lab for the full design'
                         : savedMix?.projectOnly
                           ? 'Lab design · open in Lab for the full design'
                           : (mixPairs.length ? mixPairs.slice(0, 2).join(' · ') : `${patternNameFor(savedMix?.defaultLook?.patternId)} on all sections`);
                       return (<React.Fragment key={`${p.mix ? 'mix' : 'pattern'}:${p.id}`}>
                    {cat === 'signature' && p.group && p.group !== filtered[index - 1]?.group && <h3 className="pm-cards-group">{p.group}</h3>}
                    <div className="pmcard-wrap">
                      <button
                        type="button"
                        className={"pmcard" + (selectedTile ? " on" : "") + (cardInPlaylist ? " in-playlist" : "")}
                        data-pattern-id={p.id}
                        data-testid={`pattern-tile-${p.id}`}
                        aria-pressed={selectedTile}
                        draggable={!p.mix && !editingColorJourney}
                        onDragStart={event => {
                          if (p.mix || editingColorJourney) return;
                          event.dataTransfer.effectAllowed = 'copy';
                          event.dataTransfer.setData(PATTERN_DRAG_TYPE, p.id);
                        }}
                        onDragEnd={() => setPatternDropTargetId('')}
                        onClick={event => { tryTile(''); pressPatternTile(p, event); }}
                        onPointerMove={event => { if (event.pointerType === 'mouse' && pointerMoved(event) && layersMode && tileFitsCell(p)) tryTile(p.id); }}
                        onPointerLeave={() => tryTile('')}
                        title={layersMode && !tileFitsCell(p) ? 'Plays on the whole piece, not in a comp cell' : undefined}
                      >
                        {selectedTile && <svg className="pmcard-check" aria-hidden="true" viewBox="0 0 16 16"><path d="M3 8 6.5 11.5 13 5" /></svg>}
                        {/* Speed rides the LED window's top-right corner; the
                            playlist star takes the row slot it used to hold.
                            Speed is a property of the preview you are looking
                            at, the star is the action — each now sits where it
                            belongs. */}
                        {/* The tempo used to ride the tile's top-right corner. It reads
                            as a caption on the pattern, not a label on the picture, so it
                            sits with the name alongside the mood the pattern is filed
                            under — the two facts you sort by. */}
                        <div className="pmcard-led" data-led-mode={ledMode}
                             onMouseEnter={() => setHoverTileId(p.id)} onMouseLeave={() => setHoverTileId(id => (id === p.id ? '' : id))}>
                          {ledMode === 'shape'
                            ? <PatternShapeTile patternId={p.id} palette={p.pal} piece={pieceOnTiles} live={p.id === playingId || p.id === hoverTileId}
                                waitForPicture={waitForPicture} fallback={<LedRow pal={p.pal} n={11} mode="gradient" />} />
                            : <LedRow pal={p.pal} n={11} mode={ledMode} />}
                        </div>
                        <div className="pmcard-row">
                          <span className="pmcard-nm">{p.label}</span>
                          {p.mix && <span className="mixtag">{p.projectOnly ? 'Lab only' : 'mix'}</span>}
                          {cardLacksCapability(p.requiresCapability, connected, cardLink, p.requiresCapabilityLevel) && <span className="mixtag" data-testid="pattern-needs-card-update">Needs card update</span>}
                        </div>
                       </button>
                         {savedMix && <div className="pm-mix-summary" title={mixPairs.join(' · ') || mixSummary} data-testid={`saved-mix-summary-${savedMix.id}`}>{mixSummary}</div>}
                         {mixPairs.length > 2 && <details className="pm-mix-details"><summary>All {mixPairs.length} section looks</summary><p>{mixPairs.join(' · ')}</p></details>}
                         {/* Rides the top-right corner of the card's LED window
                            instead of a full-width row underneath it. Same tap
                            target, ~33px less height per card. Icon-only at
                            rest; the label slides out on hover/focus, where
                            there is room for it to explain itself. */}
                        {!p.projectOnly && <button
                          type="button"
                          aria-pressed={cardInPlaylist}
                          aria-label={cardInPlaylist ? `Remove ${p.label} from timeline` : `Add ${p.label} to timeline`}
                          title={cardInPlaylist ? "In timeline, tap to remove" : "Add to timeline"}
                          className={"pmcard-pl" + (cardInPlaylist ? " on" : "")}
                          onClick={(e) => togglePl(p, e)}
                        >
                          <span className="pmcard-pl-pill">
                            <svg viewBox="0 0 24 24" className="plstar" aria-hidden="true"><path d="M12 3l2.6 5.6 6 .7-4.4 4.1 1.2 6L12 16.8 6.6 19.4l1.2-6L3.4 9.3l6-.7z" /></svg>
                            <span className="pmcard-pl-lab">{cardInPlaylist ? "In timeline" : "Timeline"}</span>
                          </span>
                        </button>}
                    </div>
                    </React.Fragment>);
                    })}
                    {!filtered.length && <div className="pm-no-matches">
                      <span role="status">No matching patterns</span>
                      <button type="button" className="btn" onClick={() => {
                        setQ('');
                        setCat('all');
                        setFeelFilters(new Set());
                        setStarOnly(false);
                        patternSearchRef.current?.focus();
                      }}>Clear search and filters</button>
                    </div>}
                    {/* The sentinel lives inside the scrolling grid, so reaching
                        the end of the patterns is what brings it into view. Left
                        outside, it sat permanently on screen under the grid and
                        scrolling never loaded more. */}
                    {filtered.length > shownCount &&
                      <div className="pm-showmore" ref={patternSentinelRef} data-testid="patterns-sentinel">
                        <button type="button" className="btn ghost-sm" data-testid="patterns-show-more" onClick={() => setVisibleCount((c) => c + PATTERN_PAGE)}>
                          Show {Math.min(PATTERN_PAGE, filtered.length - visibleCount)} more
                        </button>
                        <button type="button" className="pm-showall" data-testid="patterns-show-all" onClick={() => setVisibleCount(filtered.length)}>
                          Show all {filtered.length}
                        </button>
                      </div>
                    }
                  </div>
                  </div>}
                  <div role="tabpanel" id={stackLibraryPanelId('lighting-library', libraryTab === 'stacks' ? 'patterns' : 'stacks')} hidden />
                </div>

                </div>

              </section>

              {/* ASIDE */}
              <aside className={`pm-aside${comp ? ' is-comp' : ''}`}>
                 {comp && <PatternsDock groupings={arrangements} groupingId={compId} refs={targetRefs} place={targetName} nameOf={nameOfRow} stripIds={stripIdList}
                                        playlist={standaloneController?.playlist} update={updateArrangements} lookOf={lookOnStrip} onSelect={ref => selectRows([ref])}/>}
                 <div className="pm-instrument" data-testid="pattern-instrument" inert={handoffInvalid ? '' : undefined}>
                <div className="card pm-pane pm-tune-pane">
                  {/* Every panel in this vocabulary opens with a header bar and
                      a status light — that is what makes it read as a module
                      rather than a stack of controls. The tuning pane was the
                      one panel on this screen with no head at all, so four
                      faders floated between two headed modules. */}
                  <div className="sec-h pm-tuning-scope" data-testid="pattern-tuning-scope">
                    <span className="t">Tune · {tuningScope}</span><span className="m">{tuningPattern}</span>
                  </div>
                  {/* color picker (drives the live custom hue/sat) */}
                  <div className="pm-hue">
                    <div className="pm-hue-lab"><span>Hue</span><span className="hv" data-testid="look-hue-readout">{hueDeg}°</span></div>
                    <input className="lw pm-huerange" type="range" min="0" max="255" step="1" value={look.customHue} style={{ '--pm-hue-thumb': colorHex }} data-testid="look-hue-slider" aria-label="Hue" onChange={(e) => updatePreviewLook({ customHue: parseInt(e.target.value) })} />
                    <input type="color" value={colorHex} data-testid="look-color-picker" aria-label="Pick color" onChange={(e) => updatePreviewLook(hexToCardColor(e.target.value, look))} style={{ position: 'absolute', inset: '0 auto auto 0', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
                  </div>
                  <Slider k="Saturation" hint="How much color" v={`${satPct}%`} value={look.customSaturation} min={0} max={255} step={1} testId="look-saturation" onChange={(customSaturation) => updatePreviewLook({ customSaturation })} />
                  <Slider k="Brightness" hint="Overall output level" v={`${briPct}%`} value={look.brightness} min={0.05} max={1} step={0.01} testId="look-brightness" onChange={(brightness) => updatePreviewLook({ brightness })} />
                  <Slider k="Speed" hint="How fast it moves" v={`${spd.toFixed(2)}×`} value={speedSlider} min={LOOK_SPEED_SLIDER_MIN} max={LOOK_SPEED_SLIDER_MAX} step={1} testId="look-speed" onChange={(position) => updatePreviewLook({ speed: sliderValueToLookSpeed(position) })} />
                  <PaceLine prefix="comp" look={look} testIds={false} onChange={updatePreviewLook} />
                  <button
                    type="button"
                    className="btn"
                    data-testid="open-pattern-lab"
                    onClick={openLookInLab}
                  >
                    Sculpt in Lab
                  </button>
                  <button type="button" className="btn" data-testid="open-live-show" onClick={() => { window.location.hash = '#screen=show'; }}>Open the live show</button>
                </div>
                </div>

                <div className="card pm-pane">
                  <div className="sec-h"><span className="t">Color</span><button type="button" className="pm-reset" data-testid="look-reset" onClick={() => updatePreviewLook({ brightness: DEFAULT_CARD_VISUAL_LOOK.brightness, speed: DEFAULT_CARD_VISUAL_LOOK.speed, customHue: DEFAULT_CARD_VISUAL_LOOK.customHue, customSaturation: DEFAULT_CARD_VISUAL_LOOK.customSaturation, hueShift: DEFAULT_CARD_VISUAL_LOOK.hueShift, customBreathe: false, breatheLowerPct: 85, breatheUpperPct: 100, breatheCycleSeconds: 9, customDrift: false })}>Reset</button></div>
                  <div className="pm-palette">
                    <span className="pm-palrow">{displayPattern.pal.map((c, i) => {
                      const h = c.replace('#', '');
                      const px = [{ r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) }];
                      applyLookColorModifiers(px, 0, look);
                      const cc = px[0];
                      return <span key={i} style={{ background: `rgb(${cc.r},${cc.g},${cc.b})` }} />;
                    })}</span>
                    <div className="pm-palmeta"><strong>{selectedDisplayLabel}</strong><span>{SPEED_WORDS[displayPattern.sp] || displayPattern.sp} · {displayPattern.cat}</span></div>
                  </div>

                  {/* Advanced: Breathe / Drift + Hue-shift, tucked in the mockup idiom */}
                  <details className="pmx-advanced">
                    <summary><span>Advanced</span><span className="pmx-advanced-summary" data-testid="breathe-summary">{breatheSummary}</span></summary>
                    <div className="pmx-advanced-body">
                      <div className="pmx-switches">
                        <label><input type="checkbox" checked={look.customBreathe} onChange={(e) => updatePreviewLook({ customBreathe: e.target.checked })} /> Breathe</label>
                        <label><input type="checkbox" checked={look.customDrift} onChange={(e) => updatePreviewLook({ customDrift: e.target.checked })} /> Drift</label>
                      </div>
                      {look.customBreathe && <div className="pmx-breathe-controls">
                        <Slider k="Lower brightness" hint="Dimmest point" v={`${look.breatheLowerPct}%`} value={look.breatheLowerPct} min={0} max={look.breatheUpperPct} step={1} testId="breathe-lower" onChange={(breatheLowerPct) => updatePreviewLook({ breatheLowerPct })} />
                        <Slider k="Upper brightness" hint="Brightest point" v={`${look.breatheUpperPct}%`} value={look.breatheUpperPct} min={look.breatheLowerPct} max={100} step={1} testId="breathe-upper" onChange={(breatheUpperPct) => updatePreviewLook({ breatheUpperPct })} />
                        <Slider k="Cycle" hint="Seconds per breath" v={`${look.breatheCycleSeconds}s`} value={look.breatheCycleSeconds} min={4} max={30} step={1} testId="breathe-cycle" onChange={(breatheCycleSeconds) => updatePreviewLook({ breatheCycleSeconds })} />
                      </div>}
                      <Slider k="Hue shift" hint="Rotates the palette" v={String(look.hueShift)} value={look.hueShift} min={-128} max={128} step={1} testId="look-hue-shift" onChange={(hueShift) => updatePreviewLook({ hueShift })} />
                    </div>
                  </details>
                </div>

                <div className="card pm-pane">
                  <div className="sec-h"><span className="t">Geometry</span><span className="m">{GEOMETRY.find((g) => g.id === geo).label}</span></div>
                  <div className="geo-seg">
                    {GEOMETRY.map((g) => <button key={g.id} className={geo === g.id ? "on" : ""} onClick={() => updateGeo(g.id)}>{g.id === "mirror" && I.mirror}{g.label}</button>)}
                  </div>
                  {geo !== "none" && (
                    <>
                      <div className="pm-geo-stage">
                        <PatternPreview
                          strips={strips}
                          twins={twins}
                          hidden={hidden}
                          symmetry={layoutSymmetry}
                          sidesMirrored={sidesMirrored}
                          viewBox={viewBox}
                          svgText={svgText}
                          patternId={selId}
                          playing={true}
                          palette={sel.pal}
                          params={patternParams?.[selId] || {}}
                          patternParamsById={patternParams}
                          bpm={bpm}
                          masterSpeed={look.speed}
                          masterBrightness={look.brightness}
                          masterSaturation={look.customSaturation / 255}
                          masterHueShift={look.hueShift / 255}
                          gammaEnabled={gammaEnabled}
                          gammaValue={gammaValue}
                          symSettings={symSettings?.enabled ? symSettings : null}
                          symOverlay={geo !== "none" && Boolean(symSettings?.enabled)}
                          onSymChange={patchGeo}
                          glow={1.1}
                          dotSize={3}
                          motionSmoothing="soft"
                          targetFps={30}
                        />
                      </div>
                      {geo === "mandala" && (
                        <>
                          <div className="geo-lab">Petals</div>
                          <div className="geo-seg geo-counts" aria-label="Mandala petals">
                            {[3, 4, 5, 6, 8, 12].map((c) => (
                              <button key={c} className={(symSettings.count || 8) === c ? "on" : ""} data-testid={`geo-petals-${c}`} onClick={() => patchGeo({ type: "radial", count: c })}>{c}</button>
                            ))}
                          </div>
                          <Slider k="Rotate" hint="Turns the symmetry" v={`${Math.round((symSettings.phase || 0) * 100)}%`} value={Math.round((symSettings.phase || 0) * 100)} min={0} max={100} step={1} testId="geo-rotate" onChange={(pct) => patchGeo({ type: "radial", phase: pct / 100 })} />
                        </>
                      )}
                      {geo === "kaleido" && (
                        <>
                          <Slider k="Petals" hint="Mirrored slices" v={String(symSettings.slices || 6)} value={symSettings.slices || 6} min={2} max={16} step={1} testId="geo-slices" onChange={(s) => patchGeo({ type: "kaleido", slices: Math.round(s) })} />
                          <Slider k="Rotate" hint="Turns the symmetry" v={`${Math.round((symSettings.phase || 0) * 100)}%`} value={Math.round((symSettings.phase || 0) * 100)} min={0} max={100} step={1} testId="geo-rotate" onChange={(pct) => patchGeo({ type: "kaleido", phase: pct / 100 })} />
                        </>
                      )}
                      <div className="geo-fit">
                        <button type="button" className="geo-fit-btn" data-testid="geo-fit" onClick={fitGeo}>Fit to my piece</button>
                        <span className="geo-fit-hint">Drag the dot on the preview to move the center.</span>
                      </div>
                    </>
                  )}
                  {/* swatch grid retained as the round color picks (mockup SWATCHES) */}
                  <div className="pm-swatches" aria-label="Color swatches" style={{ marginTop: 8 }}>
                    {SWATCHES.map((sw, i) => {
                      const hue = Math.round((i / (SWATCHES.length - 1)) * 255);
                      return (
                        <button key={i} className={"pm-sw" + (Math.abs(hue - look.customHue) <= 6 ? " on" : "")} style={{ background: `oklch(72% ${cardSaturationToChroma(look.customSaturation)} ${cardHueToDegrees(hue)})` }} title={`Hue ${hue}`} aria-label={`Set hue ${hue}`} onClick={() => updatePreviewLook({ customHue: hue })} />
                      );
                    })}
                  </div>
                </div>

              </aside>
              {panesOn && <PaneDock set={PATTERN_PANES}/>}
            </div>
          </div>
        </div>
      </div>);

  }

export { PatternScreen };
