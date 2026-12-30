import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createBridgeResultChannel, resumeBridgeReturnCode } from '../../lib/bridgeLaunch.js';
import { acquireCardBridgeFromGesture } from '../../lib/cardBridge.js';
import {
  CARD_HOST_STORAGE_KEY,
  CARD_HOST_CHANGED_EVENT,
  isLocalCardHost,
  normalizeCardHost,
  ordinaryCardRecoveryHost,
  readStoredCardHost,
  readStoredCardHostHistory,
  writeStoredCardHost,
} from '../../lib/cardConnection.js';
import { confirmedBoardProfile } from '../../lib/boardLedPins.js';
import { InstallerSetupProgress } from './InstallerSetupProgress.jsx';
import { deriveCardAction } from '../../lib/cardActionAuthority.js';
import { directConnectHeading, directConnectVerdictCopy } from '../../lib/cardLifecycle.js';
import { findAndConnectCard } from '../../lib/cardFind.js';
import { openCardFlow } from '../../lib/cardFlowEntry.js';
import { rememberCardReturnIntent } from '../../lib/cardReturnIntent.js';
import { cardTaskCopy } from '../../lib/cardTaskCopy.js';
import { connectPanelRouteOut, installerNeedsSetup } from '../../lib/connectPanelRouting.js';
import { canReceiveFocus, restoreSetupFocus } from '../../lib/connectPanelFocus.js';
import { cardBuildLabel, cardRequiresExactWrites, readPersistedCardIdentity, setupNetworkLabelForCardId } from '../../lib/cardIdentity.js';
import { connectCardLink, getCardLinkState } from '../../lib/cardLink.js';
import { currentCardSwitch } from '../../lib/cardSwitch.js';
import { pairDiscoveredCard } from '../../lib/cardPairing.js';
import { getActiveCardTransportAuthority } from '../../lib/cardTransport.js';
import { classifyFooterFirmwareStatus } from '../../lib/footerFirmwareStatus.js';
import { commissioningReconnectHost, readCardCommissioning } from '../../lib/cardCommissioningFlow.js';
import {
  SECURE_INSTALLER_URL,
  currentPlatformCapabilities,
} from '../../lib/platformCapabilities.js';
import { getActiveUsbInspection, releaseActiveUsbInspection, requestGrantedInspection } from '../../lib/usbInspection.js';
import { findPairedCardUsbAddress } from '../../lib/cardUsbReconnect.js';
import { usbWifiErrorMessage } from '../../lib/usbWifiProvisioning.js';
import { helloUsbCard, usbHelloProblem } from '../../lib/usbCardHello.js';
import { selectEspSerialPort, USB_SOCKET_HINT } from '../../lib/serialPortSelection.js';
import { CHANGE_WIFI_OVER_USB_LABEL, canReuseUsbHello, captureUsbSelection, connectHelloCardOverWifi, describeUsbHello, otherUsbCardChoice, startupUsbCardChoice, switchToUsbCard } from '../../lib/usbCardHelloFollowUp.js';
import { holdUsbWifiChange, offersWifiChangeOverUsb, usbUnavailableNote, usbWifiChangeHint } from '../../lib/usbWifiChangeEntry.js';
import { BridgeResumePanel } from './BridgeResumePanel.jsx';
import { ConnectedBoardSetup } from './ConnectedBoardSetup.jsx';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import { CardPicker } from './CardPicker.jsx';
import { OtherUsbCard } from './OtherUsbCard.jsx';
import { WipedCardNote } from './WipedCardNote.jsx';
import { WipedCardDoors } from './WipedCardDoors.jsx';

function goToInstall() {
  window.location.hash = 'screen=flash&mode=install';
}

const SETUP_HOST = '192.168.4.1';
const exactCardId = /^lw-[a-f\d]{12}$/;

