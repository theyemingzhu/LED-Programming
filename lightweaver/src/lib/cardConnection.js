import { persistCardIdentity, readPersistedCardIdentity } from './cardIdentity.js';

export const DEFAULT_CARD_HOST = 'lightweaver.local';
export const CARD_HOST_STORAGE_KEY = 'lw_chip_card_host';
export const CARD_HOST_HISTORY_STORAGE_KEY = 'lw_chip_card_host_history';
export const CARD_HOST_CHANGED_EVENT = 'lightweaver-card-host-changed';
export const CARD_HOST_FALLBACKS = ['lightweaver.local', '192.168.4.1'];
export const CARD_CONNECTION_MISS_LIMIT = 3;
export const CARD_HOST_HISTORY_LIMIT = 8;
export const CARD_SPECIFIC_DISCOVERY_HEAD_START_MS = 180;
// On Windows the first Layout render can hold a good station reply for
// several hundred ms. Only give this extra time to an already verified
// route that is still pending. A refusal always starts fallback at once.
export const VERIFIED_CARD_HEAD_START_MS = 600;
export const PRODUCTION_READ_ONLY_PREFLIGHT_FALLBACK_MS = 5_000;

let sessionPreferredCardHost = '';

function stripProtocolAndPath(rawHost = '') {
  const value = String(rawHost || '').trim().toLowerCase();
  if (!value) return '';
  if (/^https?:\/\//.test(value)) {
    try {
      return new URL(value).host;
    } catch {
      return value.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    }
  }
  return value.replace(/\/.*$/, '');
}

function isIpv4(host = '') {
  const bare = host.replace(/:\d+$/, '');
  const parts = bare.split('.');
  if (parts.length !== 4) return false;
  return parts.every(part => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const value = Number(part);
    return value >= 0 && value <= 255;
  });
}

