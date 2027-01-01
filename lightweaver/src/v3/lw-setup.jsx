import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { activeLightTestPhase, getLightTestActivity, subscribeLightTestActivity } from '../lib/lightTestActivity.js';
import { createPortal } from 'react-dom';
import { IconLayout } from '../components/card/CardIcons.jsx';
import { formatGpio } from '../lib/cardPinout.js';
import { CardLoadingStatus } from '../components/card/CardLoadingStatus.jsx';
import { CardInstallAction } from '../components/card/CardInstallAction.jsx';
import { FirstSaveOrFind, useFirstSaveApplies } from '../components/card/FirstSaveOrFind.jsx';
import { getFirstInstallState, saveCheckUntil, subscribeFirstInstallState } from '../lib/firstInstallState.js';
import './lw-setup.css';
import {
  CONNECTED_CARD_LINK_STATES,
  SETUP_SKIP_STORAGE_KEY,
  setupOffersTypedLedCount,
  setupTypedLedCountPin,
  missingPhases,
  SETUP_CHAIN_IDS,
} from '../lib/setupJourney.js';
import { publishCardJourneyEvidence } from '../lib/cardJourneyEvidence.js';
import { cardReturnDestination, clearCardReturnIntent } from '../lib/cardReturnIntent.js';
import { useSetupJourney } from '../hooks/useSetupJourney.js';
import { ladderOwnsPrimary as deriveLadderOwnsPrimary } from '../lib/setupJourneyInputs.js';
import { CARD_COMMISSIONING_CHANGED_EVENT, factoryWriteReturn, inspectCardCommissioning } from '../lib/cardCommissioningFlow.js';
import { hasResumableCommissioning, hasResumablePreservingUsbUpdate, openCardFlow } from '../lib/cardFlowEntry.js';
import { readFirmwareUpdateSession } from '../lib/cardFirmwareUpdater.js';
import { openLocalCardPage } from '../lib/cardBridge.js';
import { readCardFirmwareInfoEnvelope, readCardProjectEvidence, readCardStatusEnvelope } from '../lib/cardPushClient.js';
import { applySetupLedCount, setupCountMatchesRestart } from '../lib/applyLedCountToCard.js';
import { recoverCardLights } from '../lib/cardLiveControl.js';
import { runtimeRecoveryExplanation } from '../lib/cardRecoveryReason.js';
import { cardSwitchPending, subscribeCardSwitch } from '../lib/cardSwitch.js';
import { cardConnectionOptionsFor, readStoredCardHost } from '../lib/cardConnection.js';
import { captureCardStatusRecheck, deferPassiveLayoutRead, deferredLayoutNotice, getCardLinkState, isCardLinkConnected, noteCardRestartPlanned, noteCardRestartSettled, reportCardStatusEnvelope } from '../lib/cardLink.js';
import { activateCardTransport, getActiveCardTransportAuthority } from '../lib/cardTransport.js';
import { captureCountSetupRecheck, requestDiscoverySweep } from '../lib/stripDiscoverySweep.js';
import { waitForCardRestart } from '../lib/cardDeployment.js';
import { resolveCardProject } from '../lib/cardProjectResolver.js';
import { studioFingerprintForCard, studioFingerprintsForCard } from '../lib/cardCapabilityEvidence.js';
import { isBenchProjectEvidence } from '../lib/benchConfig.js';
import { readCardCommissioningVerification } from '../lib/cardInstallGate.js';
import { isUncountedHeadroomCount } from '../lib/discoveryCommit.js';
import { readCardPatternsFromCard, readCardZonesFromCard } from '../lib/cardLiveControl.js';
import { deriveCardSessionView, reviewCardOutputs } from '../lib/cardSessionView.js';
import { deriveCardLifecycle, studioTypedLedCount } from '../lib/cardLifecycle.js';
import { readyBannerFirmwareCopy } from '../lib/readyBannerFirmwareCopy.js';
import { useProject } from '../state/ProjectContext.jsx';
import { requestLedTotal } from '../lib/ledCountHandoff.js';
import { currentInstallation, lifecycleLabel, structurallyInstalledRecord } from '../lib/projectLifecycle.js';
import { manualLayoutIssue } from '../lib/editorTrail.js';
import { subscribeCardActionTrail } from '../lib/cardActionTrail.js';
import { projectFromCardParts, recoveredProjectFromCardParts } from '../lib/cardPickup.js';
import { guardedResolutionRun, LOOKS_UNREADABLE_MESSAGE, resolvedMatchKey } from '../lib/cardProjectAdoption.js';
import { importProjectFromPickedFile } from '../lib/projectTransfer.js';
import { PROJECT_IMPORT_ACCEPT } from '../lib/projectFiles.js';
import { useFindCard } from './useFindCard.js';
import { FindCardPanel } from '../components/card/FindCardPanel.jsx';
import { FoundCard } from '../components/card/FoundCard.jsx';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { CardProjectLinkRow } from './CardProjectLinkRow.jsx';
import { automaticStarterCurrent, guardStarterPickup, readInstalledBackup, useOpenCardProject } from './CardPickup.jsx';
import { automaticPickupCurrent, keepProjectForCardControls } from '../lib/cardPicker.js';
import { whenPickupVisible } from '../lib/passiveCardPickup.js';
import { CheckForNewVersion } from './CheckForNewVersion.jsx';
import { AddCardToPlace } from './AddCardToPlace.jsx';
import { useReadOnlyArtwork } from '../state/useReadOnlyArtwork.js';
import { getCardWiringStatus } from '../lib/cardWiringSafety.js';
import { beginStudioHardwareOperation, hasStudioHardwareOperation, STUDIO_HARDWARE_OPERATION_EVENT } from '../lib/studioHardwareOperation.js';
import { useCardActions } from './CardActionsProvider.jsx';

// The reconstruction itself moved to lib/cardProjectAdoption.js (the
// 'reconstruct' strategy); tests/setup-card-reconstruction.spec.ts imports it
// from this screen, so the export stays.
export { reconstructInstalledCardState } from '../lib/cardProjectAdoption.js';

function exactCardName(cardLink, cardHost) {
  return cardLink?.card?.name
    || cardLink?.card?.id
    || cardLink?.readiness?.cardId
    || cardLink?.host
    || cardHost
    || 'No exact card yet';
}

function installRelationship(session, resolution, installationMatch, openProjectId, provisionalSetup, exactProject) {
  // Only the current, identified card can say what it holds. A missing or
  // stale reply does not mean a project was erased.
  if (session.observation.freshness !== 'current') return '';
  if (session.installation.state === 'recovery') return 'Could not read the project on this card.';
  if (session.installation.state === 'empty') return 'This card is empty.';
  // A temporary light-finding setup is not an installation, whatever project
  // id it was written under. Reporting "Installed project matches" for one
  // contradicted the banner beside it.
  if (provisionalSetup || resolution.kind === 'bench') return 'This card has a temporary light setup.';
  // "Installed project matches" is a claim about a VERIFIED installation, so it
  // needs the same evidence the footer uses (id + fingerprint + revision), not
  // just agreeing ids. Claiming it on ids alone put "Installed project matches"
  // in this row while the footer said "Needs attention" about the same card.
  // The honest answer for ids-only is the one two lines down: same project,
  // save to card to verify.
  if (installationMatch || (resolution.kind === 'matches-current' && exactProject)) {
    return session.layoutNotice || 'The open project matches the card.';
  }
  if (resolution.kind === 'saved-match') return resolution.resolved?.source === 'cloud'
    ? 'The online copy matches the card.'
    : 'A copy saved in this browser matches the card.';
  // The card told us what it holds. Reporting "Project not installed" over the
  // top of that is simply false, and it was the line that made a healthy,
  // correctly installed card look broken.
  const installed = session.installation.projectId;
  // Same id but no verified binding: calling that "differs from open project"
  // is false and reads as a failure. Name what is actually missing.
  // Both of these used to be errands ("save to card to verify") or raw slugs
  // ("gallery-piece-2 — differs from open project"). This field answers ONE
  // question — is what the card holds the thing open here? — and the errand
  // that follows from the answer is the ladder's active task, which renders
  // the button that performs it. An owner does not know their project by its
  // internal id, so the id is never the answer either.
  if (installed && installed === String(openProjectId || '').trim()) {
    return 'Same project, but the copies may differ.';
  }
  if (installed) return 'This card has a different project.';
  return 'The card hasn’t confirmed its project yet.';
}

// Why a card operation cannot proceed, in the owner's terms. The generic
// "Recover card operation" button reopened the connection center, which routed
// straight back to Setup; naming the actual blocker is the part that lets the
// owner do something about it.
const RECOVERY_EXPLANATIONS = Object.freeze({
  'operation-uncertain': 'The card didn’t confirm the last change. Read this card again before sending anything else.',
  'wrong-card': 'A different card answered at this address. Open Card connection options and connect the card for this project.',
  'target-mismatch': 'This update was prepared for a different firmware version. Check the card and update its firmware before trying again.',
  'project-changed': 'The open project changed. Prepare the update again for the project you want on this card.',
  'popup-blocked': 'The browser blocked the card window. Allow pop-ups for Studio, then read this card again to check the result.',
  'firmware-too-old': 'Studio needs newer firmware to check the project on this card. Update the card’s firmware first.',
  'identity-missing': 'Studio couldn’t identify this card, so it can’t send commands. Read this card again. If the problem continues, update its firmware.',
  'rolled-back': 'The card went back to its previous firmware version. Read this card again to check which version is running.',
});

export function recoveryExplanation(reason) {
  return RECOVERY_EXPLANATIONS[String(reason || '').trim()]
    || 'Studio couldn’t confirm the last change. Read this card again before sending anything else.';
}

function discoveryEvidence(project) {
  const outputs = (Array.isArray(project?.portRoles) ? project.portRoles : [])
    .filter(output => output?.role === 'strip' && Number(output.pixelCount) > 0);
  const color = project?.devices?.standaloneController?.led;
  return {
    outputs,
    colorOrder: readCardCommissioningVerification({ standaloneController: project?.devices?.standaloneController }).colorConfirmed ? color?.colorOrder : '',
    count: outputs.reduce((sum, output) => sum + Number(output.pixelCount || 0), 0),
  };
}

function subscribeHardwareActivity(onChange) {
  window.addEventListener(STUDIO_HARDWARE_OPERATION_EVENT, onChange);
  return () => window.removeEventListener(STUDIO_HARDWARE_OPERATION_EVENT, onChange);
}

