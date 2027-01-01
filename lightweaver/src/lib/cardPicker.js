import {
  DEFAULT_CARD_HOST, isLocalCardHost, normalizeCardHost, readStoredCardHost, readStoredCardHostHistory,
} from './cardConnection.js';
import {
  cardIdentityForgotAfter, normalizeCardIdentity, persistCardIdentity, readPersistedCardIdentity,
} from './cardIdentity.js';
import {
  detachCardBridgeForPicker, getCardBridgeState, openCardBridge, verifyCardBridgeIdentity,
} from './cardBridge.js';
import { getSharedCardLink, isCardLinkUserDisconnected, resumeCardLink, writeBridgeWasActive } from './cardLink.js';
import { hasLocalCardInspection, interruptedNewCardInspection, leaveVerifiedNewCardInspection, readCardCommissioning, verifiedBlankReinstallStatus } from './cardCommissioningFlow.js';
import { hasPendingUsbFirmwareRecovery, readFirmwareUpdateSession } from './cardFirmwareUpdater.js';
import { readCardWriteOwner } from './cardWriteLease.js';
import { hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { resolveCardProject } from './cardProjectResolver.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { classifyCardReadiness, installedProjectIdFromCardStatus } from './cardReadiness.js';
import { activeCardUpdateState } from './cardLifecycle.js';
import { activateCardTransport, interruptedStatusRead, probeCardTransport, probeKnownStation, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { cardControlBinding } from './cardController.js';
import { listProjectLibraryRecords } from './projectStorage.js';
import { getActiveUsbInspection } from './usbInspection.js';
import { cardNameFromStatus } from './cardNameRules.js';
import { cardNameFromId } from './cardDiscoveryHints.js';
import { pickCardName, unnamedCardName } from './cardDisplayName.js';
import { localNetworkAnswer, localNetworkPermission } from './localNetworkPermission.js';
import { wifiJoinPending } from './wifiJoinPending.js';
export { wifiJoinPending };

const HARDWARE_ID = /^lw-[a-f\d]{12}$/;
const STATION_IP = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const CARD_PREFIX = 'lw_card_picker_card_v1:';
const LABEL_PREFIX = 'lw_card_picker_label_v1:';
const SWEEP_CONCURRENCY = 32;
const SWEEP_TIMEOUT_MS = 900;

function browserStorage() {
  try { return globalThis.window?.localStorage; }
  catch { return null; }
}

function cleanText(value, length) {
  return typeof value === 'string' ? value.trim().slice(0, length) : '';
}

/**
 * The name shown for a picker card: its own name, else this browser's label,
 * else the account's name (account rows arrive as labels), else its word ("Sky").
 * What it plays is a separate line, never its name.
 */
export function pickerCardName(card) {
  return pickCardName({
    cardName: card?.cardName,
    label: card?.label,
    fallback: (HARDWARE_ID.test(card?.id || '') && unnamedCardName(card.id)) || card?.name || 'Lightweaver',
  });
}

// The dialog grows upwards. Add discoveries above rows that already have
// a target under the pointer. Initial order applies only on opening.
export function orderedPickerCards(cards, activeCardId, previousIds) {
  const positions = new Map(previousIds.map((id, index) => [id, index]));
  return [...cards].sort((a, b) => (positions.get(a.id) ?? -1) - (positions.get(b.id) ?? -1)
    || Number(b.id === activeCardId) - Number(a.id === activeCardId)
    || pickerCardName(a).localeCompare(pickerCardName(b)) || a.id.localeCompare(b.id));
}

export function normalizePickerAddress(value) {
  const text = cleanText(value, 253);
  const address = text.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  if (!address || !/^[\w.:-]+$/.test(address)) return '';
  try {
    const url = new URL(`http://${normalizeCardHost(address)}`);
    if (!isLocalCardHost(url.host) || ['localhost', '192.168.4.1'].includes(url.hostname)
      || url.hostname.startsWith('127.')) return '';
    return url.host;
  } catch { return ''; }
}

// Only an explicit entry can be shorthand. Stored hostnames, sweep results
// and names such as abcd.local must keep their original meaning.
export function typedPickerTarget(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const id = HARDWARE_ID.test(text) ? text : '';
  const suffix = id ? id.slice(-4) : /^[a-f\d]{4}$/.test(text) ? text : '';
  return { host: suffix ? `lightweaver-${suffix}.local` : normalizePickerAddress(value), id, suffix };
}

function stationAddress(value) {
  const host = normalizePickerAddress(value);
  return STATION_IP.test(host) ? host : '';
}

function pickerRecord(record, label = '') {
  return {
    id: record.id,
    label,
    // The card's own name, only ever set from a card that advertises it. The
    // project's name is `name` below, never this.
    cardName: cleanText(record.cardName, 32),
    name: cleanText(record.name, 128),
    host: normalizePickerAddress(record.host),
    hostname: normalizePickerAddress(record.hostname),
    address: stationAddress(record.address),
    projectId: cleanText(record.projectId, 128),
    projectRevision: Number.isSafeInteger(record.projectRevision) ? record.projectRevision : null,
    projectFingerprint: cleanText(record.projectFingerprint, 64),
    projectTitle: cleanText(record.projectTitle, 128),
    noProject: record.noProject === true,
    incompatible: record.incompatible === true,
    exactWrites: record.exactWrites === true,
    lastSeenAt: cleanText(record.lastSeenAt, 64),
  };
}

function storedRecord(storage, id) {
  try {
    const value = JSON.parse(storage?.getItem(CARD_PREFIX + id) || 'null');
    return value?.id === id ? value : null;
  } catch { return null; }
}

// The paired identity can be the only record (no picker entry yet). For
// passive USB, even a damaged record for a different card rules out opening
// the cable. The picker UI can still show partial results on storage errors.
export function onlyPairedCardKnown(id, { cards = [], artworks = [] } = {}) {
  if (!HARDWARE_ID.test(id)) return false;
  // Account cards and artwork links also have tabs without a local record.
  const otherCard = row => row?.cardId !== id && HARDWARE_ID.test(row?.cardId || '');
  if (cards.some(otherCard) || artworks.some(otherCard)) return false;
  if (!globalThis.window || !('localStorage' in globalThis.window)) return true;
  try {
    const storage = window.localStorage;
    const count = storage.length;
    if (!Number.isSafeInteger(count) || count < 0) return false;
    for (let i = 0; i < count; i += 1) {
      const key = storage.key(i);
      if (typeof key !== 'string') return false;
      if (!key.startsWith(CARD_PREFIX)) continue;
      const other = key.slice(CARD_PREFIX.length);
      if (other !== id && HARDWARE_ID.test(other)) return false;
    }
    return storage.length === count;
  } catch { return false; }
}

export function readCardPickerRecords() {
  const storage = browserStorage();
  const remembered = readPersistedCardIdentity({ storage });
  const ids = new Set();
  if (HARDWARE_ID.test(remembered?.id || '')) ids.add(remembered.id);
  try {
    for (let index = 0; index < storage?.length; index += 1) {
      const key = storage.key(index) || '';
      if (key.startsWith(CARD_PREFIX) && HARDWARE_ID.test(key.slice(CARD_PREFIX.length))) {
        ids.add(key.slice(CARD_PREFIX.length));
      }
    }
  } catch { /* The current pairing can still be shown if enumeration fails. */ }

  return Array.from(ids).flatMap(id => {
    const record = storedRecord(storage, id) || (remembered?.id === id ? remembered : null);
    if (!record) return [];
    let label = '';
    try { label = cleanText(storage?.getItem(LABEL_PREFIX + id), 80); }
    catch { /* Keep the firmware name when browser storage is unavailable. */ }
    return [pickerRecord(record, label)];
  });
}

export function rememberPickerCard(record) {
  if (!HARDWARE_ID.test(record?.id || '')) return false;
  const storage = browserStorage();
  if (!storage) return false;
  try {
    // Label and observations use different keys so a late discovery in
    // another tab can't restore a label that an operator has just changed.
    storage.setItem(CARD_PREFIX + record.id, JSON.stringify(pickerRecord(record)));
    return true;
  } catch { return false; }
}

// A first pairing made outside Manage cards has only one current identity.
// Keep a separate address hint at approval, never recreate it on a switch.
export function rememberFirstDirectPairing(link) {
  const id = link.card?.id;
  const status = link.readiness;
  if (!HARDWARE_ID.test(id || '') || link.state !== 'connected-direct' || status?.cardId !== id
    || !link.validatedBootId || link.validatedBootId !== status.bootId || status.provisionalSetup
    || wifiJoinPending(status.wifi) || readPersistedCardIdentity()?.id !== id) return;
  try {
    const record = pickerCardFromStatus(link.host, status);
    if (record?.exactWrites && record.host && browserStorage()?.getItem(CARD_PREFIX + id) === null) rememberPickerCard(record);
  } catch { /* The verified connection does not depend on remembering a tab. */ }
}

export function readPickerLabel(id) {
  if (!HARDWARE_ID.test(id || '')) return '';
  try { return cleanText(browserStorage()?.getItem(LABEL_PREFIX + id), 80); }
  catch { return ''; }
}

// `allowUnrecorded` is for a card this browser has not seen yet, such as one the
// account remembers, so its name can be set before the first connection.
export function renamePickerCard(id, label, { allowUnrecorded = false } = {}) {
  if (!HARDWARE_ID.test(id || '')) return false;
  const storage = browserStorage();
  if (!storage) return false;
  if (!allowUnrecorded && !storedRecord(storage, id) && readPersistedCardIdentity({ storage })?.id !== id) return false;
  try {
    storage.setItem(LABEL_PREFIX + id, cleanText(label, 80));
    return true;
  } catch { return false; }
}

// Forgets what this browser remembers about a card. The paired card is still
// listed from its pairing until another card is chosen.
export function forgetPickerCard(id) {
  if (!HARDWARE_ID.test(id || '')) return false;
  const storage = browserStorage();
  if (!storage) return false;
  try {
    storage.removeItem(CARD_PREFIX + id);
    storage.removeItem(LABEL_PREFIX + id);
    return true;
  } catch { return false; }
}

// The account's cards as picker records. They are known by name and address
// only: this browser has not verified them, and selecting one still runs the
// picker's fresh card and boot check.
export function accountPickerRecords(rows = []) {
  return (Array.isArray(rows) ? rows : []).flatMap(row => {
    if (!HARDWARE_ID.test(row?.cardId || '')) return [];
    return [{
      ...pickerRecord({
        id: row.cardId,
        hostname: row.hostname,
        address: row.address,
        projectId: row.projectId,
        projectTitle: row.projectTitle,
        lastSeenAt: row.lastSeenAt,
      }, cleanText(row.name, 80)),
      fromAccount: true,
    }];
  });
}

// Account cards join the browser's own list. A card both know keeps this
// browser's record and only borrows what it lacks.
export function mergeAccountCards(records = [], rows = []) {
  const known = new Map(records.map(card => [card.id, card]));
  const merged = [...records];
  for (const account of accountPickerRecords(rows)) {
    const local = known.get(account.id);
    if (!local) {
      merged.push(account);
      continue;
    }
    const index = merged.indexOf(local);
    merged[index] = {
      ...local,
      label: local.label || account.label,
      hostname: local.hostname || account.hostname,
      address: local.address || account.address,
      projectTitle: local.projectTitle || (local.noProject ? '' : account.projectTitle),
    };
  }
  return merged;
}

// A name set on the account fills in only where this browser has none.
export function syncAccountLabels(rows = []) {
  for (const account of accountPickerRecords(rows)) {
    if (account.label && !readPickerLabel(account.id)) renamePickerCard(account.id, account.label, { allowUnrecorded: true });
  }
}

async function probePickerCard(host, { expectedCardId = '', fetchImpl, signal, timeoutMs } = {}) {
  return probeCardTransport({
    host,
    expectedCardId,
    signal,
    timeoutMs,
    // Discovery examines only the address the operator or verified card
    // supplied, even if another local service responds with a redirect.
    fetchImpl: (url, init) => fetchImpl(url, { ...init, redirect: 'error' }),
  });
}

// Ask once per explicit lookup, never per scan address.
async function pickerPermission(permission) {
  let timer;
  try {
    return await Promise.race([permission(), new Promise(resolve => { timer = setTimeout(resolve, 250); })]);
  } finally { clearTimeout(timer); }
}

// The transport starts its normal device deadline when Allow arrives.
async function probeRequestedAddress({ host, id }, { fetchImpl, signal, current, permission, onPermission }) {
  let timer;
  const access = await pickerPermission(permission);
  if (!current()) return null;
  if (access?.state === 'denied') return { reason: 'network-denied' };
  const waiting = access?.state === 'prompt';
  let received = false;
  let request;
  const read = () => probeCardTransport({
    host, expectedCardId: id, signal, pinLocalHandoff: true, permission: access,
    fetchImpl: async (url, init) => {
      request = init.signal;
      const response = await fetchImpl(url, init);
      received = true;
      return response;
    },
  });
  if (!waiting) return read();

  // A dropped GET can beat the permission event. Chrome may also report
  // "prompt" with no question open after an unreachable address fails.
  let finish;
  const decision = new Promise(resolve => { finish = resolve; });
  const answered = () => {
    if (current()) onPermission(access.state);
    finish(true);
  };
  access.addEventListener?.('change', answered, { once: true });
  signal?.addEventListener('abort', finish, { once: true });
  try {
    onPermission('prompt');
    let result = await read();
    if (!received && !request?.aborted && interruptedStatusRead(result) && current()) {
      if (access.state === 'prompt') {
        timer = setTimeout(() => finish(false), 500);
        if (!await decision) return result;
      }
      if (current() && access.state === 'granted') result = await read();
    }
    if (access.state === 'denied') return { reason: 'network-denied' };
    if (!received && request?.aborted && current() && access.state === 'prompt') return { reason: 'network-prompt-timeout' };
    return result;
  } finally {
    clearTimeout(timer);
    access.removeEventListener?.('change', answered);
    signal?.removeEventListener('abort', finish);
  }
}

// Inspect card over USB has the same freshly opened cable as the first-use
// guide. Allow the station to settle after a lost GET, never after an answer.
async function probeInspectedStation({ id, host, signal, fetchImpl }, current) {
  const permission = await pickerPermission(localNetworkPermission) || { state: 'unknown' };
  const stopped = () => {
    if (signal?.aborted) return 'cancelled';
    if (!current()) return 'connection-superseded';
    if (permission.state === 'denied') return 'network-denied';
    return '';
  };
  const before = stopped();
  if (before) return { reason: before };
  let answered = false;
  const probe = await probeKnownStation({
    host, expectedCardId: id, signal, permission,
    fetchImpl: async (url, init) => {
      const reply = await fetchImpl(url, init);
      answered = true;
      return reply;
    },
  }, () => !answered && !stopped());
  const after = stopped();
  if (after) return { reason: after };
  if (answered && probe.reason === 'direct-unavailable') return { reason: 'invalid-status' };
  return probe;
}

// Keep the normal first deadline. A lost GET on a freshly chosen Wi-Fi
// result gets one short recheck, never a replay after any HTTP response.
async function probeWifiChoice({ id, host }, { signal, fetchImpl, current }) {
  let answered = false;
  const read = timeoutMs => probeCardTransport({
    host, expectedCardId: id, signal, pinLocalHandoff: true, timeoutMs,
    fetchImpl: async (url, init) => {
      const response = await fetchImpl(url, init);
      answered = true;
      return response;
    },
  });
  const first = await read();
  if (answered || !interruptedStatusRead(first) || !current()) return first;
  await new Promise(resolve => setTimeout(resolve, 220));
  if (!current()) return first;
  const second = await read(1800);
  return !answered && interruptedStatusRead(second) ? { connected: false, reason: 'wifi-no-reply' } : second;
}

/** A picker row for a card another search met, or null when it is not one. */
export function pickerCardFromStatus(host, status) {
  const readiness = classifyCardReadiness(status || {});
  return discoveryRecord({
    host, readiness: status, connected: Boolean(readiness.identityValid && readiness.contractSupported && readiness.bootId),
  }, listProjectLibraryRecords());
}

// An address can answer during a join. Only the owner of that join can
// confirm it. Discovery may display the card but must not select it.
function discoveryRecord(probe, browserProjects) {
  const row = recordFromProbe(probe, browserProjects);
  if (!row) return null;
  if (wifiJoinPending(probe.readiness.wifi)) return { ...row, wifiPending: true, exactWrites: false };
  // A replacement must still match the boot that answered this search.
  // pickerRecord deliberately drops this when remembering an address.
  return row.exactWrites ? { ...row, bootId: cleanText(probe.readiness.bootId, 96) } : row;
}

function recordFromProbe(probe, browserProjects) {
  const status = probe.readiness;
  const id = status?.cardId;
  if (status?.app !== 'Lightweaver' || !HARDWARE_ID.test(id || '')) return null;

  const identity = normalizeCardIdentity(status, probe.host);
  const noProject = classifyCardReadiness(status).blank === true;
  const project = noProject || status.provisionalSetup ? null : resolveCardProject({
    evidence: status, browserProjects,
  });
  return pickerRecord({
    id,
    cardName: cardNameFromStatus(status),
    name: identity.name,
    host: probe.host,
    hostname: identity.hostname,
    // Store the queried IP only. A different IP mentioned in a response
    // needs its own verification and never becomes this card's route here.
    address: stationAddress(probe.host),
    noProject,
    projectId: noProject || status.provisionalSetup ? '' : identity.projectId,
    projectRevision: noProject || status.provisionalSetup ? null : identity.projectRevision,
    projectFingerprint: noProject || status.provisionalSetup ? '' : identity.projectFingerprint,
    projectTitle: project?.status === 'match' ? project.project?.name : '',
    incompatible: !probe.connected,
    exactWrites: probe.connected && supportsExactCardWrites(status),
    lastSeenAt: new Date().toISOString(),
  });
}

function mergePickerObservation(previous, current) {
  if (!previous) return current;
  if (previous.wifiPending || current.wifiPending) return previous.wifiPending ? previous : current;
  return {
    ...(previous.address && !current.address ? previous : current),
    hostname: current.hostname || previous.hostname,
  };
}

function privateSubnet(value) {
  const address = stationAddress(value);
  if (!address) return '';
  const [first, second] = address.split('.').map(Number);
  if (first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)) {
    return address.slice(0, address.lastIndexOf('.'));
  }
  return '';
}

async function localNetworkAccessGranted() {
  return await localNetworkAnswer() === 'granted';
}

// This list probes only for display. It never calls the transport activation,
// pairing, or bridge APIs, even when exactly one fresh device responds.
export async function searchPickerCards({
  hosts = [],
  signal,
  onCard = () => {},
  typedAddress = false,
  firstFind = false,
  permission = localNetworkPermission,
  onPermission = () => {},
  sweep = false,
  knownPeerIds = [],
  runSweepBatch = work => work(),
  accountCards = [],
  fetchImpl = globalThis.fetch,
} = {}) {
  const typed = typedAddress && !sweep && hosts.length === 1 ? typedPickerTarget(hosts[0]) : null;
  const canContinue = () => !signal?.aborted && !getActiveUsbInspection() && !(typed && globalThis.document?.hidden);
  if (!canContinue()) return { cards: [], unavailable: true };

  const records = readCardPickerRecords();
  const paired = readPersistedCardIdentity();
  const browserProjects = listProjectLibraryRecords();
  const accountRecords = accountPickerRecords(accountCards);
  // The account's addresses go first: a new computer has nothing else to try.
  const known = [
    ...accountRecords.flatMap(card => [card.address, card.hostname]),
    paired?.address,
    paired?.hostname,
    ...records.flatMap(card => [card.address, card.hostname, card.host]),
    readStoredCardHost(),
    ...readStoredCardHostHistory(),
    DEFAULT_CARD_HOST,
  ];
  const candidates = new Set(typed ? [typed.host].filter(Boolean)
    : (hosts.length && !sweep ? hosts : [...hosts, ...known]).map(normalizePickerAddress).filter(Boolean));
  // Do not broaden an address check. A remembered full ID with no local
  // name can still point at its original Wi-Fi name after a router move.
  const byName = new Map();
  if (!typed && (!hosts.length || sweep)) {
    for (const card of mergeAccountCards(records, accountCards)) {
      const name = cardNameFromId(card.id);
      if (!name || card.hostname || card.host?.endsWith('.local') || candidates.has(name)) continue;
      // Two known cards can have the same suffix. Never choose between them.
      byName.set(name, byName.has(name) ? null : card);
    }
    for (const [name, card] of byName) {
      if (card && !card.address && !card.host) candidates.add(name);
    }
  }
  // A clean Guest's Find cards click has no route except the shared name.
  // A native Allow prompt can easily outlast that one GET's device budget.
  const sharedOnly = firstFind && sweep && !hosts.length && !paired?.id && !records.length && !accountRecords.length
    && candidates.size === 1 && candidates.has(DEFAULT_CARD_HOST);
  const found = new Map();
  const stationHints = new Map();
  let addressReason = '';
  const check = async (host, timeoutMs, expectedCardId = '') => {
    if (!canContinue()) return;
    const requested = typed || (sharedOnly && host === DEFAULT_CARD_HOST ? { host, id: '' } : null);
    const probe = requested
      ? await probeRequestedAddress(requested, { fetchImpl, signal, current: canContinue, permission, onPermission })
      : await probePickerCard(host, { fetchImpl, signal, timeoutMs, expectedCardId });
    if (!probe || !canContinue()) return;
    if (requested && ['network-denied', 'network-prompt-timeout'].includes(probe.reason)) addressReason = probe.reason;
    const card = discoveryRecord(probe, browserProjects);
    if (!card || (expectedCardId && card.id !== expectedCardId)) return;
    // Discovery can also display incompatible replies. A name is only an
    // address hint. Check the requested identity before publishing any row.
    if (typed?.suffix && (typed.id ? card.id !== typed.id : !card.id.endsWith(typed.suffix))) {
      addressReason = 'wrong-card';
      return;
    }
    const wifi = probe.readiness.wifi;
    if (sweep && !card.address && wifi?.transport === 'station'
      && wifi.transition === 'station' && wifi.transitionPending === false) {
      const hint = stationAddress(wifi.stationIp || wifi.ip);
      if (hint && !candidates.has(hint)) stationHints.set(hint, card.id);
    }
    const previous = found.get(card.id);
    const merged = mergePickerObservation(previous, card);
    found.set(card.id, merged);
    // A hostname reply can arrive first. Provide a new observation if a
    // directly verified station IP becomes available later in the search.
    if (previous?.host !== merged.host || previous?.wifiPending !== merged.wifiPending) {
      // This evidence belongs only to the live picker, never to a remembered row.
      const binding = merged.host === host && merged.exactWrites && !merged.wifiPending
        && cardControlBinding({ host, cardId: merged.id, readiness: probe.readiness });
      onCard(merged, binding ? { id: merged.id, host, binding } : null);
    }
  };

  for (const batch of batches([...candidates], SWEEP_CONCURRENCY)) {
    await Promise.all(batch.map(host => check(host, undefined, byName.get(host)?.id)));
  }
  if (sharedOnly && !found.size && canContinue()) {
    return { cards: [], unavailable: true, reason: addressReason || 'default-not-found' };
  }
  // A good saved route needs no extra probe or wait for name resolution.
  const missing = [...byName].filter(([host, card]) => card && !candidates.has(host) && !found.has(card.id));
  for (const batch of batches(missing, SWEEP_CONCURRENCY)) {
    await Promise.all(batch.map(([host, card]) => check(host, undefined, card.id)));
  }
  if (sweep && canContinue() && (found.size || await localNetworkAccessGranted())) {
    for (const batch of batches([...stationHints], SWEEP_CONCURRENCY)) {
      await Promise.all(batch.map(([host, id]) => check(host, SWEEP_TIMEOUT_MS, id)));
    }
    // A second tab answered on its own verified address. Leave the network
    // free for its next status read. An explicit wider search has no shortcut.
    const replies = [...found.values()];
    if (replies.some(card => knownPeerIds.includes(card.id) && card.address && card.bootId
      && card.exactWrites && !card.incompatible && !card.wifiPending)) {
      return { cards: replies, unavailable: false };
    }
    // Two networks at most: the one that answers comes first, and a card list
    // that spans several homes must not turn one search into minutes.
    const subnets = [...new Set([
      ...[...found.values(), ...records, ...accountRecords].map(card => card.address), readStoredCardHost(), ...readStoredCardHostHistory(),
    ].map(privateSubnet).filter(Boolean))].slice(0, 2);
    for (const subnet of subnets) {
      const remaining = Array.from({ length: 254 }, (_, index) => `${subnet}.${index + 1}`)
        .filter(host => !candidates.has(host));
      for (const batch of batches(remaining, SWEEP_CONCURRENCY)) {
        if (!canContinue()) break;
        await runSweepBatch(() => Promise.all(batch.map(host => check(host, SWEEP_TIMEOUT_MS))));
      }
    }
  }
  return { cards: [...found.values()], unavailable: found.size === 0, ...(addressReason ? { reason: addressReason } : {}) };
}

// Safari, and every browser on an iPhone or iPad, will not let an https page
// fetch http://192.168.x.x, so direct probing cannot work there at all.
export function directProbingBlocked({ userAgent, protocol, maxTouchPoints } = {}) {
  const nav = globalThis.navigator;
  const ua = String(userAgent ?? nav?.userAgent ?? '');
  const proto = String(protocol ?? globalThis.location?.protocol ?? '');
  const touch = Number(maxTouchPoints ?? nav?.maxTouchPoints ?? 0);
  if (proto !== 'https:') return false;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return true;
  return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/.test(ua);
}

/** Where to open a remembered card's own page: its address, else its hostname. */
export function pickerCardOpenAddress(card) {
  const address = stationAddress(card?.address);
  if (address) return address;
  const name = normalizePickerAddress(card?.hostname);
  if (!name) return '';
  return name.includes('.') ? name : `${name}.local`;
}

/**
 * Whether "Open this card" is offered: an account card with somewhere to go,
 * when this browser cannot probe directly or the search found nothing.
 */
export function canOpenPickerCard(card, { blocked = false, searchFailed = false } = {}) {
  return card?.fromAccount === true && HARDWARE_ID.test(card?.id || '')
    && (blocked || searchFailed) && Boolean(pickerCardOpenAddress(card));
}

/**
 * Open the card's own page as the bridge, then check which card answered.
 * Call it inside the click handler: the popup opens synchronously, before any
 * await, so the browser counts it as the owner's gesture. Returns at once with
 * `{ ok: false, reason }` when nothing opened, else `{ ok: true, verified }`
 * where `verified` settles to `{ ok: true, card }` or `{ ok: false, reason }`.
 */
export function openPickerCard(card, {
  openBridge = openCardBridge,
  verifyIdentity = verifyCardBridgeIdentity,
  bridgeState = getCardBridgeState,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs = 20000,
  pollMs = 250,
} = {}) {
  const host = pickerCardOpenAddress(card);
  if (!HARDWARE_ID.test(card?.id || '') || !host) return { ok: false, reason: 'invalid-card' };
  if (!openBridge(host)) return { ok: false, reason: 'popup-blocked' };
  const verified = (async () => {
    const started = Date.now();
    for (;;) {
      const state = bridgeState();
      if (state.connected && state.verified) break;
      if (Date.now() - started >= timeoutMs) return { ok: false, reason: 'bridge-timeout' };
      await sleep(pollMs);
    }
    const identity = await verifyIdentity(host);
    if (identity?.id !== card.id) return { ok: false, reason: 'wrong-card' };
    return { ok: true, card: identity };
  })().catch(error => ({ ok: false, reason: error?.reason || 'identity-missing' }));
  return { ok: true, verified };
}

function* batches(hosts, size) {
  for (let index = 0; index < hosts.length; index += size) yield hosts.slice(index, index + size);
}

function pickerSwitchBusy(link, currentId, targetId, inspection) {
  const state = link.getState();
  return Boolean(getActiveUsbInspection() || state.handoffCorrelation || getCardBridgeState().handoffCorrelation
    || ['pending', 'recovering'].includes(state.activity) || hasStudioHardwareOperation()
    || ((inspection || (currentId && currentId !== targetId)) && (activeCardUpdateState(state.readiness?.firmwareUpdate) || readFirmwareUpdateSession()
      || hasPendingUsbFirmwareRecovery(currentId) || hasPendingUsbFirmwareRecovery(targetId)))
    || hasLocalCardInspection() || (!inspection && readCardCommissioning()) || (currentId && readCardWriteOwner(currentId))
    || readCardWriteOwner(targetId));
}

export function canSwitchPickerCard(currentId, targetId) {
  return HARDWARE_ID.test(currentId || '') && HARDWARE_ID.test(targetId || '') && currentId !== targetId
    && !pickerSwitchBusy(getSharedCardLink(), currentId, targetId);
}

// A card read can return even after the owner's choice has finished.
// Retire that read without affecting other cards or the saved pairing.
const pickupHolds = new Set();
const pickupChoices = new Map();
export function automaticPickupCurrent(link) {
  const id = link?.card?.id;
  if (!id || keepProjectForCardControls(link)) return () => false;
  const choice = pickupChoices.get(id);
  return () => link.card?.id === id && choice === pickupChoices.get(id) && !keepProjectForCardControls(link);
}
export function holdCardPickup(id, signal) {
  const hold = { id };
  const finish = () => { pickupHolds.delete(hold); signal?.removeEventListener('abort', finish); };
  if (id && !signal?.aborted) {
    pickupChoices.set(id, Symbol());
    pickupHolds.add(hold);
    signal?.addEventListener('abort', finish, { once: true });
  }
  return finish;
}

// A deliberate switch to controls is not a request to load a project. Keep
// this preference scoped to that selection in this running Studio only.
let controlsOnlySelection = null;
export function keepProjectForCardControls(link) {
  for (const hold of pickupHolds) if (hold.id === link?.card?.id) return true;
  if (!controlsOnlySelection || controlsOnlySelection.id !== link?.card?.id) return false;
  const saved = link.expectedCard?.pickerSelectionId ? link.expectedCard : readPersistedCardIdentity();
  return saved?.id === controlsOnlySelection.id && saved.pickerSelectionId === controlsOnlySelection.pickerSelectionId;
}

/** The person asked for an empty layout while this card is connected, so its piece does not open over it. */
export function keepOpenProjectOnCard(link) {
  const id = link?.card?.id;
  if (!id) return;
  const saved = link.expectedCard?.pickerSelectionId ? link.expectedCard : readPersistedCardIdentity();
  controlsOnlySelection = { id, pickerSelectionId: saved?.id === id ? saved.pickerSelectionId : undefined };
}

function selectionId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
}

