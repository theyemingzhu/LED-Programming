import {
  candidateCardHosts,
  canPushDirectlyToCard,
  CARD_HOST_FALLBACKS,
  CARD_SPECIFIC_DISCOVERY_HEAD_START_MS,
  VERIFIED_CARD_HEAD_START_MS,
  readStoredCardHost,
} from './cardConnection.js';
import { cardRequiresExactWrites, normalizeCardIdentity, readPersistedCardIdentity, persistCardIdentity } from './cardIdentity.js';
import { onlyPairedCardKnown } from './cardPicker.js';
import { readFirmwareUpdateSession } from './cardFirmwareUpdater.js';
import {
  bootstrapCardLink,
  cardIdAtHand,
  getCardLinkState,
  isCardLinkConnected,
  isCardLinkUserDisconnected,
  reportDirectCardStatus,
} from './cardLink.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { readCardStatusEnvelope } from './cardPushClient.js';
import { activateCardTransport, interruptedStatusRead, probeCardTransport, probeKnownStation } from './cardTransport.js';
import { usableCardStationIp } from './cardPostFlashNetwork.js';
import { singleGrantedEspPort } from './serialPortSelection.js';
import { helloUsbCard } from './usbCardHello.js';
import { lanProbesHeld } from './usbInspection.js';
import { ONLINE_STUDIO_URL } from './runtimeMode.js';
import { hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { wifiJoinPending } from './wifiJoinPending.js';

const SAVED_CARD_RECHECK_MS = 1200;

// A returning owner can choose an artwork before the first status arrives.
// Join only the existing check. Never start a connection, use an address as
// identity, or carry the press over to a later choice of card.
let startup;
export async function waitForCardStartup(id, { signal, current = () => true } = {}) {
  const check = startup;
  if (!id || check?.id !== id || signal?.aborted || !current()) return null;
  const selected = link => {
    const paired = check.readIdentity();
    return paired?.id === id && paired.pickerSelectionId === check.picker
      && link.operationGeneration === check.operation && link.disconnectGeneration === check.disconnect
      && !link.handoffCorrelation && !isCardLinkUserDisconnected(link)
      && (!link.expectedCard || (link.expectedCard.id === id && link.expectedCard.pickerSelectionId === check.picker))
      && ![link.card?.id, link.readiness?.cardId, link.discoveredCard?.id].some(other => other && other !== id);
  };
  const before = check.getLinkState();
  if (!selected(before) || (before.state !== 'connecting' && before.reason !== 'never-connected')) return null;
  const verified = await new Promise(resolve => {
    const stop = () => finish(null);
    const finish = answer => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve(answer);
    };
    const timer = setTimeout(stop, 8000);
    signal?.addEventListener('abort', stop, { once: true });
    check.done.then(finish, stop);
  });
  if (!verified?.connected || signal?.aborted || !current() || check.superseded) return null;
  const link = check.getLinkState();
  return selected(link) && cardIdAtHand(link) === id && verified.cardId === id
    && verified.bootId && verified.bootId === link.validatedBootId && verified.bootId === link.readiness?.bootId
    && verified.host === link.host && !wifiJoinPending(link.readiness.wifi)
    && ['projectId', 'projectRevision', 'projectFingerprint', 'projectHead'].every(key =>
      verified.readiness?.[key] === link.readiness[key]) ? link : null;
}

// A paired website session can already read its card over the local network.
// The local HTTP discovery switch is separate from permission to reuse a
// cable the owner previously chose for this exact Studio origin.
function onHostedStudio() {
  const page = globalThis.window;
  return page?.isSecureContext === true && page === page.top
    && page.location?.origin === new URL(ONLINE_STUDIO_URL).origin;
}