export function CardConnectionCenter({
  open,
  startupUsbChoice,
  clearStartupUsbChoice,
  // Why the panel was opened, when a resolver asked for it (openCardFlow's
  // connect-panel event detail). 'setup-network' pre-selects the working-card
  // flow with setup-network evidence, so the owner lands directly on the
  // "join the card's setup network" steps instead of the triage choices.
  connectIntent = '',
  usbProblem = '',
  selectedPort,
  link,
  lifecycle = null,
  studioDraft,
  onClose,
  onOpenSetup,
  onOpenBoardManager,
  onSetUpLights,
  onConnectCard = connectCardLink,
  onOpenLocalHandoff,
  onLaunchBridge,
  bridgeResult,
  onClearBridgeResult,
  recoverLights,
  firmwareStatus,
  firmwareRelease,
  onOpenFirmwareUpdate,
  setupEvidence = {},
}) {
  const panelRef = useRef(null);
  const restoreFocusRef = useRef(null);
  const shouldRestoreFocusRef = useRef(false);
  const focusedControlRef = useRef(null);
  const waitingForActionFocus = useRef(false);
  const [intent, setIntent] = useState('');
  const [failure, setFailure] = useState('');
  const [host, setHost] = useState(readStoredCardHost);
  const [bridgeLaunchState, setBridgeLaunchState] = useState('idle');
  const [bridgeReturnCode, setBridgeReturnCode] = useState('');
  const [takeoverHost, setTakeoverHost] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [directAttempt, setDirectAttempt] = useState(null);
  const [reviewCardId, setReviewCardId] = useState('');
  const [directSearch, setDirectSearch] = useState(null);
  const directBusy = Boolean(directSearch);
  const [connectProgress, setConnectProgress] = useState('');
  const connectRun = useRef(null);
  const [detailsMode, setDetailsMode] = useState('');
  const hostField = useRef(null);
  const returnToIdEntry = useRef(false);
  const findingAddress = detailsMode === 'find';
  const [usbInspection, setUsbInspection] = useState(null);
  const [usbReleaseState, setUsbReleaseState] = useState('idle');
  const [usbLocateBusy, setUsbLocateBusy] = useState(false);
  const [usbLocatedHost, setUsbLocatedHost] = useState('');
  const [offerPortChoice, setOfferPortChoice] = useState(false);
  const [otherUsbCard, setOtherUsbCard] = useState(null);
  const [usbHelloNote, setUsbHelloNote] = useState('');
  const [usbEmptyCardId, setUsbEmptyCardId] = useState('');
  // The card the last USB hello identified, with its port, for the quiet
  // "Change Wi-Fi over USB" entry. Only a hello that says usbWifiChange keeps it.
  const [usbHelloHeld, setUsbHelloHeld] = useState(null);
  const capabilities = useMemo(currentPlatformCapabilities, [open]);
  const rememberedCard = readPersistedCardIdentity();
  const exactPairing = Boolean(rememberedCard?.id && cardRequiresExactWrites(rememberedCard.id));
  const hasKnownCard = Boolean(link.card?.id || link.expectedCard?.id || rememberedCard?.id);
  const usbNoSerialNote = usbUnavailableNote({
    hasSerial: typeof navigator !== 'undefined' && Boolean(navigator.serial), hasKnownCard });
  const hasSetupHost = [host, link.host, setupEvidence.host].includes(SETUP_HOST);
  const setupNetworkRequested = connectIntent === 'setup-network';
  const intro = connectIntent === 'first-card' || connectIntent === 'first-find';
  const installerSetup = connectIntent === 'installer' || intro;
  // The card's real hotspot name is derivable from its card id (same eFuse MAC
  // as the firmware's apSsid()). Nothing here is guaranteed to know the card
  // yet — a blank or unreachable card has no id — so this falls back to a
  // description of the network rather than naming one that may not exist.
  const setupNetworkLabel = setupNetworkLabelForCardId(
    link.card?.id || link.expectedCard?.id || link.discoveredCard?.id || rememberedCard?.id || '',
  );
  const flowEvidence = {
    // Evidence only: a stored setup-host proves the setup network is in play,
    // and a setup-network connect intent means the derived setup journey
    // already diagnosed configure-wifi from the card's own commissioning
    // evidence. Neither carries an SSID because Studio has not observed one —
    // the copy below derives the real name from card identity when it has it.
    setupNetwork: hasSetupHost || setupNetworkRequested
      ? { available: true }
      : setupEvidence.setupNetwork,
    setupMode: setupEvidence.mode,
  };
  // The one action verdict: lifecycle diagnosis + transport routing +
  // lifecycle-owned collapse all live in cardActionAuthority now.
  const verdict = deriveCardAction({
    lifecycle,
    link,
    capabilities,
    intent,
    evidence: {
      rememberedCard,
      discoveredCard: link.discoveredCard,
      firmwareRelease,
      ...flowEvidence,
    },
  });
  const action = { ...verdict, id: verdict.actionId };
  const pairingCardId = action.id === 'pair-local-card' ? link.discoveredCard?.id : '';
  const pairingCardSummary = pairingCardId && (
    <>Card ID <strong>{pairingCardId}</strong>{isLocalCardHost(link.host) && <> · {normalizeCardHost(link.host)}</>}</>
  );
  const showFirmwareUpdate = action.id === 'ready-local-card'
    && firmwareStatus?.state === 'update-available';
  const incompatibleFirmware = directAttempt?.reason === 'firmware-incompatible'
    ? directAttempt.observedCard : null;
  const connectedIdentity = directAttempt?.connected ? (directAttempt.card || link.card) : null;
  const directIdentity = incompatibleFirmware || connectedIdentity;
  const directFirmwareStatus = classifyFooterFirmwareStatus(directIdentity, firmwareRelease);
  const showDirectFirmwareUpdate = directAttempt?.connected
    && directFirmwareStatus.state === 'update-available';
  const safeControlsReady = lifecycle?.safeControlAccess === 'ready';

  useEffect(() => {
    if (!open) return undefined;
    restoreFocusRef.current = document.activeElement;
    shouldRestoreFocusRef.current = false;
    setFailure('');
    // A setup-network open, or a stored setup-AP host, lands directly on the
    // join steps. Asking the owner to describe the LEDs first was a second
    // connect surface on top of "Connect this card".
    setIntent(
      connectIntent === 'setup-network' || normalizeCardHost(readStoredCardHost()) === SETUP_HOST
        ? 'working-card'
        : '',
    );
    setBridgeLaunchState('idle');
    const activeAuthority = getActiveCardTransportAuthority();
    // Card settings can deliberately open the board review for the card
    // already connected. A later pairing must not inherit that request.
    const openingLink = getCardLinkState();
    setReviewCardId(connectIntent === 'installer' && ['connected-direct', 'connected-bridge'].includes(openingLink.state)
      ? openingLink.card?.id || '' : '');
    setDirectAttempt(activeAuthority);
    setDirectSearch(null);
    setPairingBusy(false);
    setConnectProgress('');
    setDetailsMode('');
    setUsbInspection(getActiveUsbInspection());
    setUsbReleaseState('idle');
    setUsbLocateBusy(false);
    setUsbLocatedHost('');
    setOfferPortChoice(false);
    setOtherUsbCard(null);
    setUsbHelloNote('');
    setUsbHelloHeld(null);
    const timer = window.setTimeout(() => panelRef.current?.focus(), 0);
    // The opening dialog owns input until its project has opened or rolled
    // back. Dismissing the picker behind it would abort that same switch.
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !currentCardSwitch()) {
        shouldRestoreFocusRef.current = panelRef.current?.contains(document.activeElement)
          || (document.activeElement === document.body && Boolean(focusedControlRef.current));
        onClose();
      }
    };
    const onPointerDown = (event) => {
      if (!currentCardSwitch() && !panelRef.current?.contains(event.target)) onClose();
    };
    const onFocusIn = event => {
      if (event.target === panelRef.current) return;
      focusedControlRef.current = panelRef.current?.contains(event.target) ? event.target : null;
      waitingForActionFocus.current = false;
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      connectRun.current?.abort();
      connectRun.current = null;
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocusIn);
      focusedControlRef.current = null;
      waitingForActionFocus.current = false;
      if (shouldRestoreFocusRef.current) restoreSetupFocus(restoreFocusRef.current);
    };
  }, [open, connectIntent, onClose]);

  useEffect(() => {
    if (!open || !startupUsbChoice || link.state === 'connecting') return;
    clearStartupUsbChoice(null);
    if (connectIntent || connectRun.current || otherUsbCard || !hasKnownCard || !capabilities.canWebSerialInstall
      || directAttempt || intent || failure || usbHelloNote || offerPortChoice) return;
    const choice = startupUsbCardChoice(startupUsbChoice);
    if (!choice) return;
    setOtherUsbCard(choice);
    setOfferPortChoice(true);
  }, [open, startupUsbChoice, clearStartupUsbChoice, connectIntent, otherUsbCard, hasKnownCard, capabilities.canWebSerialInstall,
    link.state, directAttempt, intent, failure, usbHelloNote, offerPortChoice]);

  useEffect(() => {
    if (!otherUsbCard || usbLocateBusy || !link.card?.id) return;
    setOtherUsbCard(null);
    setOfferPortChoice(false);
  }, [otherUsbCard, usbLocateBusy, link.card?.id]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const previous = focusedControlRef.current;
    if (!open || !panel || !previous) return;
    const active = document.activeElement;
    if (active !== document.body && active !== panel && canReceiveFocus(active)) return;
    if (!waitingForActionFocus.current && canReceiveFocus(previous)) return;
    // The focused Find or Pair control can disappear while its read is in
    // flight. Keep the keyboard in the panel until its replacement is ready.
    const board = panel.querySelector('[data-testid="connect-board-setup"]');
    const next = !directBusy && !pairingBusy && [...(board || panel).querySelectorAll(
      board ? 'button:enabled' : 'button.btn.primary, [data-connection-action]',
    )].find(canReceiveFocus);
    waitingForActionFocus.current = !next;
    if (next) next.focus();
    else if (active !== panel) panel.focus({ preventScroll: true });
  });

  useLayoutEffect(() => {
    if (detailsMode === 'card-id') {
      panelRef.current?.querySelector('#card-picker-address')?.focus();
    } else if (returnToIdEntry.current) {
      returnToIdEntry.current = false;
      panelRef.current?.querySelector('#connect-card-id')?.focus();
    } else if (findingAddress && hostField.current) {
      hostField.current.focus();
      hostField.current.select();
    }
  }, [detailsMode, findingAddress]);

  useEffect(() => {
    if (!bridgeResult) return;
    setBridgeLaunchState('idle');
    window.setTimeout(() => panelRef.current?.focus(), 0);
  }, [bridgeResult]);

  useEffect(() => {
    if (!open) return undefined;
    const syncHost = () => setHost(readStoredCardHost());
    syncHost();
    window.addEventListener(CARD_HOST_CHANGED_EVENT, syncHost);
    return () => window.removeEventListener(CARD_HOST_CHANGED_EVENT, syncHost);
  }, [open]);

  if (!open) return null;

  const closeAndRestore = () => {
    shouldRestoreFocusRef.current = true;
    onClose();
  };

  const openInstall = () => {
    shouldRestoreFocusRef.current = false;
    // Where the owner was working before this panel took the screen — the
    // preserving update's continue button reads this back so a finished
    // update sends them home instead of always to Patterns.
    rememberCardReturnIntent({
      hash: window.location.hash,
      cardId: link.card?.id || link.expectedCard?.id || '',
    });
    onClose();
    goToInstall();
  };

  // The one exit for lifecycle-owned verdicts (connectPanelRouting.js): close
  // this panel and continue on Card Home. 'setup-task' goes through the
  // shell's onOpenSetup so the derived setup journey names the task; the
  // recover destination is pinned, because the journey cannot re-derive it
  // from a link the panel already failed to read.
  const routeOut = connectPanelRouteOut(action.id);
  const followRouteOut = () => {
    shouldRestoreFocusRef.current = false;
    if (routeOut?.destination === 'recover-operation') {
      onClose();
      openCardFlow('recover-operation');
      return;
    }
    onOpenSetup();
  };

  const restartUsbCardForWifi = async () => {
    if (usbReleaseState === 'restarting') return;
    setFailure('');
    setUsbReleaseState('restarting');
    try {
      const result = await releaseActiveUsbInspection();
      if (!result.released) {
        setUsbReleaseState('error');
        return;
      }
      setUsbInspection(null);
      setDirectAttempt(null);
      setUsbReleaseState('restarted');
    } catch {
      setUsbReleaseState('error');
    }
  };

  const locatePairedCardOverUsb = async ({ choose = false } = {}) => {
    if (connectRun.current || !navigator.serial?.requestPort) return;
    const controller = new AbortController();
    const { signal } = controller;
    connectRun.current = controller;
    setFailure('');
    setUsbLocatedHost('');
    setOfferPortChoice(false);
    setOtherUsbCard(null);
    setUsbHelloNote('');
    setUsbHelloHeld(null);
    setUsbLocateBusy(true);
    try {
      const selection = captureUsbSelection();
      const staleChoice = () => {
        if (signal.aborted) return true;
        if (selection.current()) return false;
        setFailure('The selected card changed. Check the connection again.');
        return true;
      };
      const port = choose ? await navigator.serial.requestPort() : await selectEspSerialPort({ signal });
      if (staleChoice()) return;
      // One live hello is enough. A different card is a reason to stop,
      // not to open the same port a second time.
      const testHello = import.meta.env.DEV ? window.__LW_HELLO_USB_CARD_FOR_TEST__ : null;
      const hello = typeof testHello === 'function' ? await testHello({ port }) : await helloUsbCard({ port, requireOpen: true, signal });
      if (staleChoice()) return;
      const saved = selection.paired;
      if (hello && saved?.id && hello.cardId !== saved.id) {
        setOtherUsbCard(otherUsbCardChoice({ selection, port, hello }));
        setOfferPortChoice(true);
        return;
      }
      if (hello) {
        const note = [describeUsbHello(hello, firmwareRelease?.buildNumber)];
        const joined = await connectHelloCardOverWifi(hello, { explicitReconnect: selection.disconnected, signal });
        if (signal.aborted || joined.reason === 'cancelled') return;
        if (offersWifiChangeOverUsb(hello) && canReuseUsbHello(joined)) setUsbHelloHeld({ hello, port });
        if (joined.ok) setHost(joined.host);
        else {
          if (joined.message) note.push(joined.message);
          if (joined.host && joined.reason !== 'wrong-card' && joined.reason !== 'cancelled') setUsbLocatedHost(joined.host);
        }
        setUsbEmptyCardId(hello.hasProject === false ? hello.cardId : '');
        setUsbHelloNote(note.join(' '));
        return;
      }
      const address = await findPairedCardUsbAddress({ port, pairedCard: saved, signal, selectionCurrent: selection.current });
      if (staleChoice()) return;
      setHost(address);
      setUsbLocatedHost(address);
    } catch (error) {
      if (signal.aborted) return;
      setOfferPortChoice(error?.name !== 'NotFoundError' || choose);
      const problem = usbHelloProblem(error?.code);
      if (problem) setFailure(problem);
      else if (error?.name !== 'NotFoundError') setFailure(error?.code === 'identity_mismatch'
        ? 'USB answered with a different card or firmware build. Inspect this exact card over USB to refresh its saved identity.'
        : error?.code && error.code !== 'usb-open-failed' ? usbWifiErrorMessage(error.code)
          : error?.message || 'USB could not read this card’s Wi-Fi address.');
    } finally {
      if (connectRun.current === controller) {
        connectRun.current = null;
        setUsbLocateBusy(false);
      }
    }
  };

  const switchUsbControls = async choice => {
    if (connectRun.current || choice !== otherUsbCard) return;
    const controller = new AbortController();
    connectRun.current = controller;
    setUsbLocateBusy(true);
    setFailure('');
    try {
      const joined = await switchToUsbCard(choice, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (joined.ok) {
        setHost(joined.host);
        setDirectAttempt(joined.authority);
        setOfferPortChoice(false);
      } else setFailure(joined.message || 'Check the cable again to connect.');
    } catch {
      if (!controller.signal.aborted) setFailure('Studio could not verify this card. Check the cable again.');
    } finally {
      if (connectRun.current === controller) {
        connectRun.current = null;
        setOtherUsbCard(null);
        setUsbLocateBusy(false);
      }
    }
  };

  // A deliberate Wi-Fi action can supersede an outstanding native chooser.
  // Its late answer belongs to the cancelled lookup.
  const cancelUsbLookup = () => {
    setOtherUsbCard(null);
    if (!usbLocateBusy) return;
    connectRun.current?.abort();
    connectRun.current = null;
    setUsbLocateBusy(false);
  };

  // Hands the held hello and its port to the flash screen, which already runs
  // the whole flow: scan, choose a network, provision, roll back on failure.
  const changeWifiOverUsb = () => {
    if (!usbHelloHeld || !holdUsbWifiChange(usbHelloHeld)) return;
    onClose?.();
    window.location.hash = 'screen=flash&mode=install';
  };

  const connect = async (rawHost = '', { bridge = false, explicitPage = false, exactHost = bridge, firstWifiSearch = false } = {}) => {
    cancelUsbLookup();
    if (connectRun.current) return;
    setFailure('');
    const activeUsbInspection = getActiveUsbInspection();
    if (activeUsbInspection) {
      setUsbInspection(activeUsbInspection);
      return;
    }
    const controller = new AbortController();
    const setupNetworkRetry = exactHost && rawHost === SETUP_HOST
      ? { cardId: readPersistedCardIdentity()?.id || '' }
      : null;
    connectRun.current = controller;
    setDirectSearch({ controller, firstWifiSearch });
    setDirectAttempt(null);
    try {
      const result = await findAndConnectCard({
        link,
        preferredHost: rawHost,
        exactHost,
        bridgeFirst: bridge,
        explicitPage,
        offerCardId: firstWifiSearch && canSuggestCardId,
        signal: controller.signal,
        onProgress: (progress, retryPage) => {
          if (connectRun.current !== controller || controller.signal.aborted) return;
          setConnectProgress(progress);
          setDirectSearch(search => search?.controller === controller && search.retryPage !== retryPage
            ? { ...search, retryPage } : search);
        },
      });
      if (connectRun.current !== controller || controller.signal.aborted || result.reason === 'cancelled') return;
      if (!result.ok) {
        setDirectAttempt({ ...result, connected: false, setupNetworkRetry });
        if (result.reason === 'firmware-incompatible' && result.observedCard?.id) {
          const version = result.observedCard.firmwareVersion ? ` firmware v${result.observedCard.firmwareVersion}` : ' firmware';
          const build = cardBuildLabel(result.observedCard);
          setFailure(`Your card answered with${version}${build ? ` · ${build}` : ''}. It needs a card update before Studio can use it.`);
        } else {
          setFailure(result.message);
        }
      } else if (result.how === 'found-direct') {
        setDirectAttempt(result.authority);
      }
      return result;
    } finally {
      if (connectRun.current === controller) {
        connectRun.current = null;
        setConnectProgress('');
        setDirectSearch(null);
      }
    }
  };

  const chooseWorkingCard = () => {
    setIntent('working-card');
    // Raw flow probe (lifecycle deliberately absent): the question here is
    // only whether the setup network owns the next step, not the diagnosis.
    const next = deriveCardAction({
      lifecycle: null,
      link,
      capabilities,
      intent: 'working-card',
      evidence: { rememberedCard, ...flowEvidence },
    });
    if (next.route !== 'setup-network') connect('', { firstWifiSearch: firstRunConnect || suggestCardId });
  };

  const retryConnection = fallback => {
    const setupRetry = directAttempt?.setupNetworkRetry;
    if (setupRetry && setupRetry.cardId === (readPersistedCardIdentity()?.id || '')) {
      return connect(SETUP_HOST, { bridge: true });
    }
    return fallback();
  };

  const chooseFactoryBeacon = () => {
    connectRun.current?.abort();
    setIntent('factory-beacon');
    setFailure('');
  };

  const chooseBlankCard = () => {
    connectRun.current?.abort();
    setIntent('blank-card');
    if (capabilities.canWebSerialInstall) {
      if (firstRunConnect && !hasKnownCard) requestGrantedInspection({ selectedPort });
      openInstall();
    }
  };

  const pairDiscoveredBridgeCard = async (targetHost) => {
    const result = await pairDiscoveredCard({ host: targetHost });
    if (!result.ok) throw Object.assign(new Error(result.message), { reason: result.reason });
  };

  const useDiscoveredCard = async () => {
    cancelUsbLookup();
    if (connectRun.current) return;
    const controller = new AbortController();
    connectRun.current = controller;
    setFailure('');
    setPairingBusy(true);
    const result = await pairDiscoveredCard(link, { signal: controller.signal });
    if (connectRun.current !== controller) return;
    connectRun.current = null;
    setPairingBusy(false);
    if (controller.signal.aborted) return;
    setTakeoverHost(result.ok ? '' : result.takeoverHost);
    setFailure(result.ok ? '' : result.message);
    // Pairing leaves this panel open when the exact card still needs a board.
    const pairedCardId = link.discoveredCard?.id || link.card?.id || '';
    if (result.ok && result.directCard) {
      setDirectAttempt({ connected: true, card: result.directCard, host: link.host });
      return;
    }
    if (result.ok && (!onOpenBoardManager || !exactCardId.test(pairedCardId)
      || (!installerSetup && confirmedBoardProfile(pairedCardId)))) {
      closeAndRestore();
    }
  };

  const takeOverConnection = async () => {
    if (!takeoverHost || pairingBusy) return;
    setPairingBusy(true);
    setFailure('');
    try {
      // Acquisition must begin synchronously inside this click so the browser
      // permits the named card-page window to be reclaimed. Discovery is
      // read-only; the explicit pair/re-pair below still performs an uncached
      // status verification before persisting card identity.
      const attempt = acquireCardBridgeFromGesture(takeoverHost, {
        timeoutMs: 15000,
        acceptDiscovered: true,
      });
      await attempt.ready;
      await pairDiscoveredBridgeCard(takeoverHost);
      setTakeoverHost('');
      setFailure('');
    } catch (error) {
      setFailure(error?.message || 'Studio could not take over this card connection.');
    } finally {
      setPairingBusy(false);
    }
  };

  const submitHost = async (event) => {
    event.preventDefault();
    const normalizedHost = normalizeCardHost(host);
    if (!isLocalCardHost(normalizedHost) || (findingAddress && !host.trim())) {
      setFailure('Enter a valid local Lightweaver hostname.');
      return;
    }
    if (findingAddress) {
      // Searching must not remember an unverified address or pair a new card.
      // Only the explicit connection action can accept the ID that replies.
      const result = await connect(normalizedHost, { exactHost: true });
      if (result?.ok) setDetailsMode('');
      return;
    }
    connectRun.current?.abort();
    setHost(writeStoredCardHost(normalizedHost));
    setFailure('');
  };

  const launchBridge = async (operation) => {
    if (bridgeLaunchState === 'opening' || bridgeLaunchState === 'waiting-for-bridge' || bridgeLaunchState === 'return-pending') return;
    onClearBridgeResult?.();
    setFailure('');
    setBridgeLaunchState('opening');
    try {
      await onLaunchBridge?.(operation);
      setBridgeLaunchState('waiting-for-bridge');
    } catch (error) {
      setBridgeLaunchState('idle');
      setFailure(error?.reason === 'commissioning-save-failed'
        ? error.message
        : 'Studio could not save the project and open Bridge. Save the project, then try again.');
    }
  };

  const resumeReturnCode = async (event) => {
    event.preventDefault();
    setFailure('');
    setBridgeLaunchState('return-pending');
    const channel = createBridgeResultChannel();
    try {
      await resumeBridgeReturnCode(bridgeReturnCode, { publish: result => channel.publish(result) });
      setBridgeReturnCode('');
    } catch {
      setBridgeLaunchState('waiting-for-bridge');
      setFailure('That return code is invalid, expired, already used, or belongs to another browser profile. Copy the current code from Bridge and try again in the original Studio tab.');
    } finally { channel.close(); }
  };

  // Safe recovery no longer launches Bridge from this panel (it routes out to
  // Card Home's recover task), so the panel's own launches are always the
  // install operation. Bridge recovery retries still ride BridgeResumePanel.
  const bridgeOperation = 'install-current-release';
  const bridgeBusy = ['opening', 'waiting-for-bridge', 'return-pending'].includes(bridgeLaunchState);
  const effectiveActionId = action.id;
  const bridgeLifecycleState = bridgeLaunchState === 'idle' && action.id === 'install-native-bridge'
    ? 'installer-unavailable' : bridgeLaunchState;
  const showManualReturn = !capabilities.canWebSerialInstall
    && ['launch-native-bridge', 'install-native-bridge', 'needs-card-update'].includes(action.id);

  // The first-run "Connect this card" panel can only stand in for the GENERIC
  // "nothing has answered yet" verdict. `recoverable-failure` is that verdict —
  // including the `card-unreachable` a background probe of the default host
  // produces on a genuinely fresh load, which is still a first run. Every other
  // verdict is a specific diagnosis that carries its own explanation and its
  // own escape hatch, and must not be replaced by a generic connect prompt.
  const genericFirstRunVerdict = action.id === 'recoverable-failure';

  const firstRunConnect = !intent
    // A blind probe of the default local name may already be `connecting` when
    // a fresh owner presses the setup button. With no remembered, expected, or
    // discovered identity that probe is not evidence of a card and must not
    // replace the USB-first setup door with an indefinite Connecting screen.
    // Reconnecting/revalidating remain excluded because those states do carry
    // prior exact-card evidence.
    && (link.state === 'disconnected'
      || (link.state === 'connecting' && link.transport !== 'bridge'))
    // The same failure one step later: a link carrying a specific DIAGNOSIS
    // fell through to the first-run panel, which replaced the verdict AND its
    // escape hatch with a generic "Connect this card". An owner whose card was
    // left mid-write saw no route to safe recovery — only the retry that
    // needs-safe-recovery exists to prevent. firmwareNoteQuestion below was
    // this same patch applied to three action ids; this covers every verdict.
    && genericFirstRunVerdict
    && !rememberedCard?.id
    && !link.expectedCard?.id
    && !link.discoveredCard?.id
    && !hasSetupHost
    && !setupNetworkRequested
    && !directAttempt
    && !directBusy;
  const setupSteps = action.id === 'recoverable-failure' && action.route === 'setup-network';
  const conciseWorkingCardSetup = setupSteps && intent === 'working-card';
  const stableRecoveryHost = ordinaryCardRecoveryHost(link.host || host, rememberedCard);
  const ordinaryRetry = action.id === 'recoverable-failure' && action.route === 'local-card-recovery';
  const explicitReconnect = action.route === 'reconnect-disconnected-card';
  const hasRememberedAddress = Boolean(
    rememberedCard?.hostname
    || rememberedCard?.address
    || (typeof window !== 'undefined' && window.localStorage.getItem(CARD_HOST_STORAGE_KEY)),
  );
  const setupRecovery = ordinaryRetry
    && (normalizeCardHost(link.host || host) === SETUP_HOST
      || (rememberedCard?.id && !hasRememberedAddress));
  const showSetupSteps = setupSteps || setupRecovery;
  // After a failed direct connect, keep THIS panel as the one recovery
  // surface (retry, local Studio, card page, then AP / USB). Showing the
  // action-body verdict at the same time repeated "look for the card" with
  // a second set of buttons. Picking AP or USB sets intent and hands off
  // to the action body for those dedicated steps.
  const failedDirectRecovery = Boolean(directAttempt)
    && directAttempt.connected === false
    && !intent
    && !directBusy;
  const sameWifiFailure = Boolean(directAttempt)
    && directAttempt.connected === false
    && intent === 'working-card'
    && !directBusy;
  const guestWifiSearch = intent === 'working-card'
    && !hasKnownCard && !hasRememberedAddress && !link.discoveredCard?.id
    && !link.handoffCorrelation && !hasSetupHost && !setupNetworkRequested;
  const canEnterAddressEarly = directSearch?.firstWifiSearch && guestWifiSearch;
  // Stopping a search to type the address is not a connection failure.
  const enteringAddress = guestWifiSearch && findingAddress && !directAttempt && genericFirstRunVerdict;
  const enterKnownAddress = mode => {
    if (mode === 'card-id' && getActiveUsbInspection()) return;
    if (canEnterAddressEarly) {
      // Only interrupt the blind lookup that offered this button. A later
      // exact probe, USB operation or pairing owns its own controller.
      if (connectRun.current !== directSearch.controller) return;
      connectRun.current = null;
      directSearch.controller.abort();
      setDirectSearch(null);
      setConnectProgress('');
      setHost('');
      if (mode === 'card-id') setIntent('');
    } else if (connectRun.current) return;
    setDetailsMode(mode);
    if (mode === 'find' && findingAddress) hostField.current?.focus();
  };
  // A successful id match is not "Card verified" when the next question is
  // the remembered firmware note (ui-repair B1). The direct-success panel
  // was hiding Keep the new firmware / Use this card.
  const firmwareNoteQuestion = action.id === 'needs-card-update'
    || action.id === 'relearn-current-card'
    || action.secondaryAction?.id === 'trust-updated-card';
  const showDirectConnect = !otherUsbCard && !usbInspection && !firmwareNoteQuestion && (
    directAttempt?.connected
    || firstRunConnect
    || (directBusy && !showSetupSteps)
    || failedDirectRecovery
    || sameWifiFailure
  );
  const showActionBody = !otherUsbCard && !usbInspection && !bridgeResult && !incompatibleFirmware && !enteringAddress
    && !(directAttempt?.pickerAnswered && guestWifiSearch && genericFirstRunVerdict)
    && (firmwareNoteQuestion
      || (!firstRunConnect && !directAttempt?.connected && !directBusy && !failedDirectRecovery && !sameWifiFailure));

  const isConnected = link.state === 'connected-direct' || link.state === 'connected-bridge';
  const pickerAvailable = __LIGHTWEAVER_BUILD_TARGET__ !== 'card-local'
    && !otherUsbCard && !setupNetworkRequested && !hasSetupHost && !showSetupSteps
    && !usbInspection && !bridgeResult && !link.handoffCorrelation
    && intent !== 'blank-card' && intent !== 'factory-beacon';
  const otherBusy = pairingBusy || bridgeBusy || usbLocateBusy;
  const pickerBusy = directBusy || otherBusy;
  // Both first-visit doors can stop after a silent, permission-granted
  // round. Only the intro needs a button to reveal the ID field.
  const canSuggestCardId = (intro || !connectIntent || connectIntent === 'connect-card')
    && pickerAvailable && !otherBusy && !findingAddress
    && genericFirstRunVerdict && !hasKnownCard && !hasRememberedAddress && !link.discoveredCard?.id
    && (canEnterAddressEarly || firstRunConnect || (sameWifiFailure && directAttempt.reason === 'not-found'));
  const offerIdEntry = intro && canSuggestCardId;
  const suggestCardId = canSuggestCardId && sameWifiFailure && directAttempt.suggestCardId === true;
  const knownIpOption = (sameWifiFailure || canEnterAddressEarly) && (
    <button type="button" className="btn" onClick={() => enterKnownAddress('find')}>Enter a known card IP</button>
  );
  // Keep the picker mounted while its explicit Connect verifies the card.
  // The link can gain a card ID before that operation finishes.
  const introPicker = intro && detailsMode === 'card-id';
  const showCardPicker = pickerAvailable && (!installerSetup || introPicker);
  const pickerDefaultCard = isConnected ? link.card : rememberedCard;
  const verifiedStatus = isConnected && link.readiness?.cardId === link.card?.id ? link.readiness : null;
  const activeProject = verifiedStatus && (link.cardBlank === true || verifiedStatus.projectId) ? {
    projectId: verifiedStatus.provisionalSetup ? '' : verifiedStatus.projectId || '',
    projectRevision: verifiedStatus.projectRevision,
    projectFingerprint: verifiedStatus.projectFingerprint,
    noProject: link.cardBlank === true,
  } : null;
  const focusPicker = showCardPicker && (connectIntent === 'manage-cards' || introPicker);
  const missedWifiSearch = sameWifiFailure && directAttempt.reason === 'not-found';
  const clearWifiMiss = () => {
    if (missedWifiSearch) setFailure(current => current === directAttempt.message ? '' : current);
  };
  const picker = showCardPicker && (
    <CardPicker
      activeCardId={isConnected ? link.card?.id : ''}
      defaultCard={exactCardId.test(pickerDefaultCard?.id || '') ? pickerDefaultCard : null}
      activeProject={activeProject}
      onFound={() => {
        // A fresh picker reply supersedes a blind search, but does not
        // connect a card or settle a mismatch with a remembered card.
        if (!missedWifiSearch || !guestWifiSearch || introPicker || connectRun.current) return;
        clearWifiMiss();
        setDirectAttempt(current => current === directAttempt ? { pickerAnswered: true } : current);
      }}
      onConnected={authority => {
        clearWifiMiss();
        if (introPicker) setDetailsMode('');
        setDirectAttempt(authority);
      }}
      unavailable={pickerBusy}
    />
  );
  const boardCardId = link.card?.id;
  const installerSteps = installerNeedsSetup({ installerSetup, reviewCardId, link });
  const showBoardSetup = onOpenBoardManager && onSetUpLights && isConnected
    && (installerSteps || link.cardBlank || !(link.readiness?.playbackReady && link.readiness?.knownGoodProject))
    && exactCardId.test(boardCardId || '')
    && (!link.expectedCard?.id || link.expectedCard.id === boardCardId)
    && (!link.readiness?.cardId || link.readiness.cardId === boardCardId)
    && isLocalCardHost(link.host) && !usbInspection && !bridgeResult
    && !incompatibleFirmware && !firmwareNoteQuestion && !directBusy
    && (action.id === 'ready-local-card' || directAttempt?.connected || link.cardBlank
      || (link.acknowledgedAt && link.readiness?.commandReady === true));
  const boardBootId = link.readiness?.bootId;
  const boardBuildId = link.readiness?.buildId;
  const boardCheck = showBoardSetup && (
    <ConnectedBoardSetup key={JSON.stringify([boardCardId, link.host, link.transport, boardBootId, boardBuildId])}
      cardId={boardCardId} host={link.host} transport={link.transport} bootId={boardBootId}
      buildId={boardBuildId} onOpenBoardManager={onOpenBoardManager} onSetUpLights={onSetUpLights} />
  );

  const loadingMessage = pairingBusy
    ? (takeoverHost ? 'Taking over the card connection…' : 'Verifying this card…')
    : directBusy ? (connectProgress || 'Looking for the Lightweaver card…')
    : showActionBody && action.busy ? 'Checking card readiness…' : '';

  const postConnectButtonClass = showBoardSetup ? 'btn' : 'btn primary';

  const renderPrimaryAction = () => {
    // Lifecycle-owned verdicts have exactly one rendering: the route-out
    // button. There is no case below that can offer a remedy for them.
    if (routeOut) {
        return <button type="button" className={postConnectButtonClass} data-connection-action onClick={followRouteOut}>{routeOut.label}</button>;
    }
    switch (action.id) {
      case 'ready-local-card':
        return <button type="button" className={postConnectButtonClass} onClick={closeAndRestore}>Done</button>;
      case 'pair-local-card':
        return <button type="button" className="btn primary" onClick={useDiscoveredCard} disabled={pairingBusy}>{pairingBusy ? 'Connecting…' : 'Connect this card'}</button>;
      case 'relearn-current-card':
        // Same verified re-pair as "Keep the new firmware on this card". The
        // difference is that nothing here is a question: the card matches the
        // signed release exactly, so this only rewrites Studio's stale note.
        return (
          <button type="button" className="btn primary" data-testid="relearn-current-card" onClick={useDiscoveredCard} disabled={pairingBusy}>
            {pairingBusy ? 'Using this card…' : 'Use this card'}
          </button>
        );
      case 'ready-browser-usb':
        return <button type="button" className="btn primary" onClick={openInstall}>Start installation</button>;
      case 'escape-insecure-card-frame':
        // Stable named target ('lightweaver-studio', the same name the firmware
        // card page uses for its Studio opens) so repeated clicks reuse one
        // Studio tab instead of minting a new unnamed tab each time.
        return (
          <a className="btn primary" href={SECURE_INSTALLER_URL} target="lightweaver-studio" rel="noopener noreferrer">
            Open secure installer
          </a>
        );
      case 'needs-card-update':
        return capabilities.canWebSerialInstall
          ? <button type="button" className="btn primary" onClick={openInstall}>Update card</button>
          : <button type="button" className="btn primary" onClick={() => launchBridge('install-current-release')} disabled={bridgeBusy}>Open Lightweaver Bridge</button>;
      case 'launch-native-bridge':
        return <button type="button" className="btn primary" onClick={() => launchBridge(bridgeOperation)} disabled={bridgeBusy}>{bridgeBusy ? 'Opening Lightweaver Bridge…' : 'Open Lightweaver Bridge'}</button>;
      case 'install-native-bridge':
        return <button type="button" className="btn primary" onClick={() => launchBridge(bridgeOperation)} disabled={bridgeBusy}>Try Lightweaver Bridge again</button>;
      case 'handoff-supported-device':
        return null;
      case 'wrong-card':
        return <button type="button" className="btn primary" onClick={() => connect()}>Reconnect expected card</button>;
      case 'recoverable-failure':
        return (
          <>
            <button
              type="button"
              className="btn primary"
              onClick={() => connect(
                showSetupSteps ? SETUP_HOST : (ordinaryRetry || explicitReconnect ? stableRecoveryHost : ''),
                { bridge: showSetupSteps, exactHost: showSetupSteps },
              )}
              disabled={action.primaryDisabled || directBusy}
            >
              {setupRecovery || (setupSteps && intent === 'factory-beacon') ? 'Continue after joining' : conciseWorkingCardSetup ? action.primaryLabel : setupSteps ? 'Continue' : ordinaryRetry ? 'Look for the card again' : action.primaryLabel}
            </button>
            {showSetupSteps && (
              <button
                type="button"
                className="btn"
                data-testid="setup-network-already-on-wifi"
                onClick={() => connect(
                  commissioningReconnectHost(readCardCommissioning(), link, {
                    storedHost: readStoredCardHost(),
                    history: readStoredCardHostHistory(),
                    pairedAddress: rememberedCard?.id === link.expectedCard?.id
                      ? rememberedCard.address : '',
                  }),
                  { bridge: true },
                )}
              >
                The card is already on my Wi-Fi
              </button>
            )}
            {(ordinaryRetry || explicitReconnect) && !setupRecovery && (
              <>
                <button type="button" className="btn" onClick={chooseFactoryBeacon}>
                  Use Lightweaver setup Wi-Fi
                </button>
                <button type="button" className="btn" onClick={chooseBlankCard}>
                  Inspect card over USB
                </button>
              </>
            )}
          </>
        );
      default:
        return null;
    }
  };

  return (
    <section
      ref={panelRef}
      id="card-connection-center"
      className={intro ? 'card-connection-center card-connection-intro' : 'card-connection-center'}
      role="dialog"
      aria-modal="false"
      aria-labelledby="card-connection-title"
      tabIndex={-1}
    >
      <header className="card-connection-head">
        <div>
          {!focusPicker && !intro && <p className="card-connection-kicker">Card connection</p>}
          <h2 id="card-connection-title">Connect Lightweaver</h2>
        </div>
        <button type="button" className="card-connection-close" onClick={closeAndRestore} aria-label="Close connection center">×</button>
      </header>

      {focusPicker && introPicker && (
        <p>Enter the card ID, its last 4 characters, an IP address or a .local name. Check the full ID before connecting.</p>
      )}
      {focusPicker && picker}
      {focusPicker && introPicker && (
        <div className="card-connection-actions">
          <button type="button" className="btn" data-testid="connect-card-id-back" onClick={() => {
            returnToIdEntry.current = true;
            setDetailsMode('');
          }}>Back</button>
        </div>
      )}
      {!focusPicker && <>
      {((installerSteps && !intro) || showBoardSetup) && <InstallerSetupProgress step={showBoardSetup ? 'board' : 'connect'} />}

      {usbInspection && (
        <div className="card-windowless-connect" data-testid="active-usb-inspection">
          <h3>Card is in USB install mode</h3>
          <p>
            Card {usbInspection.cardId} is currently held for a USB firmware install.
            {' '}Its Wi-Fi is temporarily off. This does not mean its firmware is out of date.
          </p>
          <div className="card-connection-actions">
            <button type="button" className="btn primary" onClick={closeAndRestore}>Continue firmware update</button>
            <button type="button" className="btn" onClick={restartUsbCardForWifi} disabled={usbReleaseState === 'restarting'}>
              {usbReleaseState === 'restarting' ? 'Restarting card…' : 'Restart card for Wi-Fi connection'}
            </button>
          </div>
          {usbReleaseState === 'error' && (
            <p role="alert">Studio could not release USB safely. Close other serial tools, then try restarting this card again.</p>
          )}
        </div>
      )}

      <CardLoadingStatus className="card-connection-loading">{loadingMessage}</CardLoadingStatus>
      {directSearch?.retryPage && !usbInspection && (
        <button type="button" className="btn" onClick={directSearch.retryPage}>Open the card’s own page</button>
      )}
      {boardCheck}

      {showDirectConnect && (
        <div className="card-windowless-connect" data-testid="windowless-card-connect">
          {firstRunConnect && usbProblem && <p role="alert">{usbProblem}</p>}
          {intro && firstRunConnect ? (
            <>
              {connectIntent === 'first-find' && !usbProblem && <p role="status">Studio couldn’t verify a card over USB.</p>}
              <p>{capabilities.canWebSerialInstall
                ? `New card? Check the firmware first. ${USB_SOCKET_HINT}`
                : 'For USB setup, use Chrome or Edge on a computer. You can connect over Wi-Fi here.'}</p>
            </>
          ) : (
            <>
              <h3>{firstRunConnect
                ? 'Set up this card'
                : sameWifiFailure
                  ? suggestCardId ? 'Use the card ID or address' : 'Card not found on this Wi-Fi'
                  : directAttempt?.connected
                    ? directConnectHeading(lifecycle?.state)
                    : 'Connect this card'}</h3>
              <p>{firstRunConnect
                ? `Plug the card into this computer by USB. ${USB_SOCKET_HINT} Studio will inspect it before any installation.`
                : sameWifiFailure
                  ? suggestCardId
                    ? 'No reply at the usual addresses. Enter the card ID, its last four characters or the card’s local address.'
                    : 'Make sure this device and the card use the same Wi-Fi. Local names can fail even when a card is online, so you can also enter its IP address.'
                  : directAttempt?.connected
                    ? directConnectVerdictCopy(lifecycle?.state, lifecycle, studioDraft)
                    : 'Your browser may ask whether Lightweaver Studio can find devices on your local network. Choose Allow so Studio can verify this exact card.'}</p>
            </>
          )}
          {usbReleaseState === 'restarted' && (
            <p role="status">Card restarted. Its Wi-Fi may take a moment. Try again when the card rejoins the network.</p>
          )}
          <div className="card-connection-actions">
            {firstRunConnect ? (
              <>
                <button type="button" className={!intro || capabilities.canWebSerialInstall ? 'btn primary' : 'btn'} onClick={chooseBlankCard}>Inspect card over USB</button>
                {offerIdEntry && <p id="connect-card-id-hint" className="card-connection-choice-note">Already on Wi-Fi? Enter the full card ID, its last four characters or the card’s IP address.</p>}
              </>
            ) : sameWifiFailure ? (
              <>
                <button type="button" className={suggestCardId ? 'btn' : 'btn primary'} onClick={() => retryConnection(chooseWorkingCard)}>Try again</button>
                <button type="button" className="btn" onClick={chooseFactoryBeacon}>Use Lightweaver setup Wi-Fi</button>
              </>
            ) : directAttempt?.connected ? (
              safeControlsReady
                ? <button type="button" className={postConnectButtonClass} data-connection-action onClick={closeAndRestore}>Done</button>
                : <button type="button" className={postConnectButtonClass} data-connection-action onClick={onOpenSetup}>Continue in Setup</button>
            ) : (
              <button type="button" className="btn primary" onClick={() => retryConnection(connect)} disabled={directBusy}>
                {directBusy ? 'Connecting…' : directAttempt ? 'Try again' : 'Connect this card'}
              </button>
            )}
            {offerIdEntry ? (
              <button type="button" className={suggestCardId ? 'btn primary' : 'btn'} id="connect-card-id" data-testid="connect-card-id"
                aria-describedby={firstRunConnect ? 'connect-card-id-hint' : undefined}
                onClick={() => enterKnownAddress('card-id')}>Enter card ID or address</button>
            ) : knownIpOption}
            {firstRunConnect && (
              <>
                <button type="button" className="btn" onClick={chooseFactoryBeacon}>Use Lightweaver setup Wi-Fi</button>
                <button type="button" className={intro && !capabilities.canWebSerialInstall ? 'btn primary' : 'btn'} onClick={chooseWorkingCard}>Find card already on Wi-Fi</button>
                {!intro && <p className="card-connection-choice-note">Use a Wi-Fi option when USB is unavailable or the card is already broadcasting a Lightweaver network.</p>}
              </>
            )}
            {incompatibleFirmware && (
              <button type="button" className="btn primary" onClick={onOpenFirmwareUpdate || openInstall}>Install current firmware</button>
            )}
            {failedDirectRecovery && (capabilities.canWebSerialInstall ? (
              <button type="button" className="btn" onClick={chooseBlankCard}>
                Inspect card over USB
              </button>
            ) : (
              <button type="button" className="btn" onClick={chooseFactoryBeacon}>
                Join the setup network
              </button>
            ))}
          </div>
          {directIdentity?.id && (
            <dl className="card-acknowledged-facts card-direct-firmware-facts" data-testid="direct-card-identity">
              <div className="card-fact-row">
                <dt>Card</dt><dd>{directIdentity.id}</dd>
              </div>
              <div className="card-fact-row">
                <dt>Installed</dt>
                <dd className="card-fact-value-with-action">
                  <span className="card-firmware-version">{directIdentity.firmwareVersion ? `v${directIdentity.firmwareVersion}` : 'Version unknown'}{cardBuildLabel(directIdentity) ? ` · ${cardBuildLabel(directIdentity)}` : ''}</span>
                </dd>
              </div>
              <div className="card-fact-row">
                <dt>Current</dt>
                <dd className="card-fact-value-with-action">
                  <span className="card-firmware-version">{firmwareRelease?.firmwareVersion ? `v${firmwareRelease.firmwareVersion}` : 'Version unknown'}{cardBuildLabel(firmwareRelease) ? ` · ${cardBuildLabel(firmwareRelease)}` : ''}</span>
                </dd>
              </div>
            </dl>
          )}
          {showDirectFirmwareUpdate && (
            <div className="card-firmware-update" role="note">
              {/* Same route-out as the bridge-connected case above: one line,
                  one button to Card Home's install section — never an inline
                  update remedy inside the identity facts. */}
              <p>{cardTaskCopy('update-firmware')}</p>
              <div className="card-connection-actions">
                <button type="button" className="btn" onClick={onOpenFirmwareUpdate || openInstall}>Update firmware</button>
              </div>
            </div>
          )}
          {directAttempt?.reason === 'wrong-card' && (
            <p role="alert">A different card answered. Nothing was changed on it. Choose it in the card list to use it.</p>
          )}
        </div>
      )}

      {!usbInspection && hasKnownCard && capabilities.canWebSerialInstall && !directAttempt?.connected && (
        <div className="card-connection-actions">
          {otherUsbCard ? <OtherUsbCard choice={otherUsbCard} busy={usbLocateBusy || directBusy || pairingBusy} onChoose={switchUsbControls} />
            : <button type="button" className="btn" onClick={() => locatePairedCardOverUsb()} disabled={usbLocateBusy || directBusy || pairingBusy}>
            {usbLocateBusy ? 'Reading card over USB…' : 'Find this card over USB'}
          </button>}
          {otherUsbCard && <button type="button" className="btn" disabled={usbLocateBusy} onClick={() => { setOtherUsbCard(null); setOfferPortChoice(false); }}>
            Keep paired card
          </button>}
          {offerPortChoice && <button type="button" className="btn" disabled={usbLocateBusy || directBusy || pairingBusy} onClick={() => locatePairedCardOverUsb({ choose: true })}>
            Choose another USB port
          </button>}
          {usbHelloNote && <p role="status" data-testid="usb-hello-result">{usbHelloNote}</p>}
          {usbHelloNote && <WipedCardDoors cardId={usbEmptyCardId} onGo={onClose} fallback={<WipedCardNote cardId={usbEmptyCardId} />} />}
          {usbLocatedHost && <button type="button" className="btn primary" disabled={directBusy} onClick={() => connect(usbLocatedHost, { exactHost: true })}>
            Connect over Wi-Fi
          </button>}
          {usbHelloHeld && <button type="button" className="btn" data-testid="connection-change-wifi-usb"
            title={usbWifiChangeHint(usbHelloHeld.hello)} onClick={changeWifiOverUsb}>{CHANGE_WIFI_OVER_USB_LABEL}</button>}
        </div>
      )}
      {!usbInspection && !directAttempt?.connected && usbNoSerialNote && (
        <p className="card-connection-choice-note" role="status" data-testid="usb-needs-chrome">{usbNoSerialNote}</p>
      )}

      {usbInspection ? null : bridgeResult ? (
        <BridgeResumePanel
          result={bridgeResult}
          link={link}
          onReconnect={(reconnectHost = '') => connect(reconnectHost || link?.handoffCorrelation?.host || link?.host || 'lightweaver.local')}
          onRetry={launchBridge}
          onDismiss={onClearBridgeResult}
          onComplete={() => onClearBridgeResult?.('complete')}
          recoverLights={recoverLights}
        />
      ) : incompatibleFirmware ? null : showActionBody ? (
        <div className="card-connection-action" data-action-id={effectiveActionId} aria-live="polite" aria-busy={(action.busy || bridgeBusy) || undefined}>
          <h3>{bridgeLifecycleState === 'opening' || bridgeLifecycleState === 'waiting-for-bridge' ? 'Waiting for Lightweaver Bridge' : bridgeLifecycleState === 'return-pending' ? 'Return pending' : bridgeLifecycleState === 'installer-unavailable' ? 'Signed Bridge installer unavailable' : setupRecovery ? 'Join the Lightweaver setup network' : action.title}</h3>
          <p>{bridgeLifecycleState === 'opening' || bridgeLifecycleState === 'waiting-for-bridge' ? 'Studio sent the launch request but cannot confirm whether Bridge opened. Keep this tab available for the result, or paste the return code below.' : bridgeLifecycleState === 'return-pending' ? 'Studio is validating the one-time return. Bridge will clear its saved result only after this tab accepts it.' : setupRecovery ? `If the card is pulsing amber, join ${setupNetworkLabel}, then continue.` : conciseWorkingCardSetup ? `Power the card, join ${setupNetworkLabel}, finish Wi-Fi setup on the card page, then return to Studio.` : (routeOut?.line || pairingCardSummary || action.explanation)}</p>
          {action.id === 'escape-insecure-card-frame' && (
            <p>Your browser only allows USB install from a separate secure top-level tab, so the installer opens in the Lightweaver Studio tab.</p>
          )}
          {(effectiveActionId === 'install-native-bridge') && (
            <p>A verified signed installer is not yet available. No unsigned download is offered. Use secure browser USB or continue on a supported computer.</p>
          )}
          {action.id === 'needs-card-update' && !capabilities.canWebSerialInstall && (
            <p>Keep the card powered while Bridge installs the current release.</p>
          )}

          {showManualReturn && (
            <form onSubmit={resumeReturnCode} className="bridge-return-code-form">
              <label htmlFor="bridge-return-code">Return code from Bridge</label>
              <input id="bridge-return-code" value={bridgeReturnCode} onChange={event => setBridgeReturnCode(event.target.value)} autoComplete="off" spellCheck="false" maxLength={904} />
              <button type="submit" className="btn" disabled={!bridgeReturnCode.trim() || bridgeLaunchState === 'return-pending'}>Resume in this tab</button>
            </form>
          )}

          {showSetupSteps && !conciseWorkingCardSetup && (
            <ol className="card-connection-setup-steps">
              <li>Power the Lightweaver card.</li>
              <li>Join <strong>{setupNetworkLabel}</strong>.</li>
              <li>{setupRecovery ? 'Return to Studio, then press Continue after joining.' : 'Finish setup, return to Studio, then press Continue.'}</li>
            </ol>
          )}

          {action.id === 'ready-local-card' && link.card && (
            <dl className="card-acknowledged-facts">
              {link.card.name && <><dt>Name</dt><dd>{link.card.name}</dd></>}
              {link.card.pixelCount > 0 && <><dt>Pixels</dt><dd>{link.card.pixelCount}</dd></>}
              {link.card.gpioSummary && <><dt>Outputs</dt><dd>{link.card.gpioSummary}</dd></>}
              {link.card.firmwareVersion && <><dt>Firmware</dt><dd>{link.card.firmwareVersion}{cardBuildLabel(link.card) ? ` · ${cardBuildLabel(link.card)}` : ''}</dd></>}
            </dl>
          )}

          {showFirmwareUpdate && (
            <div className="card-firmware-update" role="note">
              {/* Optional update. Done below stays the connect CTA — closing
                  the panel defers. Making this the only primary stole Connect. */}
              <p>{cardTaskCopy('update-firmware')}</p>
              <div className="card-connection-actions">
                <button type="button" className="btn" onClick={onOpenFirmwareUpdate}>Update firmware</button>
              </div>
            </div>
          )}

          <div className="card-connection-actions">
            {renderPrimaryAction()}
            {!exactPairing && action.secondaryAction?.id === 'adopt-discovered-card' && (
              <button type="button" className="btn" onClick={useDiscoveredCard}>Use this card instead</button>
            )}
            {action.secondaryAction?.id === 'trust-updated-card' && (
              // Same verified adoption path as "Use this card instead": it
              // re-reads identity at the host, re-checks full status, and only
              // then replaces the remembered firmware identity (ui-repair B1).
              <button type="button" className="btn" data-testid="trust-updated-card" onClick={useDiscoveredCard} disabled={pairingBusy}>
                {pairingBusy ? 'Re-pairing…' : action.secondaryAction.label}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {failure && <p className="card-connection-failure" role="alert">{failure}</p>}
      {directAttempt?.cardPageHost && !directBusy && !usbInspection && (
        <div className="card-connection-actions">
          <button type="button" className="btn" data-testid="connection-open-card-page" onClick={() => connect(directAttempt.cardPageHost, { bridge: true, explicitPage: true })}>Open the card’s own page</button>
        </div>
      )}
      {onOpenLocalHandoff && directAttempt?.localHandoff && !directBusy && !usbInspection && !directAttempt.connected && (
        <div className="card-connection-actions">
          <button type="button" className="btn" onClick={() => {
            const error = onOpenLocalHandoff(directAttempt.localHandoff);
            if (error) setFailure(error);
          }}>Open this card in this tab</button>
          <small>Studio keeps your open project in this browser. Use Back to return to it.</small>
        </div>
      )}
      {takeoverHost && (
        <div className="card-connection-actions">
          <button type="button" className="btn primary" onClick={takeOverConnection} disabled={pairingBusy}>
            {pairingBusy ? 'Taking over…' : 'Take over connection'}
          </button>
        </div>
      )}

      {!focusPicker && picker}

      <details
        className="card-connection-details"
        open={Boolean(detailsMode)}
        onToggle={event => {
          if (event.currentTarget.open) setDetailsMode(mode => mode || 'advanced');
          else setDetailsMode('');
        }}
      >
        <summary>Connection details</summary>
        {offerIdEntry && knownIpOption}
        <form onSubmit={submitHost}>
          <label htmlFor="card-connection-host">Card hostname</label>
          <div>
            <input
              id="card-connection-host"
              ref={hostField}
              disabled={findingAddress && directBusy}
              value={host}
              onChange={(event) => setHost(event.target.value)}
              autoComplete="off"
              spellCheck="false"
            />
            <button type="submit" className={findingAddress ? 'btn primary' : 'btn'} disabled={findingAddress && directBusy}>
              {findingAddress ? 'Find at this address' : 'Save'}
            </button>
          </div>
        </form>
        {exactPairing ? (
          <button type="button" className="btn" onClick={() => connect(host, { exactHost: true })}>Reconnect at this address</button>
        ) : (
          <>
            <p>Connecting through the card&rsquo;s own page is retained temporarily as a rollout fallback.</p>
            <button type="button" className="btn" onClick={() => connect(host, { bridge: true, explicitPage: true })}>Connect through the card&rsquo;s own page (fallback)</button>
          </>
        )}
      </details>
      </>}
    </section>
  );
}