// Firmware emits at most 48 UTF-8 bytes, cutting before a split character.
// The USB reader trims that bounded value.
function usbProjectName(name) {
  const { read } = new TextEncoder().encodeInto(name, new Uint8Array(48));
  return name.slice(0, read).trim();
}

function usbSummaryChanged(hello, live) {
  return live.firmwareVersion !== hello.firmwareVersion || live.buildNumber !== hello.buildNumber
    || (hello.buildId && live.buildId !== hello.buildId)
    || (typeof hello.hasProject === 'boolean' && live.knownGoodProject !== hello.hasProject)
    || (hello.projectId && live.projectId !== hello.projectId)
    || (hello.projectFingerprint && live.projectFingerprint !== hello.projectFingerprint.toLowerCase())
    || (hello.projectRevision != null && live.projectRevision !== hello.projectRevision)
    // The compact status reply can omit the human-readable name.
    || (hello.projectName && live.projectName && usbProjectName(live.projectName) !== hello.projectName);
}

function usbControlsProblem(hello, status) {
  if (activeCardUpdateState(status.firmwareUpdate)) return 'card-busy';
  const live = classifyCardReadiness(status, { expectedCardId: hello.cardId });
  if (live.state !== 'connected' && live.state !== 'blank') return 'controls-not-ready';
  return usbSummaryChanged(hello, live) ? 'controls-changed' : '';
}

