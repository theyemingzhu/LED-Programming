// One controller per physical card. Firmware grants the lease. Old cards can
// only be coordinated within this browser profile, never across computers.
import { cardHostToUrl, isLocalCardHost, normalizeCardHost } from './cardConnection.js';
import { getCardWriteLeaseRegistry } from './cardWriteLease.js';
import { classifyCardReadiness } from './cardReadiness.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { cardHoldsDesign } from './keepOnPiece.js';
import { currentCardSwitch } from './cardSwitch.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { cardNameFromStatus } from './cardNameRules.js';
import { createCardStatusSamples } from './cardStatusSamples.js';
import { beginCardAction, finishCardAction } from './cardActionTrail.js';
import { actionTarget } from './editorTrail.js';

const PREFIX = 'lw_card_controller_v1:';
const RETIRED = 'lw_retired_controller_v1:';
const SAVED = 'lw_saved_controller_v1:';
const LABEL = 'lw_controller_label_v1';
const TTL = 15000;
const PERIOD = 5000;
const PATTERN_WINDOW = 1200;
const SIGHTING_MS = 35000;
const ID = /^lw-[a-f0-9]{12}$/;
const EMPTY = Object.freeze({ state: 'free', generation: 0, localOnly: true, label: '', screen: '',
  source: '', message: '', reason: '', lastActionAt: 0, busy: false });
const MESSAGES = {
  'controller-required': 'Take control of this card before changing its lights.',
  'controller-held': 'Another window has control. You can edit a draft or take control.',
  'controller-busy': 'A save or test is in progress. Let it finish first.',
  'controller-changed': 'Control changed. Check who has the card before trying again.',
  'binding-changed': 'The card or its installed project changed. Read this card again.',
  'controller-unconfirmed': 'Control was not confirmed. Check the card again.',
  'controller-storage': 'This browser cannot coordinate its tabs. Allow site storage to control the card.',
};
function denied(reason) {
  return { ok: false, reason, message: MESSAGES[reason] || MESSAGES['controller-unconfirmed'] };
}
function failed(reason) {
  const result = denied(reason);
  return Object.assign(new Error(result.message), result, { requestSent: false });
}
function short(value, bytes = 48) {
  const text = String(value || '').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]+/gu, ' ').trim();
  let result = '';
  for (const ch of text) {
    if (new TextEncoder().encode(result + ch).length > bytes) break;
    result += ch;
  }
  return result;
}

function browserStorage() {
  try { return globalThis.window?.localStorage || null; } catch { return null; }
}

function nonce() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

function targetOf(link) {
  const status = link?.readiness;
  const id = link?.card?.id || link?.cardId;
  if (!ID.test(id) || status?.cardId !== id || !status.bootId || !link.host
    || (link.validatedBootId && status.bootId !== link.validatedBootId)
    || (link.expectedCard?.id && link.expectedCard.id !== id)
    || (link.state && !['connected-direct', 'connected-bridge'].includes(link.state))
    || link.handoffCorrelation || link.requiresStableRevalidation || wifiJoinPending(status.wifi)) return null;
  const host = normalizeCardHost(link.host);
  if (!isLocalCardHost(host)) return null;
  const bootId = status.bootId;
  const head = status.projectHead || '';
  const key = JSON.stringify([id, bootId, head, status.projectId ?? status.piece?.id ?? '',
    status.projectRevision ?? null, status.projectFingerprint || '', status.buildId || '']);
  const localOnly = !status.capabilities?.controllerLease;
  return { id, bootId, head, key, host, localOnly, transport: link.transport, status };
}

function firstSetup({ localOnly, status }) {
  return !localOnly && (status.knownGoodProject === false || status.provisionalSetup === true);
}

function confirmedConfig({ status, id }) {
  return Boolean(status && status.ok !== false && !status.provisionalSetup
    && !status.wiringProbation?.active && !status.hasCandidate
    && classifyCardReadiness(status, { expectedCardId: id }).connected);
}

// Only the controller panel's visibility can survive a verified same-piece
// refresh. Actions and their AbortControllers always use cardControlBinding.
export function controllerMenuScope(link) {
  const target = targetOf(link);
  const status = link?.readiness;
  const project = status?.projectId ?? status?.piece?.id;
  const review = target?.localOnly && project && target.bootId === link.validatedBootId && confirmedConfig(target);
  return JSON.stringify([link?.card?.id, link?.host, link?.transport, link?.operationGeneration, link?.disconnectGeneration,
    status?.bootId, status?.buildId, project, review ? 'legacy-review' : target?.key || status?.projectHead]);
}

function wireInfo(info) {
  return typeof info?.active === 'boolean' && typeof info.busy === 'boolean'
    && Number.isSafeInteger(info.generation) && info.generation >= 0 && info.generation <= 0xffffffff
    && (!info.active || (Number.isFinite(info.expiresInMs) && (info.expiresInMs > 0 || (info.busy && info.expiresInMs === 0))));
}
const later = (a, b) => a !== b && ((a - b) >>> 0) < 0x80000000;

// An early status may describe the command still awaiting its own reply.
// Public labels can rule out a match, but cannot establish ownership.
function matchesOpening(opening, info) {
  return opening && info.active && !info.busy && info.expiresInMs > 0
    && info.generation === opening.generation && info.label === opening.label && info.screen === opening.screen;
}

async function send(target, body, { signal, fetchImpl = globalThis.fetch, keepalive = false } = {}) {
  const deadline = AbortSignal.timeout(3800);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (target.transport === 'bridge') {
    const { sendCardBridgeRequest } = await import('./cardBridge.js');
    return sendCardBridgeRequest('controller', body, { host: target.host, timeoutMs: 3800, retryOnTimeout: false });
  }
  const response = await fetchImpl(cardHostToUrl(target.host) + '/api/controller', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    ...(keepalive && { keepalive: true }),
    signal: requestSignal, cache: 'no-store', redirect: 'error', credentials: 'omit', targetAddressSpace: 'local',
  });
  const reply = await response.json();
  return response.ok && !response.redirected ? reply : { ...reply, ok: false };
}

function writeHeld(id, includeOwn = false) {
  if (!globalThis.window) return false;
  const leases = getCardWriteLeaseRegistry();
  return !!leases.readOwner(id) || (includeOwn && leases.holds(id));
}