function cleanLocalLabel(label = '') {
  return String(label || '')
    .replace(/\.local$/i, '')
    .replace(/[^a-z0-9-]/gi, '')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

export function normalizeCardHost(rawHost = '') {
  const host = stripProtocolAndPath(rawHost);
  if (!host) return DEFAULT_CARD_HOST;
  if (isIpv4(host)) return host;
  if (host.endsWith('.local')) {
    const label = cleanLocalLabel(host);
    return label ? `${label}.local` : DEFAULT_CARD_HOST;
  }
  if (!host.includes('.') && !host.includes(':')) {
    const label = cleanLocalLabel(host);
    return label ? `${label}.local` : DEFAULT_CARD_HOST;
  }
  return host;
}

export function cardHostToUrl(rawHost = '') {
  return `http://${normalizeCardHost(rawHost)}`;
}

// W1-6 (b6a9bfa9) / F33 / F33b / F35: every call that reaches the card must
// route by the link it actually holds, not by guessing "bridge" from the page
// protocol (recoveryUsesBridge in cardLiveControl.js falls back to
// isMixedContentBlocked(), which is always true on https). F33 fixed Card
// Home's Recover lights by building this options object from cardLink
// instead of a hand-rolled `{ host }` — but the fix started life scoped
// inside one component, which a sibling component in the same file could not
// see, and F33b found Patterns' own Recover lights had the identical gap and
// had never adopted it at all. Moved here (out of lw-card.jsx) so every
// screen that reaches the card on the owner's behalf — Card Home, Patterns,
// and now the Install/Update screen (F35) — imports the identical function
// instead of each carrying (or failing to carry) its own copy.
export function cardConnectionOptionsFor(cardLink, cardHost) {
  return { host: cardLink?.host || cardHost, transport: cardLink?.transport };
}

// Production's pre-install firmware inspection is read-only. If a previous
// setup saved the AP address, try that exact local origin briefly, then reuse
// the same card-page bridge at the stable mDNS name. The later identity read
// still has to match the USB-inspected card before Production can continue.
// Post-install setup/handoff deliberately does not use this list: its AP host
// and handoff correlation are authoritative and must never be guessed.
export function productionReadOnlyPreflightHosts(rawHost = '') {
  const requested = normalizeCardHost(rawHost || DEFAULT_CARD_HOST);
  const initial = isLocalCardHost(requested) ? requested : DEFAULT_CARD_HOST;
  const fallback = initial === '192.168.4.1' ? DEFAULT_CARD_HOST : '192.168.4.1';
  return [...new Set([initial, fallback])];
}

// A card lives on the local network: an RFC1918 / loopback IPv4 address, or a
// `.local` mDNS name. We refuse to treat anything else (e.g. a public hostname
// supplied via the `cardHost` URL param) as a card origin, so the bridge can
// never be steered into sending privileged control/config/reboot messages to an
// attacker-controlled origin.
function isPrivateIpv4(bare = '') {
  const parts = bare.split('.');
  if (parts.length !== 4 || !parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) {
    return false;
  }
  const [a, b] = parts.map(Number);
  if (a === 10) return true;                       // 10.0.0.0/8
  if (a === 127) return true;                      // loopback
  if (a === 192 && b === 168) return true;         // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 169 && b === 254) return true;         // link-local 169.254.0.0/16
  return false;
}

export function isLocalCardHost(rawHost = '') {
  const host = stripProtocolAndPath(rawHost);
  if (!host) return false;
  const bare = host.replace(/:\d+$/, '');
  if (bare === 'localhost') return true;
  if (isIpv4(bare)) return isPrivateIpv4(bare);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/i.test(bare);
}

export function ordinaryCardRecoveryHost(_rawHost = '', expectedCard = readPersistedCardIdentity()) {
  const pairedAddress = normalizeCardHost(expectedCard?.address || '');
  const pairedHostname = normalizeCardHost(expectedCard?.hostname || '');
  const usableAddress = pairedAddress !== '192.168.4.1' && isIpv4(pairedAddress)
    && isLocalCardHost(pairedAddress);
  const usableHostname = pairedHostname.endsWith('.local') && isLocalCardHost(pairedHostname);
  // A failed IP should try the paired local name; a failed name should try
  // the paired IP. The bridge still verifies the exact card before use.
  if (usableAddress && normalizeCardHost(_rawHost || '') !== pairedAddress) return pairedAddress;
  if (usableHostname) return pairedHostname;
  if (usableAddress) return pairedAddress;
  return DEFAULT_CARD_HOST;
}

export function readStoredCardHost() {
  if (typeof window === 'undefined') return DEFAULT_CARD_HOST;
  try {
    const host = normalizeCardHost(window.localStorage.getItem(CARD_HOST_STORAGE_KEY) || DEFAULT_CARD_HOST);
    return isLocalCardHost(host) ? host : DEFAULT_CARD_HOST;
  } catch {
    return DEFAULT_CARD_HOST;
  }
}

export function writeStoredCardHost(rawHost = '') {
  const host = normalizeCardHost(rawHost);
  if (!isLocalCardHost(host)) return readStoredCardHost();
  if (typeof window !== 'undefined') {
    try {
      const previous = normalizeCardHost(window.localStorage.getItem(CARD_HOST_STORAGE_KEY) || DEFAULT_CARD_HOST);
      if (previous === host) return host;
      window.localStorage.setItem(CARD_HOST_STORAGE_KEY, host);
      window.dispatchEvent?.(new CustomEvent(CARD_HOST_CHANGED_EVENT, { detail: { host } }));
    } catch {
      /* quota */
    }
  }
  return host;
}

export function bootstrapCardHostFromLocation(location = typeof window !== 'undefined' ? window.location : null) {
  sessionPreferredCardHost = '';
  const params = new URLSearchParams(location?.search || '');
  const rawHost = params.get('cardHost') || params.get('host') || '';
  if (!isLocalCardHost(rawHost)) return readStoredCardHost();
  const host = normalizeCardHost(rawHost);
  sessionPreferredCardHost = host;
  rememberCardHost(host);
  return writeStoredCardHost(host);
}

export function readStoredCardHostHistory() {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CARD_HOST_HISTORY_STORAGE_KEY) || '[]');
    return Array.isArray(parsed)
      ? [...new Set(parsed.map(normalizeCardHost).filter(isLocalCardHost))].slice(0, CARD_HOST_HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function rememberCardHost(rawHost = '') {
  const host = normalizeCardHost(rawHost);
  if (!isLocalCardHost(host)) return readStoredCardHost();
  if (typeof window !== 'undefined') {
    try {
      const next = [host, ...readStoredCardHostHistory().filter(item => item !== host)]
        .slice(0, CARD_HOST_HISTORY_LIMIT);
      window.localStorage.setItem(CARD_HOST_HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* quota */
    }
  }
  return host;
}

function cardSpecificHosts(expectedCard = null) {
  if (!expectedCard?.id) return [];
  const normalizedHostname = expectedCard.hostname ? normalizeCardHost(expectedCard.hostname) : '';
  const hostname = isLocalCardHost(normalizedHostname) ? normalizedHostname : '';
  const normalizedAddress = expectedCard.address ? normalizeCardHost(expectedCard.address) : '';
  const address = isIpv4(normalizedAddress) && isLocalCardHost(normalizedAddress)
    && normalizedAddress !== '192.168.4.1' ? normalizedAddress : '';
  return [...new Set([address, hostname].filter(Boolean))];
}

// A bridge reply may update a paired card's address only after its identity
// was verified. Re-read pairing at commit time so a late reply for an old card
// cannot overwrite a newer pairing or make a setup-AP address permanent.
export function rememberVerifiedPairedCardHost(rawHost, cardId) {
  const host = normalizeCardHost(rawHost);
  const current = readPersistedCardIdentity();
  if (!current?.id || current.id !== cardId || !isLocalCardHost(host)) return false;
  writeStoredCardHost(host);
  if (isIpv4(host) && host !== '192.168.4.1') {
    return persistCardIdentity({ ...current, address: host });
  }
  return true;
}

export function candidateCardHosts(preferredHost = '', expectedCard = readPersistedCardIdentity()) {
  const normalizedPreferred = normalizeCardHost(preferredHost || readStoredCardHost());
  const preferred = isLocalCardHost(normalizedPreferred) ? normalizedPreferred : DEFAULT_CARD_HOST;
  const sessionPreferred = isLocalCardHost(sessionPreferredCardHost) ? sessionPreferredCardHost : '';
  const history = readStoredCardHostHistory();
  const hosts = [
    sessionPreferred,
    ...cardSpecificHosts(expectedCard),
    preferred,
    ...history,
    ...CARD_HOST_FALLBACKS.map(normalizeCardHost),
  ];
  return [...new Set(hosts.filter(Boolean))];
}

function hostFromStatus(status, fallbackHost) {
  const wifi = status?.wifi;
  const finalStation = wifi?.transport === 'station'
    && wifi?.transition === 'station'
    && wifi?.transitionPending === false;
  const candidate = normalizeCardHost(
    (finalStation && (wifi?.ip || wifi?.stationIp || status?.ip || status?.network?.ip)) ||
    fallbackHost,
  );
  return isLocalCardHost(candidate) ? candidate : normalizeCardHost(fallbackHost);
}

function statusCardId(status = {}) {
  return String(status?.cardId || status?.id || status?.pieceId || status?.piece?.cardId || '').trim();
}

// A card that answered /api/status but is still on factory defaults — the
// firmware reports `mode: 'factory-flash'` and `source: 'defaults'` together
// while unconfigured, and flips both off the moment any project/config is saved
// (see LightweaverStorage.cpp). Either signal alone is sufficient. We do NOT
// treat a zeroed `wiringRevision`/empty `wiringDigest` as blank: a genuinely
// paired, command-ready card with a saved config that simply never received a
// production wiring identity is a firmware-valid state, and flagging it blank
// would wrongly demote a working card to "Needs project". Green "Connected" is
// reserved for a card that actually holds the owner's project, so this demotes
// the footer to "Needs project" even when the card is paired and reachable.
export function isFactoryCardStatus(status = {}) {
  if (!status || typeof status !== 'object') return false;
  return status.mode === 'factory-flash'
    || status.source === 'defaults';
}

// Polls can cross a newer preview command in either direction. Keep the
// local request time alongside the exact answer, out of the wire data and
// the identity/boot checks. An untagged reading has no known start time.
const statusReadTimes = new WeakMap();
export function recordStatusRead(status, startedAt) {
  if (status && typeof status === 'object') statusReadTimes.set(status, startedAt);
  return status;
}

export function statusReadBefore(status, time) {
  return Number.isFinite(time) && statusReadTimes.get(status) < time;
}

// An untagged reply cannot prove a new request started after an observation.
export function statusReadAfter(status, time) {
  return Number.isFinite(time) && statusReadTimes.get(status) > time;
}

async function probeCardStatusHost(host, { timeoutMs, fetchImpl, controllers, expectedCard, keepHost, keepVerifiedHost }) {
  const ctrl = new AbortController();
  controllers.push(ctrl);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const startedAt = performance.now();
    const response = await fetchImpl(`${cardHostToUrl(host)}/api/status`, { signal: ctrl.signal });
    if (!response?.ok) throw new Error(`status ${response?.status || 'failed'}`);
    // A timed-out or truncated body is a missed read, never a successful
    // reply from an unidentified card. A complete reply still needs its ID.
    const status = recordStatusRead(await response.json(), startedAt);
    ctrl.signal.throwIfAborted();
    if (!status || typeof status !== 'object' || Array.isArray(status)) throw new Error('Invalid card status');
    if (status?.ok === false) throw new Error(status.error || 'card not ok');
    let connectedHost = keepHost ? host : hostFromStatus(status, host);
    const reportedId = statusCardId(status);
    if (expectedCard?.id && reportedId !== expectedCard.id) {
      const error = new Error(reportedId
        ? 'A different Lightweaver card answered at this address.'
        : 'This Lightweaver card did not report a stable identity.');
      error.reason = reportedId ? 'wrong-card' : 'identity-missing';
      error.discoveredResult = {
        connected: false,
        host: connectedHost,
        url: cardHostToUrl(connectedHost),
        reason: error.reason,
        detectedStatus: status,
        error,
      };
      throw error;
    }
    // Retain a responding route only after identity validation. Unlike
    // pinLiveRoute, this never prevents a fallback from answering instead.
    if (connectedHost !== host && !response.redirected && keepVerifiedHost?.(status)) connectedHost = host;
    return {
      connected: true,
      host: connectedHost,
      url: cardHostToUrl(connectedHost),
      status,
    };
  } finally {
    clearTimeout(timer);
  }
}

function persistSelectedWinner(found, { persist, expectedCard }) {
  if (!persist || !expectedCard?.id || statusCardId(found?.status) !== expectedCard.id) return found;
  // Discovery spans network awaits. Re-read authority at commit time: a
  // successful reply for card A must not write its address after the user has
  // paired card B while A was still in flight.
  const currentExpected = readPersistedCardIdentity();
  if (!currentExpected?.id || currentExpected.id !== expectedCard.id) return found;
  const host = normalizeCardHost(found.host);
  if (!isLocalCardHost(host)) return found;
  rememberCardHost(host);
  writeStoredCardHost(host);
  if (isIpv4(host)) {
    persistCardIdentity({ ...currentExpected, address: host });
  }
  return found;
}

export async function discoverCardStatus({
  preferredHost = '',
  expectedCard = readPersistedCardIdentity(),
  activeLink = null,
  pinLiveRoute = false,
  keepVerifiedHost,
  signal,
  timeoutMs = 900,
  persist = true,
  fetchImpl = globalThis.fetch,
} = {}) {
  const hosts = candidateCardHosts(preferredHost, expectedCard);
  const sessionPreferred = isLocalCardHost(sessionPreferredCardHost) ? sessionPreferredCardHost : '';
  // A verified link can be on lightweaver.local, which is deliberately
  // excluded from saved per-card names. Let that live route answer before
  // polling the setup hotspot on every tick. Refusal and the normal bounded
  // fallback still apply. Never turn an unverified host into a probe target.
  const knownHost = hosts.includes(preferredHost);
  const live = knownHost && matchesDirectRoute(activeLink, expectedCard, preferredHost);
  // A live operation holds permission for one host. A background race to
  // the setup hotspot must not invalidate that permission on a slow reply.
  // Continue checking the actual route, including identity and boot.
  // A scheduled save still owns its check while the planned restart clears
  // readiness. A different card on a fallback address cannot answer for it.
  const pinned = knownHost && (pinLiveRoute || activeLink?.checkHoldUntil > Date.now())
    && (live || restartingDirectRoute(activeLink, expectedCard, preferredHost));
  const firstHost = pinned ? preferredHost : sessionPreferred || (live ? preferredHost : '');
  const preferredTierHosts = firstHost ? [firstHost] : cardSpecificHosts(expectedCard);
  const fallbackHosts = pinned ? [] : hosts.filter(host => !preferredTierHosts.includes(host));
  const controllers = [];
  const priorErrors = [];
  const cancel = () => controllers.forEach(ctrl => ctrl.abort());
  const probe = host => probeCardStatusHost(host, {
    keepHost: pinned,
    keepVerifiedHost: live && host === preferredHost && keepVerifiedHost
      ? status => keepVerifiedHost(activeLink, status) : undefined,
    timeoutMs,
    fetchImpl,
    controllers,
    expectedCard,
  });
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    let attempts = preferredTierHosts.map(probe);
    if (attempts.length && fallbackHosts.length) {
      let timer;
      const firstTier = Promise.any(attempts);
      const headStart = await Promise.race([
        firstTier.then(found => ({ found }), error => ({ error })),
        new Promise(resolve => {
          const lead = live && !sessionPreferred ? VERIFIED_CARD_HEAD_START_MS : CARD_SPECIFIC_DISCOVERY_HEAD_START_MS;
          timer = setTimeout(() => resolve({ fallback: true }), lead);
        }),
      ]);
      clearTimeout(timer);
      signal?.throwIfAborted();
      if (headStart.found) {
        return persistSelectedWinner(headStart.found, { persist, expectedCard });
      }
      if (headStart.error) {
        const failures = Array.isArray(headStart.error?.errors) ? headStart.error.errors : [headStart.error];
        if (sessionPreferred) {
          const discoveredMismatch = failures.find(error => error?.discoveredResult)?.discoveredResult;
          if (discoveredMismatch) {
            return discoveredMismatch;
          }
        }
        priorErrors.push(...failures);
      }
      // A short head start preserves the preferred route without turning two
      // stale remembered hints into a multi-second onboarding stall. If those
      // probes are merely slow (rather than failed), keep them in the race.
      attempts = headStart.fallback ? [...attempts, ...fallbackHosts.map(probe)] : fallbackHosts.map(probe);
    } else if (!attempts.length) {
      attempts = fallbackHosts.map(probe);
    }
    const found = await Promise.any(attempts);
    signal?.throwIfAborted();
    return persistSelectedWinner(found, { persist, expectedCard });
  } catch (error) {
    const failures = [
      ...priorErrors,
      ...(Array.isArray(error?.errors) ? error.errors : [error]),
    ];
    const discoveredMismatch = failures.find(item => item?.discoveredResult)?.discoveredResult;
    if (discoveredMismatch) return discoveredMismatch;
    const lastError = failures.find(Boolean) || error;
    const host = pinned ? preferredHost : hosts[0] || DEFAULT_CARD_HOST;
    return {
      connected: false,
      host,
      url: cardHostToUrl(host),
      error: lastError,
    };
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
  }
}

