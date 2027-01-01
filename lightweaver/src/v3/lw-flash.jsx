/* Lightweaver v3 — safe automatic installer + technician diagnostics. */
import React, { useState, useRef, useEffect, useMemo, useCallback, useSyncExternalStore } from 'react';
import { I } from './lw-shared.jsx';
import { connectESP, disconnectESP, espCanReportFirmwareIdentity, flashFirmware, inspectConnectedESP, readConnectedEspFirmwareIdentity, writeApplicationWithoutReset } from '../lib/flash.js';
import { isCh340Port, selectEspSerialPort, singleGrantedEspPort, USB_SOCKET_HINT } from '../lib/serialPortSelection.js';
import { helloUsbCard } from '../lib/usbCardHello.js';
import { beginUsbAction } from '../lib/usbActionTrail.js';
import { factoryInstallIssue } from '../lib/factoryInstallIssue.js';
import { captureConnectedUsb, connectedUsbIdentity, protectsConnectedCard, verifiedSetupUsbId } from '../lib/connectedUsbCard.js';
import { OtherUsbCard } from '../components/card/OtherUsbCard.jsx';
import { WipedCardNote } from '../components/card/WipedCardNote.jsx';
import { CardOnCable, NewCardIntro, NewCardReady } from '../components/card/NewCard.jsx';
import { hasErasedBootArea } from '../lib/usbFirmwareIdentity.js';
import { CHANGE_WIFI_OVER_USB_LABEL, canChangeWifiOverUsb, canReuseUsbHello, captureUsbSelection, connectHelloCardOverWifi, currentStartupUsbSearch, describeUsbHello, otherUsbCardChoice, startupUsbCardChoice, switchToUsbCard, usbHelloNextStep, usbWifiSetupMessage } from '../lib/usbCardHelloFollowUp.js';
import {
  FLASH_COMPLETE_RELEASED_LOG,
  FLASH_COMPLETE_RELEASED_STATUS,
  flashFirmwareAndRelease,
  resetEspIntoApp,
} from '../lib/flashWorkflow.js';
import {
  DEFAULT_LIGHTWEAVER_FACTORY_FLASH_ADDRESS,
  DEFAULT_WLED_APP_FLASH_ADDRESS,
  validateFirmwareImage,
  validateFlashPlan,
  validateInstallHardware,
  validateProductionInstallRelease,
  replaceInstallConnection,
} from '../lib/flashPlan.js';
import { formatFirmwareBuildLabel, loadProductionFirmwareRelease } from '../lib/firmwareRelease.js';
import { SECURE_INSTALLER_URL, detectPlatformCapabilities } from '../lib/platformCapabilities.js';
import { nextCardConnectionAction } from '../lib/cardConnectionFlow.js';
import { createBridgeResultChannel, launchBridgeOperation, resumeBridgeReturnCode } from '../lib/bridgeLaunch.js';
import { saveCurrentProjectToLibraryGuarded } from '../lib/projectStorage.js';
import { useProject } from '../state/ProjectContext.jsx';
import { CardCommissioningPanel, CardCommissioningSteps } from '../components/card/CardCommissioningPanel.jsx';
import { ProgressRail } from '../components/ui/ProgressRail.jsx';
import { readCardProjectEvidence, readCardStatusEnvelope } from '../lib/cardPushClient.js';
import { readCardWiringCandidateEvidence } from '../lib/cardWiringSafety.js';
import {
  beginCardCommissioning,
  CARD_COMMISSIONING_CHANGED_EVENT,
  clearCardCommissioning,
  commissioningReconnectHost,
  completeCardInstall,
  leaveVerifiedBlankReinstall,
  noteCompletedFactoryWrite,
  readCardCommissioning,
  recordCardUsbWifiAttempt,
  selectCardCommissioningStage,
  writeCardCommissioning,
} from '../lib/cardCommissioningFlow.js';
import { takeUsbWifiChange } from '../lib/usbWifiChangeEntry.js';
import { interruptedNewCardTarget, openUsbWifiSession, retryUsbWifiScan, usbWifiErrorMessage, usbWifiInputIssue } from '../lib/usbWifiProvisioning.js';
import { meetJoinedCard, recoverUsbJoin } from '../lib/usbCards.js';
import {
  cardSupportsSoftwareFirmwareUpdateGrant,
  describeFirmwareUpdate,
  developmentFirmwareAheadOfRelease,
  factoryCardReadyForNetworkFirmwareUpdate,
  normalizeFirmwareUpdateCard,
  resolveInstalledFirmware,
} from '../lib/firmwareUpdatePlan.js';
import { getCardBridgeState, openLocalCardPage } from '../lib/cardBridge.js';
import { persistCardIdentity, readPersistedCardIdentity, setupNetworkLabelForCardId } from '../lib/cardIdentity.js';
import { pairDiscoveredCard } from '../lib/cardPairing.js';
import { classifyCardReadiness } from '../lib/cardReadiness.js';
import { usableCardStationIp } from '../lib/cardPostFlashNetwork.js';
import { CARD_LINK_CONNECT_TIMEOUT_MS, getCardLinkState, isCardLinkConnected, reportCardStatusEnvelope, subscribeCardLink } from '../lib/cardLink.js';
import {
  canPushDirectlyToCard,
  candidateCardHosts,
  cardConnectionOptionsFor,
  CARD_HOST_STORAGE_KEY,
  isLocalCardHost,
  normalizeCardHost,
  readStoredCardHost,
  readStoredCardHostHistory,
} from '../lib/cardConnection.js';
import {
  beginInstallFirmwareVerification,
  clearInstallFirmwareEvidence,
  reportInstallFirmwareEvidence,
} from '../lib/installFirmwareEvidence.js';
import { openInChrome } from '../lib/openInChrome.js';
import { loadVerifiedFirmwareUpdateRelease } from '../lib/firmwareUpdateRelease.js';
import {
  beginUsbFirmwareUpdateSession,
  clearFirmwareUpdateSessionIfMatches,
  correlateFirmwareUpdateRecovery,
  createCardFirmwareUpdater,
  hasPendingUsbFirmwareRecovery,
  readFirmwareUpdateSession,
  readFirmwareUpdateStatus,
  saveFirmwareUpdateSession,
  subscribeToUsbFirmwareRecovery,
  withUsbFirmwareRecoveryLock,
} from '../lib/cardFirmwareUpdater.js';
import { pairedUsbRecoveryBridgeLifecycle, recoverFirmwareUpdate } from '../lib/firmwareUpdateRecovery.js';
import { cardReturnDestination, clearCardReturnIntent } from '../lib/cardReturnIntent.js';
import { matchesPairedUsbSource, runPreservingUsbBootstrap } from '../lib/preservingUsbBootstrap.js';
import { connectCardTransport, getActiveCardTransportAuthority } from '../lib/cardTransport.js';
import { consumeCardUpdateAutostart } from '../lib/cardUpdatePrompt.js';
import { probeFirmwareUpdateGrantService, requestSoftwareFirmwareUpdateGrant } from '../lib/ownerFirmwareUpdateGrant.js';
import {
  allowLanProbes,
  cardRestartedAfterUsbInspection,
  clearActiveUsbInspection,
  getActiveUsbInspection,
  recordUsbHardwareEvidence,
  registerActiveUsbInspection,
  releaseActiveUsbInspection,
  requireFreshRuntimeAfterUsbInspection,
  takeGrantedInspection,
} from '../lib/usbInspection.js';
import { dismissNoticeKey, publishNotice } from '../lib/noticeLayer.js';
import { usePieceSetup } from '../state/usePieceSetup.js';
import { KeepWifiTick, PieceChoice, PieceLit, PieceProgress } from '../components/card/PieceSetup.jsx';
import { WipedCardDoors } from '../components/card/WipedCardDoors.jsx';
import {
  finishPieceStep, forgetPageWifi, getPieceSetup, leavePieceSetup, nextPieceCard, pageWifi, patchPieceSetup, rememberPageWifi,
  startPieceStep, stopPieceStep, wiringSentence,
} from '../lib/pieceSetup.js';
import { pieceRunActive } from '../lib/pieceSetupRun.js';
import { requestPlaceTogether } from '../lib/placeTogetherRequest.js';
import { setFirstInstallState } from '../lib/firstInstallState.js';
import { withHomePage } from '../lib/homeRoute.js';

  const LIGHTWEAVER_FIRMWARE_NAME = 'lightweaver-controller-esp32s3-factory.bin';

  // Mockup-bug guard: keep button-internal glyphs at the mockup's 16px so the
  // larger 24-viewBox icons do not blow up inside .btn-lg / .fw-file / .fl-warn.
  const ICON16 = { width: 16, height: 16, flexShrink: 0 };

  function fmtSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  // Inspection runs in the ESP ROM loader. Closing Web Serial without a reset
  // leaves the card application and Wi-Fi stopped, so every non-flash exit
  // restarts the app before releasing the browser's port handle.
  async function releaseInspectedConnection(loader, transport) {
    if (!loader && !transport) return true;
    try { await resetEspIntoApp(transport, loader); } catch { /* reset may tear down USB after succeeding */ }
    return disconnectESP(loader, transport);
  }

  function openInspectionPort(port, signal) {
    signal?.throwIfAborted();
    const testConnect = import.meta.env.DEV && window.__LW_CONNECT_ESP_FOR_TEST__;
    return typeof testConnect === 'function' ? testConnect({ port }) : connectESP({ port, signal });
  }

  function TechnicianFlashScreen({ embedded = false } = {}) {
    const hasWebSerial = typeof navigator !== 'undefined' && 'serial' in navigator;

    const [connected, setConnected] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [fw, setFw] = useState(null);
    const [erase, setErase] = useState(true);
    const [eraseConfirmed, setEraseConfirmed] = useState(false);
    const [addr, setAddr] = useState(DEFAULT_LIGHTWEAVER_FACTORY_FLASH_ADDRESS);
    const [flashing, setFlashing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [status, setStatus] = useState("");
    const [kind, setKind] = useState("");
    const [log, setLog] = useState("");
    const [loadingBundled, setLoadingBundled] = useState(false);
    const [chromeFallback, setChromeFallback] = useState("");

    const logRef = useRef(null);
    const loaderRef = useRef(null);
    const transportRef = useRef(null);
    const fileInputRef = useRef(null);

    const append = (line) => setLog((p) => p + line + "\n");
    useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [log]);

    const copyCurrentUrl = async (url) => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
    };

    const launchInChrome = () => {
      setChromeFallback("");
      openInChrome({
        currentUrl: window.location.href,
        copyText: copyCurrentUrl,
        launch: (url) => { window.location.href = url; },
        isPageVisible: () => document.visibilityState === 'visible',
        onFallback: setChromeFallback,
      });
    };

    // Only the FAILURE half of this banner belongs in the layer.
    //
    // "This browser cannot flash — open it in Chrome" is a screen-scoped
    // warning: it appears on a condition, it blocks the screen's whole
    // purpose, and it carries a recovery action. It floats.
    //
    // Its `hasWebSerial` counterpart is not a notice at all. "Use this only
    // for blank ESP32-S3 boards" is standing context for the tool, true for
    // as long as the screen is open. Floating it would park a permanent card
    // in the corner for the entire visit and spend one of only three visible
    // slots on something that never changes. A banner that is ALWAYS present
    // reserves its space once and never reflows, so it causes none of the
    // movement this layer exists to remove — the region-scoped case, left
    // exactly where it is.
    useEffect(() => {
      if (hasWebSerial) return undefined;
      publishNotice({
        key: 'technician-flash-webserial',
        tone: 'warning',
        title: 'Open this page in Chrome to flash your card.',
        // The result of pressing "Open in Chrome" rides along as the body so
        // it stays attached to the same message instead of a second box.
        body: chromeFallback,
        source: 'technician-flash',
        actions: [{ label: 'Open in Chrome', onSelect: launchInChrome, testId: 'flash-open-in-chrome' }],
      });
      return () => dismissNoticeKey('technician-flash-webserial');
    }, [hasWebSerial, chromeFallback]); // eslint-disable-line react-hooks/exhaustive-deps

    const connect = async () => {
      if (connected) {
        setConnecting(true);
        await disconnectESP(loaderRef.current, transportRef.current);
        loaderRef.current = null;
        transportRef.current = null;
        setConnected(false);
        setConnecting(false);
        setStatus("Disconnected"); setKind(""); append("Disconnected.");
        return;
      }
      setConnecting(true); setStatus("Select serial port…"); setKind("");
      try {
        const { loader, transport, chip } = await connectESP();
        loaderRef.current = loader;
        transportRef.current = transport;
        setConnected(true);
        setStatus(`● ${chip}`); setKind("ok"); append(`Connected: ${chip}`);
      } catch (err) {
        const msg = err?.message ?? String(err);
        setStatus(`✕ ${msg}`); setKind("err"); append(`Connection failed: ${msg}`);
        if (msg.includes('Failed to connect') || msg.includes('sync')) {
          append('→ Automatic USB connection did not complete. Check the cable and selected port, then retry Connect.');
        }
        loaderRef.current = null;
        transportRef.current = null;
      } finally {
        setConnecting(false);
      }
    };

    const useFirmware = async () => {
      setLoadingBundled(true);
      setStatus("Loading Lightweaver firmware…"); setKind("");
      try {
        const release = await loadProductionFirmwareRelease();
        validateProductionInstallRelease(release);
        const { bytes } = release;
        const file = new File([bytes], LIGHTWEAVER_FIRMWARE_NAME, { type: 'application/octet-stream' });
        setFw(file);
        setAddr(DEFAULT_LIGHTWEAVER_FACTORY_FLASH_ADDRESS);
        setErase(true);
        setStatus("Verified Lightweaver firmware selected."); setKind("ok");
        append(`Verified and selected ${LIGHTWEAVER_FIRMWARE_NAME} (${fmtSize(file.size)})`);
      } catch (err) {
        setStatus(`✕ Could not verify Lightweaver firmware: ${err.message}`); setKind("err");
        append(`Signed firmware verification failed: ${err.message}`);
      } finally {
        setLoadingBundled(false);
      }
    };

    const browseFile = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setFw(file);
      append(`Selected ${file.name} (${fmtSize(file.size)})`);
    };

    const flash = async () => {
      if (!connected || !fw || flashing || !loaderRef.current) return;
      let address;
      try {
        ({ address } = validateFlashPlan({ address: addr, eraseAll: erase }));
      } catch (err) {
        setStatus(`✕ ${err.message ?? err}`); setKind("err");
        append(`Flash blocked: ${err.message ?? err}`);
        return;
      }
      // Last line of defense before anything touches the chip: whatever is
      // selected (bundled or browsed) must at least be an ESP image.
      try {
        const head = new Uint8Array(await fw.slice(0, 1).arrayBuffer());
        validateFirmwareImage({ bytes: head, size: fw.size });
      } catch (err) {
        setStatus(`✕ ${err.message ?? err}`); setKind("err");
        append(`Flash blocked: ${err.message ?? err}`);
        return;
      }
      setFlashing(true); setProgress(0); setStatus(erase ? "Erasing flash…" : "Flashing…"); setKind("");
      append(`Flashing ${fmtSize(fw.size)} @ 0x${address.toString(16).toUpperCase()}${erase ? "  [erase all]" : ""}…`);
      if (erase) append("Erasing flash. This takes ~15 s…");
      try {
        await flashFirmwareAndRelease({
          loader: loaderRef.current,
          transport: transportRef.current,
          file: fw,
          address,
          eraseAll: erase,
          flashFirmware,
          onProgress: (pct) => {
            setProgress(pct);
            setStatus(`Flashing… ${Math.round(pct * 100)}%`);
          },
        });
        setProgress(1);
        setStatus(FLASH_COMPLETE_RELEASED_STATUS); setKind("ok");
        append(FLASH_COMPLETE_RELEASED_LOG);
      } catch (err) {
        setStatus(`✕ Flash failed: ${err.message ?? err}`); setKind("err");
        append(`Error: ${err.message ?? err}`);
      } finally {
        loaderRef.current = null;
        transportRef.current = null;
        setConnected(false);
        setFlashing(false);
      }
    };

    const canFlash = connected && fw && !flashing && (!erase || eraseConfirmed);
    const canConnect = hasWebSerial && !connecting && !flashing;

    const TechnicianHeading = embedded ? 'h2' : 'h1';

    return (
      <div className={embedded ? 'technician-embedded' : 'screen'}>
        <div className={embedded ? 'technician-embedded-scroll' : 'screen-scroll'}>
          <div className="technician-disclosure">
            <div className="technician-disclosure-label">Technician diagnostics</div>
            <div className="fl">
            <div>
              <TechnicianHeading className="flash-screen-title">Manual firmware tools</TechnicianHeading>
              <p className="flash-screen-intro">Manual firmware files, offsets, erase controls, and the serial log are kept here for trained repair work.</p>
            </div>
            {/* Standing context for the tool, not an event: always present, so
                it reserves its space once and never pushes anything. */}
            {hasWebSerial && (
              <div className="fl-warn ok">
                <span style={ICON16}>{I.info}</span>
                <div>The card ships pre-flashed with Lightweaver firmware. Use this only for blank ESP32-S3 boards or a firmware replacement.</div>
              </div>
            )}
            <div>
              <div className="sec-h"><span className="t">USB connection</span><span className="line" /></div>
              <p>Select the card's USB port when you click Connect. Studio enters the serial loader automatically.</p>
            </div>

            <div>
              <div className="sec-h"><span className="t">Lightweaver firmware</span><span className="line" /></div>
              <div className="card fw-card">
                <p>Use the bundled Lightweaver factory firmware for sellable cards and blank ESP32-S3 boards. Only browse for a file if you were given a specific replacement binary.</p>
                <div className="fw-actions">
                  <button className="btn-lg" onClick={useFirmware} disabled={loadingBundled}>
                    <span style={ICON16}>{I.bolt}</span>{loadingBundled ? "Loading…" : "Use Lightweaver firmware"}
                  </button>
                  <span className="fw-or">or</span>
                  <button className="btn-lg ghost" onClick={() => fileInputRef.current?.click()}>
                    <span style={ICON16}>{I.doc}</span>Browse .bin
                  </button>
                  <input ref={fileInputRef} type="file" accept=".bin" style={{ display: "none" }} onChange={browseFile} />
                </div>
                {fw && <div className="fw-file"><span style={{ width: 14, height: 14, flexShrink: 0 }}>{I.check}</span>{fw.name} ({fmtSize(fw.size)})</div>}
              </div>
            </div>

            <div>
              <div className="sec-h"><span className="t">Flash options</span><span className="line" /></div>
              <div className="card opt-grid">
                <span className="k">Address</span>
                <input className="num-input" aria-label="Flash address" style={{ width: 110, textAlign: "left" }} value={addr} onChange={(e) => setAddr(e.target.value)} />
              </div>
              <div className="card opt-grid erase-options" role="group" aria-label="Erase options">
                <span className="k">Erase all</span>
                <label className="ex-check" style={{ margin: 0 }}>
                  <input type="checkbox" checked={erase} onChange={() => { setErase((x) => !x); setEraseConfirmed(false); }} />
                  <span className="hint">Wipes the chip first. Takes ~15 s. Factory firmware flashes at {DEFAULT_LIGHTWEAVER_FACTORY_FLASH_ADDRESS}; app-only replacements usually flash at {DEFAULT_WLED_APP_FLASH_ADDRESS} with this off.</span>
                </label>
                {erase && (
                  <label className="ex-check" style={{ margin: 0, gridColumn: '1 / -1' }}>
                    <input type="checkbox" checked={eraseConfirmed} onChange={(event) => setEraseConfirmed(event.target.checked)} />
                    <span className="hint"><strong>Final confirmation:</strong> I understand Erase all permanently removes the current card settings.</span>
                  </label>
                )}
              </div>
            </div>

            <div className="fl-run">
              <button className={"btn-lg" + (connected ? " ghost" : "")} onClick={connect} disabled={!canConnect}>
                {connecting ? (connected ? "Disconnecting…" : "Connecting…") : connected ? "Disconnect" : "Connect"}
              </button>
              <button className="btn-lg" onClick={flash} disabled={!canFlash} title={!connected ? "Connect device first" : !fw ? "Select firmware first" : "Flash firmware"}>Flash firmware</button>
              {status && <span className={"stat" + (kind === "ok" ? " ok" : kind === "err" ? " err" : "")}>{status}</span>}
            </div>

            <div className="fl-bar"><div className="fill" style={{ width: `${Math.round(progress * 100)}%` }} /></div>

            <div>
              <div className="sec-h"><span className="t">Log</span><span className="m">{Math.round(progress * 100)}%</span><span className="line" /></div>
              <textarea ref={logRef} className="fl-log" aria-label="Serial log" readOnly value={log} placeholder="Connect the card to begin…" />
            </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function detectInstallerCapabilities() {
    if (typeof navigator === 'undefined') return detectPlatformCapabilities();
    return detectPlatformCapabilities({
      secureContext: globalThis.isSecureContext === true,
      topLevel: globalThis.top === globalThis.self,
      serial: navigator.serial,
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints,
    });
  }

  function UnsupportedInstall({ action, onLaunchBridge, embedded = false }) {
    const [bridgeState, setBridgeState] = useState('idle');
    const [returnCode, setReturnCode] = useState('');
    const [returnError, setReturnError] = useState('');
    const bridgeLifecycleState = bridgeState === 'idle' && action.id === 'install-native-bridge'
      ? 'installer-unavailable' : bridgeState;
    let firstStep;
    let showSecureInstaller = false;
    switch (action.id) {
      case 'escape-insecure-card-frame':
        firstStep = 'Open secure Lightweaver Studio in its own top-level tab.';
        showSecureInstaller = true;
        break;
      case 'handoff-supported-device':
        firstStep = 'Open led.mandalacodes.com on a Mac, Windows, or Linux computer.';
        break;
      case 'launch-native-bridge':
      case 'install-native-bridge':
        firstStep = 'Open led.mandalacodes.com in Chrome or Edge on a computer.';
        break;
      case 'needs-safe-recovery':
      case 'needs-card-update':
        firstStep = 'Keep the card powered and use secure Studio on a supported computer.';
        break;
      case 'ready-browser-usb':
        firstStep = 'Return to the secure top-level installer and connect the card by USB.';
        break;
      case 'ready-local-card':
      case 'wrong-card':
      case 'recoverable-failure':
      default:
        firstStep = 'Return to Studio and check the physical card connection.';
        break;
    }

    const UnsupportedHeading = embedded ? 'h2' : 'h1';

    return (
      <div className="card install-handoff" role="status">
        <div className="eyebrow">Your project is safe in Studio</div>
        <UnsupportedHeading>{bridgeLifecycleState === 'installer-unavailable' ? 'Signed Bridge installer unavailable' : action.title}</UnsupportedHeading>
        <p>{action.explanation}</p>
        <ol>
          <li>{firstStep}</li>
          <li>Open this project, then choose <strong>Connect this card</strong>. If the card is new, use <strong>Card is new or needs firmware</strong>.</li>
          <li>Plug the Lightweaver card into that computer by USB. {USB_SOCKET_HINT}</li>
        </ol>
        {showSecureInstaller && (
          <>
            <p>Your browser only allows USB install from a separate secure top-level tab, so the button below continues in the Lightweaver Studio tab.</p>
            {/* Stable named target ('lightweaver-studio', the same name the
                firmware card page uses for its Studio opens) so repeated
                clicks reuse one Studio tab instead of minting a new unnamed
                tab each time. */}
            <a className="btn-lg" href={SECURE_INSTALLER_URL} target="lightweaver-studio" rel="noopener noreferrer">Open secure installer</a>
          </>
        )}
        {(action.id === 'launch-native-bridge' || action.id === 'install-native-bridge') && (
          <section className="bridge-option" aria-label="Lightweaver Bridge">
            <h3>Already have Lightweaver Bridge?</h3>
            <p>Inspect the card in Bridge, then return here with your code. Use a supported browser for the update.</p>
            <button
              className="btn"
              type="button"
              disabled={bridgeState === 'opening' || bridgeState === 'waiting-for-bridge' || bridgeState === 'return-pending'}
              onClick={async () => {
                setBridgeState('opening');
                try {
                  // Unsupported browsers may hand the card to Bridge for a
                  // read-only inspection, but must never turn a routine update
                  // into the legacy destructive factory installer.
                  await onLaunchBridge('inspect-compatible-card');
                  setBridgeState('waiting-for-bridge');
                } catch { setBridgeState('error'); }
              }}
            >
              {bridgeState === 'opening' || bridgeState === 'waiting-for-bridge' ? 'Waiting for Lightweaver Bridge…' : bridgeState === 'return-pending' ? 'Return pending…' : 'Open Lightweaver Bridge'}
            </button>
            {bridgeState === 'waiting-for-bridge' && <p>Bridge can inspect the exact card without erasing it. Complete the preserving update in Chrome or another browser with USB support. Keep this tab available, or paste the one-time return code below.</p>}
            {bridgeState === 'return-pending' && <p>Return pending while Studio validates the code and acknowledges the saved Bridge result.</p>}
            <form className="bridge-resume" aria-label="Return from Bridge" onSubmit={async event => {
                event.preventDefault();
                setReturnError('');
                setBridgeState('return-pending');
                const channel = createBridgeResultChannel();
                try {
                  await resumeBridgeReturnCode(returnCode, { publish: result => channel.publish(result) });
                  setReturnCode('');
                } catch {
                  setBridgeState('waiting-for-bridge');
                  setReturnError('That return code is invalid, expired, already used, or belongs to another browser profile.');
                } finally { channel.close(); }
              }}>
                <label htmlFor="installer-bridge-return-code">Return code from Bridge</label>
                <input className="pm-input" id="installer-bridge-return-code" value={returnCode} onChange={event => setReturnCode(event.target.value)} autoComplete="off" spellCheck="false" maxLength={904} />
                <button className="btn" type="submit" disabled={!returnCode.trim() || bridgeState === 'return-pending'}>Resume in this tab</button>
            </form>
            {action.id === 'install-native-bridge' && <p>A verified signed installer is not yet available. Studio does not offer an unsigned download.</p>}
            {returnError && <p role="alert">{returnError}</p>}
            {bridgeState === 'error' && <p role="alert">Studio could not save the project and open Bridge. Save the project, then try again.</p>}
          </section>
        )}
      </div>
    );
  }

  const USB_RESULT_UNKNOWN_MESSAGE = 'USB transfer ended without a verified result. Do not repeat the update yet. Reconnect this exact card over USB to check the firmware now running.';

  // The uploader can outlive this screen when the owner goes to another tab in Studio.
  let activeWifiUpdateCardId = '';
  const wifiUpdateSubscribers = new Set();
  function subscribeWifiUpdate(listener) {
    wifiUpdateSubscribers.add(listener);
    return () => wifiUpdateSubscribers.delete(listener);
  }
  function wifiUpdateSnapshot() {
    return activeWifiUpdateCardId;
  }
  function setActiveWifiUpdate(cardId) {
    activeWifiUpdateCardId = cardId;
    wifiUpdateSubscribers.forEach(listener => listener());
  }

  const WIFI_READBACK_PHASES = ['commit-pending', 'restarting', 'pending-reboot', 'probation', 'valid'];

  function needsWifiFirmwareReadback(session) {
    return Boolean(session && session.mode !== 'usb' && WIFI_READBACK_PHASES.includes(session.phase));
  }

  function isFullyAcknowledgedLegacyWifiTransfer(session, release, cardId) {
    const manifest = release?.manifest;
    const imageSize = release?.imageBytes?.byteLength;
    return Boolean(session?.phase === 'sending' && session.mode !== 'usb' && session.cardId === cardId
      && manifest && session.targetBuildId === manifest.buildId
      && session.targetBuildNumber === manifest.buildNumber
      && session.targetFirmwareVersion === manifest.firmwareVersion
      && session.ticketSha256 === release.ticketSha256
      && imageSize > 0 && session.acknowledgedBytes === imageSize);
  }

  const UPDATE_PHASE_LABELS = Object.freeze({
    idle: '', confirming: '', preflight: 'Preparing card', sending: 'Sending signed update',
    verifying: 'Verifying update', restarting: 'Restarting card', reconnected: 'Reconnected',
    probation: 'Checking card health', valid: 'Update valid', 'kept-running': 'Kept running firmware',
  });

  const LAN_RECOVERY_BLOCKERS = Object.freeze({
    'wrong-card': 'A different card answered. Check the address for this exact card.',
    'target-mismatch': 'The card is running a different firmware build than the saved USB transfer expected.',
    'project-changed': 'The card reported a different saved project than the USB transfer expected.',
    'boot-unchanged': 'The card still reports its pre-transfer boot. Use Find connected card to inspect and release this exact card over USB, then check the network again.',
  });
  const currentUsbRecoveryBridgeLifecycle = (host, cardId) => pairedUsbRecoveryBridgeLifecycle(
    getCardBridgeState(), { host, cardId, pairedCardId: readPersistedCardIdentity()?.id },
  );

  function PreservingUpdatePanel({
    mode,
    card,
    factoryUpdateReady = false,
    cardLifecycle,
    readiness,
    release,
    recoveryOnly = false,
    recoveryInspection = null,
    onRequestInspection,
    releaseStatus,
    wifiReadbackTarget,
    wifiUpdateActive,
    onRetryRelease,
    loaderRef,
    transportRef,
    usbInspectionInvalidRef,
    acquireUsbInstall,
    onUsbReleased,
    onUsbBootstrapComplete,
    onResumeUsbWifi,
    usbJoinedHost = '',
    cardLink,
    onReconnectCard,
    reconnectHost = '',
    onFirmwareRecoveryState,
    onFirmwareSession,
    onVerificationRegion,
    canWebSerialInstall = false,
    onSwitchToUsb,
    onFactoryReset,
    alreadyOnPublishedFirmware = false,
    usbInspectionReady = false,
    usbEvidence = null,
    pairedUsbSource = null,
    onChangeUsbCard,
    usbInspectionError = '',
    onRetryUsbOpen,
    usbInspectionBusy = false,
    usbRestartInProgress = false,
  }) {
    const [usbConfirmed, setUsbConfirmed] = useState(false);
    useEffect(() => { setUsbConfirmed(false); }, [card.id, usbInspectionReady]);
    const [phase, setPhase] = useState(() => {
      const session = readFirmwareUpdateSession();
      return !recoveryOnly && session?.usbRecoveryId && session.cardId === card.id
        && ['restarting', 'pending-reboot', 'probation', 'valid'].includes(session.phase) ? 'restarting' : 'idle';
    });
    const updateInFlightRef = useRef(false);
    const [acknowledgedBytes, setAcknowledgedBytes] = useState(0);
    const [readbackBytes, setReadbackBytes] = useState(null);
    const [error, setError] = useState('');
    const [usbCheckNote, setUsbCheckNote] = useState('');
    const [usbCheckBusy, setUsbCheckBusy] = useState(false);
    const [networkCheckBusy, setNetworkCheckBusy] = useState(false);
    const networkCheckRef = useRef(null);
    const [pairingBusy, setPairingBusy] = useState(false);
    const usbCheckBusyRef = useRef(false);
    const recoveryAttemptRef = useRef(0);
    const [recoveryAttemptVersion, setRecoveryAttemptVersion] = useState(0);
    const [recoveryBlocker, setRecoveryBlocker] = useState('');
    const [rollback, setRollback] = useState(null);
    const [observedUpdateStatus, setObservedUpdateStatus] = useState(null);
    const [alternateFirmware, setAlternateFirmware] = useState(null);
    const [keptFirmware, setKeptFirmware] = useState(null);
    const rolledBackRef = useRef(false);
    const target = recoveryOnly ? card : (wifiReadbackTarget || release?.manifest);
    const olderRelease = !recoveryOnly && !wifiReadbackTarget && developmentFirmwareAheadOfRelease(
      readiness?.cardId === card?.id ? readiness : card, target,
    );
    const pairedBridgeRecoveryHost = mode === 'usb' && cardLink?.transport === 'bridge'
      && cardLink.card?.id === card.id ? cardLink.host : '';
    const discoveredUsbCard = mode === 'usb' && usbJoinedHost && cardLink?.host === usbJoinedHost
      ? cardLink.discoveredCard : null;
    const discoveredUsbCardMatches = discoveredUsbCard?.id === card.id
      && discoveredUsbCard.firmwareVersion === target?.firmwareVersion
      && discoveredUsbCard.buildId === target?.buildId
      && Number(discoveredUsbCard.buildNumber) === Number(target?.buildNumber);
    const savedUpdateSession = readFirmwareUpdateSession();
    const legacyWifiReadback = mode === 'wifi' && !wifiUpdateActive
      && isFullyAcknowledgedLegacyWifiTransfer(savedUpdateSession, release, card.id);
    const wifiReadbackRequired = mode === 'wifi' && savedUpdateSession?.cardId === card.id
      && (legacyWifiReadback || needsWifiFirmwareReadback(savedUpdateSession));
    // The selected USB card owns verification until that read finishes.
    const checkingRestartedCard = !usbCheckBusy && (phase === 'restarting' || (wifiReadbackRequired && phase === 'probation'));
    const wifiWritesBlocked = wifiUpdateActive || wifiReadbackRequired;
    const savedUsbSession = mode === 'usb' ? savedUpdateSession : null;
    const matchingUsbSession = savedUsbSession?.mode === 'usb'
      && savedUsbSession.cardId === card.id && target
      && savedUsbSession.targetBuildId === target.buildId
      && savedUsbSession.targetFirmwareVersion === target.firmwareVersion
      && savedUsbSession.targetBuildNumber === target.buildNumber;
    const writingUsb = mode === 'usb' && ['preflight', 'sending', 'verifying'].includes(phase);
    const canResumeUsbWifi = !writingUsb && !(usbRestartInProgress && checkingRestartedCard)
      && canWebSerialInstall && !recoveryOnly && matchingUsbSession
      && ['sending', 'verification-unknown', 'restarting', 'pending-reboot', 'probation', 'valid'].includes(savedUsbSession.phase);
    const usbResultUnknown = !writingUsb && matchingUsbSession
      && (recoveryOnly || ['sending', 'verification-unknown'].includes(savedUsbSession.phase)
        || (savedUsbSession.usbRecoveryId && phase === 'idle'));
    const usbRecoveryBlocksStart = !usbResultUnknown && hasPendingUsbFirmwareRecovery(card.id);
    const unresolvedUsb = usbRecoveryBlocksStart && phase === 'idle';
    const verifyingUsb = usbResultUnknown || unresolvedUsb;
    const resetAvailable = onFactoryReset && !recoveryOnly && !wifiWritesBlocked
      && !usbCheckBusy && !networkCheckBusy && ['idle', 'rolled-back'].includes(phase);
    useEffect(() => () => { networkCheckRef.current = null; }, []);
    const wifiTransferInterrupted = phase === 'idle' && mode === 'wifi' && !wifiUpdateActive && release
      && savedUpdateSession && savedUpdateSession.mode !== 'usb'
      && savedUpdateSession.cardId === card.id
      && savedUpdateSession.targetBuildId === target.buildId
      && savedUpdateSession.acknowledgedBytes < release.imageBytes.byteLength
      && ['sending', 'transfer-interrupted'].includes(savedUpdateSession.phase);
    const wifiCommitRejected = mode === 'wifi' && savedUpdateSession?.mode !== 'usb'
      && savedUpdateSession?.cardId === card.id && savedUpdateSession.targetBuildId === target?.buildId
      && savedUpdateSession.phase === 'commit-rejected';
    const savedTransferFailureMessage = {
      timeout: 'The card stopped responding during the firmware transfer.',
      'connection-lost': 'Studio lost the connection during the firmware transfer. If Chrome asks to let this site reach devices on your local network, allow it, then try again. The card keeps running its current firmware.',
    }[savedUpdateSession?.transferFailure];
    const interruptedWifiMessage = wifiTransferInterrupted
      ? `Update stopped at ${Math.round(savedUpdateSession.acknowledgedBytes / release.imageBytes.byteLength * 100)}%. ${error || savedTransferFailureMessage || 'Studio lost the transfer before it finished.'}`
      : '';
    const softwareGrantAvailable = mode === 'wifi'
      && cardSupportsSoftwareFirmwareUpdateGrant(readiness);
    // Whether this browser could actually obtain the software grant. The card
    // capability alone is not enough: the public Studio signer must be ready
    // to sign this card's exact challenge before the update can start.
    const [grantService, setGrantService] = useState({ state: 'unknown', reason: '' });
    useEffect(() => {
      if (!softwareGrantAvailable) return undefined;
      if (import.meta.env.DEV) {
        // Fixtures opt into an exact public signer response. The local Vite
        // origin has no Pages Function to sign updates, so absent a fixture it
        // must not claim readiness.
        setGrantService(window.__LW_GRANT_PROBE_RESULT_FOR_TEST__ || { state: 'unavailable', reason: 'no-grant-service' });
        return undefined;
      }
      let active = true;
      probeFirmwareUpdateGrantService().then(result => { if (active) setGrantService(result); });
      return () => { active = false; };
    }, [softwareGrantAvailable]);
    const softwareGrantBlocked = grantService.state === 'unavailable';
    const softwareGrantReady = softwareGrantAvailable && grantService.state === 'ready';
    // Once the signed release and the exact USB inspection are ready,
    // expose the ID confirmation directly. Neither transport writes on entry.
    // F40 (Adrian: "I tried to look for where you're talking about, I don't
    // quite see it"): a card that genuinely cannot take a Wi-Fi update yet
    // (F34/F35's `firmwareUpdateReady: false` bit) still resolves this panel
    // to `mode === 'wifi'`, because the door is capability-and-connection
    // gated, not readiness-gated — correctly, since the card CAN take a
    // network update once the bit clears. What was missing is a door OUT: the
    // one-time USB path (`runPreservingUsbBootstrap`) was never offered from
    // here, so a card in this state looked like a dead end.
    const cardCannotTakeWifiUpdate = mode === 'wifi' && readiness?.firmwareUpdateReady === false;
    const showConfirm = Boolean(release) && (mode === 'usb'
      ? usbInspectionReady : !alreadyOnPublishedFirmware && !cardCannotTakeWifiUpdate);
    // Once the card is verified back on the target build, the one continue
    // button goes where the owner was when the update interrupted them
    // (recorded by the footer chip, Connection Center and Setup through
    // rememberCardReturnIntent), else the journey's own destination, else
    // Patterns. Pressed, never automatic; the label names the destination.
    const verifiedBlankCard = phase === 'reconnected'
      && classifyCardReadiness(readiness, { expectedCardId: card.id }).state === 'blank';
    const continueDestination = phase === 'reconnected'
      ? verifiedBlankCard
        ? { hash: '#screen=card&section=setup', label: 'Set up lights' }
        : cardReturnDestination({ cardId: card.id, resumeDestination: 'patterns' })
      : null;
    const phaseLabel = mode === 'usb' && phase === 'verifying'
      ? 'Upload complete · checking the saved update'
      : phase === 'restarting' && savedUpdateSession?.phase === 'commit-pending'
        ? 'Checking whether the card installed the update'
        : UPDATE_PHASE_LABELS[phase] || '';
    const installedLabel = writingUsb && usbEvidence?.firmwareVersion
      ? `${usbEvidence.firmwareVersion} · ${formatFirmwareBuildLabel(usbEvidence)}`
      : keptFirmware ? `${keptFirmware.firmwareVersion} · ${formatFirmwareBuildLabel(keptFirmware)}`
      : usbResultUnknown ? 'Not verified after USB transfer' : phase === 'reconnected' && target
      ? `${target.firmwareVersion} · ${formatFirmwareBuildLabel(target)}` : card.recovering
      ? wifiTransferInterrupted ? 'Awaiting card readback' : 'Checking restarted card…'
      : `${card.firmwareVersion || 'unknown'} · ${formatFirmwareBuildLabel(card)}`;
    const targetLabel = target ? `${target.firmwareVersion} · ${formatFirmwareBuildLabel(target)}` : 'Verifying signed release…';
    const onProgress = event => {
      setAcknowledgedBytes(Number(event?.acknowledgedBytes || 0));
      if (event?.phase === 'preflight') setPhase('preflight');
      else if (event?.phase === 'sending') setPhase('sending');
      else if (event?.phase === 'verifying') setPhase('verifying');
      else if (event?.phase === 'restarting' || event?.phase === 'pending-reboot') setPhase('restarting');
      else if (event?.phase === 'probation') setPhase('probation');
      else if (event?.phase === 'valid') setPhase('restarting');
      else if (event?.phase === 'rolled-back') {
        setRollback({
          restoredBuildNumber: Number(event.restoredBuildNumber) || null,
          reason: String(event.rollbackReason || 'health-check-failed').slice(0, 96),
        });
        setPhase('rolled-back');
      }
    };

    useEffect(() => {
      if (!onFirmwareRecoveryState) return undefined;
      if (phase === 'rolled-back') {
        onFirmwareRecoveryState({ phase: 'rolled-back', reason: rollback?.reason || 'health-check-failed' });
      } else if (['preflight', 'sending', 'verifying'].includes(phase)) {
        onFirmwareRecoveryState({ phase });
      } else if (['restarting', 'probation'].includes(phase)) {
        onFirmwareRecoveryState({ phase });
      } else if (phase !== 'reconnected' && phase !== 'kept-running' && error) {
        onFirmwareRecoveryState({ phase: 'blocked', reason: recoveryBlocker || error });
      } else if (wifiTransferInterrupted) {
        onFirmwareRecoveryState({ phase: 'blocked', reason: 'transfer-interrupted' });
      } else {
        onFirmwareRecoveryState(null);
      }
      return undefined;
    }, [error, onFirmwareRecoveryState, phase, recoveryBlocker, rollback?.reason, wifiTransferInterrupted]);

    useEffect(() => {
      if (!target || usbCheckBusy) return;
      let session = readFirmwareUpdateSession();
      if (!session || session.cardId !== card.id
        || session.targetBuildId !== target.buildId
        || session.targetFirmwareVersion !== target.firmwareVersion) return;
      // The managed post-write poll or an explicit LAN check settles shared
      // recovery. A pre-existing link snapshot may predate USB ownership.
      if (session.usbRecoveryId) return;
      // Older Studio could send commit while retaining the last upload acknowledgement.
      if (legacyWifiReadback && !activeWifiUpdateCardId
        && isFullyAcknowledgedLegacyWifiTransfer(session, release, card.id)) {
        try {
          session = saveFirmwareUpdateSession({ ...session, phase: 'commit-pending' });
          onFirmwareSession?.(session);
        } catch {
          setError('Studio could not save the firmware check. Keep the card powered and reopen the updater.');
          setPhase('idle');
          return;
        }
      }
      const updateStatus = readiness?.firmwareUpdate || observedUpdateStatus || {};
      const result = correlateFirmwareUpdateRecovery(session, updateStatus, readiness || {});
      if (result.phase === 'rolled-back') {
        setRollback({ restoredBuildNumber: result.restoredBuildNumber, reason: result.reason });
        setPhase('rolled-back');
      } else if (result.phase === 'probation' && (!wifiReadbackRequired || phase === 'restarting')) {
        setPhase('probation');
      } else if (result.ok && result.phase === 'valid') {
        // A card that came back after the recovery deadline already painted the
        // timeout alert, which renders unconditionally. Clear it here or the
        // owner is shown a success and a failure for the same update at once.
        setError('');
        setUsbConfirmed(false);
        setPhase('reconnected');
        onFirmwareRecoveryState?.({ phase: 'reconnected', session, readiness, updateStatus });
        clearFirmwareUpdateSessionIfMatches(session);
      } else if (wifiReadbackRequired) {
        if (phase === 'idle' && !error) setPhase('restarting');
      } else if (phase === 'idle' && !error
        && ['restarting', 'pending-reboot', 'probation', 'valid', 'rolled-back'].includes(session.phase)) {
        setPhase(session.phase === 'probation' ? 'probation' : 'restarting');
      }
    }, [card.id, error, legacyWifiReadback, observedUpdateStatus, onFirmwareRecoveryState, onFirmwareSession,
      phase, readiness, release, target, usbCheckBusy, wifiReadbackRequired]);

    useEffect(() => {
      const session = readFirmwareUpdateSession();
      if (!session || !target || wifiReadbackRequired || session.cardId !== card.id || session.targetBuildId !== target.buildId) return undefined;
      const authority = getActiveCardTransportAuthority(readiness?.host || '')
        || getActiveCardTransportAuthority();
      if (!authority) return undefined;
      let active = true;
      readFirmwareUpdateStatus(authority)
        .then(status => { if (active) setObservedUpdateStatus(status); })
        .catch(() => {});
      return () => { active = false; };
    }, [card.id, readiness?.host, target, wifiReadbackRequired]);

    useEffect(() => {
      if (!checkingRestartedCard || !target) return undefined;
      const session = readFirmwareUpdateSession();
      if (!session || session.cardId !== card.id || session.targetBuildId !== target.buildId) return undefined;
      const configured = import.meta.env.DEV ? Number(window.__LW_PRESERVING_RECONNECT_TIMEOUT_MS__) : 0;
      const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : 45_000;
      const authorities = new Map();
      const recoveryAttempt = recoveryAttemptRef.current;
      const hosts = [
        pairedBridgeRecoveryHost,
        usbJoinedHost,
        reconnectHost,
        readiness?.host,
        readStoredCardHost(),
        ...readStoredCardHostHistory(),
        'lightweaver.local',
      ];
      const recoveryLifetime = new AbortController();
      recoverFirmwareUpdate({
        session,
        hosts,
        timeoutMs,
        connect: async (host, { expectedCardId, signal }) => {
          const probeSignal = AbortSignal.any([signal, recoveryLifetime.signal]);
          probeSignal.throwIfAborted();
          if (session.usbRecoveryId && currentUsbRecoveryBridgeLifecycle(host, expectedCardId) !== null) return;
          const authority = await connectCardTransport({ host, expectedCardId, signal: probeSignal });
          probeSignal.throwIfAborted();
          if (!authority?.connected) throw new Error(authority?.reason || 'card-unreachable');
          authorities.set(host, authority);
          return authority;
        },
        readSnapshot: async (host, { signal }) => {
          const probeSignal = AbortSignal.any([signal, recoveryLifetime.signal]);
          const read = async () => {
            probeSignal.throwIfAborted();
            const bridgeLifecycle = session.usbRecoveryId ? currentUsbRecoveryBridgeLifecycle(host, session.cardId) : null;
            if (bridgeLifecycle !== null) {
              const status = await readCardStatusEnvelope({ host, transport: 'bridge' });
              probeSignal.throwIfAborted();
              if (currentUsbRecoveryBridgeLifecycle(host, session.cardId) !== bridgeLifecycle) return null;
              return { readiness: status, updateStatus: status.firmwareUpdate, host, bridgeLifecycle };
            }
            const authority = authorities.get(host) || getActiveCardTransportAuthority(host);
            if (!authority) throw new Error('card-unreachable');
            const freshReadiness = await authority.revalidate({ signal: probeSignal });
            probeSignal.throwIfAborted();
            let updateStatus = {};
            try { updateStatus = await readFirmwareUpdateStatus(authority, { signal: probeSignal }); } catch { /* runtime-known-good fallback remains valid */ }
            probeSignal.throwIfAborted();
            return { readiness: freshReadiness, updateStatus };
          };
          return session.usbRecoveryId ? withUsbFirmwareRecoveryLock(session.cardId, read) : read();
        },
      }).then(async result => {
        if (recoveryLifetime.signal.aborted || recoveryAttempt !== recoveryAttemptRef.current || usbCheckBusyRef.current) return;
        if (result.state === 'reconnected') {
          if (session.usbRecoveryId) {
            const { host, bridgeLifecycle } = result.snapshot;
            const cleared = await withUsbFirmwareRecoveryLock(session.cardId, lock => (
              !recoveryLifetime.signal.aborted && recoveryAttempt === recoveryAttemptRef.current && !usbCheckBusyRef.current
              && readFirmwareUpdateSession()?.usbRecoveryId === session.usbRecoveryId
              && (bridgeLifecycle === undefined || currentUsbRecoveryBridgeLifecycle(host, session.cardId) === bridgeLifecycle)
              && clearFirmwareUpdateSessionIfMatches(session, { lock })
            ));
            if (!cleared || recoveryLifetime.signal.aborted) return;
          } else {
            clearFirmwareUpdateSessionIfMatches(session);
          }
          onFirmwareRecoveryState?.({ phase: 'reconnected', session, ...result.snapshot });
          setObservedUpdateStatus(result.snapshot?.updateStatus || null);
          setPhase('reconnected');
          setError('');
          setRecoveryBlocker('');
          return;
        }
        if (result.state === 'rolled-back') {
          setRollback({
            restoredBuildNumber: result.correlation?.restoredBuildNumber || null,
            reason: result.correlation?.reason || 'health-check-failed',
          });
          setPhase('rolled-back');
          return;
        }
        if (result.state === 'commit-rejected') {
          const current = readFirmwareUpdateSession();
          if (current?.phase !== 'commit-pending' || current.mode === 'usb'
            || current.cardId !== session.cardId || current.previousBootId !== session.previousBootId
            || current.ticketSha256 !== session.ticketSha256
            || current.expectedProjectHead !== session.expectedProjectHead
            || current.expectedProjectFingerprint !== session.expectedProjectFingerprint) return;
          onFirmwareSession?.(saveFirmwareUpdateSession({ ...current, phase: 'commit-rejected' }));
          setError(`The card could not finish installing the Wi-Fi update. ${result.reason}`);
          setPhase('idle');
          return;
        }
        const detail = wifiReadbackRequired
          ? result.state === 'blocked'
            ? `Studio could not verify the result of the Wi-Fi update (${result.reason}). Reconnect this exact card and check its running firmware.`
            : 'Studio could not verify the result of the Wi-Fi update. Keep the card powered and check its running firmware again.'
          : result.state === 'blocked'
            ? `Studio blocked recovery because ${result.reason}. Reconnect the exact card and review the saved project before retrying.`
            : 'Studio could not verify the restarted card in time. Keep the card powered, reconnect this exact card, and resume the preserving update check. Your saved card data was not erased.';
        setError(detail);
        setRecoveryBlocker(result.state === 'blocked' ? result.reason : '');
        setUsbConfirmed(false);
        setPhase('idle');
      }).catch(cause => {
        if (recoveryLifetime.signal.aborted || recoveryAttempt !== recoveryAttemptRef.current || usbCheckBusyRef.current) return;
        setError(cause?.message || 'Studio could not resume the saved firmware update safely.');
        setRecoveryBlocker('');
        setPhase('idle');
      });
      return () => { recoveryLifetime.abort(); };
    }, [card.id, checkingRestartedCard, onFirmwareRecoveryState, onFirmwareSession, pairedBridgeRecoveryHost,
      readiness?.host, reconnectHost, target, recoveryAttemptVersion, usbJoinedHost, wifiReadbackRequired]);

    const checkRunningFirmwareOnNetwork = async (keepRunning = false) => {
      if (!usbResultUnknown || networkCheckRef.current || usbCheckBusyRef.current) return;
      const expectedAlternate = keepRunning ? alternateFirmware : null;
      if (keepRunning && !expectedAlternate) return;
      const session = savedUsbSession;
      if (!recoveryOnly && session.ticketSha256 !== release.ticketSha256) {
        setError('The saved USB transfer no longer matches the signed firmware release.');
        return;
      }
      const observedHost = [readiness?.host, reconnectHost, readStoredCardHost()]
        .filter(Boolean).map(normalizeCardHost).find(isLocalCardHost);
      const candidates = candidateCardHosts(observedHost);
      const preferredHost = observedHost || candidates.find(isLocalCardHost);
      const hosts = [preferredHost, ...candidates];
      const check = {};
      networkCheckRef.current = check;
      setNetworkCheckBusy(true);
      setError('');
      setRecoveryBlocker('');
      setUsbCheckNote('');
      setAlternateFirmware(null);
      try {
        const currentBridge = getCardBridgeState();
        const reusableBridge = currentBridge.connected && currentBridge.verified && currentBridge.host === preferredHost;
        const bridge = !canPushDirectlyToCard() && ((reusableBridge && onReconnectCard?.(preferredHost, { background: true }))
          || onReconnectCard?.(preferredHost));
        const verify = async lock => {
          let lastSnapshot;
          const result = await recoverFirmwareUpdate({
            session,
            hosts,
            timeoutMs: 10_000,
            allowUsbAcknowledgement: Boolean(session.usbRecoveryId),
            connect: () => {}, // The user gesture above opens the bridge once; retries only read status.
            readSnapshot: async host => {
              if (networkCheckRef.current !== check) return null;
              const transport = bridge && host === preferredHost ? 'bridge' : 'direct';
              const status = await readCardStatusEnvelope({ host, transport, timeoutMs: 1500 });
              lastSnapshot = { readiness: status, updateStatus: status.firmwareUpdate, host, transport };
              return lastSnapshot;
            },
          });
          if (networkCheckRef.current !== check) return;
          const { alternate } = result;
          if (keepRunning && (!alternate || Object.keys(expectedAlternate).some(key => expectedAlternate[key] !== alternate[key]))) {
            setError('The last running firmware or project readback changed. Check this card again before keeping its current firmware.');
            return;
          }
          if (result.state === 'reconnected' || keepRunning) {
            const remembered = readPersistedCardIdentity();
            if ((remembered?.id && remembered.id !== session.cardId)
              || ((session.usbRecoveryId || readFirmwareUpdateSession()) && !clearFirmwareUpdateSessionIfMatches(session, { lock }))) {
              setError('The remembered card or saved recovery changed while Studio was checking. Review the active card before trying again.');
              return;
            }
            const { snapshot } = result;
            const { readiness: status, host, transport } = snapshot;
            persistCardIdentity({
              ...remembered, id: session.cardId, firmwareVersion: status.firmwareVersion,
              buildId: status.buildId, buildNumber: status.buildNumber,
            });
            reportCardStatusEnvelope({ host, transport, status });
            onFirmwareRecoveryState?.(keepRunning ? { phase: 'reconnected' } : { phase: 'reconnected', session, ...snapshot });
            if (keepRunning) setKeptFirmware(alternate);
            setPhase(keepRunning ? 'kept-running' : 'reconnected');
            return;
          }
          if (alternate) {
            setAlternateFirmware(alternate);
            setError('The card is running a different firmware build than the saved USB transfer expected.');
            return;
          }
          if (result.state === 'rolled-back') {
            rolledBackRef.current = true;
            setRollback({ restoredBuildNumber: result.correlation.restoredBuildNumber, reason: result.correlation.reason });
            setPhase('rolled-back');
            return;
          }
          const reason = result.state === 'timeout' && lastSnapshot
            ? correlateFirmwareUpdateRecovery(session, lastSnapshot.updateStatus || {}, lastSnapshot.readiness).reason
            : result.reason;
          setRecoveryBlocker(result.state === 'blocked' ? result.reason : '');
          setError(LAN_RECOVERY_BLOCKERS[reason]
            || 'Studio could not verify the saved USB transfer over the local network. Keep the card powered and try the network check again.');
        };
        if (session.usbRecoveryId) await withUsbFirmwareRecoveryLock(session.cardId, verify);
        else await verify();
      } catch (cause) {
        if (networkCheckRef.current === check) {
          setError(cause?.message || 'Studio could not check the running firmware over the local network.');
        }
      } finally {
        if (networkCheckRef.current === check) {
          networkCheckRef.current = null;
          setNetworkCheckBusy(false);
        }
      }
    };

    const namedUsbConfirmation = mode === 'usb' && usbInspectionReady
      && matchesPairedUsbSource({ pairedId: readPersistedCardIdentity()?.id, live: pairedUsbSource, usb: usbEvidence, target });
    const start = async (confirmedCardId = '') => {
      if (updateInFlightRef.current || phase !== 'idle' || recoveryOnly) return;
      if (activeWifiUpdateCardId || (mode === 'wifi' && (alreadyOnPublishedFirmware || wifiReadbackRequired))) return;
      if (mode === 'usb' && (!usbInspectionReady || usbEvidence?.cardId !== card.id
        || usbEvidence.source !== 'usb-flash')) return;
      if (!release || (mode === 'wifi' && !softwareGrantReady)) return;
      if (mode === 'usb') {
        if (namedUsbConfirmation) {
          if (confirmedCardId !== card.id || readPersistedCardIdentity()?.id !== card.id) {
            setError('The paired card changed. Select the intended card again. Nothing was written.');
            return;
          }
        } else if (!usbConfirmed) return;
      }
      if (hasPendingUsbFirmwareRecovery(card.id)
        || (mode === 'usb' && ['sending', 'verification-unknown'].includes(readFirmwareUpdateSession()?.phase))) {
        setError('The previous USB update result is unknown. Check the exact running firmware before another update.');
        return;
      }
      // A second click can arrive before React removes the start button.
      updateInFlightRef.current = true;
      setReadbackBytes(null);
      if (mode === 'wifi') setActiveWifiUpdate(card.id);
      let selectedPort = null;
      try {
        setError('');
        setRecoveryBlocker('');
        setPhase('preflight');
        if (mode === 'wifi') {
          const testFactory = import.meta.env.DEV && window.__LW_CREATE_FIRMWARE_UPDATER_FOR_TEST__;
          let authority = getActiveCardTransportAuthority(readiness?.host || '')
            || getActiveCardTransportAuthority();
          if (factoryUpdateReady && !testFactory) {
            // The card-page bridge proves which factory card is answering, but
            // it cannot relay update writes. Acquire the existing direct
            // transport through a fresh exact-card status read before preflight.
            const direct = await connectCardTransport({ host: reconnectHost, expectedCardId: card.id });
            if (!direct?.connected) {
              throw new Error('This browser cannot reach this card directly for a Wi-Fi update. Keep its setup page open, or use the preserving USB update.');
            }
            authority = direct;
            const status = direct.readiness || {};
            const freshFactory = classifyCardReadiness(status, { expectedCardId: card.id });
            if (direct.cardId !== card.id || direct.bootId !== readiness?.bootId
              || direct.card?.firmwareVersion !== card.firmwareVersion
              || direct.card?.buildId !== card.buildId
              || freshFactory.state !== 'blank' || freshFactory.runtimePhase !== 'factory'
              || status.firmwareUpdateReady !== true
              || status.capabilities?.firmwareUpdate?.version !== 1
              || status.capabilities.firmwareUpdate.network !== true) {
              throw new Error('The card changed since Studio opened this update. Reconnect the exact card and review its firmware before retrying.');
            }
          }
          if (!testFactory && authority?.cardId !== card.id) throw new Error('Reconnect this exact card before updating over Wi-Fi.');
          const softwareGrant = testFactory
            ? window.__LW_SOFTWARE_UPDATE_GRANT_FOR_TEST__ || {
              grantPayload: '{"test":"software-update-grant"}', grantSignature: 'A'.repeat(86),
            }
            : await requestSoftwareFirmwareUpdateGrant({ authority, release });
          const makeUpdater = testFactory || createCardFirmwareUpdater;
          const updater = makeUpdater({
            authority,
            release,
            softwareGrant,
            projectFingerprint: readiness?.projectFingerprint || '',
            onProgress,
          });
          await updater.preflight();
          onFirmwareSession?.(readFirmwareUpdateSession());
          await updater.begin();
          onFirmwareSession?.(readFirmwareUpdateSession());
          await updater.send();
          onFirmwareSession?.(readFirmwareUpdateSession());
          setPhase('verifying');
          const commit = updater.commit();
          onFirmwareSession?.(readFirmwareUpdateSession());
          await commit;
          onFirmwareSession?.(readFirmwareUpdateSession());
          setPhase('restarting');
        } else {
          const testBootstrap = import.meta.env.DEV && window.__LW_RUN_PRESERVING_USB_BOOTSTRAP_FOR_TEST__;
          if (!testBootstrap && (usbInspectionInvalidRef?.current || !loaderRef.current || !transportRef.current)) {
            throw new Error('USB inspection was interrupted. Select this exact USB card again before updating. Nothing was written.');
          }
          selectedPort = transportRef.current?.device || null;
          const beforeReset = namedUsbConfirmation ? pairedUsbSource : readiness?.cardId === card.id ? readiness : card;
          const verifyOverLan = isCh340Port(selectedPort) && beforeReset.bootId
            && beforeReset.projectHead && beforeReset.projectFingerprint
            && [reconnectHost, beforeReset.host].some(host => host && isLocalCardHost(host));
          // The installer owns this port from the first preflight read
          // through disconnect. Navigation and "restart for Wi-Fi" must
          // never reset the board in the middle of the application write.
          const releaseInstall = acquireUsbInstall();
          await withUsbFirmwareRecoveryLock(card.id, async lock => {
            let started;
            const runBootstrap = testBootstrap || runPreservingUsbBootstrap;
            await runBootstrap({
              loader: loaderRef.current,
              transport: transportRef.current,
              // A Wi-Fi identity may still be visible when the read finishes.
              // Only the held USB inspection proves the chip, size and image.
              evidence: { ...usbEvidence, installedAppOffset: 0x10000 },
              release,
              beforeWrite: () => {
                if (usbInspectionInvalidRef?.current || !loaderRef.current || !transportRef.current
                  || (namedUsbConfirmation && readPersistedCardIdentity()?.id !== card.id)) {
                  throw new Error('USB inspection was interrupted. Select this card again. Nothing was written.');
                }
                started = beginUsbFirmwareUpdateSession({
                  cardId: card.id,
                  previousBootId: beforeReset.bootId || '',
                  expectedProjectHead: beforeReset.projectHead || '',
                  expectedProjectFingerprint: beforeReset.projectFingerprint || '',
                  targetFirmwareVersion: target.firmwareVersion,
                  targetBuildId: target.buildId,
                  targetBuildNumber: target.buildNumber,
                  ticketSha256: release.ticketSha256,
                }, { lock });
                onFirmwareSession?.(started);
              },
              writeApplication: writeApplicationWithoutReset,
              resetIntoApp: resetEspIntoApp,
              disconnect: disconnectESP,
              onProgress: event => {
                setPhase(event.phase === 'updating' ? 'sending' : event.phase);
                if (Number.isSafeInteger(event.readbackBytes)) setReadbackBytes(event.readbackBytes);
                setAcknowledgedBytes(Math.round((event.progress || 0) * release.imageBytes.byteLength));
              },
            }).catch(cause => {
              if (!started) {
                // The bootstrap releases its loader even if it refuses to
                // write. A new attempt requires a fresh inspection.
                loaderRef.current = null;
                transportRef.current = null;
                if (usbInspectionInvalidRef) usbInspectionInvalidRef.current = true;
                setUsbConfirmed(false);
                onUsbReleased?.({ reinspect: true });
              }
              // A missing reset acknowledgement is inconclusive. Only a
              // complete signed digest permits the ordinary LAN readback
              // here. It still requires a new boot, exact build and project.
              if (!started || !verifyOverLan || cause?.code !== 'usb-update-verification-unknown'
                || cause.imageVerified !== true) throw cause;
            });
            onFirmwareSession?.(saveFirmwareUpdateSession({
              ...started,
              phase: 'restarting',
              acknowledgedBytes: release.imageBytes.byteLength,
            }));
          }).finally(releaseInstall);
          loaderRef.current = null;
          transportRef.current = null;
          onUsbReleased?.();
          setPhase('restarting');
          // A configured card already has a proven local route. Older
          // signed firmware cannot answer the runtime hello on its CH340.
          // Give the correlated LAN check priority and leave USB released.
          if (verifyOverLan) return;
          if (selectedPort && onUsbBootstrapComplete) {
            try { await onUsbBootstrapComplete({ port: selectedPort }); }
            catch {
              // LAN recovery runs concurrently. A legacy UART may time out
              // after LAN already verified the new boot and cleared recovery.
              const pending = readFirmwareUpdateSession();
              if (pending?.cardId === card.id && pending.targetBuildId === target.buildId && !isCh340Port(selectedPort)) {
                setError('The signed update was written and checked. Waiting for the card to reconnect.');
              }
            }
            return;
          }
          try { await onReconnectCard?.(reconnectHost); } catch { /* bounded status wait reports the actionable failure */ }
        }
      } catch (cause) {
        if (mode === 'wifi') {
          const saved = readFirmwareUpdateSession();
          onFirmwareSession?.(saved);
          if (saved?.cardId === card.id && needsWifiFirmwareReadback(saved)) {
            setPhase('restarting');
            return;
          }
        }
        if (mode === 'usb' && cause?.code === 'usb-update-verification-unknown') {
          const nestedCause = cause?.cause?.cause || cause?.cause || cause;
          const originalFailure = String(nestedCause?.message || cause?.message || 'USB transfer verification did not finish')
            .replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 180);
          const saved = readFirmwareUpdateSession();
          if (saved?.mode === 'usb' && saved.cardId === card.id && saved.targetBuildId === target?.buildId) {
            onFirmwareSession?.(saveFirmwareUpdateSession({ ...saved, phase: 'verification-unknown' }));
          }
          loaderRef.current = null;
          transportRef.current = null;
          if (usbInspectionInvalidRef) usbInspectionInvalidRef.current = true;
          onUsbReleased?.();
          setUsbConfirmed(false);
          setPhase('restarting');
          if (selectedPort && onUsbBootstrapComplete) {
            usbCheckBusyRef.current = true;
            setUsbCheckBusy(true);
            try {
              const recovery = await onUsbBootstrapComplete({ port: selectedPort });
              if (recovery?.verified) {
                setError('');
                if (!recovery.wifiReady) {
                  setUsbCheckNote('USB confirmed this exact card is running the new firmware. It already has Wi-Fi or a project; reconnect its card page to finish checking setup.');
                }
                return;
              }
            } catch (recoveryError) {
              const recoveryDetail = String(recoveryError?.message || 'same-card runtime verification did not complete')
                .replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 140);
              setPhase('idle');
              setError(`USB transfer verification did not finish (${originalFailure}). Same-card runtime recovery did not verify (${recoveryDetail}). Do not repeat the update; check the exact running firmware over USB.`);
              return;
            } finally {
              usbCheckBusyRef.current = false;
              setUsbCheckBusy(false);
            }
          }
          setPhase('idle');
          setError(`USB transfer verification did not finish (${originalFailure}). Do not repeat the update yet. Reconnect this exact card over USB to check the firmware now running.`);
          return;
        }
        setError(cause?.message || String(cause));
        setPhase('idle');
      } finally {
        updateInFlightRef.current = false;
        if (mode === 'wifi') setActiveWifiUpdate('');
      }
    };

    // The one-button card update prompt asks for the update to begin as soon as
    // the same conditions that render the start button hold. The flag is only
    // consumed then, so a grant check still loading does not eat it.
    const autostartedRef = useRef(false);
    const wifiStartButtonShown = !recoveryOnly && !usbResultUnknown && !usbRecoveryBlocksStart && !wifiWritesBlocked
      && showConfirm && phase === 'idle' && mode === 'wifi' && softwareGrantReady
      && !wifiTransferInterrupted && !wifiCommitRejected;
    useEffect(() => {
      if (autostartedRef.current || !wifiStartButtonShown) return;
      if (!consumeCardUpdateAutostart(card.id)) return;
      autostartedRef.current = true;
      start();
    });

    const resumeUsbAction = canResumeUsbWifi && phase !== 'reconnected' ? (
          <button className="btn" type="button" data-testid="preserving-usb-wifi-resume" disabled={usbCheckBusy || networkCheckBusy || usbInspectionBusy} onClick={() => {
            if (usbCheckBusyRef.current || networkCheckRef.current) return;
            usbCheckBusyRef.current = true;
            recoveryAttemptRef.current += 1;
            setRecoveryAttemptVersion(recoveryAttemptRef.current);
            setUsbCheckBusy(true);
            setError('');
            setUsbCheckNote('');
            setPhase('idle');
            void Promise.resolve().then(() => onResumeUsbWifi?.()).then(result => {
              if (result?.verified) {
                usbCheckBusyRef.current = false;
                setPhase('restarting');
                if (!result.wifiReady) setUsbCheckNote('USB confirmed this exact card is running the new firmware. It already has Wi-Fi or a project; reconnect its card page to finish checking setup.');
              }
            }).catch(cause => {
              setError(cause?.message || 'Could not verify the updated card over USB. The update result remains unknown.');
              setPhase('idle');
            }).finally(() => { usbCheckBusyRef.current = false; setUsbCheckBusy(false); });
          }}>
            {usbCheckBusy ? 'Checking card…' : usbResultUnknown ? 'Check running firmware over USB' : 'Resume Wi-Fi setup with USB'}
          </button>
        ) : null;

    return (
      <section className="card install-action-card preserving-update-panel" data-testid="preserving-update-panel" data-card-lifecycle={cardLifecycle?.state || 'unknown'} aria-live="polite">
        <div className="install-action-copy">
          <h2>{phase === 'reconnected' ? 'Update complete' : verifyingUsb ? 'Firmware verification pending' : 'On this card'}</h2>
          {unresolvedUsb ? (
            <p role="alert" className="preserving-verification-alert" ref={onVerificationRegion} tabIndex={-1}>
              <strong>Return to the original Studio window to check this card.</strong>
              {' '}Studio could not identify the earlier USB update. If that window is gone, keep your browser data and contact support before updating.
            </p>
          ) : !usbResultUnknown && <p><strong>Keeps Wi-Fi, project, patterns, wiring, and settings.</strong></p>}
          <dl className="card-acknowledged-facts" data-testid={mode === 'usb' && usbInspectionReady ? 'install-card-identity' : undefined}>
            <dt>Card</dt><dd>{card.id}</dd>
            {mode === 'usb' && usbInspectionReady && <><dt>Hardware</dt><dd>ESP32-S3 · 16 MB</dd></>}
            <dt>{writingUsb ? 'Before update' : 'Installed'}</dt>
            <dd className={usbResultUnknown ? 'preserving-installed-recovery' : ''}>
              {usbResultUnknown ? <div className="preserving-usb-recovery" data-testid="preserving-usb-recovery" ref={onVerificationRegion} role="group" aria-label="Verify running firmware" tabIndex={-1}>
                <strong>{installedLabel}</strong>
                <p role={error ? 'alert' : 'status'}>{error && error !== USB_RESULT_UNKNOWN_MESSAGE
                  ? error
                  : 'Check the firmware running on this card before updating again.'}</p>
                {phase !== 'rolled-back' && <button className="btn primary" type="button" disabled={networkCheckBusy || usbCheckBusy || usbInspectionBusy} onClick={() => checkRunningFirmwareOnNetwork()}>
                  {networkCheckBusy ? 'Checking card over the local network…' : 'Check running firmware over local network'}
                </button>}
                {alternateFirmware && (
                  <>
                    <p>The card is running {alternateFirmware.firmwareVersion} · {formatFirmwareBuildLabel(alternateFirmware)}. The previous transfer is still unverified.</p>
                    <button className="btn" type="button" onClick={() => checkRunningFirmwareOnNetwork(true)} disabled={networkCheckBusy || usbCheckBusy || usbInspectionBusy}>Keep running firmware</button>
                  </>
                )}
                {resumeUsbAction}
              </div> : installedLabel}
            </dd>
            {phase !== 'reconnected' && !(unresolvedUsb && release) && <>
            <dt>{recoveryOnly ? 'USB transfer target' : verifyingUsb ? 'Signed release' : olderRelease ? 'Older release' : 'New'}</dt>
            <dd className="preserving-release-fact">
              <span>{!recoveryOnly && !wifiReadbackTarget && releaseStatus?.state === 'error' ? 'Update unavailable' : targetLabel}</span>
              {!recoveryOnly && (!wifiReadbackTarget || release?.manifest.buildId === wifiReadbackTarget.buildId) && (
                <div className={`preserving-release-status ${verifyingUsb && release ? 'pending' : releaseStatus?.state || 'loading'}`} role="status" data-testid="preserving-release-status">
                  {release && (olderRelease ? 'Installing this release replaces the newer development firmware.' : verifyingUsb ? 'Release signature verified' : 'Verified official update')}
                  {releaseStatus?.state === 'error' && <>
                    <span>Signed preserving update could not be verified. {releaseStatus.error}</span>
                    <button className="btn" type="button" onClick={onRetryRelease}>Retry official firmware</button>
                  </>}
                </div>
              )}
            </dd>
            </>}
          </dl>
          {(readiness?.projectHead || (unresolvedUsb && release)) && phase === 'idle' && <details className="preserving-update-details">
            <summary>Update details</summary>
            {unresolvedUsb && release && <p>Signed release · {targetLabel}</p>}
            {readiness?.projectHead && <p>Project head: {readiness.projectHead}</p>}
          </details>}
        </div>
        {wifiUpdateActive && !wifiReadbackRequired && phase === 'idle' && (
          <p role="status">The Wi-Fi update is still in progress.</p>
        )}
        {!recoveryOnly && !usbResultUnknown && !usbRecoveryBlocksStart && !wifiWritesBlocked
          && !showConfirm && phase === 'idle' && (mode === 'usb' || release) && (
          <div className="preserving-update-choice">
            {mode === 'usb' && !usbInspectionReady ? (
              <p className="preserving-update-notice" role={usbInspectionError ? 'alert' : 'status'} data-testid="preserving-usb-inspection-required">
                {usbInspectionError || (usbInspectionBusy ? 'Checking this USB card…' : 'Select and verify this exact USB card before updating.')}
              </p>
            ) : mode === 'wifi' && alreadyOnPublishedFirmware ? (
              <p className="preserving-update-notice" role="status" data-testid="preserving-update-current-build">
                The reported firmware revision matches the signed release.
              </p>
            ) : cardCannotTakeWifiUpdate ? (
              <p className="preserving-update-notice" role="status" data-testid="preserving-update-usb-required-notice">
                This card needs USB for this update. Future updates can use Wi-Fi.
              </p>
            ) : mode === 'usb' ? <p>Keep the USB cable connected during the update.</p> : null}
            {onRetryUsbOpen && (
              <button type="button" className="btn-lg" onClick={onRetryUsbOpen}>Try USB again</button>
            )}
            {(mode === 'usb' && !usbInspectionReady) || (mode === 'wifi' && alreadyOnPublishedFirmware) ? null : cardCannotTakeWifiUpdate && canWebSerialInstall ? (
              <button
                className="btn-lg"
                type="button"
                data-testid="preserving-update-primary-action"
                onClick={onSwitchToUsb}
              >
                Continue with USB
              </button>
            ) : cardCannotTakeWifiUpdate ? (
              <p className="preserving-update-usb-unavailable">USB update needs Chrome or Edge on a computer.</p>
            ) : null}
            {mode === 'wifi' && (alreadyOnPublishedFirmware || !cardCannotTakeWifiUpdate) && canWebSerialInstall && <details className="preserving-update-details preserving-update-alternative">
              <summary>Need another way?</summary>
              <button className="btn" type="button" data-testid="preserving-update-secondary-action" onClick={onSwitchToUsb}>{alreadyOnPublishedFirmware ? 'Reinstall this build over USB while keeping card data' : 'Use USB instead'}</button>
            </details>}
          </div>
        )}
        {!recoveryOnly && !usbResultUnknown && !usbRecoveryBlocksStart && !wifiWritesBlocked && showConfirm && phase === 'idle' && (
          <div className="install-confirm-action">
            {mode === 'wifi' ? (
              <>
                {softwareGrantReady && <p>Studio securely binds this signed update to this exact card, project, and browser session.</p>}
                {softwareGrantReady && <button className="btn-lg" type="button" onClick={start}>
                  {wifiTransferInterrupted || wifiCommitRejected ? 'Retry Wi-Fi update' : 'Start secure Wi-Fi update'}
                </button>}
                {grantService.state === 'unknown' && softwareGrantAvailable && <p role="status">Checking secure update authorization…</p>}
                {!softwareGrantAvailable && <p role="status">This card cannot authorize a Wi-Fi update through Studio. Use USB in Chrome or Edge on a computer.</p>}
                {softwareGrantBlocked && softwareGrantAvailable && (
                  <div className="preserving-grant-status" role="status" data-testid="software-grant-blocked">
                    <span>{grantService.reason === 'no-grant-service'
                      ? 'This Studio has no firmware update service. Open led.mandalacodes.com for Wi-Fi updates.'
                      : 'Studio cannot reach its firmware update service for Wi-Fi updates.'}</span>
                    <button className="btn" type="button" onClick={() => {
                      setGrantService({ state: 'unknown', reason: '' });
                      void probeFirmwareUpdateGrantService().then(setGrantService);
                    }}>Check again</button>
                  </div>
                )}
                {canWebSerialInstall && !(error && factoryUpdateReady) && <button className={softwareGrantBlocked || !softwareGrantAvailable ? 'btn-lg' : 'btn'} type="button" onClick={() => {
                  setError('');
                  onSwitchToUsb?.();
                }}>{softwareGrantBlocked || !softwareGrantAvailable ? 'Continue with USB' : 'Use USB instead'}</button>}
              </>
            ) : (
              <>
                <p>Keep USB connected until the card restarts.</p>
                {namedUsbConfirmation ? (
                  <button className="btn-lg" type="button" data-testid="confirm-paired-usb-update" onClick={() => start(card.id)}>
                    {olderRelease ? 'Install older release on' : target.buildNumber === pairedUsbSource.buildNumber ? 'Reinstall on' : 'Update'} {card.id}
                  </button>
                ) : <>
                  <label className="preserving-usb-confirm">
                    <input type="checkbox" checked={usbConfirmed} onChange={event => setUsbConfirmed(event.target.checked)} />
                    <span>I confirm the selected USB card is Lightweaver card {card.id}.</span>
                  </label>
                  <button className="btn-lg" type="button" disabled={!usbConfirmed} onClick={() => start()}>{olderRelease ? 'Install older release and keep card data' : 'Start preserving update'}</button>
                </>}
              </>
            )}
          </div>
        )}
        {phaseLabel && phase === 'sending' && release ? (
          <ProgressRail
            testId="preserving-update-progress"
            label={phaseLabel}
            value={release.imageBytes.byteLength > 0
              ? acknowledgedBytes / release.imageBytes.byteLength
              : null}
            caption={`${fmtSize(acknowledgedBytes)} of ${fmtSize(release.imageBytes.byteLength)} acknowledged by the card`}
          />
        ) : phase === 'verifying' && mode === 'usb' && release && readbackBytes !== null ? (
          <ProgressRail
            testId="preserving-readback-progress"
            label={phaseLabel}
            value={readbackBytes / release.imageBytes.byteLength}
            caption={`${fmtSize(readbackBytes)} of ${fmtSize(release.imageBytes.byteLength)} read from the card`}
          />
        ) : phaseLabel ? (
          <div className="install-release ready" role="status">
            <strong>{phaseLabel}</strong>
            {phase === 'reconnected' && <span> to Card {card.id} on firmware {targetLabel}</span>}
            {phase === 'kept-running' && <span>. The original USB transfer remains unverified.</span>}
          </div>
        ) : null}
        {!usbResultUnknown && resumeUsbAction}
        {usbCheckNote && <p role="status">{usbCheckNote}</p>}
        {mode === 'usb' && usbJoinedHost && phase !== 'reconnected' && (
          <div className="install-confirm-action">
            <p>USB confirmed this card joined Wi-Fi. Open its local page to verify the running update and continue.</p>
            <button className="btn-lg" type="button" onClick={() => {
              const opened = onReconnectCard?.(usbJoinedHost);
              if (!opened) setError('The card page could not open. Allow the popup, then open this same card again. The saved update can still be checked over USB.');
              else setError('');
            }}>Open card at {usbJoinedHost}</button>
            {discoveredUsbCard && !readPersistedCardIdentity()?.id && (
              discoveredUsbCardMatches ? (
                <button className="btn-lg" type="button" disabled={pairingBusy} onClick={async () => {
                  setPairingBusy(true);
                  const result = await pairDiscoveredCard(cardLink, { expectedCard: {
                    id: card.id, firmwareVersion: target.firmwareVersion,
                    buildId: target.buildId, buildNumber: target.buildNumber,
                    host: usbJoinedHost,
                  } });
                  setPairingBusy(false);
                  if (!result.ok) setError(result.message || 'Studio could not connect to this card. Open its page and try again.');
                  else setError('');
                }}>Connect this card</button>
              ) : <p role="alert">The card page answered with a different card or firmware build. Reconnect the USB card you selected before continuing.</p>
            )}
          </div>
        )}
        {continueDestination && (
          <button
            className="btn-lg"
            type="button"
            data-testid="preserving-update-continue"
            onClick={() => {
              clearCardReturnIntent();
              window.location.hash = continueDestination.hash;
            }}
          >
            {continueDestination.label}
          </button>
        )}
        {wifiTransferInterrupted ? (
          <div className="install-check-error" role="alert">
            <p>{interruptedWifiMessage}</p>
            <p>{card.recovering ? 'Reconnect this card, then retry the Wi-Fi update.' : 'Retrying starts a new Wi-Fi transfer.'}</p>
            {card.recovering && <button className="btn" type="button" onClick={() => {
              onReconnectCard?.(reconnectHost || readStoredCardHost() || 'lightweaver.local');
            }}>Reconnect card</button>}
          </div>
        ) : (error || (wifiCommitRejected && phase === 'idle')) && !usbResultUnknown && (
          <div className="install-check-error" role="alert">
            {error || 'The card could not finish installing the Wi-Fi update. Retrying starts a new transfer.'}
          </div>
        )}
        {wifiReadbackRequired && phase === 'idle' && error && <button className="btn" type="button" onClick={() => {
          setError('');
          setRecoveryBlocker('');
          setPhase('restarting');
        }}>Check running firmware</button>}
        {error && !wifiWritesBlocked && factoryUpdateReady && mode === 'wifi' && canWebSerialInstall && (
          <button className="btn" type="button" data-testid="preserving-update-usb-after-error" onClick={() => {
            setUsbConfirmed(false);
            setError('');
            onSwitchToUsb?.();
          }}>Continue with USB</button>
        )}
        {rollback && (
          <div className="install-check-error" role="alert">
            <strong>Update rolled back.</strong> The card restored Build {rollback.restoredBuildNumber || 'unknown'}. Reason: {rollback.reason}.
          </div>
        )}
        {(resetAvailable || (recoveryInspection && !usbCheckBusy && !networkCheckBusy && phase === 'idle')) && (
          mode === 'wifi' || usbInspectionReady || onRetryUsbOpen || verifyingUsb || recoveryInspection ? (
            <details className="preserving-update-details preserving-update-alternative" onToggle={event => {
              if (event.currentTarget.open && recoveryInspection) onRequestInspection?.();
            }}>
              <summary>Other recovery options</summary>
              {recoveryInspection}
              {mode === 'usb' && usbInspectionReady && <button type="button" className="btn" onClick={onChangeUsbCard}>Change connected card</button>}
              {resetAvailable && <>
                {verifyingUsb && <p>Factory reset erases the card’s projects, Wi-Fi and settings. It won’t verify this update.</p>}
                <button type="button" className="btn btn-erase" onClick={onFactoryReset}>Factory reset and reinstall</button>
              </>}
            </details>
          ) : <button type="button" className="btn btn-erase" onClick={onFactoryReset}>Factory reset and reinstall</button>
        )}
      </section>
    );
  }

  function UsbRecoveryOptions({ label, verified, failed, requested, request, retry, reinstall, reset }) {
    const details = useRef(null);
    const pending = useRef(null);
    const [approved, setApproved] = useState(null);
    const toggle = async ({ currentTarget }) => {
      pending.current = null;
      setApproved(null);
      if (!currentTarget.open || verified || requested) return;
      // A chooser needs a fresh click after verification. With one existing
      // grant we can wait for the actual choice before downloading either image.
      const port = await singleGrantedEspPort();
      if (currentTarget !== details.current || !currentTarget.open) return;
      if (port) setApproved(port);
      else request(true);
    };
    useEffect(() => {
      if (!pending.current) return;
      if (!details.current?.open || failed) { pending.current = null; return; }
      if (!verified) return;
      const port = pending.current;
      pending.current = null;
      if (port.connected !== false) void reinstall({ suppliedPort: port });
    }, [verified, failed, reinstall]);
    return (
      <details className="preserving-update-details preserving-update-alternative" ref={details} onToggle={toggle}>
        <summary>Need another way?</summary>
        {verified || (approved && !requested && !failed) ? (
          <button className="btn" type="button" onClick={() => {
            if (verified) { void reinstall(); return; }
            pending.current = approved;
            request(true);
          }}>{label}</button>
        ) : failed ? (
          <div role="status">
            <span>Studio couldn't verify the download for USB reinstall.</span>
            <button className="btn" type="button" onClick={retry}>Retry official firmware</button>
          </div>
        ) : <span role="status">Checking the signed USB download…</span>}
        <button className="btn btn-erase" type="button" onClick={reset}>Factory reset and reinstall</button>
      </details>
    );
  }

  // Card has a focusable page heading of its own. Use it for the current
  // task, and restore the default when a different panel takes over.
  function InstallTaskTitle({ onTitle, children, embedded }) {
    React.useLayoutEffect(() => {
      if (!onTitle) return;
      onTitle(children);
      return () => onTitle('');
    }, [onTitle, children]);
    const Heading = embedded ? 'h2' : 'h1';
    return onTitle ? null : <Heading>{children}</Heading>;
  }

  function AutomaticInstallScreen({ cardLink = {}, cardLifecycle = null, firmwareReleaseManifest = null, firmwareReleasePending = false, onFirmwareRecoveryState, onVerificationRegion, onTitle, onConnectCard, onOpenCardSettings, onUsbSetupChecked, onCommissioningComplete, onReturnToConnection, persistCurrentProjectToBrowser, embedded = false, updateIntent = false, newCard = false }) {
    const { serializeProject, flushProjectAutosave, markProjectPersisted, projectLifecycle } = useProject();
    const capabilities = detectInstallerCapabilities();
    // From a blank card to a saved piece playing (docs/blank-card-path.md).
    // Its state lives outside this screen, which can be rebuilt mid-restart.
    const piece = usePieceSetup();
    const piecePhase = piece.setup.phase;
    const [plainInstall, setPlainInstall] = useState(false);
    const pieceTitle = useCallback(({ children }) => <InstallTaskTitle embedded={embedded} onTitle={onTitle}>{children}</InstallTaskTitle>, [embedded, onTitle]);
    const [pieceBusy, setPieceBusy] = useState(false);
    const [pieceFound, setPieceFound] = useState(0);
    const [pieceAutoJoin, setPieceAutoJoin] = useState(false);
    useEffect(() => () => {
      // A run that is still waiting for the card goes on without this screen.
      if (!pieceRunActive() && getPieceSetup().phase) leavePieceSetup();
    }, []);
    const preservingFixture = import.meta.env.DEV ? window.__LW_PRESERVING_UPDATE_FIXTURE__ || null : null;
    const handoff = nextCardConnectionAction({ intent: 'blank-card', capabilities });
    const [releaseState, setReleaseState] = useState({ state: 'loading', release: null, error: '' });
    const [updateReleaseState, setUpdateReleaseState] = useState({ state: 'loading', release: null, error: '' });
    const [reinstallRequested, setReinstallRequested] = useState(false);
    const [cardState, setCardState] = useState({ state: 'idle', hardware: null, error: '' });
    const [eraseConfirmed, setEraseConfirmed] = useState(false);
    const [factoryResetTarget, setFactoryResetTarget] = useState(newCard ? '' : null);
    const resetSourceRef = useRef(null);
    // A new card is set up from the cable, whichever card is connected. The
    // connected one is never the target, and no open design is sent to the new
    // one: what goes on it is asked at the end.
    const [newCardJoined, setNewCardJoined] = useState(null);
    const [skipNewCardResume, setSkipNewCardResume] = useState(false);
    const connectedCardId = isCardLinkConnected(cardLink) ? cardLink.card?.id || '' : '';
    const factoryReset = factoryResetTarget !== null;
    const [progress, setProgress] = useState(0);
    const [installState, setInstallState] = useState('idle');
    const [releaseAttempt, setReleaseAttempt] = useState(0);
    // These fields belong only to this mounted form, never the project/session.
    const [wifiSsid, setWifiSsid] = useState('');
    const [wifiPassword, setWifiPassword] = useState('');
    const [wifiPasswordVisible, setWifiPasswordVisible] = useState(false);
    const [wifiOpenNetwork, setWifiOpenNetwork] = useState(false);
    const [wifiStatus, setWifiStatus] = useState({ state: 'idle', message: '' });
    const [usbHelloNote, setUsbHelloNote] = useState('');
    // A card that answered over USB and said that it holds no piece.
    const [usbEmptyCardId, setUsbEmptyCardId] = useState('');
    // The card the USB hello just identified, kept so a card that is already on
    // Wi-Fi can offer "Change Wi-Fi over USB" without asking the cable again.
    const [usbHelloCard, setUsbHelloCard] = useState(null);
    const [wifiPageError, setWifiPageError] = useState('');
    const [wifiNetworks, setWifiNetworks] = useState([]);
    const [preservingUsbStationHost, setPreservingUsbStationHost] = useState('');
    const wifiSessionRef = useRef(null);
    const wifiInstallRef = useRef(null);
    const wifiBusyRef = useRef(false);
    const pendingSetupSaveRef = useRef(null);
    const pieceFlowRef = useRef(null);
    const savingSetupRef = useRef(false);
    const preservingUsbRuntimeVerifiedRef = useRef(false);
    const [preservingUsbRuntimeVerified, setPreservingUsbRuntimeVerified] = useState(false);
    // F40: an explicit "Update once over USB instead" choice from the
    // preserving panel wins over the wifi/usb resolution below, for as long
    // as this screen stays mounted. See `preservingMode` further down.
    const [preferUsbUpdate, setPreferUsbUpdate] = useState(false);
    const [selectedUsbUpdateCard, setSelectedUsbUpdateCard] = useState(null);
    const [resumeUsbBusy, setResumeUsbBusy] = useState(false);
    const resumeUsbBusyRef = useRef(false);
    const [commissioning, setCommissioning] = useState(readCardCommissioning);
    // Only a flow present at mount represents an interrupted install. A new
    // flow written by this mounted installer must retain its active USB UI.
    const [interruptedInstallFlowId] = useState(() => {
      const flow = readCardCommissioning();
      return flow?.source === 'web-serial' && flow.stage === 'install-safely' ? flow.flowId : '';
    });
    const [selectedStage, setSelectedStage] = useState(() => {
      // A Card Home update click selects the release step without changing a
      // saved commissioning flow. Ordinary visits still resume that flow.
      if (updateIntent) return 'install-safely';
      if (newCard) return 'connect-card';
      const stage = readCardCommissioning()?.stage;
      return interruptedInstallFlowId || stage === 'set-up-card' || stage === 'check-lights' ? stage : 'connect-card';
    });
    // `selectedStage` was read from the stored flow ONCE, at mount, and then
    // never again — a second store of the flow's own stage, reconciled never.
    // Declining the light check ("No, restore working setup") rolls the flow
    // back to `set-up-card`, but the shell kept showing `check-lights`, so the
    // owner was left standing on the step they had just refused, with a stale
    // restore-lease error as the only feedback and no way back to the restore.
    // The flow already announces every write; the shell just was not listening.
    const observedFlowStageRef = useRef(readCardCommissioning()?.stage || '');
    useEffect(() => {
      const follow = () => {
        const stage = readCardCommissioning()?.stage || '';
        if (stage === observedFlowStageRef.current) return;
        observedFlowStageRef.current = stage;
        // A deliberate stage selection still wins for as long as the flow
        // stays put; this only moves the view when the FLOW moved.
        if (stage === 'set-up-card' || stage === 'check-lights') setSelectedStage(stage);
      };
      window.addEventListener(CARD_COMMISSIONING_CHANGED_EVENT, follow);
      return () => window.removeEventListener(CARD_COMMISSIONING_CHANGED_EVENT, follow);
    }, []);
    // Reading the version stored on the card is a slow serial scan that runs
    // after the card is already found, so the connect step never waits on it.
    // `bytesRead`/`totalBytes` ride along so the rail can print the real
    // figure under the percentage. Studio only ever shows a number it was
    // given: before the first progress callback there is no size, and the
    // rail says so by sweeping rather than by claiming 0%.
    const [usbFirmwareRead, setUsbFirmwareRead] = useState({ state: 'idle', progress: 0, bytesRead: 0, totalBytes: 0 });
    const [usbInspectionReleasedForSetup, setUsbInspectionReleasedForSetup] = useState(false);
    const bootAreaErased = cardState.state === 'ready' && cardState.bootAreaErased === true;
    // History is useful before choosing a port. After inspection only the
    // selected card's measured firmware or an exact live link can speak for it.
    const installedFirmware = useMemo(() => {
      // The same board can come back with its boot regions erased. Its old
      // version no longer describes it. A failed or partial read is distinct.
      if (bootAreaErased) return null;
      const saved = readFirmwareUpdateSession();
      if (saved?.mode === 'usb' && ['sending', 'verification-unknown'].includes(saved.phase)) return null;
      const inspected = cardState.state === 'ready';
      const live = isCardLinkConnected(cardLink)
        && (!inspected || cardLink.card?.id === cardState.hardware?.cardId);
      // A chip ID or an image stored in app0 cannot establish what booted.
      return resolveInstalledFirmware({
        linkedCard: live ? cardLink.card : null,
        rememberedCard: inspected ? null : readPersistedCardIdentity(),
        hardware: cardState.hardware,
      });
    }, [bootAreaErased, cardLink, cardState.hardware, cardState.state]);
    const updatePlan = useMemo(() => describeFirmwareUpdate({
      installed: installedFirmware,
      available: releaseState.state === 'ready' ? releaseState.release.manifest : null,
    }), [installedFirmware, releaseState]);
    useEffect(() => {
      const report = cardState.usbReport;
      if (!report) return;
      const forget = () => setCardState(previous => previous.usbReport === report
        ? { ...previous, usbReport: null } : previous);
      if (!report.current(cardLink)) { forget(); return; }
      const disconnected = event => { if ((event.port || event.target) === report.port) forget(); };
      navigator.serial?.addEventListener?.('disconnect', disconnected);
      return () => navigator.serial?.removeEventListener?.('disconnect', disconnected);
    }, [cardState.usbReport, cardLink]);
    // The footer lives in the shell. Tell it the same identity this panel
    // already printed, including through the USB write — inspection is cleared
    // when flashing starts, but the card on the desk has not become unknown.
    useEffect(() => {
      // A fresh exact runtime hello outranks the older ROM image inspected
      // before the update. Keep that USB proof visible while this screen owns
      // the session; it does not make the Wi-Fi transport connected.
      if (preservingUsbRuntimeVerified) return;
      if (cardState.state === 'ready') reportInstallFirmwareEvidence(installedFirmware);
      else clearInstallFirmwareEvidence({ preserveVerification: true });
    }, [cardState.state, installedFirmware, preservingUsbRuntimeVerified]);
    useEffect(() => () => clearInstallFirmwareEvidence({ preserveVerification: true }), []);
    const updateReadiness = preservingFixture?.readiness || cardLink?.readiness || null;
    const connectedCardCandidate = preservingFixture?.card || cardLink?.card || null;
    // A card already running the published release has nothing to update TO.
    // Keep it on the preserving card-software panel and hide the Wi-Fi update
    // action; dropping this card from connectedUpdateCard below exposes the
    // destructive factory installer as soon as the signed manifest resolves.
    const verifiedUpdateRelease = updateReleaseState.state === 'ready' ? updateReleaseState.release : null;
    const publishedManifest = verifiedUpdateRelease?.manifest;
    const alreadyOnPublishedFirmware = Boolean(
      publishedManifest?.buildId
      && String(updateReadiness?.buildId || '').trim() === String(publishedManifest.buildId).trim(),
    );
    // F34/F35 (Adrian, 2026-09-09, Studio build 1777, card lw-b0fe81f61b44
    // firmware 1548): the identity row and the footer chip both read
    // Connected, with an exact "1548 → 1759" build diff — a genuine, reached
    // card that advertises `capabilities.firmwareUpdate.network: true` — and
    // pressing "Update card" still opened on "Studio can't reach the
    // Lightweaver card it remembers" stacked above the destructive USB
    // eraser, never the preserving Wi-Fi panel.
    //
    // Root cause: `cardSupportsNetworkFirmwareUpdate` (firmwareUpdatePlan.js)
    // additionally requires `readiness.firmwareUpdateReady !== false` — a
    // LIVE bit meaning "a write is safe to start this instant" (firmware:
    // LightweaverProvisioningPolicy.h `firmwareUpdateReady`, gated on
    // `storageReadable`), not "can this card ever be offered the door". The
    // real card answers this bit false while otherwise `runtimePhase:
    // 'ready'`, `commandReady: true`, `knownGoodProject: true` and fully
    // commissioned (verified live via `curl` against 192.168.18.70, both
    // before and after this fix — the bit is genuinely false on this
    // hardware, not stale bridge-relayed data). Gating the WHOLE preserving
    // door on that transient bit silently dropped a reachable, connected,
    // capable card into the one-time destructive reinstall instead — and
    // because `preservingMode` below never resolved, the "awaiting
    // remembered card" timer (further down) eventually timed out and
    // printed a false "can't reach" over a card the footer, at the very same
    // instant, correctly called Connected.
    //
    // The fix: the door is capability-and-connection gated, not
    // readiness-gated. "This card CAN take a network update, and Studio is
    // genuinely connected to it" is the durable fact that decides which
    // panel renders; PreservingUpdatePanel already has its own path for "not
    // authorized to write yet" (secure software authorization or a preserving
    // USB exit), so a card that is capable but not immediately ready still
    // lands on the correct door instead of never seeing it at all.
    const cardAdvertisesNetworkUpdate = Boolean(
      updateReadiness?.capabilities?.firmwareUpdate?.version === 1
      && updateReadiness.capabilities.firmwareUpdate.network === true,
    );
    const cardLinkIsConnected = Boolean(preservingFixture) || isCardLinkConnected(cardLink);
    const bridge = cardLink?.state === 'connected-bridge' ? getCardBridgeState() : null;
    const factoryUpdateReady = factoryCardReadyForNetworkFirmwareUpdate(cardLink, {
      bridgePageOpen: Boolean(bridge?.open),
      bridge,
    });
    const connectedUpdateCard = cardAdvertisesNetworkUpdate && (cardLinkIsConnected || factoryUpdateReady)
      && connectedCardCandidate
      ? { ...connectedCardCandidate, bootId: updateReadiness.bootId, projectHead: updateReadiness.projectHead,
        projectFingerprint: updateReadiness.projectFingerprint }
      : null;
    const usbUpdateCard = (cardState.state === 'ready' || cardState.state === 'reconnecting')
      && cardState.hardware?.source === 'usb-flash'
      ? normalizeFirmwareUpdateCard(cardState.hardware)
      : null;
    // Keep the exact recovery identity for this screen mount. A successful
    // reconnect clears the redacted browser session immediately, but the
    // completed panel must stay mounted long enough to report the correlated
    // card and firmware instead of falling back to the destructive installer.
    const wifiUpdateActive = Boolean(useSyncExternalStore(subscribeWifiUpdate, wifiUpdateSnapshot));
    // A second tab can add an unreadable marker while both reads of the
    // session return null. Refresh even then so the current-build summary
    // cannot hide the pending verification.
    const [recoveryRecord, setRecoveryRecord] = useState(() => ({ session: readFirmwareUpdateSession() }));
    const rememberFirmwareSession = useCallback(session => { if (session) setRecoveryRecord({ session }); }, []);
    useEffect(() => subscribeToUsbFirmwareRecovery(() => setRecoveryRecord({ session: readFirmwareUpdateSession() })), []);
    const savedRecoverySession = readFirmwareUpdateSession();
    const recoverySession = savedRecoverySession || recoveryRecord.session;
    const readbackIdentity = needsWifiFirmwareReadback(recoverySession) ? recoverySession : null;
    const { targetBuildId, targetBuildNumber, targetFirmwareVersion } = readbackIdentity || {};
    const wifiReadbackTarget = useMemo(() => targetBuildId ? {
      buildId: targetBuildId, buildNumber: targetBuildNumber, firmwareVersion: targetFirmwareVersion,
    } : null, [targetBuildId, targetBuildNumber, targetFirmwareVersion]);
    const wifiReadbackPending = needsWifiFirmwareReadback(savedRecoverySession) || (!wifiUpdateActive
      && isFullyAcknowledgedLegacyWifiTransfer(savedRecoverySession, verifiedUpdateRelease, savedRecoverySession?.cardId));
    const publishedRecoveryMatches = recoverySession && publishedManifest
      && recoverySession.targetBuildId === publishedManifest.buildId
      && recoverySession.targetFirmwareVersion === publishedManifest.firmwareVersion
      && recoverySession.targetBuildNumber === publishedManifest.buildNumber
      && (!recoverySession.usbRecoveryId || recoverySession.ticketSha256 === verifiedUpdateRelease.ticketSha256);
    const recoveryOnly = Boolean(recoverySession?.usbRecoveryId && !publishedRecoveryMatches);
    const recoveryCard = recoverySession && (recoveryOnly || publishedRecoveryMatches || wifiReadbackTarget)
      ? normalizeFirmwareUpdateCard({
          cardId: recoverySession.cardId,
          firmwareVersion: recoverySession.targetFirmwareVersion,
          buildId: recoverySession.targetBuildId,
          buildNumber: recoverySession.targetBuildNumber,
          bootId: recoverySession.previousBootId,
          projectHead: recoverySession.expectedProjectHead,
          projectFingerprint: recoverySession.expectedProjectFingerprint,
          recovering: true,
        })
      : null;
    // A network connection is not a receipt for an earlier USB transfer.
    // Keep its verification actions available even if Wi-Fi returns first.
    const uncertainUsbRecovery = recoveryCard && recoverySession.mode === 'usb'
      && (recoveryOnly || Boolean(savedRecoverySession?.usbRecoveryId) || ['sending', 'verification-unknown'].includes(recoverySession.phase));
    const preservingMode = wifiReadbackPending ? 'wifi' : factoryReset || piecePhase ? '' : preservingFixture?.mode
      || (uncertainUsbRecovery ? 'usb'
        : preferUsbUpdate && (connectedUpdateCard || usbUpdateCard || selectedUsbUpdateCard) ? 'usb'
        : connectedUpdateCard ? 'wifi'
          // A missing or slow update ticket must not turn a recognized USB
          // card into an erase prompt. Only the write needs that ticket.
          : usbUpdateCard ? 'usb'
            : recoveryCard ? (recoverySession.mode === 'usb' ? 'usb' : 'wifi') : '');
    const preservingCard = (recoverySession?.mode === 'usb'
      || (wifiReadbackPending && connectedUpdateCard?.id !== recoverySession?.cardId) ? recoveryCard : null)
      || connectedUpdateCard || selectedUsbUpdateCard || usbUpdateCard
      || (preservingFixture?.mode === 'usb' ? preservingFixture.card : null)
      || recoveryCard;
    // A browser that remembers a configured card it has actually reached
    // before must not headline the destructive factory installer while the
    // card link is still settling — "Find connected card" over the erase
    // sentence used to be the FIRST thing shown a few seconds after a power
    // cycle, while the link was still reconnecting and about to resolve into
    // the correct preserving update. Bound the wait by the same connect
    // timeout the link itself uses (CARD_LINK_CONNECT_TIMEOUT_MS).
    //
    // Gated on a remembered HOST, not merely a remembered identity: an
    // identity paired only over USB (or seeded without ever reaching a card
    // over Wi-Fi) has no address to settle against, so there is nothing
    // worth a holding screen for — it keeps today's factory-first screen
    // immediately, unaffected.
    const rememberedCardIdentity = useMemo(() => readPersistedCardIdentity(), []);
    const rememberedCardHostKnown = useMemo(() => {
      try {
        return typeof window !== 'undefined' && Boolean(window.localStorage.getItem(CARD_HOST_STORAGE_KEY));
      } catch {
        return false;
      }
    }, []);
    const [checkRetryToken, setCheckRetryToken] = useState(0);
    const [rememberedCardLinkTimedOut, setRememberedCardLinkTimedOut] = useState(false);
    useEffect(() => {
      if (!rememberedCardIdentity || !rememberedCardHostKnown || preservingFixture) return undefined;
      setRememberedCardLinkTimedOut(false);
      const timer = setTimeout(() => setRememberedCardLinkTimedOut(true), CARD_LINK_CONNECT_TIMEOUT_MS);
      return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [checkRetryToken, Boolean(rememberedCardIdentity)]);
    // F35: a card the link Studio holds already calls Connected must never
    // be reported unreachable on this screen, whatever `preservingMode`
    // resolved to (a connected card that genuinely lacks the network-update
    // capability still falls through to the USB installer below — correctly
    // — but silently, not behind a false "can't reach" banner). Read the
    // same connectedness the footer chip reads (`isCardLinkConnected`), not
    // a fresh guess, so this screen can never disagree with the identity row
    // sitting right above it.
    const checkingSavedAddress = !factoryReset && Boolean(rememberedCardIdentity) && rememberedCardHostKnown
      && !preservingMode && !cardLinkIsConnected && cardState.state === 'idle' && !cardState.choosePort
      && installState === 'idle' && !usbHelloCard && !usbHelloNote;
    const awaitingRememberedCardLink = !piecePhase && checkingSavedAddress && !rememberedCardLinkTimedOut;
    const rememberedCardLinkUnreachable = checkingSavedAddress && rememberedCardLinkTimedOut;
    const preparingCable = cardState.state === 'usb-selected';
    const loaderRef = useRef(null);
    const transportRef = useRef(null);
    const inspectionRef = useRef(null);
    const mountedRef = useRef(true);
    const findingRef = useRef(false);
    const usbSelectionRef = useRef(null);
    const installingRef = useRef(false);
    const firmwareReadRef = useRef({ token: 0, done: Promise.resolve() });
    const inspectionInvalidRef = useRef(false);
    const inspectionReleaseRef = useRef(null);
    const browserAssociationRef = useRef(null);
    const usbInspectionReady = cardState.state === 'ready'
      && cardState.hardware?.source === 'usb-flash'
      && cardState.hardware.cardId === preservingCard?.id
      && Boolean(loaderRef.current && transportRef.current)
      && !inspectionInvalidRef.current;
    const InstallHeading = embedded ? 'h2' : 'h1';

    // Keep an unavailable port on the data-preserving card. One inline
    // notice and retry replace the duplicate toast and separate Find step.
    const retryOpenHere = cardState.state === 'error' && cardState.openRejected
      && preservingMode === 'usb' && preservingCard?.id && verifiedUpdateRelease
      && !recoverySession && !wifiUpdateActive && installState === 'idle'
      && !hasPendingUsbFirmwareRecovery(preservingCard.id);
    const recoveryOptions = Boolean(uncertainUsbRecovery && preservingMode === 'usb' && preservingCard);
    const pieceShowsIssue = piecePhase === 'working' && piece.setup.problem?.sentence === cardState.error;
    useEffect(() => {
      if (cardState.state !== 'error' || retryOpenHere || recoveryOptions || newCard || pieceShowsIssue) return undefined;
      publishNotice({
        key: 'automatic-install-card-error',
        tone: 'error',
        title: cardState.error,
        source: 'automatic-install-card',
      });
      return () => dismissNoticeKey('automatic-install-card-error');
    }, [cardState.state, cardState.error, retryOpenHere, recoveryOptions, newCard, pieceShowsIssue]);

    // A read and a write cannot share the USB line, so every path that takes
    // the card back — installing, or letting the card go — waits for an
    // in-flight version read to stop first. It stops between chunks; a silent
    // flash packet may take the scanner's bounded five-second timeout.
    const stopFirmwareRead = async () => {
      firmwareReadRef.current.token += 1;
      try { await firmwareReadRef.current.done; } catch { /* the read never rejects fatally */ }
    };

    const startFirmwareRead = (loader, hardware) => {
      if (!espCanReportFirmwareIdentity(hardware)) {
        setUsbFirmwareRead({ state: 'unavailable', progress: 0, bytesRead: 0, totalBytes: 0 });
        return;
      }
      const token = firmwareReadRef.current.token + 1;
      firmwareReadRef.current.token = token;
      const live = () => firmwareReadRef.current.token === token && mountedRef.current;
      const invalidate = () => {
        if (loaderRef.current !== loader) return;
        inspectionInvalidRef.current = true;
        if (mountedRef.current && !findingRef.current && !installingRef.current) {
          setCardState({ state: 'error', hardware: null,
            error: 'USB firmware inspection stopped after a read error. Select this exact USB card again before installing or updating. Nothing was written.' });
        }
      };
      const releaseFailedRead = () => {
        // onReadFailure runs before this read promise settles. Releasing here
        // would wait for its own promise; a later task safely closes the port.
        setTimeout(() => {
          if (inspectionInvalidRef.current && loaderRef.current === loader) {
            void releaseHeldInspection({ clearRegistry: true, preserveState: true, invalidate: true });
          }
        }, 0);
      };
      setUsbFirmwareRead({ state: 'reading', progress: 0, bytesRead: 0, totalBytes: 0 });
      firmwareReadRef.current.done = readConnectedEspFirmwareIdentity(loader, hardware, {
        verifiedRelease: updateReleaseState.state === 'ready' ? updateReleaseState.release : null,
        shouldStop: () => !live(),
        yieldToInstall: () => installingRef.current,
        onReadFailure: invalidate,
        onProgress: ({ bytesRead, totalBytes }) => {
          if (live()) {
            setUsbFirmwareRead({
              state: 'reading',
              progress: totalBytes > 0 ? bytesRead / totalBytes : 0,
              bytesRead: Number(bytesRead) || 0,
              totalBytes: Number(totalBytes) || 0,
            });
          }
        },
      }).then(identity => {
        if (inspectionInvalidRef.current && loaderRef.current === loader) {
          setUsbFirmwareRead({ state: 'unavailable', progress: 0, bytesRead: 0, totalBytes: 0 });
          releaseFailedRead();
          return;
        }
        if (!live()) return;
        if (!identity) {
          setUsbFirmwareRead({ state: 'unavailable', progress: 0, bytesRead: 0, totalBytes: 0 });
          return;
        }
        if (identity.source === 'usb-app0-image') {
          setCardState(previous => (previous.hardware?.cardId === hardware.cardId
            ? { ...previous, hardware: { ...previous.hardware, source: identity.source } }
            : previous));
          setUsbFirmwareRead({ state: 'unproven', progress: 1, bytesRead: 0, totalBytes: 0 });
          return;
        }
        setCardState(previous => (previous.hardware?.cardId === hardware.cardId
          ? { ...previous, hardware: { ...previous.hardware, ...identity } }
          : previous));
        setUsbFirmwareRead(previous => ({
          state: 'done',
          progress: 1,
          bytesRead: previous.totalBytes || previous.bytesRead,
          totalBytes: previous.totalBytes,
        }));
      }).catch(() => {
        invalidate();
        if (loaderRef.current === loader) releaseFailedRead();
      });
    };

    const releaseHeldInspection = async ({ clearRegistry = false, preserveState = false, invalidate = false } = {}) => {
      if (inspectionReleaseRef.current) return inspectionReleaseRef.current;
      if (installingRef.current) return false;
      const task = (async () => {
        const token = inspectionRef.current;
        if (clearRegistry && token) clearActiveUsbInspection(token);
        await stopFirmwareRead();
        const loader = loaderRef.current;
        const transport = transportRef.current;
        const released = await releaseInspectedConnection(loader, transport);
        if (!released && !invalidate) return false;
        if (inspectionRef.current === token) inspectionRef.current = null;
        if (loaderRef.current === loader) loaderRef.current = null;
        if (transportRef.current === transport) transportRef.current = null;
        if (mountedRef.current && !preserveState) setCardState({ state: 'idle', hardware: null, error: '' });
        return released;
      })();
      inspectionReleaseRef.current = task;
      try { return await task; }
      finally { if (inspectionReleaseRef.current === task) inspectionReleaseRef.current = null; }
    };

    const persistProject = async () => {
      const project = serializeProject();
      if (flushProjectAutosave() !== true) {
        throw new Error('Studio could not create a browser recovery copy before installing.');
      }
      const result = persistCurrentProjectToBrowser
        ? await persistCurrentProjectToBrowser(project)
        : await saveCurrentProjectToLibraryGuarded(project, browserAssociationRef.current
          ? { expectedAssociationSnapshot: browserAssociationRef.current }
          : {});
      if (!result?.ok) {
        const error = new Error(result?.reason === 'browser-conflict'
          ? 'Another tab saved a newer browser copy. Reopen that copy before installing.'
          : 'Studio could not safely save this project in the browser.');
        error.reason = result?.reason;
        throw error;
      }
      browserAssociationRef.current = result.associationSnapshot;
      markProjectPersisted('browser');
      return result.record;
    };

    // The preserving release authenticates its own application and ticket.
    // Download the separate erase image only for install or recovery. A
    // paired card may still be reconnecting when the screen first opens.
    const preservingDiscovery = Boolean(preservingMode && !uncertainUsbRecovery);
    // Checking the running firmware never needs the factory image. Only
    // the separate hardware inspection under recovery options needs it.
    const [requestedInspection, setRequestedInspection] = useState('');
    const inspectionKey = recoveryOptions ? recoverySession.usbRecoveryId || recoveryCard.id : '';
    const needsFactoryImage = Boolean(factoryReset || interruptedInstallFlowId
      || (!preservingDiscovery && !awaitingRememberedCardLink && (!recoveryOptions || requestedInspection === inspectionKey)));
    // The shell already verified the signed release manifest. It can answer
    // a version question for this live card, never authorize a write or
    // resume a transfer. Those still need the full ticket and application.
    const summaryManifest = publishedManifest || firmwareReleaseManifest;
    const runningCardReady = preservingMode === 'wifi'
      && !recoverySession && !hasPendingUsbFirmwareRecovery(preservingCard?.id)
      && cardLifecycle?.exactCard && cardLifecycle.installedControlsReady
      && updateReadiness?.cardId === preservingCard?.id && updateReadiness?.bootId;
    const canCompareRunningCard = runningCardReady && summaryManifest;
    const aheadOfRelease = canCompareRunningCard && developmentFirmwareAheadOfRelease(updateReadiness, summaryManifest);
    const verifiedCurrent = canCompareRunningCard && summaryManifest.buildId
      && updateReadiness.buildId === summaryManifest.buildId
      && updateReadiness.firmwareVersion === summaryManifest.firmwareVersion
      && Number.isSafeInteger(summaryManifest.buildNumber) && summaryManifest.buildNumber > 0
      && updateReadiness.buildNumber === summaryManifest.buildNumber;
    const waitingForSummary = firmwareReleasePending && runningCardReady;
    const checkingStatusOnly = !verifiedUpdateRelease && !reinstallRequested && !releaseAttempt
      && (awaitingRememberedCardLink || waitingForSummary || verifiedCurrent || aheadOfRelease);
    // A first installation needs the verified factory image before Find.
    // It already contains the application, so avoid a parallel copy.
    const waitingForFactory = !preservingMode && needsFactoryImage && capabilities.canWebSerialInstall
      && releaseState.state !== 'ready';
    const deferUpdateDownload = Boolean(!recoverySession && !interruptedInstallFlowId
      && (factoryReset || checkingStatusOnly || waitingForFactory));
    useEffect(() => {
      if (!capabilities.canWebSerialInstall || !needsFactoryImage) return undefined;
      let active = true;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45_000);
      setReleaseState({ state: 'loading', release: null, error: '' });
      loadProductionFirmwareRelease((url, init) => fetch(url, { ...init, signal: controller.signal }))
        .then((release) => {
          validateProductionInstallRelease(release);
          if (active) setReleaseState({ state: 'ready', release, error: '' });
        })
        .catch((error) => {
          if (active) setReleaseState({ state: 'error', release: null, error: controller.signal.aborted
            ? 'The firmware download timed out. Check the connection and retry.' : error?.message || String(error) });
        }).finally(() => clearTimeout(timer));
      return () => { active = false; clearTimeout(timer); controller.abort(); };
    }, [capabilities.canWebSerialInstall, needsFactoryImage, releaseAttempt]);

    useEffect(() => {
      if (deferUpdateDownload) return undefined;
      let active = true;
      const controller = new AbortController();
      setUpdateReleaseState({ state: 'loading', release: null, error: '' });
      const testLoader = import.meta.env.DEV && window.__LW_LOAD_UPDATE_RELEASE_FOR_TEST__;
      const loading = testLoader ? testLoader() : loadVerifiedFirmwareUpdateRelease({
        signal: controller.signal,
        factoryRelease: releaseState.state === 'ready' ? releaseState.release : null,
      });
      Promise.resolve(loading)
        .then(release => { if (active) setUpdateReleaseState({ state: 'ready', release, error: '' }); })
        .catch(error => { if (active) setUpdateReleaseState({ state: 'error', release: null, error: error?.message || String(error) }); });
      return () => { active = false; controller.abort(); };
    }, [deferUpdateDownload, releaseAttempt]);

    useEffect(() => {
      mountedRef.current = true;
      // The browser can finish a port choice after this installer is gone.
      // Cancel pending selections only, never a firmware write in progress.
      const controller = new AbortController();
      usbSelectionRef.current = controller.signal;
      return () => {
        mountedRef.current = false;
        controller.abort();
        void wifiSessionRef.current?.close();
        if (!installingRef.current) void releaseHeldInspection({ clearRegistry: true });
      };
    }, []);

    useEffect(() => {
      // 'observing' still holds the card's USB port open to read its boot log,
      // so it is as unsafe to navigate away from as the write itself.
      if (installState !== 'installing' && installState !== 'observing') return undefined;
      const preventUnload = (event) => {
        event.preventDefault();
        event.returnValue = '';
      };
      window.addEventListener('beforeunload', preventUnload);
      window.dispatchEvent(new CustomEvent('lw-install-active', { detail: { active: true } }));
      return () => {
        window.removeEventListener('beforeunload', preventUnload);
        window.dispatchEvent(new CustomEvent('lw-install-active', { detail: { active: false } }));
      };
    }, [installState]);

    // The Connection Center hands over the card its USB hello identified when the
    // owner chose "Change Wi-Fi over USB" there. Take it once and run the same
    // flow as the entry below, without asking the cable again.
    const changeWifiHandoffRef = useRef(null);
    const pendingInspection = useRef(null);
    const inspectGranted = useRef(null);
    const [handoffRun, setHandoffRun] = useState(false);
    useEffect(() => {
      const handoff = takeUsbWifiChange();
      const request = takeGrantedInspection();
      if (request && !handoff) {
        if (request.cancelled) setUsbHelloNote('Studio could not confirm the same USB port. Choose the card’s port again.');
        else pendingInspection.current = request;
        // While checking the grant a manual click must ask for a port too.
        // Only a confirmed match may proceed without another chooser.
        if (request.fromFind) setCardState(previous => previous.state === 'idle'
          ? { ...previous, choosePort: true, fromFind: true } : previous);
      }
      if (handoff) { setUsbHelloCard(handoff); setHandoffRun(true); }
    }, []);
    // A plain installer visit still waits for Find. An explicit inspection
    // in the connection panel is already that click. Never carry it into
    // recovery, a paired card or a factory reset.
    const canContinueInspection = capabilities.canWebSerialInstall && !factoryReset && !preservingMode
      && !updateIntent && !commissioning && !recoverySession && !cardLinkIsConnected
      && !cardLink.card?.id && !cardLink.expectedCard?.id && !cardLink.discoveredCard?.id
      && !cardLink.handoffCorrelation && !releaseAttempt && releaseState.state !== 'error'
      && cardState.state === 'idle' && installState === 'idle' && !usbHelloCard;
    useEffect(() => {
      const request = pendingInspection.current;
      if (!request) return;
      if (!canContinueInspection || readPersistedCardIdentity()?.id) {
        request.cancel();
        pendingInspection.current = null;
        return;
      }
      if (releaseState.state !== 'ready') return;
      let active = true;
      void request.port().then(port => {
        if (!active || pendingInspection.current !== request) return;
        pendingInspection.current = null;
        const proceed = port && !request.signal.aborted && !readPersistedCardIdentity()?.id;
        request.cancel();
        if (proceed) void inspectGranted.current?.({ suppliedPort: port });
        else if (request.fromFind) setUsbHelloNote('Studio could not confirm the same USB port. Choose the card’s port again.');
      });
      return () => { active = false; };
    }, [canContinueInspection, releaseState.state]);
    useEffect(() => {
      if (!handoffRun || !usbHelloCard || !changeWifiHandoffRef.current) return;
      setHandoffRun(false);
      void changeWifiHandoffRef.current();
    }, [handoffRun, usbHelloCard]);

    const launchBridge = operation => launchBridgeOperation(operation, {
      persistProject: async () => {
        await persistProject();
      },
      navigate: url => {
        const testNavigate = window.__LW_BRIDGE_NAVIGATE_FOR_TEST__;
        if (typeof testNavigate === 'function') testNavigate(url);
        else window.location.assign(url);
      },
    });

    if (!capabilities.canWebSerialInstall && !preservingFixture && preservingMode !== 'wifi' && !uncertainUsbRecovery) {
      return <UnsupportedInstall action={handoff} onLaunchBridge={launchBridge} embedded={embedded} />;
    }

    // Opens the existing USB Wi-Fi setup for the card a hello identified, with
    // the hello identity as the exact card to verify. Nothing about the project
    // is sent: only the Wi-Fi keys change, and the card keeps the previous
    // network if the new one never joins. Returns true when setup started.
    const beginUsbWifiSetupFromHello = async (hello, port, note) => {
      const signal = usbSelectionRef.current;
      const current = () => mountedRef.current && !signal?.aborted;
      if (!current()) return false;
      const expected = { cardId: hello.cardId, firmwareVersion: hello.firmwareVersion,
        buildId: hello.buildId, buildNumber: hello.buildNumber };
      let session = null;
      try { session = await openUsbWifiSession({ port, expected, helloReadyTimeoutMs: 6_000, signal }); }
      catch { session = null; }
      if (!session) return false;
      try {
        if (!current()) return false;
        const record = await persistProject();
        if (!current()) return false;
        const started = beginCardCommissioning({
          source: 'web-serial', operation: 'inspect-card', projectRecord: record,
          projectRevision: projectLifecycle.editedRevision,
          projectGeneration: projectLifecycle.generation,
          installTarget: { id: expected.cardId, firmwareVersion: expected.firmwareVersion,
            buildId: expected.buildId, buildNumber: expected.buildNumber },
        });
        if (!await writeCardCommissioning(started)) {
          throw new Error('Studio could not save the card setup recovery step. Nothing was sent over USB.');
        }
        if (!current()) return false;
        setUsbHelloNote(note.join(' '));
        setUsbHelloCard(null);
        setCardState({ state: 'ready', hardware: { cardId: hello.cardId, ...session.identity, source: 'usb-runtime' }, error: '' });
        setUsbFirmwareRead({ state: 'done', progress: 1, bytesRead: 0, totalBytes: 0 });
        setUsbInspectionReleasedForSetup(true);
        wifiInstallRef.current = { kind: 'existing-current', flow: started, port, expected };
        wifiSessionRef.current = session;
        setCommissioning(started);
        setWifiStatus({ state: 'ready', message: usbWifiSetupMessage(hello) });
        setInstallState('wifi-setup');
        return true;
      } finally {
        if (wifiSessionRef.current !== session) await session.close();
      }
    };

    const changeWifiOverUsb = async () => {
      const held = usbHelloCard;
      if (!held || findingRef.current || installingRef.current) return;
      findingRef.current = true;
      setCardState({ state: 'finding', hardware: null, error: '' });
      try {
        const started = await beginUsbWifiSetupFromHello(held.hello, held.port, [describeUsbHello(held.hello)]);
        if (!mountedRef.current) return;
        if (!started) {
          setUsbHelloNote(`${describeUsbHello(held.hello)} USB Wi-Fi setup could not start. Keep the cable connected and try again.`);
          setCardState({ state: 'idle', hardware: null, error: '' });
        }
      } catch (error) {
        setCardState({ state: 'error', hardware: null, error: error?.message || String(error) });
      } finally {
        findingRef.current = false;
      }
    };

    changeWifiHandoffRef.current = changeWifiOverUsb;

    const clearWifiForm = () => {
      setWifiSsid('');
      setWifiPassword('');
      setWifiPasswordVisible(false);
      setWifiOpenNetwork(false);
      setWifiNetworks([]);
    };

    const refuseConnectedCard = (id, answer, protectedAtStart) => {
      const live = getCardLinkState();
      if (!newCard || (!protectsConnectedCard(live, id) && !protectsConnectedCard(protectedAtStart, id))) return;
      const own = new Error('The card on the cable is the one you are connected to. Nothing was erased. Plug in the card you want to set up, then look again.');
      own.code = 'wrong-usb-card';
      own.connectedId = id;
      own.connectedUsb = captureConnectedUsb(live, answer);
      throw own;
    };

    const connectedUsb = connectedUsbIdentity(cardLink, cardState.connectedUsb);
    const retireUsbMatch = useCallback(() => {
      setCardState(previous => previous.connectedUsb ? { ...previous, connectedUsb: null } : previous);
    }, []);
    useEffect(() => {
      const proof = cardState.connectedUsb;
      if (!proof) return;
      if (!connectedUsbIdentity(cardLink, proof)) { retireUsbMatch(); return; }
      const disconnected = event => {
        if ((event.port || event.target) === proof.port) retireUsbMatch();
      };
      navigator.serial?.addEventListener?.('disconnect', disconnected);
      return () => navigator.serial?.removeEventListener?.('disconnect', disconnected);
    }, [cardState.connectedUsb, cardLink, retireUsbMatch]);

    const stopChangedSetup = () => {
      if (!mountedRef.current) return;
      clearWifiForm();
      setEraseConfirmed(false);
      setCardState({ state: 'unverified', hardware: null, error: '', choosePort: true, fromFind: true });
      setUsbHelloNote('The card or connection changed. Choose the USB port again. No firmware or Wi-Fi details were sent.');
    };
    const canCheckOtherHardware = choice => {
      const live = getCardLinkState();
      return choice?.port && choice.port.connected !== false && choice.selection.current()
        && choice.route === window.location.href && !isCardLinkConnected(live) && !live.card?.id
        && !live.handoffCorrelation && !readFirmwareUpdateSession() && !preservingMode
        && !factoryResetTarget && !uncertainUsbRecovery && !activeWifiUpdateCardId;
    };
    const canCheckStartupCable = choice => !choice.signal.aborted && !document.hidden
      && currentStartupUsbSearch(choice) && canCheckOtherHardware(choice);
    const findCard = async ({ preservingTarget = '', suppliedPort = null, selection = captureUsbSelection(), setupChoice = null, startupChoice = null, forPiece = false } = {}) => {
      if (findingRef.current || installingRef.current) return;
      const protectedAtStart = newCard ? getCardLinkState() : null;
      if (setupChoice && (cardState.otherHardware !== setupChoice || suppliedPort !== setupChoice.port || !canCheckOtherHardware(setupChoice))) {
        stopChangedSetup();
        return;
      }
      pendingInspection.current?.cancel();
      pendingInspection.current = null;
      findingRef.current = true;
      const signal = usbSelectionRef.current;
      // A new selection cannot inherit Wi-Fi details entered for a
      // previous card. Keep them if the chooser was simply dismissed.
      if (suppliedPort || factoryReset || inspectionInvalidRef.current) clearWifiForm();
      setPreservingUsbStationHost('');
      onUsbSetupChecked?.('');
      setCardState({ state: 'finding', hardware: null, error: '' });
      setUsbFirmwareRead({ state: 'idle', progress: 0, bytesRead: 0, totalBytes: 0 });
      setEraseConfirmed(false);
      let inspectingNewCard = false;
      // The saved Wi-Fi route can come back while the first USB hello is
      // waiting. In that case leave the running board out of the bootloader.
      const superseded = () => startupChoice && !canCheckStartupCable(startupChoice);
      const stopStartup = () => {
        if (!mountedRef.current) return;
        if (isCardLinkConnected(getCardLinkState())) setCardState({ state: 'idle', hardware: null, error: '' });
        else stopChangedSetup();
      };
      const trail = beginUsbAction('usb', 'install');
      try {
        await stopFirmwareRead();
        if (inspectionReleaseRef.current) await inspectionReleaseRef.current;
        if (inspectionInvalidRef.current && loaderRef.current) {
          await releaseHeldInspection({ clearRegistry: true, preserveState: true, invalidate: true });
        }
        signal.throwIfAborted();
        let previous = transportRef.current
          ? { loader: loaderRef.current, transport: transportRef.current }
          : null;
        if (inspectionRef.current) clearActiveUsbInspection(inspectionRef.current);
        inspectionRef.current = null;
        loaderRef.current = null;
        transportRef.current = null;
        const testFindCard = import.meta.env.DEV && typeof window.__LW_FIND_INSTALL_CARD_FOR_TEST__ === 'function'
          ? window.__LW_FIND_INSTALL_CARD_FOR_TEST__
          : null;
        // A running card answers a USB hello in about a second, so ask first.
        // A blank board or one in the bootloader stays silent and the slower
        // flash-read inspection below runs exactly as before.
        let helloPort = suppliedPort;
        let inspectedHello = null;
        trail.note('port');
        setUsbHelloNote('');
        setUsbHelloCard(null);
        const pairedId = selection.paired?.id;
        if (!testFindCard && !setupChoice && !factoryReset && !uncertainUsbRecovery && !preservingMode && !preservingTarget
          && !previous && (forPiece || !pairedId || !cardLinkIsConnected) && navigator.serial?.requestPort) {
          helloPort = await selectEspSerialPort({ suppliedPort, signal });
          if (!mountedRef.current) return;
          if (superseded()) { stopStartup(); return; }
          if (!selection.current()) throw new Error('The selected card changed while choosing USB. Check the connection again.');
          inspectingNewCard = true;
          // Stop resending the read-only hello as soon as Wi-Fi wins. The
          // serial helper owns closing the port, including a late native open.
          const search = startupChoice ? new AbortController() : null;
          const unsubscribe = search && subscribeCardLink(() => {
            if (superseded()) search.abort();
          });
          const hello = await helloUsbCard({
            port: helloPort, requireOpen: true,
            signal: search ? AbortSignal.any([signal, search.signal]) : signal,
          }).finally(() => unsubscribe?.());
          inspectedHello = hello;
          if (!mountedRef.current) return;
          if (search?.signal.aborted || superseded()) { stopStartup(); return; }
          if (!selection.current()) {
            throw new Error('The selected card changed while checking USB. Check the connection again.');
          }
          if (hello) trail.note('identity', hello);
          // Setting up a piece is a deliberate choice of this card, whatever
          // card this browser used last. A card that says it holds nothing goes
          // straight on; one that holds something is inspected below and waits
          // for the erase tick.
          if (hello && forPiece && (hello.hasProject === false || hello.freshInstallEligible === true)) {
            const problem = piece.cardProblem(hello.cardId);
            if (problem) throw new Error(problem);
            inspectingNewCard = false;
            const stationIp = usableCardStationIp(hello.wifi?.stationIp);
            if (stationIp && hello.wifi?.transition === 'station') {
              startPieceRun({ cardId: hello.cardId, firmwareVersion: hello.firmwareVersion, buildId: hello.buildId,
                buildNumber: hello.buildNumber, bootId: hello.bootId, host: stationIp });
              trail.finish('ok', 'opened');
              return;
            }
            if (!await beginUsbWifiSetupFromHello(hello, helloPort, [])) {
              throw new Error('Studio could not talk to this card over the cable. Keep it connected and try again.');
            }
            trail.finish('ok', 'opened');
            return;
          }
          if (hello && forPiece) setUsbHelloNote(describeUsbHello(hello));
          if (hello && !forPiece && pairedId && hello.cardId !== pairedId) {
            const observed = startupChoice && { ...startupChoice, hello };
            const otherCard = (observed && startupUsbCardChoice(observed))
              || otherUsbCardChoice({ selection, port: helloPort, hello });
            setCardState({ state: 'other-card', hardware: null, error: '', choosePort: true, otherCard, observed });
            trail.problem('wrong-card');
            return;
          }
          if (hello && !forPiece) {
            inspectingNewCard = false;
            const releaseBuild = releaseState.state === 'ready' ? releaseState.release.manifest.buildNumber : null;
            setUsbEmptyCardId(hello.hasProject === false ? hello.cardId : '');
            const note = [describeUsbHello(hello, releaseBuild)];
            // A failed Wi-Fi lookup does not undo a valid USB read. This is
            // display evidence only, never hardware or permission to install.
            const finishHello = joined => {
              const { cardId, bootId, firmwareVersion, buildNumber } = hello;
              const selected = joined?.ok ? captureUsbSelection() : selection;
              // These Wi-Fi errors leave the USB reading intact, but never permit changing Wi-Fi.
              const displayOnly = joined?.ok === false
                && ['status-http', 'invalid-status', 'network-denied', 'network-prompt-timeout'].includes(joined.reason);
              const usbReport = cardId && bootId && firmwareVersion && Number.isSafeInteger(buildNumber) && buildNumber > 0
                && (!joined || displayOnly || canReuseUsbHello(joined)) && selected.current()
                && (!selected.paired?.id || selected.paired.id === cardId) && helloPort.connected !== false
                ? {
                  port: helloPort,
                  label: `${firmwareVersion} · ${formatFirmwareBuildLabel(hello)} (reported over USB)`,
                  current: link => !signal.aborted && selected.current() && helloPort.connected !== false
                    && (!link.card?.id || link.card.id === cardId)
                    && (!link.expectedCard?.id || link.expectedCard.id === cardId)
                    && (!link.readiness?.cardId || link.readiness.cardId === cardId)
                    && (!link.readiness?.bootId || link.readiness.bootId === bootId)
                    && (!link.validatedBootId || link.validatedBootId === bootId),
                } : null;
              // Keep only the fact of a manual inspection for Card settings.
              // The port and any live firmware proof belong to this panel.
              if (!startupChoice && /^lw-[a-f0-9]{12}$/.test(cardId) && usbReport?.current(getCardLinkState())) {
                onUsbSetupChecked?.(cardId, 'inspection');
              }
              setCardState({ state: 'idle', hardware: null, error: '', usbReport });
            };
            const next = usbHelloNextStep(hello);
            if (next === 'connect-wifi') {
              trail.note('wifi', hello, 'wifi');
              const joined = await connectHelloCardOverWifi(hello, { explicitReconnect: selection.disconnected, signal });
              if (!mountedRef.current || signal?.aborted) return;
              if (joined.ok) {
                trail.note('project', joined.authority?.readiness);
                trail.finish('ok');
              } else trail.problem(joined.reason);
              if (!joined.ok && joined.message) note.push(joined.message);
              setUsbHelloNote(note.join(' '));
              setUsbHelloCard(canChangeWifiOverUsb(hello) && canReuseUsbHello(joined) ? { hello, port: helloPort } : null);
              finishHello(joined);
              return;
            }
            if (next === 'usb-wifi-setup') {
              if (await beginUsbWifiSetupFromHello(hello, helloPort, note)) {
                trail.finish('ok', 'opened');
                return;
              }
              if (!mountedRef.current || signal?.aborted) return;
              note.push('USB Wi-Fi setup could not start. Keep the cable connected and try again.');
            }
            if (next === 'join-card-network') {
              note.push(`Join ${setupNetworkLabelForCardId(hello.cardId)} to set it up.`);
            }
            setUsbHelloNote(note.join(' '));
            setUsbHelloCard(canChangeWifiOverUsb(hello) ? { hello, port: helloPort } : null);
            finishHello();
            trail.problem('not-reached');
            return;
          }
        }
        // A running card says who it is without a restart, so the connected
        // card is recognised before the check that would restart it.
        if (newCard && navigator.serial?.requestPort) {
          if (previous) {
            const released = await releaseInspectedConnection(previous.loader, previous.transport);
            if (!released) throw new Error('Studio could not release the previous USB card. Choose the port again. Nothing was written.');
            previous = null;
          }
          helloPort = await selectEspSerialPort({ suppliedPort, signal });
          inspectedHello = await helloUsbCard({ port: helloPort, signal });
          if (!mountedRef.current) return;
          if (inspectedHello) trail.note('identity', inspectedHello);
          if (inspectedHello) refuseConnectedCard(inspectedHello.cardId, { port: helloPort, hello: inspectedHello }, protectedAtStart);
        }
        const inspectPort = (port, previous = null) => replaceInstallConnection({
          previous,
          connect: () => {
            if (superseded()) throw new DOMException('The connection changed.', 'AbortError');
            return openInspectionPort(port, signal);
          },
          verify: async candidate => {
            const inspected = await inspectConnectedESP(candidate.loader, candidate.chip);
            return { ...inspected, ...validateInstallHardware(inspected) };
          },
          disconnect: candidate => releaseInspectedConnection(candidate?.loader, candidate?.transport),
        });
        const found = testFindCard ? await testFindCard() : await inspectPort(helloPort, previous);
        inspectingNewCard = false;
        let { connection, hardware } = found;
        if (!mountedRef.current) {
          await releaseInspectedConnection(connection.loader, connection.transport);
          return;
        }
        try {
          trail.note(inspectedHello ? 'verify' : 'identity', hardware);
          if (inspectedHello && inspectedHello.cardId !== hardware.cardId) {
            const mismatch = new Error('A different card answered during USB inspection. Choose the USB port again. Nothing was erased.');
            mismatch.code = 'wrong-usb-card';
            throw mismatch;
          }
          refuseConnectedCard(hardware.cardId, { port: connection.transport?.device, hardware }, protectedAtStart);
        } catch (error) {
          await releaseInspectedConnection(connection.loader, connection.transport);
          clearWifiForm();
          throw error;
        }
        const expectedInspectionCard = factoryReset ? factoryResetTarget : uncertainUsbRecovery ? recoveryCard.id : preservingTarget;
        if (expectedInspectionCard && hardware.cardId !== expectedInspectionCard) {
          await releaseInspectedConnection(connection.loader, connection.transport);
          const mismatch = new Error(factoryReset
            ? `A different card answered over USB. Factory reset was opened for ${expectedInspectionCard}. Nothing was erased.`
            : `A different card answered over USB. Select ${expectedInspectionCard} to continue. Nothing was written.`);
          mismatch.code = 'wrong-usb-card';
          throw mismatch;
        }
        // A silent cable can bypass the running application's identity check.
        // ROM identifies the board, but never authorizes replacing a pairing.
        // Release USB during the decision, then check the same port AND ID again.
        // A new card is judged by itself, so a change of the other link is no reason to stop.
        const choiceChanged = () => !expectedInspectionCard && !newCard && (superseded() || !selection.current() || (setupChoice
          && (hardware.cardId !== setupChoice.id || connection.transport?.device !== setupChoice.port
            || !canCheckOtherHardware(setupChoice))));
        if (choiceChanged()) {
          await releaseInspectedConnection(connection.loader, connection.transport);
          stopChangedSetup();
          return;
        }
        if (!expectedInspectionCard && !newCard && !setupChoice && !forPiece && pairedId && pairedId !== hardware.cardId) {
          const otherHardware = { id: hardware.cardId, pairedId, selection, port: connection.transport?.device, route: window.location.href };
          const released = await releaseInspectedConnection(connection.loader, connection.transport);
          if (!mountedRef.current || signal.aborted) return;
          if (!released) throw new Error('Close other USB connections and choose the port again. Nothing was written.');
          if (!canCheckOtherHardware(otherHardware)) { stopChangedSetup(); return; }
          clearWifiForm();
          setCardState({ state: 'other-card', hardware: null, error: '', choosePort: true, otherHardware });
          trail.problem('wrong-card');
          return;
        }
        recordUsbHardwareEvidence(hardware);
        if (!factoryReset && uncertainUsbRecovery) {
          // Recovery needs the running application. Holding ROM for a flash
          // scan would turn off Wi-Fi and block both verification actions.
          if (!await releaseInspectedConnection(connection.loader, connection.transport)) {
            throw new Error('Studio could not release this card after USB inspection. Close other serial tools and try again.');
          }
          if (!mountedRef.current) return;
          requireFreshRuntimeAfterUsbInspection(hardware.cardId);
          setCardState({ state: 'ready', hardware, error: '' });
          setUsbFirmwareRead({ state: 'identity-only', progress: 1, bytesRead: 0, totalBytes: 0 });
          setSelectedStage(previous => previous === 'connect-card' ? 'install-safely' : previous);
          trail.finish('ok', 'opened');
          return;
        }
        // ROM proves the card's MAC, but a long app0 flash scan cannot prove
        // which app actually booted. Ask the running app for its exact signed
        // identity before starting that scan. A failed/mismatched hello never
        // authorizes Wi-Fi mutation or a current-firmware claim.
        // An explicit preserving USB choice must retain the inspected loader
        // and let the owner start that update. The current-build runtime hello
        // below is an install-only shortcut: it starts commissioning and
        // redirects a configured card to Wi-Fi setup without writing firmware.
        const checkRuntime = !factoryReset && !preservingTarget && preservingMode !== 'usb'
          && (!testFindCard || found.probeCurrentRuntime === true)
          && connection.transport?.device && releaseState.state === 'ready';
        const erased = checkRuntime && await hasErasedBootArea(connection.loader, hardware, () => !mountedRef.current || choiceChanged());
        if (!mountedRef.current) {
          await releaseInspectedConnection(connection.loader, connection.transport);
          return;
        }
        if (choiceChanged()) {
          await releaseInspectedConnection(connection.loader, connection.transport);
          stopChangedSetup();
          return;
        }
        if (checkRuntime && !erased && !forPiece) {
          const port = connection.transport.device;
          if (!await releaseInspectedConnection(connection.loader, connection.transport)) {
            throw new Error('USB inspection could not release this card. Close and reopen Studio, then retry Find connected card. Nothing was written.');
          }
          if (!mountedRef.current) return;
          if (choiceChanged()) { stopChangedSetup(); return; }
          const manifest = releaseState.release.manifest;
          const expected = { cardId: hardware.cardId, firmwareVersion: manifest.firmwareVersion,
            buildId: manifest.buildId, buildNumber: manifest.buildNumber };
          let runtimeSession = null;
          try {
            runtimeSession = await openUsbWifiSession({ port, expected, helloReadyTimeoutMs: 6_000 });
          } catch (error) {
            if (error?.code === 'port_denied') throw error;
            // Blank and older cards may not speak this app protocol. Re-enter
            // ROM on the same granted port, then retain the existing installer.
            // The second inspection owns a new transport too. The same
            // cleanup must run if a register read or validation fails.
            if (!mountedRef.current) return;
            if (choiceChanged()) { stopChangedSetup(); return; }
            ({ connection, hardware } = await inspectPort(port));
            if (!mountedRef.current || hardware.cardId !== expected.cardId) {
              await releaseInspectedConnection(connection.loader, connection.transport);
              if (!mountedRef.current) return;
              throw new Error('USB reconnected to a different card. No firmware or Wi-Fi details were written.');
            }
            if (choiceChanged()) {
              await releaseInspectedConnection(connection.loader, connection.transport);
              stopChangedSetup();
              return;
            }
          }
          if (runtimeSession) {
            try {
              if (!mountedRef.current) { await runtimeSession.close(); return; }
              if (choiceChanged()) {
                await runtimeSession.close();
                stopChangedSetup();
                return;
              }
              const record = await persistProject();
              if (!mountedRef.current) { await runtimeSession.close(); return; }
              if (choiceChanged()) {
                await runtimeSession.close();
                stopChangedSetup();
                return;
              }
              const started = beginCardCommissioning({
                source: 'web-serial', operation: 'inspect-card', projectRecord: record,
                projectRevision: projectLifecycle.editedRevision,
                projectGeneration: projectLifecycle.generation,
                installTarget: { id: expected.cardId, firmwareVersion: expected.firmwareVersion,
                  buildId: expected.buildId, buildNumber: expected.buildNumber },
              });
              if (!await writeCardCommissioning(started)) {
                throw new Error('Studio could not save the card setup recovery step. Nothing was sent over USB.');
              }
              if (!mountedRef.current) { await runtimeSession.close(); return; }
              if (choiceChanged()) {
                await runtimeSession.close();
                stopChangedSetup();
                return;
              }
              const running = { ...hardware, ...runtimeSession.identity, source: 'usb-runtime' };
              trail.note('return', runtimeSession.identity);
              setCardState({ state: 'ready', hardware: running, error: '' });
              setUsbFirmwareRead({ state: 'done', progress: 1, bytesRead: 0, totalBytes: 0 });
              setUsbInspectionReleasedForSetup(true);
              const stationIp = runtimeSession.identity.stationIp || runtimeSession.identity.handoffStationIp;
              if ((runtimeSession.identity.freshInstallEligible || runtimeSession.identity.usbWifiChange) && !stationIp) {
                wifiInstallRef.current = { kind: 'existing-current', flow: started, port, expected };
                wifiSessionRef.current = runtimeSession;
                setCommissioning(started);
                setWifiStatus({ state: 'ready', message: runtimeSession.identity.freshInstallEligible ? 'This exact card is already running the official firmware. Choose a network or enter its name.' : usbWifiSetupMessage(runtimeSession.identity) });
                setInstallState('wifi-setup');
              } else {
                await runtimeSession.close();
                if (!mountedRef.current) return;
                if (choiceChanged()) { stopChangedSetup(); return; }
                const completed = completeCardInstall(started, {
                  operation: 'inspect-card', cardId: expected.cardId,
                  firmwareVersion: expected.firmwareVersion, buildId: expected.buildId,
                  postFlashNetwork: stationIp ? { state: 'station', stationIp } : { state: 'inconclusive' },
                });
                if (!await writeCardCommissioning(completed)) {
                  throw new Error('Studio could not save this card’s setup step. No Wi-Fi details were changed.');
                }
                if (!mountedRef.current) return;
                if (choiceChanged()) { stopChangedSetup(); return; }
                setCommissioning(completed);
                setSelectedStage('set-up-card');
                setInstallState('complete');
                if (stationIp) void onConnectCard?.(stationIp);
              }
              trail.finish('ok', 'opened');
              return;
            } catch (error) {
              await runtimeSession.close();
              throw error;
            }
          }
        }
        loaderRef.current = connection.loader;
        transportRef.current = connection.transport;
        inspectionInvalidRef.current = false;
        inspectionRef.current = registerActiveUsbInspection({
          cardId: hardware.cardId,
          release: () => releaseHeldInspection(),
        });
        // The hello describes the app that answered before inspection. Keep it
        // separate from measured firmware and all signed update decisions.
        const reportedFirmware = inspectedHello?.cardId === hardware.cardId && inspectedHello.buildNumber > 0
          ? `${inspectedHello.firmwareVersion} · ${formatFirmwareBuildLabel(inspectedHello)} (reported over USB)` : '';
        // Only the matching card's project report travels through this reset.
        // Keep it off the hardware record and out of persisted commissioning.
        const beforeReset = newCard ? {
          cardId: hardware.cardId, hasProject: inspectedHello?.hasProject ?? null,
          projectId: inspectedHello?.projectId || '', projectName: inspectedHello?.projectName || '',
        } : null;
        const previousBootId = newCard && inspectedHello?.cardId === hardware.cardId ? inspectedHello.bootId : '';
        setCardState({ state: 'ready', hardware, reportedFirmware, beforeReset, previousBootId, bootAreaErased: erased === true, error: '' });
        setSelectedStage(previous => previous === 'connect-card' ? 'install-safely' : previous);
        if (erased) setUsbFirmwareRead({ state: 'unavailable', progress: 0, bytesRead: 0, totalBytes: 0 });
        else startFirmwareRead(connection.loader, hardware);
        trail.finish('ok', 'opened');
      } catch (error) {
        if (inspectionRef.current) clearActiveUsbInspection(inspectionRef.current);
        inspectionRef.current = null;
        loaderRef.current = null;
        transportRef.current = null;
        if (signal.aborted) return;
        if (error?.name === 'AbortError' && superseded()) { stopStartup(); return; }
        if (error?.name === 'NotFoundError') {
          // Reopening a port did not display a chooser. Losing that grant
          // must not let the next click inspect a different sole grant.
          if (suppliedPort && !preservingTarget) { stopChangedSetup(); return; }
          // Dismissing the browser chooser is safe. Leave the USB action
          // available without reporting a broken connection or firmware.
          setCardState({ state: 'idle', hardware: null, error: '' });
          return;
        }
        if (error?.connectedId) trail.finish('blocked', 'unavailable');
        else trail.problem(error?.code === 'wrong-usb-card' ? 'wrong-card' : error?.code);
        setCardState({ state: 'error', hardware: null, error: error?.message || String(error),
          connectedId: error?.connectedId, connectedUsb: error?.connectedUsb,
          openRejected: error?.code === 'usb-open-failed',
          // After switching physical sockets the old grant can still be
          // listed. Let the next click select the COM socket explicitly.
          fromFind: Boolean(suppliedPort && !preservingTarget),
          choosePort: inspectingNewCard || Boolean(suppliedPort && !preservingTarget) || error?.code === 'wrong-usb-card' });
      } finally {
        findingRef.current = false;
        trail.finish('cancelled');
      }
    };

    inspectGranted.current = findCard;

    // A worker may select the cable while Wi-Fi is still looking. Hold just
    // that selection in this screen until the signed release is verified.
    // A late Wi-Fi match, new target or navigation supersedes it.
    useEffect(() => {
      if (!preparingCable) return;
      const choice = cardState.choice;
      if (cardLinkIsConnected || preservingMode || releaseState.state === 'error') {
        setCardState({ state: 'idle', hardware: null, error: '', choosePort: releaseState.state === 'error' });
        return;
      }
      if (releaseState.state !== 'ready') return;
      if (!canCheckStartupCable(choice)
        || commissioning || installState !== 'idle' || !['connect-card', 'install-safely'].includes(selectedStage)) {
        stopChangedSetup();
        return;
      }
      void inspectGranted.current({ suppliedPort: choice.port, selection: choice.selection, startupChoice: choice });
    }, [preparingCable, cardState.choice, cardLinkIsConnected, preservingMode, commissioning, releaseState.state, installState, selectedStage]);

    // A deliberate change of controls never enters firmware inspection,
    // project replacement or Wi-Fi provisioning for the card that answered.
    const switchUsbControls = async choice => {
      if (findingRef.current || installingRef.current || cardState.otherCard !== choice
        || factoryReset || uncertainUsbRecovery || preservingMode || cardLinkIsConnected) return;
      const signal = usbSelectionRef.current;
      findingRef.current = true;
      setCardState({ state: 'finding', hardware: null, error: '' });
      try {
        // A failed saved-address lookup can settle after the offer appears.
        // Recheck its original click, then pin the new connection generation
        // before the second USB hello and the Wi-Fi identity check.
        const observed = cardState.observed;
        if (observed && !canCheckStartupCable(observed)) { stopChangedSetup(); return; }
        const selected = observed && !choice.current() ? startupUsbCardChoice(observed) : choice;
        const joined = await switchToUsbCard(selected, { signal });
        if (signal.aborted) return;
        setCardState({ state: joined.ok ? 'idle' : 'unverified', hardware: null, error: '', choosePort: !joined.ok });
        setUsbHelloNote(joined.ok ? 'Connected to ' + choice.id + '.' : joined.message || 'Check the cable again.');
      } catch {
        if (!signal.aborted) {
          setCardState({ state: 'unverified', hardware: null, error: '', choosePort: true });
          setUsbHelloNote('Studio could not verify this card. Check the cable again.');
        }
      } finally {
        findingRef.current = false;
      }
    };

    // Change means a deliberate new selection. A retry after an identity
    // mismatch must not silently pick the same previously granted adapter.
    const chooseDifferentCard = async () => {
      if (findingRef.current || installingRef.current) return;
      setEraseConfirmed(false);
      retireUsbMatch();
      const selection = captureUsbSelection();
      const route = window.location.href;
      const signal = usbSelectionRef.current;
      findingRef.current = true;
      let port;
      try {
        port = await navigator.serial.requestPort();
      } catch (error) {
        if (!signal.aborted && error?.name !== 'NotFoundError') publishNotice({ tone: 'error', title: 'Could not select the USB card.' });
        return;
      } finally {
        findingRef.current = false;
      }
      if (!mountedRef.current || signal.aborted) return;
      clearWifiForm();
      if (awaitingRememberedCardLink) {
        if (route !== window.location.href || isCardLinkConnected(getCardLinkState())) return;
        setCardState({ state: 'usb-selected', hardware: null, error: '', choice: { port, selection, route, signal } });
        return;
      }
      if (!selection.current()) {
        const message = 'The selected card changed while choosing USB. Check the connection again.';
        if (cardState.state === 'error') setCardState(previous => ({ ...previous, error: message }));
        else if (preservingMode) publishNotice({ tone: 'error', title: message });
        else setUsbHelloNote(message);
        return;
      }
      await findCard({
        preservingTarget: preservingMode === 'usb' ? preservingCard?.id : '', suppliedPort: port, selection,
      });
    };

    const finishBlankReinstall = (flow, status, host) => {
      if (!mountedRef.current || !leaveVerifiedBlankReinstall(flow, status, host)) return false;
      const source = resetSourceRef.current;
      const beforeReset = source?.cardId === status.cardId && source.bootId === flow.installTarget.previousBootId
        ? source : { cardId: status.cardId, hasProject: null };
      wifiInstallRef.current = null;
      pendingSetupSaveRef.current = null;
      setCommissioning(null);
      setSelectedStage('connect-card');
      setInstallState('complete');
      setNewCardJoined({ cardId: status.cardId, bootId: status.bootId, host, beforeReset,
        previousBootId: flow.installTarget.previousBootId,
        firmwareVersion: status.firmwareVersion, buildId: status.buildId, buildNumber: status.buildNumber });
      return true;
    };

    const completeWifiSetup = async (postFlashNetwork) => {
      const context = wifiInstallRef.current;
      if (!context) return;
      const session = wifiSessionRef.current;
      const checkedId = verifiedSetupUsbId(context.expected, session, postFlashNetwork);
      await session?.close();
      if (checkedId && mountedRef.current && !usbSelectionRef.current?.aborted
        && wifiInstallRef.current === context && wifiSessionRef.current === session) onUsbSetupChecked?.(checkedId);
      wifiSessionRef.current = null;
      clearWifiForm();
      if (context.kind === 'preserving-update') {
        wifiInstallRef.current = null;
        if (!mountedRef.current) return;
        if (postFlashNetwork.state === 'station' && postFlashNetwork.stationIp) {
          setPreservingUsbStationHost(postFlashNetwork.stationIp);
        }
        setInstallState('complete');
        return;
      }
      // The cable can restart a card on opening. Keep the boot and join that
      // actually supplied this station address, including on a progress retry.
      const joinedCard = {
        cardId: context.expected.cardId, firmwareVersion: context.expected.firmwareVersion,
        buildId: context.expected.buildId, buildNumber: context.expected.buildNumber,
        host: postFlashNetwork.stationIp, bootId: postFlashNetwork.identity?.bootId,
        handoffGeneration: postFlashNetwork.handoffGeneration,
      };
      if (newCard && postFlashNetwork.state === 'station' && postFlashNetwork.stationIp) {
        // The setup record only guarded the write. Closing it here means that
        // no later visit can offer the open design to this card.
        await clearCardCommissioning({ flowId: context.flow.flowId }).catch(() => {});
        wifiInstallRef.current = null;
        if (!mountedRef.current) return;
        setCommissioning(null);
        setInstallState('complete');
        setNewCardJoined({ ...joinedCard, beforeReset: context.beforeReset });
        return;
      }
      // USB has already proved that this exact card joined Wi-Fi. If browser
      // storage fails now, retain only that verified result on this screen so
      // retry saves progress without sending credentials or flashing again.
      pendingSetupSaveRef.current = { context, postFlashNetwork };
      const authoritative = readCardCommissioning({ flowId: context.flow.flowId }) || context.flow;
      const completed = completeCardInstall(authoritative, {
        operation: context.flow.operation, cardId: context.expected.cardId,
        firmwareVersion: context.expected.firmwareVersion, buildId: context.expected.buildId,
        postFlashNetwork,
      });
      try {
        if (!await writeCardCommissioning(completed)) throw new Error('browser storage unavailable');
      } catch {
        if (mountedRef.current && wifiInstallRef.current === context) {
          setWifiStatus({ state: 'save-pending', message: `This exact card joined Wi-Fi at ${postFlashNetwork.stationIp}, but Studio could not save setup progress in this browser. Make browser storage available, then retry saving progress. Do not reinstall or resend Wi-Fi details.` });
        }
        return false;
      }
      if (wifiInstallRef.current !== context) return false;
      pendingSetupSaveRef.current = null;
      if (context.expected.requireEmpty && joinedCard.bootId && joinedCard.host) {
        // A same-card reset may finish over the direct LAN while the older
        // card-page connection still points to its previous boot or address.
        setWifiStatus({ state: 'connecting', message: 'Checking the empty card at its new Wi-Fi address…' });
        const result = await meetJoinedCard(joinedCard, joinedCard.host, { signal: usbSelectionRef.current });
        if (!mountedRef.current || wifiInstallRef.current !== context || result.cancelled) return false;
        if (result.ok && finishBlankReinstall(completed, result.status, result.host)) return true;
      }
      wifiInstallRef.current = null;
      if (!mountedRef.current) return;
      setCommissioning(completed);
      setSelectedStage('set-up-card');
      setInstallState('complete');
      if (getPieceSetup().phase === 'working' && postFlashNetwork.stationIp) {
        // The light check is skipped only for wiring that says where every
        // light is. Anything less goes to the ordinary steps, with the reason.
        if (piece.wiringReady()) {
          startPieceRun(joinedCard, completed);
        } else leavePieceSetup(wiringSentence(getPieceSetup().name));
      }
      return true;
    };
    const startPieceRun = (card, flow = null) => {
      piece.forgetWanted();
      patchPieceSetup({ phase: 'working', card });
      pieceFlowRef.current = flow;
      finishPieceStep('software');
      finishPieceStep('wifi');
      if (piece.wiringReady()) { void piece.run(flow); return; }
      // Only a card that was already on Wi-Fi arrives here without a setup
      // record. Its ordinary steps are on Card Home.
      leavePieceSetup();
      // In this page, like every other card here. onConnectCard opens a window
      // on the public site.
      void connectHelloCardOverWifi({ cardId: card.cardId, bootId: card.bootId, wifi: { stationIp: card.host } }, { explicitReconnect: true });
      window.location.hash = 'screen=card&section=setup';
    };

    const retrySavingSetupProgress = async () => {
      const pending = pendingSetupSaveRef.current;
      if (!pending || pending.context !== wifiInstallRef.current || savingSetupRef.current) return;
      savingSetupRef.current = true;
      setWifiStatus({ state: 'saving-progress', message: 'Saving the verified card setup progress in this browser…' });
      try { await completeWifiSetup(pending.postFlashNetwork); }
      catch {
        if (mountedRef.current && pendingSetupSaveRef.current?.context === pending.context
          && wifiInstallRef.current === pending.context) {
          setWifiStatus({ state: 'save-pending', message: 'This exact card joined Wi-Fi, but Studio could not confirm and save its setup progress. Keep the card connected and retry saving progress. If another tab changed setup, reload and verify this card before continuing.' });
        }
      }
      finally { savingSetupRef.current = false; }
    };

    const connectWifiUsb = async ({ choosePort = false, trail } = {}) => {
      const context = wifiInstallRef.current;
      const current = () => mountedRef.current && wifiInstallRef.current === context;
      if (!context || !current()) return null;
      const previousStatus = wifiStatus;
      setWifiStatus({ state: 'connecting', message: 'Verifying this card and its installed firmware over USB…' });
      await wifiSessionRef.current?.close();
      if (!current()) return null;
      wifiSessionRef.current = null;
      const check = trail || beginUsbAction('usb', 'install', context.expected);
      try {
        if (choosePort) {
          check.note('port');
          const port = await navigator.serial.requestPort();
          if (!current()) return null;
          context.port = port;
        }
        const waitForUartBoot = context.justReset && isCh340Port(context.port);
        const afterInstall = !choosePort && context.factoryWriteVerified === true && (context.justReset || context.droppedPort);
        context.justReset = false;
        context.droppedPort = false;
        const session = await openUsbWifiSession({ port: context.port, expected: context.expected,
          helloReadyTimeoutMs: context.helloReadyTimeoutMs || 0, waitForUartBoot, afterInstall, signal: usbSelectionRef.current });
        if (!current()) { await session.close(); return null; }
        if (session.reconnectedPort) context.port = session.reconnectedPort;
        reportInstallFirmwareEvidence({ ...session.identity, id: session.identity.cardId, source: 'usb-runtime' });
        check.note('return', session.identity);
        check.finish('ok');
        // The running card itself just named the exact software that was written.
        if (getPieceSetup().phase === 'working') { finishPieceStep('software'); startPieceStep('wifi'); }
        if (context.kind === 'preserving-update') {
          preservingUsbRuntimeVerifiedRef.current = true;
          setPreservingUsbRuntimeVerified(true);
          const saved = readFirmwareUpdateSession();
          if (saved?.mode === 'usb' && saved.cardId === session.identity.cardId
            && saved.targetBuildId === session.identity.buildId
            && ['sending', 'verification-unknown'].includes(saved.phase)) {
            rememberFirmwareSession(saveFirmwareUpdateSession({ ...saved, phase: 'restarting' }));
          }
        }
        const savedAttempt = context.kind === 'preserving-update'
          ? readFirmwareUpdateSession()?.usbWifiAttempt || context.attempt
          : context.flow.usbWifiAttempt;
        const stationIp = session.identity.stationIp || session.identity.handoffStationIp;
        // A resumed pending join must prove the saved attempt below first.
        if (stationIp && !(session.identity.handoffStationIp && savedAttempt)) {
          wifiSessionRef.current = session;
          await completeWifiSetup({ state: 'station', stationIp, identity: session.identity,
            handoffGeneration: session.identity.handoffGeneration });
          return null;
        }
        if (session.identity.freshInstallEligible !== true && session.identity.usbWifiChange !== true) {
          if (savedAttempt) {
            wifiSessionRef.current = session;
            try {
              const result = await session.resumeAttempt(savedAttempt);
              if (result.state === 'station') {
                await completeWifiSetup(result);
                return null;
              }
            } catch { /* An old attempt cannot authorize a new credential write. */ }
            wifiSessionRef.current = null;
          }
          await session.close();
          setWifiStatus({ state: 'configured', message: 'This card requires its local setup page to change Wi-Fi. Its network address is still unconfirmed.' });
          return null;
        }
        wifiSessionRef.current = session;
        if (savedAttempt) {
          setWifiStatus({ state: 'joining', message: 'Checking the previous Wi-Fi attempt on this exact card…' });
          try {
            const result = await session.resumeAttempt(savedAttempt);
            if (!mountedRef.current) return null;
            if (result.state === 'station') {
              await completeWifiSetup(result);
              return null;
            }
            setWifiStatus({ state: result.state, message: result.message, diagnostics: result.diagnostics });
            return session;
          } catch (error) {
            if (['timeout', 'disconnected', 'identity_mismatch', 'stale_boot'].includes(error?.code)) {
              await session.close();
              wifiSessionRef.current = null;
            }
            setWifiStatus({ state: 'error', message: error?.code === 'attempt_mismatch'
              ? 'This card restarted or another Wi-Fi attempt replaced the previous one. Check its local setup page, or enter the network details again.'
              : usbWifiErrorMessage(error?.code) });
            return wifiSessionRef.current;
          }
        }
        setWifiStatus({ state: 'ready', message: usbWifiSetupMessage(session.identity) });
        return session;
      } catch (error) {
        if (!current()) return null;
        if (error?.name !== 'NotFoundError') check.problem(error?.code);
        if (['timeout', 'disconnected', 'identity_mismatch', 'stale_boot'].includes(error?.code)) {
          await wifiSessionRef.current?.close();
          wifiSessionRef.current = null;
        }
        const setupAfterWrite = context.factoryWriteVerified && isCh340Port(context.port)
          && error?.code === 'timeout' && !context.flow?.usbWifiAttempt;
        if (setupAfterWrite) {
          setWifiPassword('');
          setWifiPasswordVisible(false);
        }
        const lostAfterWrite = context.factoryWriteVerified && !context.flow?.usbWifiAttempt && error?.code === 'disconnected';
        context.droppedPort = lostAfterWrite;
        if (mountedRef.current) setWifiStatus(error?.name === 'NotFoundError'
          ? previousStatus
          : { state: 'error', message: lostAfterWrite
            ? 'The firmware write finished. Studio lost USB before it could verify the restart. Select USB card again and choose the same card. You do not need to erase it again.'
            : usbWifiErrorMessage(error?.code), setupAfterWrite });
        if (context.kind === 'preserving-update' && !preservingUsbRuntimeVerifiedRef.current) {
          if (isCh340Port(context.port) && ['timeout', 'disconnected'].includes(error?.code)) {
            throw new Error('No running firmware reply on CH340. Some releases only answer on native ESP32 USB. Keep the cable connected and use Check running firmware over local network. The update result remains unknown.');
          }
          throw new Error(`${usbWifiErrorMessage(error?.code)} The update result remains unknown.`);
        }
        return null;
      } finally { check.finish('cancelled'); }
    };

    const checkCurrentWifiUsbAttempt = async () => {
      const context = wifiInstallRef.current;
      const session = wifiSessionRef.current;
      const savedAttempt = context?.kind === 'preserving-update'
        ? readFirmwareUpdateSession()?.usbWifiAttempt || context.attempt
        : context?.flow?.usbWifiAttempt;
      if (!session || !savedAttempt) { await connectWifiUsb(); return; }
      if (wifiBusyRef.current) return;
      wifiBusyRef.current = true;
      setWifiStatus({ state: 'joining', message: 'Checking the current Wi-Fi attempt on this card…' });
      try {
        // A live verified USB session can read the exact attempt without
        // closing and reopening the native serial port. Reopening is reserved
        // for a genuinely disconnected session.
        const result = await session.resumeAttempt(savedAttempt);
        if (!mountedRef.current) return;
        if (result.state === 'station') await completeWifiSetup(result);
        else setWifiStatus({ state: result.state, message: result.message, diagnostics: result.diagnostics });
      } catch (error) {
        if (['timeout', 'disconnected', 'identity_mismatch', 'stale_boot'].includes(error?.code)) {
          await session.close();
          if (wifiSessionRef.current === session) wifiSessionRef.current = null;
        }
        if (mountedRef.current) setWifiStatus({ state: 'error', message: error?.code === 'attempt_mismatch'
          ? 'This card restarted or another Wi-Fi attempt replaced the previous one. Check its local setup page, or enter the network details again.'
          : usbWifiErrorMessage(error?.code) });
      } finally { wifiBusyRef.current = false; }
    };

    const resumePreservingUsbWifi = async ({ port = null } = {}) => {
      const signal = usbSelectionRef.current;
      if (signal.aborted) return false;
      setPreservingUsbStationHost('');
      const saved = readFirmwareUpdateSession();
      const target = updateReleaseState.state === 'ready' ? updateReleaseState.release.manifest : null;
      if (!saved || saved.mode !== 'usb' || !target || saved.cardId !== preservingCard?.id
        || saved.targetBuildId !== target.buildId || saved.targetFirmwareVersion !== target.firmwareVersion
        || saved.targetBuildNumber !== target.buildNumber
        || !['sending', 'verification-unknown', 'restarting', 'pending-reboot', 'probation', 'valid'].includes(saved.phase)) {
        throw new Error('The saved preserving update no longer matches this card and signed release. Reinspect the exact card before continuing.');
      }
      const resultUnknown = ['sending', 'verification-unknown'].includes(saved.phase);
      // A USB-only inspection may not have seen the old runtime boot ID. In
      // that case the already-proven old image and an exact new-build hello
      // with a nonempty boot ID establish the new running target. When the
      // old boot ID exists, openUsbWifiSession additionally rejects its reuse.
      preservingUsbRuntimeVerifiedRef.current = false;
      setPreservingUsbRuntimeVerified(false);
      let selectedPort = port;
      if (!selectedPort) {
        try { selectedPort = await selectEspSerialPort({ signal }); }
        catch (error) {
          if (signal.aborted || error?.name === 'NotFoundError') return false;
          throw new Error('Could not select the updated USB card. Retry with the same card.');
        }
      }
      if (signal.aborted) return false;
      // CH340 identifies the adapter, not the running firmware. Ask for an
      // exact runtime reply without forcing a working UART into the ROM.
      const uart = isCh340Port(selectedPort);
      if (resultUnknown && !uart) {
        // A failed transfer may have left the card in the ESP ROM loader. The
        // retained port (or manual recovery's newly selected port) gets the
        // exact MAC check before the existing software reset; this path never
        // writes firmware or Wi-Fi credentials.
        const connection = await openInspectionPort(selectedPort, signal);
        selectedPort = connection.transport?.device;
        let exactHardware = false;
        try {
          const inspected = await inspectConnectedESP(connection.loader, connection.chip);
          const hardware = { ...inspected, ...validateInstallHardware(inspected) };
          if (hardware.cardId !== saved.cardId || !selectedPort) {
            throw new Error('USB selected a different card. The update result remains unknown.');
          }
          exactHardware = true;
        } finally {
          if (exactHardware) {
            const released = await releaseInspectedConnection(connection.loader, connection.transport);
            if (released !== true) {
              throw new Error('Studio could not release the exact card from ROM inspection. Close and reopen the Studio tab, then select this exact card to check its running firmware. No new update was started.');
            }
          }
          else await disconnectESP(connection.loader, connection.transport);
        }
      }
      if (signal.aborted) return false;
      wifiInstallRef.current = {
        kind: 'preserving-update', port: selectedPort, attempt: saved.usbWifiAttempt || null,
        justReset: Boolean(port && !resultUnknown),
        helloReadyTimeoutMs: (resultUnknown && !uart) || (port && !resultUnknown) ? 12_000 : 0,
        expected: { cardId: saved.cardId, firmwareVersion: saved.targetFirmwareVersion,
          buildId: saved.targetBuildId, buildNumber: saved.targetBuildNumber,
          previousBootId: saved.previousBootId || '' },
      };
      setWifiStatus({ state: 'connecting', message: 'Checking the updated card over USB…' });
      await connectWifiUsb();
      if (signal.aborted) return false;
      if (!preservingUsbRuntimeVerifiedRef.current) {
        throw new Error('Studio could not verify the exact updated firmware and new boot over USB. The update result remains unknown; no data was sent.');
      }
      if (wifiInstallRef.current && wifiSessionRef.current) setInstallState('wifi-setup');
      return { verified: true, wifiReady: Boolean(wifiSessionRef.current) };
    };

    const joinWifiUsb = async (session = wifiSessionRef.current, kept = null) => {
      if (!session || wifiBusyRef.current) return;
      wifiBusyRef.current = true;
      const context = wifiInstallRef.current;
      let attempted = false;
      const credentials = kept || { ssid: wifiSsid, password: wifiPassword, openNetwork: wifiOpenNetwork };
      const forPiece = getPieceSetup().phase === 'working';
      if (forPiece) {
        setWifiSsid(credentials.ssid);
        setWifiOpenNetwork(credentials.openNetwork);
        patchPieceSetup({ network: credentials.ssid });
      }
      setWifiPassword('');
      setWifiPasswordVisible(false);
      setWifiStatus({ state: 'joining', message: 'Sending Wi-Fi details to this card over USB and waiting for it to join…' });
      const trail = beginUsbAction('usb', 'install', session.identity);
      trail.note('wifi');
      try {
        const result = await session.join(credentials, { checkLostProvision: newCard || context.expected?.requireEmpty,
          onAttempt: async ({ id, bootId }) => {
          if (!mountedRef.current || !context || context !== wifiInstallRef.current || session !== wifiSessionRef.current) {
            throw new Error('The USB connection changed. Nothing was sent.');
          }
          if (context.kind === 'preserving-update') {
            const saved = readFirmwareUpdateSession();
            if (!saved || saved.mode !== 'usb' || saved.cardId !== context.expected.cardId
              || saved.targetBuildId !== context.expected.buildId) {
              throw new Error('The saved preserving update changed before Wi-Fi was sent. Nothing was sent.');
            }
            const attempt = { id, bootId, generation: null };
            if (!saveFirmwareUpdateSession({ ...saved, usbWifiAttempt: attempt })) {
              throw new Error('Studio could not save the USB attempt identity before sending Wi-Fi details. Nothing was sent.');
            }
            context.attempt = attempt;
          } else {
            const latest = readCardCommissioning({ flowId: context.flow.flowId }) || context.flow;
            const next = recordCardUsbWifiAttempt(latest, { id, bootId });
            if (!await writeCardCommissioning(next)) throw new Error('Studio could not save the USB recovery identity before sending Wi-Fi details.');
            context.flow = next;
          }
          if (!mountedRef.current || context !== wifiInstallRef.current || session !== wifiSessionRef.current) {
            throw new Error('The USB connection changed. Nothing was sent.');
          }
          attempted = true;
        } });
        // Only details a card really joined with are kept, only for this page,
        // and only while the tick is on (lib/pieceSetup.js).
        if (forPiece && result.state === 'station') rememberPageWifi(credentials);
        else if (kept && result.state === 'failed') forgetPageWifi();
        credentials.password = '';
        if (!mountedRef.current) return;
        if (result.state === 'station') {
          setWifiStatus({ state: 'joined', message: `This exact card joined at ${result.stationIp}. Verifying its local connection next.` });
          trail.note('reply', result.identity);
          const saved = await completeWifiSetup(result);
          if (saved !== false) trail.finish('ok');
        } else {
          trail.finish('failed', 'not-reached');
          setWifiStatus({ state: result.state, message: result.message, diagnostics: result.diagnostics });
        }
      } catch (error) {
        credentials.password = '';
        if (!mountedRef.current || context !== wifiInstallRef.current || session !== wifiSessionRef.current) return;
        if (kept && attempted && !['timeout', 'disconnected'].includes(error?.code)) forgetPageWifi();
        if (['timeout', 'disconnected', 'identity_mismatch', 'stale_boot'].includes(error?.code)) {
          await session.close();
          if (!mountedRef.current || context !== wifiInstallRef.current || session !== wifiSessionRef.current) return;
          wifiSessionRef.current = null;
        }
        if ((newCard || context?.expected?.requireEmpty) && attempted && ['timeout', 'disconnected'].includes(error?.code)
          && context?.flow?.usbWifiAttempt?.bootId === session.identity?.bootId) {
          setWifiStatus({ state: 'connecting', message: 'The USB reply stopped. Checking for this card on Wi-Fi…' });
          trail.note('checking', session.identity, 'wifi');
          const known = readPersistedCardIdentity();
          const result = await recoverUsbJoin(session.identity, credentials.ssid, {
            signal: usbSelectionRef.current, acceptedGeneration: error.handoffGeneration,
            knownHosts: known?.id === session.identity.cardId ? [known.address] : [],
          });
          if (!mountedRef.current || context !== wifiInstallRef.current || result.cancelled) return;
          if (result.ok) {
            trail.note('verified', result.status);
            const saved = await completeWifiSetup({ state: 'station', stationIp: result.host,
              identity: { ...session.identity, bootId: result.status.bootId }, handoffGeneration: error.handoffGeneration });
            if (saved !== false) trail.finish('ok');
          } else setWifiStatus({ state: 'error', message: result.message });
          return;
        }
        trail.problem(error?.code);
        if (mountedRef.current) setWifiStatus({ state: 'error', message: usbWifiErrorMessage(error?.code, error?.busyReason) });
      } finally {
        credentials.password = '';
        wifiBusyRef.current = false;
        if (attempted) trail.finish('failed', 'unconfirmed');
        else trail.finish('cancelled');
      }
    };

    const scanWifiUsb = async event => {
      const session = wifiSessionRef.current;
      if (!session || wifiBusyRef.current) return;
      const scanButton = event.currentTarget;
      wifiBusyRef.current = true;
      const scanning = { state: 'scanning', message: 'Scanning… You can type the network name while you wait.' };
      setWifiStatus(scanning);
      try {
        const testDeadlineMs = import.meta.env.DEV && window.__LW_USB_WIFI_SCAN_DEADLINE_MS_FOR_TEST__;
        const deadline = Date.now() + (Number.isFinite(testDeadlineMs) ? Math.max(100, testDeadlineMs) : 20_000);
        const currentSession = () => mountedRef.current && wifiSessionRef.current === session;
        let result = null;
        let refresh = true;
        let waitingForBusy = false;
        let attempts = 0;
        while (currentSession()) {
          if (attempts > 0 && Date.now() >= deadline) break;
          attempts += 1;
          try {
            result = await session.scan({ refresh });
            if (!currentSession()) return;
            refresh = false;
            if (waitingForBusy && result.scanning) setWifiStatus(scanning);
            waitingForBusy = false;
            if (!result.scanning) break;
          } catch (error) {
            if (!currentSession()) return;
            if (!retryUsbWifiScan(error)) throw error;
            waitingForBusy = true;
            setWifiStatus({ state: 'scanning', message: 'Card is busy. You can type the network name while you wait.' });
          }
          if (Date.now() >= deadline) break;
          await new Promise(resolve => setTimeout(resolve, refresh ? 1_000 : 600));
        }
        if (!currentSession()) return;
        if (waitingForBusy) {
          setWifiStatus({ state: 'error', message: 'Card is busy. Try scanning again when Wi-Fi setup settles, or enter the network name.' });
          return;
        }
        setWifiNetworks(result.networks);
        setWifiStatus({ state: 'ready', message: result.scanning ? 'Scan is still running. Type the network name or scan again.'
          : result.networks.length ? 'Choose a network below or type its name.'
            : 'No networks found. Type the network name below or scan again.' });
        // Only move on for someone still waiting on Scan. They may already
        // have started typing in another field while the card was looking.
        if (!result.scanning && !result.networks.length && document.activeElement === scanButton) {
          document.getElementById('usb-wifi-ssid')?.focus();
        }
      } catch (error) {
        if (['timeout', 'disconnected', 'identity_mismatch', 'stale_boot'].includes(error?.code)) {
          await session.close();
          if (wifiSessionRef.current === session) wifiSessionRef.current = null;
        }
        if (mountedRef.current && (wifiSessionRef.current === session || !wifiSessionRef.current)) {
          setWifiStatus({ state: 'error', message: usbWifiErrorMessage(error?.code, error?.busyReason) });
        }
      } finally { wifiBusyRef.current = false; }
    };

    const wifiBusy = ['connecting', 'joining', 'scanning', 'saving-progress'].includes(wifiStatus.state);
    const pendingSetupSave = Boolean(pendingSetupSaveRef.current
      && pendingSetupSaveRef.current.context === wifiInstallRef.current);
    const hasSavedWifiAttempt = Boolean(wifiInstallRef.current?.kind === 'preserving-update'
      ? readFirmwareUpdateSession()?.usbWifiAttempt || wifiInstallRef.current.attempt
      : wifiInstallRef.current?.flow?.usbWifiAttempt);
    const preservingUsbWifi = wifiInstallRef.current?.kind === 'preserving-update';
    const checkingWifiUsb = wifiStatus.state === 'connecting';
    const usbSetupBlocked = installState === 'wifi-setup' && !wifiSessionRef.current && !pendingSetupSave;
    const wifiEntered = Boolean(wifiSsid || wifiPassword || wifiOpenNetwork);
    const inputIssue = usbWifiInputIssue({ ssid: wifiSsid, password: wifiPassword, openNetwork: wifiOpenNetwork });
    const invalidBeforeInstall = installState !== 'wifi-setup' && wifiEntered && Boolean(inputIssue);
    const showIssue = wifiEntered && !wifiBusy && !pendingSetupSave && installState !== 'installing'
      && (inputIssue === 'ssid' || wifiPassword || (invalidBeforeInstall && eraseConfirmed));
    const networkIssue = Boolean(showIssue && inputIssue === 'ssid');
    const passwordIssue = Boolean(showIssue && inputIssue === 'password');
    const canJoinWifi = Boolean(installState === 'wifi-setup' && wifiSessionRef.current && !wifiBusy
      && !pendingSetupSave && !inputIssue);
    const submitWifiOnEnter = event => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.repeat || !canJoinWifi) return;
      event.preventDefault();
      void joinWifiUsb();
    };
    const needsCardSetupPage = usbSetupBlocked && wifiStatus.setupAfterWrite && !hasSavedWifiAttempt;
    const openWifiSetupPage = () => {
      const result = openLocalCardPage('192.168.4.1', { path: '/?wifiSetup=1', reason: 'usb-wifi-fallback' });
      setWifiPageError(result.ok ? '' : 'The card setup page could not open. Allow the popup, then try again.');
    };
    const reconnectWifiSetup = () => {
      const flow = wifiInstallRef.current?.flow;
      if (getPieceSetup().phase) leavePieceSetup();
      if (flow) {
        setWifiPassword('');
        setWifiPasswordVisible(false);
        setCommissioning(readCardCommissioning({ flowId: flow.flowId }) || flow);
        setSelectedStage('install-safely');
        setInstallState('idle');
      }
      void onConnectCard?.(commissioningReconnectHost(flow, cardLink, {
        storedHost: readStoredCardHost(), history: readStoredCardHostHistory(),
      }));
    };
    const holdsUsbCard = (id) => Boolean(id && inspectionRef.current?.cardId === id
      && getActiveUsbInspection() === inspectionRef.current && !inspectionReleaseRef.current
      && !inspectionInvalidRef.current && loaderRef.current && transportRef.current
      && transportRef.current.device?.connected !== false);
    // Wi-Fi can finish reconnecting after the chip check. Retire this
    // inspection and its consent even if that connection later drops.
    const connectedDuringInspection = newCard && cardState.state === 'ready' && installState === 'idle'
      && protectsConnectedCard(cardLink, cardState.hardware?.cardId);
    useEffect(() => {
      if (!connectedDuringInspection || installingRef.current) return;
      setEraseConfirmed(false);
      clearWifiForm();
      setCardState({ state: 'error', hardware: null, choosePort: true,
        error: 'This card connected while Studio was checking USB. Nothing was erased. Choose another USB port.' });
      void releaseHeldInspection({ clearRegistry: true, preserveState: true, invalidate: true });
    }, [connectedDuringInspection]);
    const startFactoryReset = (expectedCardId = '') => {
      if (findingRef.current || installingRef.current || resumeUsbBusyRef.current || activeWifiUpdateCardId || wifiReadbackPending) return;
      // Changing from update to reset can keep the exact inspection still
      // held here. Consent and Wi-Fi details never carry over with it.
      const keepInspection = preservingMode === 'usb' && usbInspectionReady
        && expectedCardId === cardState.hardware.cardId && holdsUsbCard(expectedCardId);
      // USB inspection takes the active card offline. Preserve only its
      // exact boot and project evidence from the deliberate Reset choice.
      const source = cardLink?.card?.id === expectedCardId && cardLink.validatedBootId === cardLink.readiness?.bootId
        && ['connected-direct', 'connected-bridge'].includes(cardLink.state) ? cardLink.readiness : null;
      resetSourceRef.current = source?.cardId === expectedCardId && source.bootId ? {
        cardId: source.cardId, bootId: source.bootId, hasProject: source.knownGoodProject,
        projectId: source.projectId || '', projectName: source.projectName || '',
      } : null;
      setFactoryResetTarget(expectedCardId);
      setEraseConfirmed(false);
      if (!keepInspection) setCardState({ state: 'idle', hardware: null, error: '' });
      wifiInstallRef.current = null;
      clearWifiForm();
      setWifiStatus({ state: 'idle', message: '' });
      setInstallState('idle');
      setSelectedStage(keepInspection ? 'install-safely' : 'connect-card');
    };
    const usbSetupRecovery = needsCardSetupPage ? (
      <section className="card install-action-card usb-wifi-form">
        <p role="status" data-testid="usb-wifi-status">
          The firmware write passed verification. This USB connection didn’t answer after restart. You can finish setup without erasing again.
        </p>
        <p>Join <strong>{setupNetworkLabelForCardId(wifiInstallRef.current?.expected.cardId)}</strong> in your Wi-Fi settings, then open the setup page.</p>
        <div className="install-confirm-action">
          <button type="button" className="btn primary" onClick={openWifiSetupPage}>Open card setup</button>
        </div>
        {wifiPageError && <p role="alert">{wifiPageError}</p>}
        <details className="usb-wifi-help">
          <summary>Other connection options</summary>
          <div>
            <p>If the card has already joined your network, reconnect from a device on that network.</p>
            <div className="install-confirm-action">
              <button type="button" className="btn" onClick={reconnectWifiSetup}>Reconnect over Wi-Fi</button>
              <button type="button" className="btn" onClick={() => { void connectWifiUsb(); }}>Retry USB setup</button>
              <button type="button" className="btn" onClick={() => { void connectWifiUsb({ choosePort: true }); }}>Select USB card again</button>
            </div>
          </div>
        </details>
      </section>
    ) : (
      <section className="card install-action-card usb-wifi-form">
        <p role={wifiStatus.state === 'error' ? 'alert' : 'status'} data-testid="usb-wifi-status">{wifiStatus.message}</p>
        <div className="install-confirm-action">
          <button type="button" className="btn" onClick={() => { void connectWifiUsb(); }}>Retry USB setup</button>
          <button type="button" className={wifiInstallRef.current?.droppedPort ? 'btn primary' : 'btn'} onClick={() => { void connectWifiUsb({ choosePort: true }); }}>Select USB card again</button>
        </div>
        <p>If the card is already on Wi-Fi, connect this computer to the same Wi-Fi and reconnect.</p>
        <div className="install-confirm-action">
          <button type="button" className="btn primary" onClick={reconnectWifiSetup}>Reconnect over Wi-Fi</button>
        </div>
        <p>If you see <strong>{setupNetworkLabelForCardId(wifiInstallRef.current?.expected.cardId)}</strong>, join it in this computer’s Wi-Fi settings and open the card setup page. After the card joins your network, switch this computer back to that network and reconnect.</p>
        <div className="install-confirm-action">
          <button type="button" className="btn" onClick={openWifiSetupPage}>Use card setup page instead</button>
        </div>
        {wifiPageError && <p role="alert">{wifiPageError}</p>}
      </section>
    );
    const scanningWifi = wifiStatus.state === 'scanning';
    const showScan = installState === 'wifi-setup' && wifiSessionRef.current && !pendingSetupSave;
    const showNetworkStatus = showScan && ['ready', 'scanning', 'error'].includes(wifiStatus.state);
    const wifiForm = (
      <section className="card install-action-card usb-wifi-form" data-testid="usb-wifi-setup">
        <div className="install-action-copy">
          {installState !== 'wifi-setup' && <h2>{newCard ? 'Wi-Fi for this card' : factoryReset ? 'Wi-Fi after reset (optional)' : 'Wi-Fi after installation (optional)'}</h2>}
          <p>{pendingSetupSave ? 'The card joined Wi-Fi. Save the verified setup result to continue.'
            : factoryReset && installState !== 'wifi-setup'
              ? newCard ? 'Use the 2.4 GHz Wi-Fi this computer is on. Leave this blank to pick from a list after the install.'
                : 'Enter your 2.4 GHz network now to reconnect automatically after the reset, or leave this blank for later.'
              : installState !== 'wifi-setup'
                ? 'Use your home or gallery 2.4 GHz Wi-Fi, or leave both fields blank to scan after installation. Keep USB connected.'
                : 'Use your home or gallery 2.4 GHz Wi-Fi. Keep USB connected.'}</p>
          <details className="usb-wifi-help">
            <summary>Wi-Fi setup details</summary>
            <div>
              <p>Keep this computer on its normal network.</p>
              <p>Choose your home or gallery network, not the Lightweaver setup hotspot.</p>
              {installState !== 'wifi-setup' && <p>If you do not know the network name, leave the fields blank and scan nearby networks from this card after installation.</p>}
              <p>You can type a hidden network’s name here. Wi-Fi names can use up to 32 bytes. Some non-English characters use more than one byte.</p>
              <p>{piecePhase
                ? 'Wi-Fi details go only to the card over USB. While the tick below is on, this open page keeps them for the next card. Closing the page or turning off the tick forgets them. Studio never saves them.'
                : 'Wi-Fi details go only to this verified card over USB. Studio never saves them.'}</p>
              <p>You can set up Wi-Fi later on the card setup page.</p>
            </div>
          </details>
        </div>
        <fieldset disabled={(wifiBusy && !scanningWifi) || pendingSetupSave || installState === 'installing' || (preservingUsbWifi && !preservingUsbRuntimeVerified)}>
          {showScan && (
            <div className="usb-wifi-network-row">
              <button type="button" className="btn" aria-disabled={scanningWifi} onClick={scanningWifi ? undefined : scanWifiUsb}>Scan nearby networks</button>
              {showNetworkStatus && <p id="usb-wifi-network-status" role="status" data-testid="usb-wifi-status">{wifiStatus.message}</p>}
            </div>
          )}
          {wifiNetworks.length > 0 && <select aria-label="Nearby Wi-Fi networks" disabled={scanningWifi} value="" onChange={event => {
            const network = wifiNetworks[Number(event.target.value)];
            if (network) { setWifiSsid(network.ssid); setWifiOpenNetwork(!network.secure); setWifiPassword(''); setWifiPasswordVisible(false); }
          }}><option value="" disabled>Choose a nearby network</option>{wifiNetworks.map((network, index) => <option key={`${network.ssid}-${index}`} value={index}>{network.ssid}{network.secure ? '' : ' (open)'}</option>)}</select>}
          <label htmlFor="usb-wifi-ssid">Wi-Fi network name</label>
          <input id="usb-wifi-ssid" data-testid="usb-wifi-ssid" value={wifiSsid} onChange={event => setWifiSsid(event.target.value)}
            aria-invalid={networkIssue} aria-describedby={networkIssue ? 'usb-wifi-input-issue' : showNetworkStatus ? 'usb-wifi-network-status' : undefined}
            autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="Type the network name here" />
          <label htmlFor="usb-wifi-password">Wi-Fi password</label>
          <div className="usb-wifi-password-row">
            <input id="usb-wifi-password" data-testid="usb-wifi-password" type={wifiPasswordVisible ? 'text' : 'password'} value={wifiPassword}
              aria-invalid={passwordIssue} aria-describedby={passwordIssue ? 'usb-wifi-input-issue' : undefined}
              onChange={event => setWifiPassword(event.target.value)} onKeyDown={submitWifiOnEnter} autoComplete="new-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} disabled={wifiOpenNetwork} />
            <button type="button" className="btn usb-wifi-password-toggle" aria-controls="usb-wifi-password" aria-label={`${wifiPasswordVisible ? 'Hide' : 'Show'} Wi-Fi password`} aria-pressed={wifiPasswordVisible} disabled={wifiOpenNetwork} onClick={() => setWifiPasswordVisible(visible => !visible)}>{wifiPasswordVisible ? 'Hide' : 'Show'}</button>
          </div>
          <label className="usb-wifi-open-network"><input type="checkbox" checked={wifiOpenNetwork} onChange={event => { setWifiOpenNetwork(event.target.checked); setWifiPassword(''); setWifiPasswordVisible(false); }} /> This is an open network (no password)</label>
          {piecePhase === 'working' && <KeepWifiTick />}
          {(networkIssue || passwordIssue) && <p id="usb-wifi-input-issue" role="status">
            {networkIssue ? 'Enter a network name of up to 32 bytes. Some characters take more than one byte.'
              : 'Enter a password with 8 to 63 printable ASCII characters, or choose an open network.'}
          </p>}
          {invalidBeforeInstall && (networkIssue || passwordIssue) && (
            <button type="button" className="btn" onClick={clearWifiForm}>Set up Wi-Fi later</button>
          )}
        </fieldset>
        {installState === 'wifi-setup' && <>
          {!showNetworkStatus && <p role={wifiStatus.state === 'save-pending' ? 'alert' : 'status'} data-testid="usb-wifi-status">{wifiStatus.message}</p>}
          {wifiStatus.state === 'failed' && wifiStatus.diagnostics && <details className="usb-wifi-help" data-testid="usb-wifi-failure-details">
            <summary>Connection details</summary>
            <p>Stage: {wifiStatus.diagnostics.stage || 'not reported'}</p>
            <p>Driver reason: {wifiStatus.diagnostics.driverReason ?? 'not reported'}</p>
            {wifiStatus.diagnostics.cardNote && <p>Card note: {wifiStatus.diagnostics.cardNote}</p>}
          </details>}
          {wifiStatus.state === 'failed' && !wifiOpenNetwork && !wifiPassword && <p role="status" data-testid="usb-wifi-retry-guidance">Keep USB connected. Check or choose the gallery network, re-enter its password, then select “Join Wi-Fi over USB” again. You do not need to reinstall firmware.</p>}
          <div className="install-confirm-action">
            {pendingSetupSave ? <button type="button" className="btn primary" disabled={wifiBusy} onClick={retrySavingSetupProgress}>Retry saving setup progress</button>
              : wifiSessionRef.current ? <>
              <button type="button" className="btn primary" disabled={!canJoinWifi} onClick={() => { void joinWifiUsb(); }}>Join Wi-Fi over USB</button>
              {hasSavedWifiAttempt && <button type="button" className="btn" disabled={wifiBusy} onClick={checkCurrentWifiUsbAttempt}>Check current attempt</button>}
            </> : null}
          </div>
          {!pendingSetupSave && <details className="usb-wifi-help" data-testid="usb-wifi-other-options">
            <summary>Other ways to connect</summary>
            <div>
              {!hasSavedWifiAttempt && <div className="install-confirm-action">
                <button type="button" className="btn" disabled={wifiBusy} onClick={checkCurrentWifiUsbAttempt}>Reconnect USB setup</button>
              </div>}
              <p>To use the card setup page, first join the card’s Lightweaver setup network on this computer.</p>
              <div className="install-confirm-action">
                <button type="button" className="btn" disabled={wifiBusy} onClick={openWifiSetupPage}>Use card setup page instead</button>
              </div>
              {wifiPageError && <p role="alert">{wifiPageError}</p>}
            </div>
          </details>}
        </>}
      </section>
    );

    const install = async () => {
      // The erase tick may be skipped only for a board whose start-up areas were
      // read and found empty, and only for a piece the person asked to install.
      const pieceInstall = getPieceSetup().phase === 'working';
      if ((!eraseConfirmed && !(pieceInstall && bootAreaErased)) || invalidBeforeInstall || cardState.state !== 'ready' || releaseState.state !== 'ready' || installingRef.current || findingRef.current) return;
      if (factoryResetTarget && cardState.hardware.cardId !== factoryResetTarget) return;
      if (newCard && (cardState.hardware.cardId === connectedCardId
        || protectsConnectedCard(getCardLinkState(), cardState.hardware.cardId))) return;
      installingRef.current = true;
      setWifiPasswordVisible(false);
      const trail = beginUsbAction('install', 'install', { cardId: cardState.hardware.cardId, bootId: cardState.previousBootId });
      trail.note('verify');
      setInstallState('installing');
      setProgress(0);
      // Stop at the boundary of the current version read. Cancelling
      // mid-packet would require a second USB inspection even on success.
      await firmwareReadRef.current.done;
      if (!mountedRef.current || !holdsUsbCard(cardState.hardware.cardId)) {
        trail.finish('blocked', 'unverified');
        installingRef.current = false;
        await releaseHeldInspection({ clearRegistry: true, preserveState: true, invalidate: true });
        if (!mountedRef.current) return;
        setInstallState('idle');
        setEraseConfirmed(false);
        clearWifiForm();
        setCardState({ state: 'error', hardware: null,
          error: 'USB firmware inspection failed. Select this exact USB card again before installing. Nothing was written.' });
        if (pieceInstall) stopPieceStep('software', 'The cable connection was lost before anything was written. Try again.');
        return;
      }
      const { manifest, bytes } = releaseState.release;
      const file = new File([bytes], `lightweaver-${manifest.firmwareVersion}.bin`, { type: 'application/octet-stream' });
      let handedToFlashWorkflow = false;
      let pendingFlow = null;
      let writeStarted = false;
      let writeFinished = false;
      let writeError = null;
      let released = false;
      const checkTarget = () => {
        if (!mountedRef.current || !holdsUsbCard(cardState.hardware.cardId)) {
          throw new Error('The USB connection changed. Select the card again. Nothing was erased.');
        }
        refuseConnectedCard(cardState.hardware.cardId, { port: transportRef.current.device, hardware: cardState.hardware });
      };
      try {
        checkTarget();
        const record = await persistProject();
        checkTarget();
        const resetSource = factoryResetTarget && resetSourceRef.current?.cardId === cardState.hardware.cardId
          ? resetSourceRef.current : null;
        const started = beginCardCommissioning({
          source: 'web-serial',
          // An inspected card is never sent a project, also after a reload.
          operation: newCard ? 'inspect-card' : 'install-current-release',
          strategy: 'clean-recovery',
          projectRecord: record,
          projectRevision: projectLifecycle.editedRevision,
          projectGeneration: projectLifecycle.generation,
          installTarget: {
            id: cardState.hardware.cardId,
            firmwareVersion: releaseState.release.manifest.firmwareVersion,
            buildId: releaseState.release.manifest.buildId,
            buildNumber: releaseState.release.manifest.buildNumber,
            previousBootId: cardState.previousBootId || resetSource?.bootId || (cardLink?.card?.id === cardState.hardware.cardId ? cardLink?.readiness?.bootId : ''),
          },
        });
        if (!await writeCardCommissioning(started)) {
          throw new Error('Studio could not save the card setup recovery step. Make browser storage available, then find this exact card and retry. Nothing was written');
        }
        pendingFlow = started;
        checkTarget();
        const beforeWrite = () => {
          checkTarget();
          clearActiveUsbInspection(inspectionRef.current);
          inspectionRef.current = null;
          setCommissioning(started);
          writeStarted = true;
          trail.note('erase');
        };
        // Keep the granted Web Serial port: flashFirmwareAndRelease closes the
        // esptool transport, but the permission survives, so the same port can
        // be reopened at 115200 to watch the card narrate its own boot.
        const serialPort = transportRef.current?.device || null;
        handedToFlashWorkflow = true;
        await flashFirmwareAndRelease({
          loader: loaderRef.current,
          transport: transportRef.current,
          file,
          address: 0,
          eraseAll: true,
          flashFirmware: async (...args) => {
            // Progress can reach 100% before the final verification. Preserve
            // its result even if the subsequent USB close also fails.
            try {
              await flashFirmware(...args, beforeWrite);
              writeFinished = true;
            } catch (error) {
              writeError = error;
              throw error;
            }
          },
          disconnectESP: async (loader, transport) => {
            released = await (writeStarted ? disconnectESP(loader, transport) : releaseInspectedConnection(loader, transport));
            // A refused close makes the workflow throw. Keep only the proof
            // needed for a fresh check on Wi-Fi after reloading this tab.
            noteCompletedFactoryWrite(started, manifest, { resetSource, writeStarted, writeFinished, released });
            return released;
          },
          onProgress: setProgress,
        });
        loaderRef.current = null;
        transportRef.current = null;
        installingRef.current = false;
        setProgress(1);
        trail.note('startup', { cardId: cardState.hardware.cardId });
        beginInstallFirmwareVerification({
          cardId: cardState.hardware.cardId,
          buildNumber: releaseState.release.manifest.buildNumber,
          buildId: releaseState.release.manifest.buildId,
          previousBuildId: cardState.hardware.buildId,
          previousBootId: started.installTarget.previousBootId,
        });
        setCardState(previous => ({ state: 'verifying', hardware: previous.hardware, error: '' }));
        wifiInstallRef.current = {
          flow: started, port: serialPort, factoryWriteVerified: true, justReset: true, helloReadyTimeoutMs: 12_000,
          beforeReset: cardState.beforeReset,
          expected: { cardId: cardState.hardware.cardId, firmwareVersion: manifest.firmwareVersion,
            buildId: manifest.buildId, buildNumber: manifest.buildNumber,
            requireEmpty: Boolean(resetSource),
            previousBootId: started.installTarget.previousBootId },
        };
        setInstallState('wifi-setup');
        const kept = pieceInstall ? pageWifi() : null;
        setPieceAutoJoin(Boolean(kept));
        const session = await connectWifiUsb({ trail });
        if (session && kept) await joinWifiUsb(session, kept);
        else if (session && wifiSsid && (wifiOpenNetwork || wifiPassword)) await joinWifiUsb(session);
        else if (session && pieceInstall) void scanWifiUsb({ currentTarget: undefined });
        setPieceAutoJoin(false);
      } catch (error) {
        trail.finish(writeStarted ? 'failed' : 'blocked', writeStarted ? 'unconfirmed' : 'unverified');
        setPieceAutoJoin(false);
        if (!writeStarted) {
          if (inspectionRef.current) clearActiveUsbInspection(inspectionRef.current);
          inspectionRef.current = null;
          if (pendingFlow) await clearCardCommissioning({ flowId: pendingFlow.flowId }).catch(() => {});
        }
        if (!handedToFlashWorkflow) released = await releaseInspectedConnection(loaderRef.current, transportRef.current).catch(() => false);
        const cause = writeError || error;
        const issue = factoryInstallIssue({ writeStarted, writeFinished, released, error: cause });
        if (pieceInstall) stopPieceStep('software', issue.message);
        setEraseConfirmed(false);
        clearWifiForm();
        loaderRef.current = null;
        transportRef.current = null;
        installingRef.current = false;
        setInstallState('error');
        setCardState({ state: 'error', hardware: null, connectedId: cause?.connectedId, connectedUsb: cause?.connectedUsb,
          error: issue.message, installDetail: issue.detail });
      } finally { trail.finish('cancelled'); }
    };

    const openStage = async (stage) => {
      if (findingRef.current || installingRef.current || installState === 'installing' || installState === 'observing' || installState === 'wifi-setup') return;
      // Looking at the cable again is navigation. Leave the interrupted
      // attempt intact until a new inspection or a verified resume finishes.
      if (stage === 'connect-card' && interruptedInstallFlowId && interruptedInstallFlowId === commissioning?.flowId
        && commissioning.stage === 'install-safely') {
        setSelectedStage(stage);
        return;
      }
      // Don't drop an open USB inspection or start a setup record based on
      // old firmware when this card cannot boot a setup application.
      if (bootAreaErased && (stage === 'set-up-card' || stage === 'check-lights')) return;
      let inspectedCardId = cardState.state === 'ready' ? cardState.hardware?.cardId : '';
      // USB inspection holds the ESP32-S3 in its ROM loader while reading the
      // installed firmware. The setup and light-check steps need the running
      // card application, so restart it and release COM before opening either
      // step. Otherwise its setup AP disappears while Studio keeps trying an
      // old station address.
      if (inspectionRef.current && stage !== 'connect-card' && stage !== 'install-safely') {
        const { released, cardId } = await releaseActiveUsbInspection();
        if (!released) {
          setCardState(previous => ({
            ...previous,
            state: 'error',
            error: 'Studio could not restart this card after USB inspection. Close other serial tools, then try again.',
          }));
          return;
        }
        inspectedCardId = cardId || inspectedCardId;
        requireFreshRuntimeAfterUsbInspection(cardId);
        setUsbInspectionReleasedForSetup(true);
      }
      let flow = readCardCommissioning() || commissioning;
      const official = releaseState.state === 'ready' ? releaseState.release.manifest : null;
      // Setup can use a same-ID record as the target for *revalidation*.
      // Keep its version and revision together; publishing a newer build
      // does not change the firmware that this older card has to prove.
      const priorFirmware = bootAreaErased ? null : installedFirmware || cardLink?.card || readPersistedCardIdentity();
      const priorCardId = priorFirmware?.id || priorFirmware?.cardId || '';
      const remembered = !inspectedCardId || priorCardId === inspectedCardId ? priorFirmware : null;
      const expectedVersion = updatePlan.state === 'same' && official?.firmwareVersion
        ? official.firmwareVersion : remembered?.firmwareVersion;
      if (!flow && (stage === 'set-up-card' || stage === 'check-lights')) {
        const project = serializeProject();
        flow = beginCardCommissioning({
          source: 'web-serial',
          operation: 'install-current-release',
          projectRecord: {
            id: project?.id || 'studio-project',
            updatedAt: Date.now(),
            project,
          },
          projectRevision: projectLifecycle.editedRevision,
          projectGeneration: Number.isSafeInteger(projectLifecycle.generation) ? projectLifecycle.generation : 0,
          installTarget: {
            // ROM proves the card ID. The running firmware still needs its own readback.
            id: inspectedCardId || priorCardId,
            firmwareVersion: expectedVersion || official?.firmwareVersion || '',
            buildId: remembered?.buildId || official?.buildId || '',
          },
        });
      }
      if (flow) {
        const card = remembered && {
          ...remembered,
          firmwareVersion: expectedVersion,
          buildId: remembered.buildId || official?.buildId,
        };
        try {
          const next = selectCardCommissioningStage(flow, stage, { card });
          await writeCardCommissioning(next);
          setCommissioning(next);
        } catch {
          try {
            const fresh = readCardCommissioning();
            if (fresh) {
              const next = selectCardCommissioningStage(fresh, stage, { card });
              await writeCardCommissioning(next);
              setCommissioning(next);
            }
          } catch {
            // The clicked step still opens. A stale persist must not lock the map.
          }
        }
      }
      setSelectedStage(stage);
    };

    // One press: ask for the cable, copy the project when this is a second
    // piece, then look at the card. The chooser comes first, because the
    // browser only opens it straight after the press.
    const installPiece = async () => {
      if (pieceBusy || findingRef.current || installingRef.current) return;
      setPieceBusy(true);
      patchPieceSetup({ problem: null, handReason: '' });
      try {
        const signal = usbSelectionRef.current;
        const port = window.__LW_FIND_INSTALL_CARD_FOR_TEST__ && import.meta.env.DEV ? null : await selectEspSerialPort({ signal });
        if (!await piece.prepare()) throw new Error('The piece is not open yet. Try again.');
        await new Promise(resolve => setTimeout(resolve, 0));
        if (signal.aborted) return;
        patchPieceSetup({ phase: 'finding' });
        await inspectGranted.current({ suppliedPort: port, forPiece: true });
        setPieceFound(count => count + 1);
      } catch (error) {
        if (error?.name !== 'NotFoundError' && error?.name !== 'AbortError') {
          patchPieceSetup({ phase: 'pick', problem: { step: '', sentence: error?.message || 'The card could not be opened. Try again.' } });
        } else patchPieceSetup({ phase: 'pick' });
      } finally {
        if (mountedRef.current) setPieceBusy(false);
      }
    };
    const beginPieceInstall = () => {
      piece.forgetWanted();
      patchPieceSetup({ phase: 'working', card: { cardId: cardState.hardware.cardId } });
      startPieceStep('software');
      void install();
    };
    // What the cable check found, read from the render that holds its answer.
    useEffect(() => {
      if (!pieceFound || piecePhase !== 'finding') return;
      if (installState === 'wifi-setup') {
        // A card that already runs the software and holds nothing.
        const kept = pageWifi();
        piece.forgetWanted();
        patchPieceSetup({ phase: 'working', card: { cardId: wifiInstallRef.current?.expected.cardId || '' } });
        finishPieceStep('software');
        startPieceStep('wifi');
        if (kept) {
          setPieceAutoJoin(true);
          void joinWifiUsb(wifiSessionRef.current, kept).finally(() => setPieceAutoJoin(false));
        } else void scanWifiUsb({ currentTarget: undefined });
        return;
      }
      if (cardState.state === 'ready') {
        const problem = piece.cardProblem(cardState.hardware.cardId);
        if (problem) {
          void releaseHeldInspection({ clearRegistry: true });
          patchPieceSetup({ phase: 'pick', problem: { step: '', sentence: problem } });
        } else if (bootAreaErased) beginPieceInstall();
        else patchPieceSetup({ phase: 'erase' });
        return;
      }
      patchPieceSetup({ phase: 'pick', problem: { step: '',
        sentence: cardState.error || 'The card was not found. Check the cable, then try again.' } });
      setCardState({ state: 'idle', hardware: null, error: '' });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pieceFound]);

    const resetForNextCard = () => {
      pieceFlowRef.current = null;
      wifiInstallRef.current = null;
      clearWifiForm();
      setWifiStatus({ state: 'idle', message: '' });
      setCardState({ state: 'idle', hardware: null, error: '' });
      setUsbHelloNote('');
      setUsbHelloCard(null);
      setEraseConfirmed(false);
      setProgress(0);
      setCommissioning(readCardCommissioning());
      setSelectedStage('connect-card');
      setInstallState('idle');
    };
    const retryPiece = () => {
      const stopped = piece.setup.problem?.step;
      if (stopped === 'software') {
        resetForNextCard();
        patchPieceSetup({ phase: 'pick', problem: null, step: '', done: [], card: null });
      } else void piece.run(pieceFlowRef.current);
    };
    // Every stopped line has today's own control behind it.
    const finishPieceByHand = () => {
      const stopped = piece.setup.problem?.step;
      const flow = readCardCommissioning();
      leavePieceSetup();
      if (stopped === 'piece') window.location.hash = withHomePage(window.location.hash, 'artworks');
      else if (flow) { setCommissioning(flow); setSelectedStage('set-up-card'); }
      else window.location.hash = 'screen=card&section=overview';
    };
    const canSetUpPiece = piece.eligible && capabilities.canWebSerialInstall && !recoverySession && !wifiReadbackPending && !wifiUpdateActive;
    // Another screen, or the note about a wiped card, already knows the card or
    // the piece. Go on from there: the pictures open with that piece picked.
    const pieceWantedRef = useRef('');
    useEffect(() => {
      if (!canSetUpPiece || !piece.wantedKey || findingRef.current || !['idle', 'complete'].includes(installState)
        || (piecePhase && (piecePhase !== 'pick' || pieceWantedRef.current === piece.wantedKey))) return;
      pieceWantedRef.current = piece.wantedKey;
      setPlainInstall(false);
      if (inspectionRef.current) void releaseHeldInspection({ clearRegistry: true });
      if (piece.suggested) void piece.choose(piece.suggested);
      else patchPieceSetup({ phase: 'pick', project: null, name: '', takeover: null, problem: null, handReason: '' });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canSetUpPiece, piece.wantedKey, piecePhase, installState, cardState.state]);
    const pieceAsk = piecePhase === 'pick' || piecePhase === 'finding' || (!piecePhase && piece.eligible && !plainInstall
      && !updateIntent && !preservingMode && !factoryReset && !commissioning && !recoverySession && !wifiReadbackPending
      && !awaitingRememberedCardLink && !preparingCable && capabilities.canWebSerialInstall && !pendingInspection.current
      && cardState.state === 'idle' && !cardState.choosePort && installState === 'idle' && !usbHelloCard && !usbHelloNote);
    const newCardButton = canSetUpPiece && (
      <button className="btn" type="button" data-testid="set-up-new-card" onClick={() => { setPlainInstall(false); patchPieceSetup({ phase: 'pick' }); }}>Set up a new card</button>
    );
    const pieceShell = content => (
      <div className={`install-flow${embedded ? ' embedded' : ''}`}><div className="install-task">{content}</div></div>
    );
    if (pieceAsk && piece.eligible) return pieceShell(
      <PieceChoice piece={piece} title={pieceTitle} busy={pieceBusy || piecePhase === 'finding'}
        busyText={cardState.state === 'finding' ? 'Checking this card…' : 'Choose the card in the browser window…'}
        disabled={releaseState.state !== 'ready'}
        notice={releaseState.state === 'error' ? `The card software could not be checked. ${releaseState.error}` : ''}
        onChoose={item => { void piece.choose(item); }}
        onAnswer={takeover => patchPieceSetup({ takeover })}
        onInstall={() => { void installPiece(); }}
        onPlain={() => { setPlainInstall(true); piece.forgetWanted(); leavePieceSetup(); }} />,
    );
    if (piecePhase === 'erase') return pieceShell(<>
      <header className="install-intro"><InstallTaskTitle embedded={embedded} onTitle={onTitle}>This card is not empty</InstallTaskTitle>
        <p>{usbHelloNote || `Card ${cardState.hardware?.cardId || ''} already holds something.`}</p></header>
      <section className="card install-action-card install-confirm">
        <div className="install-action-copy">
          <p>Installing {piece.setup.name} erases what is on the card now: its software, Wi-Fi, projects and settings. Your saved pieces stay in Studio.</p>
        </div>
        <label>
          <input type="checkbox" checked={eraseConfirmed} onChange={event => setEraseConfirmed(event.target.checked)} />
          <span>I understand this will erase everything currently stored on this card.</span>
        </label>
        <div className="install-confirm-action">
          <button className="btn-lg" type="button" disabled={!eraseConfirmed || cardState.state !== 'ready'} onClick={beginPieceInstall}>Erase and install {piece.setup.name}</button>
          <button className="btn" type="button" onClick={() => {
            void releaseHeldInspection({ clearRegistry: true });
            setEraseConfirmed(false);
            patchPieceSetup({ phase: 'pick' });
          }}>Use another card</button>
        </div>
      </section>
    </>);
    const installDetails = cardState.state === 'error' && cardState.installDetail && (
      <details className="usb-wifi-help"><summary>Technical details</summary><p>{cardState.installDetail}</p></details>
    );
    if (piecePhase === 'working') return pieceShell(
      <PieceProgress piece={piece} title={pieceTitle} percent={installState === 'installing' ? progress : null}
        wifiState={installState === 'wifi-setup' ? wifiStatus.state : ''}
        onRetry={retryPiece} onByHand={piece.setup.problem?.step === 'software' ? null : finishPieceByHand}>
        {installDetails}
        {installState === 'wifi-setup' && !piece.setup.problem && (checkingWifiUsb || pieceAutoJoin || ['joining', 'joined'].includes(wifiStatus.state)
          ? <p className="piece-note" role="status" data-testid="usb-wifi-status">{wifiStatus.message}</p>
          : usbSetupBlocked ? usbSetupRecovery : wifiForm)}
      </PieceProgress>,
    );
    if (piecePhase === 'lit') return pieceShell(
      <PieceLit piece={piece} title={pieceTitle}
        onNext={() => { resetForNextCard(); nextPieceCard(); }}
        onOff={() => setFirstInstallState({ phase: 'checking', cardId: piece.setup.card?.cardId || '' })}
        onTogether={pieces => {
          void piece.linkTogether(pieces).finally(() => {
            requestPlaceTogether(pieces.at(-1).placeId);
            window.location.hash = withHomePage(window.location.hash, 'artworks');
          });
        }} />,
    );

    const resumeTarget = newCard && !skipNewCardResume && interruptedNewCardTarget(commissioning, interruptedInstallFlowId);
    const showCommissioningPanel = !wifiUpdateActive && !wifiReadbackPending && installState !== 'wifi-setup' && (resumeTarget || selectedStage === 'set-up-card' || selectedStage === 'check-lights'
      || (selectedStage === 'install-safely' && commissioning?.flowId && (
        (!factoryReset && !bootAreaErased && interruptedInstallFlowId === commissioning.flowId)
        || wifiInstallRef.current?.flow?.flowId === commissioning.flowId)));
    if (showCommissioningPanel) {
      const interruptedUsbFlow = (resumeTarget || selectedStage === 'install-safely') && commissioning?.source === 'web-serial'
        && ['install-current-release', 'inspect-card'].includes(commissioning?.operation)
        && commissioning?.installTarget?.buildNumber != null
        ? commissioning : null;
      // New card setup deliberately keeps the other piece connected. The
      // existing Wi-Fi selection is never authority to resume on this cable.
      const observedDifferentInstall = Boolean(!resumeTarget && interruptedUsbFlow
        && ['connected-bridge', 'connected-direct'].includes(cardLink?.state)
        && cardLink?.validatedBootId && cardLink?.card?.id
        && (cardLink.card.id !== interruptedUsbFlow.installTarget.id
          || cardLink.card.firmwareVersion !== interruptedUsbFlow.installTarget.firmwareVersion
          || cardLink.card.buildId !== interruptedUsbFlow.installTarget.buildId));
      const resumeUsb = async () => {
        if (resumeUsbBusyRef.current || !interruptedUsbFlow || observedDifferentInstall || releaseState.state !== 'ready') return;
        resumeUsbBusyRef.current = true;
        setResumeUsbBusy(true);
        try {
          const target = interruptedUsbFlow.installTarget;
          const manifest = releaseState.release.manifest;
          if (target.id === '' || target.buildId !== manifest.buildId
            || target.firmwareVersion !== manifest.firmwareVersion || target.buildNumber !== manifest.buildNumber) {
            setWifiStatus({ state: 'error', message: 'The signed release has changed since this card was installed. Use its local setup page to finish Wi-Fi.' });
            return;
          }
          const signal = usbSelectionRef.current;
          let port;
          try { port = await selectEspSerialPort({ signal }); }
          catch (error) {
            if (!signal.aborted && error?.name !== 'NotFoundError') setWifiStatus({ state: 'error', message: 'Could not select the installed USB card. Retry or use its local setup page.' });
            return;
          }
          if (signal.aborted) return;
          if (resumeTarget) {
            const current = readCardCommissioning();
            const active = interruptedNewCardTarget(current, interruptedInstallFlowId);
            if (!active || current.registryGeneration !== interruptedUsbFlow.registryGeneration
              || active.id !== target.id || active.buildId !== target.buildId || active.buildNumber !== target.buildNumber
              || active.firmwareVersion !== target.firmwareVersion || active.previousBootId !== target.previousBootId) {
              setWifiStatus({ state: 'error', message: 'The saved setup changed. Reopen setup and check the card again.' });
              return;
            }
          }
          wifiInstallRef.current = {
            flow: interruptedUsbFlow, port,
            ...(resumeTarget ? { helloReadyTimeoutMs: 12_000, beforeReset: { cardId: target.id, hasProject: null } } : {}),
            expected: { cardId: target.id, firmwareVersion: target.firmwareVersion,
              buildId: target.buildId, buildNumber: target.buildNumber,
              ...(resumeTarget || (interruptedUsbFlow.operation === 'install-current-release' && target.previousBootId)
                ? { requireEmpty: true } : {}),
              previousBootId: target.previousBootId || '' },
          };
          setInstallState('wifi-setup');
          await connectWifiUsb();
        } finally {
          resumeUsbBusyRef.current = false;
          if (mountedRef.current) setResumeUsbBusy(false);
        }
      };
      if (resumeTarget) return pieceShell(<>
        <header className="install-intro">
          <InstallTaskTitle embedded={embedded} onTitle={onTitle}>Finish setting up the USB card</InstallTaskTitle>
          <p>Studio was setting up <strong>{resumeTarget.id}</strong>. Select the same card to check its software and finish Wi-Fi setup without erasing it again.</p>
        </header>
        <section className="card install-action-card">
          {releaseState.state === 'loading' && <p role="status">Verifying the official firmware…</p>}
          {releaseState.state === 'error' && <p role="alert">Studio could not verify the official firmware. <button className="btn" type="button"
            onClick={() => setReleaseAttempt(attempt => attempt + 1)}>Retry official firmware</button></p>}
          {wifiStatus.state === 'error' && <p role="alert">{wifiStatus.message}</p>}
          <div className="install-confirm-action">
            <button type="button" className="btn primary" data-testid="resume-new-card-usb"
              disabled={releaseState.state !== 'ready' || resumeUsbBusy}
              onClick={() => { void resumeUsb(); }}>Resume Wi-Fi setup with USB</button>
            <button type="button" className="btn" disabled={resumeUsbBusy}
              onClick={() => setSkipNewCardResume(true)}>Set up a different card</button>
          </div>
        </section>
      </>);
      return (
        <div className={`install-flow${embedded ? ' embedded' : ''}`} aria-live="polite">
          {piece.setup.handReason && <div className="install-task"><p className="piece-note" role="status" data-testid="piece-hand-reason">{piece.setup.handReason}</p></div>}
          <CardCommissioningPanel
            result={null}
            link={cardLink}
            onVerifiedBlankReinstall={finishBlankReinstall}
            onReconnect={(host) => onConnectCard?.(host)}
            onComplete={onCommissioningComplete}
            onReturnToConnection={onReturnToConnection}
            onSelectStage={stage => { void openStage(stage); }}
            viewStage={selectedStage}
            interruptedUsbRecovery={interruptedUsbFlow ? {
              onResume: () => { void resumeUsb(); },
              disabled: releaseState.state !== 'ready' || resumeUsbBusy,
              mismatch: observedDifferentInstall,
              error: wifiStatus.state === 'error' ? wifiStatus.message : '',
              onFactoryReset: () => startFactoryReset(interruptedUsbFlow.installTarget.id),
            } : null}
            usbInspectionReleasedForSetup={usbInspectionReleasedForSetup
              || cardRestartedAfterUsbInspection(commissioning?.expectedCard?.id)}
            readProjectEvidence={readCardProjectEvidence}
            readCandidateEvidence={readCardWiringCandidateEvidence}
          />
        </div>
      );
    }

    if (awaitingRememberedCardLink || preparingCable) {
      const offerUsb = !preparingCable && capabilities.canWebSerialInstall && Boolean(navigator.serial?.requestPort)
        && !commissioning && !recoverySession && !activeWifiUpdateCardId && !readFirmwareUpdateSession();
      return (
        <div className={`install-flow${embedded ? ' embedded' : ''}`} aria-live="polite">
          <div className="install-task">
            <CardCommissioningSteps
              stage={selectedStage}
              disabled={preparingCable}
              onSelect={stage => { void openStage(stage); }}
            />
            <header className="card install-intro install-checking-card" role="status" data-testid="install-checking-card">
              <InstallTaskTitle embedded={embedded} onTitle={onTitle}>{preparingCable ? 'Checking USB card…' : 'Checking card…'}</InstallTaskTitle>
              <p>{preparingCable ? 'Verifying official firmware before opening the selected port…'
                : `Looking for your saved card ${rememberedCardIdentity.id} on Wi-Fi…`}</p>
              {offerUsb && <div className="install-check-usb">
                <button className="btn" type="button" onClick={chooseDifferentCard}>Check via USB</button>
                <p>{USB_SOCKET_HINT}</p>
              </div>}
              {!preparingCable && newCardButton}
            </header>
          </div>
        </div>
      );
    }

    if (newCardJoined) return (
      <div className={`install-flow${embedded ? ' embedded' : ''}`}><div className="install-task">
        <header className="install-intro">
          <InstallTaskTitle embedded={embedded} onTitle={onTitle}>Your new card is ready</InstallTaskTitle>
        </header>
        <NewCardReady joined={newCardJoined} />
      </div></div>
    );

    if (installState === 'wifi-setup') return (
      <div className={`install-flow${embedded ? ' embedded' : ''}`}><div className="install-task">
        <header className="install-intro">
          {!checkingWifiUsb && !usbSetupBlocked && <div className="eyebrow">{preservingUsbWifi ? 'Firmware updated' : 'Firmware installed'}</div>}
          <InstallTaskTitle embedded={embedded} onTitle={onTitle}>{pendingSetupSave ? 'Save card setup progress' : checkingWifiUsb ? 'Checking card Wi-Fi'
            : needsCardSetupPage ? 'Finish Wi-Fi setup'
              : usbSetupBlocked ? (wifiStatus.state === 'configured' ? 'Reconnect your card' : 'Could not verify the card over USB')
                : 'Connect to Wi-Fi'}</InstallTaskTitle>
        </header>
        {checkingWifiUsb ? <p role="status" data-testid="usb-wifi-status">{wifiStatus.message}</p> : usbSetupBlocked ? usbSetupRecovery : wifiForm}
      </div></div>
    );
    const switchToPreservingUsb = async ({ suppliedPort = null } = {}) => {
      const target = connectedUpdateCard || usbUpdateCard || preservingCard;
      // Capture the live identity before ROM inspection takes Wi-Fi offline.
      // A remembered name, IP, or USB adapter alone is insufficient.
      const live = connectedUpdateCard && updateReadiness?.cardId === target?.id
        && updateReadiness.commandReady && !updateReadiness.safeMode
        && readPersistedCardIdentity()?.id === target.id ? updateReadiness : null;
      setSelectedUsbUpdateCard(live ? { ...target, pairedSource: {
        cardId: live.cardId, bootId: live.bootId, buildNumber: live.buildNumber, buildId: live.buildId,
        firmwareVersion: live.firmwareVersion, projectHead: live.projectHead, projectFingerprint: live.projectFingerprint,
        host: live.host || cardLink?.host,
      } } : target);
      setPreferUsbUpdate(true);
      // A click on the USB action is the gesture for the chooser when one
      // is needed. Do not make the owner press Find again to grant access.
      if (!target?.id || usbInspectionReady || !verifiedUpdateRelease || uncertainUsbRecovery
        || loaderRef.current || activeWifiUpdateCardId || wifiReadbackPending) return;
      if (!mountedRef.current || findingRef.current || installingRef.current) return;
      await findCard({ preservingTarget: target.id, suppliedPort });
    };
    if (verifiedCurrent || aheadOfRelease) {
      const resume = embedded ? cardReturnDestination({ cardId: preservingCard.id, resumeDestination: 'patterns' }) : null;
      return (
        <div className={`install-flow${embedded ? ' embedded' : ''}`}>
          <div className="install-task">
            <section className="card install-action-card preserving-update-panel preserving-version-summary" data-testid="preserving-update-panel">
              <div className="install-action-copy">
                <InstallHeading>{aheadOfRelease ? 'This card has newer firmware' : 'Firmware is up to date'}</InstallHeading>
                <p data-testid="preserving-release-status">
                  {aheadOfRelease
                    ? `Card ${preservingCard.id} is running development version ${updateReadiness.firmwareVersion}.`
                    : `Card ${preservingCard.id} is running the verified release.`}
                </p>
                <strong>{aheadOfRelease && 'Latest signed release · '}{summaryManifest.firmwareVersion} · {formatFirmwareBuildLabel(summaryManifest)}</strong>
              </div>
              <div className="preserving-update-choice">
                {resume ? (
                  <a className="btn primary" href={resume.hash} onClick={() => clearCardReturnIntent()}>{resume.label}</a>
                ) : <a className="btn primary" href="#screen=card&section=overview">Back to Card</a>}
                {newCardButton}
                {capabilities.canWebSerialInstall && (
                  <UsbRecoveryOptions
                    key={`${preservingCard.id}:${updateReadiness.bootId}:${summaryManifest.buildId}`}
                    label={aheadOfRelease ? 'Review the older release over USB' : 'Reinstall this build over USB while keeping card data'}
                    verified={Boolean(verifiedUpdateRelease)} failed={updateReleaseState.state === 'error'}
                    requested={reinstallRequested} request={setReinstallRequested}
                    retry={() => setReleaseAttempt(attempt => attempt + 1)}
                    reinstall={switchToPreservingUsb} reset={() => startFactoryReset(preservingCard.id)}
                  />
                )}
              </div>
            </section>
          </div>
        </div>
      );
    }
    const discoveryRelease = preservingDiscovery ? updateReleaseState : releaseState;
    const releaseReady = discoveryRelease.state === 'ready';
    // An update on an installed piece leaves wiring and setup intact. The
    // commissioning steps are for a new card or unfinished setup only.
    const configuredUpdate = preservingMode && (preservingCard?.projectHead
      || (updateReadiness?.cardId === preservingCard?.id && updateReadiness?.projectHead));
    // A card Studio already reaches (an update that keeps card data) is past
    // "Connect card": the screen below is the install step, so the stepper
    // says so instead of asking the owner to connect a card that answers.
    const stepperStage = selectedStage === 'connect-card' && preservingMode ? 'install-safely' : selectedStage;
    const resetOption = !preservingMode && !factoryReset && installState === 'idle' && cardState.state === 'idle' && (
      <button className="btn btn-erase" type="button" onClick={() => startFactoryReset(readFirmwareUpdateSession()?.cardId)}>Factory reset and reinstall</button>
    );
    const usbLabel = cardState.usbReport?.current(cardLink) ? cardState.usbReport.label : '';
    const lastKnown = !usbLabel && cardState.state !== 'ready' && Boolean(updatePlan.installedLabel);
    const installHeadline = !usbLabel && {
      same: lastKnown ? 'Matches the last known build. Reinstalling still erases the card.'
        : 'This build is already on the card. Reinstalling still erases it.',
      downgrade: lastKnown ? 'This release is older than the last known build.'
        : 'This release is older than the firmware on this card.',
      sideways: 'These builds cannot be compared. Installing replaces the current firmware.',
    }[updatePlan.state];
    // The recovery disclosure owns the inspection. Keep it mounted through
    // the chooser so progress, cancellation and the next action stay in place.
    const emptyCardId = (usbHelloNote && usbEmptyCardId) || (bootAreaErased && cardState.hardware?.cardId) || '';
    const wipedDoors = canSetUpPiece && !preservingMode && !factoryReset && Boolean(emptyCardId);
    const inspectionPanel = preservingMode !== 'wifi' && !retryOpenHere && !(preservingMode === 'usb'
      && (usbInspectionReady || cardState.state === 'reconnecting' || (cardState.state === 'finding' && !recoveryOptions)))
      && (capabilities.canWebSerialInstall || preservingFixture) && (
      <section className="card install-action-card install-card-check">
        {preservingMode && !preservingDiscovery && !releaseReady && <div className={`install-card-release install-release ${releaseState.state}`} role="status">
          <div>
            {releaseState.state === 'loading' ? 'Verifying official firmware before USB card discovery…'
              : `Official firmware could not be verified. USB card discovery is unavailable. ${releaseState.error}`}
            {releaseState.state === 'error' && <button className="btn" type="button" onClick={() => setReleaseAttempt(attempt => attempt + 1)}>Retry official firmware</button>}
          </div>
        </div>}
        <div className="install-action-copy">
          <h2>{cardState.state === 'ready' ? 'USB card confirmed' : newCard ? 'Find the card on the cable' : 'Find your connected card'}</h2>
          {cardState.state !== 'ready' && <p>{USB_SOCKET_HINT}{!cardState.fromFind && ' Select the card’s serial port to check its identity.'}</p>}
          {recoveryOptions && cardState.state === 'error' && <p className="install-check-error" role="alert">{cardState.error}</p>}
          {usbHelloNote && <p role="status" data-testid="usb-hello-result">{usbHelloNote}</p>}
          {!wipedDoors && <WipedCardNote cardId={emptyCardId} />}
          {!cardLinkIsConnected && <OtherUsbCard choice={cardState.otherCard} onChoose={switchUsbControls} />}
          {cardState.otherHardware && !cardLinkIsConnected && !preservingMode && (
            <div data-testid="different-setup-card">
              <p role="alert">USB found <strong>{cardState.otherHardware.id}</strong>. Studio remembers <strong>{cardState.otherHardware.pairedId}</strong>.</p>
              <p>Check the USB card again to continue setup. This check can restart it. Nothing will be erased.</p>
              <button className="btn" type="button" onClick={() => findCard({
                selection: cardState.otherHardware.selection, suppliedPort: cardState.otherHardware.port, setupChoice: cardState.otherHardware,
              })}>Check this card for setup</button>
            </div>
          )}
          {usbHelloCard && cardState.state !== 'finding' && (
            <button className="btn" type="button" data-testid="usb-hello-change-wifi" onClick={changeWifiOverUsb}>
              {CHANGE_WIFI_OVER_USB_LABEL}
            </button>
          )}
        </div>
        <button className={cardState.state === 'ready' ? 'btn' : 'btn-lg'} type="button"
          onClick={cardState.state === 'ready' || cardState.choosePort
            ? chooseDifferentCard : () => findCard({ preservingTarget: preservingMode === 'usb' ? preservingCard?.id : '' })}
          disabled={!releaseReady || cardState.state === 'finding' || installState === 'installing' || installState === 'observing'}>
          {cardState.state === 'finding' ? 'Checking this card…' : cardState.state === 'ready' ? 'Change connected card'
            : cardState.fromFind ? 'Choose USB port' : cardState.otherCard || cardState.otherHardware ? 'Choose another USB port' : newCard ? 'Find the card on USB' : 'Find connected card'}
        </button>
        {newCard && cardState.state === 'error' && <div className="install-check-error" role="alert">
          <span>{connectedUsb && <strong data-testid="connected-usb-identity">
            USB verified {connectedUsb.name && `${connectedUsb.name} · `}{connectedUsb.id}.{' '}
          </strong>}
            {cardState.connectedId && !connectedUsb ? 'The card or connection changed. Nothing was erased. Check the USB port again.' : cardState.error}
            {onOpenCardSettings && connectedUsb && <>
              {' '}To reset this card, open <button type="button" className="lw-link"
                onClick={() => {
                  if (connectedUsbIdentity(getCardLinkState(), cardState.connectedUsb)) onOpenCardSettings(connectedUsb.id);
                  else retireUsbMatch();
                }}>Card settings</button> and choose “Flash card and start fresh”.
            </>}
          </span>
        </div>}
        {installDetails}
        {!cardState.fromFind && resetOption}
        {cardState.state === 'ready' && (
          <div className="install-check-ok" data-testid="install-card-identity">
            {newCard && <CardOnCable cardId={cardState.hardware.cardId} beforeReset={cardState.beforeReset} />}
            <dl>
              <dt>Card</dt><dd>{cardState.hardware.cardId}</dd>
              <dt>Hardware</dt><dd>ESP32-S3 · 16 MB</dd>
            </dl>
            {usbFirmwareRead.state === 'reading' && (
              <ProgressRail
                testId="install-card-installed-firmware"
                label="Reading firmware on this card"
                value={usbFirmwareRead.totalBytes > 0 ? usbFirmwareRead.progress : null}
                caption={usbFirmwareRead.totalBytes > 0
                  ? `${fmtSize(usbFirmwareRead.bytesRead)} of ${fmtSize(usbFirmwareRead.totalBytes)}`
                  : 'Waiting for the card to report how much there is to read'}
                state={usbFirmwareRead.totalBytes > 0 ? 'active' : 'waiting'}
              />
            )}
            {usbFirmwareRead.state === 'unproven' && <p role="status">USB found a Lightweaver app image, but could not verify which firmware is running.</p>}
            {usbFirmwareRead.state === 'identity-only' && <p role="status">USB verified the card’s identity. Check its running firmware above.</p>}
            {newCard && !bootAreaErased && !updatePlan.installedLabel && !cardState.reportedFirmware && usbFirmwareRead.state === 'unavailable' && (
              <p role="status">Studio could not read the running firmware. Keep the cable connected and choose Change connected card to check again before erasing.</p>
            )}
          </div>
        )}
        {!preservingMode && releaseReady && (!newCard || cardState.state === 'ready') && (
          <div className={`install-update-plan is-${updatePlan.state}`} data-testid="install-update-plan" role="status">
            <div className="install-firmware-summary">
              <span>{lastKnown ? 'Last known firmware' : 'Current firmware'}</span>
              <strong>{bootAreaErased ? 'No boot firmware detected'
                : usbLabel || updatePlan.installedLabel || cardState.reportedFirmware || (cardState.state !== 'ready' ? 'Not checked yet'
                  : usbFirmwareRead.state === 'reading' ? 'Checking…' : 'Unknown')}</strong>
              <span>Install</span>
              <strong>Official Lightweaver {releaseState.release.manifest.firmwareVersion} · {formatFirmwareBuildLabel(releaseState.release.manifest)} verified and ready</strong>
            </div>
            {installHeadline && <p className="install-update-headline">{installHeadline}</p>}
          </div>
        )}
      </section>
    );
    const reviewInstall = !preservingMode && !factoryReset && releaseReady && cardState.state === 'ready';
    return (
      <div className={`install-flow${embedded ? ' embedded' : ''}`} aria-live="polite">
        <div className={reviewInstall ? 'install-task install-review' : 'install-task'}>
          {!configuredUpdate && !newCard && <CardCommissioningSteps
            stage={stepperStage}
            needsInstall={bootAreaErased}
            disabled={wifiUpdateActive || wifiReadbackPending || cardState.state === 'finding'
              || installState === 'installing' || installState === 'observing'}
            onSelect={stage => { void openStage(stage); }}
          />}

          {rememberedCardLinkUnreachable && (
            <div className="install-release error" role="status" data-testid="install-remembered-card-unreachable">
              <p>Studio can’t reach the Lightweaver card it remembers ({rememberedCardIdentity?.id || 'this card'}). It may be off, out of range, or on a different Wi-Fi network.</p>
              <button
                className="btn"
                type="button"
                onClick={() => {
                  setCheckRetryToken(token => token + 1);
                  onConnectCard?.(cardConnectionOptionsFor(cardLink, cardLink?.host).host || '');
                }}
              >
                Try again
              </button>
            </div>
          )}

          {!(preservingMode && (recoveryOptions || hasPendingUsbFirmwareRecovery(preservingCard?.id))) && <header className="install-intro">
            <InstallTaskTitle embedded={embedded} onTitle={onTitle}>{newCard ? 'Set up a new card' : factoryReset ? 'Factory reset and reinstall' : preservingMode ? 'Update Lightweaver' : 'Install Lightweaver'}</InstallTaskTitle>
            {newCard && <NewCardIntro connectedId={connectedCardId} connectedName={cardLink.readiness?.projectName} />}
            {factoryReset && !newCard && <p>Factory reset permanently removes Wi-Fi, projects, patterns, wiring, and settings from the card.
              {cardState.state !== 'ready' && ' Connect the card by USB to verify it before erasing.'}</p>}
            {!preservingMode && releaseState.state !== 'ready' && <div className={`install-release ${releaseState.state}`} role="status">
              {releaseState.state === 'loading' && 'Verifying the official Lightweaver release…'}
              {releaseState.state === 'error' && `Official firmware could not be verified. Nothing can be installed. ${releaseState.error}`}
            </div>}
            {!preservingMode && releaseState.state === 'error' && (
              <button className="btn" type="button" onClick={() => setReleaseAttempt(attempt => attempt + 1)}>Retry official firmware</button>
            )}
          </header>}

          {preservingMode && preservingCard && (
            <PreservingUpdatePanel
              mode={preservingMode}
              recoveryInspection={recoveryOptions ? inspectionPanel : null}
              onRequestInspection={() => setRequestedInspection(inspectionKey)}
              card={preservingCard}
              factoryUpdateReady={factoryUpdateReady}
              cardLifecycle={cardLifecycle}
              readiness={updateReadiness}
              release={updateReleaseState.state === 'ready' ? updateReleaseState.release : null}
              recoveryOnly={recoveryOnly}
              releaseStatus={updateReleaseState}
              wifiReadbackTarget={wifiReadbackTarget}
              wifiUpdateActive={wifiUpdateActive}
              onRetryRelease={() => setReleaseAttempt(attempt => attempt + 1)}
              loaderRef={loaderRef}
              transportRef={transportRef}
              usbInspectionInvalidRef={inspectionInvalidRef}
              canWebSerialInstall={capabilities.canWebSerialInstall}
              onSwitchToUsb={switchToPreservingUsb}
              onFactoryReset={capabilities.canWebSerialInstall && cardState.state !== 'finding' ? () => startFactoryReset(preservingCard.id) : undefined}
              alreadyOnPublishedFirmware={alreadyOnPublishedFirmware}
              usbInspectionReady={usbInspectionReady}
              usbEvidence={usbUpdateCard}
              pairedUsbSource={selectedUsbUpdateCard?.pairedSource}
              onChangeUsbCard={chooseDifferentCard}
              usbInspectionError={cardState.state === 'error' ? cardState.error : ''}
              onRetryUsbOpen={retryOpenHere ? () => findCard({ preservingTarget: preservingCard.id }) : undefined}
              usbInspectionBusy={cardState.state === 'finding'}
              usbRestartInProgress={cardState.state === 'reconnecting'}
              acquireUsbInstall={() => {
                if (installingRef.current || findingRef.current || inspectionReleaseRef.current
                  || !inspectionRef.current || inspectionRef.current.cardId !== preservingCard.id) {
                  throw new Error('USB is busy. Check this card again before updating. Nothing was written.');
                }
                installingRef.current = true;
                setInstallState('installing');
                return () => {
                  installingRef.current = false;
                  if (mountedRef.current) setInstallState('idle');
                };
              }}
              onUsbReleased={({ reinspect = false } = {}) => {
                if (inspectionRef.current && clearActiveUsbInspection(inspectionRef.current)) allowLanProbes();
                inspectionRef.current = null;
                if (reinspect) {
                  setSelectedUsbUpdateCard(preservingCard);
                  setPreferUsbUpdate(true);
                  setCardState({ state: 'idle', hardware: null, error: '' });
                  return;
                }
                setCardState({ state: 'reconnecting', hardware: null, error: '' });
              }}
              onUsbBootstrapComplete={({ port }) => resumePreservingUsbWifi({ port })}
              onResumeUsbWifi={() => resumePreservingUsbWifi()}
              usbJoinedHost={preservingUsbStationHost}
              cardLink={cardLink}
              onReconnectCard={onConnectCard}
              reconnectHost={cardLink?.host || updateReadiness?.host || ''}
              onFirmwareRecoveryState={onFirmwareRecoveryState}
              onVerificationRegion={onVerificationRegion}
              onFirmwareSession={rememberFirmwareSession}
            />
          )}
          {wipedDoors && <WipedCardDoors cardId={emptyCardId} />}
          {!recoveryOptions && inspectionPanel}

          {cardState.fromFind && resetOption && (
            <details className="usb-wifi-help install-early-wifi">
              <summary>Other recovery options</summary>
              <p>A factory reset erases projects, Wi-Fi and settings. You can choose a USB port without resetting the card.</p>
              {resetOption}
            </details>
          )}
          {!preservingMode && releaseReady && (cardState.state === 'ready' ? wifiForm : !factoryReset && !cardState.choosePort && (
            <details className="usb-wifi-help install-early-wifi">
              <summary>Enter Wi-Fi now (optional)</summary>
              {wifiForm}
            </details>
          ))}

          {cardState.state === 'ready' && !connectedDuringInspection && !preservingMode && releaseReady && (
            <section className="card install-action-card install-confirm">
              <div className="install-action-copy">
                <h2>{newCard ? 'Erase this card' : 'Confirm the reset'}</h2>
                <p>Installing Lightweaver erases the card's current firmware, Wi-Fi details, patterns, and settings. Your Studio project stays here.</p>
              </div>
              <label>
                <input type="checkbox" checked={eraseConfirmed} disabled={installState === 'installing'} onChange={(event) => setEraseConfirmed(event.target.checked)} />
                <span>I understand this will erase everything currently stored on this card.</span>
              </label>
              <div className="install-confirm-action">
                <button className="btn-lg" type="button" onClick={install} disabled={!eraseConfirmed || invalidBeforeInstall || installState === 'installing' || installState === 'observing'}>
                  {installState === 'installing'
                    ? usbFirmwareRead.state === 'reading' ? 'Finishing USB check…' : 'Installing…'
                    : installState === 'observing'
                      ? 'Checking how the card restarted…'
                      : 'Erase card and install Lightweaver'}
                </button>
                {installState === 'installing' && (
                  <ProgressRail
                    testId="install-progress"
                    label="Installing Lightweaver"
                    value={progress}
                    caption="Keep the USB cable connected"
                  />
                )}
              </div>
            </section>
          )}

          {installState === 'observing' && (
            <div className="install-release ready install-observing" role="status">
              Installed. Watching this card restart over USB so Studio knows whether it starts its setup hotspot or rejoins a Wi-Fi network it already had. Keep the USB cable connected.
            </div>
          )}
        </div>
      </div>
    );
  }

  function FlashScreen(props) {
    const installMode = typeof window !== 'undefined' && new URLSearchParams(window.location.hash.slice(1)).get('mode') === 'install';
    return installMode ? <AutomaticInstallScreen {...props} /> : <TechnicianFlashScreen />;
  }

export { AutomaticInstallScreen, FlashScreen, TechnicianFlashScreen };