function passiveUsbInventory(id, readCardInventory) {
  try {
    const inventory = readCardInventory?.();
    if (readCardInventory && !inventory?.session?.status) return 'blocked';
    if (!onlyPairedCardKnown(id, inventory)) return 'blocked';
    const session = inventory?.session;
    if (session?.status === 'loading' && !session.signedOutConfirmed) return 'pending';
    if (session?.status === 'authenticated' && (!inventory.cardsLoaded || !inventory.artworksLoaded)) return 'pending';
    return 'ready';
  } catch { return 'blocked'; }
}

// DHCP can change while the browser is closed. Ask an already-authorized
// running card once for the missing address. No chooser, reset, scan, or
// pairing here. The same boot must independently answer over the LAN.
async function recoverPairedAddress({
  canTry, grantedPort, hello, expectedCardId, probeTransport, exactWritesRequired, droppedHost, onOtherUsbCard, readCardInventory,
}, signal) {
  try {
    // A grant identifies the adapter. Opening it may touch reset before
    // hello identifies the card, including on a retry after a failed open.
    const inventory = () => (signal.aborted || !canTry()) ? 'blocked' : passiveUsbInventory(expectedCardId, readCardInventory);
    const canOpen = () => inventory() === 'ready';
    const first = inventory();
    if (first === 'blocked') return null;
    if (first === 'pending') {
      // A refused Wi-Fi address can get here before the account check.
      // Give the existing lists one chance to arrive, only on the USB leg.
      await new Promise(resolve => {
        const timer = setTimeout(finish, VERIFIED_CARD_HEAD_START_MS);
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
      });
      if (!canOpen()) return null;
    }
    const port = await grantedPort({ signal });
    if (!port || port.readable || port.writable || !canOpen()) return null;
    const reply = await hello({ port, replyTimeoutMs: 800, signal, canOpen });
    if (signal.aborted || !canTry() || !reply?.cardId || !reply.bootId) return null;
    if (reply.cardId !== expectedCardId) {
      // The paired card is still the only permitted target for restoration.
      // Connect may show what the cable answered without opening it again.
      onOtherUsbCard?.({ port, hello: reply });
      return null;
    }
    if (reply.wifi?.transition !== 'station') return null;
    const host = usableCardStationIp(reply.wifi.stationIp);
    if (!host || host === droppedHost) return null;
    const result = await probeKnownStation({ host, expectedCardId, signal }, canTry, probeTransport);
    if (signal.aborted || !canTry() || !result?.connected || result.card?.id !== expectedCardId
      || result.readiness?.bootId !== reply.bootId
      || (exactWritesRequired && !supportsExactCardWrites(result.readiness))) return null;
    return result;
  } catch { return null; }
}