// Explicit Connect remembers its verified route before returning. Only the
// caller can tell whether the request survived disconnect or replacement.
export async function connectCardStatus({ isCurrent, expectedCard, ...options }) {
  const found = await discoverCardStatus({ ...options, expectedCard, persist: false });
  if (!isCurrent()) return { ...found, superseded: true };
  return persistSelectedWinner(found, { persist: true, expectedCard });
}

function matchesPairing(link, expectedCard, host) {
  return !link.handoffCorrelation && host && link.host === host && link.validatedBootId
    && expectedCard?.id && link.card?.id === expectedCard.id
    && (!link.expectedCard?.id || link.expectedCard.id === expectedCard.id)
    && (link.expectedCard?.pickerSelectionId || '') === (expectedCard.pickerSelectionId || '');
}

function matchesDirectRoute(link, expectedCard, host) {
  return link?.state === 'connected-direct' && matchesPairing(link, expectedCard, host)
    && link.readiness?.cardId === expectedCard.id && link.validatedBootId === link.readiness.bootId;
}

// The installer and the shared link can see the new boot in either order.
// Keep the address only for that link snapshot during the two-read check.
// This is a choice of address to read, never acceptance of the candidate.
const countConfirmations = new WeakMap();
export function isCountRestartCandidate(link, source, bootId) {
  const card = source?.expectedCard;
  if (!bootId || bootId === source?.validatedBootId || source?.transport !== 'direct'
    || !matchesDirectRoute(source, card, source.host) || link?.transport !== 'direct'
    || !matchesPairing(link, card, source.host) || link.validatedBootId !== source.validatedBootId
    || link.disconnectGeneration !== source.disconnectGeneration || link.state !== 'revalidating'
    || !link.requiresStableRevalidation || link.operationGeneration !== source.operationGeneration + 1
    || link.candidateBootId !== bootId || link.rivalBootId) return false;
  return true;
}