// A delayed Save is permission for the copy last seen on this card. A fresh
// answer for a different boot or revision needs a new decision before pairing.
export function matchesPickerProject(status, expected) {
  // A delayed save also checks this immediately before it can start.
  if (wifiJoinPending(status?.wifi)) return false;
  if (!expected) return true;
  return Boolean(status) && installedProjectIdFromCardStatus(status) === expected.projectId
    && (!expected.bootId || status.bootId === expected.bootId)
    && (expected.projectRevision == null || status.projectRevision === expected.projectRevision)
    && (!expected.projectFingerprint || status.projectFingerprint === expected.projectFingerprint)
    // An explicitly empty head proves there was no offline layout. Omitted
    // metadata and a new copy cannot stand in for that same observation.
    && (expected.projectHead == null || status.projectHead === expected.projectHead);
}

// A factory reinstall can leave a live transport pointing at the old boot.
// Only refresh that exact selection. A new-card setup beside another card
// remains observation only, and a newer choice or Disconnect always wins.
export function captureReinstalledSelection(joined) {
  if (!joined?.previousBootId || !joined.bootId || joined.previousBootId === joined.bootId) return null;
  const id = joined.cardId;
  const prior = readPersistedCardIdentity();
  if (!id || prior?.id !== id) return null;
  const link = getSharedCardLink();
  const before = link.getState();
  const current = () => {
    const state = link.getState();
    const paired = readPersistedCardIdentity();
    return paired?.id === id && paired.pickerSelectionId === prior.pickerSelectionId
      && state.operationGeneration === before.operationGeneration && state.disconnectGeneration === before.disconnectGeneration
      && (state.card?.id || state.expectedCard?.id) === id && !isCardLinkUserDisconnected(state)
      && (!state.validatedBootId || state.validatedBootId === joined.previousBootId)
      && (!state.readiness?.bootId || state.readiness.bootId === joined.previousBootId);
  };
  if (!current()) return null;
  const target = { ...joined, id };
  return ({ signal, fetchImpl } = {}) => selectPickerCard({ id, host: target.host, noProject: true }, {
    connect: true, keepProject: true, signal, fetchImpl, expectedBootId: target.bootId, expectedProject: { projectId: '' },
    reinstall: { target, current },
  });
}