export function createCardController({
  now = Date.now, storage = browserStorage(), request: post = send, schedule = true,
  tabId = nonce(), controllerId = nonce(), locks = globalThis.navigator?.locks, blocked = writeHeld,
  events = globalThis.window,
} = {}) {
  const entries = new Map();
  // Plain observations never pair a card or give a transport permission to
  // send. They are kept apart from the verified command targets above.
  const seen = new Map();
  // A failed lookup is not a sighting. Hold only bounded diagnostics until
  // that exact ID supplies a valid status through the ordinary checks.
  const awaitingFirst = new Map();
  let revision = 0;
  let retired = false;
  let selected = '';
  let selectionVersion = 0;
  let lastSelected = '';
  const listeners = new Set();
  let patternRequest;
  const fallback = 'Studio';
  const suffix = ' · ' + tabId.slice(-4).toUpperCase();
  const labelBytes = 48 - new TextEncoder().encode(suffix).length;
  let ownLabel = fallback;
  try { ownLabel = short(storage?.getItem(LABEL), labelBytes) || fallback; } catch { /* Use the short window name. */ }
  const get = id => entries.get(id)?.snapshot || EMPTY;
  // Public status carries a display caption only. Some legacy pattern and
  // strip labels fall back to identifiers. Do not publish those or metadata.
  function caption(text) {
    if (typeof text !== 'string' || text.includes(controllerId)
      || /@|:\/\/|[\w-]+[=]|[\\/]|\b(?:password|passphrase|token|bearer|authorization|ssid|secret)\b/i.test(text)
      || /\b(?:\d{1,3}\.){3}\d+\b|\b(?:[\da-f]{2}:){5}[\da-f]{2}\b|\b[\da-f]{12,}\b/i.test(text)
      || /\b(?:lw|strip|swatch|project|look|layer|column|group)[-_:][\w-]+|\b[\w-]{28,}\b/i.test(text)) return '';
    return short(text, 96);
  }
  const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  let broadcast;
  if (events && schedule) {
    try { broadcast = new events.BroadcastChannel('lw-card-controllers-v1'); } catch { /* Storage events still cover local tabs. */ }
  }
  function notify() {
    revision++;
    for (const listener of listeners) listener();
  }
  function publish(entry, patch) {
    const old = entry.snapshot;
    if (Object.keys(patch).every(key => old[key] === patch[key])) return;
    entry.snapshot = Object.freeze({ ...old, ...patch });
    notify();
  }
  function stop(entry, reason, message = '') {
    // Losing a member of an open room parks it just like Release. Keep
    // only the option to ask again, never the grant or the last look.
    const rejoinable = reason === 'release' || (reason === 'lost' && entry.snapshot.state === 'owned'
      && entry.groupSignal?.aborted === false && !entry.snapshot.busy && !entry.testing
      && !entry.activation && !entry.commands && !entry.expected && !(entry.interruptedUntil > now()));
    clearTimeout(entry.timer);
    entry.activation = null;
    entry.layoutCommit = null;
    entry.freeAtClaim = null;
    entry.expected = null;
    entry.interruptedUntil = 0;
    entry.flight = null;
    entry.token = null;
    entry.expires = 0;
    entry.expiresAway = 0;
    entry.deferredExpiry = 0;
    entry.testing = false;
    entry.groupSignal = null;
    entry.groupDispatches = null;
    entry.parked = true;
    publish(entry, { state: 'view', reason, rejoinable, generation: entry.snapshot.generation + 1,
      label: '', screen: '', source: '', busy: false, message });
  }
  function localRecord(target) {
    try {
      const saved = JSON.parse(storage?.getItem(PREFIX + target.id) || 'null');
      return saved?.id === target.id && saved.bootId === target.bootId
        && Number.isSafeInteger(saved.generation) && saved.generation >= 0 ? saved : null;
    } catch { return null; }
  }
  // A receipt in another window can invalidate our last read, never grant
  // control or supply card state. Reject the old key immediately. Once the
  // writer sees the new config or commits the backup, wait for our own
  // live read of that exact key, including the final layout head.
  function noteLocalSave(entry, target, change) {
    if (!target.localOnly) return;
    try {
      storage.setItem(SAVED + target.id, JSON.stringify({ owner: tabId, bootId: target.bootId,
        generation: entry.wire.generation, ...change }));
    } catch { /* The ordinary card check still applies. */ }
  }
  function needsLocalRead(target, holder) {
    if (!holder || holder.owner === tabId) return false;
    try {
      const hint = JSON.parse(storage?.getItem(SAVED + target.id) || 'null');
      return hint?.owner === holder.owner && hint.bootId === target.bootId && hint.generation === holder.generation
        && (hint.required ? hint.required !== target.key : hint.replaced === target.key);
    } catch { return false; }
  }
  function readLocal(target) {
    const saved = localRecord(target);
    if (!saved?.owner || !(saved.expiresAt > now() && saved.expiresAt <= now() + TTL)) return null;
    try {
      const marker = JSON.parse(storage?.getItem(RETIRED + target.id) || 'null');
      const end = marker?.afterConfig || marker;
      if (end?.owner === saved.owner && end.bootId === saved.bootId && end.generation === saved.generation) {
        if (!marker.afterConfig) return null;
        // A save can finish before the next status poll. Only that exact
        // installed config on the same healthy boot settles the old grant.
        if (!saved.busy && Array.isArray(end.keys) && end.keys.includes(target.key)
          && (target.confirmedConfig ?? confirmedConfig(target))) return null;
      }
    } catch { /* Keep the ordinary expiry if the marker is unavailable. */ }
    return saved;
  }
  function plan(entry) {
    clearTimeout(entry.timer);
    if (retired || !schedule || !entry.expires) return;
    const delay = Math.max(0, entry.expires - now());
    entry.timer = setTimeout(() => {
      if (entry.snapshot.state === 'owned') void renew(entry.target.id);
      else if (entry.target.localOnly) syncLocal(entry);
      else if (entry.expires <= now()) {
        // Only a real card can say a remote lease has expired.
        publish(entry, { message: 'Check the card again to see who has control.' });
      }
    }, entry.snapshot.state === 'owned' ? Math.min(PERIOD, delay) : delay + 1);
    entry.timer?.unref?.();
  }
  function report(entry, info, fromCard = false) {
    if (entry.restarting || !wireInfo(info)) return;
    if (entry.wire && later(entry.wire.generation, info.generation)) return;
    const owned = entry.snapshot.state === 'owned';
    const mine = owned && info.active && info.expiresInMs > 0 && info.generation === entry.wire?.generation
      && (!entry.target.localOnly || info.owner === tabId) && entry.expires > now();
    entry.wire = info;
    if (mine) {
      publish(entry, { busy: info.busy || entry.testing });
      return;
    }
    if (owned) stop(entry, 'lost', MESSAGES['controller-changed']);
    const state = info.busy ? 'busy' : entry.draft || (entry.parked && entry.snapshot.reason === 'view') ? 'view'
      : info.active ? 'other' : entry.parked ? 'view' : 'free';
    if (entry.flight && entry.expectedGeneration !== info.generation) {
      if (fromCard && matchesOpening(entry.token?.opening, info)) {
        entry.token.reportedUntil = Math.min(entry.token.reportedUntil ?? Infinity, now() + info.expiresInMs);
      } else {
        entry.token = null;
        entry.flight = null;
      }
    }
    entry.expires = info.active && info.expiresInMs > 0 ? now() + Math.min(TTL, info.expiresInMs) : 0;
    publish(entry, { state: entry.flight ? 'checking' : state, label: info.active ? short(info.label) : '',
      ...(state === 'free' ? { message: '' } : {}),
      screen: info.active ? short(info.screen) : '', busy: info.busy,
      source: info.active ? caption(info.source) : '', localOnly: entry.target.localOnly, recheck: !!info.recheck });
    plan(entry);
  }
  function syncLocal(entry) {
    const saved = readLocal(entry.target);
    const previous = !saved && localRecord(entry.target);
    // A delayed timer can also expire an open room. Only our exact idle
    // record may return to free. Observation itself never claims the card.
    const idle = entry.groupSignal?.aborted === false
      ? previous?.active && previous.expiresAt === entry.expires && !entry.snapshot.busy
        && !entry.activation && !entry.interruptedUntil
      : entry.expiresAway === entry.expires;
    if (entry.snapshot.state === 'owned' && idle && entry.expires <= now()
      && previous?.owner === tabId && previous.generation === entry.wire?.generation && previous.expiresAt <= now()
      && !previous.busy && !entry.testing && !entry.flight && !entry.expected
      && !blocked(entry.target.id, true)) {
      if (!entry.commands) {
        stop(entry, 'lost');
        entry.parked = false;
      } else if (entry.commands === 1 && entry.groupClock?.signal === entry.groupSignal
        && entry.groupSignal?.aborted === false) {
        // The clock was still on the wire when this local grant expired.
        // Keep it parked. Only its own completion may offer an explicit rejoin.
        entry.groupClock.expired = { generation: previous.generation, expiresAt: previous.expiresAt };
      }
    }
    const info = saved ? { ...saved, active: true, expiresInMs: saved.expiresAt - now(), recheck: needsLocalRead(entry.target, saved) }
      : { generation: previous?.generation ?? entry.wire?.generation ?? 0, active: false, busy: false };
    report(entry, info);
  }
  function record(target, commandReply) {
    const wire = commandReply ?? target.status.controller;
    const prior = seen.get(target.id);
    if (prior?.bootId === target.bootId && wireInfo(wire) && prior.wire && later(prior.wire.generation, wire.generation)) return;
    const status = target.status;
    // Only the random portion of the firmware boot ID is useful for a
    // comparison after reopening. Never put its hardware suffix in the UI.
    const bootLabel = typeof target.bootId === 'string'
      ? /^boot-([0-9a-f]{8})-[0-9a-f]{12}$/i.exec(target.bootId)?.[1].toUpperCase() : undefined;
    const build = status.buildNumber ?? status.firmwareBuild;
    const at = now();
    const samples = prior?.samples || awaitingFirst.get(target.id) || createCardStatusSamples();
    awaitingFirst.delete(target.id);
    if (!commandReply) samples.record(status, at);
    seen.set(target.id, { id: target.id, key: target.key, host: target.host, bootId: target.bootId, localOnly: target.localOnly,
      samples,
      bootLabel, buildNumber: Number.isSafeInteger(build) && build > 0 ? build : undefined,
      confirmedConfig: target.localOnly && confirmedConfig(target),
      at, revision: Number.isSafeInteger(status.projectRevision) ? status.projectRevision : null,
      project: (status.projectId || status.piece?.id) && !status.provisionalSetup && status.knownGoodProject !== false
        ? caption(status.projectName || status.piece?.name) : '',
      name: short(cardNameFromStatus(status) || prior?.name),
      wire: !target.localOnly && wireInfo(wire) ? wire : null,
      transport: target.transport === 'bridge' ? 'Card page' : 'Wi-Fi' });
    notify();
  }
  function noteConnection(link) {
    const row = seen.get(link?.card?.id);
    if (row && row.host === link.host && row.samples.connection(link)) notify();
  }
  function sight(piece) {
    const prior = seen.get(piece?.cardId);
    if (piece?.reachable !== true) {
      if (!prior && piece?.lookupAttempted === true && piece.reachable === false && ID.test(piece.cardId)) {
        const samples = awaitingFirst.get(piece.cardId) || createCardStatusSamples();
        samples.missed(piece);
        awaitingFirst.set(piece.cardId, samples);
        if (awaitingFirst.size > 64) awaitingFirst.delete(awaitingFirst.keys().next().value);
      }
      if (prior && (prior.samples.missed(piece) || !prior.missed)) {
        prior.missed = true;
        notify();
      }
      return;
    }
    const target = targetOf({ host: piece.host, cardId: piece.cardId, readiness: piece });
    if (target) record(target);
  }
  // A room scan can find the parked card by its local name instead of its IP.
  // Pin that exact sighting across the extra status read. Discovery alone
  // neither moves the controller nor grants control.
  function watchRejoinRoute(link) {
    const target = targetOf(link);
    const entry = target && entries.get(target.id);
    const item = target && seen.get(target.id);
    if (!entry || !item || item.host !== target.host || item.key !== target.key
      || item.localOnly !== target.localOnly || entry.target.localOnly !== target.localOnly
      || entry.target.key !== target.key || entry.target.transport !== 'direct' || target.transport !== 'direct'
      || !supportsExactCardWrites(entry.target.status) || !supportsExactCardWrites(target.status)) return null;
    const parked = entry.target;
    return () => !retired && entries.get(target.id) === entry && entry.target === parked
      && entry.parked && entry.snapshot.rejoinable && seen.get(target.id) === item
      && !item.missed && now() - item.at <= SIGHTING_MS;
  }
  function rows() {
    return Array.from(seen.values(), item => {
      const entry = entries.get(item.id);
      const same = entry && entry.target.key === item.key && entry.target.localOnly === item.localOnly;
      const local = item.localOnly && readLocal(item);
      const wire = item.localOnly ? local : item.wire;
      const own = same && valid(entry.target, entry) && wire?.active === true && wire.generation === entry.wire.generation;
      const ageMs = Math.max(0, now() - item.at);
      const stale = !!item.missed || ageMs > SIGHTING_MS || (!item.localOnly && (!wire
        || (wire.active && !wire.busy && ageMs >= wire.expiresInMs)));
      const useEntry = same && (own || !wire || wire.generation === entry.wire?.generation);
      const owner = useEntry ? entry.snapshot : wire?.active ? wire : {};
      const busy = !!(owner.busy || wire?.busy || blocked(item.id, true));
      // The room may offer a claim for this exact idle generation, never Take.
      const rejoin = same && entry.parked && entry.snapshot.rejoinable && !wire?.active && !own;
      const wireGeneration = rejoin && (item.localOnly ? localRecord(entry.target) : wire)?.generation;
      return { id: item.id, name: item.name, revision: item.revision, project: item.project,
        bootLabel: item.bootLabel, buildNumber: item.buildNumber,
        readings: item.samples.summary(),
        transport: item.transport, localOnly: item.localOnly, ageMs, stale, busy,
        ...(Number.isSafeInteger(wireGeneration) && { rejoin: { id: item.id, generation: entry.snapshot.generation, wireGeneration } }),
        label: short(owner.label), source: caption(owner.source), screen: short(owner.screen),
        owned: !!own, generation: own ? entry.snapshot.generation : null };
    });
  }
  function observe(link) {
    if (retired) return;
    const target = targetOf(link);
    if (!target) return;
    let entry = entries.get(target.id);
    if (entry?.restarting && entry.target.bootId === target.bootId) return;
    if (entry?.layoutCommit?.observe(link, target)) return;
    // Existing control can follow a new address. A pending grant belongs
    // only to the route checked for this press.
    if (entry?.flight && (entry.token?.rejoin || entry.token?.opening)
      && (entry.target.host !== target.host || entry.target.transport !== target.transport)) {
      stop(entry, entry.token.rejoin ? 'release' : 'lost', MESSAGES['controller-changed']);
    }
    if (entry && !entry.target.localOnly && target.localOnly && entry.target.bootId === target.bootId) {
      if (entry.token) stop(entry, 'lost');
      publish(entry, { state: 'busy', busy: true, message: MESSAGES['controller-unconfirmed'] });
      return;
    }
    // The same controller may install a different project or advance the
    // offline copy. Keep its grant only after the exact accepted result is
    // independently reported. Older requests remain bound to the old key.
    let heartbeatDue = false;
    if (entry?.expected?.keys.has(target.key) && entry.expected.until > now()
      && valid(entry.target, entry) && entry.target.localOnly === target.localOnly) {
      noteLocalSave(entry, target, { required: target.key });
      if (entry.target.status.projectId !== target.status.projectId) publish(entry, { source: '' });
      heartbeatDue = entry.expected.due;
      entry.expected = null;
      entry.target = target;
    }
    if (!entry || entry.target.key !== target.key || entry.target.localOnly !== target.localOnly) {
      // The explicit draft choice belongs to the card in this window.
      // No old grant, pending action or playback follows a new installation.
      const draft = entry?.draft === true;
      if (entry) stop(entry, 'lost');
      const generation = entry?.snapshot.generation || 0;
      entry = { target, snapshot: Object.freeze({ ...EMPTY, generation, localOnly: target.localOnly, reason: draft ? 'view' : '' }),
        expires: 0, wire: null, testing: false, draft, parked: draft };
      entries.set(target.id, entry);
    }
    entry.target = target;
    if (entry.observed !== target.status) {
      entry.freeAtClaim = null;
      entry.observed = target.status;
      record(target);
    }
    if (target.localOnly) syncLocal(entry);
    else if (target.status.capabilities.controllerLease === 1 && wireInfo(target.status.controller)) {
      report(entry, target.status.controller, target.status.ok !== false);
      if (heartbeatDue && target.status.ok !== false && target.status.controller === entry.wire
        && valid(target, entry)) void renew(target.id);
      // A lost reply is not proof of a restart. Only a fresh report of
      // that same live grant can resume its deferred heartbeat.
      if (entry.activation?.unknownAt && entry.activation.unknownAt !== target.status
        && target.status.ok !== false && target.status.controller.active
        && target.status.controller.generation === entry.wire?.generation && valid(target, entry)) resumeActivation(entry);
    }
    else {
      if (entry.snapshot.state === 'owned' || (entry.flight && entry.token?.opening)) stop(entry, 'lost');
      publish(entry, { state: 'busy', busy: true, message: MESSAGES['controller-unconfirmed'] });
    }
  }
  function accepted(link, generation, path, body, receipt) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!valid(target, entry) || generation !== entry.snapshot.generation) return;
    const confirmed = receipt?.ok === true && (receipt.cardId === undefined || receipt.cardId === target.id)
      && (receipt.bootId === undefined || receipt.bootId === target.bootId);
    if (path === '/api/reboot') {
      if (!confirmed) return;
      // The card acknowledged this restart. Never release or renew on the
      // departing boot, even if a delayed status shows the new config on it.
      entry.restarting = true;
      const row = seen.get(target.id);
      if (row?.bootId === target.bootId) row.missed = true;
      stop(entry, 'restart', 'The card is restarting. Wait for it to reconnect.');
      return;
    }
    const readiness = { ...target.status };
    let config, until = now() + 30000;
    if (path === '/api/config' && body?.piece?.id && body.projectFingerprint && Number.isInteger(body.projectRevision)) {
      config = { projectId: body.piece.id, projectRevision: body.projectRevision, projectFingerprint: body.projectFingerprint };
      Object.assign(readiness, config);
      // The card can restart by itself before the reboot request answers.
      // Defer heartbeats on this grant until it expires or the boot changes.
      // A direct save can still request its reboot on the original route.
      if (!target.localOnly && (!entry.activation || entry.activation.configPending) && confirmed && receipt.state !== 'staged'
        && receipt.requiresConfirmation !== true && (receipt.requiresReboot === true || receipt.rebooting === true)) {
        entry.activation = { rebootFrom: receipt.rebooting === true ? null : target };
      }
    } else if (path === '/api/projects/commit' && /^[a-f0-9]{64}$/.test(body?.contentHash)) {
      const pending = entry.expected;
      if (pending?.config) {
        // The offline copy can finish between polls. Join the two receipts
        // only through the exact intermediate key the config could produce.
        // The next status must still prove the whole result on this grant.
        if (pending.until <= now() || body.cardId !== target.id || body.bootId !== target.bootId
          || !Number.isSafeInteger(body.operationGeneration) || body.operationGeneration !== link.operationGeneration
          || body.operationGeneration !== pending.operationGeneration || body.projectId !== pending.config.projectId
          || !body.expectedHead || receipt?.ok !== true || receipt.head !== body.contentHash
          || (receipt.projectHead !== undefined && receipt.projectHead !== receipt.head)
          || receipt.capabilityHeadAdvanced !== true) return;
        Object.assign(readiness, pending.config, { projectHead: body.expectedHead });
        if (!pending.keys.has(targetOf({ ...link, readiness })?.key)) return;
        until = pending.until;
      } else if (body.expectedHead !== target.head) return;
      readiness.projectHead = body.contentHash;
    } else return;
    const keys = new Set([targetOf({ ...link, readiness })?.key]);
    // Without an offline project, the firmware reports the exact installed
    // config fingerprint as the head. A real copy's head must not move here.
    if (path === '/api/config' && (!target.head || target.head === target.status.projectFingerprint)) {
      keys.add(targetOf({ ...link, readiness: { ...readiness, projectHead: body.projectFingerprint } })?.key);
    }
    keys.delete(target.key);
    if (keys.size) {
      entry.expected = { keys, until, config, layout: path === '/api/projects/commit', operationGeneration: link.operationGeneration };
      noteLocalSave(entry, target, config ? { replaced: target.key } : { required: [...keys][0] });
    }
  }
  function select(link) {
    const next = targetOf(link)?.id || '';
    if (next !== selected) {
      selectionVersion++;
      const previous = entries.get(selected);
      if (previous?.flight && previous.snapshot.state === 'checking' && !previous.group) stop(previous, 'lost');
      if (previous) previous.lastUse = -Infinity;
      selected = next;
    }
    if (next) {
      // A switch passes through null. A disconnect alone is not a switch.
      const prior = entries.get(lastSelected);
      if (lastSelected !== next && prior?.target.localOnly && prior.snapshot.state === 'owned'
        && prior.expires > now()) {
        prior.expiresAway = prior.expires;
        // A trailing stream Stop can request headers after select(null).
        // It closes the old editor, so it must not buy another heartbeat.
        if (idleAway(prior) && ['tap', 'take'].includes(prior.snapshot.reason)) prior.lastUse = -Infinity;
      }
      lastSelected = next;
      observe(link);
      const active = entries.get(next);
      if (active && active.deferredExpiry !== active.expires) active.expiresAway = 0;
    }
  }
  function received(event) {
    if (retired) return;
    if (event.data?.kind === 'pattern-ask') {
      if (event.data.owner === tabId) void yieldPattern(event.data);
      return;
    }
    if (event.data?.kind === 'pattern-answer') {
      if (patternRequest?.nonce === event.data.nonce) patternRequest.finish(event.data);
      return;
    }
    const id = event?.data?.id || (event?.key?.startsWith(PREFIX) ? event.key.slice(PREFIX.length)
      : event?.key?.startsWith(SAVED) ? event.key.slice(SAVED.length)
      : event?.key?.startsWith(RETIRED) ? event.key.slice(RETIRED.length) : '');
    const entry = entries.get(id);
    if (!entry) return;
    if (entry.target.localOnly) syncLocal(entry);
    else if (event.data?.bootId === entry.target.bootId && wireInfo(event.data?.info)) {
      report(entry, event.data.info);
      const item = seen.get(id);
      // A newer announcement retires an old label but is not a LAN check.
      if (item?.key === entry.target.key && entry.wire === event.data.info) {
        item.wire = entry.wire;
        notify();
      }
    }
  }
  // Hide is a document boundary. A focus change, changing the selected
  // piece or closing a panel is not. Capture before the write lease closes.
  function pageHide() {
    if (retired) return;
    retired = true;
    patternRequest?.finish();
    for (const entry of entries.values()) {
      const { target, wire, snapshot } = entry;
      const pending = entry.expected?.until > now() ? entry.expected : null;
      // A local heartbeat can be waiting for the browser lock at reload.
      // It sends nothing, and stop() invalidates its callback before it can
      // renew. Other operations and firmware renewals still need their reply.
      const localRenewal = target.localOnly && entry.action === 'renew';
      if (snapshot.state === 'owned' && !snapshot.busy && !entry.testing && (!entry.flight || localRenewal) && !entry.activation
        && !entry.commands && !(entry.interruptedUntil > now()) && !blocked(target.id, true) && entry.expires > now()
        && !wire?.busy && wire?.active && (!pending || (target.localOnly && pending.config))) {
        if (target.localOnly) {
          const owner = readLocal(target);
          if (owner?.owner === tabId && owner.generation === wire.generation && !owner.busy) {
            // Never replace the shared owner record without a lock. A newer
            // generation ignores this marker. At most one marker per card.
            const end = { owner: tabId, bootId: target.bootId, generation: wire.generation };
            // Older windows must not mistake a conditional retirement for
            // an unconditional one. Store no project body or credential.
            const marker = pending ? { afterConfig: { ...end, keys: [...pending.keys] } } : end;
            try { storage.setItem(RETIRED + target.id, JSON.stringify(marker)); }
            catch { /* The old lease expires normally. */ }
          }
        } else if (target.transport === 'direct') {
          // The browser can discard a keepalive. Never retry, bridge or
          // transfer the credential to the next document.
          void post(target, { action: 'release', cardId: target.id, bootId: target.bootId,
            controllerId, expectedGeneration: wire.generation, expectedProjectHead: target.head,
            label: snapshot.label, screen: snapshot.screen,
          }, { fetchImpl: entry.fetchImpl, keepalive: true }).catch(() => {});
        }
      }
      stop(entry, 'view');
    }
  }
  function pageShow() {
    if (!retired) return;
    controllerId = nonce();
    retired = false;
    for (const entry of entries.values()) if (entry.target.localOnly) syncLocal(entry);
  }
  events?.addEventListener?.('pagehide', pageHide, true);
  events?.addEventListener?.('pageshow', pageShow);
  events?.addEventListener?.('storage', received);
  if (broadcast) broadcast.onmessage = received;
  function valid(target, entry) {
    if (retired || !entry || !target || entry.target.key !== target.key || entry.target.localOnly !== target.localOnly
      || entry.snapshot.state !== 'owned' || entry.expires <= now()) return false;
    if (!target.localOnly) return true;
    const record = readLocal(target);
    return record?.owner === tabId && record.generation === entry.wire.generation;
  }
  function allowedDuringRestart(target, entry, route) {
    const before = entry.activation?.rebootFrom;
    return !entry.activation || (route === '/api/reboot' && before?.key === target.key
      && before.host === target.host && before.transport === target.transport
      && entry.target.host === target.host && entry.target.transport === target.transport);
  }
  function canControl(link, route) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    return valid(target, entry) && allowedDuringRestart(target, entry, route);
  }
  function idleAway(entry) {
    return !retired && selected !== entry.target.id && !entry.flight && !entry.commands && !entry.testing
      && !entry.snapshot.busy && !entry.activation && !entry.layoutCommit && !entry.expected
      && !entry.interruptedUntil && !entry.restarting && !blocked(entry.target.id, true)
      && entry.groupSignal?.aborted !== false && !entry.groupDispatches?.size;
  }
  // A tab press can straddle the idle expiry of this window's old local
  // grant on the other card. Only the read may finish. The expired grant
  // is still gone and a later edit must request its own control.
  function watchTabDestination(answer) {
    const { cardId: id, host } = answer;
    const generation = get(id).generation;
    const entry = entries.get(id);
    const target = entry?.target;
    const opening = currentCardSwitch();
    const tab = targetOf({ cardId: id, host, readiness: answer });
    const expires = opening?.cardId === id && target?.localOnly && target.transport === 'direct'
      && tab?.localOnly && tab.key === target.key && tab.host === target.host && entry.snapshot.state === 'owned'
      && ['tap', 'take'].includes(entry.snapshot.reason) && entry.expiresAway === entry.expires && idleAway(entry) && entry.expires;
    const wire = entry?.wire?.generation;
    const unchanged = () => {
      const record = localRecord(target);
      return record?.owner === tabId && record.active === true && !record.busy && record.generation === wire && record.expiresAt === expires;
    };
    const away = Boolean(expires && unchanged());
    return () => get(id).generation === generation || (away && opening === currentCardSwitch() && entries.get(id) === entry
      && entry.target === target && entry.snapshot.generation === generation + 1 && entry.snapshot.state === 'free'
      && entry.snapshot.reason === 'lost' && expires <= now() && idleAway(entry) && unchanged());
  }
  // A 3500 card can name a rival or refuse our binding even when a child
  // window copied both labels. Retire only the matching browser editor
  // grant so changing screens cannot take playback back automatically.
  function watchEditorStream({ cardId, bootId, host }) {
    const entry = entries.get(cardId);
    const target = entry?.target;
    if (!target?.localOnly || selected !== cardId || target.transport !== 'direct' || target.bootId !== bootId
      || target.host !== normalizeCardHost(host) || !valid(target, entry)) return null;
    const visit = selectionVersion;
    const generation = entry.snapshot.generation;
    return owner => {
      const namedRival = owner?.otherWindow && owner.streamWindow;
      if ((!namedRival && owner?.bindingChanged !== true) || owner.cardId !== cardId || owner.bootId !== bootId
        || selected !== cardId || visit !== selectionVersion || entries.get(cardId) !== entry
        || target.host !== entry.target.host || target.transport !== entry.target.transport
        || generation !== entry.snapshot.generation || !valid(target, entry)
        || !['tap', 'take'].includes(entry.snapshot.reason) || entry.snapshot.busy || entry.testing
        || entry.activation || entry.layoutCommit || entry.commands || entry.expected?.until > now() || entry.restarting
        || entry.groupSignal?.aborted === false || entry.groupDispatches?.size || entry.interruptedUntil > now()
        || (entry.flight && entry.action !== 'renew') || blocked(cardId, true)) return;
      // As on pagehide, retire only this exact record. A different tab's
      // newer grant is never overwritten, even if the browser lock is busy.
      try {
        storage.setItem(RETIRED + cardId, JSON.stringify({ owner: tabId, bootId, generation: entry.wire.generation }));
      } catch { /* The original grant will expire. */ }
      stop(entry, 'lost', namedRival ? 'Another Studio window took the lights. Take control to play here.'
        : 'The card is using a different preview. Take control to play here.');
      // This tab gets no storage event for its own retirement. Observe it now
      // so the next Take compares against that loss, still rejecting a new owner.
      if (!readLocal(entry.target)) syncLocal(entry);
    };
  }
  function resumeActivation(entry) {
    const due = entry.activation.due;
    entry.activation = null;
    if (due) void renew(entry.target.id);
  }
  // The card can publish the new offline head while its commit reply is
  // still travelling. This poll alone cannot confirm a save. Fence both
  // bindings until the exact commit reply and this same observation agree.
  // The first copy has an explicit empty head. targetOf also normalizes
  // missing heads to '', so require the actual reported value here.
  function holdLayoutCommit(link, generation, body, signal) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (entry?.layoutCommit || (entry?.flight && !target.localOnly)) throw failed('controller-busy');
    if (!valid(target, entry) || entry.expected || entry.activation || entry.testing || entry.snapshot.busy || selected !== target.id
      || !confirmedConfig(target) || link.validatedBootId !== target.bootId || !supportsExactCardWrites(target.status)
      || typeof target.status.projectHead !== 'string' || !target.status.projectFingerprint
      || !Number.isSafeInteger(target.status.projectRevision) || !body?.projectId || body.projectId !== target.status.projectId
      || body.cardId !== target.id || body.bootId !== target.bootId || body.expectedHead !== target.head
      || !Number.isSafeInteger(body.operationGeneration) || body.operationGeneration < 1 || body.operationGeneration !== link.operationGeneration
      || !/^[a-f0-9]{64}$/.test(body.contentHash) || body.contentHash === target.head) return null;
    const next = targetOf({ ...link, readiness: { ...target.status, projectHead: body.contentHash } });
    const visit = selectionVersion;
    const finish = holdCommand(link, generation);
    const matches = (current, observed, key) => observed?.key === key && observed.localOnly === target.localOnly
      && typeof observed.status.projectHead === 'string'
      && observed.host === target.host && observed.transport === target.transport && current.state === link.state
      && current.validatedBootId === target.bootId && supportsExactCardWrites(observed.status)
      && current.operationGeneration === link.operationGeneration && current.disconnectGeneration === link.disconnectGeneration
      && observed.status.firmwareVersion === target.status.firmwareVersion && observed.status.buildNumber === target.status.buildNumber
      && confirmedConfig(observed) && !signal?.aborted && visit === selectionVersion && !entry.expected
      && valid(target, entry) && entry.snapshot.generation === generation && !entry.testing && !entry.snapshot.busy
      && (!entry.activation || entry.activation === pending)
      && (target.localOnly || (wireInfo(observed.status.controller) && !observed.status.controller.busy
        && (observed.status.controller.active
          ? observed.status.controller.generation === entry.wire.generation
          : observed.status === target.status && observed.status === entry.freeAtClaim
            && later(entry.wire.generation, observed.status.controller.generation))));
    const pending = entry.layoutCommit = {
      observe(current, observed) {
        if (matches(current, observed, next.key)) {
          entry.activation = pending;
          return true;
        }
        if (observed.key === target.key && (entry.activation === pending || !matches(current, observed, target.key))) stop(entry, 'lost');
        return false;
      },
    };
    return (receipt, current) => {
      finish();
      if (entry.layoutCommit !== pending) return;
      entry.layoutCommit = null;
      // A fresh link may already have arrived before React's observer runs.
      const live = targetOf(current);
      const advanced = entry.activation === pending || live?.key === next.key;
      if (entry.activation === pending) entry.activation = null;
      if (receipt?.ok !== true || receipt.head !== body.contentHash || receipt.capabilityHeadAdvanced !== true
        || (receipt.projectHead !== undefined && receipt.projectHead !== receipt.head)
        || ['cardId', 'bootId', 'operationGeneration', 'ownerSessionId', 'projectId'].some(key => receipt[key] !== undefined && receipt[key] !== body[key])
        || !matches(current, live, advanced ? next.key : target.key)) {
        stop(entry, 'lost');
        return;
      }
      accepted(link, generation, '/api/projects/commit', body, receipt);
      if (entry.expected && pending.due) entry.expected.due = true;
      if (advanced) observe(current);
    };
  }
  // The candidate restarts the board. A heartbeat during the POST may
  // already reach the new boot, before the old one has replied to Studio.
  function holdActivation(link, generation, body) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (entry?.activation || entry?.flight) throw failed('controller-busy');
    const payload = typeof body === 'string' ? JSON.parse(body) : body;
    const activationId = payload?.activationId;
    const finish = holdCommand(link, generation);
    const activation = entry.activation = {};
    return outcome => {
      finish();
      if (entry.activation !== activation || generation !== entry.snapshot.generation) return;
      if (outcome?.ok === true && outcome.rebooting === true && outcome.state === 'testing'
        && activationId && outcome.activationId === activationId
        && (outcome.cardId === undefined || outcome.cardId === target.id)
        && (outcome.bootId === undefined || outcome.bootId === target.bootId)) {
        entry.activation = null;
        accepted(link, generation, '/api/reboot', {}, outcome);
      } else if (['not-sent', 'rejected'].includes(outcome?.delivery) || outcome?.reason === 'card-rejected'
        || (outcome?.status >= 400 && outcome.status < 500) || (outcome?.ok === false && !outcome.status)) {
        resumeActivation(entry);
      } else activation.unknownAt = entry.target.status;
    };
  }
  // A group command is shorter than an installation, but a pagehide can
  // still land between sending it and receiving its acknowledgement.
  function holdCommand(link, generation, { config = false, groupClock = false } = {}) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!valid(target, entry) || generation !== entry.snapshot.generation
      || (entry.flight && entry.action === 'release')) throw failed('controller-changed');
    const setup = config && firstSetup(target);
    if (entry.activation || (setup && entry.flight)) throw failed('controller-busy');
    // Patterns can save without the installer wrapper. The same-tab write
    // lease is re-entrant and keeps other windows from taking a live save.
    const lease = config && globalThis.window
      ? getCardWriteLeaseRegistry().acquire({ cardId: target.id, operation: 'install-project' }) : null;
    if (lease && !lease.ok) throw failed('controller-busy');
    // A first output setup can restart the card before the POST returns.
    // An ordinary installed project's live save keeps its heartbeat.
    const pending = setup && (entry.activation = { configPending: true });
    const clock = groupClock && !config && target.localOnly && Number(target.status.capabilities?.sharedClock) >= 1
      && !entry.commands && entry.groupSignal?.aborted === false
      ? (entry.groupClock = { signal: entry.groupSignal }) : null;
    entry.commands = (entry.commands || 0) + 1;
    return (interrupted = false, outcome) => {
      lease?.release();
      entry.commands -= 1;
      if (clock && entry.groupClock === clock) {
        entry.groupClock = null;
        const last = clock.expired && localRecord(target);
        if (last?.active && !last.busy && last.owner === tabId && last.generation === clock.expired.generation
          && last.expiresAt === clock.expired.expiresAt && last.expiresAt <= now()
          && !interrupted && !retired && !clock.signal.aborted && entries.get(target.id) === entry
          && entry.target.key === target.key && entry.target.host === target.host && entry.target.transport === target.transport
          && entry.snapshot.reason === 'lost' && entry.snapshot.generation === generation + 1
          && !entry.commands && !entry.flight && !entry.snapshot.busy && !blocked(target.id, true)) {
          publish(entry, { rejoinable: true });
        }
      }
      // A dropped save may still be writing. Later renewals cannot extend
      // this hold or transfer it to another grant.
      if (interrupted && entry.snapshot.generation === generation) entry.interruptedUntil = entry.expires;
      if (pending && entry.activation === pending) {
        if (interrupted && outcome?.ok !== true) pending.unknownAt = entry.target.status;
        else resumeActivation(entry);
      }
    };
  }
  function headers(link, { layoutRead = false, route } = {}) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!valid(target, entry)) throw failed(entry?.snapshot.state === 'other' ? 'controller-held' : 'controller-required');
    if (!allowedDuringRestart(target, entry, route)) throw failed('controller-busy');
    // Opening a saved drawing checks the same grant as a write, but it
    // does not turn an idle return into an active edit.
    if (!target.localOnly || !layoutRead) {
      entry.lastUse = now();
      entry.expiresAway = 0;
    }
    if (target.localOnly) return {};
    return { 'X-Lightweaver-Controller': controllerId,
      'X-Lightweaver-Controller-Generation': String(entry.wire.generation),
      'X-Lightweaver-Card-Id': target.id, 'X-Lightweaver-Boot-Id': target.bootId };
  }
  function localChange(target, body, isCurrent, start, heldEditorLock) {
    const key = PREFIX + target.id;
    const change = () => {
      // The grant and its stored copy must expire together. Waiting for
      // the browser lock is part of this request's original deadline.
      const expiresAt = start + TTL;
      if (!isCurrent() || expiresAt <= now()) return denied('controller-changed');
      const old = readLocal(target);
      const wasMine = old?.owner === tabId;
      if (old?.busy && !wasMine) return denied('controller-busy');
      if (body.action === 'claim' && old) return denied('controller-held');
      if (body.action === 'take' && (!old || wasMine)) return denied('controller-changed');
      if (body.action === 'take' && (blocked(target.id, true) || currentCardSwitch())) return denied('controller-busy');
      if (body.action === 'take' && needsLocalRead(target, old)) return denied('binding-changed');
      if (['renew', 'release'].includes(body.action) && !wasMine) return denied('controller-changed');
      if (body.expectedGeneration !== (localRecord(target)?.generation || 0)) return denied('controller-changed');
      if (!storage) return denied('controller-storage');
      const release = body.action === 'release';
      const info = { id: target.id, bootId: target.bootId, active: !release, ...(!release && { owner: tabId }),
        generation: (body.expectedGeneration + (body.action === 'renew' ? 0 : 1)) >>> 0,
        busy: !!body.busy, label: body.label, screen: body.screen, source: body.source || '',
        expiresAt, expiresInMs: TTL };
      try {
        // Keep the sequence, never the holder or its private credential.
        // A brand-new window must not reuse a previous generation.
        if (release) storage.setItem(key, JSON.stringify({ id: target.id, bootId: target.bootId, generation: info.generation }));
        else storage.setItem(key, JSON.stringify(info));
        if (!release && readLocal(target)?.owner !== tabId) return denied('controller-storage');
        try {
          storage.removeItem?.(RETIRED + target.id);
          if (body.action !== 'renew') storage.removeItem?.(SAVED + target.id);
        } catch { /* Already obsolete. */ }
      } catch { return denied('controller-storage'); }
      return { ok: true, cardId: target.id, bootId: target.bootId, controller: info };
    };
    if (heldEditorLock) return change();
    return locks?.request ? locks.request(key, { ifAvailable: true }, lock => lock ? change() : denied('controller-busy')) : change();
  }
  // A ripple may have started on another member before this card sends
  // anything. Defer automatic yield only, never extend or renew the grant.
  function deferPatternHandoff(id, generation) {
    const entry = entries.get(id);
    if (!entry?.target.localOnly || entry.snapshot.generation !== generation || !valid(entry.target, entry)) return;
    const pending = entry.groupDispatches ||= new Set();
    const done = () => pending.delete(done);
    pending.add(done);
    return done;
  }
  // Only another window sharing this browser's exact local grant can
  // consent. Public labels and the card's stream metadata prove no such thing.
  function idlePattern(entry, target, until) {
    return !retired && broadcast && locks?.request && target?.localOnly && target.transport === 'direct'
      && selected === target.id && entries.get(target.id) === entry && entry.target.key === target.key
      && entry.target.host === target.host && entry.target.transport === target.transport
      && until > now() && until <= now() + PATTERN_WINDOW && !currentCardSwitch()
      && !entry.draft && !entry.restarting && !entry.testing && !entry.snapshot.busy && !entry.snapshot.recheck
      && !entry.activation && !entry.commands && !entry.layoutCommit && !entry.expected
      && !(entry.interruptedUntil > now()) && !blocked(target.id, true) && !entry.snapshot.rejoinable
      && !entry.groupDispatches?.size && entry.groupSignal?.aborted !== false && supportsExactCardWrites(entry.target.status)
      && !entry.target.status.controller && !entry.target.status.wifi?.networkBindingsPending
      && entry.target.status.playbackReady !== false && confirmedConfig(entry.target);
  }
  async function yieldPattern(ask) {
    const entry = entries.get(ask.id);
    const target = entry?.target;
    const visit = selectionVersion;
    const mayYield = () => idlePattern(entry, target, ask.until) && visit === selectionVersion
      && ask.binding === target.key && ask.host === target.host && !entry.flight
      && ['tap', 'take'].includes(entry.snapshot.reason) && entry.wire?.generation === ask.generation
      && valid(target, entry);
    let released;
    try {
      if (mayYield()) {
        // Check again inside the same lock used for takes and writes. The
        // message itself carries no authority and cannot overwrite a lease.
        const reply = await localChange(target, { action: 'release', expectedGeneration: ask.generation }, mayYield, now());
        if (reply.ok) {
          released = reply.controller.generation;
          if (entries.get(ask.id) === entry && entry.wire?.generation === ask.generation) {
            stop(entry, 'lost');
            syncLocal(entry);
          }
        }
      }
    } catch { /* Refuse if the browser cannot coordinate the two windows. */ }
    try { broadcast?.postMessage({ kind: 'pattern-answer', nonce: ask.nonce, released }); }
    catch { /* The requester has a short deadline. */ }
  }
  async function receivePattern(entry, target, link, choice) {
    const { event, projectId, installation, paired } = choice;
    const visit = selectionVersion, generation = entry.snapshot.generation;
    const until = now() + PATTERN_WINDOW;
    const current = () => idlePattern(entry, target, until) && visit === selectionVersion
      && entry.snapshot.generation === generation && !events.document?.hidden && events.document?.hasFocus?.()
      && choice.current?.() === true;
    if (!event?.isTrusted || event.type !== 'click' || !current() || entry.flight || entry.snapshot.state !== 'other'
      || (entry.parked && entry.snapshot.reason !== 'lost') || link.validatedBootId !== target.bootId
      || link.expectedCard?.id !== target.id || paired?.id !== target.id || paired.pickerSelectionId !== link.expectedCard.pickerSelectionId
      || link.missedPings || link.cardBlank || ['pending', 'recovering'].includes(link.activity)
      || !installation?.projectFingerprint || !cardHoldsDesign({ installation, projectId, readiness: target.status, cardId: target.id })) {
      return denied('controller-held');
    }
    const observed = entry.wire;
    const holder = readLocal(target);
    if (!holder || holder.busy || holder.owner === tabId || holder.owner !== observed?.owner
      || holder.generation !== observed.generation || needsLocalRead(target, holder)) return denied('controller-changed');
    const ask = { kind: 'pattern-ask', nonce: nonce(), owner: holder.owner, id: target.id,
      binding: target.key, host: target.host, generation: holder.generation, until };
    patternRequest?.finish();
    const answer = await new Promise(resolve => {
      const timer = setTimeout(() => finish(), PATTERN_WINDOW);
      const finish = reply => {
        clearTimeout(timer);
        if (patternRequest?.nonce === ask.nonce) patternRequest = null;
        resolve(reply);
      };
      patternRequest = { nonce: ask.nonce, finish };
      try { broadcast.postMessage(ask); } catch { finish(); }
    });
    // Require both an affirmative reply and the exact released generation.
    // A vanished owner, a natural expiry, or a later claim is never consent.
    if (!current() || entry.flight || answer?.released !== ((ask.generation + 1) >>> 0)) return denied('controller-held');
    syncLocal(entry);
    if (!current() || entry.wire?.active || entry.wire?.generation !== answer.released) return denied('controller-changed');
    return run(entry, 'claim', { screen: 'Patterns', editCurrent: current, patternHandoff: true });
  }
  async function change(entry, action, options, heldEditorLock) {
    const target = entry.target;
    const token = { rejoin: !!options.rejoin };
    const start = heldEditorLock?.start ?? now();
    const opening = action === 'claim' || action === 'take';
    // A layout commit can finish before the first poll after a claim. Only
    // the exact free report we claimed from can still predate our grant.
    const freeAtClaim = action === 'claim' && !target.localOnly && entry.wire === target.status.controller
      && !entry.wire.active && !entry.wire.busy ? target.status : null;
    const before = entry.snapshot;
    const body = { action, cardId: target.id, bootId: target.bootId, expectedProjectHead: target.head,
      controllerId, expectedGeneration: entry.wire.generation, label: ownLabel + suffix, screen: short(options.screen) || 'Studio',
      ...(action === 'renew' ? { busy: !!entry.testing, source: options.clearSource ? '' : caption(before.source) } : {}) };
    if (opening && !target.localOnly) token.opening = {
      generation: ((body.expectedGeneration + 1) >>> 0) || 1, label: body.label, screen: body.screen,
    };
    entry.token = token;
    entry.expectedGeneration = body.expectedGeneration;
    const current = () => entry.token === token && entries.get(target.id) === entry && !options.signal?.aborted;
    if (opening) publish(entry, { state: 'checking', message: '' });
    let reply;
    try {
      const canCommit = () => current() && (!options.editCurrent || options.editCurrent())
        && (!options.rejoin || (!blocked(target.id, true) && currentCardSwitch()?.cardId !== target.id));
      reply = await (target.localOnly ? localChange(target, body, canCommit, start, heldEditorLock) : post(target, body, options));
    } catch { reply = denied('controller-unconfirmed'); }
    if (options.patternHandoff && reply?.ok && (!current() || !options.editCurrent())) {
      // The tab can be hidden while the lock result is being delivered.
      // Retire only this unconsumed local grant. A later owner never loses it.
      try {
        await localChange(target, { action: 'release', expectedGeneration: reply.controller.generation },
          () => entry.token === token && !retired, now());
      } catch { /* Never adopt it. The local record expires even if storage closes. */ }
      reply = denied('controller-changed');
    }
    if (entry.token !== token) return denied('controller-changed');
    // A different selection can cancel an edit while Chrome grants the
    // lock. Leave the original, unextended lease alone in that case.
    if (!reply?.ok && options.editCurrent && !options.editCurrent() && valid(target, entry)) return denied('controller-changed');
    const info = reply?.controller;
    const exactReply = reply?.ok === true && reply.cardId === target.id && reply.bootId === target.bootId && wireInfo(info);
    const expires = exactReply && info.active
      ? Math.min(start + Math.min(TTL, info.expiresInMs), token.reportedUntil ?? Infinity) : 0;
    const validResponse = exactReply
      && (action === 'release' ? !info.active : info.active)
      && (action === 'renew' ? info.generation === body.expectedGeneration : later(info.generation, body.expectedGeneration))
      && (!token.opening || info.generation === token.opening.generation)
      && (token.reportedUntil == null || matchesOpening(token.opening, info))
      && (action === 'release' || expires > now());
    if (!current() || !validResponse) {
      const error = denied(reply?.reason || 'controller-unconfirmed');
      // The card can begin a job between showing Release and receiving
      // the click. A refusal does not end or extend our existing lease.
      if (current() && action === 'release' && reply?.reason === 'controller-busy'
        && reply.cardId === target.id && reply.bootId === target.bootId && wireInfo(info)
        && info.active && info.busy && info.expiresInMs > 0 && info.generation === body.expectedGeneration) {
        report(entry, info);
        return error;
      }
      stop(entry, options.rejoin ? 'release' : 'lost', error.message);
      // This reservation never commanded the lights. It isn't the user's
      // choice to work in a draft. A fresh free answer can offer it again.
      if (opening && options.group && !options.rejoin && !reply?.ok) entry.parked = false;
      if (wireInfo(info) && !reply?.ok && (!options.rejoin
        || (reply.cardId === target.id && reply.bootId === target.bootId))) {
        if (options.rejoin && !target.localOnly) record(target, info);
        report(entry, info);
      }
      if (target.localOnly) syncLocal(entry);
      return error;
    }
    entry.wire = info;
    if (!target.localOnly && target.key === entry.target.key) record(target, info);
    if (opening) {
      entry.freeAtClaim = freeAtClaim === entry.observed ? freeAtClaim : null;
      entry.draft = false;
      entry.fetchImpl = options.fetchImpl;
      entry.lastUse = now();
    }
    broadcast?.postMessage({ id: target.id, bootId: target.bootId, info });
    if (action === 'release') {
      stop(entry, 'release');
      if (options.provisional && !options.keepReleased) {
        entry.parked = false;
        report(entry, info);
      }
      return { ok: true };
    }
    entry.expires = expires;
    entry.parked = false;
    const reason = options.patternHandoff ? 'handoff' : action === 'take' || options.take ? 'take' : options.group ? 'group'
      : options.test ? 'test' : options.save ? 'save' : 'tap';
    // An acknowledged picture may have changed during this renewal. The
    // reply extends the grant, never the life of the older screen or caption.
    const samePicture = entry.snapshot.screen === before.screen && entry.snapshot.source === before.source;
    publish(entry, { state: 'owned', busy: entry.testing || info.busy, label: ownLabel + suffix, message: '',
      ...(opening || samePicture ? { screen: body.screen, source: body.source || '' } : {}),
      ...(opening ? { generation: entry.snapshot.generation + 1, lastActionAt: now(), reason, rejoinable: false } : {}) });
    plan(entry);
    return { ok: true };
  }
  // Firmware checks the offline head on every controller request. Once a
  // commit is sent the old head may already be stale, and the receipt alone
  // cannot authorize its replacement. Keep the original lease deadline.
  function controllerHold(entry) {
    return entry.activation || (!entry.target.localOnly && (entry.layoutCommit || (entry.expected?.layout && entry.expected)));
  }
  function run(entry, action, options = {}, heldEditorLock) {
    if (controllerHold(entry)) return Promise.resolve(denied('controller-busy'));
    entry.action = action;
    entry.group = !!options.group;
    const pending = change(entry, action, options, heldEditorLock).finally(() => { if (entry.flight === pending) entry.flight = null; });
    entry.flight = pending;
    return pending;
  }
  // A trusted edit on return can straddle the idle deadline while Chrome
  // schedules its lock callback. Decide once inside that lock. Never renew
  // an expired grant, and never claim if anything but our own timer moved.
  async function lockReturningEdit(entry, target, options, editCurrent) {
    const { expires, snapshot: { generation }, wire } = entry;
    const start = now();
    const stillHere = () => editCurrent() && options.currentEdit() && !retired
      && entry.target.localOnly && entry.target.key === target.key && entry.target.transport === target.transport
      && !entry.activation && !entry.restarting && !entry.layoutCommit && !entry.interruptedUntil
      && !entry.groupSignal && !entry.expected && !entry.draft && !entry.parked;
    try {
      return await locks.request(PREFIX + target.id, { ifAvailable: true }, async lock => {
        if (!lock || !stillHere() || entry.flight) return denied('controller-changed');
        const saved = localRecord(target);
        if (!saved?.active || saved.busy || saved.owner !== tabId || saved.generation !== wire.generation
          || saved.expiresAt !== expires) return denied('controller-changed');
        const expired = expires <= now();
        // The timer may already have done this, or still be queued behind
        // the input. Only a natural idle expiry can settle to free here.
        if (expired && entry.snapshot.state === 'owned') syncLocal(entry);
        if (!stillHere() || entry.flight || entry.wire?.generation !== wire.generation
          || (expired ? entry.snapshot.state !== 'free' || entry.snapshot.generation !== generation + 1
            : !valid(target, entry) || entry.snapshot.generation !== generation || entry.expiresAway !== expires)) {
          return denied('controller-changed');
        }
        const result = await run(entry, expired ? 'claim' : 'renew',
          { screen: options.screen, editCurrent: stillHere }, { start });
        if (!result.ok || !stillHere() || !valid(target, entry)) return denied('controller-changed');
        return { ok: true, freshEdit: expired };
      });
    } catch { return denied('controller-unconfirmed'); }
  }
  async function request(link, options = {}) {
    if (retired) return denied('controller-changed');
    const target = targetOf(link);
    if (!target || options.signal?.aborted) return denied('binding-changed');
    if (!entries.has(target.id)) observe(link);
    const entry = entries.get(target.id);
    if (entry.restarting || entry.target.key !== target.key || entry.target.localOnly !== target.localOnly) return denied('binding-changed');
    if (entry.activation) return denied('controller-busy');
    if (options.patternChoice) return receivePattern(entry, target, link, options.patternChoice);
    const { rejoin } = options;
    if (rejoin && (!options.group || options.take || entry.flight || !entry.parked
      || !entry.snapshot.rejoinable || rejoin.id !== target.id || entry.target.host !== target.host
      || rejoin.generation !== entry.snapshot.generation)) return denied('controller-changed');
    if (entry.flight && entry.action === 'release') return denied('controller-changed');
    const owned = valid(target, entry);
    const returning = options.editor && options.currentEdit && target.localOnly && locks?.request
      && entry.snapshot.state === 'owned' && entry.expires && entry.expires === entry.deferredExpiry
      && entry.expires === entry.expiresAway && !entry.flight;
    if (options.currentEdit && !owned && !returning) return denied('controller-changed');
    if (owned || returning) {
      // The final heartbeat can be skipped while another card is selected.
      // Only a deliberate edit may extend this same local grant before its
      // old deadline. Recheck under the browser lock and again on return.
      let freshEdit = false;
      if (options.editor && target.localOnly && entry.deferredExpiry === entry.expires) {
        const visit = selectionVersion;
        const editCurrent = () => visit === selectionVersion && selected === target.id
          && !currentCardSwitch() && !events?.document?.hidden && !options.signal?.aborted
          && entries.get(target.id) === entry && entry.target.host === target.host
          && !entry.testing && !entry.commands && !entry.snapshot.busy && !blocked(target.id, true);
        if (!editCurrent()) return denied('controller-changed');
        const result = await (entry.flight || (returning
          ? lockReturningEdit(entry, target, options, editCurrent)
          : run(entry, 'renew', { screen: options.screen || entry.snapshot.screen, editCurrent })));
        if (!result.ok || !editCurrent() || !valid(target, entry)) return denied('controller-changed');
        freshEdit = result.freshEdit;
      }
      entry.expiresAway = 0;
      if (options.editor && ['group', 'test', 'save', 'handoff'].includes(entry.snapshot.reason)) {
        publish(entry, { screen: short(options.screen) || 'Studio', source: '', lastActionAt: now(), reason: 'tap' });
      }
      return freshEdit ? { ok: true, freshEdit } : { ok: true };
    }
    if (entry.flight) return entry.flight;
    if (target.localOnly) {
      const seen = entry.wire;
      syncLocal(entry);
      if (options.take && entry.snapshot.recheck) return denied('binding-changed');
      if (options.take && (seen?.generation !== entry.wire?.generation || seen?.owner !== entry.wire?.owner)) {
        return denied('controller-changed');
      }
    }
    if (!entry.wire || entry.snapshot.busy || blocked(target.id, !!rejoin) || currentCardSwitch()?.cardId === target.id) return denied('controller-busy');
    if (entry.wire.active && !options.take) return denied('controller-held');
    if (rejoin && (entry.snapshot.state !== 'view' || rejoin.wireGeneration !== entry.wire.generation)) return denied('controller-changed');
    if (entry.parked && !options.take && !rejoin) return denied('controller-required');
    return run(entry, entry.wire.active ? 'take' : 'claim', options);
  }
  async function renew(id) {
    const entry = entries.get(id);
    if (!entry || entry.snapshot.state !== 'owned') return denied('controller-required');
    const active = entry.groupSignal?.aborted === false || (entry.snapshot.reason !== 'group'
      && (selected === id || now() - entry.lastUse <= PERIOD));
    const unattended = !active || events?.document?.hidden;
    if (!valid(entry.target, entry)) {
      if (entry.target.localOnly && (entry.groupSignal?.aborted === false
        || (entry.expiresAway === entry.expires && entry.expires <= now()))) {
        syncLocal(entry);
        return denied('controller-changed');
      }
      stop(entry, 'lost', unattended ? 'Check the card again to see who has control.' : MESSAGES['controller-changed']);
      if (unattended) {
        entry.parked = false;
        if (entry.target.localOnly) syncLocal(entry);
      }
      return denied('controller-changed');
    }
    if (entry.flight) return entry.flight;
    const hold = controllerHold(entry);
    if (hold) {
      hold.due = true;
      plan(entry);
      return denied('controller-busy');
    }
    if (unattended && !entry.testing && !entry.snapshot.busy && !blocked(id, true)) {
      // The card's own expiry gives a brief grace for a quick switch back.
      // Do not send a release on a render, or a heartbeat after closing All.
      // The next wake may be the expiry itself. Selecting the tab just
      // before then is neither an edit nor a reason to extend the lease.
      if (entry.expiresAway === entry.expires && entry.expires - now() <= PERIOD) entry.deferredExpiry = entry.expires;
      plan(entry);
      return { ok: true };
    }
    return run(entry, 'renew', { screen: entry.snapshot.screen, fetchImpl: entry.fetchImpl });
  }
  async function release(link, { generation, provisional = false, keepReleased = false } = {}) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!valid(target, entry)) return denied('controller-required');
    const same = () => (generation == null || entry.snapshot.generation === generation)
      && (!provisional || (entry.snapshot.reason === 'group' && !entry.groupSignal));
    if (!same()) return denied('controller-changed');
    const busy = () => entry.snapshot.busy || entry.testing || entry.commands || entry.interruptedUntil > now() || blocked(target.id, true);
    if (busy()) return denied('controller-busy');
    if (entry.flight) {
      await entry.flight;
      if (!valid(target, entry) || !same()) return denied('controller-changed');
      if (busy()) return denied('controller-busy');
    }
    return run(entry, 'release', { screen: entry.snapshot.screen, fetchImpl: entry.fetchImpl, provisional, keepReleased });
  }
  async function setTest(link, active, screen = 'Test lights') {
    if (active) {
      const result = await request(link, { screen, test: true });
      if (!result.ok) return result;
    }
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!valid(target, entry)) return denied('controller-required');
    if (entry.flight) await entry.flight;
    if (!valid(target, entry) || controllerHold(entry)) return denied('controller-changed');
    entry.testing = !!active;
    return run(entry, 'renew', { screen, clearSource: true, fetchImpl: entry.fetchImpl });
  }
  function note(link, screen, { source = '', groupSignal } = {}) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!valid(target, entry) || groupSignal?.aborted) return;
    // Closing All can skip the last scheduled heartbeat. On the first
    // accepted command in a new group session, the next timer may already
    // be the expiry itself. Renew only the still-owned grant in that case.
    const returning = groupSignal && groupSignal !== entry.groupSignal && entry.expires - now() <= PERIOD;
    if (groupSignal) entry.groupSignal = groupSignal;
    publish(entry, { screen: short(screen) || 'Studio', source: caption(source) });
    if (returning && !entry.flight && !groupSignal.aborted && entry.groupSignal === groupSignal && valid(target, entry)) {
      // The renewal replaces the pending timer. Until its reply, valid()
      // still cuts off commands at the original deadline.
      clearTimeout(entry.timer);
      void renew(target.id);
    }
  }
  function view(link) {
    const target = targetOf(link);
    const entry = entries.get(target?.id);
    if (!entry || entry.snapshot.state === 'owned' || entry.flight) return;
    entry.draft = true;
    entry.parked = true;
    publish(entry, { state: 'view', reason: 'view', rejoinable: false, message: '' });
  }
  function setLabel(value) {
    ownLabel = short(value, labelBytes) || fallback;
    try { storage?.setItem(LABEL, ownLabel); } catch { /* Window-only label */ }
    for (const entry of entries.values()) if (valid(entry.target, entry)) {
      publish(entry, { label: ownLabel + suffix });
      void renew(entry.target.id);
    }
    return ownLabel;
  }
  function close() {
    patternRequest?.finish();
    events?.removeEventListener?.('pagehide', pageHide, true);
    events?.removeEventListener?.('pageshow', pageShow);
    events?.removeEventListener?.('storage', received);
    broadcast?.close();
    for (const entry of entries.values()) {
      clearTimeout(entry.timer);
      entry.token = null;
    }
    entries.clear();
    seen.clear();
    awaitingFirst.clear();
    listeners.clear();
  }
  const lookup = id => {
    const target = entries.get(id)?.target;
    return target && { card: { id }, host: target.host, transport: target.transport, readiness: target.status };
  };
  const renewing = id => entries.get(id)?.action === 'renew' && entries.get(id).flight;
  return { select, observe, request, get, subscribe, canControl, watchTabDestination, watchEditorStream, headers, renew, release, setTest, note, view, accepted, holdCommand, holdActivation, holdLayoutCommit, renewing,
    sight, rows, noteConnection, watchRejoinRoute, deferPatternHandoff, version: () => revision, hasRows: () => seen.size > 0,
    has: id => entries.has(id), lookup,
    setLabel, getLabel: () => ownLabel, close };
}