export function holdCountRestartRoute(link, source, bootId) {
  if (!isCountRestartCandidate(link, source, bootId)) return;
  const token = {};
  countConfirmations.set(link, token);
  return () => { if (countConfirmations.get(link) === token) countConfirmations.delete(link); };
}

// A planned restart clears readiness until two reads agree on the new boot.
// The old boot pins the address to ask, never proof that the card is ready.
function restartingDirectRoute(link, expectedCard, host) {
  return link?.state === 'revalidating' && link.transport === 'direct'
    && link.requiresStableRevalidation && (link.plannedRestartUntil > Date.now() || countConfirmations.has(link))
    && matchesPairing(link, expectedCard, host);
}

// A search can already be in flight as the light test starts. The new boot
// at another address is no more authoritative than the old boot was there.
export function conflictsWithHeldRoute(result, link, expectedCard, host) {
  return Boolean(result.connected && result.host !== host && statusCardId(result.status) === expectedCard?.id
    && (matchesDirectRoute(link, expectedCard, host) || restartingDirectRoute(link, expectedCard, host)));
}

// An ambient poll can start before Save pinned the route. Defer only a new
// address for the same installation. Conflicting evidence must still reach
// the link and invalidate the save, even during its short preflight hold.
export function redundantSaveRoute(result, link, expectedCard, host) {
  if (!result?.connected || result.host === host || !(link?.checkHoldUntil > Date.now())
    || !matchesDirectRoute(link, expectedCard, host)) return false;
  const next = result.status;
  const current = link.readiness;
  return ['ok', 'app', 'cardId', 'bootId', 'buildId', 'firmwareVersion', 'buildNumber', 'projectId', 'projectRevision',
    'projectFingerprint', 'projectHead', 'knownGoodProject', 'provisionalSetup', 'safeMode', 'commandReady', 'outputReady']
    .every(key => next?.[key] === current[key])
    && next.wifi?.transitionPending === current.wifi?.transitionPending
    && ['capabilities', 'controller', 'wiringProbation'].every(key => JSON.stringify(next[key]) === JSON.stringify(current[key]));
}