export async function selectPickerCard(record, {
  connect = false, expectedBootId = '', expectedProject, explicitReconnect = false, controlsChoice, keepProject = false,
  signal, firstUse, inspectedUsb, reinstall, liveSwitch, readTabLabels = listProjectLibraryRecords, fetchImpl = globalThis.fetch,
} = {}) {
  if (signal?.aborted || (firstUse && !firstUse.current())) return { ok: false, reason: 'cancelled' };
  if (reinstall && !reinstall.current()) return { ok: false, reason: 'connection-superseded' };
  if (getActiveUsbInspection()) return { ok: false, reason: 'usb-inspection' };
  const id = record?.id;
  const host = normalizePickerAddress(record?.host || record?.address || record?.hostname);
  if (!HARDWARE_ID.test(id || '') || !host) return { ok: false, reason: 'invalid-card' };
  const link = connect ? getSharedCardLink() : null;
  const previousPairing = connect ? readPersistedCardIdentity() : null;
  if (controlsChoice && (!connect || !expectedBootId || !controlsChoice.current()
    || controlsChoice.hello?.bootId !== expectedBootId || controlsChoice.hello?.cardId !== id || controlsChoice.address !== host
    || controlsChoice.previousId !== previousPairing?.id || controlsChoice.id !== id)) {
    return { ok: false, reason: 'connection-superseded' };
  }
  const previousLink = link?.getState();
  const disconnected = connect && isCardLinkUserDisconnected(previousLink);
  if (disconnected && !explicitReconnect) return { ok: false, reason: 'disconnected-by-user' };
  const startedAt = Date.now();
  // A deliberate Create/Put on the blank New Card may check the result of
  // an interrupted inspection. All other operation locks still apply.
  const inspection = connect && explicitReconnect && keepProject && record.noProject && expectedProject?.projectId === ''
    && !expectedBootId && !controlsChoice && !firstUse && interruptedNewCardInspection(id);
  if (connect && pickerSwitchBusy(link, previousPairing?.id, id, inspection)) return { ok: false, reason: 'card-busy' };

  const selectionUnchanged = () => {
    if ((firstUse && !firstUse.current()) || (reinstall && !reinstall.current())) return false;
    const current = readPersistedCardIdentity();
    return (!controlsChoice || controlsChoice.current()) && current?.id === previousPairing?.id && current?.pickerSelectionId === previousPairing?.pickerSelectionId
      && link.getState().operationGeneration === previousLink.operationGeneration
      && isCardLinkUserDisconnected(link.getState()) === disconnected && !cardIdentityForgotAfter(startedAt);
  };
  const choice = connect && explicitReconnect && !expectedBootId && !firstUse && !controlsChoice && !reinstall && record.wifiChoice;
  if (choice && (!choice.binding || choice.id !== id || choice.host !== host || !record.exactWrites
    || record.incompatible || record.wifiPending)) return { ok: false, reason: 'connection-superseded' };
  const stillListed = () => {
    const current = storedRecord(browserStorage(), id);
    return current?.host === host && current.lastSeenAt === record.lastSeenAt;
  };
  const stillChosen = () => !signal?.aborted && !disconnected && selectionUnchanged()
    && !pickerSwitchBusy(link, previousPairing?.id, id) && stillListed()
    && link.getState().disconnectGeneration === previousLink.disconnectGeneration;
  if (choice && !stillListed()) return { ok: false, reason: 'connection-superseded' };
  const stationCurrent = () => selectionUnchanged() && !pickerSwitchBusy(link, previousPairing?.id, id);
  let probe = choice ? await probeWifiChoice(choice, { signal, fetchImpl, current: stillChosen })
    : connect && expectedBootId && inspectedUsb
    ? await probeInspectedStation({ id, host, signal, fetchImpl }, stationCurrent)
    : connect && expectedBootId
    ? await probeKnownStation({ host, expectedCardId: id, fetchImpl, signal, permission: firstUse?.permission }, stationCurrent)
    : await probePickerCard(host, { expectedCardId: id, fetchImpl, signal });
  if (liveSwitch) {
    await liveSwitch.stopped;
    if (!liveSwitch.current()) return { ok: false, reason: 'connection-superseded' };
  }
  if (signal?.aborted) return { ok: false, reason: 'cancelled' };
  if (getActiveUsbInspection()) return { ok: false, reason: 'usb-inspection' };
  if (!probe.connected) return { ok: false, reason: probe.reason };
  if (expectedBootId && probe.readiness?.bootId !== expectedBootId) {
    const refused = { ok: false, reason: 'boot-changed' };
    const check = firstUse?.restart;
    const original = check?.original;
    const { bootId, projectHead } = probe.readiness;
    const current = () => !signal?.aborted && selectionUnchanged() && !pickerSwitchBusy(link, null, id);
    // A different boot never inherits the original hello. Require the same
    // working project and build at this station before rechecking the cable.
    const matches = status => status?.cardId === id && status.bootId === bootId
      && status.wifi?.transition === 'station' && status.wifi.stationIp === host && !wifiJoinPending(status.wifi)
      && !status.provisionalSetup && !status.wiringProbation?.active && !status.controller?.busy
      && status.projectHead === projectHead && supportsExactCardWrites(status)
      && !usbControlsProblem(original, status);
    if (!connect || previousPairing || controlsChoice || explicitReconnect || keepProject || reinstall || expectedProject
      || original?.cardId !== id || original.bootId !== expectedBootId || original.wifi?.stationIp !== host
      || original.hasProject !== true || !original.buildId || !original.buildNumber || !original.projectId
      || !original.projectFingerprint || !Number.isSafeInteger(original.projectRevision)
      || !bootId || typeof projectHead !== 'string' || !matches(probe.readiness) || !current()) return refused;
    const unverified = { ok: false, reason: 'restart-unverified' };
    const confirmed = await check.confirm(bootId, current);
    if (!current()) return unverified;
    if (confirmed !== true) return typeof confirmed === 'string' ? { ok: false, reason: confirmed } : unverified;
    // Closing the port can be the event that restarts a board. Verify it
    // independently after close. Give this one read the same settling window
    // as the initial USB station check, without retrying a lost reply or write.
    probe = await probeCardTransport({ host, expectedCardId: id, fetchImpl, signal, pinLocalHandoff: true, timeoutMs: 4500 });
    if (!current()) return { ok: false, reason: 'connection-superseded' };
    if (probe.reason === 'wrong-card') return { ok: false, reason: 'wrong-card' };
    if (!probe.connected) return { ok: false, reason: interruptedStatusRead(probe) ? 'restart-wifi-lost' : 'restart-wifi-mismatch' };
    if (probe.readiness.bootId !== bootId) return { ok: false, reason: 'restarted-again' };
    if (!matches(probe.readiness)) return { ok: false, reason: 'restart-wifi-mismatch' };
    if (!await check.granted()) return { ok: false, reason: 'restart-port-changed' };
    if (!current()) return unverified;
  }
  if (wifiJoinPending(probe.readiness?.wifi)) {
    return { ok: false, reason: 'wifi-pending', card: discoveryRecord(probe, listProjectLibraryRecords()) };
  }
  // A different copy can be installed without a reboot. Check the first
  // cable reading before pairing, even when no restart proof was needed.
  const installed = firstUse?.installed || (inspectedUsb?.hasProject === true && inspectedUsb);
  if (installed && probe.readiness.bootId === expectedBootId
    && usbSummaryChanged(installed, classifyCardReadiness(probe.readiness, { expectedCardId: id }))) {
    return { ok: false, reason: 'controls-changed' };
  }
  if (choice && choice.binding !== cardControlBinding({ host, cardId: id, readiness: probe.readiness })) {
    return { ok: false, reason: 'card-project-mismatch' };
  }
  if (!matchesPickerProject(probe.readiness, expectedProject)) return { ok: false, reason: 'card-project-mismatch' };
  if (reinstall && (probe.readiness.buildId !== reinstall.target.buildId
    || probe.readiness.firmwareVersion !== reinstall.target.firmwareVersion
    || !verifiedBlankReinstallStatus(reinstall.target, probe.readiness, host))) {
    return { ok: false, reason: 'card-project-mismatch' };
  }
  if (controlsChoice) {
    const reason = usbControlsProblem(controlsChoice.hello, probe.readiness);
    if (reason) return { ok: false, reason };
  }
  // Only the display title uses these rows. Read after the probe so a tab's
  // session reader checks the current bytes, even when the library was warm.
  const card = recordFromProbe(probe, readTabLabels());
  if (card?.id !== id) return { ok: false, reason: 'identity-missing' };
  if (!connect) return { ok: true, card };
  if (!card.exactWrites) return { ok: false, reason: 'exact-writes-unavailable', card };

  if (!selectionUnchanged() || (choice && !stillListed())) return { ok: false, reason: 'connection-superseded' };
  if (inspection) {
    if (pickerSwitchBusy(link, previousPairing?.id, id, inspection) || activeCardUpdateState(probe.readiness.firmwareUpdate)
      || (stationAddress(host) && probe.readiness.wifi?.stationIp !== host)
      || !leaveVerifiedNewCardInspection(inspection, probe.readiness)) return { ok: false, reason: 'card-busy' };
    if (signal?.aborted || !selectionUnchanged()) return { ok: false, reason: 'connection-superseded' };
  }
  if (pickerSwitchBusy(link, previousPairing?.id, id)) return { ok: false, reason: 'card-busy' };

  const expectedCard = {
    ...probe.card,
    address: card.address,
    exactWritesRequired: true,
    pickerSelectionId: selectionId(),
  };
  if (!persistCardIdentity(expectedCard)) return { ok: false, reason: 'storage-unavailable' };
  controlsOnlySelection = controlsChoice || keepProject ? { id, pickerSelectionId: expectedCard.pickerSelectionId } : null;

  // Disconnect holds the link even when a probe succeeds. Lift it only
  // for an explicit, verified selection whose identity was saved, before
  // dispatching the new target. Otherwise the reducer ignores the switch.
  if (disconnected) resumeCardLink();
  revokeActiveCardTransportAuthority();
  detachCardBridgeForPicker();
  writeBridgeWasActive(false);
  link.dispatch({ type: 'picker-identity-selected', host, expectedCard });
  const authority = activateCardTransport(probe, {
    expectedCardId: id,
    expectedPersistedCardId: id,
    expectedPickerSelectionId: expectedCard.pickerSelectionId,
    link,
    signal,
    fetchImpl,
  });
  return authority.connected
    ? { ok: true, card, connected: true, authority }
    : { ok: false, card, reason: authority.reason };
}