let shared;
const registry = () => shared ||= createCardController();
export const observeCardController = link => registry().observe(link);
export const selectCardController = link => registry().select(link);
export const getCardController = id => registry().get(id);
export const subscribeCardControllers = listener => registry().subscribe(listener);
export const noteSeenCard = piece => registry().sight(piece);
export const noteCardConnection = link => registry().noteConnection(link);
export const watchGroupRejoinRoute = link => registry().watchRejoinRoute(link);
export const controllerRows = () => registry().rows();
export const controllerListVersion = () => registry().version();
export const hasControllerRows = () => registry().hasRows();
export const requestCardControl = (link, options) => registry().request(link, options);
export const canControlCard = link => registry().canControl(link);
export const watchTabDestination = answer => registry().watchTabDestination(answer);
export const watchEditorStream = authority => authority && shared?.watchEditorStream(authority);
export const cardControllerHeaders = link => registry().headers(link);
export const noteControllerScreen = (link, screen, options) => registry().note(link, screen, options);
export const deferPatternHandoff = (id, generation) => registry().deferPatternHandoff(id, generation);
export const setCardControllerTest = (link, active, screen) => registry().setTest(link, active, screen);
export function releaseCardControl(link, options) {
  // A room can roll back its provisional grants. Only the explicit Release
  // buttons name an observed generation without that provisional flag.
  if (options?.provisional || options?.generation == null) return registry().release(link, options);
  const id = beginCardAction('release', actionTarget(link));
  const result = registry().release(link, options);
  result.then(reply => finishCardAction(id, reply.ok ? 'ok' : 'blocked', {
    code: reply.ok ? 'released' : reply.reason === 'controller-busy' ? 'controller-busy' : 'denied',
  }), () => finishCardAction(id, 'failed', { code: 'unconfirmed' }));
  return result;
}
export const viewCardDraft = link => registry().view(link);
export const setControllerLabel = name => registry().setLabel(name);
export const getControllerLabel = () => registry().getLabel();