// The first background poll after startup or a host change can reuse a live check.
// A persisted pairing alone never proves a card is online. A changed route,
// boot, selection or handoff needs its own read.
export function restoredCardStatus(link, expectedCard, host, now = Date.now()) {
  const age = now - Date.parse(link?.acknowledgedAt || '');
  if (!(age >= 0 && age < 1000) || !matchesDirectRoute(link, expectedCard, host)) return null;
  return { connected: true, host, status: link.readiness };
}

export function reduceCardConnectionState(previous = {}, result = {}, {
  now = Date.now(),
  missLimit = CARD_CONNECTION_MISS_LIMIT,
} = {}) {
  const fallbackHost = normalizeCardHost(previous.host || result.host || DEFAULT_CARD_HOST);
  if (result.connected) {
    const host = normalizeCardHost(result.host || fallbackHost);
    return {
      checking: false,
      connected: true,
      reconnecting: false,
      host,
      status: result.status || previous.status || null,
      detectedStatus: null,
      reason: '',
      allowAdopt: Boolean(result.allowAdopt),
      error: null,
      checkedAt: now,
      missCount: 0,
      lastConnectedAt: now,
    };
  }

  const misses = Math.max(0, Number(previous.missCount || 0)) + 1;
  const identityFailure = result.reason === 'wrong-card' || result.reason === 'identity-missing';
  const stillInGrace = !identityFailure && Boolean(previous.connected) && misses < Math.max(1, missLimit);
  return {
    checking: false,
    connected: stillInGrace,
    reconnecting: true,
    host: fallbackHost,
    status: previous.status || null,
    detectedStatus: result.detectedStatus || previous.detectedStatus || null,
    reason: result.reason || previous.reason || '',
    allowAdopt: false,
    error: result.error || previous.error || null,
    checkedAt: now,
    missCount: misses,
    lastConnectedAt: previous.lastConnectedAt || 0,
  };
}