async function probeRememberedCard(hosts, options) {
  const { expectedCardId, exactWritesRequired, probeTransport } = options;
  const [preferred, ...fallbacks] = hosts;
  const controller = new AbortController();
  if (!preferred) return recoverPairedAddress(options, controller.signal);
  let droppedFirstReply = false;
  const probe = async (host, initial = false) => {
    controller.signal.throwIfAborted();
    const result = await probeTransport({ host, expectedCardId, signal: controller.signal });
    controller.signal.throwIfAborted();
    if (initial && host === options.pairedAddress && interruptedStatusRead(result) && options.canReadAgain()) {
      // One dropped packet should not require a cable or a page reload.
      droppedFirstReply = true;
      await new Promise(resolve => setTimeout(resolve, 90));
      return retryPreferred();
    }
    if (!result?.connected || (exactWritesRequired && !supportsExactCardWrites(result.readiness))) {
      throw new Error('Card route unavailable');
    }
    return result;
  };
  // The pending-read timer and an early network failure share one retry.
  let retry;
  const retryPreferred = () => {
    if (controller.signal.aborted || !options.canReadAgain()) throw new Error('Connection changed');
    return retry ??= probe(preferred);
  };
  const recent = preferred === options.recentAddress;
  const first = probe(preferred, true);
  // Even after a night away the saved card may be reachable while the
  // first GET stays pending. Retry only its saved address. Older pairings
  // still let USB and other routes race early in case the address changed.
  let retryTimer;
  const preferredProbe = preferred !== options.pairedAddress ? first : Promise.any([first, new Promise((resolve, reject) => {
    retryTimer = setTimeout(resolve, SAVED_CARD_RECHECK_MS);
    first.catch(error => { clearTimeout(retryTimer); reject(error); });
  }).then(retryPreferred)]);
  let timer;
  const fallbackProbes = new Promise(resolve => {
    timer = setTimeout(resolve, recent ? VERIFIED_CARD_HEAD_START_MS : CARD_SPECIFIC_DISCOVERY_HEAD_START_MS);
    preferredProbe.catch(resolve);
  }).then(() => Promise.any(fallbacks.map(host => probe(host))));

  // A fast reload can arrive while the card is finishing a layout read for
  // the previous tab. A recently verified address sometimes takes just over
  // a second to answer on Windows. Give it that time while it is pending.
  // Old pairings and an explicit refusal still fall back promptly.
  const lan = Promise.any([preferredProbe, fallbackProbes]);
  const quick = 2 * CARD_SPECIFIC_DISCOVERY_HEAD_START_MS;
  const grace = recent ? SAVED_CARD_RECHECK_MS + quick : quick;
  let usbTimer, refusalTimer;
  const usb = new Promise(resolve => {
    usbTimer = setTimeout(() => {
      if (recent || !droppedFirstReply) return resolve();
      // A reset leaves little of the short USB lead for the same-address
      // recheck. Give that read a bounded head start, ending on refusal.
      // A silent old IP still gets the original fast cable fallback.
      usbTimer = setTimeout(resolve, VERIFIED_CARD_HEAD_START_MS);
      preferredProbe.catch(resolve);
    }, grace);
    if (grace > quick) preferredProbe.catch(() => {
      if (!controller.signal.aborted) refusalTimer = setTimeout(resolve, CARD_SPECIFIC_DISCOVERY_HEAD_START_MS);
    });
    lan.catch(resolve);
  }).then(async () => {
    const result = await recoverPairedAddress(options, controller.signal);
    if (!result) throw new Error('No authorized USB route');
    return result;
  });
  try {
    return await Promise.any([lan, usb]);
  } catch {
    return null;
  } finally {
    clearTimeout(retryTimer);
    clearTimeout(timer);
    clearTimeout(usbTimer);
    clearTimeout(refusalTimer);
    controller.abort();
  }
}

function persistAuthority(persistIdentity, expectedCard, authority) {
  persistIdentity({
    ...expectedCard,
    ...authority.card,
    id: authority.cardId,
    address: authority.host,
    bootId: authority.bootId,
  }, { acknowledgedAt: new Date().toISOString() });
}

export function droppedCardHost(link) {
  return link?.state === 'reconnecting' && link.transport === 'direct'
    && link.reason === 'card-stopped-answering' && link.validatedBootId && link.expectedCard?.id
    ? link.host : '';
}

// Restore the exact card Studio already paired with. Bridge handoffs retain
// priority. A short lead for the preferred host usually needs one local GET,
// and a stale route cannot delay a responding fallback by a full timeout.
// A first visit with no remembered card still probes the two well-known
// addresses a just-plugged-in card answers on — only when this page can talk
// to the LAN. That probe only reports the card as found; the owner's explicit
// Connect action performs the pairing. Public HTTPS does no unpaired
// discovery, and we never sweep the subnet.
export async function bootstrapStudioCardConnection(options = {}) {
  if (options.reconnectSignal) return restoreStudioCardConnection(options);
  if (startup) startup.superseded = true;
  const check = {};
  startup = check;
  try {
    check.done = restoreStudioCardConnection(options, check);
    return await check.done;
  } finally {
    if (startup === check) startup = null;
  }
}