// Track authority separately from owner capability. A subsequent takeover
// invalidates even a capability whose original timeout has not yet elapsed.
export const cardControlGeneration = id => shared?.get(id).generation || 0;
export const knownController = id => !!shared?.has(id);
export const controllerLink = id => shared?.lookup(id);
export const cardControlBinding = link => targetOf(link)?.key || '';
export const controllerCapable = link => !!link?.readiness?.capabilities?.controllerLease;
// An accepted config can pause every command except its exact restart.
export const controllerAwaitingReboot = link => controllerCapable(link)
  && !canControlCard(link) && registry().canControl(link, '/api/reboot');
export function canReadWithoutControl(link) {
  const target = targetOf(link);
  if (!target) return false;
  if (!knownController(target.id)) observeCardController(link);
  const state = getCardController(target.id);
  return ['free', 'view'].includes(state.state) && !state.label && !state.busy && !writeHeld(target.id);
}

const postBoot = new Set(['/api/wiring/confirm', '/api/wiring/rollback', '/api/wifi/handoff-ack']);
const manual = new Map([
  ['/api/config', 'Save to card'], ['/api/clear-project', 'Card'], ['/api/card-name', 'Card'],
  ['/api/recover-lights', 'Recover lights'], ['/api/identify', 'Blink'], ['/api/reboot', 'Card'],
  ['/api/wiring/candidate', 'Wiring'], ['/api/wiring/activate', 'Wiring'], ['/api/wiring/discover', 'Wiring'],
  ['/api/wifi/scan', 'Wi-Fi'],
  ['/api/update/challenge', 'Card update'],
]);