// Direct (page -> card) pushes work only when the page itself is served over
// plain http from the card or from a local development host: the card's CORS
// allowlist names exact origins, so any other http page (or a file: page, whose
// origin is "null") would pick a direct transport that then fails CORS instead
// of the bridge that would have worked. `hostname` defaults to the page's own.
export function canPushDirectlyToCard(protocol = '', hostname = '') {
  const hasWindow = typeof window !== 'undefined';
  const currentProtocol = protocol || (hasWindow ? window.location.protocol : '');
  if (currentProtocol !== 'http:') return false;
  const currentHost = hostname || (hasWindow ? window.location.hostname : '');
  return isLocalCardHost(currentHost);
}

export function cardLoadMethodForProtocol(protocol = '', hostname = '') {
  if (canPushDirectlyToCard(protocol, hostname)) {
    return {
      mode: 'local-direct',
      directPush: true,
      label: 'Direct push available',
    };
  }
  return {
    mode: 'copy-download',
    directPush: false,
    label: 'Copy or download',
  };
}

// ── Finding a card whose address moved ───────────────────────────────────────
//
// Home routers hand out addresses on a lease. A card that was at .70 yesterday
// can be at .83 today, and every remembered address then fails. Studio used to
// read that as "there is no card here" and send the owner off to join a setup
// hotspot that does not exist — telling them to re-do a card that is sitting on
// their Wi-Fi working perfectly.
//
// The card's own name (lightweaver.local) is tried first and is the cheap answer
// when its responder is healthy. This is the backstop for when it is not: take
// any address the card has EVER answered on, and look across that same network.
// It needs no router configuration and no reflash, which is the whole point.
export const SUBNET_SWEEP_TIMEOUT_MS = 900;
export const SUBNET_SWEEP_BATCH = 32;