export function SetupScreen({
  connected,
  cardHost,
  onOpenConnectionCenter,
  onOpenLocalHandoff = null,
  onVerifyFirmware,
  pairingInDialog = false,
  // Counts the presses of "Find another card" on the short home.
  findAnother = 0,
  firstCable,
  settingsHasNewCardLink = false,
  onOpenInstallerConnection = onOpenConnectionCenter,
  cardLink,
  cardLifecycle,
  currentProject = {},
  activeCloudProjects = [],
  browserProjects = [],
  readBrowserProjects,
  replaceProject,
  saveBeforeCardProjectSwitch,
  isProjectSwitchSnapshotCurrent,
  onMatchedProjectLoaded,
  firmwareStatus = null,
  firmwareReleaseManifest = null,
  onRenameProject = null,
  installDoor = null,
  // Card Home's Lights row edits the count in place through the same write
  // as the typed-count form below; SetupScreen hands the editor up.
  onCountEditor = null,
  onLoadOfferChange,
  onLayoutWaitChange,
  installAction = null,
  startOwnsPrimary = false,
  startActions = null,
  firstRunGuide = null,
  guideShowsProgress = false,
  renderHomePanels = null,
  // The header's connection chip slot (lw-card.jsx). Null until it mounts.
  chipHost = null,
}) {
  const {
    setProjectId, setPortRoles, setStandaloneController, replaceLayoutGeometry,
    markProjectInstalled, readProjectLifecycle, isProjectLifecycleMarkerCurrent, projectLifecycle,
  } = useProject();
  const artworkReadOnly = Boolean(useReadOnlyArtwork());
  const cardActions = useCardActions();
  const openCardProject = useOpenCardProject();
  const [commissioningFlow, setCommissioningFlow] = useState(() => inspectCardCommissioning().flow);
  const [cardState, setCardState] = useState({ evidence: null, status: null, wiringStatus: null, read: false });
  const reconstructionContextRef = useRef(null);
  reconstructionContextRef.current = { cardLink, cardHost, currentProject, projectLifecycle };
  const reconstructionRunTokenRef = useRef(0);
  useEffect(() => () => { reconstructionRunTokenRef.current += 1; }, []);
  const [resolution, setResolution] = useState({ kind: 'unknown' });
  // True while the card is behind the open project and its row offers Save.
  const [cardSavePending, setCardSavePending] = useState(false);
  const hardwareActive = useSyncExternalStore(subscribeHardwareActivity, hasStudioHardwareOperation, hasStudioHardwareOperation);
  const [recheckTick, setRecheckTick] = useState(0);
  const requestedRecheck = useRef(null);
  const switchingCard = useSyncExternalStore(subscribeCardSwitch,
    () => cardSwitchPending(projectLifecycle, readProjectLifecycle?.()), cardSwitchPending);
  const [adoptionError, setAdoptionError] = useState('');
  const [draftSave, setDraftSave] = useState({ pending: false, message: '' });
  // F27: a quiet SIBLING of adoptionError, for the automatic "adopt by
  // default" attempt below (line ~662) — that attempt must never raise an
  // alert (the owner did nothing), but a failure there was previously
  // discarded entirely: reportAdoptionFailure returned early on
  // !ownerAskedToAdoptRef.current with nothing recorded. role="status", not
  // role="alert" — a status line, not a warning.
  const [adoptionNotice, setAdoptionNotice] = useState('');
  const find = useFindCard({ cardLink, firstCable, onFound: () => setRecheckTick(tick => tick + 1) });
  const findButton = useRef(null);
  const [wifiPageError, setWifiPageError] = useState('');
  const [ledCountDraft, setLedCountDraft] = useState('');
  // Rename the project right in the status row: click the name, type, Enter
  // or blur commits through the same path as the top bar (setProjectName),
  // Escape cancels. The blur after Enter/Escape must not double-commit.
  const [nameDraft, setNameDraft] = useState(null);
  const [reviewLights, setReviewLights] = useState(false);
  const lightsPhaseRef = useRef(null);
  const lightsReviewRef = useRef(null);
  useEffect(() => {
    if (reviewLights) lightsReviewRef.current?.focus();
  }, [reviewLights]);
  const nameSettledRef = useRef(false);
  const projectDisplayName = currentProject?.name || currentProject?.id || 'Untitled project';
  const startRename = () => { nameSettledRef.current = false; setNameDraft(projectDisplayName); };
  const commitRename = () => {
    if (nameSettledRef.current) return;
    nameSettledRef.current = true;
    const next = (nameDraft || '').trim();
    setNameDraft(null);
    if (next && next !== projectDisplayName) onRenameProject?.(next);
  };
  const cancelRename = () => { nameSettledRef.current = true; setNameDraft(null); };
  const [ledCountState, setLedCountState] = useState({ busy: false, message: '' });
  const importRef = useRef(null);
  const resolveInputsRef = useRef({ currentProject, activeCloudProjects, browserProjects });
  const previousPhaseRef = useRef('');
  resolveInputsRef.current = { currentProject, activeCloudProjects, browserProjects };

  const exactTransport = CONNECTED_CARD_LINK_STATES.includes(cardLink?.state);
  const verifiedSetupAp = exactTransport && cardLink?.host === '192.168.4.1'
    && Boolean(cardLink?.card?.id) && cardLink?.readiness?.cardId === cardLink.card.id;
  const cardReachable = exactTransport || connected
    || (cardLink?.state === 'revalidating' && Boolean(cardLink?.card?.id || cardLink?.readiness?.cardId));

  useEffect(() => {
    const sync = () => setCommissioningFlow(inspectCardCommissioning().flow);
    window.addEventListener('storage', sync);
    window.addEventListener(CARD_COMMISSIONING_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(CARD_COMMISSIONING_CHANGED_EVENT, sync);
    };
  }, []);

  useEffect(() => {
    const rereadAfterWiringChange = event => {
      if (event.detail?.active !== false) return;
      setRecheckTick(tick => tick + 1);
    };
    window.addEventListener(STUDIO_HARDWARE_OPERATION_EVENT, rereadAfterWiringChange);
    return () => window.removeEventListener(STUDIO_HARDWARE_OPERATION_EVENT, rereadAfterWiringChange);
  }, []);

  // Read-back adoption is an installation fact, and until now nothing recorded
  // it: `startFromCard` / `loadResolvedProject` adopted the card's geometry and
  // id, but `replaceProject` resets the lifecycle to revision 0 with no
  // installation, so the freshly adopted project immediately read as a mismatch
  // against the very card it came from. Binding it here is still
  // evidence-based — `markInstalled` only marks it verified when the card
  // supplied a real card id, a non-negative project revision, and a well-formed
  // fingerprint, so a card that reports nothing binds nothing.
  const recordCardInstallation = (status = null, marker = null, adopted = null) => {
    const readiness = cardLink?.readiness || {};
    const lifecycle = marker || readProjectLifecycle?.();
    if (!lifecycle || !markProjectInstalled) return;
    const generation = marker ? marker.generation : lifecycle.generation;
    const revision = marker ? marker.revision : lifecycle.editedRevision;
    markProjectInstalled({
      generation,
      revision,
      cardId: status?.cardId || cardLink?.card?.id || readiness.cardId || '',
      projectRevision: Number(status?.projectRevision ?? readiness.projectRevision),
      projectFingerprint: status?.projectFingerprint || readiness.projectFingerprint || '',
      // The structure this binding was made against. A project reconstructed
      // from a card hashes to something the card never held, so this is what
      // later distinguishes "still the adopted structure" from "rewired since".
      studioFingerprint: adopted ? studioFingerprintForCard(adopted, cardLink, status?.projectFingerprint || readiness.projectFingerprint) : '',
      verified: true,
    }, { adoptedProject: adopted });
  };

  const applyCardParts = async (parts, status, { canApply }) => {
    const nextOutputs = Array.isArray(parts?.outputs) ? parts.outputs : null;
    if (replaceProject && Array.isArray(parts?.strips) && parts.strips.length) {
      const replacement = await replaceProject(projectFromCardParts(currentProject, parts, status), { confirmDiscard: () => true, canApply });
      // An installation record must never outlive the replacement that earned
      // it. Recording unconditionally marked the card's project as installed
      // against a project that was never adopted — a lie that then failed
      // every downstream identity check for reasons the owner could not see.
      if (!replacement?.ok) return { ok: false, reason: replacement?.reason || 'replace-failed' };
      recordCardInstallation(status, replacement.marker, replacement.project);
      return { ok: true };
    }
    if (status?.projectId) setProjectId(status.projectId);
    if (Array.isArray(parts?.portRoles)) setPortRoles(parts.portRoles);
    if (Array.isArray(parts?.strips) && parts.strips.length) {
      replaceLayoutGeometry(parts.strips, { patchBoard: parts.patchBoard, wiring: parts.wiring });
    }
    if (nextOutputs || parts?.colorOrder) {
      setStandaloneController(previous => ({
        ...previous,
        ...(nextOutputs ? { outputs: nextOutputs } : {}),
        led: {
          ...(previous?.led || {}),
          ...(parts.colorOrder ? { colorOrder: parts.colorOrder } : {}),
          ...(nextOutputs ? {
            outputs: nextOutputs,
            pixels: nextOutputs.reduce((sum, output) => sum + Number(output.pixels || 0), 0),
          } : {}),
        },
      }));
    }
    return { ok: true };
  };

  useEffect(() => {
    const requestedLink = requestedRecheck.current;
    requestedRecheck.current = null;
    if (!cardReachable) {
      setCardState({ evidence: null, status: null, wiringStatus: null, read: false });
      setResolution({ kind: 'unknown' });
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const readHost = cardLink?.host || cardHost || '';
      const readTransport = cardLink?.transport;
      const rechecked = requestedLink && requestedLink === cardLink ? captureCardStatusRecheck(requestedLink) : null;
      const countRecheck = captureCountSetupRecheck(cardLink, readHost, readTransport);
      const [projectResult, statusResult, wiringResult] = await Promise.allSettled([
        readCardProjectEvidence({ host: readHost, transport: readTransport }),
        readCardStatusEnvelope({ host: readHost, transport: readTransport }).then(status => {
          if (!cancelled) {
            rechecked?.(status);
            countRecheck?.(status);
          }
          return status;
        }),
        getCardWiringStatus({ host: readHost, transport: readTransport }),
      ]);
      if (cancelled) return;
      const evidence = projectResult.status === 'fulfilled' ? projectResult.value : null;
      const status = statusResult.status === 'fulfilled' ? statusResult.value : null;
      const wiringStatus = wiringResult.status === 'fulfilled' ? wiringResult.value : null;
      setCardState({ evidence, status, wiringStatus, read: true });
      // Readback describes the card; only explicit adoption may replace draft wiring.
      if (!evidence) {
        setResolution({ kind: 'none' });
        return;
      }
      if (isBenchProjectEvidence({ ...evidence, ...(typeof status?.provisionalSetup === 'boolean' ? { provisionalSetup: status.provisionalSetup } : {}) })) {
        setResolution({ kind: 'bench' });
        return;
      }
      const inputs = resolveInputsRef.current;
      const resolved = resolveCardProject({
        evidence,
        currentProject: inputs.currentProject,
        productionJobs: [],
        cloudProjects: Array.isArray(inputs.activeCloudProjects) ? inputs.activeCloudProjects : [],
        browserProjects: Array.isArray(inputs.browserProjects) ? inputs.browserProjects : [],
      });
      if (resolved.status === 'match') {
        setResolution(resolved.source === 'current'
          ? { kind: 'matches-current', resolved }
          : { kind: 'saved-match', resolved });
      } else {
        setResolution({ kind: 'none' });
      }
    })();
    return () => { cancelled = true; };
  }, [cardReachable, cardLink?.host, cardLink?.state, cardLink?.transport, cardHost, currentProject?.id, currentProject?.projectRevision, recheckTick]);

  // A project adopted from a card can never match it by fingerprint: the card
  // hashed the bytes it was installed with, and a reconstruction from
  // `/api/status` cannot reproduce them. So the resolver alone reported a
  // freshly adopted card as "differs from open project" forever, which is what
  // kept Setup nagging about a card it had just adopted. The installation
  // record settles it instead — and only on an exact agreement with what this
  // card reports right now: same card, same installed project id as the open
  // project, same project revision, same fingerprint it was recorded with.
  const installationMatch = useMemo(() => {
    const studioFingerprints = studioFingerprintsForCard(currentProject, cardLink);
    const installation = structurallyInstalledRecord(projectLifecycle, studioFingerprints)
      || currentInstallation(projectLifecycle);
    if (installation?.verified !== true) return false;
    const readiness = cardLink?.readiness || {};
    const status = cardState.status || {};
    const identity = value => String(value || '').trim().toLowerCase();
    const cardId = identity(status.cardId || cardLink?.card?.id || readiness.cardId);
    if (!cardId || cardId !== identity(installation.cardId)) return false;
    const fingerprint = identity(status.projectFingerprint || readiness.projectFingerprint);
    if (/^[a-f0-9]{16,64}$/.test(fingerprint)) {
      if (fingerprint !== identity(installation.projectFingerprint)) return false;
    } else if (fingerprint
      || identity(installation.projectFingerprint)
      || !identity(installation.studioFingerprint)
      || !studioFingerprints.some(value => identity(value) === identity(installation.studioFingerprint))) {
      // A card flashed before fingerprint reporting answers with an empty
      // fingerprint for a project it genuinely holds. The record adopted off
      // that exact card carries the structural stand-in instead, and only an
      // exact structural agreement lets it speak for the empty value.
      return false;
    }
    const projectRevision = Number(status.projectRevision ?? readiness.projectRevision);
    if (!Number.isSafeInteger(projectRevision) || projectRevision !== Number(installation.projectRevision)) return false;
    const installedProjectId = String(status.projectId || readiness.projectId || '').trim();
    return Boolean(installedProjectId) && installedProjectId === String(currentProject?.id || '').trim();
  }, [cardLink?.card, cardLink?.readiness, cardState.status, currentProject, projectLifecycle]);
  // ONE authority for "is the card holding this exact project?".
  //
  // `resolution.kind === 'matches-current'` compares project IDs. The card
  // lifecycle compares id AND fingerprint AND revision — and it is the one the
  // footer renders. With only the ids agreeing, the two disagreed out loud: the
  // identity row said "Installed project matches", the ladder said SETUP
  // COMPLETE and offered Open Patterns, while the footer said "Needs attention"
  // about the same healthy card, permanently. A weaker match cannot outrank the
  // stronger one; a recorded installation (installationMatch) still can, since
  // that IS the verified evidence.
  const matchesOpenProject = installationMatch
    || (resolution.kind === 'matches-current' && cardLifecycle?.exactProject === true);
  // The saved-match banner below offers its Load only while the shared
  // adoption machine can actually run it — cardActions comes from
  // CardActionsProvider, mounted at the Shell. Report the offer up so Card
  // Home's Matching-card-project panel suppresses the duplicate — one
  // project, one Load button (both run the identical guarded machine).
  // Without the provider (CardScreen rendered standalone — the documented
  // project-switch harness contract in tests/card-workspace.spec.ts and the
  // CardActionsProvider header), the banner stands down instead: it must
  // never offer a Load that cannot run, and the panel — which binds the
  // machine from its own injected props — keeps the one working offer.
  const savedMatchLoadOffer = resolution.kind === 'saved-match' && !installationMatch
    && Boolean(cardActions?.adoptCardProject);

  // Whether the card is still holding the TEMPORARY light-finding setup is a
  // fact the card reports about itself. It used to be ASSERTED per branch —
  // hardcoded false whenever the installed project id matched the open one —
  // and since the discovery setup is written under the open project's own id,
  // that branch always won. The result was SETUP COMPLETE with four ticks
  // printed directly beneath this same screen's "discovery evidence, not a
  // finished installation" banner. Read it, do not assume it.
  const provisionalSetup = cardState.status?.provisionalSetup === true
    || cardLink?.readiness?.provisionalSetup === true
    || resolution.kind === 'bench';

  // This screen reads the card more deeply than anyone else — it needs the
  // project evidence for adoption as well as the status and the wiring safety
  // state — so it PUBLISHES what it read into the shared evidence store. That
  // is what lets the Patterns/Playlist chip and the shell's task router reach
  // the same verdict without reading the card a second time.
  //
  // The mapping from this evidence to the journey's `resolution` used to live
  // here as a local ternary, which is precisely why only this screen could see
  // the full picture: mid light-test it asked the owner to confirm the strip
  // while the chip, blind to the wiring status, called the setup finished.
  // lib/setupJourneyInputs.js owns that mapping now, for everybody.
  useEffect(() => {
    if (!cardState.read) return;
    if (!(cardLink?.card?.id || cardLink?.readiness?.cardId)) return;
    publishCardJourneyEvidence({
      cardLink,
      projectId: currentProject?.id || '',
      status: cardState.status,
      wiringStatus: cardState.wiringStatus,
      evidence: cardState.evidence,
      resolutionKind: resolution.kind,
      matchesOpenProject,
    });
  }, [cardLink, cardState, currentProject?.id, matchesOpenProject, resolution.kind]);

  // `refresh: false` — the effect above already read this card. Letting the
  // hook read it too would put two conversations on one microcontroller every
  // time Card Home mounts.
  const journey = useSetupJourney({
    cardLink,
    cardLifecycle,
    project: currentProject,
    commissioningFlow,
    rememberedHost: readStoredCardHost() || cardHost,
    refresh: false,
  });
  const wiringTestActive = journey.taskId === 'confirm-visible-lights';

  useEffect(() => {
    if (!onLoadOfferChange) return undefined;
    onLoadOfferChange(savedMatchLoadOffer);
    return () => onLoadOfferChange(false);
  }, [onLoadOfferChange, savedMatchLoadOffer]);

  // ONE primary action per page. While the ladder's active task is offering
  // the next step, everything below it on Card Home renders its controls as
  // secondary. Card Home used to show three buttons styled as the primary
  // action at once — the ladder's, the install action's, and the matching
  // project panel's — so the owner had to work out which one the screen meant.
  // The single exception is the install-project task with no resumable
  // commissioning: it deliberately renders no button because the install
  // action below IS its button, so the floor passes down.
  //
  // Derived by `lib/setupJourneyInputs.js` now, from this same journey and
  // commissioning flow, so Card Home can compute the identical answer itself
  // instead of learning it a render late through a prop callback (blueprint
  // H3 — the now-removed `onPrimaryActionChange`).
  const ladderOwnsPrimary = deriveLadderOwnsPrimary(journey, commissioningFlow);

  // Record completion so older notes of this key stay truthful. The shell
  // no longer routes on it — a bare URL always opens Card Home.
  const setupSkipWrittenRef = useRef(false);
  useEffect(() => {
    if (!journey.setupComplete || setupSkipWrittenRef.current) return;
    setupSkipWrittenRef.current = true;
    try {
      window.localStorage.setItem(SETUP_SKIP_STORAGE_KEY, '1');
    } catch {
      // Without storage there is nothing to record.
    }
  }, [journey.setupComplete]);

  const installIntentOpen = new URLSearchParams(window.location.hash.slice(1)).get('next') === 'patterns';
  // During our own light test, fresh reads may momentarily suggest Wi-Fi
  // setup or a different project. Keep the current step and its focus in
  // place. This is display only. The install control still has to verify
  // the exact card, candidate and boot before any confirmation.
  const lightActivity = useSyncExternalStore(subscribeLightTestActivity, getLightTestActivity, getLightTestActivity);
  const lightPhase = activeLightTestPhase(lightActivity);
  const testing = installIntentOpen && Boolean(lightPhase)
    && (['wiring-test', 'wiring-test-restart'].includes(cardLifecycle?.state)
      || (exactTransport && cardLifecycle?.commandReady && cardLifecycle?.exactCard));
  const finishingTest = lightPhase === 'finishing' && (testing || wiringTestActive);
  // A blank card with mapped wiring receives the project before the light
  // check. Keep the existing install slot in place through its restart.
  const firstSaveApplies = useFirstSaveApplies();
  const firstSaveOpen = installIntentOpen && Boolean(installAction) && firstSaveApplies;
  const firstSave = useSyncExternalStore(subscribeFirstInstallState, getFirstInstallState, getFirstInstallState);
  const checkUntil = journey.currentPhaseId === 'connect' && !testing && !firstSaveOpen && !onVerifyFirmware && !pairingInDialog
    ? saveCheckUntil({ taskId: journey.taskId, lifecycle: cardLifecycle?.state, link: cardLink, firstSave }) : 0;
  // A planned restart is part of the pending save. Keep its single install
  // control mounted and give the worker one step until verification ends.
  const showVerifyOnly = testing || firstSaveOpen || Boolean(checkUntil && installIntentOpen && installAction);
  const shownPhase = showVerifyOnly ? 'verify' : journey.currentPhaseId;
  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = shownPhase || '';
    if (!previous || !shownPhase || previous === shownPhase) return undefined;
    const frame = requestAnimationFrame(() => {
      document.querySelector(`[data-testid="setup-phase-${shownPhase}"]`)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [shownPhase]);

  const go = hash => { window.location.hash = hash; };
  const findLights = () => {
    requestDiscoverySweep(cardLink);
    go('#screen=discovery');
  };
  // Where a finished setup sends the owner. `journey.resumeDestination` has
  // existed since the journey was written and nothing ever read it — this
  // button hard-coded Patterns — so an owner who was mid-playlist, followed the
  // chip into Setup and finished it was handed a screen they had not asked for.
  // Now: where they actually were, else the journey's own destination, else
  // Patterns. Pressed, never automatic, and the label says where it goes.
  const returnDestination = cardReturnDestination({
    cardId: cardLink?.card?.id || cardLink?.readiness?.cardId || '',
    resumeDestination: journey.resumeDestination,
  });
  const openPatterns = () => {
    if (!journey.setupComplete) {
      // Preview is navigation. Only an explicit save may start installation.
      go('#screen=pattern');
      return;
    }
    clearCardReturnIntent();
    go(returnDestination.hash);
  };

  const ADOPTION_FAILURES = Object.freeze({
    cancelled: 'Studio kept your open project. The copy from the card didn’t open.',
    invalid: 'Studio couldn’t open the project on this card. Check the connection and try again.',
    'no-geometry': 'This card did not report any light outputs. Studio needs the strip wiring to open a copy. Check the connection and try again.',
    'looks-unreadable': LOOKS_UNREADABLE_MESSAGE,
  });
  // Adoption now runs BY ITSELF when nothing can be lost, and an automatic
  // attempt that fails must not raise an alert: the owner did nothing, so an
  // alert is Studio talking to itself, and it lands on the first screen he
  // sees. A silent fall-back to the explicit buttons is the honest outcome —
  // they say what to do, and pressing one reports its failure in full.
  const ownerAskedToAdoptRef = useRef(false);
  // F27: `void run()` had no `.catch` — a rejected or synchronously thrown
  // `run` (loadResolvedProject / startFromCard) vanished with zero network
  // calls and zero status text, and the owner's click looked dead. Wrapping in
  // an async IIFE turns either failure mode into a rejection this can catch,
  // whatever `run` does internally.
  const byOwner = run => () => {
    ownerAskedToAdoptRef.current = true;
    (async () => { await run(); })().catch(error => reportAdoptionFailure('', error));
  };
  const reportAdoptionFailure = (reason, error = null, detail = null) => {
    if (error) console.warn('Lightweaver card project adoption failed', error);
    const message = detail || ADOPTION_FAILURES[String(reason || '')]
      || 'Could not read the card’s project. Check the connection, then try again.';
    // Owner-pressed failures are an alert (setAdoptionError, role="alert").
    // The automatic adopt-by-default attempt below must never raise an alert
    // — the owner did nothing — but it must not be invisible either: it used
    // to return here with nothing recorded. adoptionNotice is the quiet
    // sibling (role="status"), same as ledCountState.message above it.
    if (ownerAskedToAdoptRef.current) setAdoptionError(message);
    else setAdoptionNotice(message);
  };

  const applyRecoveredCardParts = async (parts, status, { canApply }) => {
    if (!replaceProject || !status?.projectId) return { ok: false, reason: 'invalid' };
    const before = getCardLinkState();
    const replacement = await replaceProject(recoveredProjectFromCardParts(parts, status), {
      confirmDiscard: () => true,
      canApply,
    });
    if (!replacement?.ok) return { ok: false, reason: replacement?.reason || 'replace-failed' };
    const association = await onMatchedProjectLoaded?.({ source: 'unassociated', expectedMarker: replacement.marker });
    if (association && !association.ok) return {
      ok: false,
      reason: association.reason,
      message: 'The card copy opened, but saving is paused. Studio couldn’t confirm where to save it. Check browser storage and try again.',
    };
    // The association may finish after a switch, a restart or an edit. The
    // pre-replacement canApply guard no longer describes this workspace.
    const active = getCardLinkState();
    if (!isProjectLifecycleMarkerCurrent(replacement.marker) || replacement.project?.id !== status.projectId
      || !isCardLinkConnected(active) || active.card?.id !== (status.cardId || before.card?.id)
      || active.operationGeneration !== before.operationGeneration || active.disconnectGeneration !== before.disconnectGeneration
      || !['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
        .every(key => active.readiness?.[key] === before.readiness?.[key])) return { ok: false, reason: 'cancelled' };
    recordCardInstallation(status, replacement.marker, replacement.project);
    return { ok: true };
  };

  const startFromCard = async (current = () => true) => {
    setAdoptionError('');
    setAdoptionNotice('');
    const runToken = ++reconstructionRunTokenRef.current;
    const lifecycleAtStart = readProjectLifecycle?.() || projectLifecycle;
    const projectMarker = {
      generation: lifecycleAtStart?.generation,
      revision: lifecycleAtStart?.editedRevision,
    };
    // The reconstruction orchestration is the shared 'reconstruct' strategy in
    // lib/cardProjectAdoption.js; this screen keeps ownership of applying the
    // parts and of the failure copy.
    // Adoption used to fail in silence: a rejected replacement and a thrown one
    // looked exactly like a successful one from this screen, so the owner
    // pressed the button, watched nothing change, and had nothing to act on.
    const result = await guardedResolutionRun({
      context: {
        ready: exactTransport,
        cardLink,
        cardHost,
        currentProject,
        projectGeneration: lifecycleAtStart?.generation,
      },
      getLatestContext: () => {
        const latest = reconstructionContextRef.current || {};
        const lifecycle = readProjectLifecycle?.() || latest.projectLifecycle || {};
        return {
          ready: CONNECTED_CARD_LINK_STATES.includes(latest.cardLink?.state),
          cardLink: latest.cardLink,
          cardHost: latest.cardHost,
          currentProject: latest.currentProject,
          projectGeneration: lifecycle.generation,
        };
      },
      getSharedCardLink: getCardLinkState,
      isCardLinkConnected,
      io: { readCardStatusEnvelope, readCardPatternsFromCard, readCardZonesFromCard, readCardFirmwareInfoEnvelope },
      actions: {
        applyCardParts: applyRecoveredCardParts,
        saveBeforeCardProjectSwitch,
        isProjectSwitchSnapshotCurrent,
      },
    }, {
      strategy: 'reconstruct',
      preserveCurrentProject: !untouchedStarter,
      isCurrent: () => current() && reconstructionRunTokenRef.current === runToken,
      projectMarker,
      isProjectLifecycleMarkerCurrent,
      initialStatus: cardState.status,
      allowDirectRetry: typeof window !== 'undefined' && window.location.protocol === 'http:',
      onStatus: status => setCardState(previous => ({ ...previous, status, read: true })),
    });
    if (!current() || reconstructionRunTokenRef.current !== runToken) return;
    if (!result.ok) reportAdoptionFailure(result.reason, result.error || null, result.message);
  };

  const setupAdoptionFlightRef = useRef({
    inFlight: { current: false },
    pendingProbe: { current: null },
    probeSignature: { current: '' },
  });
  const loadResolvedProject = async (match = resolution.resolved, { showPatterns = false, isCurrent } = {}) => {
    if (!match?.project) return;
    setAdoptionError('');
    setAdoptionNotice('');
    if (!cardActions?.adoptCardProject) {
      reportAdoptionFailure('');
      return;
    }
    // Deliberate behavior change (card-interaction consolidation, phase 2):
    // Setup's load now runs the SAME guarded machine as the card overview, so
    // it gains the project-switch save barrier and the exact-card drift guards
    // it previously lacked. The current project is saved before the resolved
    // match replaces it, and the machine's verification callback records the
    // installation. Only a deliberate saved-project choice goes to Patterns.
    await cardActions.adoptCardProject({
      strategy: 'resolved',
      isCurrent,
      selectionKey: resolvedMatchKey(match),
      flight: setupAdoptionFlightRef.current,
      report: state => {
        // F27: this fires for the automatic "adopt by default" call at line
        // ~682 too (ownerAskedToAdoptRef.current false there), and it used to
        // discard that failure entirely. Same split as reportAdoptionFailure:
        // owner-pressed is an alert, automatic is the quiet notice — never
        // nothing.
        if (state.status !== 'error') return;
        if (ownerAskedToAdoptRef.current) setAdoptionError(state.message);
        else setAdoptionNotice(state.message);
      },
      openPatterns: () => { if (showPatterns) go('#screen=pattern'); },
    });
  };

  const openInstalledProject = async (current = () => true) => {
    // The panel can render from live readiness before the background resolver
    // finishes. Check the library here so an early press still keeps the artwork.
    const exactCopy = resolveCardProject({
      evidence: cardLink?.readiness || {},
      cloudProjects: activeCloudProjects,
      browserProjects: readBrowserProjects?.() || browserProjects,
    });
    if (exactCopy.status === 'match') return loadResolvedProject(exactCopy, { isCurrent: current });
    if (resolution.kind === 'saved-match') return loadResolvedProject(resolution.resolved, { isCurrent: current });
    // Card Home used to reconstruct straight strips here, losing the layout
    // that the very same card opened from Patterns. Try its stored copy
    // before rebuilding, while the starter is still truly untouched.
    if (untouchedStarter && !artworkReadOnly && cardLink?.readiness?.projectHead) {
      const token = ++reconstructionRunTokenRef.current;
      const starterCurrent = guardStarterPickup(cardLink, readProjectLifecycle, () => current() && token === reconstructionRunTokenRef.current);
      const backup = await readInstalledBackup(cardLink);
      if (!starterCurrent()) return;
      if (backup) {
        const result = await openCardProject({ useBackup: true, backup, starterCurrent });
        if (result.ok || !starterCurrent() || result.reason === 'cancelled') return;
        if (result.reason !== 'invalid') return reportAdoptionFailure(result.reason);
      }
    }
    return startFromCard(current);
  };

  // Project adoption is always explicit; card control never replaces the browser draft.

  // A real "try again" for a blocked or uncertain card operation: re-read the
  // card's evidence and re-resolve it. Reopening the connection center only
  // sent the owner back to this screen.
  const recheckCard = () => {
    requestedRecheck.current = cardLink;
    setRecheckTick(tick => tick + 1);
  };

  const countEvidence = cardState.status || cardLink?.readiness || {};
  const countPin = setupTypedLedCountPin({
    status: countEvidence,
    project: currentProject,
  });
  // A missing match can mean the worker is editing an installed project.
  // Only a temporary light-finding setup accepts a direct length change.
  const cardTakesCount = exactTransport && isBenchProjectEvidence(cardLink?.readiness || cardState.status);
  const canSaveCount = !cardTakesCount && exactTransport && installationMatch
    && !['length-mismatch', 'content-mismatch'].includes(cardLifecycle?.state);
  const offerTypedCount = cardTakesCount && setupOffersTypedLedCount({
    status: countEvidence,
    project: currentProject,
  });

  const applyTypedLedCount = async event => {
    event?.preventDefault?.();
    return applyLedCount(Math.trunc(Number(ledCountDraft)));
  };
  const applyLedCount = async (pixels, { saveToCard = false } = {}) => {
    if (ledCountState.busy) return;
    if (!Number.isSafeInteger(pixels) || pixels < 1) {
      setLedCountState({ busy: false, message: 'Enter how many lights are on this strip.' });
      return;
    }
    const pin = countPin;
    if (pin == null) {
      setLedCountState({ busy: false, message: 'Find the strip output first, then enter the count.' });
      return;
    }
    // Layout spreads the total over its drawn strips. Enter edits only.
    // The separate Save to card button can continue to an install.
    if (!cardTakesCount) {
      const requested = requestLedTotal(pixels, {
        projectId: currentProject?.id,
        lifecycle: readProjectLifecycle?.() || projectLifecycle,
        saveTo: saveToCard && canSaveCount ? cardLink : null,
      });
      if (!requested) {
        setLedCountState({ busy: false, message: 'The project or card changed. Review the count in Layout.' });
        return;
      }
      setLedCountState({ busy: false, message: '' });
      go('#screen=layout&mode=draw');
      return;
    }
    // The row can outlive a reboot or a connection change. Check again
    // before copying the bench setup or sending a length to the card.
    const expectedSetup = {
      ...cardLink?.readiness,
      cardId: cardLink?.card?.id,
      bootId: cardLink?.validatedBootId || cardLink?.readiness?.bootId,
    };
    const sameConnection = live => live.card?.id === expectedSetup.cardId
      && live.host === cardLink?.host && live.disconnectGeneration === cardLink?.disconnectGeneration;
    const stillCounting = () => {
      const live = getCardLinkState();
      return isCardLinkConnected(live) && sameConnection(live) && isBenchProjectEvidence(live.readiness)
        && live.readiness?.bootId === expectedSetup.bootId;
    };
    setLedCountState({ busy: true, message: '' });
    const host = cardLink?.host || cardHost || '';
    // A Wi-Fi refresh can hear this same chip at its station IP while the
    // selected local name still works. Keep the route through the light check.
    const selection = readPersistedCardIdentity()?.pickerSelectionId;
    const previous = getActiveCardTransportAuthority(host);
    const finishCount = cardLink?.transport === 'direct' ? beginStudioHardwareOperation('setup-led-count') : null;
    let restartGeneration;
    let authority;
    const sameRestart = live => sameConnection(live) && live.operationGeneration === restartGeneration
      && live.transport === 'direct' && !cardSwitchPending() && readPersistedCardIdentity()?.pickerSelectionId === selection;
    try {
      const written = await applySetupLedCount({
        host, pixels, pin, status: cardState.status, expectedSetup, stillCounting, applyCardParts,
      });
      if (!written.confirmed) {
        setLedCountState({ busy: false, message: written.message });
        setRecheckTick(tick => tick + 1);
        return;
      }
      // A length save can restart the card. Check the returning card and
      // outputs before sending a separate command to turn the strip on.
      if ((written.result?.rebooting || written.result?.requiresReboot) && sameConnection(getCardLinkState())) {
        setLedCountState({ busy: true, message: 'Restarting the card…' });
        noteCardRestartPlanned();
        restartGeneration = getCardLinkState().operationGeneration;
        try {
          let firstBoot;
          const matches = status => setupCountMatchesRestart(status, expectedSetup, written.runtimePackage);
          const restarted = await waitForCardRestart({
            readStatus: async () => {
              const status = await readCardStatusEnvelope({ host, transport: cardLink?.transport });
              const live = getCardLinkState();
              if (!finishCount || !status.commandReady || !matches(status) || !sameRestart(live)) return status;
              // Let the link verify its normal pair of fresh answers, even
              // when no background poll has yet heard the returning card.
              firstBoot ||= status.bootId;
              if (live.state === 'revalidating' && firstBoot === status.bootId
                && (!live.candidateBootId || live.candidateBootId === status.bootId)) {
                const next = reportCardStatusEnvelope({ host, transport: 'direct', status });
                if (next.state === 'revalidating') return null;
              }
              return status;
            },
            fromBootId: expectedSetup.bootId,
          });
          if (!matches(restarted)) {
            throw new Error('Check the card and count before turning on the lights.');
          }
          if (finishCount) {
            const live = getCardLinkState();
            if (!sameRestart(live) || !isCardLinkConnected(live) || !matches(live.readiness)
              || live.validatedBootId !== restarted.bootId || firstBoot !== restarted.bootId
              || getActiveCardTransportAuthority(host) !== previous) {
              throw new Error('Check the original card and count before turning on the lights.');
            }
            // An authority belongs to one boot. Replace only the selected
            // route's old authority, without counting a reply twice.
            if (previous) {
              if (previous.cardId !== expectedSetup.cardId || previous.bootId !== expectedSetup.bootId) {
                throw new Error('Check the original card before turning on the lights.');
              }
              authority = activateCardTransport({ connected: true, host, card: live.card, readiness: live.readiness }, {
                expectedCardId: expectedSetup.cardId, expectedPersistedCardId: expectedSetup.cardId,
                expectedPickerSelectionId: selection || '', transport: previous.transport, acknowledge: false,
              });
              if (!authority.connected) throw new Error('Reconnect the original card and check the count.');
            }
          }
        } catch (restartError) {
          setLedCountState({ busy: false, message: `Studio couldn’t confirm the count after restart. ${restartError.message}` });
          setRecheckTick(tick => tick + 1);
          return;
        }
      }
      const live = getCardLinkState();
      if (!sameConnection(live) || (restartGeneration != null && live.operationGeneration !== restartGeneration)) {
        setLedCountState({ busy: false, message: 'The card connection changed. Reconnect the original card and check the count.' });
        setRecheckTick(tick => tick + 1);
        return;
      }
      try {
        await recoverCardLights({ patternId: 'warm-white', brightness: 0.55 }, {
          ...cardConnectionOptionsFor(cardLink, host), expectedCardId: expectedSetup.cardId, autoDiscover: false,
          ...(authority ? { authority } : {}),
        });
      } catch {
        setLedCountState({
          busy: false,
          message: `${pixels} lights are set. Recover lights if the strip stays dark.`,
        });
        setRecheckTick(tick => tick + 1);
        return;
      }
      setLedCountDraft('');
      setLedCountState({
        busy: false,
        message: `${pixels} lights are set. Look at the strip. Those lights should be on.`,
      });
      setRecheckTick(tick => tick + 1);
    } catch (error) {
      setLedCountState({
        busy: false,
        message: error?.message || 'Studio could not use that count.',
      });
    } finally {
      finishCount?.();
      // Never settle a different operation that took over during the wait.
      if (restartGeneration != null && getCardLinkState().operationGeneration === restartGeneration) {
        noteCardRestartSettled();
      }
    }
  };

  // Preserve the direct Save to card shortcut on a verified installation.
  // When the copies differ, the same row edits only the project in Studio.
  useEffect(() => {
    if (!onCountEditor) return undefined;
    onCountEditor(countPin == null ? null : {
      apply: (pixels, explicitlySave) => applyLedCount(pixels, { saveToCard: explicitlySave === true }),
      saves: canSaveCount,
      editOnly: !cardTakesCount && !canSaveCount,
      busy: ledCountState.busy,
      message: ledCountState.message,
      pin: countPin,
    });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onCountEditor, countPin, cardTakesCount, canSaveCount, ledCountState.busy, ledCountState.message,
    cardState.status, cardLink?.host, cardLink?.validatedBootId, cardLink?.card?.id, cardHost, currentProject?.id, projectLifecycle?.generation]);

  const ledCountEntry = offerTypedCount ? (
    <form className="lw-setup-led-count" data-testid="setup-led-count-form" onSubmit={applyTypedLedCount}>
      <label>
        LED count
        <input
          data-testid="setup-led-count"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          value={ledCountDraft}
          placeholder="How many lights"
          aria-label="LED count"
          disabled={ledCountState.busy}
          onChange={event => setLedCountDraft(event.target.value)}
        />
      </label>
      <button type="submit" className="btn primary" disabled={ledCountState.busy}>
        {ledCountState.busy ? 'Saving…' : 'Use this count'}
      </button>
    </form>
  ) : null;

  const stopFindAndOpenOptions = () => {
    if (!find.busy || find.pairing) return;
    find.stop();
    // The Stop button goes away. Escape from the panel should return to Find.
    findButton.current?.focus();
    onOpenConnectionCenter?.();
  };

  const findMyCard = options => {
    // Nothing is known about any card here or on the account: the connection
    // panel asks the first question (a new card, a cable, its own Wi-Fi).
    if (!find.knowsACard) {
      onOpenConnectionCenter?.();
      return;
    }
    void find.look(options);
  };

  const findAnotherRow = useRef(null);
  const findAnotherLook = useRef(null);
  findAnotherLook.current = () => find.look({ others: true });
  useEffect(() => {
    if (!findAnother) return;
    void findAnotherLook.current();
    requestAnimationFrame(() => findAnotherRow.current?.scrollIntoView({ block: 'nearest' }));
  }, [findAnother]);

  const onImportFile = event => {
    const file = event.target.files?.[0];
    if (!file) return;
    ownerAskedToAdoptRef.current = true;
    setAdoptionError('');
    setAdoptionNotice('');
    // THE project-file import (lib/projectTransfer.js), through the shell's
    // CardActionsProvider so the association cleanup (browser record, cloud
    // detach, save-block reset) is the app's canonical sequence — identical
    // to the top bar's. A bare render without the provider (test harnesses)
    // still imports, just without the app-level association handles.
    const importFile = cardActions?.importProjectFile
      ? file => cardActions.importProjectFile(file, data => replaceProject?.(data))
      : file => importProjectFromPickedFile(file, { replaceProject: data => replaceProject?.(data) });
    importFile(file)
      .then(replacement => {
        if (replacement?.ok && replacement.missingRecordingNotice) {
          setAdoptionNotice(replacement.missingRecordingNotice);
        } else if (replacement?.reason === 'invalid') {
          reportAdoptionFailure('invalid', null, 'Studio couldn’t open this file. Choose a Lightweaver project backup.');
        } else if (!replacement?.ok && replacement?.reason !== 'cancelled') {
          reportAdoptionFailure(replacement?.reason);
        }
      })
      .catch(error => reportAdoptionFailure('invalid', error, `Could not open this project file. ${
        error instanceof SyntaxError ? 'Choose a valid Lightweaver project backup.' : error?.message || 'Try opening the file again.'
      }`));
    event.target.value = '';
  };

  const evidence = discoveryEvidence(currentProject);
  // One status authority: the lifecycle label (derived locally only when a
  // bare render did not pass the shell's lifecycle down).
  // connectionLabel, not label: `label` is the footer chip's errand text. See
  // CONNECTION_LABELS in cardLifecycle.js.
  const identityLifecycle = cardLifecycle || deriveCardLifecycle({ link: cardLink || {} });
  const layoutIssue = useSyncExternalStore(subscribeCardActionTrail, () => {
    const marker = { generation: projectLifecycle?.generation, revision: projectLifecycle?.editedRevision };
    if (switchingCard || !isProjectLifecycleMarkerCurrent?.(marker)) return '';
    return manualLayoutIssue(cardLink, currentProject?.id, currentInstallation(projectLifecycle), marker.generation);
  });
  const session = deriveCardSessionView({ link: cardLink || {}, lifecycle: identityLifecycle, project: currentProject,
    status: cardState.status, projectLifecycle, layoutIssue });
  const lastInstalledSession = useRef(null);
  if (session.capabilities.installedControl) lastInstalledSession.current = session;
  const rememberedInstalled = Boolean(lastInstalledSession.current?.identity.cardId) && !session.capabilities.installedControl && ['DISCONNECTED', 'CHECKING'].includes(session.summaryCode)
    && lastInstalledSession.current?.identity.cardId === (cardLink?.expectedCard?.id || cardLink?.card?.id);
  const displaySession = rememberedInstalled ? lastInstalledSession.current : session;
  const setupTask = new URLSearchParams(window.location.hash.slice(1)).get('task');
  const sceneDraftReview = setupTask === 'install-project' && Boolean(currentProject?.expressionScenes?.playbackSceneId)
    && ['ready', 'content-mismatch'].includes(identityLifecycle.state) && session.capabilities.installedControl;
  const saveReviewedSceneDraft = async () => {
    if (draftSave.pending) return;
    setDraftSave({ pending: true, message: 'Saving the edited scene and its playback to the card…' });
    try {
      const result = await cardActions?.saveSceneDraft?.();
      setDraftSave({ pending: false, message: result?.message || 'Studio couldn’t confirm the save. Read this card again before retrying.' });
    } catch (error) { setDraftSave({ pending: false, message: error?.message || 'Studio couldn’t confirm the save. Read this card again before retrying.' }); }
  };
  const installedProjectId = String(cardLink?.readiness?.projectId || cardState.status?.projectId || '').trim();
  const installedProjectOpen = Boolean(installedProjectId) && installedProjectId === String(currentProject?.id || '').trim();
  const installedHome = (session.capabilities.installedControl || rememberedInstalled) && !installIntentOpen
    && !hasResumableCommissioning(commissioningFlow) && !provisionalSetup
    && !isBenchProjectEvidence(cardState.status) && !isBenchProjectEvidence(cardLink?.readiness)
    && !wiringTestActive && (!setupTask || setupTask === 'load-matching-project');
  // The card is where browsers meet. A browser holding only the untouched
  // starter has no owner work to protect, so it opens the card's project by
  // itself, once per card boot, the same way "Open installed project" would.
  // Open work (starterPending false) is never replaced here.
  const autoPickupKeyRef = useRef('');
  const [pickupFinished, setPickupFinished] = useState('');
  // starterPending clears only on a physical (layout) edit, so it alone does
  // not prove the starter is untouched: saved looks, a playlist or a rename
  // leave it set. The lifecycle label is "New project" only while nothing was
  // ever edited, saved or restored here, including across a reload, so that
  // is the proof that there is no owner work to replace.
  const untouchedStarter = currentProject?.layout?.starterPending === true
    && lifecycleLabel(readProjectLifecycle?.() || projectLifecycle || {}) === 'New project';
  const openProjectName = untouchedStarter ? 'New project' : projectDisplayName;
  const openCopyLabel = resolution.resolved?.source === 'cloud' ? 'Open online copy'
    : resolution.resolved?.source === 'browser' ? 'Open copy from this browser'
      : resolution.resolved?.source === 'current' ? 'Check open project' : 'Open saved copy';
  const cardCopyWarning = 'The copy from the card may be missing the original artwork.';
  const replaceWarning = `Saving “${openProjectName}” to this card replaces the project on it.`;
  const autoPickupTarget = installedHome && untouchedStarter && !keepProjectForCardControls(cardLink) && session.capabilities.installedControl
    && session.draft.relationship === 'none'
    // Only a card that proves exactly what it holds: a legacy card (no
    // fingerprint) or a production job card still asks the owner first.
    && /^[a-f0-9]{16,64}$/.test(session.installation.fingerprint || '')
    && !String(cardLink?.readiness?.productionJobId || '')
    ? `${session.identity.cardId}:${session.identity.bootId}` : '';
  // A matching saved project opens without requesting layout permission.
  const savedMatch = autoPickupTarget && resolution.kind === 'saved-match'
    && ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint'].every(key =>
      cardState.evidence?.[key] === cardLink.readiness?.[key]);
  const autoPickupKey = autoPickupTarget && !deferPassiveLayoutRead(cardLink, { starter: true, savedMatch }) ? autoPickupTarget : '';
  // A project already opening from this card needs no sign-in, second
  // Open button or new setup. Keep the usual recovery actions on failure.
  const layoutPending = Boolean(autoPickupTarget && !artworkReadOnly && pickupFinished !== autoPickupTarget);
  const openingInstalled = layoutPending && Boolean(autoPickupKey && cardLink?.readiness?.projectHead);
  const layoutWait = layoutPending && !autoPickupKey ? deferredLayoutNotice(cardLink) : '';
  useEffect(() => {
    if (!autoPickupKey || autoPickupKeyRef.current === autoPickupKey) return;
    const current = automaticPickupCurrent(cardLink);
    const canStart = automaticStarterCurrent(cardLink, readProjectLifecycle, current, savedMatch);
    return whenPickupVisible(() => {
      if (!canStart()) { setPickupFinished(autoPickupKey); return; }
      autoPickupKeyRef.current = autoPickupKey;
      ownerAskedToAdoptRef.current = false;
      openInstalledProject(current).catch(error => { if (current()) reportAdoptionFailure('', error); }).finally(() => {
        if (autoPickupKeyRef.current === autoPickupKey) setPickupFinished(autoPickupKey);
      });
    });
  }, [autoPickupKey]);
  // Keep project choices below a waiting card until that same pickup ends.
  const pendingTarget = layoutWait || openingInstalled ? autoPickupTarget : '';
  const layoutWaiting = Boolean(layoutWait);
  React.useLayoutEffect(() => {
    if (!pendingTarget || !onLayoutWaitChange) return;
    return () => onLayoutWaitChange(false);
  }, [pendingTarget, onLayoutWaitChange]);
  React.useLayoutEffect(() => {
    if (layoutWaiting) onLayoutWaitChange?.(true);
  }, [layoutWaiting, pendingTarget, onLayoutWaitChange]);
  const identityStatus = finishingTest ? 'Checking card' : wiringTestActive
    ? 'Testing lights'
    : identityLifecycle.connectionLabel || identityLifecycle.label;
  const firmwareBannerCopy = readyBannerFirmwareCopy(firmwareStatus);
  const continueWifiInStudio = () => openCardFlow('configure-wifi', {
    lifecycle: cardLifecycle,
    journey,
    resumableCommissioning: hasResumableCommissioning(commissioningFlow),
    resumablePreservingUsbUpdate: hasResumablePreservingUsbUpdate({
      session: readFirmwareUpdateSession(),
      cardId: cardLink?.card?.id || cardLink?.expectedCard?.id || readPersistedCardIdentity()?.id || '',
      releaseManifest: firmwareReleaseManifest,
    }),
  });
  // A connected card still waiting for an answer: one the owner just chose in
  // the search, or an empty one Studio remembers. A suggestion, never a gate.
  const blankCard = exactTransport && cardLink?.readiness?.state === 'blank' && cardLink?.card?.id
    && !installIntentOpen && !setupTask && !provisionalSetup && !hasResumableCommissioning(commissioningFlow)
    ? { id: cardLink.card.id, host: cardLink.host, noProject: true } : null;
  // Installed home replaces the connect panel even while reconnecting.
  // Keep the chosen card's failure and recovery actions visible there.
  const connectedChoice = journey.currentPhaseId === 'connect' && !installedHome ? null
    : find.chosen?.card || (blankCard && find.describe(blankCard).piece ? blankCard : null);
  const canUseUsb = typeof navigator !== 'undefined' && Boolean(navigator.serial);
  const renderActiveTask = phase => {
    if (saveDeadline && phase.id === shownPhase) {
      return (
        <p className="lw-setup-task" role="status" data-testid="setup-active-task">
          {cardLink.reason === 'card-restarting'
            ? 'The card is restarting to apply the change. Studio will check the saved project automatically.'
            : 'Studio is checking the saved project on this card. Keep this page open.'}
        </p>
      );
    }
    if (phase.status === 'upcoming') {
      return <p className="lw-setup-task" data-testid="setup-active-task">Finish the earlier steps first.</p>;
    }
    if (phase.id === 'connect') {
      if (journey.currentPhaseId !== 'connect') {
        return (
          <div className="lw-setup-task" data-testid="setup-active-task">
            <p>{exactTransport ? 'This card is connected.' : 'Reconnect the same card to continue setup.'}</p>
            <button type="button" className="btn" data-testid="setup-connect-manual" onClick={() => onOpenConnectionCenter?.()}>Card connection options</button>
          </div>
        );
      }
      if (onVerifyFirmware) {
        return (
          <div className="lw-setup-task" data-testid="setup-active-task">
            <p>Studio has not confirmed which firmware is running on this card after the USB transfer.</p>
            <button type="button" className="btn primary" onClick={onVerifyFirmware}>Verify firmware</button>
          </div>
        );
      }
      const blocker = journey.blockers[0]?.id;
      const taskId = journey.taskId;
      if (pairingInDialog && taskId === 'pair-card') {
        return <p className="lw-setup-task" role="status">Confirm this card in the open connection panel.</p>;
      }
      const returning = taskId === 'update-firmware' && factoryWriteReturn(commissioningFlow);
      if (returning) {
        const ready = returning === 'find';
        return (
          <div className="lw-setup-task" data-testid="setup-active-task">
            <p role="status">{ready
              ? 'The software write finished. Find this card on Wi-Fi to check it.'
              : 'The software write finished. Studio needs to verify the official release before checking this card on Wi-Fi.'}</p>
            {ready && <FindCardPanel find={find} label="Find my card" buttonRef={findButton}
              onLook={() => find.look({ wifiOnlyId: commissioningFlow.installTarget.id })}
              onStop={find.stop} stopLabel="Stop" onOptions={() => onOpenConnectionCenter?.()} />}
            <button type="button" className="btn" disabled={find.busy || find.chosen?.busy || hardwareActive}
              onClick={() => go('#screen=card&section=install')}>Resume USB setup</button>
          </div>
        );
      }
      const connectionLabel = taskId === 'pair-card' ? 'Connect this card'
        : taskId === 'reconnect-card' ? 'Reconnect this card'
          : 'Find my card';
      // Every connect-shaped task is answered by looking for the card. There is
      // no state in this family where asking a question first beats trying.
      const canFindInPlace = ['connect-card', 'pair-card', 'reconnect-card'].includes(taskId);
      // The card holds a project Studio has not matched. This is the state the
      // owner was looping in: it used to fall through to a generic "Find my
      // card" that reopened the connection center, whose only exit was back
      // here. It now offers the two things that actually resolve it — adopt
      // what the card holds, or carry on setting up the open project.
      if (taskId === 'load-matching-project') {
        if (hardwareActive) return (
          <p className="lw-setup-task" role="status" data-testid="setup-active-task">
            Wait for the current card operation to finish before choosing a project.
          </p>
        );
        const installedId = cardState.status?.projectId || cardLink?.readiness?.projectId || '';
        const hasMatch = resolution.resolved && cardActions?.adoptCardProject;
        return (
          <div className="lw-setup-task" data-testid="setup-active-task">
            <p role="status" data-testid="setup-card-project-note">
              {installedId && installedId === String(currentProject?.id || '').trim()
                ? 'Studio couldn’t confirm that the open project matches the version on this card.'
                : installedId
                  ? 'The project on this card differs from the one open in Studio.'
                  : 'Studio couldn’t identify the project on this card.'}
              {!hasMatch && ` ${cardCopyWarning}`}
              {!installIntentOpen && ` ${replaceWarning}`}
            </p>
            <div className="lw-setup-banner-actions">
              {hasMatch ? (
                <button type="button" className="btn primary" data-testid="setup-load-matched" onClick={byOwner(loadResolvedProject)}>
                  {openCopyLabel}
                </button>
              ) : (
                <button type="button" className="btn primary" data-testid="setup-start-from-card" disabled={!exactTransport} onClick={byOwner(startFromCard)}>
                  Open copy from card
                </button>
              )}
              {!installIntentOpen && (
                <button type="button" className="btn" data-testid="setup-overwrite-card" onClick={() => go('#screen=card&section=setup&task=install-project&next=patterns&replace=project')}>
                  Save open project to card
                </button>
              )}
            </div>
          </div>
        );
      }
      // A blocked or uncertain operation. Name the blocker and offer a read
      // that can actually clear it, rather than reopening the connection
      // center — which routed straight back to this screen.
      if (taskId === 'recover-operation') {
        const runtime = runtimeRecoveryExplanation({ link: cardLink, lifecycle: cardLifecycle });
        return (
          <div className="lw-setup-task" data-testid="setup-active-task">
            <p role="status" data-testid="setup-recover-reason">{runtime || recoveryExplanation(cardLifecycle?.reason)}</p>
            <div className="lw-setup-banner-actions">
              <button type="button" className="btn primary" data-testid="setup-recheck-card" onClick={recheckCard}>Read this card again</button>
              <button type="button" className="btn" data-testid="setup-connect-card" onClick={() => onOpenConnectionCenter?.()}>Card connection options</button>
            </div>
          </div>
        );
      }
      return (
        <div className="lw-setup-task" data-testid="setup-active-task">
          {blocker === 'firmware' && <p role="status">This exact card needs Lightweaver firmware before setup can continue.</p>}
          {blocker === 'wifi' && <p role="status">The exact card is on its setup network. Finish Wi-Fi, then return here.</p>}
          {taskId === 'update-firmware' ? (
            <button type="button" className="btn primary" onClick={() => go('#screen=card&section=install')}>Install or update firmware</button>
          ) : taskId === 'install-project' ? (
            // NOT null. This branch used to render nothing, which left the one
            // active task on Card Home as an empty bordered box — the owner's
            // next step, with no way to take it. Two real cases live here:
            // a card that was just flashed and has a saved project waiting to
            // go back on it (the commissioning panel owns that conversation),
            // and an ordinary install, whose check-and-install surface is
            // rendered directly below this ladder.
            hasResumableCommissioning(commissioningFlow) ? (
              <button
                type="button"
                className="btn primary"
                data-testid="setup-resume-commissioning"
                onClick={() => openCardFlow('install-project', {
                  lifecycle: cardLifecycle,
                  journey,
                  resumableCommissioning: true,
                })}
              >{commissioningFlow?.operation === 'inspect-card'
                ? 'Finish checking this card'
                : 'Put your project back on the card'}</button>
            ) : (
              <p role="status" data-testid="setup-install-inline">
                Finish the earlier setup phases before saving this project to the card.
              </p>
            )
          ) : taskId === 'configure-wifi' ? (
            <>
              <button
                type="button"
                className="btn primary"
                data-testid="setup-continue-wifi"
                onClick={() => {
                  if (verifiedSetupAp) {
                    const result = openLocalCardPage('192.168.4.1', { path: '/?wifiSetup=1', reason: 'setup-wifi' });
                    setWifiPageError(result.ok ? '' : 'The card setup page could not open. Allow the popup, then try again.');
                    return;
                  }
                  continueWifiInStudio();
                }}
              >Continue Wi-Fi setup</button>
              {verifiedSetupAp && <button type="button" className="btn" onClick={continueWifiInStudio}>Show setup steps in Studio</button>}
              {wifiPageError && <p role="alert">{wifiPageError}</p>}
            </>
          ) : (
            <>
              {canFindInPlace ? (
                <FindCardPanel
                  find={find}
                  label={connectionLabel}
                  buttonRef={findButton}
                  settingsHasNewCardLink={settingsHasNewCardLink}
                  pair={taskId === 'pair-card'}
                  onLook={findMyCard}
                  onStop={stopFindAndOpenOptions}
                  onOpenHere={onOpenLocalHandoff} onOptions={() => onOpenConnectionCenter?.()}
                  canUseUsb={canUseUsb}
                />
              ) : (
                <>
                  <button type="button" className="btn primary" data-testid="setup-connect-card" onClick={() => onOpenConnectionCenter?.()}>{connectionLabel}</button>
                  <button type="button" className="btn" data-testid="setup-connect-manual" onClick={() => onOpenConnectionCenter?.()}>Card connection options</button>
                </>
              )}
            </>
          )}
        </div>
      );
    }
    if (phase.id === 'lights') {
      return (
        <div className="lw-setup-task" data-testid="setup-active-task">
          <p>Check the colors on each strip, then confirm where the lights end.</p>
          {phase.progress.some(item => item.status === 'done') && (
            <ul className="lw-setup-subprogress" aria-label="Light discovery progress">
              {phase.progress.map(item => <li key={item.id} data-status={item.status}>{item.status === 'done' ? '✓' : '·'} {item.id === 'color' ? 'Color order' : item.id === 'count' ? 'Light count' : item.id === 'boundary' ? 'Last light' : 'Output'}</li>)}
            </ul>
          )}
          {ledCountEntry}
          {/* Way in 1 (Find my strips, combined flow): a blank card and an open
              project whose wiring is known get the project in one save, then a
              light check. Otherwise finding comes first, as before. */}
          <FirstSaveOrFind
            elsewhere={Boolean(installAction)}
            firstSave={(
              <CardInstallAction
                firstSaveOnly
                connected={connected}
                cardHost={cardHost}
                onEditInWire={() => go('#screen=layout&mode=draw')}
              />
            )}
            find={(
              <button type="button" className={ledCountEntry || journey.setupComplete ? 'btn' : 'btn primary'} data-testid="setup-lights-action" disabled={!exactTransport} onClick={findLights}>
                {evidence.count > 0 && !evidence.outputs.every(output => isUncountedHeadroomCount(output.pixelCount))
                  ? 'Review the connected lights'
                  : ledCountEntry
                    ? 'Find the lights'
                    : 'Find and count the lights'}
              </button>
            )}
          />
        </div>
      );
    }
    if (phase.id === 'layout') {
      return (
        <div className="lw-setup-task" data-testid="setup-active-task">
          <p>Place each strip on the artwork and set its direction in Layout.</p>
          {evidence.count > 0 && !evidence.outputs.every(output => isUncountedHeadroomCount(output.pixelCount)) && (
            <p data-testid="setup-counted-lights">
              {evidence.count} LED{evidence.count === 1 ? '' : 's'} counted
              {evidence.outputs.length === 1 ? ` on ${formatGpio(evidence.outputs[0].pin)}` : ` across ${evidence.outputs.length} outputs`}
              . Look at the strip. Those lights should be on.
            </p>
          )}
          <ul className="lw-setup-subprogress" aria-label="Artwork placement progress">
            {phase.progress.map(item => <li key={item.id} data-status={item.status}>{item.status === 'done' ? '✓' : '·'} Artwork placement</li>)}
          </ul>
          <button
            type="button"
            className={journey.setupComplete ? 'btn' : 'btn primary'}
            data-testid="setup-layout-action"
            onClick={() => go('#screen=layout&mode=draw')}
          >
            Place lights in the artwork
          </button>
        </div>
      );
    }
    return (
      <div className="lw-setup-task" data-testid="setup-active-task">
        {/* The last step, in the owner's words. It used to read "The existing
            Test & Install surface sends the candidate, verifies exact readback,
            and waits for your explicit visible confirmation" — four pieces of
            developer vocabulary on the one screen where a visual artist most
            needs to know what is about to happen to their piece. */}
        {finishingTest ? null : journey.taskId === 'confirm-visible-lights' ? (
          <p role="status">Check the lights now. Keep the new setup if they look right, or restore the previous setup.</p>
        ) : !installIntentOpen && !journey.setupComplete ? (
          // Only while the project is NOT yet on the card. Once setup is
          // complete the ready banner above already carries "Open Patterns"
          // (setup-open-patterns) for the identical click, and this rung used
          // to print the same button a second time directly beneath it, with
          // a paragraph describing an install that had already happened.
          // A blank card takes the whole project in one save right here, then
          // the light check (Find my strips way in 1). Otherwise as before.
          <FirstSaveOrFind
            elsewhere={Boolean(installAction)}
            firstSave={(
              <CardInstallAction
                firstSaveOnly
                connected={connected}
                cardHost={cardHost}
                onEditInWire={() => go('#screen=layout&mode=draw')}
              />
            )}
            find={(
              <>
                <p>Studio sends the open project to the card and checks that both copies match. Check the lights before confirming the new setup.</p>
                <button type="button" className="btn primary" data-testid="setup-verify-action" disabled={!exactTransport}
                  onClick={() => go('#screen=card&section=setup&task=install-project&next=patterns')}>Save and open Patterns</button>
              </>
            )}
          />
        ) : null}
      </div>
    );
  };

  // A saved match is a project choice. There is no setup step to act on.
  // Keep active light checks, installation and recovery in control of their own UI.
  const offerSavedProject = savedMatchLoadOffer && !sceneDraftReview
    && (!installedHome || (installedProjectOpen && !autoPickupKey && !rememberedInstalled))
    && !startOwnsPrimary && setupTask !== 'install-project' && !testing && !wiringTestActive
    && !hasResumableCommissioning(commissioningFlow)
    && (journey.taskId === 'load-matching-project' || journey.setupComplete);
  // A previous save can match the installed version while the open project
  // has newer edits. Keep playback and comparison available without asking
  // the worker to reload the old version first.
  const savedCopyInReview = offerSavedProject && installedHome && session.draft.relationship !== 'matches';
  const chooseSavedProject = offerSavedProject && !savedCopyInReview;
  const loadSavedProject = () => loadResolvedProject(resolution.resolved, { showPatterns: true });
  // On an installed card the review already has the change summary, the
  // replacement warning when needed, and a save control. Keep that control
  // mounted while the save runs. The setup ladder still owns first installs,
  // unfinished light checks, and an explicit save-and-open request.
  const reviewingInstall = setupTask === 'install-project' && !installIntentOpen && installDoor
    && session.capabilities.installedControl && journey.currentPhaseId === 'verify'
    && !testing && !wiringTestActive && !hasResumableCommissioning(commissioningFlow);
  // A known edit (for example a refused count save) already has a comparison.
  // Do not also ask the worker to import or replace the same project.
  const knownEdit = cardSavePending && installedProjectOpen && exactTransport && !provisionalSetup
    && !openingInstalled && !offerSavedProject;
  const showSetupPhases = !startOwnsPrimary && !installedHome && !sceneDraftReview && !chooseSavedProject && !reviewingInstall;
  const saveDeadline = showSetupPhases ? checkUntil : 0;
  // A silent card might not cause another render. Always give the
  // reconnect action back when automatic verification times out.
  const [, refreshDeadline] = useState(0);
  useEffect(() => {
    if (!saveDeadline) return;
    const timer = setTimeout(() => refreshDeadline(n => n + 1), Math.max(0, saveDeadline - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [saveDeadline]);
  const setupPhases = showVerifyOnly
    ? journey.phases.filter(phase => phase.id === 'verify').map(phase => ({ ...phase, status: 'current' }))
    : missingPhases(journey);
  const lightsStillOpen = !installedHome && setupPhases.some(phase => phase.id === 'lights');
  const lightsSetupPhase = exactTransport && showSetupPhases && lightsStillOpen ? journey.currentPhaseId : null;
  const lastSeenOutputs = (rememberedInstalled ? displaySession.installation.outputs || [] : [])
    .filter(output => Number(output.pixels ?? output.pixelCount ?? output.count) > 0);
  const recordedOutputs = evidence.outputs.filter(output => !isUncountedHeadroomCount(output.pixelCount));
  const offlineOutputs = lastSeenOutputs.length ? lastSeenOutputs : recordedOutputs;
  const offlineReview = !exactTransport && offlineOutputs.length > 0;
  const offlineReviewTitle = lastSeenOutputs.length ? 'Last seen lights' : 'Recorded lights';
  const lightsActionLabel = offlineReview ? (lastSeenOutputs.length ? 'Review last seen lights' : 'Review recorded lights')
    : !exactTransport ? (startOwnsPrimary ? 'Open card setup' : 'Open connection options')
    : lightsSetupPhase === 'lights' ? 'Open light setup'
    : lightsSetupPhase ? 'Continue setup'
    : lightsStillOpen ? 'Open light discovery'
    : 'Open light review';
  const openLightsDoor = () => {
    if (!exactTransport && !offlineReview) {
      const openConnection = startOwnsPrimary ? onOpenInstallerConnection : onOpenConnectionCenter;
      openConnection?.();
      return;
    }
    if (lightsPhaseRef.current) {
      const phase = lightsPhaseRef.current;
      const control = [...phase.querySelectorAll('button:enabled, input:enabled, a[href]')]
        .find(element => element.getClientRects().length > 0);
      (control || phase).focus();
      return;
    }
    if (exactTransport && lightsStillOpen) {
      findLights();
      return;
    }
    if (lightsReviewRef.current) lightsReviewRef.current.focus();
    else setReviewLights(true);
  };

  // Still to do, as a strip inside Status: only the unmet gates, the current
  // one carrying its action. Empty (not rendered) once setup is complete.
  // Artwork placement never appears: it gates nothing (setupJourney.js).
  const renderTodoStrip = () => {
    if (!showSetupPhases) return null;

        let missing = setupPhases;
        // An install in flight (`next=patterns` in the URL) keeps the verify
        // row mounted whatever the journey says mid-push: the install control
        // lives in that row and auto-starts on mount, so a row that unmounted
        // and came back while the card was staging a candidate would post a
        // second one (layout-send-to-card.spec.ts counts exactly one).
        if (installIntentOpen && !missing.some(phase => phase.id === 'verify')) {
          missing = [...missing, ...journey.phases.filter(phase => phase.id === 'verify')];
        }
        if (missing.length === 0) return null;
        return (
          <section className="lw-mod-todo" aria-label="Still to do" data-testid="setup-todo">
            <div className="lw-mod-head lw-todo-head" aria-hidden="true"><span className="t">Still to do</span></div>
            <ol className="lw-setup-phase-list">
              {missing.map(phase => {
                // `next=patterns` in the URL is an install in flight: the
                // verify row owns the page while it lasts, whatever the
                // journey's own current phase says.
                const current = phase.id === shownPhase || (installIntentOpen && phase.id === 'verify');
                return (
                  <li
                    key={phase.id}
                    ref={phase.id === lightsSetupPhase ? lightsPhaseRef : null}
                    className={`lw-setup-phase is-${phase.status}${current ? ' is-active' : ''}`}
                    data-testid={`setup-phase-${phase.id}`}
                    data-phase-id={phase.id}
                    data-status={phase.status}
                    aria-current={current ? 'step' : undefined}
                    tabIndex={-1}
                  >
                    <span className="lw-setup-phase-marker" aria-hidden="true">{SETUP_CHAIN_IDS.indexOf(phase.id) + 1}</span>
                    <div className="lw-setup-phase-body">
                      <h2>{current && saveDeadline ? 'Checking the save'
                        : current && phase.id === 'connect' && onVerifyFirmware ? 'Check running firmware' : phase.title}</h2>
                      {!current && <p className="lw-sr">{phase.detail}</p>}
                      {current && renderActiveTask(phase)}
                      {phase.id === 'verify' && (
                        <div hidden={!current} data-testid="setup-install-slot">{installAction}</div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
  };

  // During a switch the link can already be Spirit while the draft is
  // still Tree. Keep ongoing actions mounted, but don't advertise a save
  // or replacement until the selected project (or rollback) has settled.
  const panel = (
    // The wrapper exists so the journey's verdict is readable from ONE element
    // (the same two attributes the working-screen chip carries). It used to be
    // `display: contents` to avoid inserting a box — but a box is exactly what
    // was missing: the setup column cap lands on `.lw-setup-body > *`, which
    // was this wrapper, and a box-less element passes no width to its children.
    // Identity row and phase ladder therefore spanned the whole window while
    // every other Studio screen sat in 720px. It is now the column.
    <div
      key="journey"
      className="lw-setup-journey"
      hidden={switchingCard}
      data-testid="setup-journey"
      data-journey-task={journey.taskId}
      data-journey-complete={journey.setupComplete ? 'true' : 'false'}
    >
      {/* The lede used to explain the ladder here ("Connect to the card, then
          Studio resumes whatever is still unfinished…"). Phase 1 is that
          sentence, with the button attached. Explaining a step directly above
          the step is the same repetition this screen was compressed to end. */}
      {/* Status: one module for where this card is and what happens next.
          The connection state is the chip beside the heading (portalled into
          the header), the card's name is the heading, so this module holds
          only what neither says: the project (renamed in place), the lights,
          the one primary, how the draft relates to the card, and the unmet
          setup gates as a strip. The old "On the card" block, the Card cell
          and the Review checks button said these things a second time. */}
      {(() => {
        const cardReady = matchesOpenProject && !provisionalSetup && exactTransport && !wiringTestActive && !installIntentOpen;
        const installedText = knownEdit ? '' : installRelationship(session, resolution, installationMatch, currentProject?.id, provisionalSetup, identityLifecycle.exactProject);
        const returnsToLayout = journey.setupComplete && new URLSearchParams(returnDestination.hash.slice(1)).get('screen') === 'layout';
        const reviewedOutputs = reviewCardOutputs(session, setupTask);
        const showCardLights = installedHome || reviewedOutputs !== null;
        const shownOutputs = offlineReview ? offlineOutputs : installedHome ? displaySession.installation.outputs || [] : reviewedOutputs;
        const shownEvidence = shownOutputs ? {
          outputs: shownOutputs,
          count: shownOutputs.reduce((sum, output) => sum + Number(output.pixels ?? output.pixelCount ?? output.count ?? 0), 0),
        } : evidence;
        const pins = shownEvidence.outputs.map(output => output.pin).filter(pin => pin !== undefined && pin !== null && pin !== '');
        const led = currentProject?.devices?.standaloneController?.led || {};
        const colorConfirmed = readCardCommissioningVerification({ standaloneController: currentProject?.devices?.standaloneController }).colorConfirmed;
        const strips = Array.isArray(currentProject?.layout?.strips) ? currentProject.layout.strips : [];
        const drawn = currentProject?.layout?.starterPending === false && strips.length > 0;
        const lightsSource = offlineReview && !lastSeenOutputs.length ? 'Recorded · ' : rememberedInstalled ? 'Last seen: ' : '';
        const lightsValue = shownEvidence.count > 0
          ? `${lightsSource}${shownEvidence.count} on ${pins.length ? pins.map(formatGpio).join(', ') : `${shownEvidence.outputs.length} output${shownEvidence.outputs.length === 1 ? '' : 's'}`}`
          : showCardLights ? 'Not reported by card' : 'Not counted yet';
        const lightsHint = showCardLights ? rememberedInstalled ? 'Last seen configuration · reconnecting' : 'Configured on the card · physical checks kept separately' : evidence.count > 0
          ? `${colorConfirmed ? `${led.colorOrder} confirmed` : 'Color order not confirmed'} · ${drawn ? `${strips.length} strip${strips.length === 1 ? '' : 's'} drawn` : 'not drawn'}`
          : null;
        const openFirmware = () => go('#screen=card&section=install');
        const playbackText = rememberedInstalled ? 'Last seen installation · waiting for fresh card state'
          : session.playback.state === 'playing' ? `Playing: ${session.playback.patternId || 'the timeline'}`
            : session.playback.state === 'paused' ? 'Timeline paused'
              : session.playback.state === 'externally-driven' ? 'Playing from an external source'
                : null;
        const connectChip = pairingInDialog ? (
          <span className="lw-setup-chip is-static" data-testid="setup-identity-card-found">
            <i className="lw-chip-dot" aria-hidden="true" /><span className="lw-sr">Connection </span>Card found
          </span>
        ) : (
          <button type="button" className={`lw-setup-chip lw-setup-identity-door${exactTransport ? ' is-live' : ''}`} data-testid="setup-identity-connection" onClick={() => onOpenConnectionCenter?.()}>
            <i className={`lw-chip-dot${exactTransport ? ' is-live' : ''}`} aria-hidden="true" />
            <span className="lw-sr">Connection </span><strong>{identityStatus}</strong>
          </button>
        );
        // Setting up a card is a quiet text action in the Status head, not a
        // banner. It stays on a finished card too: tests/first-action-walk and
        // first-find-wiring-journey rely on it to pair a different card.
        const boardConnect = !startOwnsPrimary && !installIntentOpen && !chooseSavedProject && onOpenInstallerConnection;
        const showLights = shownEvidence.count > 0 || showCardLights || provisionalSetup;
        // A rename edits the project in Studio. A shared id does not mean
        // the name on the card has changed, even after an online save.
        const cardOnly = installedHome && (!installedProjectOpen || rememberedInstalled);
        // The card title may arrive after the controls below become usable.
        // Keep its line in place. Equal titles alone do not prove a match.
        const separateTitle = installedHome && !cardOnly;
        const cardTitle = displaySession.installation.name;
        const studioCount = studioTypedLedCount(currentProject);
        const cardCount = displaySession.installation.pixels;
        const body = (
          <>
            <div className="lw-status-grid">
              <section className="lw-setup-identity lw-project-status" data-testid="setup-identity-row" aria-label="Current project and lights" aria-live="polite">
                <div className="lw-identity-project">
                  <span>{cardOnly ? rememberedInstalled ? 'Last on card' : 'On the card' : 'In Studio'}</span>
                  {/* An installed card whose project is the one open here renames in
                      place (simpler-journeys C7); the name reaches the card with
                      Save to card like any other edit. A different open project
                      keeps the card's name read-only, since renaming would rename
                      the draft, not what the card holds. */}
                  {cardOnly ? <strong>{cardTitle}</strong> : nameDraft !== null ? (
                    <input
                      className="lw-identity-rename"
                      data-testid="setup-project-name-input"
                      aria-label="Project name"
                      value={nameDraft}
                      autoFocus
                      onFocus={event => event.target.select()}
                      onChange={event => setNameDraft(event.target.value)}
                      onBlur={commitRename}
                      onKeyDown={event => {
                        if (event.key === 'Enter') { event.preventDefault(); commitRename(); }
                        else if (event.key === 'Escape') { event.preventDefault(); cancelRename(); }
                      }}
                    />
                  ) : (
                    <button type="button" className="lw-identity-name" data-testid="setup-project-name-edit" title="Rename project" onClick={startRename} disabled={!onRenameProject}>
                      <strong>{openProjectName}</strong><em>Rename</em>
                    </button>
                  )}
                  {(installedHome || installedText) && <small className={installedHome ? 'lw-sr' : undefined} aria-hidden={separateTitle || undefined} data-testid="setup-identity-installed">{installedHome ? 'Installed project' : installedText}</small>}
                </div>
                {separateTitle && (
                  <div data-testid="setup-card-project-title"><span>On the card</span><strong>{cardTitle}</strong></div>
                )}
                {showLights && <button type="button" className="lw-setup-identity-door" data-testid="setup-identity-lights" onClick={openLightsDoor} title={lightsHint || lightsActionLabel}>
                  <span>Lights</span>
                  <strong>{lightsValue}</strong>
                  {lightsHint && <small className="lw-sr">{lightsHint}</small>}
                  <em>{lightsActionLabel}</em>
                </button>}
              </section>
              {installedHome && (
                <div className="lw-status-control">
                  <button
                    type="button"
                    className={cardSavePending || journey.blackout ? 'btn' : 'btn primary'}
                    data-testid="installed-control-open"
                    title="The project open in Studio stays as it is."
                    disabled={!session.capabilities.installedControl}
                    onClick={() => cardActions?.openInstalledCardControl?.()}
                  >
                    Control installed project
                  </button>
                  {playbackText && !(layoutWait && session.playback.source === 'external') && <small>{playbackText}</small>}
                </div>
              )}
              {/* No Patterns/Layout doors on a blank card: until the lights are
                  counted there is nothing to preview and nothing to place, and
                  Still to do owns the page. The install control decides for
                  itself whether it has anything to show (CardInstallAction);
                  an empty door slot collapses (CSS :empty). */}
              <div className="lw-setup-doors" data-testid={cardReady ? 'setup-card-ready' : 'setup-doors'} aria-label="Card doors">
                {/* The last read opens Patterns itself. A second way in here
                    could unmount that check before it has verified the save. */}
                {!finishingTest && !installedHome && !artworkReadOnly && (journey.setupComplete || evidence.count > 0) && (<>
                {/* One primary per page: Open Patterns is it only on a finished,
                    lit card. Before install it is a preview door (the card
                    plays a pattern it will not keep), and while the card is
                    dark the lights-off notice's Recover lights owns the page. */}
                <button
                  type="button"
                  className={journey.setupComplete && !journey.blackout && !knownEdit ? 'btn primary' : 'btn'}
                  data-testid="setup-open-patterns"
                  disabled={!exactTransport}
                  onClick={openPatterns}
                >
                  {journey.setupComplete ? returnDestination.label : 'Patterns'}
                  {!journey.setupComplete && <small className="lw-door-tag">preview</small>}
                </button>
                {!returnsToLayout && <button type="button" className="lw-icon-btn" data-testid="setup-open-layout" aria-label="Open Layout" title="Open Layout" onClick={() => go('#screen=layout&mode=draw')}><IconLayout /></button>}
                </>)}
                {!installedHome && (sceneDraftReview ? <div>
                  <p data-testid="card-save-summary">Studio checks this card before saving your scene and its playback together. This can change what the lights play.</p>
                  <button type="button" className="btn primary" disabled={draftSave.pending} onClick={saveReviewedSceneDraft}>Save to card</button>
                  {draftSave.message && <p role="status">{draftSave.message}</p>}
                </div> : installDoor)}
              </div>
            </div>
            {installedHome && !openingInstalled && (displaySession.differenceCopy || session.draft.relationship !== 'matches') && (
              // One line: how the draft relates to the card, with the two ways
              // to settle it as inline links. The recoverable copy may lack the
              // original artwork; that caveat is the link's tooltip.
              <div className="lw-status-diff">
                {rememberedInstalled ? <span>Reconnecting to confirm what’s on the card.</span> : displaySession.differenceCopy && (
                  <span data-testid="card-draft-difference" className={displaySession.layoutNotice ? 'is-warn' : undefined}>
                    {displaySession.draft.relationship === 'differs' && displaySession.draft.changedDomains.includes('wiring')
                      ? studioCount && cardCount
                        ? `Light count · ${studioCount} in Studio · ${cardCount} on the card`
                        : `“${projectDisplayName}” in Studio has a different light count from this card.`
                      : <>{cardOnly && session.draft.relationship !== 'matches' && <strong>{projectDisplayName} · </strong>}{displaySession.differenceCopy}</>}
                  </span>
                )}
                {session.draft.relationship !== 'matches' && <span className="lw-status-links">
                  {session.draft.relationship !== 'none' && <button type="button" className="lw-link" data-testid="installed-draft-review" onClick={() => go('#screen=card&section=setup&task=install-project')}>Review before saving to card</button>}
                  {savedCopyInReview ? (
                    <button type="button" className="lw-link" data-testid="setup-load-matched" disabled={!exactTransport} onClick={byOwner(loadSavedProject)}>
                      {openCopyLabel}
                    </button>
                  ) : (
                    <button type="button" className="lw-link" data-testid="installed-project-open" title={`Studio opens a matching saved copy if available. ${cardCopyWarning}`} disabled={!session.capabilities.installedControl} onClick={byOwner(openInstalledProject)}>Open installed project</button>
                  )}
                </span>}
              </div>
            )}
          </>
        );
        return (
          <section className="lw-mod lw-mod-status" aria-label="Card status">
            {chipHost && createPortal(connectChip, chipHost)}
            <div className="lw-mod-head">
              <span className={`lw-led${exactTransport ? ' is-live' : ''}`} aria-hidden="true" />
              <span className="t">{startActions ? 'Card and project' : 'Status'}</span>
              {firmwareBannerCopy && (
                <button
                  type="button"
                  className={`lw-status-update${firmwareBannerCopy.required ? ' is-required' : ''}`}
                  data-testid="setup-optional-firmware"
                  onClick={openFirmware}
                >
                  {firmwareBannerCopy.link}
                </button>
              )}
              {boardConnect && !openingInstalled && (
                <button type="button" className="lw-link" data-testid="board-setup-connect" onClick={onOpenInstallerConnection}>{exactTransport ? 'Card connection options' : 'Set up this card'}</button>
              )}
              {openingInstalled && <span role="status" data-testid="installed-project-opening">Opening the project on this card…</span>}
              <span className={installedHome || guideShowsProgress ? 'm lw-sr' : 'm'} aria-hidden={installedHome || guideShowsProgress || undefined} data-testid="setup-progress">
                {chooseSavedProject ? 'Saved project found' : installedHome ? 'Installed project' : journey.setupComplete && !finishingTest && !firstSaveOpen
                  ? 'Setup complete'
                  : `Step ${Math.max(1, SETUP_CHAIN_IDS.indexOf(shownPhase) + 1)} of ${SETUP_CHAIN_IDS.length}`}
              </span>
            </div>
            {startActions}
            {layoutWait && <p role="status" data-testid="card-layout-waiting">{layoutWait}</p>}
            {!openingInstalled && !offerSavedProject && <CardProjectLinkRow layoutWaiting={Boolean(layoutWait)} onChangesPending={setCardSavePending} reviewingSave={Boolean(installAction || reviewingInstall || sceneDraftReview)} />}
            <CheckForNewVersion />
            {chooseSavedProject ? (
              <div className="lw-saved-choice">
                <p>{resolution.resolved.source === 'cloud' ? 'The online copy' : 'The copy saved in this browser'} matches this card. Studio saves your open project before opening the copy in Patterns. The lights stay as they are.</p>
                <button type="button" className={journey.blackout ? 'btn' : 'btn primary'} data-testid="setup-load-matched" disabled={!exactTransport} onClick={byOwner(loadSavedProject)}>
                  Open {resolution.resolved.project?.name || 'matching project'}
                </button>
                <button type="button" className="lw-link" onClick={() => go('#screen=layout&mode=draw')}>Keep editing in Studio</button>
              </div>
            ) : installedHome
              ? <section className="lw-status-body" data-testid="card-installed-home" aria-label="Installed project">{body}</section>
              : <div className="lw-status-body">{body}</div>}
            {connectedChoice && <FoundCard key={connectedChoice.id} card={connectedChoice} find={find} onUpdate={() => go('#screen=card&section=install')} />}
            {!connectedChoice && find.connected && !installIntentOpen && !setupTask && (
              <div className="find-card is-connected" ref={findAnotherRow} data-testid={find.elsewhere ? 'design-card-elsewhere' : 'find-another-card'}>
                {find.elsewhere && <p>{projectDisplayName} plays on another card.</p>}
                <FindCardPanel find={find} label={find.elsewhere ? `Switch to ${projectDisplayName}’s card` : 'Find another card'}
                  settingsHasNewCardLink={settingsHasNewCardLink}
                  onLook={options => findMyCard(find.elsewhere ? options : { ...options, others: true })} onStop={find.stop} stopLabel="Stop" quiet canUseUsb={canUseUsb}
                  onOpenHere={onOpenLocalHandoff} onOptions={() => onOpenConnectionCenter?.()} />
              </div>
            )}
            {renderTodoStrip()}
            <AddCardToPlace />
          </section>
        );
      })()}

      {reviewLights && (offlineReview || (exactTransport && !lightsStillOpen)) && (
        <div className="lw-setup-task" data-testid="setup-lights-review">
          {offlineReview && (
            <>
              <h2 tabIndex={-1} ref={lightsReviewRef}>{offlineReviewTitle}</h2>
              <ul className="lw-setup-subprogress">
                {offlineOutputs.map((output, index) => (
                  <li key={`${output.pin}-${index}`}>
                    {output.pin != null ? formatGpio(output.pin) : `Output ${index + 1}`} · {output.pixels ?? output.pixelCount ?? output.count} lights
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            type="button"
            className="btn"
            ref={offlineReview ? null : lightsReviewRef}
            data-testid="setup-lights-action"
            onClick={findLights}
          >
            {offlineReview ? 'Open light checks' : 'Review the connected lights'}
          </button>
        </div>
      )}

      <div className="card-status-area" data-testid="setup-card-status" aria-live="polite">
        {ledCountState.message && (
          <p role="status" data-testid="setup-led-count-status">{ledCountState.message}</p>
        )}
        {adoptionError && (
          <p className="lw-setup-error" role="alert" data-testid="setup-adoption-error">{adoptionError}</p>
        )}
        {/* F27: the automatic adopt-by-default attempt's failure. Quiet by
            design (role="status", no error styling) — the owner did nothing,
            so this is not an alert — but it is on screen, which it never was
            before this fix. */}
        {!adoptionError && adoptionNotice && (
          <p role="status" data-testid="setup-adoption-notice">{adoptionNotice}</p>
        )}
        {/* The temporary bench setup is named by the status row's Project cell
            ("Temporary setup — not installed") and by the still-to-do list;
            a banner saying it a third time was cut with the rest. */}
        {/* The connect phase renders these same two actions when its active
            task IS the unresolved card project, so the banner stands down
            rather than showing a second copy of them. */}
        {/* The previous project reply can outlive its write and reappear
            during the planned restart. Let verification finish first. */}
        {!hardwareActive && !saveDeadline && !knownEdit && !installedHome && !sceneDraftReview && resolution.kind === 'none' && !installationMatch && cardState.read && cardState.status?.projectId && journey.taskId !== 'load-matching-project' && (
          <section className="card-support-panel lw-setup-banner" aria-labelledby="setup-project-choice">
            <h2 id="setup-project-choice">Which project do you want to use?</h2>
            <p>Open a file or a copy from the card in Studio. {cardCopyWarning} {replaceWarning}</p>
            <div className="lw-setup-banner-actions">
              <button type="button" className="btn" data-testid="setup-import-project" onClick={() => importRef.current?.click()}>Open project file…</button>
              <button type="button" className="btn" data-testid="setup-start-from-card" disabled={!exactTransport} onClick={byOwner(startFromCard)}>Open copy from card</button>
              <button type="button" className="btn" data-testid="setup-overwrite-card" onClick={() => go('#screen=card&section=setup&task=install-project&next=patterns&replace=project')}>Save open project to card</button>
            </div>
          </section>
        )}
      </div>

      <input ref={importRef} className="lw-setup-import" type="file" accept={PROJECT_IMPORT_ACCEPT} hidden data-testid="setup-import-input" onChange={onImportFile} />
    </div>
  );
  return <>
    {layoutWaiting && panel}
    {!openingInstalled && firstRunGuide}
    {!layoutWaiting && panel}
    {renderHomePanels?.(openingInstalled || Boolean(layoutWait) || switchingCard, Boolean(saveDeadline))}
  </>;
}
