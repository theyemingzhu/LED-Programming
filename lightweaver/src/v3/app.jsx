/* Studio shell (app.jsx), converted from the v3 mockup to an ES module and
   wired to the real ProjectProvider. The shell chrome (TopBar/Rail/StatusBar)
   keeps the mockup markup; data/handlers are threaded in from project state. */
import { cardStudioHandoffUrl } from '../lib/cardStudioHandoff.js';
import { cardLocalSecureToolForHash, ONLINE_STUDIO_URL, onlineStudioToolUrl } from '../lib/runtimeMode.js';
import { getActiveUsbInspection } from '../lib/usbInspection.js';
import { readFirstRunGuideDone } from '../lib/firstRunGuide.js';
import { cardNeedsTouch } from '../lib/cardNeedsTouch.js';
import { lightsDirector, LIGHTS_LEVEL } from '../lib/lightsDirector.js';
import { confirmedBoardProfile } from '../lib/boardLedPins.js';
import React, { Component, lazy, Suspense, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { FirstInstallCheckSheet } from '../components/card/FirstInstallCheckSheet.jsx';
import { cardChangedSinceSeen } from '../lib/patternGate.js';
import { ProjectProvider, useProject } from '../state/ProjectContext.jsx';
import { CloudLibraryProvider, useCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useArtworkSeenReport } from '../state/useArtworkSend.js';
import { useReadOnlyArtwork } from '../state/useReadOnlyArtwork.js';
import { reachableScreenKeys } from '../lib/artworkSend.js';
import YourPieces from '../components/projects/YourPieces.jsx';
import PieceRemote from '../components/pieces/PieceRemote.jsx';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { guestPieceGate, guestSignInHash, readGuestPiece } from '../lib/guestPiece.js';
import { CUSTOMER_HOME_VIEW, customerScreenKeys, inviteSignInGate, isCustomerHome } from '../lib/customerHome.js';
import PlateHelp from '../components/pieces/PlateHelp.jsx';
import PrivacyHelp from '../components/pieces/PrivacyHelp.jsx';
import { readHelpHash } from '../lib/darkPiece.js';
import { frontDoorSeen, markFrontDoorSeen, namesAbout, namesWelcome, wantsFrontDoor } from '../lib/frontDoor.js';
import { namesPieces } from '../lib/pieceLinks.js';
import { readPendingShareToken } from '../lib/projectShareLanding.js';
import { readStudioAccessVisit } from '../lib/studioAccessLink.js';
import { getArtworkSendNotice, setArtworkSendNotice, subscribeArtworkSendNotice } from '../lib/artworkSendNotice.js';
import { StudioCardStatus, useCardStatus } from '../hooks/useCardStatus.js';
import { useWiringNeedsTest } from '../lib/followState.js';
import { useKeepOnPiece } from '../hooks/useKeepOnPiece.js';
import { finishCardAction, noteCardAction } from '../lib/cardActionTrail.js';
import { beginEditorSave, storedByCard } from '../lib/editorTrail.js';
import { noteEditorRename, prepareEditorSave, registerEditorInput } from '../lib/editorControl.js';
import { cardHoldsDesign, cardSaveHoldsUpdate, stillHoldsDesign } from '../lib/keepOnPiece.js';
import { useWireTestOn } from '../components/layout/wire/wireToolsStore.js';
import { CardConnectionCenter } from '../components/card/CardConnectionCenter.jsx';
import { CardControlDrawer } from '../components/card/CardControlDrawer.jsx';
import { cardEditIntentForPattern } from '../lib/cardCustomerControlContract.js';
import { syncCardEditIntent } from '../lib/cardEditIntent.js';
import { CardTabs } from '../components/card/CardTabs.jsx';
import { CardTabsProvider, useCardTabs } from './CardTabsContext.jsx';
import { useSetupJourney } from '../hooks/useSetupJourney.js';
import { useExpressionPreviewContext } from '../hooks/useExpressionPreviewContext.js';
import { useFirmwareReleaseIdentity } from '../hooks/useFirmwareReleaseIdentity.js';
import { ProjectSaveDialog } from '../components/projects/TopBarProjectDialogs.jsx';
import { ShareLanding } from '../components/projects/ShareLanding.jsx';
import { HomeScreen } from '../components/home/HomeScreen.jsx';
import { ProjectSwitcher } from '../components/home/ProjectSwitcher.jsx';
import { OPEN_PROJECTS_PANEL_EVENT } from '../components/home/homeEvents.js';
import { homePageFromHash, homePieceFromHash, isStudioInvitationRoute, withHomePage, withHomePiece, withoutHome } from '../lib/homeRoute.js';
import {
  fileAccessSupported,
  pickAndWriteNewProjectFile,
  pickProjectFileToOpen,
  rememberProjectFile,
  writeRememberedProjectFile,
  readRememberedProjectFile,
} from '../lib/projectFileHandles.js';
import { downloadJsonFile } from '../lib/downloadFile.js';
import { projectSummary } from '../lib/projectSummary.js';
import { clearStudioGoogleSignInReturn, studioGoogleSignInFrom, studioGoogleSignInOutcome, studioGoogleSignInReturnHash, studioGoogleSignInSaveProject } from '../lib/studioPasswordlessClient.js';
import { BEFORE_ACCOUNT_CHANGE } from '../lib/studioAccountEvents.js';
import { AccountButton, OPEN_SIGN_IN_EVENT, SignInDialog } from '../components/projects/SignInDialog.jsx';
import { NoticeLayer } from '../components/NoticeLayer.jsx';
import { dismissNoticeKey, publishNotice } from '../lib/noticeLayer.js';
import { getCardBridgeState, releaseCardBridge, releaseInheritedBridgeWindowName } from '../lib/cardBridge.js';
import { bootstrapCardHostFromLocation, canPushDirectlyToCard, readStoredCardHost } from '../lib/cardConnection.js';
import { pairDiscoveredCard } from '../lib/cardPairing.js';
import { keepOpenProjectOnCard } from '../lib/cardPicker.js';
import {
  bootstrapBridgeCallback,
  clearStoredBridgeResult,
  createBridgeResultChannel,
  isBridgeCallbackLocation,
  launchBridgeOperation,
  readStoredBridgeResult,
} from '../lib/bridgeLaunch.js';
import { classifyFooterFirmwareStatus, resolveFooterFirmwareInstalled } from '../lib/footerFirmwareStatus.js';
import { getInstallFirmwareEvidence, settleInstallFirmwareVerification, subscribeInstallFirmwareEvidence } from '../lib/installFirmwareEvidence.js';
import {
  connectCardLink,
  disconnectCardLink,
  getCardLinkState,
  isCardLinkConnected,
  isCardLinkUserDisconnected,
  isCardTransportConnected,
  noteCardCheckHold,
  noteCardCheckRelease,
  noteCardRestartPlanned,
  noteCardRestartSettled,
  reportCardStatusEnvelope,
  reportDirectCardStatus,
  resumeCardLink,
  subscribeCardLink,
} from '../lib/cardLink.js';
import { exportProjectToFile, importProjectFromPickedFile, makePortableProject } from '../lib/projectTransfer.js';
import { onLaunchFiles } from '../lib/installApp.js';
import { useInstallApp } from '../hooks/useInstallApp.js';
import { projectCopyKind } from '../lib/projectCopyLabel.js';
import {
  associateProjectLibraryRecordGuarded,
  clearProjectLibraryAssociationGuarded,
  isProjectLibrarySaveBlocked,
  hasOnlineCardHandoffDraft,
  listProjectLibraryRecords,
  readActiveProjectLibraryRecordId,
  readProjectLibraryRecordSnapshot,
  readProjectLifecycleRecord,
  readPreferredStartupProject,
  readOnlineCardHandoffDraft,
  saveCurrentProjectToLibraryGuarded,
  setProjectLibrarySaveBlocked,
  writeActiveProjectLibraryRecordId,
} from '../lib/projectStorage.js';
import { PROJECT_AUTOSAVE_BACKUP_KEY, PROJECT_AUTOSAVE_KEY } from '../lib/indexedDbProjectRepository.js';
import {
  adoptBrowserRecordAssociation,
  adoptCloudProjectAssociation,
  adoptUnassociatedWorkspace,
  clearAllProjectAssociations,
  createImportAssociationCleanup,
  retryAssociationHandoff,
} from '../lib/projectAssociation.js';
import { runProjectSwitchSaveBarrier } from '../lib/projectSwitchSaveBarrier.js';
import { matchingPickupRecords } from '../lib/cardPickup.js';
import { CardActionsProvider, useCardActions } from './CardActionsProvider.jsx';
import { DesignCard } from './DesignCard.jsx';
import { CardPickup, saveCardBackupAfterInstall } from './CardPickup.jsx';
import { layoutBackupWarning } from '../lib/cardLayoutBackup.js';
import { cardSwitchPending } from '../lib/cardSwitch.js';
import { formatBrowserProjectSaveLabel } from '../lib/studioActionStatus.js';
import {
  CARD_COMMISSIONING_CHANGED_EVENT,
  beginCardCommissioning,
  commissioningShouldSuppressConnectOverlay,
  inspectCardCommissioning,
  writeCardCommissioning,
} from '../lib/cardCommissioningFlow.js';
import {
  readTestStrip,
  runtimePackageForCardOperation,
  startTestStripSession,
  stopTestStripSession,
  writeTestStrip,
  TEST_STRIP_CHANGED_EVENT,
} from '../lib/testStrip.js';
import { FindButton } from '../components/find/FindButton.jsx';
import { MenuBar } from '../components/layout/menus/MenuBar.jsx';
import { appMenus, useLayoutMenusActive } from '../components/layout/menus/appMenus.js';
import { THEME_EVENT, currentShade, currentTheme, setStudioTheme } from '../components/Tweaks.jsx';
import { markCardSectionNavigation } from './cardWorkspaceRoute.js';
import {
  bareRouteFor,
  canonicalStudioHash,
  cardRouteFromHash,
  createStudioRouteStore,
  DEFAULT_CARD_SECTION,
  FIRST_RUN_CARD_SECTION,
  isCardSection,
  normalizeStudioView,
  studioViewFromHash,
  roomForView,
  STUDIO_ROOMS,
  studioTabFromHash,
  studioPageTitle,
} from '../lib/studioRoute.js';
import { PATTERN_FULL_SCREENS, PATTERN_TABS } from './pattern-tabs.js';
import { canonicalProjectFileName, PROJECT_IMPORT_ACCEPT } from '../lib/projectFiles.js';
import { clearScreenFailure, rememberScreenFailure } from '../lib/screenRecoveryDiagnostics.js';
import { createStudioFreshnessMonitor, isStudioReleaseReload } from '../lib/studioFreshness.js';
import { beginStudioHardwareOperation, STUDIO_HARDWARE_OPERATION_EVENT, withStudioHardwareOperation } from '../lib/studioHardwareOperation.js';
import { getRunningStudioRelease } from '../lib/studioRelease.js';
import { footerVersionReport, studioBuildLabel } from '../lib/footerVersionReport.js';
import { bootstrapStudioCardConnection, droppedCardHost } from '../lib/studioCardBootstrap.js';
import { answerForCable } from '../lib/usbPortHold.js';
import { captureUsbSelection } from '../lib/usbCardHelloFollowUp.js';
import { CONNECTED_CARD_LINK_STATES, setupTaskRoute } from '../lib/setupJourney.js';
import { assembleSetupJourney } from '../lib/setupJourneyInputs.js';
import { getCardJourneyEvidence } from '../lib/cardJourneyEvidence.js';
import { OPEN_CONNECT_PANEL_EVENT, hasResumablePreservingUsbUpdate, openCardFlow } from '../lib/cardFlowEntry.js';
import { rememberCardReturnIntent } from '../lib/cardReturnIntent.js';
import {
  dismissCardUpdate, readDismissedCardUpdate, requestCardUpdateAutostart,
} from '../lib/cardUpdatePrompt.js';
import { cardUpdateReady } from '../lib/versionCheck.js';
import { deriveCardLifecycle } from '../lib/cardLifecycle.js';
import { chooseCardResumePlace, rememberCardResumePlace } from '../lib/cardResumePlace.js';
import { deriveCardSessionView } from '../lib/cardSessionView.js';
import { cardSurfaceForLifecycle } from '../lib/cardActionAuthority.js';
import { activeLightTestPhase, getLightTestActivity, subscribeLightTestActivity } from '../lib/lightTestActivity.js';
import { reconcileCardProjectFingerprint } from '../lib/cardProjectResolver.js';
import { noteConnectedCardPatternBank } from '../lib/cardPatternBank.js';
import { connectedCardCapabilities, connectedCardConfigLimitBytes, connectedCardEvidence, studioFingerprintForCard, studioFingerprintsForCard } from '../lib/cardCapabilityEvidence.js';
import { applyTypedLedCountToCard } from '../lib/applyLedCountToCard.js';
import { cardSaveProjectFromSnapshot } from '../lib/cardSaveProject.js';
import { cardSaveOutcome } from '../lib/cardSaveOutcome.js';
import { resolveShapeMapForProject } from '../lib/shapePatternNative.js';
import { CARD_RESTART_WAIT_MS, prepareCardDeployment, waitForCardDeploymentVerification } from '../lib/cardDeployment.js';
import { prepareCardStoragePayload } from '../lib/cardStoragePayload.js';
import { syncRuntimePackageToCard } from '../lib/cardSectionSync.js';
import { CARD_READ_RETRY, readCardProjectEvidence, withCardReadRetry } from '../lib/cardPushClient.js';
import { createCardProjectRepository } from '../lib/cardProjectRepository.js';
import { currentInstallation, structurallyInstalledRecord } from '../lib/projectLifecycle.js';
import {
  clearFirmwareUpdateSessionIfMatches,
  correlateFirmwareUpdateRecovery,
  hasPendingUsbFirmwareRecovery,
  readFirmwareUpdateSession,
  subscribeToUsbFirmwareRecovery,
} from '../lib/cardFirmwareUpdater.js';
import { persistCardIdentity, readPersistedCardIdentity } from '../lib/cardIdentity.js';
import {
  pendingVerificationForCard,
  readPendingInstallationVerification,
  recordPendingInstallationVerification,
} from '../lib/studioPendingInstallationVerification.js';
import { getActiveCardTransportAuthority, reacquireCardTransportAuthority, revokeActiveCardTransportAuthority } from '../lib/cardTransport.js';
import { sha256Canonical, validateProjectEnvelope } from '../lib/projectRepository.js';
import {
  prepareExpressionSceneDelivery,
  prepareProjectPlaybackDelivery,
  runExpressionSceneDelivery,
} from '../lib/sceneExpressionDelivery.js';
import {
  createSceneDeliveryOperations,
  readSceneDeliveryCardEvidence,
  sceneDeliveryFailureMessage,
} from '../scene-expression/sceneExpressionInstall.js';
import { whenClaimEnded } from '../lib/lightsClaimEnded.js';
import { ShortcutSheet } from '../components/shortcuts/ShortcutSheet.jsx';
import { LW } from '../components/icons/lwIcons.jsx';
import {
  compareSceneExpressionPreviewSourceMapping,
  compareSceneExpressionPreviewTopology,
} from '../scene-expression/sceneExpressionPreviewTopology.js';
import { prepareCompOverlaysForSave, showCompSaveNotice } from './compOverlaySave.js';

// Opening or resuming a card install should not wait on the canvas,
// strip editors and inspectors that only Layout uses.
const LayoutScreen = lazy(() => import('./lw-layout.jsx').then(module => ({ default: module.LayoutScreen })));
const PatternScreen = lazy(() => import('./lw-pattern.jsx').then(module => ({ default: module.PatternScreen })));
const PatternLabScreen = lazy(() => import('../pattern-lab/PatternLabScreen.jsx'));
const LookDesignScreen = lazy(() => import('./lw-look-design.jsx'));
const ShowScreen = lazy(() => import('./lw-show.jsx').then(module => ({ default: module.ShowScreen })));
const CardScreen = lazy(() => import('./lw-card.jsx').then(module => ({ default: module.CardScreen })));
const CardSetupOverlay = lazy(() => import('../components/card/CardSetupOverlay.jsx'));

// One rail entry owns the card. It lands on Card Home — the merged guided
// setup + card status page (see SECTION_LABELS in lw-card.jsx); the rail
// label names the thing (the card), not one of the jobs done to it.
const STUDIO_SCREENS = [
  { id: 'card', label: 'Card', Component: CardScreen },
  { id: 'layout', label: 'Layout', Component: LayoutScreen },
  { id: 'pattern', label: 'Patterns', Component: PatternScreen },
  { id: 'pattern-lab', label: 'Lab', Component: PatternLabScreen },
  { id: 'show', label: 'Show', Component: ShowScreen },
];
// Routable, but deliberately not in the rail:
// - discovery — strip discovery is where a blank card is SENT, not a place
//   the owner browses to. Entrances: connection center, Layout/Wire, card
//   overview, Setup lights phase.
// (pattern-lab used to live here too, as a depth door off Patterns. It is in
//  the rail now: it is where looks are MADE, and burying the making of them
//  behind a button on another screen meant most people never found it.)
const SCREEN_KEYS = [...STUDIO_SCREENS.map(screen => screen.id), 'discovery', 'pattern-lab', 'look-design'];
// Screens that actually render a light preview the short-strip control changes.
const PREVIEW_SCREENS = new Set(['layout', 'pattern', 'pattern-lab', 'show']);
// Transports that are on their way to an answer, not out of ideas. A card
// reboots on purpose during a wiring light test; through all of it the footer
// used to report its firmware as unknown.
const CARD_LINK_SETTLING_STATES = new Set(['connecting', 'reconnecting', 'reconnecting-bridge', 'revalidating']);
const SCREEN_BY_ID = {
  ...Object.fromEntries(STUDIO_SCREENS.map(screen => [screen.id, screen.Component])),
  'pattern-lab': PatternLabScreen,
  'look-design': LookDesignScreen,
  [CUSTOMER_HOME_VIEW]: YourPieces,
  piece: PieceRemote,
};
const PROTECTED_COMMISSIONING_STAGES = new Set(['install-safely', 'set-up-card', 'check-lights']);
const SCREEN_RECOVERY_KEY = 'lw_screen_recovery_v1';

function readCommissioningProtection() {
  return PROTECTED_COMMISSIONING_STAGES.has(inspectCardCommissioning().flow?.stage);
}

const accessVisit = typeof window !== 'undefined' && __LIGHTWEAVER_BUILD_TARGET__ !== 'card-local'
  ? readStudioAccessVisit() : null;
export const openingStudioInvitation = Boolean(accessVisit);
if (!accessVisit) bootstrapCardHostFromLocation();

function readScreenRecoveryAttempt() {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(SCREEN_RECOVERY_KEY) || 'null');
    if (value && typeof value.route === 'string' && Number.isFinite(value.at)) return value;
  } catch {
    // Fall through to navigation state when browser storage is unavailable.
  }
  const value = window.history.state?.[SCREEN_RECOVERY_KEY];
  return value && typeof value.route === 'string' && Number.isFinite(value.at) ? value : null;
}

function rememberScreenRecoveryAttempt() {
  const value = { route: window.location.hash, at: Date.now() };
  try {
    window.sessionStorage.setItem(SCREEN_RECOVERY_KEY, JSON.stringify(value));
  } catch {
    // Navigation state below still prevents a reload loop.
  }
  try {
    window.history.replaceState({ ...(window.history.state || {}), [SCREEN_RECOVERY_KEY]: value }, '');
  } catch {
    // The normal session storage path above is enough in supported browsers.
  }
}

function clearScreenRecoveryAttempt() {
  try {
    window.sessionStorage.removeItem(SCREEN_RECOVERY_KEY);
  } catch {
    // Nothing else is required when storage is unavailable.
  }
  try {
    const nextState = { ...(window.history.state || {}) };
    delete nextState[SCREEN_RECOVERY_KEY];
    window.history.replaceState(nextState, '');
  } catch {
    // Nothing else is required when navigation state is unavailable.
  }
}

function shouldRecoverScreenAutomatically() {
  const previous = readScreenRecoveryAttempt();
  return !previous || previous.route !== window.location.hash;
}

function ScreenReady() {
  useEffect(() => {
    clearScreenRecoveryAttempt();
    clearScreenFailure();
  }, []);
  return null;
}

class ScreenErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, recovering: false, saveBlocked: false, failure: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Lightweaver screen failed safely', error, info);
    // A previous tab can finish loading in the background. Its failure must
    // neither reload the active tab nor attribute the failure to that tab.
    if (!this.props.active) return;
    if (shouldRecoverScreenAutomatically()) {
      if (this.props.onBeforeReload?.() === false) {
        const failure = rememberScreenFailure({ error, route: window.location.hash, phase: 'save-blocked' });
        this.setState({ saveBlocked: true, failure });
        return;
      }
      rememberScreenFailure({ error, route: window.location.hash, phase: 'auto-reload' });
      rememberScreenRecoveryAttempt();
      this.setState({ recovering: true }, () => window.location.reload());
      return;
    }
    // The automatic reload already happened for this route — keep a bounded,
    // sanitized record (support code + route + error name only) for the
    // fallback screen and for support conversations.
    const failure = rememberScreenFailure({ error, route: window.location.hash, phase: 'post-reload' });
    this.setState({ failure });
  }

  retryScreen = () => {
    if (this.props.onBeforeReload?.() === false) {
      this.setState({ saveBlocked: true });
      return;
    }
    rememberScreenRecoveryAttempt();
    window.location.reload();
  };

  openLayout = () => {
    clearScreenRecoveryAttempt();
    this.props.onRecover();
  };

  render() {
    if (!this.state.error) return this.props.children;
    if (this.state.recovering) {
      return (
        <div className="screen screen-recovery" role="status" aria-live="polite">
          <div className="screen-recovery-card">
            <span className="screen-recovery-kicker">Lightweaver recovery</span>
            <h1>Restoring your workspace…</h1>
            <p>Lightweaver is reopening this part of your project automatically.</p>
          </div>
        </div>
      );
    }
    return (
      <div className="screen screen-recovery" role="status" aria-live="polite" data-testid="screen-error-fallback">
        <div className="screen-recovery-card">
          <span className="screen-recovery-kicker">Workspace recovery</span>
          <h1>Let’s get you back to your work</h1>
          <p>{this.state.saveBlocked
            ? 'Your project is still open here. Lightweaver did not reload because it could not make a safety copy.'
            : this.state.failure
              ? 'Your project is safe. Lightweaver tried reopening this section and needs you to choose what happens next.'
              : 'This screen could not open in the background. You can try again or open Layout.'}</p>
          <div className="screen-recovery-actions">
            <button type="button" className="btn primary" onClick={this.retryScreen}>Try this screen again</button>
            <button type="button" className="btn" onClick={this.openLayout}>Open Layout</button>
          </div>
          {this.state.failure && (
            <p className="screen-recovery-code" data-testid="screen-recovery-support-code">
              Support code {this.state.failure.code} · {this.state.failure.route || 'unknown screen'} · {this.state.failure.errorName}
            </p>
          )}
          {this.state.failure && <p className="screen-recovery-help">If this keeps happening, open Layout first and review the item you last changed. Share the support code if you contact support.</p>}
        </div>
      </div>
    );
  }
}

// Where a bare URL lands. The card is the front door every time Studio opens
// without a deep link: the owner needs to see that this card is connected and
// current before they start moving through Layout. Deep links are untouched —
// #screen=layout still opens Layout. Only the empty-hash fallback moves.
function defaultView() {
  return 'card';
}
// A project held as an artwork's version (a customer, see lib/artworkSend.js)
// reaches the Card screen only. The restriction narrows the screens the hash
// may name; an unreachable one resolves to the card, so the URL stays the one
// place the current screen is recorded.
function viewOptions(artworkReadOnly = false, customerHome = false, inviteGate = false) {
  // A signed-out visitor following a link to their piece names Your pieces,
  // which draws its own sign-in card. The plate in the hash is kept.
  if (inviteGate) return { screenKeys: [CUSTOMER_HOME_VIEW], fallbackView: CUSTOMER_HOME_VIEW, strict: true };
  // Someone who lives with a piece reaches their list and the opened piece,
  // and nothing else. The one gate for every maker screen is here.
  if (customerHome) {
    return { screenKeys: customerScreenKeys(artworkReadOnly), fallbackView: artworkReadOnly ? 'card' : CUSTOMER_HOME_VIEW, strict: true };
  }
  return { screenKeys: reachableScreenKeys(SCREEN_KEYS, artworkReadOnly), fallbackView: defaultView() };
}