function subnetsFromKnownHosts(hosts = []) {
  const seen = new Set();
  for (const host of hosts) {
    const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})$/.exec(normalizeCardHost(host));
    if (match) seen.add(match[1]);
  }
  return [...seen];
}

/**
 * Look for the card across every network it has previously answered on.
 * Resolves with { host, status } for the first Lightweaver that answers and
 * matches the expected card, or null.
 */
export async function sweepKnownSubnetsForCard({
  expectedCard = readPersistedCardIdentity(),
  knownHosts = [readStoredCardHost(), ...readStoredCardHostHistory()],
  timeoutMs = SUBNET_SWEEP_TIMEOUT_MS,
  batchSize = SUBNET_SWEEP_BATCH,
  fetchImpl = globalThis.fetch,
  onProgress = null,
  signal,
  persist = true,
  // Told about every other Lightweaver met on the way, so a search that does
  // not find its card can still say which cards are here.
  onOther = null,
} = {}) {
  const subnets = subnetsFromKnownHosts(knownHosts);
  const expectedId = String(expectedCard?.id || '').trim().toLowerCase();
  for (const subnet of subnets) {
    for (let start = 1; start < 255; start += batchSize) {
      if (signal?.aborted) return null;
      const addresses = [];
      for (let n = start; n < Math.min(start + batchSize, 255); n += 1) addresses.push(`${subnet}.${n}`);
      onProgress?.(`Looking for your card on ${subnet}.x …`);
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, timeoutMs);
      const hits = await Promise.all(addresses.map(async host => {
        try {
          const response = await fetchImpl(`${cardHostToUrl(host)}/api/status`, {
            method: 'GET', cache: 'no-store', signal: controller.signal, targetAddressSpace: 'local',
          });
          if (!response.ok) return null;
          const status = await response.json();
          if (status?.app !== 'Lightweaver') return null;
          if (expectedId && String(status.cardId || '').trim().toLowerCase() !== expectedId) {
            onOther?.({ host, status });
            return null;
          }
          return { host, status };
        } catch {
          return null;
        }
      }));
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return null;
      const found = hits.find(Boolean);
      if (found) {
        if (persist) {
          rememberCardHost(found.host);
          writeStoredCardHost(found.host);
        }
        return found;
      }
    }
  }
  return null;
}