// Only a deliberate operation can claim an idle card. Low-level stream
// starts, frame cleanup, preview restores and permission refresh never can.
// A probation verdict after reboot has its own exact activation proof and
// cannot obtain a controller until that verdict has finished.
export async function controllerForCommand(link, path, { signal, fetchImpl, screen = '', layoutRead = false } = {}) {
  const target = targetOf(link);
  if (!target || signal?.aborted) throw failed('binding-changed');
  const route = path.split('?')[0];
  const status = target.status;
  if (postBoot.has(route) && status.controller?.active === false && status.controller.busy === true) return null;
  if (!knownController(target.id)) observeCardController(link);
  if (!registry().canControl(link, route)) {
    const intent = screen || manual.get(route);
    if (!intent) throw failed(getCardController(target.id).state === 'other' ? 'controller-held' : 'controller-required');
    const result = await requestCardControl(link, { screen: intent, signal, fetchImpl, save: true });
    if (!result.ok) throw failed(result.reason);
  }
  const generation = cardControlGeneration(target.id);
  const activation = !target.localOnly && route === '/api/wiring/activate';
  const setup = route === '/api/config' && firstSetup(target);
  const layout = !target.localOnly && route === '/api/projects/commit';
  const renewing = (activation || setup || layout) && registry().renewing(target.id);
  if (renewing) await renewing;
  const headers = registry().headers(link, { layoutRead, route });
  const verify = current => {
    if (signal?.aborted || generation !== cardControlGeneration(target.id)
      || cardControlBinding(current) !== target.key || !registry().canControl(current, route)) throw failed('controller-changed');
  };
  verify(link);
  const accepted = (body, receipt) => {
    if (route === '/api/reboot') return registry().accepted(link, generation, route, body, receipt);
    if (route !== '/api/config' && route !== '/api/projects/commit') return;
    try { registry().accepted(link, generation, route, typeof body === 'string' ? JSON.parse(body) : body, receipt); }
    catch { /* An unreadable body cannot establish the next binding. */ }
  };
  return { generation, headers, verify, accepted, holdCommand: options => registry().holdCommand(link, generation, options),
    holdLayoutCommit: route === '/api/projects/commit' ? body => registry().holdLayoutCommit(link, generation, body, signal) : undefined,
    holdActivation: activation ? body => registry().holdActivation(link, generation, body) : undefined };
}