// Writing the card route into the hash before the Studio shell mounts keeps every
// downstream route decision reading from one place — the URL — instead of
// special-casing an empty hash in the view state, the card route and the
// hash-sync effect.
//
// Which section of Card Home a bare hash lands on is decided from the
// journey (`bareRouteFor`), not a completion flag: a returning owner whose
// saved project is already complete for the card Studio remembers should see
// the overview, not be walked back through the setup ladder just because
// Studio reopened. Reading `lw_autosave_v3` / `lw_project_lifecycle_v1` /
// `lw_card_identity_v1` here — the same synchronous localStorage reads
// ProjectContext.jsx and cardIdentity.js make at their own boot — keeps this
// a pure function of the same evidence the journey later re-derives from a
// live connection; nothing here is a second store of that verdict.
function bootstrapFirstRunSetupRoute(force = false) {
  try {
    if (window.location.hash && !force) return;
    const rememberedCard = readPersistedCardIdentity();
    const startupCopy = readPreferredStartupProject(PROJECT_AUTOSAVE_KEY, PROJECT_AUTOSAVE_BACKUP_KEY);
    const savedProjectRaw = startupCopy.payload;
    const lifecycleRecord = startupCopy.restoredFrom === 'library' ? null : readProjectLifecycleRecord();
    const savedProject = savedProjectRaw
      ? { layout: savedProjectRaw.layout, installation: lifecycleRecord?.installation || null }
      : null;
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${bareRouteFor({ savedProject, rememberedCard })}`,
    );
  } catch {
    // No hash rewrite is possible without history; the ordinary fallback
    // route still applies.
  }
}
function restoreBareOnlineHandoffRoute() {
  try {
    const entry = new URL(window.location.href);
    if (entry.href !== ONLINE_STUDIO_URL || !readOnlineCardHandoffDraft()) return;
    // The card's recovery link goes to the canonical Studio address. Only
    // this tab's verified local draft can resume Layout from that bare link.
    // Explicit routes, sign-in and sharing callbacks keep their own entry.
    window.history.replaceState(window.history.state, '', '/#screen=layout');
  } catch { /* Studio still has its ordinary entry route. */ }
}

let StudioAccessLanding = null;
if (typeof window !== 'undefined' && !accessVisit) restoreBareOnlineHandoffRoute();
const originalStudioEntryHash = typeof window === 'undefined' ? '' : window.location.hash;
// Decide once, before project restore can populate local storage. A first
// visit must keep the bare URL until the visitor actually enters Studio.
const firstVisit = !accessVisit && typeof window !== 'undefined' && __LIGHTWEAVER_BUILD_TARGET__ !== 'card-local'
  && wantsFrontDoor({ entryHash: originalStudioEntryHash, storage: safeLocalStorage(), win: window });
// Only a first visit needs the welcome page, so only a first visit downloads it.
let FrontDoor = null;
// Anyone else sees it by its own link, #screen=welcome, and downloads it then.
const WelcomePage = __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? null : lazy(() => import('../components/pieces/FrontDoor.jsx'));
const openedByWelcomeLink = WelcomePage !== null && !accessVisit && namesWelcome(originalStudioEntryHash);
// Keep the same simple start when a new maker refreshes before connecting.
const enteredFromWelcome = __LIGHTWEAVER_BUILD_TARGET__ !== 'card-local'
  && (firstVisit || frontDoorSeen(safeLocalStorage()));

// A saved layout and its menus must mount with the project. Suspending
// only the canvas leaves a blank editor active during project restore.
// A new visitor has no project to restore. Let the editor load on demand.
export async function prepareInitialScreen() {
  if (__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && accessVisit) {
    StudioAccessLanding = (await import('../components/projects/StudioAccessLanding.jsx')).StudioAccessLanding;
    return;
  }
  const hash = originalStudioEntryHash;
  if (__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && firstVisit) {
    FrontDoor = (await import('../components/pieces/FrontDoor.jsx')).default;
    return;
  }
  if (openedByWelcomeLink) return;
  bootstrapFirstRunSetupRoute();
  // Resolve a returning worker's bare link before choosing what to load.
  // Card can reconnect without downloading the drawing editor. Entering
  // Layout directly still mounts its canvas and menus with the saved work.
  const entry = hash || window.location.hash;
  const screen = studioViewFromHash(entry, { screenKeys: SCREEN_KEYS });
  if (__LIGHTWEAVER_BUILD_TARGET__ === 'public-https' && screen === 'pattern') {
    // Start Patterns alongside reconnection. The lazy screen still handles
    // a slow or failed download when it mounts.
    void import('./lw-pattern.jsx').catch(() => {});
  } else if (screen !== 'card') {
    SCREEN_BY_ID.layout = (await import('./lw-layout.jsx')).LayoutScreen;
  }
}

/* ---------- tiny icon set (stroked, 1.6) ---------- */
const I = {
  setup: <svg viewBox="0 0 24 24"><path d="M5 6h14M5 12h14M5 18h14"/><circle cx="9" cy="6" r="2.2"/><circle cx="15" cy="12" r="2.2"/><circle cx="11" cy="18" r="2.2"/></svg>,
  layout: <svg viewBox="0 0 16 16">{LW.layout}</svg>,
  pattern: <svg viewBox="0 0 16 16">{LW.looks}</svg>,
  'pattern-lab': <svg viewBox="0 0 24 24"><path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.8 15h8.4M9.4 12h5.2"/></svg>,
  show: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2 2M16.4 16.4l2 2M18.4 5.6l-2 2M7.6 16.4l-2 2"/></svg>,
  flash: <svg viewBox="0 0 24 24"><path d="M13 3 5 13h6l-1 8 8-10h-6z"/></svg>,
  settings: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/></svg>,
  playlist: <svg viewBox="0 0 16 16">{LW.play}</svg>,
  installer: <svg viewBox="0 0 24 24"><path d="M3 13l2.5-7.5A1 1 0 0 1 6.5 5h11a1 1 0 0 1 1 .7L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1.5 2.2h5L16 13h5"/></svg>,
  production: <svg viewBox="0 0 16 16">{LW.workshop}</svg>,
  card: <svg viewBox="0 0 16 16">{LW.card}</svg>,
  newProject: <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>,
  importProject: <svg viewBox="0 0 24 24"><path d="M4 7h6l2 2h8v10H4z"/><path d="M12 11v6M9 14l3 3 3-3"/></svg>,
  exportProject: <svg viewBox="0 0 24 24"><path d="M12 16V5M8 9l4-4 4 4"/><path d="M5 19h14"/></svg>,
  saveProject: <svg viewBox="0 0 24 24"><path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3M8 15h8v6H8z"/></svg>,
  installApp: <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 7.5v6M9.2 10.8 12 13.6l2.8-2.8M8 20h8"/></svg>,
};

/* ---------- Top bar (wired to real project state via props) ---------- */
function TopBar({ roomSwitch = null, projectName, projectNameInputRef, lifecycleLabel, onlineStatus, hasUnsavedChanges, onRenameProject, onOpenHome, onOpenSwitcherItem, onOpenFile, onPreferences, onAccount, showProject = true, customerHome = false, onReturnOnline = null, returningOnline = false, loadingLayout = false, quietOnline = false }) {
  // In-place project rename: click the breadcrumb name → input; Enter/blur
  // commit through the SAME state path as the Preferences editor
  // (setProjectName); Escape cancels. The blur that follows an Enter/Escape
  // must not double-commit, so key handling marks the edit settled first.
  const layoutMenusActive = useLayoutMenusActive();
  const [theme, setTheme] = useState(currentTheme);
  const [shade, setShade] = useState(currentShade);
  useEffect(() => {
    const onTheme = event => { setTheme(event.detail?.theme || currentTheme()); setShade(event.detail?.shade || currentShade()); };
    window.addEventListener(THEME_EVENT, onTheme);
    return () => window.removeEventListener(THEME_EVENT, onTheme);
  }, []);
  const [nameDraft, setNameDraft] = useState(null);
  const nameSettledRef = useRef(false);
  const startRename = () => { nameSettledRef.current = false; setNameDraft(projectName); };
  const commitRename = event => {
    if (nameSettledRef.current) return;
    nameSettledRef.current = true;
    // Close the editor before renaming so a throwing rename handler can
    // never strand the breadcrumb in a stuck edit state.
    const next = (nameDraft || '').trim();
    setNameDraft(null);
    if (next && next !== projectName) {
      noteEditorRename(event, next);
      onRenameProject?.(next);
    }
  };
  const cancelRename = () => {
    nameSettledRef.current = true;
    setNameDraft(null);
  };
  const action = ({ label, title, icon, primary = false, tooltipAlign, testId, onClick, disabled }) => (
    <button
      type="button"
      className={`${primary ? 'btn primary' : 'link-btn'} top-action`}
      aria-label={label}
      title={title}
      data-tooltip={label}
      data-tooltip-align={tooltipAlign}
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="top-action-icon" aria-hidden="true">{icon}</span>
      <span className="top-action-label">{label}</span>
    </button>
  );
  // The browser's install offer, kept for this one quiet button. It shows only
  // while the browser says Studio can be installed, and a dismissed dialog
  // hides it for a month (Preferences keeps the way in).
  const installOffer = useInstallApp();
  const installButton = installOffer.status === 'available' && !installOffer.offerHidden
    ? action({ label: 'Install app', title: 'Install Lightweaver Studio as an app with its own window', icon: I.installApp, testId: 'topbar-install-app', onClick: installOffer.install })
    : null;
  return (
    <header className="topbar">
      {/* One Menu button on every page, first in the bar. Layout fills the slot with its full menus (a portal);
          the other pages carry the app menus (File, View, Help) from here. */}
      {!customerHome && <div className="top-menus" data-topbar-menus="">{!layoutMenusActive && <MenuBar pending={loadingLayout} menus={appMenus({ openHome: onOpenHome, theme, shade, setTheme: (value, tone) => setTheme(setStudioTheme(value, tone)) })}/>}</div>}
      {customerHome ? (
        <div className="brand" role="img" aria-label="Lightweaver"><BrandMark className="glyph" /><span className="name">Lightweaver</span></div>
      ) : (
        // The logo is the way Home: files and accounts, like a design app's start screen.
        <button type="button" className="brand brand-home" data-testid="topbar-brand" title="Projects and files" onClick={() => onOpenHome('recent')}>
          <BrandMark className="glyph" /><span className="name">Lightweaver</span>
          <span className="sr-only">Open Projects</span>
        </button>
      )}
      {/* Card, Layout, Patterns: always right after the logo, so the pages sit in
          the same place whatever the page puts in the bar after them. */}
      {roomSwitch}
      {/* Card Home names and renames the project in its own status row, so
          the crumb would say it twice there; every other screen keeps it. */}
      <nav className="crumb">{showProject && !customerHome && <>
        {nameDraft !== null ? (
          <input
            className="proj proj-edit"
            ref={projectNameInputRef}
            data-testid="project-name-input"
            aria-label="Project name"
            value={nameDraft}
            autoFocus
            onFocus={e => e.target.select()}
            onChange={e => setNameDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); commitRename(e); }
              else if (e.key === 'Escape') { e.preventDefault(); cancelRename(); }
            }}
          />
        ) : (
          <button
            type="button"
            className="proj proj-name"
            data-testid="project-name-edit"
            title="Rename project"
            onClick={startRename}
          >{projectName}</button>
        )}
        {/* Status is a dot; the sentence lives in its tooltip and accessible name. */}
        {hasUnsavedChanges && !onlineStatus && (
          <span className="proj-dirty" data-testid="project-dirty-dot" role="img" aria-label={lifecycleLabel || 'Unsaved changes'} title={lifecycleLabel || 'Unsaved changes'} />
        )}
        {!onlineStatus && lifecycleLabel && (
          <span className="proj-status" data-testid="project-lifecycle-label" title={lifecycleLabel}><span className="sr-only">{lifecycleLabel}</span></span>
        )}
        <EditedOnCard />
        <ProjectSwitcher onOpenItem={onOpenSwitcherItem} onOpenHome={onOpenHome} onOpenFile={onOpenFile} />
      </>}{onlineStatus && (
        <span className="proj-status proj-online-status" data-testid="project-online-status" role="status"
          data-state={onlineStatus.status}>{quietOnline ? <span className="sr-only">{onlineStatus.label}</span> : onlineStatus.label}</span>
      )}</nav>
      {!customerHome && <FindButton/>}
      {/* The Layout screen puts its preview controls here (a portal). */}
      {!customerHome && <div className="top-tools" data-topbar-tools="" />}
      {/* The card: its name, then Live and Save to card, which Layout and Patterns each put in the slot. */}
      {!customerHome && <div className="top-card">
        <div className="room-slot room-slot-save" data-room-slot="save" />
      </div>}
      <div className="top-right">
        {installButton}
        {!customerHome && onReturnOnline && action({ label: 'Return to online Studio', title: 'Return to online Studio', icon: I.importProject, onClick: onReturnOnline, disabled: returningOnline })}
        <AccountButton onOpen={onAccount} onPreferences={customerHome ? null : onPreferences} />
      </div>
    </header>
  );
}

// An empty card is still the intended destination after a reinstall.
function EditedOnCard() {
  const cards = useCardTabs();
  if (!cards || cards.tabs.length < 2 || !cards.edited) return null;
  return <span className="proj-on-card" data-testid="project-on-card" title={cards.edited.displayName}>{cards.edited.empty ? 'for' : 'on'} {cards.edited.compactName}</span>;
}

/* ---------- Left rail: four rooms ---------- */
const ROOM_ICONS = { card: I.card, layout: I.layout, looks: I.pattern };
// Phones keep the bottom tab bar; everywhere wider the pages switch from the top bar.
const PHONE_QUERY = '(max-width: 640px)';
function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(PHONE_QUERY).matches));
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_QUERY);
    if (!query) return undefined;
    const onChange = () => setPhone(query.matches);
    onChange();
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);
  return phone;
}

/* ---------- Page switch: the three pages as named tabs in the top bar ---------- */
function RoomSwitch({ view, navigate, openCard, readOnly = false }) {
  const currentRoom = roomForView(view)?.id;
  return (
    <div className="room-switch" role="group" aria-label="Pages" data-testid="room-switch">
      {STUDIO_ROOMS.filter(room => !readOnly || room.id === 'card').map(({ id, label, home }) => {
        const active = currentRoom === id;
        return (
          <button key={id} type="button" aria-label={label} title={label}
            aria-current={active ? 'page' : undefined}
            data-editor-tab={active ? view : undefined}
            className={"room-switch-item" + (active ? " on" : "")}
            onClick={() => id === 'card' ? openCard(FIRST_RUN_CARD_SECTION) : navigate(home)}>
            <span className="ico" aria-hidden="true">{ROOM_ICONS[id]}</span>
            <span className="room-switch-name" aria-hidden="true">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
function Rail({ view, navigate, openCard, readOnly = false, customerHome = false, phone = false }) {
  if (customerHome) {
    // Their list, and the piece they opened. No maker rooms, no Workshop.
    return (
      <aside className="rail">
        <button aria-label="Your pieces" aria-current={view === CUSTOMER_HOME_VIEW ? 'page' : undefined}
          className={"rail-item" + (view === CUSTOMER_HOME_VIEW ? " active" : "")} onClick={() => navigate(CUSTOMER_HOME_VIEW)}>
          <span className="ico">{I.layout}</span><span className="lbl">Pieces</span>
        </button>
        {readOnly && (
          <button aria-label="Looks" aria-current={view === 'piece' ? 'page' : undefined}
            className={"rail-item" + (view === 'piece' ? " active" : "")} onClick={() => navigate('piece')}>
            <span className="ico">{I.pattern}</span><span className="lbl">Looks</span>
          </button>
        )}
        {readOnly && (
          <button aria-label="Card" aria-current={view === 'card' ? 'page' : undefined}
            className={"rail-item" + (view === 'card' ? " active" : "")} onClick={() => openCard(DEFAULT_CARD_SECTION)}>
            <span className="ico">{I.card}</span><span className="lbl">Card</span>
          </button>
        )}
      </aside>
    );
  }
  // Wider than a phone the pages switch from the top bar and there is no rail.
  if (!phone) return null;
  const currentRoom = roomForView(view)?.id;
  const item = ({ id, label, home }) => {
    const active = currentRoom === id;
    return (
      <button key={id} aria-label={label} aria-current={active ? 'page' : undefined} data-editor-tab={active ? view : undefined}
        className={"rail-item" + (active ? " active" : "")} onClick={() => id === 'card' ? openCard(FIRST_RUN_CARD_SECTION) : navigate(home)}>
        <span className="ico">{ROOM_ICONS[id]}</span><span className="lbl">{label}</span>
      </button>
    );
  };
  return (
    <aside className="rail" data-room={currentRoom || undefined}>
      {STUDIO_ROOMS.filter(room => !readOnly || room.id === 'card').map(item)}
      {/* Layout's tools can dock here, under Play (lib/toolsPlace.js). */}
      {!readOnly && <div className="rail-tools" data-rail-tools="" />}
      <div className="spring" />
      {/* Workshop entry for manufacturing workers who type the bare domain.
          Kept at the bottom, visually secondary, and NOT part of the normal
          artwork journey — it opens Batch production directly. */}
      {!readOnly && <button
        aria-label="Workshop: Batch production"
        className="rail-item rail-workshop"
        title="Batch production for manufacturing workers"
        onClick={() => openCard('workshop')}
      >
        <span className="ico">{I.production}</span><span className="lbl">Workshop</span>
      </button>}
    </aside>
  );
}

/* ---------- Room panes: the room's opened views, one shown at a time ---------- */
function RoomPanes({ views, activeView, children }) {
  return views.map(paneView => {
    const active = paneView === activeView;
    return (
      <div key={paneView} className="room-pane" data-room-pane={paneView} hidden={!active} inert={active ? undefined : ''}>
        {children(paneView, active)}
      </div>
    );
  });
}

/* ---------- Room header: the tabs of a room that holds more than one job ---------- */
// Each tab is a route (view + optional tab key), so switching tabs moves the
// URL and the screen follows, exactly like the rail.
// Patterns draws its two tabs on its own left panel (patterns-tabs.jsx). The full
// screens behind it show them here, as the way back, and then their own name.
function RoomHeader({ room, view, onSelect }) {
  const full = PATTERN_FULL_SCREENS[view];
  return (
    <div className="room-header" data-testid={`room-header-${room.id}`}>
      {full && <div className="room-tabs" role="tablist" aria-label={`${room.label} tabs`}>
        {PATTERN_TABS.map(item => (
          <button key={item.id} type="button" role="tab" aria-selected={false} data-testid={`room-tab-${item.id}`} className="room-tab" onClick={() => onSelect('pattern', item.tab)}>{item.label}</button>
        ))}
        <button type="button" role="tab" aria-selected data-testid={`room-tab-${full.id}`} className="room-tab on">{full.label}</button>
      </div>}
      <div className="room-slots">
        <div className="room-slot room-slot-status" data-room-slot="status" />
        <div className="room-slot room-slot-secondary" data-room-slot="secondary" />
        <div className="room-slot room-slot-primary" data-room-slot="primary" />
      </div>
    </div>
  );
}

/* ---------- Status / Card bar (wired to the card-link state machine) ---------- */
/* One compact status control opens the shared Connection Center. Transport and
   host diagnostics stay out of routine chrome. */
/* The beacon shows the build NUMBER, not the commit hash. The number is the
   repository's commit count, which is the same number GitHub prints as
   "N Commits" — so the owner can read GitHub, read this, and know whether the
   site is running the newest code without decoding anything. That comparison
   is the whole question the beacon exists to answer. The exact revision stays
   in the hover title for anyone who needs to match it to a commit. */
function freshnessPresentation(runningRelease, freshness, { local = false } = {}) {
  const running = `Build ${runningRelease.buildNumber} · revision ${runningRelease.sourceRevision}.`;
  if (local) return { dot: 'on', title: `Local Studio from this computer, not the live site. ${running}` };
  if (freshness.status === 'current') return { dot: 'on', title: `Studio is current. ${running}` };
  if (freshness.status === 'update-ready') {
    const target = `Build ${freshness.buildNumber} · revision ${freshness.buildId}.`;
    // F39: this tab reloads itself the moment it is idle — no card
    // operation, no dialog open, no edit in the last few seconds. Before 60
    // seconds of never finding that moment, the wording still names what it
    // is waiting on; after 60 seconds it stops explaining why and just says
    // what happens next.
    const waiting = freshness.reason === 'idle-wait'
      ? 'New Studio ready, reload when you pause.'
      : `Reloads automatically once idle. Reason: ${freshness.reason || 'operation-active'}.`;
    return { dot: 'warn', title: `Studio ${running} Update ready: ${target} ${waiting}` };
  }
  if (freshness.status === 'unknown') return { dot: 'warn', title: `Studio freshness could not be verified. Running ${running} Reason: ${freshness.reason || 'unknown'}.` };
  return { dot: 'off', title: `Checking the current production Studio build. Running ${running}` };
}

// A dev server (npm run dev) answers its own release marker, so "current"
// there proves nothing about led.mandalacodes.com. The Playwright server is a
// dev server too, but it stands in for production, so it keeps the real states.
const STUDIO_RUNS_LOCAL = Boolean(import.meta.env?.DEV) && !import.meta.env?.VITE_LW_TEST_SERVER;

function CopyVersionsButton({ getReport }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = copied ? 'Copied versions' : 'Copy Studio and card versions for a report';
  return (
    <button
      type="button"
      className={`sb-copy-versions${copied ? ' is-copied' : ''}`}
      data-testid="copy-versions"
      title={label}
      aria-label={label}
      onClick={async () => {
        const report = getReport();
        try {
          await navigator.clipboard.writeText(report);
        } catch {
          // No clipboard permission (an old browser, an insecure origin): the
          // line still goes somewhere a person can select it.
          window.prompt?.('Copy this line', report);
        }
        setCopied(true);
      }}
    >
      {copied ? (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5l2.2 2.2L9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      ) : (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.1" /><path d="M2 8V2.8C2 2.36 2.36 2 2.8 2H8" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" /></svg>
      )}
    </button>
  );
}

// The live chip exposes the numbers. Keep the full verdict and recovery path
// here, including the independent USB and pending-verification states.
function FirmwareStatusControl({ status, installedBuildId, releaseBuildId, releaseError, onOpenFirmwareUpdate, onReview, allowUpdate, usbVerified }) {
  const details = [
    status.label,
    installedBuildId ? `Installed revision ${installedBuildId}.` : 'No installed card revision is connected.',
    releaseBuildId ? `Signed release revision ${releaseBuildId}.` : `Signed release unavailable: ${releaseError || 'unknown'}.`,
  ].join(' ');
  // An update that was started and not yet proven asks to be looked at, not started again.
  const words = status.state === 'pending' ? 'Check update' : 'Update ready';
  const common = { 'data-testid': 'footer-firmware-status', 'data-state': status.state };
  const recovery = status.state === 'pending' || usbVerified;
  return status.actionable && (recovery || allowUpdate)
    ? <button type="button" {...common} className="sb-card-firmware" title={words} aria-label={`${words}. ${details}`}
        onClick={recovery ? () => onOpenFirmwareUpdate() : onReview}>
        {status.state === 'pending' ? words : <>Update<span className="sr-only"> ready</span></>}
      </button>
    : <span {...common} className="sb-card-firmware sr-only" role="status">{status.label}</span>;
}

function OfflineStatusControl({ state, onActivate }) {
  if (!state || state.status === 'disabled') return null;
  if (state.status === 'update-waiting') {
    // The label carries the refusal. "Update ready" that silently declines to
    // update is the same to an owner as a broken button; naming the one thing
    // standing in the way turns a dead click into an instruction.
    const blocked = {
      'card-operation-active': {
        label: 'Update after this card step',
        title: 'A Studio update is ready. It will not interrupt the card operation running now. Finish or stop it, then press this again.',
      },
      'unsaved-project-transition': {
        label: 'Save, then update',
        title: 'A Studio update is ready. Before reloading, open Projects and choose Save project. Then try the update again.',
      },
      'no-update-waiting': {
        label: 'No update waiting',
        title: 'Studio is already running the newest build it has downloaded.',
      },
    }[state.reason];
    return (
      <button
        type="button"
        className={`sb-firmware sb-offline is-update-available${blocked ? ' is-blocked' : ''}`}
        data-testid="offline-update-status"
        data-blocked-reason={state.reason || ''}
        title={blocked?.title || 'A newer Studio has been downloaded. This reloads the page into it. It does not touch the card.'}
        onClick={onActivate}
      >
        {blocked?.label || 'Reload for the newest Studio'}
      </button>
    );
  }
  // Only the states that are actually happening to the owner are shown. "Ready
  // offline", "Offline unavailable" and "Preparing offline…" are internals of
  // the browser cache: not questions anyone asked, not actions anyone can take,
  // and sitting in the footer beside the card's firmware line they read as
  // something wrong with the card.
  const label = state.status === 'reloading' ? 'Reopening Studio…'
    : state.status === 'activating' ? 'Applying update…'
      : '';
  if (!label) return null;
  return <span className={`sb-firmware sb-offline is-${state.status}`} data-testid="offline-update-status" role="status">{label}</span>;
}

function StatusBar({ link, lifecycle, project, projectLifecycle, footerSurface, atFirmwareVerification, connectionCenterOpen, cardControlOpen, onOpenCardControl, firmwareStatus, firmwareRelease, firmwareReleaseError, onOpenFirmwareUpdate, offlineUpdateState, onActivateOfflineUpdate, testStrip, onToggleTestStrip, onTestStripLengthChange, showTestStrip = true, runningStudioRelease, freshness, cardSavePending = false, connectionOnly = false, cardBlackedOut = false, cardHost = '', ownEditPending = false, restoringCardConnection = false, cardSummary = {}, onFindCard, cardTabActions = {} }) {
  // F32: the chip's own recovery — the same request Card Home's banner and
  // the Patterns toolbar button already send, reused through the shell's
  // CardActionsProvider (`recoverLights` wraps
  // lib/cardRecoverLights.recoverCardLightsVerified) instead of a third
  // implementation living here. `useCardActions` reads the nearest
  // provider up the TREE, not the text position of this function, and
  // StatusBar always renders inside <CardActionsProvider> (app.jsx's Shell).
  const cardActions = useCardActions();
  const session = deriveCardSessionView({ link, lifecycle, project, projectLifecycle });
  // A draft this browser never saved to the card is kept separately, so the
  // chip says Connected rather than inviting an overwrite. An edit to the
  // project this browser DID save there (a typed LED count, a playlist
  // change) is the owner's own pending save: the chip keeps "Save to card".
  const displayLifecycle = session.capabilities.installedControl && !ownEditPending ? { ...lifecycle, label: 'Connected' } : lifecycle;
  const transportConnected = isCardTransportConnected(link);
  const installedBuildId = (transportConnected ? link.card?.buildId : '') || getInstallFirmwareEvidence()?.buildId || '';
  const [recoveryPending, setRecoveryPending] = useState(false);
  const recoverLights = useCallback(async () => {
    if (recoveryPending || !cardActions) return;
    setRecoveryPending(true);
    try {
      await withStudioHardwareOperation('recover-lights', () => cardActions.recoverLights(
        { patternId: 'warm-white', brightness: 1, syncZones: true },
        { host: link?.host || cardHost, transport: link?.transport, timeoutMs: 3200, restartCard: true },
      ));
    } catch {
      // The chip has no room to write out an error; Card Home's own banner
      // and the Patterns toolbar button still carry the detailed retry path
      // (wire discovery, "still dark") if this first automatic frame is not
      // enough.
    } finally {
      setRecoveryPending(false);
    }
  }, [recoveryPending, cardActions, link?.host, cardHost]);

  return (
    <footer className="status-bar">
      <div className="sb-card">
        <CardTabs
          link={link}
          lifecycle={displayLifecycle}
          session={session}
          surface={footerSurface}
          dialogOpen={connectionCenterOpen || cardControlOpen}
          onOpenCardControl={onOpenCardControl}
          atFirmwareVerification={atFirmwareVerification}
          savePending={cardSavePending}
          connectionOnly={connectionOnly}
          restoring={restoringCardConnection}
          blackout={cardBlackedOut}
          onRecoverLights={recoverLights}
          recoveryPending={recoveryPending}
          firmwareStatus={firmwareStatus}
          firmwareRelease={firmwareRelease}
          onReviewFirmware={onOpenFirmwareUpdate}
          firmwareBadge={props => (
            <FirmwareStatusControl
              {...props}
              usbVerified={!transportConnected && getInstallFirmwareEvidence()?.source === 'usb-runtime'}
              status={firmwareStatus}
              installedBuildId={installedBuildId}
              releaseBuildId={firmwareRelease?.buildId}
              releaseError={firmwareReleaseError}
              onOpenFirmwareUpdate={onOpenFirmwareUpdate}
            />
          )}
          summary={cardSummary}
          onFindCard={onFindCard}
          actions={cardTabActions}
        />
      </div>
      <div className="sb-canvas" data-canvas-status="" />

      <OfflineStatusControl state={offlineUpdateState} onActivate={onActivateOfflineUpdate} />

      {(() => {
        const presentation = freshnessPresentation(runningStudioRelease, freshness, { local: STUDIO_RUNS_LOCAL });
        return (
          <div
            className={`sb-freshness is-${freshness.status}`}
            data-testid="studio-freshness"
            title={presentation.title}
            aria-label={presentation.title}
            tabIndex={0}
          >
            <span className={`sb-dot ${presentation.dot}`} aria-hidden="true" />
            <span>{studioBuildLabel(runningStudioRelease, freshness, { local: STUDIO_RUNS_LOCAL })}</span>
            <CopyVersionsButton
              getReport={() => footerVersionReport({
                release: runningStudioRelease,
                freshness,
                local: STUDIO_RUNS_LOCAL,
                connected: transportConnected,
                cardId: link?.card?.id || link?.readiness?.cardId || '',
                connectionLabel: [displayLifecycle?.label, transportConnected && link?.transport ? `via ${({ bridge: 'Wi-Fi bridge', direct: 'Wi-Fi' })[link.transport] || link.transport}` : ''].filter(Boolean).join(', '),
                firmwareStatus,
                installedBuildId,
                origin: typeof window !== 'undefined' ? window.location.origin : '',
              })}
            />
          </div>
        );
      })()}


      {/* Only where it does something. This previews a design on a short bench
          strip, so on the Card and setup screens — which show no preview at all
          — pressing it changed nothing anyone could see, next to a label that
          sounds like it tests the actual strip on the wall. */}
      {showTestStrip && (
      <div className={`sb-teststrip${testStrip.enabled ? ' is-active' : ''}`} data-testid="test-strip-control">
        <button
          type="button"
          className={"sb-ts-toggle" + (testStrip.enabled ? " on" : "")}
          onClick={() => onToggleTestStrip(!testStrip.enabled)}
          aria-pressed={testStrip.enabled}
          aria-label={testStrip.enabled ? 'Stop previewing on a short strip' : 'Preview on a short strip'}
          title="Preview this design as if the strip were short, without changing the saved design"
        >
          {testStrip.enabled ? `Previewing ${testStrip.length} LEDs` : 'Preview short strip'}
        </button>
        {testStrip.enabled && (
          <>
            <input
              className="sb-ts-input"
              type="number"
              min={1}
              max={2000}
              value={testStrip.length}
              onChange={(e) => onTestStripLengthChange(e.target.value)}
              aria-label="Test strip LED count"
            />
          </>
        )}
      </div>
      )}
    </footer>
  );
}

// The Lightweaver mark, its two strokes lighting in turn. Same drawing as the
// page's own startup loader in index.html, so opening reads as one moment.
function PendingScreen({ onReload, onLayoutLoading }) {
  const [message, setMessage] = useState('');
  // Keep the menu in place while the editor loads. Opening the shorter
  // Card menu in this gap loses the user's selection when Layout mounts.
  useLayoutEffect(() => {
    if (!onLayoutLoading) return undefined;
    onLayoutLoading(true);
    return () => onLayoutLoading(false);
  }, [onLayoutLoading]);
  useEffect(() => {
    const timer = setTimeout(() => setMessage('This screen is taking longer to open. You can wait or reload.'), 12_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="screen route-loading">
      <div className="route-loading-content">
        <div className="lw-loader" role="status">
          <BrandMark />
          <span className={message ? 'route-loading-message' : 'lw-loader-label'}>{message || 'Loading Studio screen…'}</span>
        </div>
        {message && <button type="button" className="btn primary" onClick={() => {
          const refusal = onReload();
          if (refusal) setMessage(refusal);
        }}>Reload Studio</button>}
      </div>
    </div>
  );
}

/* ---------- Shell (inside ProjectProvider, real data wired in) ---------- */

function applyStoredStudioTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem('lw_tweaks_v2') || '{}');
    document.documentElement.dataset.theme = saved.theme === 'daylight' ? 'daylight' : 'studio';
    if (saved.shade === 'medium') document.documentElement.dataset.shade = 'medium';
    else delete document.documentElement.dataset.shade;
  } catch {
    document.documentElement.dataset.theme = 'studio';
  }
}

const DISABLED_OFFLINE_UPDATE_STATE = Object.freeze({ status: 'disabled', registration: null });
// F39: how long a project snapshot has to sit unchanged before a superseded
// Studio tab treats it as "no edit in progress" and reloads.
const STUDIO_FRESHNESS_EDIT_IDLE_MS = 5_000;
const subscribeDisabledOfflineUpdate = () => () => {};

// The note of which card this project was last saved to is written after the
// save it records. It is not part of the work, so a scene install never counts it.
function withoutCardNote(project) {
  if (!project?.cardBinding) return project;
  const { cardBinding: _note, ...work } = project;
  return work;
}

// Every value this project's installation fingerprint may legitimately take for
// the connected card (cardProjectFingerprintVariants). Scene playback projects
// hash their whole content, which no card capability changes.
function studioInstallationFingerprints(project, link) {
  return project?.expressionScenes?.playbackSceneId
    ? [...new Set([sha256Canonical(withoutCardNote(project)), sha256Canonical(project)])]
    : studioFingerprintsForCard(project, link);
}

function firmwareRecoveryStateFromSession(session) {
  if (!session) return null;
  if (session.phase === 'rolled-back') return { phase: 'rolled-back' };
  if (['transfer-interrupted', 'commit-rejected'].includes(session.phase)) return { phase: 'blocked', reason: session.phase };
  if (['preflight', 'sending', 'verifying'].includes(session.phase)) return { phase: session.phase };
  return { phase: 'restarting' };
}

function Shell({ offlineUpdateController = null, returnToOnlineStudio = false, onRenewCardPermission = null }) {
  const artworkReadOnly = Boolean(useReadOnlyArtwork());
  const artworkReadOnlyRef = useRef(artworkReadOnly);
  artworkReadOnlyRef.current = artworkReadOnly;
  const cloudLibrary = useCloudLibrary();
  const returningOnlineRef = useRef(false);
  const goBackOnlineRef = useRef(null);
  const [returningOnline, setReturningOnline] = useState(false);
  const customerHome = isCustomerHome(cloudLibrary.session, {
    assignedProjectCount: cloudLibrary.activeProjects?.length || 0,
    settled: cloudLibrary.librarySettled,
    pendingShare: Boolean(readPendingShareToken()),
  });
  const customerHomeRef = useRef(customerHome);
  customerHomeRef.current = customerHome;
  // The invitation link is read from the live URL: it is a pure function of the
  // hash and the session, so no second record of the screen exists.
  const routeStore = useMemo(() => createStudioRouteStore(window), []);
  const routeHash = useSyncExternalStore(routeStore.subscribe, routeStore.read, routeStore.read);
  const inviteGate = inviteSignInGate(cloudLibrary.session, routeHash) || guestPieceGate(cloudLibrary.session, routeHash, customerHome);
  const inviteGateRef = useRef(inviteGate);
  inviteGateRef.current = inviteGate;
  const viewOpts = () => viewOptions(artworkReadOnlyRef.current, customerHomeRef.current, inviteGateRef.current);
  useArtworkSeenReport();
  const [bridgeBooting, setBridgeBooting] = useState(() => isBridgeCallbackLocation());
  const [bridgeResult, setBridgeResult] = useState(readStoredBridgeResult);
  const bridgeResultAcceptedRef = useRef(Boolean(bridgeResult));
  // The URL is the only place the current screen is recorded. `view` and
  // `cardRoute` are read out of it, never stored beside it — see
  // ../lib/studioRoute.js for why the second copy had to go.
  const initialResumeHash = useRef(originalStudioEntryHash);
  const resumeEntryHash = useRef(canonicalStudioHash(window.location.hash, studioViewFromHash(window.location.hash, viewOpts())));
  const resumeAttempted = useRef(false);
  const resumeUserNavigated = useRef(false);
  const handoffSecureTool = returnToOnlineStudio ? cardLocalSecureToolForHash(routeHash) : '';
  const editableHash = handoffSecureTool ? '#screen=layout' : routeHash;
  const view = useMemo(() => studioViewFromHash(editableHash, viewOpts()), [editableHash, artworkReadOnly, customerHome, inviteGate]);
  const cardRoute = useMemo(() => cardRouteFromHash(editableHash), [editableHash]);
  // The lights follow the screen in front: a stream that belongs to another
  // screen parks until its screen is back, and a pattern click on this one shows.
  useLayoutEffect(() => {
    lightsDirector.setFrontScreen(view);
    return registerEditorInput(view);
  }, [view]);
  // The browser tab, the window list and the history all name the page.
  const pageTitle = studioPageTitle({ view, section: cardRoute.section, home: homePageFromHash(routeHash), tab: studioTabFromHash(routeHash, view) });
  useEffect(() => { document.title = pageTitle; }, [pageTitle]);
  const cardSetupReturnHashRef = useRef('#screen=layout');
  const cardSetupHashRef = useRef('#screen=discovery');
  const cardSetupOpenerRef = useRef(null);
  const takeCardSetupOpener = useCallback(hash => {
    const opener = cardSetupOpenerRef.current;
    cardSetupOpenerRef.current = null;
    return opener?.href === hash ? opener : null;
  }, []);
  const rememberCardSetupOpener = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const origin = event.target.closest('a[href^="#screen=discovery"]');
    if (!origin) return;
    cardSetupOpenerRef.current = {
      origin,
      href: origin.getAttribute('href'),
      context: origin.closest('[data-testid="fact-outputs"], main'),
    };
  };
  // A minimized light check remains mounted while the owner visits another
  // Studio screen. Its in-memory counting and card lease must not restart.
  const [cardSetupPersistent, setCardSetupPersistent] = useState(false);
  useEffect(() => {
    if (view === 'discovery') cardSetupHashRef.current = routeHash;
    else cardSetupReturnHashRef.current = routeHash || '#screen=layout';
  }, [routeHash, view]);
  const [installActive, setInstallActive] = useState(false);
  const [hardwareOperationActive, setHardwareOperationActive] = useState(false);
  const [commissioningActive, setCommissioningActive] = useState(readCommissioningProtection);
  const installActiveRef = useRef(false);
  const hardwareOperationActiveRef = useRef(false);
  const commissioningActiveRef = useRef(commissioningActive);
  const installRouteRef = useRef('#screen=card&section=install');
  const [connectionCenterOpen, setConnectionCenterOpen] = useState(false);
  const connectionCenterOpenRef = useRef(connectionCenterOpen);
  connectionCenterOpenRef.current = connectionCenterOpen;
  const [updatePromptDismissed, setUpdatePromptDismissed] = useState({ cardId: '', build: null });
  // A direct invitation needs only the account. Don't touch a remembered
  // network or granted USB port while the Owner or recipient is signing in.
  // Ordinary launches and an active update or bridge keep their recovery.
  const [deferCardStartup, setDeferCardStartup] = useState(() =>
    __LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && !bridgeBooting
    && (isStudioInvitationRoute(routeHash)
      || Boolean(studioGoogleSignInOutcome() && isStudioInvitationRoute(studioGoogleSignInReturnHash())))
    && !readFirmwareUpdateSession());
  const [restorePending, setRestoringCardConnection] = useState(() => Boolean(readPersistedCardIdentity()?.id));
  const restoringCardConnection = restorePending && !deferCardStartup;
  const [boardSetupEntry, setBoardSetupEntry] = useState(null);
  const [cardSavePending, setCardSavePending] = useState(false);
  const cardSaveRef = useRef(false);
  const expressionDeliveryRef = useRef(null);
  const expressionPreviewRef = useRef(null);
  const expressionPreviewContextRef = useRef('');
  const [showSceneEditorOpen, setShowSceneEditorOpen] = useState(false);
  const [pendingExpressionInstallCommit, setPendingExpressionInstallCommit] = useState(null);
  // The connect intent the panel was opened FOR (openCardFlow's connect-panel
  // event detail). '' for every other way in — footer chip, bridge results —
  // so the panel only pre-selects a flow when a resolver actually asked for it.
  // Keep the explanation scoped to the opening that produced it. A later
  // status-bar or setup action must not inherit a previous cable error.
  const [connectPanel, setConnectPanel] = useState({ intent: '' });
  // A constraint on inspection, never permission to start one. The status
  // bar and the setup screen must respect the very same port selection.
  const [firstFindPort, setFirstFindPort] = useState(undefined);
  const [cardControlOpen, setCardControlOpen] = useState(false);
  // Every navigation in the shell goes through here: it moves the URL, and the
  // screen follows because it is derived from the URL. Nothing sets the screen
  // on its own, so nothing can leave the two disagreeing.
  const navigateToView = useCallback(nextView => {
    const target = normalizeStudioView(nextView, viewOpts());
    // Going to a screen leaves Home, so the param is not carried over.
    const current = withoutHome(routeStore.read());
    const next = canonicalStudioHash(current, target);
    // A different screen is a step Back can return to (studioRoute push).
    if (studioViewFromHash(current, viewOpts()) !== target) routeStore.push(next);
    else routeStore.replace(next);
  }, [routeStore]);
  const {
    projectName, setProjectName, serializeProject, flushProjectAutosave, flushProjectAutosaveForNavigation, prepareOnlineCardHandoff, replaceProject, replaceWithNewProject, requestReplacementConfirmation,
    projectLifecycle, projectLifecycleLabel, markProjectPersisted, markProjectEdited, markProjectInstalled, isProjectLifecycleMarkerCurrent,
    saveBeforeStudioReload, hasSavedCardPickup,
    projectHasUnsavedChanges, reverifyProjectInstallation, setExpressionScenes, readProjectLifecycle, readStudioFingerprints,
    compiledWiring, sectionTargets, starterPending, setStandaloneController, commitProjectStateWithoutEdit,
  } = useProject();
  const offlineUpdateState = useSyncExternalStore(
    offlineUpdateController?.subscribe || subscribeDisabledOfflineUpdate,
    offlineUpdateController?.getState || (() => DISABLED_OFFLINE_UPDATE_STATE),
    offlineUpdateController?.getState || (() => DISABLED_OFFLINE_UPDATE_STATE),
  );
  const projectUnsavedRef = useRef(projectHasUnsavedChanges);
  projectUnsavedRef.current = projectHasUnsavedChanges;
  const projectNameInputRef = useRef(null);
  const projectNameRef = useRef(projectName);
  projectNameRef.current = projectName;
  useEffect(() => {
    offlineUpdateController?.setGuards?.({
      hasActiveMutation: () => installActiveRef.current || hardwareOperationActiveRef.current || commissioningActiveRef.current
        || cardSaveRef.current || cardSaveHoldsUpdate(),
      hasUnsavedTransition: () => {
        const pendingName = projectNameInputRef.current?.value.trim();
        return projectUnsavedRef.current || Boolean(pendingName && pendingName !== projectNameRef.current);
      },
    });
  }, [offlineUpdateController]);
  const runningStudioReleaseRef = useRef(null);
  if (!runningStudioReleaseRef.current) runningStudioReleaseRef.current = getRunningStudioRelease();
  // Capture this launch before the freshness monitor clears a matching update.
  const [afterReleaseReload] = useState(() => isStudioReleaseReload(runningStudioReleaseRef.current));
  const [freshness, setFreshness] = useState(() => ({
    status: 'checking',
    buildId: runningStudioReleaseRef.current.buildId,
    buildNumber: runningStudioReleaseRef.current.buildNumber,
    reason: '',
  }));
  const firmwareReleaseIdentity = useFirmwareReleaseIdentity(
    `${freshness.buildId}:${freshness.buildNumber}`,
  );
  const freshnessMonitorRef = useRef(null);
  const saveBeforeReloadRef = useRef(saveBeforeStudioReload);
  saveBeforeReloadRef.current = saveBeforeStudioReload;
  // F39: the freshness monitor's isEditIdle() reads these — a snapshot
  // changing is "an edit just happened", and STUDIO_FRESHNESS_EDIT_IDLE_MS
  // (5s) has to pass with no further change before a superseded tab reloads.
  const serializeProjectRef = useRef(serializeProject);
  serializeProjectRef.current = serializeProject;
  const lastProjectSnapshotRef = useRef('');
  const lastProjectEditAtRef = useRef(0);
  const browserAssociationRef = useRef(null);
  const latestProjectSaveStateRef = useRef(null);
  latestProjectSaveStateRef.current = {
    project: serializeProject(),
    marker: {
      generation: projectLifecycle.generation,
      revision: projectLifecycle.editedRevision,
    },
    remoteId: cloudLibrary.activeRemoteProject?.id || '',
  };
  const [googleOutcome, setGoogleOutcome] = useState(studioGoogleSignInOutcome);
  const [googleSaveProjectId] = useState(() => googleOutcome ? studioGoogleSignInSaveProject() : '');
  // Where a Google sign-in started: the Projects panel reopens for one begun
  // there; one begun from the top bar just lands back on the same screen.
  const [googleFrom] = useState(() => googleOutcome ? studioGoogleSignInFrom() : 'studio');
  const googleFromAccount = googleFrom === 'account' || googleFrom === 'personal';
  const workerInLibrary = googleFrom === 'projects' && (googleOutcome === 'not-approved' || googleOutcome === 'worker-pending');
  const googleReturnsHere = Boolean(googleOutcome && !googleSaveProjectId && !readPendingShareToken());
  // Projects already has the sign-in form. A second form in a dialog kept
  // offering the same worker request underneath its own confirmation.
  const [signIn, setSignIn] = useState(() => googleReturnsHere && !googleFromAccount && !workerInLibrary && googleOutcome !== 'success'
    ? { from: googleFrom, outcome: googleOutcome } : null);
  useEffect(() => {
    if (!googleOutcome || !studioGoogleSignInOutcome()) return;
    const returnHash = clearStudioGoogleSignInReturn();
    resumeUserNavigated.current = true;
    const backTo = googleFromAccount ? 'account' : googleFrom === 'projects' ? 'online' : null;
    routeStore.replace(googleReturnsHere && backTo ? withHomePage(returnHash, backTo) : withoutHome(returnHash));
  }, [googleOutcome, routeStore]); // eslint-disable-line react-hooks/exhaustive-deps
  const [saveDialogMode, setSaveDialogMode] = useState(() => googleSaveProjectId ? 'google-return' : null);
  const [projectAssociationSaveBlocked, setProjectAssociationSaveBlockedState] = useState(isProjectLibrarySaveBlocked);
  const setProjectAssociationSaveBlocked = useCallback(blocked => {
    setProjectLibrarySaveBlocked(blocked);
    setProjectAssociationSaveBlockedState(blocked === true);
  }, []);
  const cloudLibraryRef = useRef(cloudLibrary);
  cloudLibraryRef.current = cloudLibrary;
  // The io bundle every association transition runs through — see
  // lib/projectAssociation.js for the transition set and its fail-closed
  // contract. Stable identity: every handle reads fresh state through refs.
  const associationIo = useMemo(() => ({
    writeActiveRecordId: writeActiveProjectLibraryRecordId,
    readActiveRecordId: readActiveProjectLibraryRecordId,
    associateRecordGuarded: associateProjectLibraryRecordGuarded,
    clearRecordAssociationGuarded: clearProjectLibraryAssociationGuarded,
    detachCloudProject: () => cloudLibraryRef.current.detachProject(),
    setBrowserAssociationSnapshot: snapshot => { browserAssociationRef.current = snapshot; },
    setSaveBlocked: blocked => setProjectAssociationSaveBlocked(blocked),
  }), [setProjectAssociationSaveBlocked]);
  const currentProjectId = latestProjectSaveStateRef.current.project.id;
  useEffect(() => {
    if (hasOnlineCardHandoffDraft() || browserAssociationRef.current || cloudLibrary.activeRemoteProject?.id) return;
    const activeRecordId = readActiveProjectLibraryRecordId();
    const activeSnapshot = activeRecordId
      ? readProjectLibraryRecordSnapshot(activeRecordId)
      : null;
    const open = latestProjectSaveStateRef.current.project;
    if (activeSnapshot?.record?.project?.id === currentProjectId
      && (open.origin?.kind !== 'card-partial' || matchingPickupRecords(open, [activeSnapshot.record]).length === 1)) {
      browserAssociationRef.current = activeSnapshot;
    }
  }, [cloudLibrary.activeRemoteProject?.id, currentProjectId, projectLifecycle.generation]);
  useEffect(() => {
    if (hasOnlineCardHandoffDraft() || !cloudLibrary.activeRemoteProject?.id) return;
    adoptCloudProjectAssociation(associationIo);
  }, [associationIo, cloudLibrary.activeRemoteProject?.id]);
  // A library row mutation (rename/duplicate/delete in the Projects panel) may
  // have changed or removed the record the in-memory association snapshot
  // describes; refresh it so the next guarded save compares against reality.
  const refreshBrowserAssociationSnapshot = useCallback(() => {
    const current = browserAssociationRef.current;
    if (!current?.recordId) return;
    try {
      const snapshot = readProjectLibraryRecordSnapshot(current.recordId);
      browserAssociationRef.current = snapshot.record ? snapshot : null;
    } catch {
      // Keep the stale snapshot; the guarded save fails closed against it.
    }
  }, []);
  const [workspaceEvent, setWorkspaceEvent] = useState(null);
  const [dismissedPersistentKey, setDismissedPersistentKey] = useState('');
  const workspaceEventIdRef = useRef(0);
  const fileInputRef = useRef(null);
  const projectFileOpeningRef = useRef(false);
  const [projectFileOpening, setProjectFileOpening] = useState(false);
  // A file can share its project ID with a browser copy or another backup.
  // Anchor the file to this document, even if two backups share an ID
  // or another tab makes a different file the most recent one.
  const [projectFileLink, setProjectFileLink] = useState(null);
  const currentFile = projectFileLink?.generation === projectLifecycle.generation ? projectFileLink : null;
  const showWorkspaceEvent = useCallback((message, options = {}) => {
    workspaceEventIdRef.current += 1;
    setWorkspaceEvent({ id: workspaceEventIdRef.current, message, kind: options.kind || 'success', persistent: options.persistent === true, review: options.review === true, source: options.source || '' });
  }, []);
  useEffect(() => {
    const channel = createBridgeResultChannel({
      onResult: result => {
        bridgeResultAcceptedRef.current = true;
        setBridgeResult(result);
        navigateToView('layout');
        setConnectionCenterOpen(true);
      },
    });
    let active = true;
    void bootstrapBridgeCallback({ publish: result => channel.publish(result) }).then(outcome => {
      if (!active) return;
      if (outcome.kind === 'failure') setBridgeResult(outcome);
      if (outcome.kind === 'handoff' && !bridgeResultAcceptedRef.current) setBridgeResult(outcome);
      if (outcome.kind !== 'none') {
        navigateToView('layout');
        setConnectionCenterOpen(true);
      }
      setBridgeBooting(false);
    });
    if (bridgeResultAcceptedRef.current) {
      // A callback location already reads as Layout, and bootstrapBridgeCallback
      // is still reading it — the route is canonicalized above once it resolves.
      if (!isBridgeCallbackLocation()) navigateToView('layout');
      setConnectionCenterOpen(true);
    }
    return () => { active = false; channel.close(); };
  }, []);
  useEffect(() => {
    const syncCommissioning = () => {
      const active = readCommissioningProtection();
      commissioningActiveRef.current = active;
      void freshnessMonitorRef.current?.setOperationActive(
        installActiveRef.current || hardwareOperationActiveRef.current || active,
      );
      setCommissioningActive(active);
    };
    window.addEventListener(CARD_COMMISSIONING_CHANGED_EVENT, syncCommissioning);
    window.addEventListener('storage', syncCommissioning);
    syncCommissioning();
    return () => {
      window.removeEventListener(CARD_COMMISSIONING_CHANGED_EVENT, syncCommissioning);
      window.removeEventListener('storage', syncCommissioning);
    };
  }, []);
  useEffect(() => {
    const onHardwareOperationActive = event => {
      const active = event.detail?.active === true;
      hardwareOperationActiveRef.current = active;
      void freshnessMonitorRef.current?.setOperationActive(
        installActiveRef.current || active || commissioningActiveRef.current,
      );
      setHardwareOperationActive(active);
    };
    window.addEventListener(STUDIO_HARDWARE_OPERATION_EVENT, onHardwareOperationActive);
    return () => window.removeEventListener(STUDIO_HARDWARE_OPERATION_EVENT, onHardwareOperationActive);
  }, []);
  useEffect(() => {
    // F39: "idle" for the purpose of an automatic reload — no dialog on
    // screen, and no project edit in roughly the last 5 seconds. Polled by
    // studioFreshness's own idle-watch loop rather than driven by events, so
    // it needs no wiring beyond these two reads.
    const hasOpenDialog = () => {
      const nodes = document.querySelectorAll('[role="dialog"]');
      for (const node of nodes) {
        if (node.hidden) continue;
        const style = window.getComputedStyle?.(node);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
        if (node.getClientRects?.().length === 0) continue;
        return true;
      }
      return false;
    };
    const isEditIdle = () => {
      // serializeProject() returns a fresh object every call — comparing by
      // reference would never converge (every tick looks like a new edit).
      // Stringify so the comparison is by content.
      let snapshot = '';
      try { snapshot = JSON.stringify(serializeProjectRef.current()); } catch { snapshot = ''; }
      const at = Date.now();
      if (snapshot !== lastProjectSnapshotRef.current) {
        lastProjectSnapshotRef.current = snapshot;
        lastProjectEditAtRef.current = at;
        return false;
      }
      return !cardSaveRef.current && !cardSaveHoldsUpdate()
        && (at - lastProjectEditAtRef.current) >= STUDIO_FRESHNESS_EDIT_IDLE_MS;
    };
    const monitor = createStudioFreshnessMonitor({
      release: runningStudioReleaseRef.current,
      fetchImpl: window.fetch.bind(window),
      flushAutosave: () => saveBeforeReloadRef.current(),
      hasOpenDialog,
      isEditIdle,
      reload: () => {
        const testReload = window.__LW_STUDIO_RELOAD_FOR_TEST__;
        if (typeof testReload === 'function') { testReload(); return; }
        // F39: tell a waiting service worker to take over before reloading —
        // activateUpdate() posts SKIP_WAITING and reloads itself once the new
        // worker actually controls the page. If there is nothing waiting (or
        // its own guards refuse), fall through to a plain reload; the fresh
        // release marker we just verified still lands via the network-first
        // navigation fetch either way.
        const activated = offlineUpdateController?.getState?.().registration?.waiting
          ? offlineUpdateController.activateUpdate()
          : false;
        if (activated) return;
        window.location.reload();
      },
      storage: window.sessionStorage,
      locationOrigin: window.location.origin,
      navigatorRef: window.navigator,
      documentRef: window.document,
      windowRef: window,
    });
    freshnessMonitorRef.current = monitor;
    void monitor.setOperationActive(
      installActiveRef.current || hardwareOperationActiveRef.current || commissioningActiveRef.current,
    );
    const unsubscribe = monitor.subscribe(setFreshness);
    setFreshness(monitor.getState());
    void monitor.start();
    return () => {
      unsubscribe();
      monitor.stop();
      if (freshnessMonitorRef.current === monitor) freshnessMonitorRef.current = null;
    };
  }, []);
  useEffect(() => {
    const busy = installActive || hardwareOperationActive || commissioningActive;
    void freshnessMonitorRef.current?.setOperationActive(busy);
  }, [commissioningActive, hardwareOperationActive, installActive]);
  useEffect(() => {
    applyStoredStudioTheme();
    window.addEventListener('lw-preview-settings', applyStoredStudioTheme);
    return () => window.removeEventListener('lw-preview-settings', applyStoredStudioTheme);
  }, []);
  useEffect(() => {
    const onInstallActive = event => {
      const active = event.detail?.active === true;
      installActiveRef.current = active;
      void freshnessMonitorRef.current?.setOperationActive(
        active || hardwareOperationActiveRef.current || commissioningActiveRef.current,
      );
      if (active) {
        const params = new URLSearchParams(window.location.hash.slice(1));
        const legacyInstall = params.get('screen') === 'flash' && params.get('mode') === 'install';
        const canonicalInstall = params.get('screen') === 'card' && params.get('section') === 'install';
        installRouteRef.current = legacyInstall || canonicalInstall ? window.location.hash : '#screen=card&section=install';
        if (!legacyInstall && !canonicalInstall) routeStore.replace(installRouteRef.current);
      }
      setInstallActive(active);
    };
    window.addEventListener('lw-install-active', onInstallActive);
    return () => window.removeEventListener('lw-install-active', onInstallActive);
  }, []);
  const openCardSection = useCallback((section = DEFAULT_CARD_SECTION, { tool, keepBack = false } = {}) => {
    if (installActiveRef.current) return;
    if (returnToOnlineStudio && section === 'install') {
      void goBackOnlineRef.current?.(onlineStudioToolUrl('flash'));
      return;
    }
    // The rail can select the Card route already on screen. Record the
    // choice even when there is no URL change for the resume effect to see.
    resumeUserNavigated.current = true;
    const rawHash = routeStore.read();
    const currentHash = withoutHome(rawHash);
    const params = new URLSearchParams(currentHash.slice(1));
    const fromOtherScreen = studioViewFromHash(currentHash, viewOpts()) !== 'card';
    params.set('screen', 'card');
    params.set('section', isCardSection(section) ? section : DEFAULT_CARD_SECTION);
    params.delete('mode');
    params.delete('task');
    params.delete('intent');
    params.delete('tool');
    if (tool) params.set('tool', tool);
    const nextHash = `#${params.toString()}`;
    flushProjectAutosave();
    if (rawHash === nextHash) return;
    markCardSectionNavigation();
    if (keepBack) routeStore.push(nextHash, { cardToolFrom: currentHash });
    else if (fromOtherScreen) routeStore.push(nextHash);
    else routeStore.replace(nextHash);
  }, [flushProjectAutosave, returnToOnlineStudio, routeStore]);
  // File > Workshop… and File > Preferences… ask the shell to open those Card pages.
  useEffect(() => {
    const open = () => openCardSection('workshop');
    const preferences = () => openCardSection('preferences');
    window.addEventListener('lw:open-workshop', open);
    window.addEventListener('lw:open-preferences', preferences);
    return () => { window.removeEventListener('lw:open-workshop', open); window.removeEventListener('lw:open-preferences', preferences); };
  }, [openCardSection]);
  const returnFromCardTool = useCallback((fallbackSection) => {
    if (installActiveRef.current) return;
    if (window.history.state?.cardToolFrom) {
      flushProjectAutosave();
      window.history.back();
    } else {
      openCardSection(fallbackSection);
    }
  }, [flushProjectAutosave, openCardSection]);
  const navigateStudio = useCallback((nextView) => {
    if (installActiveRef.current) return;
    const requested = String(nextView || '').toLowerCase();
    if (requested === 'flash') { openCardSection('support', { tool: 'technician' }); return; }
    if (requested === 'installer') { openCardSection('support', { tool: 'guide' }); return; }
    if (requested === 'production') { openCardSection('workshop'); return; }
    if (requested === 'settings') { openCardSection('preferences'); return; }
    if (requested === 'setup') { openCardSection('setup'); return; }
    if (requested === 'card') { openCardSection(); return; }
    flushProjectAutosave();
    // The Play entry and every old Playlist link open Layout with the Timeline up.
    if (requested === 'play' || requested === 'playlist') {
      const next = canonicalStudioHash('#screen=playlist', 'layout');
      const current = withoutHome(routeStore.read());
      if (routeStore.read() !== next) {
        if (studioViewFromHash(current, viewOpts()) !== 'layout') routeStore.push(next);
        else routeStore.replace(next);
      }
      // A Timeline the owner closed while the route already named it opens again.
      window.dispatchEvent(new Event('lw:timeline-open'));
      return;
    }
    navigateToView(requested);
  }, [flushProjectAutosave, navigateToView, openCardSection, routeStore]);
  // A room tab is a route: the same screen with a different `tab`, or the
  // room's other screen. Same screen → replace (Back skips tab flips); another
  // screen → push, like a rail move. Blocked while a card write holds the route.
  const navigateRoomTab = useCallback((nextView, nextTab = '') => {
    if (installActiveRef.current) return;
    if (nextView === 'playlist') { navigateStudio('playlist'); return; }
    const target = normalizeStudioView(nextView, viewOpts());
    const current = withoutHome(routeStore.read());
    const sameView = studioViewFromHash(current, viewOpts()) === target;
    const params = new URLSearchParams(sameView ? current.replace(/^#/, '') : '');
    params.set('screen', target);
    if (nextTab) params.set('tab', nextTab); else params.delete('tab');
    const next = canonicalStudioHash(`#${params.toString()}`, target);
    if (sameView) routeStore.replace(next);
    else { flushProjectAutosave(); routeStore.push(next); }
  }, [flushProjectAutosave, navigateStudio, routeStore]);
  const roomTab = studioTabFromHash(routeHash, view);
  const onRoomTabChange = useCallback(nextTab => navigateRoomTab(view, nextTab), [navigateRoomTab, view]);

  const closeCardSetup = useCallback(() => {
    setCardSetupPersistent(false);
    if (studioViewFromHash(routeStore.read(), viewOpts()) === 'discovery') {
      routeStore.replace(cardSetupReturnHashRef.current || '#screen=layout');
    }
  }, [routeStore]);

  // A direct replacement URL is the entrance to one check. Once consumed,
  // keep the current discovery screen and its Back entry, but clear the
  // old pin so reloading opens the card's current configured outputs.
  const clearCardSetupReplacement = useCallback(() => {
    const current = new URLSearchParams(routeStore.read().slice(1));
    const onDiscovery = current.get('screen') === 'discovery';
    const params = onDiscovery ? current : new URLSearchParams(cardSetupHashRef.current.slice(1));
    if (!params.has('replace')) return;
    params.delete('replace');
    params.delete('pin');
    const next = `#${params.toString()}`;
    cardSetupHashRef.current = next;
    if (onDiscovery) routeStore.replace(next);
  }, [routeStore]);

  const completeCardSetup = useCallback(() => {
    flushProjectAutosave();
    setCardSetupPersistent(false);
    const guided = new URLSearchParams(cardSetupHashRef.current.slice(1)).get('installer') === '1';
    routeStore.replace(guided ? '#screen=layout&mode=draw&installer=1' : '#screen=layout&mode=draw');
  }, [flushProjectAutosave, routeStore]);

  // The light check's one primary: straight to the card write the owner came
  // for. Same route Card Home's "Save and open Patterns" opens (lw-setup.jsx
  // openPatterns), so the install path is shared, not duplicated.
  const saveCardSetupToCard = useCallback(() => {
    flushProjectAutosave();
    setCardSetupPersistent(false);
    const guided = new URLSearchParams(cardSetupHashRef.current.slice(1)).get('installer') === '1';
    routeStore.replace(`#screen=card&section=setup&task=install-project&next=patterns${guided ? '&installer=1' : ''}`);
  }, [flushProjectAutosave, routeStore]);

  const disconnectCardSetup = useCallback(async () => {
    const requireIdleCard = () => {
      if (installActiveRef.current || hardwareOperationActiveRef.current || commissioningActiveRef.current || cardSaveRef.current) {
        throw new Error('Finish the current card operation before disconnecting.');
      }
    };
    requireIdleCard();
    if (getCardLinkState().transport !== 'direct') {
      const authority = getActiveCardTransportAuthority();
      const requireSameConnection = (bridgeReleased = false) => {
        requireIdleCard();
        const current = getCardLinkState();
        const currentAuthority = getActiveCardTransportAuthority();
        if ((current.transport === 'direct' && current.state !== 'disconnected')
          || (currentAuthority && currentAuthority !== authority)
          || (bridgeReleased && getCardBridgeState().open)) {
          throw new Error('The card connection changed while Studio was disconnecting. Check this card and try again.');
        }
      };
      await releaseCardBridge('disconnected', { beforeDetach: requireSameConnection });
      requireSameConnection(true);
    }
    revokeActiveCardTransportAuthority();
    disconnectCardLink();
    closeCardSetup();
  }, [closeCardSetup]);

  // The one place the route is reconciled. It reads the live URL and derives
  // the screen from that same string — deliberately NOT from the rendered
  // `view`, which is a snapshot of the route as it was when this render began
  // and may already be a navigation behind. Reading both ends from one place
  // is what makes this idempotent and unable to resurrect a screen the owner
  // has left. Layout's `mode` deep link (#screen=layout&mode=draw) survives it,
  // so jumps like the Playlist "Adjust LED count" button still land on Wire.
  // Old `#screen=layout&mode=wire` is a Card install entrance, not a Layout mode.
  useEffect(() => {
    if (bridgeBooting) return;
    // A customer whose lists are still loading shows the plain home but keeps
    // the address they came with: if they turn out to hold assigned drafts
    // they get that address back, and the URL was never rewritten.
    if (customerHomeRef.current && !cloudLibrary.librarySettled) return;
    // An install owns the route until it finishes: a route change mid-write
    // would swap the screen out from under the card being flashed.
    if (installActiveRef.current) {
      routeStore.replace(installRouteRef.current);
      return;
    }
    const current = routeStore.read();
    // Help for a dark piece is a page beside Studio, not one of its screens.
    if (readHelpHash(current)) return;
    routeStore.replace(canonicalStudioHash(current, studioViewFromHash(current, viewOpts())));
  }, [routeHash, bridgeBooting, installActive, routeStore, artworkReadOnly, customerHome, inviteGate, cloudLibrary.librarySettled]);

  useEffect(() => {
    if (!workspaceEvent || workspaceEvent.persistent) return undefined;
    const id = workspaceEvent.id;
    const t = setTimeout(() => setWorkspaceEvent(current => current?.id === id ? null : current), 2200);
    return () => clearTimeout(t);
  }, [workspaceEvent]);
  // Recovery is told once, by the persistent lifecycle badge
  // (`lifecycleLabel={projectLifecycleLabel}` below) — a toast repeating the
  // same words used to fire alongside it and say the same thing twice.
  useEffect(() => {
    if (workspaceEvent?.source === 'cloud-save-waiting' && cloudLibrary.syncState.status === 'saved') {
      setWorkspaceEvent(null);
    }
  }, [cloudLibrary.syncState.status, workspaceEvent?.source]);

  // real card status — every screen and the footer read the cardLink state
  // machine. A reload first restores an existing bridge, then safely retries
  // the exact persisted card over local HTTP when no bridge is available.
  // The Google return above restores its destination in the route store.
  // Read that current location and release the initial hold only once.
  useEffect(() => {
    if (deferCardStartup && !isStudioInvitationRoute(routeStore.read())) setDeferCardStartup(false);
  }, [deferCardStartup, routeHash, routeStore]);
  const directCardControl = !deferCardStartup && typeof window !== 'undefined' && canPushDirectlyToCard(window.location.protocol);
  const cardStatus = useCardStatus({ enabled: directCardControl, restoring: restoringCardConnection });
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  // Without a provider, each editor panel starts its own discovery loop.
  // On the public site give an unpaired visitor the idle status instead.
  // Connect and startup restoration still own device selection. Once they
  // have a card identity, the public editor can use its usual status reads.
  const shareCardStatus = deferCardStartup || directCardControl || !(cardLink.card?.id || cardLink.expectedCard?.id);
  const [firmwareRecoveryState, setFirmwareRecoveryState] = useState(() => firmwareRecoveryStateFromSession(readFirmwareUpdateSession()));
  useEffect(() => subscribeToUsbFirmwareRecovery(() => {
    const session = readFirmwareUpdateSession();
    if (!session || session.mode === 'usb') setFirmwareRecoveryState(firmwareRecoveryStateFromSession(session));
  }), []);
  const [lastUpdateVerification, setLastUpdateVerification] = useState(null);
  const retainFirmwareRecoveryState = useCallback(next => {
    if (!next) return;
    if (next.phase === 'reconnected') {
      const pending = recordPendingInstallationVerification(next);
      if (pending) setLastUpdateVerification(pending);
      setFirmwareRecoveryState(null);
      return;
    }
    setFirmwareRecoveryState(current => {
      return current === next ? current : next;
    });
  }, []);
  const pendingInstallationVerification = useMemo(() => {
    const cardId = cardLink.readiness?.cardId;
    const pending = lastUpdateVerification?.record.cardId === cardId
      ? lastUpdateVerification
      : readPendingInstallationVerification(cardId);
    return pendingVerificationForCard(pending, cardLink);
  }, [cardLink, lastUpdateVerification]);
  useEffect(() => {
    const session = readFirmwareUpdateSession();
    const readiness = cardLink.readiness;
    if (!session || session.usbRecoveryId || !readiness?.cardId) return;
    const correlation = correlateFirmwareUpdateRecovery(
      session,
      readiness.firmwareUpdate || {},
      readiness,
    );
    if (correlation.ok && correlation.terminal) {
      // Studio performed this update, and the card has just come back on
      // exactly the build Studio installed — same card id, a new boot id, the
      // expected firmware version and build, and an unchanged project. That is
      // the whole of what the correlation proves, and it is proof, not trust.
      //
      // Without recording it, the stored identity keeps the build the card had
      // BEFORE the update, so the link classifies the card it just updated as
      // 'unexpected-firmware-build' and refuses it. The owner's only way back
      // was "Trust updated card", buried in the Connection Center — asked to
      // vouch for a change Studio made itself.
      //
      // Deliberately narrow: this only ever fires from a correlated session
      // Studio opened. A build change Studio did not perform still has no
      // session to correlate against, so it still requires the deliberate
      // click, and nothing here relaxes that.
      const previous = readPersistedCardIdentity() || {};
      persistCardIdentity({
        ...previous,
        id: readiness.cardId || previous.id,
        firmwareVersion: readiness.firmwareVersion || previous.firmwareVersion,
        buildId: readiness.buildId || previous.buildId,
        buildNumber: readiness.buildNumber || previous.buildNumber,
      });
      retainFirmwareRecoveryState({ phase: 'reconnected', session, readiness, updateStatus: readiness.firmwareUpdate });
      clearFirmwareUpdateSessionIfMatches(session);
      return;
    }
    if (correlation.terminal && correlation.phase === 'rolled-back') {
      setFirmwareRecoveryState({ phase: 'rolled-back', reason: correlation.reason });
      return;
    }
    if (['wrong-card', 'target-mismatch', 'project-changed'].includes(correlation.reason)) {
      setFirmwareRecoveryState(current => current?.phase === 'blocked' && current.reason === correlation.reason
        ? current
        : { phase: 'blocked', reason: correlation.reason });
    }
  }, [cardLink.readiness, retainFirmwareRecoveryState]);
  const studioStructure = readStudioFingerprints?.(serializeProject, cardLink, projectLifecycle);
  // A reload restores the installation record unverified (it is a memory, not
  // proof). When the exact card that is connected right now still reports the
  // same project id, revision, and fingerprint the record names, that IS the
  // proof, so the record is promoted back to verified and the card lifecycle can
  // reach `ready` again without a pointless re-install. The match is checked in
  // `reverifyInstallation`, which refuses anything short of an exact three-way
  // agreement — this effect only supplies the live evidence.
  useEffect(() => {
    const readiness = cardLink.readiness;
    if (!CONNECTED_CARD_LINK_STATES.includes(cardLink.state) || !readiness) return;
    const project = serializeProject();
    reverifyProjectInstallation({
      cardId: cardLink.card?.id || readiness.cardId,
      projectId: readiness.projectId,
      projectRevision: readiness.projectRevision,
      projectFingerprint: readiness.projectFingerprint,
      studioProjectId: project.id,
      // A contributor can register between render and this effect.
      studioProjectFingerprint: readStudioFingerprints?.(serializeProject, cardLink, projectLifecycle)
        ?? studioInstallationFingerprints(project, cardLink),
    });
  }, [
    cardLink.state,
    cardLink.card?.id,
    cardLink.readiness,
    projectLifecycle.installation,
    reverifyProjectInstallation,
    serializeProject,
  ]);
  // What the connected card can hold shapes the fingerprint of a project with
  // several arrangements (zone sets), so the memo below depends on it.
  const lifecycleCardCapabilitiesKey = JSON.stringify(connectedCardCapabilities(cardLink) || null);
  // Previews and live controls follow the connected card's pattern bank (lib/cardPatternBank.js).
  noteConnectedCardPatternBank(connectedCardCapabilities(cardLink));
  const lifecycleCardFingerprint = String(cardLink.readiness?.projectFingerprint || '');
  const lifecycleProject = useMemo(() => {
    const project = serializeProject();
    const structureVariants = studioStructure ?? studioInstallationFingerprints(project, cardLink);
    const installation = currentInstallation(projectLifecycle);
    // A card-adopted project is bound by its installation record, not by a
    // fingerprint it cannot recompute — so the record stands in for as long as
    // the structure it named is unchanged, not only until the first look edit.
    const verified = structurallyInstalledRecord(projectLifecycle, structureVariants)
      || (installation?.verified === true ? installation : null);
    // Keep the last verified Studio structure as the content-sync baseline
    // after an edit. The edit deliberately revokes `verified` for project
    // identity authority, but it must not erase what this tab last proved was
    // on the card; otherwise every playlist/content change falls through to
    // project-mismatch instead of the direct Save-to-card path.
    const syncedStudioFingerprint = projectLifecycle.installation?.verified === true
      ? projectLifecycle.installation.studioFingerprint
      : '';
    // The variant the record (or the card) already holds, so a project written
    // before capabilities were passed along does not read as edited now.
    const structureFingerprint = reconcileCardProjectFingerprint(structureVariants, syncedStudioFingerprint, lifecycleCardFingerprint);
    return {
      ...project,
      revision: Number.isSafeInteger(verified?.projectRevision)
        ? verified.projectRevision
        : projectLifecycle.editedRevision,
      fingerprint: verified?.projectFingerprint || structureFingerprint,
      liveFingerprint: structureFingerprint,
      syncedFingerprint: syncedStudioFingerprint || structureFingerprint,
      // A verified record whose card-side fingerprint is empty was bound to a
      // card flashed before fingerprint reporting. The lifecycle needs to know
      // that, or it reports a permanent mismatch against the card's own
      // honest empty answer.
      legacyFingerprintBinding: Boolean(verified) && verified.projectFingerprint === '',
    };
  }, [
    projectLifecycle.editedRevision,
    projectLifecycle.generation,
    projectLifecycle.installation?.projectFingerprint,
    projectLifecycle.installation?.projectRevision,
    projectLifecycle.installation?.studioFingerprint,
    projectLifecycle.installation?.verified,
    projectLifecycle.installedRevision,
    lifecycleCardCapabilitiesKey,
    lifecycleCardFingerprint,
    studioStructure,
    serializeProject,
  ]);
  // FS3: Studio's own light test in progress (never written to the card link).
  const lightTestActivity = useSyncExternalStore(subscribeLightTestActivity, getLightTestActivity, getLightTestActivity);
  const lightTestPhase = activeLightTestPhase(lightTestActivity);
  const cardLifecycle = useMemo(() => deriveCardLifecycle({
    link: cardLink,
    project: lifecycleProject,
    update: firmwareRecoveryState,
    lightTestPhase,
  }), [cardLink, firmwareRecoveryState, lifecycleProject, lightTestPhase]);
  useEffect(() => {
    if (routeHash !== initialResumeHash.current && routeHash !== resumeEntryHash.current) resumeUserNavigated.current = true;
    if (!cardLifecycle.installedControlsReady) return;
    const cardId = cardLink.card?.id;
    if (!resumeAttempted.current) {
      resumeAttempted.current = true;
      const remembered = !resumeUserNavigated.current && chooseCardResumePlace({
        initialHash: initialResumeHash.current,
        currentHash: routeStore.read(), entryHash: resumeEntryHash.current,
        cardId, identityVerified: cardLifecycle.exactCard,
      });
      if (remembered && remembered !== routeStore.read()) { routeStore.replace(remembered); return; }
    }
    rememberCardResumePlace(cardId, routeHash);
  }, [cardLifecycle.installedControlsReady, cardLifecycle.exactCard, cardLink.card?.id, routeHash, routeStore]);
  // F32: the footer chip is on every screen, so it reads the blackout fact
  // off the same shared journey Card Home's banner and the Patterns toolbar
  // already read (useSetupJourney.js) instead of adding a fourth place that
  // samples /api/zones. `refresh: false` — whichever screen is actually
  // mounted (Card Home or Patterns) already freshens this; the footer only
  // subscribes to the shared evidence store, it does not poll the card.
  const footerJourney = useSetupJourney({
    cardLink,
    cardLifecycle,
    project: serializeProject(),
    refresh: false,
  });
  const cardBlackedOut = footerJourney.blackout === true;
  const [startupUsbChoice, setStartupUsbChoice] = useState(null);
  useEffect(() => {
    if (!startupUsbChoice) return;
    const expiry = setTimeout(() => setStartupUsbChoice(null), 30000);
    return () => clearTimeout(expiry);
  }, [startupUsbChoice]);
  // Another window may ask for a USB cable this one still holds.
  useEffect(() => answerForCable(), []);
  useEffect(() => {
    // F28 — the card page's "Edit in Studio" handoff can leave THIS tab
    // itself carrying the shared card-bridge window name (see
    // releaseInheritedBridgeWindowName in cardBridge.js). Release it here,
    // before the bootstrap below (or anything else this session does) can
    // ever call window.open(url, CARD_BRIDGE_WINDOW_NAME) and silently
    // navigate this very tab in place.
    releaseInheritedBridgeWindowName();
    if (deferCardStartup) return undefined;
    let active = true;
    const finishRestoring = () => { if (active) setRestoringCardConnection(false); };
    // On a first visit the local status poll already checks the setup
    // addresses and reports an unpaired card. Bootstrap still owns bridge
    // handoffs and restoration of an existing pairing.
    void bootstrapStudioCardConnection({
      unpairedHosts: [],
      afterReleaseReload,
      readCardInventory: () => active ? cloudLibraryRef.current : null,
      onOtherUsbCard: ({ port, hello }) => {
        if (!active) return;
        setStartupUsbChoice({ selection: captureUsbSelection(), port, hello, route: window.location.href });
      },
    }).then(finishRestoring, finishRestoring);
    return () => { active = false; };
  }, [deferCardStartup, afterReleaseReload]);
  // Once per loss of an established direct connection. Another missed
  // ping at the same address must never keep reopening a USB port.
  const droppedHost = droppedCardHost(cardLink);
  const [checkingMovedCard, setCheckingMovedCard] = useState(false);
  useEffect(() => {
    if (deferCardStartup || !droppedHost) {
      setCheckingMovedCard(false);
      return undefined;
    }
    const controller = new AbortController();
    setCheckingMovedCard(true);
    const finish = () => { if (!controller.signal.aborted) setCheckingMovedCard(false); };
    void bootstrapStudioCardConnection({
      reconnectSignal: controller.signal,
      readCardInventory: () => cloudLibraryRef.current,
    }).then(finish, finish);
    return () => controller.abort();
  }, [deferCardStartup, droppedHost, cardLink.expectedCard?.id]);
  useEffect(() => {
    if (!directCardControl) return;
    reportDirectCardStatus({
      // Opening or closing the dialog alone must not replay an old poll.
      backgroundWhileChoosing: connectionCenterOpenRef.current,
      connected: cardStatus.connected,
      // "checking" here means searching-while-not-connected: a disconnected
      // re-probe shows "Looking for the card…" again, while a routine poll on
      // a live link (connected=true) can never demote it — the reducer also
      // guards established links against a direct 'connecting' event.
      checking: cardStatus.checking && !cardStatus.connected,
      host: cardStatus.host,
      status: cardStatus.status,
      detectedStatus: cardStatus.detectedStatus,
      reason: cardStatus.reason,
      allowAdopt: cardStatus.allowAdopt,
    });
  }, [
    directCardControl,
    cardStatus.connected,
    cardStatus.checking,
    cardStatus.host,
    cardStatus.status,
    cardStatus.detectedStatus,
    cardStatus.reason,
    cardStatus.allowAdopt,
  ]);
  const connected = isCardLinkConnected(cardLink);
  // The project lifecycle remembers a verified installation, including while
  // the card is offline. A different card's fresh status can contradict that
  // history even when the link rejects it as wrong-card and disconnects.
  const projectHeaderLifecycleLabel = projectLifecycleLabel === 'Installed on card'
    && (cardLink.reason === 'wrong-card' || (connected && cardLifecycle.exactProject !== true))
    ? 'Not verified on this card' : projectLifecycleLabel;
  const expressionInstallationReceipt = useMemo(() => {
    const project = serializeProject();
    const installation = currentInstallation(projectLifecycle);
    const activeCardId = String(cardLink.card?.id || cardLink.readiness?.cardId || '').trim();
    const studioFingerprints = studioStructure ?? studioInstallationFingerprints(project, cardLink);
    const studioFingerprint = reconcileCardProjectFingerprint(studioFingerprints, installation?.studioFingerprint);
    return Object.freeze({
      cardId: installation?.cardId || '',
      playbackSceneId: project.expressionScenes?.playbackSceneId || null,
      studioFingerprint,
      verified: Boolean(
        connected
        && cardLifecycle.state === 'ready'
        && installation?.verified === true
        && activeCardId
        && activeCardId === installation.cardId
        && studioFingerprints.includes(installation.studioFingerprint)
      ),
    });
  }, [cardLifecycle.state, cardLink.card?.id, cardLink.readiness?.cardId, lifecycleCardCapabilitiesKey, connected, projectLifecycle, serializeProject, studioStructure]);
  const { key: expressionPreviewContextKey, editorHostActive, canStart: canStartExpressionPreview } = useExpressionPreviewContext({
    view, showSceneEditorOpen, previewActive: Boolean(expressionPreviewRef.current),
    serializeProject, projectLifecycle, cardLink, connected,
  });
  expressionPreviewContextRef.current = expressionPreviewContextKey;
  // Firmware is a READ of what the card already reported, so it is answered
  // from the transport, not from command readiness — a factory-blank card
  // names its build on the first status and must not be labelled "firmware
  // unknown" while it does so. USB Find Card is the same kind of read when
  // Wi-Fi is down: the install panel already named this firmware.
  const usbInspectedFirmware = useSyncExternalStore(
    subscribeInstallFirmwareEvidence,
    getInstallFirmwareEvidence,
    getInstallFirmwareEvidence,
  );
  useEffect(() => {
    if (!isCardTransportConnected(cardLink) || !cardLink?.card) return;
    settleInstallFirmwareVerification({
      ...cardLink.card,
      bootId: cardLink.readiness?.bootId,
    });
  }, [cardLink]);
  const firmwareStatus = useMemo(() => classifyFooterFirmwareStatus(
    resolveFooterFirmwareInstalled({
      transportConnected: isCardTransportConnected(cardLink),
      connectedCard: cardLink.card,
      usbInspectedFirmware,
    }),
    firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null,
    { checking: CARD_LINK_SETTLING_STATES.has(cardLink?.state) || usbInspectedFirmware?.verification === 'restarting' },
  ), [cardLink, firmwareReleaseIdentity.manifest, firmwareReleaseIdentity.state, usbInspectedFirmware]);
  // The manual check: ask the website for the signed release once, then say
  // whether the connected card should take it. Only a press calls this.
  const checkFirmwareRelease = async () => {
    const settled = await firmwareReleaseIdentity.retry();
    if (settled.state !== 'verified') return { reached: false, cardUpdate: false };
    const status = classifyFooterFirmwareStatus(
      resolveFooterFirmwareInstalled({
        transportConnected: isCardTransportConnected(cardLink),
        connectedCard: cardLink.card,
        usbInspectedFirmware,
      }),
      settled.manifest,
      { checking: false },
    );
    return { reached: true, cardUpdate: cardUpdateReady(status) };
  };
  const openSetupTask = useCallback(taskId => {
    if (installActiveRef.current) return;
    markCardSectionNavigation();
    flushProjectAutosave();
    // The same evidence Card Home and the working-screen chip decide from. This
    // used to call deriveSetupJourney with a reduced subset, so the task the
    // shell routed to could name a different step than the screen it landed on.
    const journey = assembleSetupJourney({
      cardLink,
      cardLifecycle,
      commissioningFlow: inspectCardCommissioning().flow,
      project: serializeProject(),
      evidence: getCardJourneyEvidence(),
    });
    const session = readFirmwareUpdateSession();
    const rememberedCardId = cardLink.expectedCard?.id || readPersistedCardIdentity()?.id;
    const uncertainUsbRecovery = session?.mode === 'usb' && ['sending', 'verification-unknown'].includes(session.phase)
      && (!rememberedCardId || rememberedCardId === session.cardId);
    const nextTask = taskId || (uncertainUsbRecovery ? 'update-firmware' : journey.taskId);
    if (nextTask === 'update-firmware') {
      rememberCardReturnIntent({
        hash: routeStore.read(),
        cardId: session?.cardId || cardLink.card?.id || cardLink.readiness?.cardId,
      });
    }
    routeStore.replace(setupTaskRoute(nextTask));
  }, [cardLifecycle, cardLink, flushProjectAutosave, routeStore, serializeProject]);
  const openConnectionCenter = useCallback(() => {
    setConnectPanel({ intent: '' });
    setConnectionCenterOpen(true);
  }, []);
  const openInstallerConnection = useCallback((source, usbProblem = '') => {
    connectCloseArmedRef.current = false;
    setCardControlOpen(false);
    const intent = source === 'first-card' || source === 'first-find' ? source : 'installer';
    setConnectPanel({ intent, usbProblem });
    setConnectionCenterOpen(true);
  }, []);
  const closeConnectionCenter = useCallback(() => {
    setConnectPanel({ intent: '' });
    setConnectionCenterOpen(false);
  }, []);
  // Intent-completion close (phase 5). "Established" for this purpose is a
  // verified command-ready link OR a lifecycle already past the connection
  // question (ready, or confirming — a verified transport whose remaining
  // evidence is not the Connect panel's job).
  const bridgeStatusConfirmed = cardLink.transport !== 'bridge'
    || (Boolean(cardLink.validatedBootId)
      && cardLink.readiness?.bootId === cardLink.validatedBootId
      && cardLink.readiness?.cardId === cardLink.card?.id);
  const cardLinkEstablished = bridgeStatusConfirmed && (connected
    || (isCardTransportConnected(cardLink) && cardLink?.cardBlank === true)
    || cardLifecycle?.state === 'ready'
    || cardLifecycle?.state === 'confirming');
  const cardLinkEstablishedRef = useRef(cardLinkEstablished);
  cardLinkEstablishedRef.current = cardLinkEstablished;
  const connectCloseArmedRef = useRef(false);
  // Screens ask for the Connection Center by dispatching the connect-panel
  // event (via openCardFlow in lib/cardFlowEntry.js) instead of DOM-clicking
  // the footer chip's test id. This takes the same path openCardControl takes
  // for a not-ready card: the control drawer closes so the panel is the one
  // card surface showing.
  useEffect(() => {
    const openPanel = event => {
      if (commissioningShouldSuppressConnectOverlay(inspectCardCommissioning().flow)) {
        setCardControlOpen(false);
        setConnectionCenterOpen(false);
        return;
      }
      setCardControlOpen(false);
      setConnectPanel({ intent: String(event?.detail?.connectIntent || '') });
      setConnectionCenterOpen(true);
      // A panel opened FOR connecting (the event always carries a connect
      // intent) closes itself when the link becomes established while open,
      // so the owner lands back where they asked from instead of on a "Done"
      // resting state. Opened while already established, it stays a normal
      // inspectable panel — nothing to complete, nothing to auto-close.
      connectCloseArmedRef.current = !cardLinkEstablishedRef.current;
    };
    window.addEventListener(OPEN_CONNECT_PANEL_EVENT, openPanel);
    return () => window.removeEventListener(OPEN_CONNECT_PANEL_EVENT, openPanel);
  }, []);
  useEffect(() => {
    if (!connectionCenterOpen) {
      connectCloseArmedRef.current = false;
      // The intent belongs to one opening. Clearing it on close keeps a later
      // footer-chip or drawer open from replaying a stale pre-selection.
      setConnectPanel({ intent: '' });
      return;
    }
    // Only a transition observed while open completes the intent. A pair or
    // take-over mid-flight has not established the link yet, so nothing
    // closes under it; the close fires when its verification lands.
    if (connectCloseArmedRef.current && cardLinkEstablished) {
      const cardId = cardLink.card?.id || cardLink.readiness?.cardId || '';
      connectCloseArmedRef.current = false;
      if (/^lw-[a-f0-9]{12}$/.test(cardId) && !confirmedBoardProfile(cardId)) return;
      setConnectionCenterOpen(false);
    }
  }, [connectionCenterOpen, cardLinkEstablished, cardLink.card?.id, cardLink.readiness?.cardId]);
  useEffect(() => {
    if (cardRoute.section !== 'boards') setBoardSetupEntry(null);
  }, [cardRoute.section]);
  const returnToBoardSetup = () => {
    setBoardSetupEntry(null);
    openCardSection('overview');
    openInstallerConnection();
  };
  const saveLedCountToCard = useCallback(async ({ byItself = false } = {}) => {
    if (cardSaveRef.current) return;
    const host = cardLink.host || cardStatus.host;
    if (!host) return;
    cardSaveRef.current = true;
    setCardSavePending(true);
    dismissNoticeKey('led-count-save-error');
    try {
      const stillOurs = await prepareEditorSave(cardLink, byItself);
      if (!stillOurs) return;
      await withStudioHardwareOperation('save-led-count', async () => {
        if (!stillOurs()) return;
        const snapshot = serializeProject();
        const studioFingerprint = studioFingerprintForCard(snapshot, cardLink);
        const bootBeforeSave = getCardLinkState()?.validatedBootId || '';
        const result = await applyTypedLedCountToCard({
          host,
          transport: cardLink.transport,
          canApply: byItself ? status => stillOurs()
            && stillHoldsDesign(cardLink, projectLifecycle.installation, snapshot.id, status) : undefined,
          project: {
            projectId: snapshot.id,
            projectName: snapshot.name,
            projectRevision: projectLifecycle.editedRevision,
            projectFingerprint: studioFingerprint,
            strips: snapshot.layout?.strips || [],
            patchBoard: snapshot.layout?.patchBoard,
            wiring: snapshot.layout?.wiring,
            // Layout's arrangements carry the swatches' sound reactions: without
            // them a count change would write a config that drops them.
            groupings: snapshot.layout?.groupings || null,
            symmetry: snapshot.layout?.symmetry || null,
            sidesMirrored: snapshot.pattern?.sidesMirrored !== false,
            symSettings: snapshot.pattern?.symSettings || null,
            standaloneController: snapshot.devices?.standaloneController,
            // The fingerprint above was built for this card's capabilities, so
            // the config it labels must be too.
            cardCapabilities: connectedCardCapabilities(cardLink),
          },
        });
        if (result.reason === 'requires-light-test' || result.reason === 'staged-candidate') {
          flushProjectAutosave();
          // A store nobody pressed never takes the owner to another page.
          if (!byItself) openCardFlow('install-project', { startProjectInstall: true });
          return;
        }
        if (!result.applied) return;
        const config = result.runtimePackage?.config || {};
        const cardId = cardLink.card?.id || cardLink.readiness?.cardId;
        // The card says yes, then restarts (about 14 s on the real card). The
        // save is done when it is back and holds this project, not before. A
        // lost reply was already read back through the restart.
        if (!result.result?.replyLost && (result.result?.requiresReboot || result.result?.rebooting)) {
          noteCardRestartPlanned({ waitMs: CARD_RESTART_WAIT_MS });
          try {
            await waitForCardDeploymentVerification({ cardId, config }, {
              readEvidence: () => readCardProjectEvidence({ host, transport: cardLink.transport }),
              restartWaitMs: CARD_RESTART_WAIT_MS,
              restartFromBootId: bootBeforeSave,
              intervalMs: 800,
            });
          } finally {
            noteCardRestartSettled();
          }
        }
        markProjectInstalled({
          generation: projectLifecycle.generation,
          revision: projectLifecycle.editedRevision,
          cardId,
          projectRevision: config.projectRevision,
          projectFingerprint: config.projectFingerprint,
          studioFingerprint,
          verified: true,
        });
      });
    } catch (error) {
      publishNotice({
        key: 'led-count-save-error',
        testId: 'led-count-save-error',
        tone: 'error',
        title: 'Could not save the LED count',
        body: error?.message || 'Check the card connection and try again.',
        source: 'save-led-count',
      });
    } finally {
      cardSaveRef.current = false;
      setCardSavePending(false);
    }
  }, [
    cardLink,
    cardStatus.host,
    flushProjectAutosave,
    markProjectInstalled,
    projectLifecycle.editedRevision,
    projectLifecycle.generation,
    projectLifecycle.installation,
    serializeProject,
  ]);
  const saveProjectToCard = useCallback(async ({ byItself = false } = {}) => {
    if (cardSaveRef.current) return;
    const playbackSceneId = serializeProject()?.expressionScenes?.playbackSceneId;
    if (playbackSceneId) {
      return expressionDeliveryRef.current?.({ sceneId: playbackSceneId, saveBrowserFirst: false, projectPlayback: true });
    }
    const host = cardLink.host || cardStatus.host;
    if (!host) return;
    cardSaveRef.current = true;
    setCardSavePending(true);
    dismissNoticeKey('card-save-error');
    const saveAction = beginEditorSave(cardLink, 'layout', byItself);
    try {
      const stillOurs = await prepareEditorSave(cardLink, byItself);
      if (!stillOurs) return;
      await withStudioHardwareOperation('save-project', async () => {
        const snapshot = serializeProject();
        const studioFingerprint = studioFingerprintForCard(snapshot, cardLink);
        // A comp with an overlay plays on the card as a recording (v3/compOverlaySave.js).
        const compSave = await prepareCompOverlaysForSave({ snapshot, compiledWiring, sectionTargets, cardLink, host });
        // The recording is kept for the next save; keeping it is not an edit.
        if (compSave?.recorded.length) commitProjectStateWithoutEdit(() => setStandaloneController(current => ({ ...current, sequenceAssets: compSave.storedController.sequenceAssets })));
        const cardSnapshot = compSave?.cardController
          ? { ...snapshot, devices: { ...snapshot.devices, standaloneController: compSave.cardController } }
          : snapshot;
        // The same project input Layout's Save to card builds
        // (lib/cardSaveProject.js), so both write identical sections and the
        // install is never marked verified for a config Layout would not send.
        const shapeMap = await resolveShapeMapForProject({
          standaloneController: cardSnapshot.devices?.standaloneController,
          strips: snapshot.layout?.strips || [],
          compiledWiring,
          capabilities: connectedCardEvidence(cardLink)?.capabilities,
        });
        const prepared = prepareCardDeployment(cardSaveProjectFromSnapshot(cardSnapshot, {
          compiledWiring,
          projectRevision: projectLifecycle.editedRevision,
          projectFingerprint: studioFingerprint,
          shapeMap,
        }), connectedCardEvidence(cardLink));
        prepareCardStoragePayload(prepared.runtimePackage, { maxBytes: connectedCardConfigLimitBytes(cardLink) });
        const packageForCard = runtimePackageForCardOperation(prepared.runtimePackage, { operation: 'save' });
        // A slow or briefly quiet card is asked again (F-C1), and the footer
        // does not call it gone while this save is checking it.
        noteCardCheckHold();
        const before = await withCardReadRetry(() => readCardProjectEvidence({ host, transport: cardLink.transport, timeoutMs: CARD_READ_RETRY.timeoutMs }))
          .finally(() => noteCardCheckRelease());
        if (!stillOurs() || (byItself && !stillHoldsDesign(cardLink, projectLifecycle.installation, snapshot.id, before))) return;
        noteCardAction(saveAction, 'storing', { cardId: before.cardId, projectId: snapshot.id, revision: prepared.config.projectRevision });
        const response = await syncRuntimePackageToCard({
          host,
          transport: cardLink.transport,
          runtimePackage: packageForCard,
          allowProjectChange: !byItself,
          canApply: byItself ? evidence => stillOurs()
            && stillHoldsDesign(cardLink, projectLifecycle.installation, snapshot.id, evidence) : undefined,
          mediaInstall: packageForCard.mediaAssets?.length ? {
            project: {
              strips: snapshot.layout?.strips || [],
              patchBoard: snapshot.layout?.patchBoard,
              wiring: snapshot.layout?.wiring,
              compiledWiring,
              groupings: snapshot.layout?.groupings ?? null,
              layoutLayerGroups: snapshot.layout?.layerGroups || [],
              symmetry: snapshot.layout?.symmetry || null, sidesMirrored: snapshot.pattern?.sidesMirrored !== false,
              sectionFamilies: snapshot.layout?.sectionFamilies || [],
              palette: snapshot.pattern?.palette || [],
              hidden: snapshot.layout?.hidden || {},
              bpm: snapshot.pattern?.bpm,
              gammaEnabled: snapshot.pattern?.gammaEnabled,
              gammaValue: snapshot.pattern?.gammaValue,
              symSettings: snapshot.pattern?.symSettings,
              sectionTargets,
            },
            confirmPairing: () => !byItself && window.confirm('Touch a physical control on the Lightweaver card, then choose Continue to save recorded media to this exact card.'),
          } : null,
        });
        const exactPrepared = { ...prepared, cardId: before.cardId };
        let returned;
        const verification = await waitForCardDeploymentVerification(
          exactPrepared,
          { readEvidence: async () => {
            returned = await readCardProjectEvidence({ host, transport: cardLink.transport });
            return returned;
          } },
        );
        const layoutReport = storedByCard(saveAction, verification.cardId, exactPrepared.config, returned?.bootId);
        markProjectInstalled({
          generation: projectLifecycle.generation,
          revision: projectLifecycle.editedRevision,
          cardId: verification.cardId || before.cardId,
          projectRevision: exactPrepared.config.projectRevision,
          projectFingerprint: exactPrepared.config.projectFingerprint,
          studioFingerprint,
          verified: true,
        });
        // Playback and the editable layout are separate stores. A later pickup
        // must find the exact layout we saved, including a return through Undo.
        const previousStatus = cardLink.readiness;
        const marker = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
        const current = () => cardSaveRef.current && !cardSwitchPending() && isProjectLifecycleMarkerCurrent(marker);
        const editable = compSave?.recorded.length ? { ...snapshot, devices: { ...snapshot.devices,
          standaloneController: { ...snapshot.devices.standaloneController, sequenceAssets: compSave.storedController.sequenceAssets },
        } } : snapshot;
        const backup = !current() || !before.bootId || previousStatus?.cardId !== before.cardId
          || previousStatus?.bootId !== before.bootId || previousStatus?.projectId !== snapshot.id
          || !returned?.bootId || returned.cardId !== before.cardId || returned.projectId !== snapshot.id
          || (response.rebooting ? returned.bootId === before.bootId : returned.bootId !== before.bootId)
          ? { ok: false, reason: 'card-changed' }
          : await saveCardBackupAfterInstall({
            layoutCheck: layoutReport?.check,
            host, prepared: exactPrepared, previousStatus, session: cloudLibrary.session, project: editable,
            verifiedBootId: returned.bootId,
            sameBootSave: response.rebooting ? null : { link: cardLink, evidence: returned, current },
          }).catch(() => ({ ok: false, reason: 'failed' }));
        layoutReport?.finish(backup);
        const warning = layoutBackupWarning(backup.reason);
        if (warning && current() && getCardLinkState().card?.id === before.cardId) {
          publishNotice({ key: 'card-save-error', tone: 'warning', title: warning, source: 'layout-backup' });
        }
        if (compSave?.sentences.length) showCompSaveNotice(compSave.sentences);
      });
    } catch (error) {
      finishCardAction(saveAction, 'failed', { code: 'unconfirmed' });
      // Never silent. A change the card keeps for its light test opens that
      // test with one sentence; anything else says what went wrong. The chip
      // stays on Save to card until a later write succeeds.
      const outcome = cardSaveOutcome(error);
      publishNotice(outcome.notice);
      if (outcome.needsLightTest) {
        flushProjectAutosave();
        if (!byItself) openCardFlow('install-project', { startProjectInstall: true });
      }
    } finally {
      finishCardAction(saveAction, 'blocked', { code: 'not-ready' });
      cardSaveRef.current = false;
      setCardSavePending(false);
    }
  }, [
    cardLink.host,
    cardStatus.host,
    cardLink,
    cloudLibrary.session,
    isProjectLifecycleMarkerCurrent,
    flushProjectAutosave,
    compiledWiring,
    markProjectInstalled,
    projectLifecycle.editedRevision,
    projectLifecycle.generation,
    projectLifecycle.installation,
    serializeProject,
    sectionTargets,
    setStandaloneController,
    commitProjectStateWithoutEdit,
  ]);
  // The card holds what this browser last saved to it, and the owner has since
  // edited that same project. Only then does the footer offer Save to card
  // over the installed-controls drawer.
  const ownEditPending = (cardLifecycle.state === 'length-mismatch' || cardLifecycle.state === 'content-mismatch')
    && Boolean(projectLifecycle.installation?.cardId)
    && projectLifecycle.installation.cardId === (cardLink.card?.id || cardLink.readiness?.cardId)
    // Another window changed the card since this browser saved it: that is
    // the stale-save conflict, owned by the save banner, never a footer write.
    && !cardChangedSinceSeen(projectLifecycle.installation, cardLink.readiness);
  const openInstalledCardControl = useCallback(() => {
    setConnectionCenterOpen(false);
    setCardControlOpen(true);
  }, []);
  const [verificationRegion, setVerificationRegion] = useState(null);
  const [verificationEntry, setVerificationEntry] = useState(0);
  const focusVerification = useRef(false);
  useEffect(() => {
    if (verificationRegion && focusVerification.current) {
      verificationRegion.focus();
      focusVerification.current = false;
    }
    if (view !== 'card' || cardRoute.section !== 'install') focusVerification.current = false;
  }, [cardRoute.section, verificationRegion, view]);
  const savedUpdate = readFirmwareUpdateSession();
  const rememberedCardId = cardLink.expectedCard?.id || readPersistedCardIdentity()?.id;
  const observedCardId = cardLink.readiness?.cardId || cardLink.card?.id;
  const onInstallScreen = view === 'card' && cardRoute.section === 'install';
  const atFirmwareVerification = Boolean(verificationRegion) && onInstallScreen;
  const recoveryAllowed = !installActive && !['wrong-card', 'target-mismatch', 'update-rolled-back'].includes(cardLifecycle.state)
    && cardLink.reason !== 'wrong-card';
  // An unreadable cross-window record has no session to subscribe to. Watch
  // its presence for the current card without treating it as a valid transfer.
  const sharedVerificationPending = useSyncExternalStore(subscribeToUsbFirmwareRecovery,
    () => Boolean(recoveryAllowed && observedCardId && (!rememberedCardId || observedCardId === rememberedCardId)
      && hasPendingUsbFirmwareRecovery(observedCardId)), () => false);
  const verifyFirmware = recoveryAllowed
    && (['sending', 'verification-unknown'].includes(savedUpdate?.phase)
      || (savedUpdate?.usbRecoveryId && (atFirmwareVerification || sharedVerificationPending)))
    && (!observedCardId || observedCardId === savedUpdate.cardId)
    && hasResumablePreservingUsbUpdate({
      session: savedUpdate,
      cardId: rememberedCardId || observedCardId,
      releaseManifest: firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null,
    });
  const pendingFirmwareStatus = verifyFirmware || atFirmwareVerification || sharedVerificationPending
    ? {
      ...firmwareStatus, state: 'pending',
      label: firmwareStatus.state === 'disconnected' ? firmwareStatus.label
        : verifyFirmware ? `Card firmware ${firmwareStatus.installedBuildNumber || 'unknown'}`
          : 'Card firmware · Verification pending',
      // Offer a single way back to review. Keep the card control available
      // when the saved record cannot authorize a recovery.
      actionable: !verifyFirmware && !onInstallScreen,
    }
    : firmwareStatus;
  // USB identification and the Wi-Fi control link are independent. Leave
  // recovery, updates and confirmed versions alone. The installer itself
  // reports what the USB inspection found, including an empty boot area.
  const footerLifecycle = onInstallScreen && cardLifecycle.state === 'disconnected' && cardLifecycle.label === 'Not connected'
    ? { ...cardLifecycle, label: 'No Wi-Fi link' } : cardLifecycle;
  const footerFirmware = onInstallScreen && pendingFirmwareStatus.state === 'disconnected'
    && !pendingFirmwareStatus.actionable && pendingFirmwareStatus.releaseBuildNumber
    ? { ...pendingFirmwareStatus, label: `Latest firmware ${pendingFirmwareStatus.releaseBuildNumber}` } : pendingFirmwareStatus;
  let footerSurface = cardSurfaceForLifecycle(cardLifecycle);
  if (verifyFirmware) footerSurface = 'verify-firmware';
  else if (ownEditPending) footerSurface = cardLifecycle.state === 'length-mismatch' ? 'length-save' : 'content-save';
  else if (cardLifecycle.state === 'found-unpaired' && cardLink.discoveredCard?.id) footerSurface = 'pair';
  else if (footerSurface === 'connection-center' && commissioningShouldSuppressConnectOverlay(inspectCardCommissioning().flow)) footerSurface = 'setup';

  if (footerSurface === 'setup' && footerJourney.taskId === 'recover-operation' && cardLifecycle.state === 'attention-required') footerSurface = 'review-recovery';

  // Layout and Patterns carry Save to card in the top bar, so there the chip
  // says only how the card is connected. Every other page has no Save of its
  // own, and keeps it on the chip.
  const saveSurface = footerSurface === 'length-save' || footerSurface === 'content-save' ? footerSurface : '';
  const saveInTopBar = view === 'layout' || view === 'pattern';
  const chipSurface = saveSurface && saveInTopBar
    ? (cardLifecycle.installedControlsReady ? 'card-control' : 'connection-center') : footerSurface;
  // Two quiet minutes after the last edit Studio stores the design on the piece
  // by itself (hooks/useKeepOnPiece.js). Patterns does its own: a look being
  // tried there is not in the project yet.
  const wiringNeedsTest = useWiringNeedsTest();
  const wireTestOn = useWireTestOn();
  const holdsDesign = cardHoldsDesign({
    installation: projectLifecycle.installation, readiness: cardLink.readiness, cardId: cardLink.card?.id || cardLink.readiness?.cardId, projectId: currentProjectId,
  });
  const keeping = useKeepOnPiece({
    active: view === 'layout' && !customerHome, screen: 'layout',
    cardId: cardLink.card?.id || cardLink.readiness?.cardId,
    projectId: currentProjectId, projectName,
    editKey: projectLifecycle.editedRevision,
    loadKey: projectLifecycle.generation,
    pending: Boolean(saveSurface) && holdsDesign && isCardTransportConnected(cardLink),
    stored: holdsDesign && isCardTransportConnected(cardLink) && projectLifecycleLabel === 'Installed on card',
    held: cardBlackedOut || view === 'card' || wiringNeedsTest || wireTestOn || installActive || hardwareOperationActive || commissioningActive
      || new URLSearchParams(routeHash.slice(1)).get('stage') === 'open',
    saving: cardSavePending,
    save: () => { void (saveSurface === 'length-save' && !serializeProject()?.expressionScenes?.playbackSceneId ? saveLedCountToCard({ byItself: true }) : saveProjectToCard({ byItself: true })); },
  });
  const openCardControl = useCallback((pressed = chipSurface) => {
    const surface = typeof pressed === 'string' ? pressed : chipSurface;
    const route = new URLSearchParams(window.location.hash.slice(1));
    if ((surface === 'length-save' || surface === 'content-save')
        && route.get('screen') === 'layout' && route.get('installer') === '1') {
      flushProjectAutosave();
      openCardFlow('install-project', { startProjectInstall: true, installerSetup: true });
      return;
    }
    if (surface === 'length-save') {
      if (serializeProject()?.expressionScenes?.playbackSceneId) void saveProjectToCard();
      else void saveLedCountToCard();
      return;
    }
    if (surface === 'content-save') {
      void saveProjectToCard();
      return;
    }
    // "Found, pair" does what it says (simpler-journeys C5): pairing a card
    // already found is the whole job, the same pairDiscoveredCard the dialog's
    // Connect calls. Only a failure opens the dialog, which then explains it.
    if (surface === 'pair') {
      setCardControlOpen(false);
      void pairDiscoveredCard(cardLink).then(
        result => { if (!result?.ok) setConnectionCenterOpen(true); },
        () => setConnectionCenterOpen(true),
      );
      return;
    }
    if (surface === 'card-control') openInstalledCardControl();
    else if (['setup', 'review-recovery', 'verify-firmware'].includes(surface)) {
      if (surface === 'verify-firmware') {
        focusVerification.current = true;
        setVerificationEntry(entry => entry + 1);
      }
      setCardControlOpen(false);
      setConnectionCenterOpen(false);
      openSetupTask(surface === 'verify-firmware' ? 'update-firmware' : undefined);
    } else {
      setCardControlOpen(false);
      setConnectionCenterOpen(true);
    }
  }, [chipSurface, cardLink, flushProjectAutosave, openInstalledCardControl, openSetupTask, saveLedCountToCard, saveProjectToCard, serializeProject]);
  const closeCardControl = useCallback(() => setCardControlOpen(false), []);
  const reconnectFromCardControl = useCallback(() => {
    setCardControlOpen(false);
    setConnectionCenterOpen(true);
  }, []);
  const manageCardsFromCardControl = useCallback(() => {
    reconnectFromCardControl();
    setConnectPanel({ intent: 'manage-cards' });
  }, [reconnectFromCardControl]);
  const summaryCardId = cardLink.card?.id || cardLink.readiness?.cardId || '';
  useEffect(() => {
    syncCardEditIntent(getCardLinkState());
  }, [summaryCardId, cardLink.state, cardLink.readiness?.projectId, cardLink.readiness?.piece?.id]);
  const openAdvancedPattern = useCallback(pattern => {
    const intent = cardEditIntentForPattern(pattern);
    if (!intent) return;
    const { key: intentKey, id } = intent;
    const url = new URL(window.location.href);
    const alternateKey = intentKey === 'editLook' ? 'editPattern' : 'editLook';
    url.searchParams.delete(alternateKey);
    url.searchParams.set(intentKey, id);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    syncCardEditIntent(cardLink, { fresh: true });
    setCardControlOpen(false);
    openCardSection('overview');
  }, [cardLink, openCardSection]);
  const clearBridgeResult = useCallback(outcome => {
    clearStoredBridgeResult();
    bridgeResultAcceptedRef.current = false;
    setBridgeResult(outcome === 'complete' ? { kind: 'complete' } : null);
  }, []);
  const onConnectCard = useCallback((host = '', { background = false } = {}) => {
    if (directCardControl) {
      if (background && isCardLinkUserDisconnected()) return null;
      if (!background) resumeCardLink();
      return cardStatus.connect?.(host);
    }
    return connectCardLink(host, { background });
  }, [directCardControl, cardStatus.connect]);

  const handoffNavigationBusy = () => installActiveRef.current || hardwareOperationActiveRef.current
    || commissioningActiveRef.current || cardSaveRef.current || expressionPreviewRef.current || getActiveUsbInspection()
    || Boolean(projectNameInputRef.current);

  useEffect(() => {
    const beforeChange = event => {
      if (handoffNavigationBusy() || returningOnlineRef.current || projectFileOpeningRef.current) event.preventDefault();
    };
    window.addEventListener(BEFORE_ACCOUNT_CHANGE, beforeChange);
    return () => window.removeEventListener(BEFORE_ACCOUNT_CHANGE, beforeChange);
  }, []);

  // A slow screen is still loading. Never queue a reload that could run after
  // the screen opens or the worker moves elsewhere. Only this click can reload.
  const reloadPendingScreen = () => {
    if (routeStore.read() !== routeHash) return;
    if (handoffNavigationBusy() || returningOnlineRef.current || projectFileOpeningRef.current
      || cloudLibrary.restoringOnlineProject || cloudLibrary.syncState.status === 'saving'
      || cloudLibrary.workspaceAssets?.status === 'saving'
      || (__LIGHTWEAVER_BUILD_TARGET__ === 'card-local' && projectHasUnsavedChanges)) {
      return 'Finish the current edit, save or card operation before reloading Studio.';
    }
    if (saveBeforeStudioReload() !== true) {
      return 'Studio could not save a safety copy. Keep this tab open. Check for a newer draft in another tab or free up browser storage.';
    }
    window.location.reload();
  };

  const openLocalHandoff = candidate => {
    const selected = readPersistedCardIdentity();
    const linkNow = getCardLinkState();
    if (selected?.id !== candidate?.expectedCardId || (selected?.pickerSelectionId || '') !== candidate?.pickerSelectionId
      || linkNow.handoffCorrelation || isCardLinkConnected(linkNow)) {
      return 'The card connection changed. Check the selected card and try again.';
    }
    if (handoffNavigationBusy()) return 'Finish the current edit or card operation before opening card Studio.';
    const destination = cardStudioHandoffUrl(candidate);
    if (!destination) return 'Studio could not open that card address safely.';
    const projectId = serializeProject().id;
    if (!cloudLibrary.stageOnlineHandoffAssociation(projectId) || !prepareOnlineCardHandoff()) {
      return 'Studio could not save this draft in your browser. Keep this tab open and try again.';
    }
    window.location.assign(destination);
    return '';
  };

  const goBackOnline = async (destination = ONLINE_STUDIO_URL) => {
    if (returningOnlineRef.current) return;
    const report = (body, action) => publishNotice({ key: 'return-online-studio', tone: 'error', body, action });
    if (handoffNavigationBusy()) {
      report('Finish the current edit or card operation before returning to online Studio.');
      return;
    }
    returningOnlineRef.current = true;
    setReturningOnline(true);
    try {
      const saved = await flushProjectAutosaveForNavigation();
      if (!saved.ok) {
        report('Your card edits are still open. Save them before returning to online Studio.', onRenewCardPermission && {
          label: 'Renew card permission',
          onSelect: async () => {
            try {
              await onRenewCardPermission();
              void goBackOnlineRef.current?.(destination);
            } catch (error) {
              report(error?.message || 'The card did not renew permission.');
            }
          },
        });
        return;
      }
      if (handoffNavigationBusy()) {
        report('Finish the current edit or card operation before returning to online Studio.');
        return;
      }
      window.location.assign(destination);
    } finally {
      returningOnlineRef.current = false;
      setReturningOnline(false);
    }
  };

  goBackOnlineRef.current = goBackOnline;
  useEffect(() => {
    if (!handoffSecureTool) return;
    routeStore.replace('#screen=layout');
    void goBackOnlineRef.current?.(onlineStudioToolUrl(handoffSecureTool));
  }, [handoffSecureTool, routeStore]);

  const isProjectSwitchSnapshotCurrent = useCallback(captured => {
    const latest = latestProjectSaveStateRef.current;
    return latest?.project?.id === captured?.project?.id
      && latest.marker.generation === captured?.marker?.generation
      && latest.marker.revision === captured?.marker?.revision
      && latest.remoteId === captured?.remoteId;
  }, []);

  const saveProjectToBrowserGuarded = useCallback(async project => {
    if (flushProjectAutosave() !== true) {
      return { ok: false, reason: 'browser-recovery-failed' };
    }
    const expectedAssociationSnapshot = browserAssociationRef.current;
    const result = await saveCurrentProjectToLibraryGuarded(project, expectedAssociationSnapshot
      ? { expectedAssociationSnapshot }
      : {});
    if (result?.ok) browserAssociationRef.current = result.associationSnapshot;
    return result;
  }, [flushProjectAutosave]);

  const saveBeforeCardProjectSwitch = useCallback(async () => {
    const snapshot = latestProjectSaveStateRef.current;
    return runProjectSwitchSaveBarrier({
      snapshot,
      flushBrowserRecovery: () => flushProjectAutosave(),
      saveAuthoritative: async captured => {
        if (projectAssociationSaveBlocked) {
          return { ok: false, reason: 'association-handoff-failed' };
        }
        if (captured.remoteId) {
          // Waits out a save already on its way, so a switch right after an edit is never refused.
          const result = await cloudLibrary.settleOnlineSave({
            expectedRemoteId: captured.remoteId,
            marker: captured.marker,
          });
          return result?.ok ? { ok: true, destination: 'cloud' } : result;
        }
        try {
          // A fresh card recovery already created its own record, without
          // assigning it as an editable destination. Do not rewrite it.
          if (!browserAssociationRef.current && hasSavedCardPickup(captured)) return { ok: true, destination: 'browser' };
          const result = await saveProjectToBrowserGuarded(captured.project);
          if (!result?.ok) return result;
          if (result.record?.project?.id !== captured.project.id) {
            return { ok: false, reason: 'browser-library-mismatch' };
          }
          markProjectPersisted('browser', captured.marker);
          return { ok: true, destination: 'browser' };
        } catch {
          return { ok: false, reason: 'browser-library-failed' };
        }
      },
      isSnapshotCurrent: isProjectSwitchSnapshotCurrent,
    });
  }, [cloudLibrary, flushProjectAutosave, hasSavedCardPickup, isProjectSwitchSnapshotCurrent, markProjectPersisted, projectAssociationSaveBlocked, saveProjectToBrowserGuarded]);

  // Test strip mode (src/lib/testStrip.js) — a bench/session-only override,
  // never part of the saved project. Read fresh at mount, then kept in sync
  // with any other write (e.g. another tab) via its changed event.
  const [testStrip, setTestStripState] = useState(readTestStrip);
  useEffect(() => {
    const sync = () => setTestStripState(readTestStrip());
    window.addEventListener(TEST_STRIP_CHANGED_EVENT, sync);
    return () => window.removeEventListener(TEST_STRIP_CHANGED_EVENT, sync);
  }, []);
  const onToggleTestStrip = useCallback((enabled) => {
    if (enabled) {
      setTestStripState(startTestStripSession({ length: readTestStrip().length }));
      return;
    }
    void stopTestStripSession({ host: readStoredCardHost(), transport: getCardLinkState().transport })
      .catch(() => {
        // The override is already disabled. A candidate that cannot be proven
        // as ours is deliberately left for the card's normal safety flow.
      });
    setTestStripState(readTestStrip());
  }, []);
  const onTestStripLengthChange = useCallback((rawLength) => {
    const length = Number(rawLength);
    setTestStripState(writeTestStrip({ enabled: readTestStrip().enabled, length }));
  }, []);

  // real project actions
  const onSave = useCallback(async (destination) => {
    if (projectAssociationSaveBlocked) {
      showWorkspaceEvent('Saving is blocked because Studio could not establish a safe destination for this project. Open another project or restore browser storage before retrying.', { kind: 'error', persistent: true, review: true });
      return { ok: false, reason: 'association-save-blocked' };
    }
    if (destination === 'choose') {
      setSaveDialogMode('choose');
      return { ok: false, reason: 'destination-required' };
    }
    if (destination === 'online' || (destination !== 'browser'
      && cloudLibrary.session.status === 'authenticated' && cloudLibrary.activeRemoteProject)) {
      const result = await cloudLibrary.saveNow({ expectedRemoteId: latestProjectSaveStateRef.current.remoteId });
      if (result.ok) showWorkspaceEvent('Saved online');
      else if (result.reason === 'queued' || Number(result.error?.status) >= 500) {
        showWorkspaceEvent('Save queued, waiting to retry online.', { kind: 'offline', persistent: true, review: true, source: 'cloud-save-waiting' });
      } else if (result.reason === 'stale-session' || [401, 403].includes(Number(result.error?.status))) {
        showWorkspaceEvent('Your session changed. Sign in again from Projects.', { kind: 'error', persistent: true, review: true, source: 'cloud-save-session' });
      }
      else if (['workspace-changed', 'unassociated'].includes(result.reason)) {
        showWorkspaceEvent(result.error?.message || 'Could not save online. Open Projects to review the sync status.', {
          kind: 'error', persistent: true, review: true, source: 'cloud-save',
        });
      }
      return result;
    }
    if (destination !== 'browser' && cloudLibrary.session.status === 'authenticated' && cloudLibrary.session.role !== 'customer') {
      setSaveDialogMode('online');
      return { ok: false, reason: 'destination-required' };
    }
    try {
      const { project, marker } = latestProjectSaveStateRef.current;
      const result = await saveProjectToBrowserGuarded(project);
      if (!result?.ok) {
        const error = new Error(result?.reason === 'browser-conflict'
          ? 'Another tab saved a newer browser copy. Reopen that copy before saving again.'
          : 'Studio could not verify this browser save. Export a backup, then try again.');
        error.reason = result?.reason;
        throw error;
      }
      if (isProjectLifecycleMarkerCurrent(marker)) markProjectPersisted('browser', marker);
      showWorkspaceEvent(formatBrowserProjectSaveLabel(result.record));
      return result;
    } catch (error) {
      showWorkspaceEvent(error?.message || 'Browser save failed', { kind: 'error', persistent: true, review: true });
      return { ok: false, reason: error?.reason || 'browser-save-failed', error };
    }
  }, [cloudLibrary, isProjectLifecycleMarkerCurrent, markProjectPersisted, projectAssociationSaveBlocked, saveProjectToBrowserGuarded, showWorkspaceEvent]);

  const stopExpressionScenePreview = useCallback(async (reason = 'user') => {
    const active = expressionPreviewRef.current;
    if (!active) return { restored: true };
    expressionPreviewRef.current = null;
    try {
      return await active.session.stop(reason);
    } finally {
      active.releaseOperation();
    }
  }, []);

  const startExpressionScenePreview = useCallback(async ({ frame, sceneId, onStateChange } = {}) => {
    const changed = { ok: false, reason: 'preview-context-changed', message: 'The project or card changed while physical preview was preparing.' };
    if (!canStartExpressionPreview(expressionPreviewContextRef.current)) return changed;
    if (expressionPreviewRef.current || cardSaveRef.current || hardwareOperationActiveRef.current) {
      return { ok: false, reason: 'busy', message: 'Another card operation is already running.' };
    }
    if (!Array.isArray(frame) || !frame.length) {
      return { ok: false, reason: 'invalid-preview-frame', message: 'Wait for an exact rendered frame before trying it on the lights.' };
    }
    const host = cardLink.host || cardStatus.host;
    const authority = getActiveCardTransportAuthority(host);
    if (!host || !authority || authority.revoked) {
      return { ok: false, reason: 'disconnected', message: 'Connect this exact card before trying the scene on its lights.' };
    }
    const contextKey = expressionPreviewContextRef.current;
    const snapshot = serializeProject();
    if (!snapshot.expressionScenes?.scenes?.some(scene => scene.id === sceneId)) {
      return { ok: false, reason: 'scene-source-mismatch', message: 'The current scene source changed before preview could start.' };
    }
    let evidence;
    try {
      evidence = await readSceneDeliveryCardEvidence({ host, transport: cardLink.transport, cardLink, connected });
    } catch (error) {
      return { ok: false, reason: error?.reason || 'preflight-unavailable', message: 'The card state could not be captured exactly. Physical preview was not started.', error };
    }
    if (!canStartExpressionPreview(expressionPreviewContextRef.current)) return changed;
    const exactCardId = String(evidence.cardId || '').trim();
    const exactBuildId = String(evidence.buildId || '').trim();
    const status = evidence.status || {};
    const exactIdentity = exactCardId
      && exactBuildId
      && exactCardId === String(status.cardId || '').trim()
      && exactCardId === String(evidence.wiringStatus?.cardId || '').trim()
      && exactBuildId === String(status.buildId || '').trim()
      && exactBuildId === String(evidence.wiringStatus?.buildId || '').trim();
    const ready = evidence.cardAccess === 'ready'
      && status.runtimePhase === 'ready'
      && ['knownGoodProject', 'commandReady', 'playbackReady', 'outputReady'].every(flag => status[flag] === true)
      && evidence.wiringStatus?.hasCandidate !== true
      && String(evidence.wiringStatus?.state || '').toLowerCase() === 'known-good';
    if (!exactIdentity || !ready) {
      return { ok: false, reason: exactIdentity ? 'card-not-ready' : 'card-identity-changed', message: 'The exact connected card and its verified wiring must be ready before physical preview can start.' };
    }
    if (String(status.projectId || status.piece?.id || '').trim() !== String(snapshot.id || '').trim()) {
      return { ok: false, reason: 'project-mismatch', message: 'Install this project on the connected card before trying its scene on the lights.' };
    }
    let desiredConfig;
    try {
      desiredConfig = prepareCardDeployment({
        projectId: snapshot.id,
        projectName: snapshot.name,
        projectRevision: projectLifecycle.editedRevision,
        projectFingerprint: status.projectFingerprint || undefined,
        strips: snapshot.layout?.strips || [],
        patchBoard: snapshot.layout?.patchBoard,
        wiring: snapshot.layout?.wiring,
        symmetry: snapshot.layout?.symmetry || null, sidesMirrored: snapshot.pattern?.sidesMirrored !== false,
        standaloneController: snapshot.devices?.standaloneController,
      }, { capabilities: status.capabilities ?? connectedCardCapabilities(cardLink) }).config;
    } catch (error) {
      return { ok: false, reason: 'wiring-identity-unavailable', message: 'This Layout could not be compiled exactly. Install the Layout changes first.', error };
    }
    const topology = compareSceneExpressionPreviewTopology({ cardStatus: status, desiredConfig });
    if (!topology.ok) return topology;
    if (!authority.ownerCapability) {
      return {
        ok: false,
        reason: 'owner-capability-required',
        message: 'Reconnect as the card owner so Studio can verify its saved Layout, then try again.',
      };
    }
    let installedEnvelope;
    try {
      installedEnvelope = validateProjectEnvelope(
        await createCardProjectRepository({ authority }).read(snapshot.id),
      );
    } catch (error) {
      const sourceError = new Error('Studio could not verify the saved Layout on this card. Reconnect as the card owner, then install the Layout changes first.', { cause: error });
      sourceError.reason = error?.reason || error?.code || 'installed-source-unavailable';
      return {
        ok: false,
        reason: sourceError.reason,
        message: sourceError.message,
        error: sourceError,
      };
    }
    if (String(installedEnvelope.contentHash || '').toLowerCase() !== String(status.projectFingerprint || '').toLowerCase()) {
      return {
        ok: false,
        reason: 'installed-source-fingerprint-mismatch',
        message: 'The card source and installed runtime do not identify the same Layout. Install the Layout changes first.',
      };
    }
    const sourceMapping = compareSceneExpressionPreviewSourceMapping({
      installedProject: installedEnvelope.project,
      draftProject: snapshot,
    });
    if (!sourceMapping.ok) return sourceMapping;
    if (!canStartExpressionPreview(contextKey) || expressionPreviewContextRef.current !== contextKey
      || getActiveCardTransportAuthority(host) !== authority) return changed;
    // A rehearsal only sends frames: the lights director never changes the
    // card's look, zones or playlist, and the card resumes its own playback
    // when the claim is released. So nothing is snapshotted or put back.
    const releaseOperation = beginStudioHardwareOperation('scene-rehearsal');
    const claimId = 'scene-expression-rehearsal';
    const identityStillExact = () => expressionPreviewContextRef.current === contextKey
      && !authority.revoked
      && getActiveCardTransportAuthority(host) === authority
      && (!readPersistedCardIdentity()?.id
        || String(readPersistedCardIdentity().id).trim().toLowerCase() === exactCardId.toLowerCase());
    let latestFrame = frame.slice();
    let active = null;
    let dropped = null; // the error of a claim the director dropped because the context changed
    let unsubscribe = () => {};
    const finish = ({ forget = true } = {}) => {
      unsubscribe();
      if (active && expressionPreviewRef.current === active) expressionPreviewRef.current = null;
      active?.releaseOperation();
      if (forget) lightsDirector.forget(claimId);
    };
    const claim = lightsDirector.claim({
      id: claimId,
      level: LIGHTS_LEVEL.screen,
      screen: ['pattern-lab', 'show'],
      getFrame: () => latestFrame,
      host,
      cardId: exactCardId,
      projectId: snapshot.id,
      validate: identityStillExact,
    });
    let reported = '';
    const report = () => {
      const status = lightsDirector.statusFor(claimId);
      if (!status || !active) return;
      const key = `${status.state}:${status.delivered === true}`;
      if (key === reported) return;
      reported = key;
      if (status.state === 'superseded' || status.state === 'error') {
        dropped = status.error?.reason === 'preview-context-changed' ? status.error : null;
        claim.release();
        onStateChange?.({ state: status.state, active: false, error: status.error, restored: false, delivered: false });
        // The ending stays on the director until stop() has read it.
        finish({ forget: false });
      } else if (status.state === 'reconnecting' || (status.state === 'live' && status.delivered !== true && status.stalledMs > 0)) {
        onStateChange?.({ state: 'reconnecting', active: true, error: null, restored: null, delivered: false });
      } else if (status.state === 'live' && status.delivered === true) {
        onStateChange?.({ state: 'live', active: true, error: null, restored: null, delivered: true });
      }
    };
    active = {
      releaseOperation,
      contextKey,
      session: {
        async stop(reason = 'user') {
          unsubscribe();
          claim.release();
          // The card, its connection or the project changed under the
          // rehearsal: say so, and do not wait on a card that may be gone.
          if (!dropped && !identityStillExact()) {
            dropped = Object.assign(new Error('The project, card, or physical mapping changed during preview.'), { reason: 'preview-context-changed' });
          }
          const ended = await whenClaimEnded(claimId, { timeoutMs: dropped ? 2500 : 10_000 });
          if (dropped) { finish(); return { reason, restored: false, ownershipTransferred: false, error: dropped }; }
          finish();
          if (ended?.state === 'error') return { reason, restored: false, ownershipTransferred: false, error: ended.error };
          return { reason, restored: true, ownershipTransferred: ended?.state === 'superseded' };
        },
      },
    };
    unsubscribe = lightsDirector.subscribe(report);
    expressionPreviewRef.current = active;
    return {
      ok: true,
      controller: {
        push: pixels => {
          if (expressionPreviewRef.current !== active || !Array.isArray(pixels) || !pixels.length) return false;
          latestFrame = pixels.slice();
          return true;
        },
        stop: async reason => {
          if (expressionPreviewRef.current === active) return stopExpressionScenePreview(reason);
          return active.session.stop(reason);
        },
        status: () => ({ state: lightsDirector.statusFor(claimId)?.state || 'idle' }),
      },
    };
  }, [canStartExpressionPreview, cardLink, cardStatus.host, connected, projectLifecycle.editedRevision, serializeProject, stopExpressionScenePreview]);

  useEffect(() => {
    if (!editorHostActive && expressionPreviewRef.current) void stopExpressionScenePreview('navigation');
  }, [editorHostActive, stopExpressionScenePreview]);

  const installExpressionScene = useCallback(async ({ sceneId, saveBrowserFirst = false, projectPlayback = false, onProgress } = {}) => {
    if (expressionPreviewRef.current) {
      const stopped = await stopExpressionScenePreview('install');
      if (stopped?.restored !== true && stopped?.ownershipTransferred !== true) {
        return { ok: false, reason: 'preview-restore-unverified', message: 'The previous card playback was not verified, so installation did not start.' };
      }
    }
    if (cardSaveRef.current) return { ok: false, reason: 'busy', message: 'Another card save is already running.' };
    if (saveBrowserFirst) {
      const browserSave = await onSave();
      if (!browserSave?.ok) return { ...browserSave, message: 'Save this project in Studio before installing the scene.' };
    }
    const host = cardLink.host || cardStatus.host;
    const authority = getActiveCardTransportAuthority(host);
    if (!host || !authority) {
      openConnectionCenter();
      return { ok: false, reason: 'disconnected', message: sceneDeliveryFailureMessage('disconnected') };
    }
    const snapshot = serializeProject();
    const marker = {
      generation: projectLifecycle.generation,
      revision: projectLifecycle.editedRevision,
    };
    const sourceHash = sha256Canonical(snapshot);
    const requestedSceneId = String(sceneId || snapshot.expressionScenes?.playbackSceneId || '');
    const playbackChanges = snapshot.expressionScenes?.playbackSceneId !== requestedSceneId;
    const targetRevision = marker.revision + (playbackChanges ? 1 : 0);
    let cardEvidence;
    let plan;
    try {
      cardEvidence = await readSceneDeliveryCardEvidence({
        host,
        transport: cardLink.transport,
        cardLink,
        connected,
      });
      const options = {
        revision: targetRevision,
        expectedHead: cardLink.readiness?.projectHead || null,
        cardEvidence,
      };
      plan = projectPlayback
        ? prepareProjectPlaybackDelivery(withoutCardNote(snapshot), options)
        : prepareExpressionSceneDelivery(withoutCardNote(snapshot), { ...options, sceneId: requestedSceneId });
    } catch (error) {
      const reason = error?.reason || 'preflight-unavailable';
      return { ok: false, reason, message: sceneDeliveryFailureMessage(reason), error };
    }
    if (!plan.ok) return { ...plan, message: sceneDeliveryFailureMessage(plan.reason) };

    const replacement = plan.replacementSummary;
    const replacementCopy = replacement
      ? `This installs ${replacement.nextStepCount} scene step${replacement.nextStepCount === 1 ? '' : 's'} as the card timeline. Your ${replacement.previousLookCount} saved library look${replacement.previousLookCount === 1 ? '' : 's'} ${replacement.previousLookCount === 1 ? 'remains' : 'remain'} in the editable project.`
      : 'This installs the current project playback on the card.';
    const confirmed = window.confirm(
      cardNeedsTouch({ readiness: cardLink.readiness, evidence: cardEvidence })
        ? `${replacementCopy}\n\nTouch a physical control on the Lightweaver card now. Then choose Continue to request a short-lived save permission from that exact card.`
        : `${replacementCopy}\n\nChoose Continue to save to this card.`,
    );
    if (!confirmed) return { ok: false, reason: 'cancelled', message: sceneDeliveryFailureMessage('cancelled'), replacementSummary: replacement };

    cardSaveRef.current = true;
    setCardSavePending(true);
    try {
      const acquireAuthority = async ({ expectedCardId }) => {
        const current = getActiveCardTransportAuthority(host);
        if (current && !current.revoked && current.cardId === expectedCardId) return current;
        return reacquireCardTransportAuthority({
          host,
          expectedCardId,
          transport: cardLink.transport,
        });
      };
      const operations = createSceneDeliveryOperations({
        authority,
        host,
        transport: cardLink.transport,
        cardLink,
        connected,
        acquireAuthority,
        onProgress,
      });
      const result = await runExpressionSceneDelivery(plan, operations);
      if (result.ok && result.state === 'on-card' && result.verification?.status) {
        reportCardStatusEnvelope({
          host,
          status: result.verification.status,
          transport: cardLink.transport,
        });
      }
      const stillCurrent = isProjectLifecycleMarkerCurrent(marker)
        && sha256Canonical(serializeProject()) === sourceHash;
      if (result.ok && result.state === 'on-card' && stillCurrent) {
        if (playbackChanges) {
          setPendingExpressionInstallCommit({
            marker,
            targetRevision,
            planHash: plan.envelope.contentHash,
            cardId: plan.cardId,
            projectRevision: plan.prepared.config.projectRevision,
            projectFingerprint: plan.prepared.config.projectFingerprint,
          });
          setExpressionScenes(current => ({ ...current, playbackSceneId: requestedSceneId }));
        } else {
          markProjectPersisted('card', marker);
          markProjectInstalled({
            ...marker,
            cardId: plan.cardId,
            projectRevision: plan.prepared.config.projectRevision,
            projectFingerprint: plan.prepared.config.projectFingerprint,
            studioFingerprint: plan.envelope.contentHash,
            verified: true,
          });
        }
      }
      return {
        ...result,
        message: result.ok ? 'Scene source and playback were verified on the card.' : sceneDeliveryFailureMessage(result.reason, result.state),
        replacementSummary: replacement,
        installedSceneId: requestedSceneId,
        installedSourceHash: plan.envelope.contentHash,
        currentDraftRetained: !stillCurrent,
      };
    } finally {
      cardSaveRef.current = false;
      setCardSavePending(false);
    }
  }, [
    cardLink,
    cardStatus.host,
    connected,
    isProjectLifecycleMarkerCurrent,
    markProjectInstalled,
    markProjectPersisted,
    onSave,
    openConnectionCenter,
    projectLifecycle.editedRevision,
    projectLifecycle.generation,
    serializeProject,
    setExpressionScenes,
    stopExpressionScenePreview,
  ]);
  expressionDeliveryRef.current = installExpressionScene;

  useEffect(() => {
    const pending = pendingExpressionInstallCommit;
    if (!pending) return;
    if (projectLifecycle.generation !== pending.marker.generation
      || projectLifecycle.editedRevision > pending.targetRevision) {
      setPendingExpressionInstallCommit(null);
      return;
    }
    if (projectLifecycle.editedRevision !== pending.targetRevision) return;
    const current = serializeProject();
    if (sha256Canonical(withoutCardNote(current)) !== pending.planHash) {
      setPendingExpressionInstallCommit(null);
      return;
    }
    const marker = { generation: pending.marker.generation, revision: pending.targetRevision };
    markProjectPersisted('card', marker);
    markProjectInstalled({
      ...marker,
      cardId: pending.cardId,
      projectRevision: pending.projectRevision,
      projectFingerprint: pending.projectFingerprint,
      studioFingerprint: pending.planHash,
      verified: true,
    });
    setPendingExpressionInstallCommit(null);
  }, [
    markProjectInstalled,
    markProjectPersisted,
    pendingExpressionInstallCommit,
    projectLifecycle.editedRevision,
    projectLifecycle.generation,
    serializeProject,
  ]);

  const onLaunchBridge = useCallback(async operation => {
    await launchBridgeOperation(operation, {
      persistProject: async () => {
        const result = await saveProjectToBrowserGuarded(serializeProject());
        if (!result?.ok) {
          const error = new Error('Studio could not safely save this project in the browser before opening the Bridge.');
          error.reason = result?.reason;
          throw error;
        }
        const record = result.record;
        markProjectPersisted('browser');
        if (operation === 'install-current-release' || operation === 'recover-current-release') {
          const commissioningSaved = await writeCardCommissioning(beginCardCommissioning({
            source: 'native-bridge',
            operation,
            strategy: 'clean-recovery',
            projectRecord: record,
            projectRevision: projectLifecycle.editedRevision,
            projectGeneration: projectLifecycle.generation,
          }));
          if (commissioningSaved !== true) {
            const error = new Error('Studio saved the project, but could not save the card recovery state. Check browser storage, then try opening Bridge again. Bridge was not opened.');
            error.reason = 'commissioning-save-failed';
            throw error;
          }
        }
      },
      navigate: url => {
        const testNavigate = window.__LW_BRIDGE_NAVIGATE_FOR_TEST__;
        if (typeof testNavigate === 'function') testNavigate(url);
        else window.location.assign(url);
      },
    });
  }, [markProjectPersisted, projectLifecycle.editedRevision, projectLifecycle.generation, saveProjectToBrowserGuarded, serializeProject]);
  // Save a copy to the computer. Where the browser can remember a file, the
  // owner picks it once and Home remembers it, so the next save can go straight
  // back to the same file. Elsewhere this is the plain download it always was.
  // `copyOf` saves another project (a browser copy chosen in Home) and leaves
  // the open project's saved state alone.
  const saveCopyToComputer = useCallback(async (copyOf = null) => {
    const state = latestProjectSaveStateRef.current;
    const project = copyOf || state.project;
    const marker = copyOf ? null : state.marker;
    const partialCardCopy = projectCopyKind(project) === 'card-partial';
    let pickedFileName;
    let pickedKey;
    const remember = async text => pickAndWriteNewProjectFile({
      suggestedName: canonicalProjectFileName(project.name),
      text,
      meta: {
        projectId: project.id,
        projectName: project.name,
        summary: (() => { try { return projectSummary(project); } catch { return null; } })(),
        savedAt: Date.now(),
      },
    });
    try {
      const ok = await exportProjectToFile({
        serializeProject: () => project,
        projectName: project.name,
        download: fileAccessSupported()
          ? async (filename, payload) => {
            const picked = await remember(JSON.stringify(payload, null, 2));
            if (picked.ok) {
              pickedFileName = picked.fileName;
              pickedKey = picked.entry?.key;
              return true;
            }
            if (picked.reason === 'cancelled') return false;
            return downloadJsonFile(filename, payload);
          }
          : downloadJsonFile,
      });
      if (!ok) {
        showWorkspaceEvent('No backup file was saved.', { kind: 'info' });
        return;
      }
      if (marker && isProjectLifecycleMarkerCurrent(marker)) {
        markProjectPersisted('file', marker);
        if (pickedFileName) setProjectFileLink({ generation: marker.generation, key: pickedKey });
      }
      const filename = pickedFileName || canonicalProjectFileName(project.name);
      showWorkspaceEvent(partialCardCopy
        ? `Partial card copy saved: ${filename} (no artwork)`
        : `Backup ready: ${filename}`);
      return true;
    } catch (error) {
      const reason = error?.message || 'Try saving again.';
      showWorkspaceEvent(`Could not save the project backup. ${reason}`, { kind: 'error', persistent: true });
    }
    return false;
  }, [isProjectLifecycleMarkerCurrent, markProjectPersisted, showWorkspaceEvent]);

  // Save the open project back to the file Home remembers for it.
  const saveToRememberedFile = useCallback(async entry => {
    const { project, marker } = latestProjectSaveStateRef.current;
    if (!entry?.key || entry.key !== currentFile?.key || entry.projectId !== project.id || currentFile.generation !== marker.generation) {
      showWorkspaceEvent('The open file changed. Choose where to save a copy.', { kind: 'error' });
      return;
    }
    try {
      const text = JSON.stringify(await makePortableProject(project), null, 2);
      const result = await writeRememberedProjectFile(entry.key, text, { projectId: project.id });
      if (result.ok) {
        if (isProjectLifecycleMarkerCurrent(marker)) markProjectPersisted('file', marker);
        showWorkspaceEvent(`Saved to ${entry.fileName}`);
        return;
      }
      if (result.reason === 'changed') {
        showWorkspaceEvent('This file now belongs to a different project or was removed. Choose where to save a copy.', { kind: 'error', persistent: true });
        return;
      }
      if (result.reason === 'missing') {
        showWorkspaceEvent(`${entry.fileName} is no longer there. Choose where to save it.`, { kind: 'info' });
        await saveCopyToComputer();
        return;
      }
      showWorkspaceEvent(result.reason === 'denied'
        ? `The browser did not allow saving to ${entry.fileName}. Try again and allow it.`
        : `Could not save to ${entry.fileName}. Try again.`, { kind: 'error', persistent: true });
    } catch (error) {
      showWorkspaceEvent(`Could not save to ${entry.fileName}. ${error?.message || 'Try again.'}`, { kind: 'error', persistent: true });
    }
  }, [currentFile, isProjectLifecycleMarkerCurrent, markProjectPersisted, saveCopyToComputer, showWorkspaceEvent]);

  // Home is part of the URL: `home=<page>` on top of the current screen.
  // Opening is a step Back can undo; closing from the screen takes that step
  // back, and closing because a project opened just removes the param.
  // Account is one history entry across a switch. Your pieces uses the
  // personal dialog in its place, never a second dialog over a hidden page.
  const requestedHomePage = homePageFromHash(routeHash);
  const homePage = customerHome && requestedHomePage !== 'account' ? '' : requestedHomePage;
  const personalAccount = customerHome && homePage === 'account' && !signIn;
  const shownHomeOutcome = useRef(false);
  useEffect(() => {
    if (!googleOutcome || googleOutcome === 'success' || (!googleFromAccount && !workerInLibrary)) return;
    const destination = googleFromAccount ? 'account' : 'online';
    if (homePage === destination && cloudLibrary.session.status !== 'loading') shownHomeOutcome.current = true;
    else if (shownHomeOutcome.current) setGoogleOutcome(null);
  }, [cloudLibrary.session.status, googleFromAccount, googleOutcome, homePage, workerInLibrary]);
  const homePushedRef = useRef(false);
  const [openingSavedWork, setOpeningSavedWork] = useState(false);
  useEffect(() => {
    if (!homePage) homePushedRef.current = false;
    if (homePage !== 'recent') setOpeningSavedWork(false);
  }, [homePage]);
  const openHome = useCallback((page = 'recent') => {
    if (customerHomeRef.current && page !== 'account') return;
    const current = routeStore.read();
    if (homePageFromHash(current)) { routeStore.replace(withHomePage(current, page)); return; }
    homePushedRef.current = routeStore.push(withHomePage(current, page));
  }, [routeStore]);
  const closeHome = useCallback(() => {
    const current = routeStore.read();
    if (!homePageFromHash(current)) return;
    if (homePushedRef.current && window.history.length > 1) {
      homePushedRef.current = false;
      window.history.back();
    } else routeStore.replace(withoutHome(current));
  }, [routeStore]);
  const closeHomeInPlace = useCallback(() => {
    const current = routeStore.read();
    if (homePageFromHash(current)) routeStore.replace(withoutHome(current));
  }, [routeStore]);
  const openHomePiece = useCallback(id => {
    routeStore.replace(withHomePiece(routeStore.read(), id));
  }, [routeStore]);
  const setHomePage = useCallback(page => {
    setOpeningSavedWork(false);
    routeStore.replace(withHomePage(routeStore.read(), page));
  }, [routeStore]);
  const onDownload = useCallback(() => saveCopyToComputer(), [saveCopyToComputer]);
  const onLoad = useCallback(source => {
    setOpeningSavedWork(source === 'first-card');
    openHome('recent');
  }, [openHome]);
  const openOnlineProjects = useCallback(() => openHome('online'), [openHome]);
  useEffect(() => {
    const open = event => setSignIn({ from: event.detail?.from === 'projects' ? 'projects' : 'studio', outcome: null });
    window.addEventListener(OPEN_SIGN_IN_EVENT, open);
    return () => window.removeEventListener(OPEN_SIGN_IN_EVENT, open);
  }, []);
  const closeSignIn = useCallback(() => setSignIn(null), []);
  // Back from Google, signed in: say so once, quietly, where they left off.
  const googleWelcomePending = useRef(googleReturnsHere && googleOutcome === 'success' && googleFrom === 'studio');
  useEffect(() => {
    if (!googleWelcomePending.current || cloudLibrary.session.status !== 'authenticated') return;
    googleWelcomePending.current = false;
    const name = cloudLibrary.session.displayName;
    showWorkspaceEvent(`Signed in${name ? ` as ${name}` : ''}`);
  }, [cloudLibrary.session.displayName, cloudLibrary.session.status, showWorkspaceEvent]);
  // Preferences' "Manage projects" button (and any other surface) opens the
  // panel through this event, the same pattern as the Connect panel.
  useEffect(() => {
    const open = event => openHome(typeof event?.detail?.page === 'string' ? event.detail.page : 'recent');
    window.addEventListener(OPEN_PROJECTS_PANEL_EVENT, open);
    return () => window.removeEventListener(OPEN_PROJECTS_PANEL_EVENT, open);
  }, [openHome]);
  // Retry for the association save block: re-run the exact handoff the current
  // workspace needs; success lifts the block (the banner disappears).
  const retryAssociationSaveBlock = useCallback(async () => {
    const result = await retryAssociationHandoff({
      hasActiveCloudProject: Boolean(cloudLibraryRef.current.activeRemoteProject?.id),
      io: associationIo,
    });
    if (result.ok) showWorkspaceEvent('Saving works again. Save the project to keep this work.');
  }, [associationIo, showWorkspaceEvent]);
  const onMatchedCardProjectLoaded = useCallback(async ({ source, recordId, recordSnapshot, expectedMarker }) => {
    const markerPresent = Number.isSafeInteger(expectedMarker?.generation)
      && Number.isSafeInteger(expectedMarker?.revision);
    if (source === 'browser' && !markerPresent) {
      return { ok: false, reason: 'lifecycle-marker-required' };
    }
    const associationIsCurrent = () => !markerPresent || isProjectLifecycleMarkerCurrent(expectedMarker);
    // Every destination change runs through lib/projectAssociation.js — the
    // one audited set of mutual-exclusion transitions (cloud clears the
    // browser pointer, browser detaches cloud, failures block saving).
    if (source === 'cloud') {
      if (!associationIsCurrent()) return { ok: false, reason: 'superseded' };
      return adoptCloudProjectAssociation(associationIo);
    }
    if (!['browser', 'production', 'unassociated'].includes(source)) return { ok: true };
    if (source === 'browser') {
      return adoptBrowserRecordAssociation({
        recordId,
        recordSnapshot,
        isMarkerCurrent: associationIsCurrent,
        io: {
          ...associationIo,
          markProjectPersisted: () => markProjectPersisted('browser', expectedMarker),
          markProjectEdited,
        },
      });
    }
    return adoptUnassociatedWorkspace({ isMarkerCurrent: associationIsCurrent, io: associationIo });
  }, [associationIo, isProjectLifecycleMarkerCurrent, markProjectEdited, markProjectPersisted]);
  const onMatchedCardProjectVerified = useCallback(({ evidence, expectedMarker }) => {
    if (!Number.isSafeInteger(expectedMarker?.generation)
      || !Number.isSafeInteger(expectedMarker?.revision)
      || !evidence?.cardId
      || !Number.isSafeInteger(evidence?.projectRevision)
      || evidence.projectRevision < 0
      || !/^[a-f0-9]{16,64}$/.test(String(evidence?.projectFingerprint || ''))) {
      return { ok: false, reason: 'exact-installation-evidence-required' };
    }
    // Bind the normalized Studio snapshot that actually replaced the project.
    // A signed production restore can gain current schema defaults; its live
    // structure need not hash to the card's installed package fingerprint.
    const snapshot = latestProjectSaveStateRef.current;
    if (!isProjectLifecycleMarkerCurrent(expectedMarker)
      || snapshot?.marker?.generation !== expectedMarker.generation
      || snapshot?.marker?.revision !== expectedMarker.revision) {
      return { ok: false, reason: 'superseded' };
    }
    const next = markProjectInstalled({
      generation: expectedMarker.generation,
      revision: expectedMarker.revision,
      cardId: evidence.cardId,
      projectRevision: evidence.projectRevision,
      projectFingerprint: evidence.projectFingerprint,
      studioFingerprint: studioFingerprintForCard(snapshot.project, undefined, evidence.projectFingerprint),
      verified: true,
    });
    return next?.installedRevision === expectedMarker.revision
      && next?.installation?.verified === true
      ? { ok: true }
      : { ok: false, reason: 'superseded' };
  }, [isProjectLifecycleMarkerCurrent, markProjectInstalled]);
  const openBrowserProject = useCallback(async (project, checks) => {
    const recordId = String(project?.id || '');
    const recordSnapshot = readProjectLibraryRecordSnapshot(recordId);
    if (!recordSnapshot.record || recordSnapshot.record.project?.id !== project?.project?.id) {
      return { ok: false, reason: 'browser-conflict' };
    }
    const replacement = await replaceProject(recordSnapshot.record.project, { canApply: checks?.canApply });
    if (!replacement.ok) return replacement;
    const association = await onMatchedCardProjectLoaded({
      source: 'browser',
      recordId,
      recordSnapshot,
      expectedMarker: replacement.marker,
    });
    return association.ok ? replacement : { ...association, replacementCommitted: true };
  }, [onMatchedCardProjectLoaded, replaceProject]);
  const onNew = useCallback(async checks => {
    // Without this the connected card's piece opens over the empty layout at once.
    keepOpenProjectOnCard(getCardLinkState());
    const result = await replaceWithNewProject({ canApply: checks?.canApply });
    if (result.ok) clearAllProjectAssociations(associationIo);
    return result;
  }, [associationIo, replaceWithNewProject]);
  const onStartNewProject = useCallback(async checks => {
    const result = await onNew(checks);
    if (result?.ok) navigateStudio('layout');
    return result;
  }, [navigateStudio, onNew]);
  // THE association cleanup a project-file import performs after a committed
  // replacement — lib/projectTransfer.js owns the order; these are the app's
  // handles on the three association stores. Shared with every import surface
  // through the CardActionsProvider (importProjectFile), so Setup, Layout, and
  // Preferences imports run exactly this sequence too.
  const projectImportCleanup = useMemo(
    () => createImportAssociationCleanup(associationIo),
    [associationIo],
  );
  // `handle` is the file's handle when the browser gave one (the file picker,
  // an installed-app launch); Home remembers it so the file can be saved to
  // again without asking where it is.
  const openProjectFile = useCallback(async (file, handle = null) => {
    if (!file || projectFileOpeningRef.current) return { ok: false, reason: 'busy' };
    projectFileOpeningRef.current = true;
    setProjectFileOpening(true);
    let outcome = { ok: false };
    try {
      const result = await importProjectFromPickedFile(file, { replaceProject, ...projectImportCleanup });
      outcome = result;
      if (result.ok) {
        const link = { generation: result.marker?.generation, opened: true };
        setProjectFileLink(link);
        closeHomeInPlace();
        if (handle) {
          const opened = result.project;
          try {
            const entry = await rememberProjectFile(handle, {
              projectId: opened?.id,
              projectName: opened?.name,
              summary: (() => { try { return projectSummary(opened); } catch { return null; } })(),
              openedAt: Date.now(),
            });
            if (entry) setProjectFileLink(previous => previous === link ? { ...link, key: entry.key } : previous);
          } catch { /* the project is open; only the shortcut to its file is missing */ }
        }
        if (result.missingRecordingNotice) {
          showWorkspaceEvent(result.missingRecordingNotice, { kind: 'info', persistent: true });
        } else {
          showWorkspaceEvent(`Opened ${result.project?.name || 'project'} from file`);
        }
      } else if (result.reason === 'invalid') {
        showWorkspaceEvent('Could not open this project file. Choose a compatible Lightweaver project backup.', { kind: 'error', persistent: true });
      }
    } catch (error) {
      const reason = error instanceof SyntaxError ? 'Choose a valid Lightweaver project backup.' : error?.message || 'Try opening the file again.';
      showWorkspaceEvent(`Could not open this project file. ${reason}`, { kind: 'error', persistent: true });
      outcome = { ok: false, error };
    } finally {
      projectFileOpeningRef.current = false;
      setProjectFileOpening(false);
    }
    return outcome;
  }, [closeHomeInPlace, projectImportCleanup, replaceProject, showWorkspaceEvent]);
  const onFile = useCallback(async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    await openProjectFile(file);
  }, [openProjectFile]);
  // Open file…: the browser's file picker where it has one (so the file can be
  // remembered), else the plain file input.
  const onOpenFile = useCallback(async () => {
    if (projectFileOpeningRef.current) return;
    if (fileAccessSupported()) {
      const picked = await pickProjectFileToOpen();
      if (picked.ok) { await openProjectFile(picked.file, picked.handle); return; }
      if (picked.reason === 'cancelled') return;
    }
    fileInputRef.current?.click();
  }, [openProjectFile]);
  // A remembered file: the browser asks permission, then it opens like any file.
  const openFileEntry = useCallback(async entry => {
    const read = await readRememberedProjectFile(entry.key);
    if (!read.ok) {
      showWorkspaceEvent(read.reason === 'missing'
        ? `${entry.fileName} is no longer there. Remove it from the list or open it again.`
        : read.reason === 'denied'
          ? `The browser did not allow reading ${entry.fileName}. Try again and allow it.`
          : `Could not open ${entry.fileName}.`, { kind: 'error', persistent: true });
      return { ok: false, reason: read.reason };
    }
    return openProjectFile(read.file, read.handle);
  }, [openProjectFile, showWorkspaceEvent]);
  // A project file opened from Finder ("Open with Lightweaver Studio") in the
  // installed app takes the same path as one picked with Open file.
  useEffect(() => onLaunchFiles((files, handles) => openProjectFile(files[files.length - 1], handles?.[files.length - 1] || null)), [openProjectFile]);
  const reportOpenFailure = useCallback(result => showWorkspaceEvent(
    result?.error?.message || (result?.reason === 'stale-session'
      ? 'Your session changed. Sign in again from Projects.'
      : 'The project could not be opened.'),
    { kind: 'error', persistent: true, review: true },
  ), [showWorkspaceEvent]);
  const onOnlineProjectOpened = useCallback((result, { sharedCopy = false } = {}) => {
    // A fresh share URL has no Home overlay. Open the redeemed copy in Layout
    // just like an assigned draft, without interrupting an explicit card task.
    const current = routeStore.read();
    const params = new URLSearchParams(current.slice(1));
    const editDraft = (sharedCopy || (result?.project?.draftOfProjectId && homePageFromHash(current)))
      && cloudLibraryRef.current?.session?.role === 'customer'
      && params.get('screen') === 'card' && ['overview', 'setup'].includes(cardRouteFromHash(current).section)
      && !params.has('task') && !params.has('next') && !params.has('intent') && !params.has('installer');
    if (editDraft) {
      resumeUserNavigated.current = true;
      routeStore.replace('#screen=layout');
    } else if (!sharedCopy) closeHomeInPlace();
    setGoogleOutcome(null);
    if (result?.project?.missingRecordingNotice) {
      showWorkspaceEvent(result.project.missingRecordingNotice, { kind: 'info', persistent: true });
    } else if (sharedCopy) {
      showWorkspaceEvent('Your copy is ready');
    }
  }, [closeHomeInPlace, routeStore, showWorkspaceEvent]);
  // One way to open any project Home lists, wherever it lives.
  const openHomeItem = useCallback(async (item, { inline = false, checks } = {}) => {
    try {
      if (item.source === 'device') {
        const result = await openBrowserProject(item.raw, checks);
        if (result?.ok) closeHomeInPlace();
        else if (!['cancelled', 'superseded'].includes(result?.reason)) reportOpenFailure(result);
        return result;
      }
      if (item.source === 'online') {
        const result = await cloudLibraryRef.current.openProject(item.raw, checks);
        if (result?.ok) onOnlineProjectOpened(result);
        else if (!inline && !['cancelled', 'superseded'].includes(result?.reason)) reportOpenFailure(result);
        return result;
      }
      return await openFileEntry(item.raw);
    } catch (error) {
      reportOpenFailure({ error });
      return { ok: false, error };
    }
  }, [closeHomeInPlace, onOnlineProjectOpened, openBrowserProject, openFileEntry, reportOpenFailure]);
  const openCardHomeFromHome = useCallback(() => {
    resumeUserNavigated.current = true;
    routeStore.push('#screen=card&section=overview');
  }, [routeStore]);

  const cardSetupOpen = view === 'discovery' || cardSetupPersistent;
  const isPhone = useIsPhone();
  const [loadingLayout, setLoadingLayout] = useState(false);
  const underlyingView = view === 'discovery'
    ? studioViewFromHash(cardSetupReturnHashRef.current, viewOpts())
    : view;
  const underlyingCardRoute = view === 'discovery'
    ? cardRouteFromHash(cardSetupReturnHashRef.current)
    : cardRoute;
  const Screen = SCREEN_BY_ID[underlyingView];
  // Looks and Play hold more than one job, so they get a tab row above the
  // screen. Card and Layout keep their own full-height screens.
  const currentRoom = roomForView(underlyingView);
  const roomHasTabs = currentRoom?.id === 'looks';
  const wrapRoom = content => (roomHasTabs ? (
    <div className="room-shell" data-room={currentRoom.id}>
      <RoomHeader room={currentRoom} view={underlyingView} onSelect={navigateRoomTab} />
      <div className="room-body">{content}</div>
    </div>
  ) : content);
  // Every view of the current room that has been opened since the owner
  // entered the room stays mounted, so a tab switch keeps Lab's undo and
  // drafts and Show's sound. Leaving the room unmounts them all (RoomPanes is
  // keyed by room), exactly as a screen change did before the rooms.
  const roomKey = currentRoom?.id || underlyingView;
  const [roomVisits, setRoomVisits] = useState({ room: roomKey, views: [underlyingView] });
  const paneViews = roomVisits.room === roomKey
    ? (roomVisits.views.includes(underlyingView) ? roomVisits.views : [...roomVisits.views, underlyingView])
    : [underlyingView];
  useEffect(() => {
    setRoomVisits(current => (current.room === roomKey && current.views.includes(underlyingView)
      ? current
      : { room: roomKey, views: current.room === roomKey ? [...current.views, underlyingView] : [underlyingView] }));
  }, [roomKey, underlyingView]);
  const screenProps = {
    // A rename or an edited look can leave the starter layout in place.
    // Keep the draft and its controls visible on the next visit.
    enteredFromWelcome: enteredFromWelcome && projectLifecycleLabel === 'New project' && !projectHasUnsavedChanges,
    firstFindAvailable: view === 'card' && !homePage && !connectionCenterOpen && !cardSetupOpen && !cardControlOpen,
    onFirstFindSelection: setFirstFindPort,
    connected: connected,
    // Patterns can wait for the same verified return on a tab left open.
    // Keep the link's own status polling active during address recovery.
    restoringCardConnection: restoringCardConnection || checkingMovedCard,
    // Only the bare opening can resume somewhere else after the saved card answers.
    restoringCardHome: restoringCardConnection && !originalStudioEntryHash
      && !resumeUserNavigated.current && routeHash === resumeEntryHash.current,
    cardHost: cardLink.host || cardStatus.host,
    cardLink: cardLink,
    cardLifecycle: cardLifecycle,
    onConnectCard: onConnectCard,
    onOpenLocalHandoff: __LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? undefined : openLocalHandoff,
    onOpenSecureStudioTool: returnToOnlineStudio ? tool => goBackOnlineRef.current?.(onlineStudioToolUrl(tool)) : undefined,
    onOpenConnectionCenter: openConnectionCenter,
    onOpenInstallerConnection: openInstallerConnection,
    boardSetupEntry: boardSetupEntry,
    onReturnToBoardSetup: returnToBoardSetup,
    onOpenProjects: onLoad,
    go: navigateStudio,
    onOpenSection: openCardSection,
    onReturnFromTool: returnFromCardTool,
    onOpenSetupTask: openSetupTask,
    onFirmwareRecoveryState: retainFirmwareRecoveryState,
    pairingInDialog: connectionCenterOpen && footerSurface === 'pair',
    onVerifyFirmware: verifyFirmware ? openCardControl : undefined,
    onVerificationRegion: setVerificationRegion,
    verificationEntry: verificationEntry,
    pendingInstallationVerification: pendingInstallationVerification,
    firmwareStatus: firmwareStatus,
    firmwareReleaseManifest: firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null,
    firmwareReleasePending: firmwareReleaseIdentity.state === 'loading',
    onRenameProject: setProjectName,
    replaceProject: replaceProject,
    currentProject: serializeProject(),
    projectGeneration: projectLifecycle.generation,
    activeCloudProjects: cloudLibrary.activeProjects,
    browserProjects: cloudLibrary.browserProjects,
    readBrowserProjects: listProjectLibraryRecords,
    readCloudProject: cloudLibrary.readCardProjectCandidate,
    openMatchingCardProject: cloudLibrary.openMatchingCardProject,
    confirmProjectReplacement: requestReplacementConfirmation,
    saveBeforeCardProjectSwitch: saveBeforeCardProjectSwitch,
    saveProjectToBrowserGuarded: saveProjectToBrowserGuarded,
    isProjectSwitchSnapshotCurrent: isProjectSwitchSnapshotCurrent,
    onMatchedProjectLoaded: onMatchedCardProjectLoaded,
    onMatchedProjectVerified: onMatchedCardProjectVerified,
    onStartNewProject: onStartNewProject,
    onSaveProject: onSave,
    onInstallExpressionScene: installExpressionScene,
    expressionInstallationReceipt: expressionInstallationReceipt,
    onStartExpressionScenePreview: startExpressionScenePreview,
    onStopExpressionScenePreview: stopExpressionScenePreview,
    onExpressionSceneEditorOpenChange: setShowSceneEditorOpen,
    expressionPreviewContextKey: expressionPreviewContextKey,
    route: underlyingCardRoute,
    customerHome,
    onOpenCardControl: openCardControl,
    // An edit to the project the card already holds saves where the owner is.
    onSaveInPlace: saveSurface ? () => openCardControl(saveSurface) : null,
    cardSavePending,
    keepFailed: keeping.failed || !holdsDesign,
  };
  let persistentNotice = null;
  if (cloudLibrary.session.error?.code === 'account_changed') {
    persistentNotice = {
      key: 'account-changed',
      kind: 'offline',
      source: 'account-changed',
      message: cloudLibrary.session.error.reason === 'sign-in'
        ? 'Couldn’t confirm sign in. Check before using another code.'
        : cloudLibrary.session.error.reason === 'sign-out'
        ? 'Couldn’t confirm sign out. Check before leaving this browser.'
        : cloudLibrary.session.error.reason === 'switch'
          ? 'Couldn’t confirm the switch. Online saving is paused.'
          : 'Account changed. Online saving is paused. Your draft is still here.',
      persistent: true,
    };
  } else if (cloudLibrary.activeRemoteProject && cloudLibrary.syncState.conflict) {
    persistentNotice = {
      key: `conflict:${cloudLibrary.activeRemoteProject.id}:${cloudLibrary.syncState.conflict.error?.requestId || 'active'}`,
      kind: 'conflict',
      source: 'cloud-sync',
      message: 'Online conflict. Choose which revision to keep.',
      persistent: true,
      review: true,
    };
  } else if (cloudLibrary.activeRemoteProject && cloudLibrary.syncState.status === 'error') {
    const syncError = cloudLibrary.syncState.error;
    persistentNotice = {
      key: `error:${cloudLibrary.activeRemoteProject.id}:${syncError?.code || syncError?.message || 'active'}`,
      kind: 'error',
      source: 'cloud-sync',
      message: (['payload_too_large', 'project_media_unavailable'].includes(syncError?.code) && syncError.message)
        || 'Online save needs attention.',
      persistent: true,
      review: true,
    };
  } else if (cloudLibrary.firstSave?.message && !cloudLibrary.firstSave.copyRequired) {
    persistentNotice = {
      key: `first-save:${cloudLibrary.firstSave.requestId || cloudLibrary.firstSave.projectId}`,
      kind: 'error',
      source: 'cloud-sync',
      message: cloudLibrary.firstSave.message,
      persistent: true,
      review: true,
    };
  } else if (cloudLibrary.activeRemoteProject && !cloudLibrary.syncState.online) {
    persistentNotice = {
      key: `offline:${cloudLibrary.activeRemoteProject.id}`,
      kind: 'offline',
      message: 'Offline. Browser recovery continues until the online project can sync.',
      persistent: true,
      review: false,
    };
  }
  useEffect(() => {
    if (!persistentNotice) setDismissedPersistentKey('');
  }, [persistentNotice?.key]);
  const visiblePersistentNotice = persistentNotice?.key === dismissedPersistentKey ? null : persistentNotice;
  const visibleWorkspaceNotice = visiblePersistentNotice || workspaceEvent;

  // A card save that worked but whose version could not be recorded online:
  // one quiet line with a retry, on whatever screen the owner is on. The save
  // itself is never shown as failed (state/useArtworkSend.js).
  const artworkSendNotice = useSyncExternalStore(subscribeArtworkSendNotice, getArtworkSendNotice, getArtworkSendNotice);
  useEffect(() => {
    if (!artworkSendNotice) {
      dismissNoticeKey('artwork-send');
      return;
    }
    publishNotice({
      key: 'artwork-send',
      testId: 'artwork-send-notice',
      tone: 'warning',
      title: artworkSendNotice.sentence,
      source: 'artwork-send',
      action: artworkSendNotice.retry ? { label: 'Try again', onSelect: artworkSendNotice.retry } : null,
      onDismiss: () => setArtworkSendNotice(null),
    });
  }, [artworkSendNotice]);

  // ── Workspace events into the notice layer ──────────────────────────────
  // These used to be two fixed-position `<aside>`s, the second pinned under
  // the first with a hardcoded `top: 122px`. The layer stacks them properly,
  // and — the point of the whole change — they are no longer the ONLY two
  // messages in Studio that decline to shove the interface down.
  //
  // The lifecycle stays exactly where it was (workspaceEvent state, the
  // 2200ms timer, dismissedPersistentKey). This only changes where the
  // message is drawn, so every existing test assertion still holds.
  const workspaceNoticeTone = (kind) => {
    if (kind === 'conflict' || kind === 'error') return 'error';
    if (kind === 'offline') return 'warning';
    if (kind === 'success') return 'success';
    return 'info';
  };
  useEffect(() => {
    if (!visibleWorkspaceNotice) {
      dismissNoticeKey('workspace-event');
      return;
    }
    publishNotice({
      key: 'workspace-event',
      testId: 'workspace-notice',
      tone: workspaceNoticeTone(visibleWorkspaceNotice.kind),
      // Kept verbatim: specs assert on this text with toContainText.
      title: visibleWorkspaceNotice.message,
      source: visibleWorkspaceNotice.source || 'workspace',
      action: visibleWorkspaceNotice.source === 'account-changed'
        ? { label: 'Check account', onSelect: () => {
          openHome('account');
          void cloudLibrary.retrySession();
        } }
        : visibleWorkspaceNotice.review
        ? { label: 'Review', onSelect: visibleWorkspaceNotice.source?.startsWith('cloud-') ? openOnlineProjects : () => openCardSection('preferences') }
        : null,
      onDismiss: () => {
        if (visiblePersistentNotice) setDismissedPersistentKey(visiblePersistentNotice.key);
        else setWorkspaceEvent(null);
      },
    });
  }, [
    visibleWorkspaceNotice?.id,
    visibleWorkspaceNotice?.key,
    visibleWorkspaceNotice?.message,
    visibleWorkspaceNotice?.kind,
    visibleWorkspaceNotice?.review,
    visibleWorkspaceNotice?.source,
    visiblePersistentNotice?.key,
    cloudLibrary.retrySession,
    openHome,
    openOnlineProjects,
    openCardSection,
  ]);

  useEffect(() => {
    if (!projectAssociationSaveBlocked) {
      dismissNoticeKey('association-save-blocked');
      return;
    }
    publishNotice({
      key: 'association-save-blocked',
      testId: 'association-save-blocked',
      tone: 'error',
      title: 'Saving is paused. Studio could not establish a safe place to keep this project.',
      source: 'association-save',
      // No ×: this notice IS the only sign that work is not being kept.
      dismissible: false,
      action: { label: 'Retry', onSelect: () => { void retryAssociationSaveBlock(); } },
    });
  }, [projectAssociationSaveBlocked, retryAssociationSaveBlock]);

  return (
    // Mounted ONCE, unconditionally, above the screen switch: the provider's
    // component identity must never change across renders (remount-reset-guard
    // history — THINKING.md 2026-08-07). Its `deps` object is rebuilt per
    // render, but the provider reads it through a ref, so the context VALUE
    // identity stays stable too.
    <StudioCardStatus.Provider value={shareCardStatus ? cardStatus : null}>
    <CardActionsProvider
      deps={{
        cardLink,
        cardHost: cardLink.host || cardStatus.host,
        serializeProject,
        projectGeneration: projectLifecycle.generation,
        activeCloudProjects: cloudLibrary.activeProjects,
        browserProjects: cloudLibrary.browserProjects,
        readBrowserProjects: listProjectLibraryRecords,
        readCloudProject: cloudLibrary.readCardProjectCandidate,
        replaceProject,
        projectImportCleanup,
        saveBeforeCardProjectSwitch,
        isProjectSwitchSnapshotCurrent,
        openMatchingCardProject: cloudLibrary.openMatchingCardProject,
        openLibraryProject: cloudLibrary.openProject,
        refreshCloudProjects: cloudLibrary.refreshProjects,
        markProjectInstalled,
        readProjectLifecycle,
        onMatchedProjectLoaded: onMatchedCardProjectLoaded,
        onMatchedProjectVerified: onMatchedCardProjectVerified,
        openInstalledCardControl,
        cardLifecycle,
        saveProjectToCard,
        openPieceItem: (item, checks) => openHomeItem(item, { inline: true, checks }),
        startNewPiece: onStartNewProject,
        checkFirmwareRelease,
        startCardUpdate: () => {
          requestCardUpdateAutostart(summaryCardId);
          openSetupTask('update-firmware');
        },
      }}
    >
    <CardTabsProvider link={cardLink} lifecycle={footerLifecycle} blackout={cardBlackedOut} enabled={__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && !customerHome && !inviteGate && !deferCardStartup}>
    <div className="app" data-no-rail={!customerHome && !inviteGate && !isPhone ? '' : undefined} data-customer-home={customerHome || inviteGate ? '' : undefined} data-invite-gate={inviteGate ? '' : undefined} onClickCapture={rememberCardSetupOpener}>
      <TopBar
        loadingLayout={loadingLayout}
        // With the piece connected the top right says what matters. "Saved online"
        // beside it read as "saved on the piece" (Adrian, 2026-12-26).
        quietOnline={saveInTopBar && isCardTransportConnected(cardLink) && cloudLibrary.syncState?.status === 'saved'}
        roomSwitch={!customerHome && !inviteGate && !isPhone ? <RoomSwitch view={underlyingView} navigate={navigateStudio} openCard={openCardSection} readOnly={artworkReadOnly} /> : null}
        projectName={projectName || 'Untitled'}
        projectNameInputRef={projectNameInputRef}
        // Card Home already displays the project name in its status row.
        showProject={!(underlyingView === 'card' && ['setup', 'overview'].includes(underlyingCardRoute?.section))}
        lifecycleLabel={projectHeaderLifecycleLabel}
        onlineStatus={cloudLibrary.activeRemoteProject ? cloudLibrary.syncState : null}
        hasUnsavedChanges={projectHasUnsavedChanges}
        onRenameProject={setProjectName}
        onOpenHome={openHome}
        onOpenSwitcherItem={openHomeItem}
        onOpenFile={onOpenFile}
        onPreferences={() => openCardSection('preferences')}
        onAccount={() => {
          if (!inviteGate || cloudLibrary.session.status === 'authenticated') openHome('account');
          // From a piece's lights, signing in is the owner's own card, and Back returns to the lights.
          else if (readGuestPiece(routeHash)) window.location.hash = guestSignInHash(routeHash);
          else setSignIn({ from: 'studio', outcome: null });
        }}
        onReturnOnline={returnToOnlineStudio ? () => goBackOnline() : undefined}
        returningOnline={returningOnline}
        customerHome={customerHome || inviteGate}
      />
      {inviteGate ? <aside className="rail" aria-hidden="true" /> : (
        <Rail view={underlyingView} navigate={navigateStudio} openCard={openCardSection} readOnly={artworkReadOnly} customerHome={customerHome} phone={isPhone} />
      )}
      {/* Picking up a starter layout would cancel a customer's pending read of the published piece. */}
      <CardPickup cardLink={cardLink} active={!customerHome && !inviteGate && underlyingView !== 'card' && cloudLibrary.session.status !== 'loading'} />
      <DesignCard active={!customerHome && !artworkReadOnly} />

      {wrapRoom(
        <RoomPanes key={currentRoom?.id || underlyingView} views={paneViews} activeView={underlyingView}>
          {(paneView, active) => {
            const PaneScreen = SCREEN_BY_ID[paneView];
            return (
              <ScreenErrorBoundary key={paneView} active={active} onBeforeReload={saveBeforeStudioReload} onRecover={() => navigateStudio('layout')}>
                <Suspense fallback={active && <PendingScreen key={routeHash} onReload={reloadPendingScreen} onLayoutLoading={paneView === 'layout' ? setLoadingLayout : null} />}>
                  {PaneScreen ? <>
                    <PaneScreen
                      {...screenProps}
                      active={active}
                      roomTab={active && underlyingView === view ? roomTab : ''}
                      onRoomTabChange={active && underlyingView === view ? onRoomTabChange : undefined}
                    />
                    {active && <ScreenReady />}
                  </> : null}
                </Suspense>
              </ScreenErrorBoundary>
            );
          }}
        </RoomPanes>
      )}

      <FirstInstallCheckSheet cardHost={cardLink.host || cardStatus.host} />
      {cardSetupOpen && (
        <Suspense fallback={<div className="card-setup-backdrop"><div className="card-setup-loading" role="status">Opening the light check…</div></div>}>
          <CardSetupOverlay
            connectionCenterOpen={connectionCenterOpen}
            cardHost={cardLink.host || cardStatus.host}
            cardLink={cardLink}
            discoveryHash={view === 'discovery' ? routeHash : cardSetupHashRef.current}
            takeOpener={takeCardSetupOpener}
            go={next => {
              // A discovery completion explicitly leaves this flow. The rail
              // still uses navigateStudio so an idle dock can follow the owner.
              setCardSetupPersistent(false);
              navigateStudio(next);
            }}
            onDismiss={closeCardSetup}
            onDisconnect={disconnectCardSetup}
            onComplete={completeCardSetup}
            onSaveToCard={saveCardSetupToCard}
            onReplacementSettled={clearCardSetupReplacement}
            onMinimizedChange={next => {
              if (next) {
                setCardSetupPersistent(true);
              } else if (view !== 'discovery') {
                // Keep the persistent flag until close/complete/disconnect so
                // this route change cannot transiently unmount the live panel.
                cardSetupReturnHashRef.current = routeStore.read();
                routeStore.replace(cardSetupHashRef.current);
              }
            }}
          />
        </Suspense>
      )}

      <NoticeLayer />
      <ShortcutSheet />

      <StatusBar
        onFindCard={__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && !customerHome && !inviteGate ? manageCardsFromCardControl : undefined}
        cardTabActions={__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && !customerHome && !inviteGate ? {
          manage: manageCardsFromCardControl,
          update: () => openSetupTask('update-firmware'),
          check: () => openCardSection('overview'),
          settings: () => openCardSection('overview'),
          wifi: () => openSetupTask('configure-wifi'),
          flash: () => openCardSection('install'),
        } : {}}
        cardSummary={{
          tooOld: cardLifecycle.state === 'update-required',
          // Only the Card screens may open it by themselves: elsewhere (Layout,
          // Patterns) a floating box sits over the working panel's buttons, and
          // the chip's dot says something is waiting.
          onCardScreen: view === 'card' && cardRoute.section !== 'install',
          // Keep the first-run guide, setup and playback controls clear.
          // The owner can still open the summary from the chip.
          suppressAutoOpen: connectionCenterOpen || cardControlOpen
            || (view === 'card' && cardRoute.section === 'setup')
            || (cardLifecycle.installedControlsReady && cardLifecycle.projectIdRelationship === 'same')
            || (starterPending === true && !readFirstRunGuideDone()),
          updateDismissed: Number.isSafeInteger(firmwareStatus.releaseBuildNumber)
            && (summaryCardId && updatePromptDismissed.cardId === summaryCardId
              ? updatePromptDismissed.build : readDismissedCardUpdate(summaryCardId)) === firmwareStatus.releaseBuildNumber,
          onStartUpdate: () => {
            requestCardUpdateAutostart(summaryCardId);
            openSetupTask('update-firmware');
          },
          onLater: () => {
            dismissCardUpdate(summaryCardId, firmwareStatus.releaseBuildNumber);
            setUpdatePromptDismissed({ cardId: summaryCardId, build: firmwareStatus.releaseBuildNumber });
          },
        }}
        footerSurface={chipSurface}
        connectionOnly={saveInTopBar}
        atFirmwareVerification={atFirmwareVerification}
        restoringCardConnection={restoringCardConnection}
        ownEditPending={ownEditPending}
        link={cardLink}
        lifecycle={footerLifecycle}
        project={lifecycleProject}
        projectLifecycle={projectLifecycle}
        connectionCenterOpen={connectionCenterOpen}
        cardControlOpen={cardControlOpen}
        onOpenCardControl={openCardControl}
        firmwareStatus={footerFirmware}
        firmwareRelease={firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null}
        firmwareReleaseError={firmwareReleaseIdentity.error}
        onOpenFirmwareUpdate={cardId => {
          // A review press supersedes any earlier one-click prompt. It never
          // authorizes a transfer, even if that earlier prompt is still fresh.
          requestCardUpdateAutostart(null);
          // Where the owner was before the update took the screen — the
          // preserving update's continue button reads this back to send them
          // home instead of always to Patterns (cardReturnDestination).
          rememberCardReturnIntent({ hash: window.location.hash, cardId: cardId || cardLink.card?.id || cardLink.readiness?.cardId });
          openCardSection('install');
        }}
        offlineUpdateState={offlineUpdateState}
        onActivateOfflineUpdate={() => offlineUpdateController?.activateUpdate?.()}
        testStrip={testStrip}
        onToggleTestStrip={onToggleTestStrip}
        onTestStripLengthChange={onTestStripLengthChange}
        showTestStrip={PREVIEW_SCREENS.has(underlyingView)}
        runningStudioRelease={runningStudioReleaseRef.current}
        freshness={freshness}
        cardSavePending={cardSavePending}
        cardBlackedOut={cardBlackedOut}
        cardHost={cardLink.host || cardStatus.host}
      />
      <CardConnectionCenter
        open={connectionCenterOpen}
        startupUsbChoice={startupUsbChoice}
        clearStartupUsbChoice={setStartupUsbChoice}
        connectIntent={connectPanel.intent}
        usbProblem={connectPanel.usbProblem}
        selectedPort={firstFindPort}
        link={cardLink}
        lifecycle={cardLifecycle}
        studioDraft={{ starterPending, projectLifecycleLabel }}
        onOpenSetup={() => {
          closeConnectionCenter();
          if (footerJourney.taskId === 'configure-wifi' && hasResumablePreservingUsbUpdate({
            session: readFirmwareUpdateSession(),
            cardId: cardLink.card?.id || cardLink.expectedCard?.id || readPersistedCardIdentity()?.id || '',
            releaseManifest: firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null,
          })) {
            openCardSection('install');
            return;
          }
          openSetupTask();
        }}
        onClose={closeConnectionCenter}
        onOpenBoardManager={({ profileId, copy = false } = {}) => {
          if (installActiveRef.current) return;
          const cardId = cardLink.card?.id || cardLink.readiness?.cardId;
          setBoardSetupEntry({
            initialProfileId: profileId,
            copyOnEntry: copy,
            expectedCardId: cardId,
          });
          closeConnectionCenter();
          openCardSection('boards');
        }}
        onSetUpLights={() => {
          if (installActiveRef.current) return;
          closeConnectionCenter();
          if (cardLink.cardBlank) {
            routeStore.push('#screen=discovery&installer=1');
            return;
          }
          flushProjectAutosave();
          routeStore.push('#screen=layout&mode=draw&installer=1');
        }}
        onConnectCard={onConnectCard}
        onOpenLocalHandoff={__LIGHTWEAVER_BUILD_TARGET__ === 'card-local' ? undefined : openLocalHandoff}
        onLaunchBridge={onLaunchBridge}
        bridgeResult={bridgeResult}
        onClearBridgeResult={clearBridgeResult}
        recoverLights={typeof window.__LW_RECOVER_LIGHTS_FOR_TEST__ === 'function' ? window.__LW_RECOVER_LIGHTS_FOR_TEST__ : undefined}
        firmwareStatus={pendingFirmwareStatus}
        firmwareRelease={firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null}
        onOpenFirmwareUpdate={() => {
          rememberCardReturnIntent({ hash: window.location.hash, cardId: cardLink.card?.id || cardLink.readiness?.cardId });
          closeConnectionCenter();
          openCardSection('install');
        }}
        setupEvidence={{
          host: cardLink.host || cardStatus.host,
          mode: cardStatus.status?.setupMode || cardStatus.status?.mode,
          setupNetwork: cardStatus.status?.setupNetwork,
        }}
      />
      <CardControlDrawer
        open={cardControlOpen}
        patternsActive={view === 'pattern'}
        link={cardLink}
        lifecycle={cardLifecycle}
        host={cardLink.host || cardStatus.host}
        onClose={closeCardControl}
        // Someone who lives with a piece gets looks, brightness and blackout. Managing
        // cards and advanced editing are the maker's tools and lead nowhere for them.
        onAdvanced={customerHome ? undefined : openAdvancedPattern}
        onReconnect={reconnectFromCardControl}
        onManageCards={__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local' && !customerHome ? manageCardsFromCardControl : undefined}
      />
      {homePage && !customerHome && (
        <HomeScreen
          page={homePage}
          piece={homePieceFromHash(routeHash)}
          onOpenPiece={openHomePiece}
          firmwareRelease={firmwareReleaseIdentity.state === 'verified' ? firmwareReleaseIdentity.manifest : null}
          openingSavedWork={openingSavedWork}
          onChangePage={setHomePage}
          onClose={closeHome}
          backLabel={roomForView(underlyingView)?.label || 'Studio'}
          onNew={async () => { const result = await onNew(); if (result?.ok) closeHomeInPlace(); return result; }}
          onSave={() => { closeHomeInPlace(); return onSave('choose'); }}
          onSaveToFile={saveToRememberedFile}
          onSaveCopyToComputer={async () => {
            // Like Save project: once the copy is written, Home steps aside.
            const saved = await saveCopyToComputer();
            if (saved) closeHomeInPlace();
            return saved;
          }}
          onSaveRecordCopy={project => saveCopyToComputer(project)}
          onOpenFile={onOpenFile}
          onOpenItem={openHomeItem}
          onOpenOnlineProject={onOnlineProjectOpened}
          onOpenCardHome={openCardHomeFromHome}
          onLibraryMutated={refreshBrowserAssociationSnapshot}
          openingFile={projectFileOpening}
          openedFromFile={currentFile?.opened}
          currentFileKey={currentFile?.key}
          googleOutcome={googleOutcome}
        />
      )}
      {saveDialogMode && !projectAssociationSaveBlocked
        && (saveDialogMode !== 'google-return' || googleSaveProjectId === latestProjectSaveStateRef.current.project.id) && (
        <ProjectSaveDialog
          projectName={projectName}
          projectId={latestProjectSaveStateRef.current.project.id}
          googleOutcome={saveDialogMode === 'google-return' ? googleOutcome : null}
          skipDestination={saveDialogMode === 'online'}
          onSaveBrowser={() => { setSaveDialogMode(null); void onSave('browser'); }}
          onSaveOnline={() => { setSaveDialogMode(null); void onSave('online'); }}
          onClose={result => {
            setSaveDialogMode(null);
            if (result?.saved) showWorkspaceEvent('Saved online');
          }}
        />
      )}
      <ShareLanding onOpened={result => onOnlineProjectOpened(result, { sharedCopy: true })} />
      <SignInDialog open={personalAccount || Boolean(signIn)} from={personalAccount ? 'personal' : signIn?.from}
        googleOutcome={personalAccount && googleFromAccount ? googleOutcome : signIn?.outcome || null}
        onClose={personalAccount ? closeHome : closeSignIn}
        onSignedIn={session => showWorkspaceEvent(`Signed in${session?.displayName ? ` as ${session.displayName}` : ''}`)} />
      <input ref={fileInputRef} data-testid="project-file-input" type="file" accept={PROJECT_IMPORT_ACCEPT} style={{ display: 'none' }} onChange={onFile} />
    </div>
    </CardTabsProvider>
    </CardActionsProvider>
    </StudioCardStatus.Provider>
  );
}

// The bare address in a browser that has never used the Studio, signed out,
// gets the front door. A piece's door link (#screen=pieces...) is not handled
// here: Your pieces shows its own sign-in card (OwnerSignIn) behind the invite
// gate. Every other address and session state goes straight to the Studio.
function safeLocalStorage() {
  try { return window.localStorage; } catch { return null; }
}

function StudioDoor({ offlineUpdateController, returnToOnlineStudio, onRenewCardPermission, onEntered }) {
  const library = useCloudLibrary();
  const routeStore = useMemo(() => createStudioRouteStore(window), []);
  const hash = useSyncExternalStore(routeStore.subscribe, routeStore.read, routeStore.read);
  const [googleOutcome] = useState(studioGoogleSignInOutcome);
  const [makerChosen, setMakerChosen] = useState(false);
  const wantsDoor = !returnToOnlineStudio && firstVisit && !makerChosen && !readPendingShareToken() && !namesPieces(hash)
    && !(Boolean(googleOutcome) && namesPieces(studioGoogleSignInReturnHash()));
  const status = library.session.status;
  // Load the first screen and sign-in choices alongside the account check.
  // Signed-in roles and invitation links still follow their own routes.
  const showDoor = wantsDoor && (status === 'loading' || status === 'unauthenticated' || status === 'error');
  const enteringStudio = firstVisit && !showDoor && !hash;
  useLayoutEffect(() => {
    if (enteringStudio) routeStore.replace(bareRouteFor());
    if (firstVisit && !showDoor && !namesAbout(hash) && !readHelpHash(hash)) onEntered(true);
  }, [enteringStudio, routeStore, showDoor, hash, onEntered]);
  if (enteringStudio) return null;
  // Privacy and help is open to everyone, signed in or not, and needs no Studio.
  if (namesAbout(hash)) {
    return <PrivacyHelp onBack={() => {
      if (window.history.length > 1) window.history.back();
      else window.location.assign(`${window.location.pathname}${window.location.search}`);
    }} />;
  }
  if (WelcomePage && namesWelcome(hash)) {
    return (
      <Suspense fallback={null}>
        <WelcomePage onOpenStudio={() => {
          markFrontDoorSeen(safeLocalStorage());
          // A fresh load of the bare address picks the first screen as usual.
          window.location.assign(window.location.pathname);
        }} />
      </Suspense>
    );
  }
  // Someone at the plate of a dark piece, with or without an account.
  const plateHelp = readHelpHash(hash);
  if (plateHelp) return <PlateHelp plate={plateHelp.plate} name={plateHelp.name} />;
  if (showDoor) {
    return (
      <FrontDoor googleOutcome={googleOutcome} onOpenStudio={() => {
        markFrontDoorSeen(safeLocalStorage());
        setMakerChosen(true);
      }} />
    );
  }
  return <Shell offlineUpdateController={offlineUpdateController} returnToOnlineStudio={returnToOnlineStudio} onRenewCardPermission={onRenewCardPermission} />;
}

function App({ projectRepository = null, initialProjectEnvelope = null, offlineUpdateController = null, cardDraft = null, returnToOnlineStudio = false, onRenewCardPermission = null }) {
  // Viewing the welcome page must not save an empty project, which would
  // turn an interrupted sign-in into a returning editor on the next visit.
  const [entered, setEntered] = useState(!firstVisit && !openedByWelcomeLink);
  // Importing main.jsx alone doesn't mean the initial screen loaded. Clear
  // the one-retry limit only when React has replaced the startup page.
  useEffect(() => { window.studioRuntimeLoaded?.(); }, []);
  if (accessVisit && StudioAccessLanding) return <StudioAccessLanding visit={accessVisit} />;
  return (
    <ProjectProvider repository={projectRepository} initialProjectEnvelope={initialProjectEnvelope} cardDraft={cardDraft} autosaveEnabled={entered} restoreOnlineCardHandoff={__LIGHTWEAVER_BUILD_TARGET__ !== 'card-local'}>
      <CloudLibraryProvider>
        <StudioDoor offlineUpdateController={offlineUpdateController} returnToOnlineStudio={returnToOnlineStudio} onRenewCardPermission={onRenewCardPermission} onEntered={setEntered} />
      </CloudLibraryProvider>
    </ProjectProvider>
  );
}

export default App;