async function restoreStudioCardConnection({
  bootstrapLink = bootstrapCardLink,
  probeTransport = probeCardTransport,
  activateTransport = activateCardTransport,
  readIdentity = readPersistedCardIdentity,
  readHost = readStoredCardHost,
  candidateHosts = candidateCardHosts,
  persistIdentity = persistCardIdentity,
  readStatus = readCardStatusEnvelope,
  reportStatus = reportDirectCardStatus,
  getLinkState = getCardLinkState,
  isConnected = isCardLinkConnected,
  canPushDirect = canPushDirectlyToCard,
  unpairedHosts = CARD_HOST_FALLBACKS,
  locationHash = typeof window === 'undefined' ? '' : window.location.hash,
  readUpdateSession = readFirmwareUpdateSession,
  readCardInventory,
  afterReleaseReload = false,
  grantedPort = 'serial' in (globalThis.navigator || {}) ? opts => singleGrantedEspPort(undefined, opts) : null,
  hello = helloUsbCard,
  onOtherUsbCard,
  probesHeld = lanProbesHeld,
  reconnectSignal,
}, check) {
  const start = getLinkState();
  const disconnectedSinceStart = current => isCardLinkUserDisconnected(current)
    || current?.disconnectGeneration !== start?.disconnectGeneration;
  if (disconnectedSinceStart(start)) return start;
  // An open tab has already tried its current address twice. Only ask
  // the granted cable for a changed route. Leave normal retries to the link.
  const droppedHost = reconnectSignal && droppedCardHost(start);
  if (reconnectSignal && (!droppedHost || reconnectSignal.aborted)) return start;
  const installing = /(?:^|[&#])(?:section=install|screen=flash|mode=install)(?:&|$)/.test(String(locationHash || ''));
  // Forgetting another card mid-lookup cannot make this USB check safe.
  // Skip the registry entirely on unpaired visits and without Web Serial.
  // A release can reopen an unattended tab. Opening a granted cable can
  // restart the board. Keep Wi-Fi retries and later link recovery independent.
  const paired = !installing && (!afterReleaseReload || reconnectSignal) && grantedPort && readIdentity()?.id;
  const usbTarget = paired && passiveUsbInventory(paired, readCardInventory) !== 'blocked' ? paired : null;
  const bridgeState = reconnectSignal ? start : await bootstrapLink();
  if (disconnectedSinceStart(getLinkState())) return getLinkState();
  if (isConnected(bridgeState) || bridgeState?.handoffCorrelation) return bridgeState;

  // Snapshot the pairing before any asynchronous read, including adapters
  // that expose a live mutable record.
  const expectedCard = { ...readIdentity() };
  if (reconnectSignal && expectedCard.id !== start.expectedCard.id) return start;
  if (!expectedCard?.id) {
    if (!canPushDirect()) return bridgeState;
    // Install / an in-flight preserving update already owns reconnect.
    // A well-known probe here would bind the card mid-update and hide the
    // updater's own recovery.
    if (installing || readUpdateSession()) {
      return bridgeState;
    }
    for (const host of unpairedHosts) {
      try {
        const status = await readStatus({ host, transport: 'direct', timeoutMs: 900 });
        if (disconnectedSinceStart(getLinkState())) return getLinkState();
        if (!normalizeCardIdentity(status, host).id) continue;
        reportStatus({ connected: true, host, status, allowAdopt: false });
        return getLinkState();
      } catch {
        // Only the two explicit well-known addresses are tried. A failed first
        // address is ordinary while the card is in access-point mode.
      }
    }
    return bridgeState;
  }

  if (probesHeld()) return bridgeState;
  const generation = getLinkState()?.operationGeneration;
  if (check && !installing && !readUpdateSession() && !start.validatedBootId
    && (start.state === 'connecting' || start.reason === 'never-connected')) {
    Object.assign(check, { id: expectedCard.id, picker: expectedCard.pickerSelectionId,
      operation: generation, disconnect: start.disconnectGeneration, getLinkState, readIdentity });
  }
  const canReadAgain = () => {
    const current = getLinkState();
    const live = readIdentity();
    return (canPushDirect() || onHostedStudio()) && !readUpdateSession() && !probesHeld() && !hasStudioHardwareOperation()
      && (!reconnectSignal || (!reconnectSignal.aborted
        && droppedCardHost(current) === droppedHost && current.expectedCard.id === expectedCard.id))
      && globalThis.document?.visibilityState !== 'hidden'
      && !disconnectedSinceStart(current) && !isConnected(current) && !current?.handoffCorrelation
      && current?.operationGeneration === generation && live?.id === expectedCard.id
      && live?.pickerSelectionId === expectedCard.pickerSelectionId;
  };
  // An idle installer can check its saved address. It owns the USB port,
  // so no background check may open that port on this screen.
  const canTry = () => usbTarget === expectedCard.id && canReadAgain();
  const age = Date.now() - Date.parse(expectedCard.acknowledgedAt || '');
  let otherCard;
  const options = {
    pairedAddress: expectedCard.address,
    canReadAgain,
    recentAddress: age >= 0 && age < 120000 ? expectedCard.address : '',
    expectedCardId: expectedCard.id,
    exactWritesRequired: expectedCard.exactWritesRequired === true || cardRequiresExactWrites(expectedCard.id),
    probeTransport, grantedPort, hello, canTry, droppedHost, readCardInventory,
    onOtherUsbCard: observation => { otherCard = observation; },
  };
  const probe = reconnectSignal
    ? await recoverPairedAddress(options, reconnectSignal)
    : await probeRememberedCard(candidateHosts(readHost(), expectedCard), options);
  const current = getLinkState();
  if (reconnectSignal && (!canTry() || (probe && probe.readiness.bootId === current.retiredBootId))) return current;
  if (disconnectedSinceStart(current) || isConnected(current) || current?.handoffCorrelation || probesHeld()) return current;
  const liveIdentity = readIdentity();
  if (!probe && otherCard && canTry()) onOtherUsbCard?.(otherCard);
  if (!probe || liveIdentity?.id !== expectedCard.id
    || liveIdentity?.pickerSelectionId !== expectedCard.pickerSelectionId) return bridgeState;
  const authority = activateTransport(probe, {
    expectedCardId: expectedCard.id,
    expectedPersistedCardId: expectedCard.id,
    ...(expectedCard.pickerSelectionId ? { expectedPickerSelectionId: expectedCard.pickerSelectionId } : {}),
  });
  if (!authority?.connected) return bridgeState;

  // Restoring a pairing writes down where the card is, which boot answered, and
  // WHICH FIRMWARE IT IS ACTUALLY RUNNING — all of it from the same live read,
  // all of it together.
  //
  // This used to spread the live identity in and then pin `firmwareVersion` and
  // `buildId` back to the remembered ones, so that a reflash would be visible
  // to the connection center rather than silently adopted. It did not preserve
  // the note; it TORE it. `authority.card.buildNumber` came through the spread
  // while its buildId and firmwareVersion were held at the previous release, so
  // every reload after an update stored a firmware identity describing no build
  // that has ever existed — the exact record found on Adrian's card on
  // 2026-09-07: build number 1548 beside the buildId of 1524 (F13). Every gate
  // that compared firmware then refused the card the owner was looking at.
  //
  // A same-id firmware change is no longer a thing to detect and offer: it is
  // what an official update always produces, and `classifyPairedCardReadiness`
  // accepts it everywhere. The offer that mattered — "this is a DIFFERENT card"
  // — is `isDifferentCardMismatch`, which is unaffected: nothing here can be
  // reached by another card, because `probeTransport` was given
  // `expectedCard.id` and refuses any other id as `wrong-card`.
  persistAuthority(persistIdentity, expectedCard, authority);
  return authority;
}