// Config is posted by more than the full installer. Hold its exact grant
// through dispatch and receipt even for a quick Patterns save.
export function holdConfigCommand(proof) {
  const done = proof.holdCommand({ config: true });
  return outcome => {
    const refused = ['not-sent', 'rejected'].includes(outcome?.delivery)
      || (outcome?.status >= 400 && outcome.status < 500) || (outcome?.ok === false && !outcome.status);
    const accepted = outcome?.ok === true && outcome.state !== 'staged' && !outcome.rebooting && !outcome.requiresReboot;
    done(!refused && !accepted, outcome);
  };
}

// Never replace a caller's earlier proof with a fresh controller or a new boot.
export function withControllerHeaders(init, proof) {
  if (!proof || !Object.keys(proof.headers).length) return init;
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(proof.headers)) {
    if (headers.has(name) && headers.get(name) !== value) throw failed('controller-changed');
    headers.set(name, value);
  }
  return { ...init, headers, redirect: 'error' };
}

// A direct test may finish after a second pin, test or card was chosen.
// Only the latest test on this exact grant can remove its busy marker.
const testOwners = new Map();
export async function beginControllerTest(link, screen) {
  const id = link?.card?.id;
  const token = {};
  testOwners.set(id, token);
  const grant = await setCardControllerTest(link, true, screen);
  if (!grant.ok || testOwners.get(id) !== token) {
    if (testOwners.get(id) === token) testOwners.delete(id);
    return grant.ok ? denied('controller-changed') : grant;
  }
  const generation = cardControlGeneration(id);
  const current = () => testOwners.get(id) === token && generation === cardControlGeneration(id)
    && canControlCard(controllerLink(id));
  const end = () => {
    if (!current()) return;
    testOwners.delete(id);
    return setCardControllerTest(controllerLink(id), false, 'Studio');
  };
  return { ok: true, current, end };
}
