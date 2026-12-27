import { BENCH_PROJECT_ID, isBenchProjectEvidence } from './benchConfig.js';
import { classifyCardReadiness } from './cardReadiness.js';
import { isLocalCardHost } from './cardConnection.js';
import { wifiJoinPending } from './wifiJoinPending.js';

export const WIRING_BUSY = 'A wiring check is active. Finish it in the window that started it, then try again.';
export const INSTALLED_PROJECT = 'This card holds a saved project. Use Wiring to change its outputs. Studio did not clear it.';
const CHANGED = 'The card or its temporary setup changed. Check the card again before counting.';
const NO_CLEAR = 'Studio could not confirm the temporary setup was cleared. Check the card before trying again.';
const fail = message => { throw new Error(message); };

// A direct link can rediscover the card's Wi-Fi address while its .local
// name is restarting. Both replies must name this exact name/address pair.
// Keep only the evidence used here, never the full Wi-Fi status in a run.
function stationAddress(host, wifi) {
  const ip = wifi?.stationIp;
  if (wifi?.transport !== 'station' || wifi.phase !== 'connected' || wifi.transitionPending !== false
    || !['none', 'station'].includes(wifi.transition) || wifi.networkBindingsPending || wifi.handoffGeneration
    || typeof wifi.hostname !== 'string' || !wifi.hostname || host !== wifi.hostname.replace(/\.local$/, '') + '.local'
    || !/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !isLocalCardHost(ip) || (wifi.ip && wifi.ip !== ip)) return '';
  return ip;
}

export function countingRoute({ host, transport, readiness }) {
  const { cardId, firmwareVersion, buildId, buildNumber, wifi } = readiness;
  return { host, transport, cardId, firmwareVersion, buildId, buildNumber,
    stationIp: transport === 'direct' ? stationAddress(host, wifi) : '' };
}

export function sameCountingRoute(link, route) {
  if (route.transport && link.transport !== route.transport) return false;
  if (link.host === route.host) return true;
  const status = link.readiness;
  return Boolean(route.transport === 'direct' && route.stationIp && link.host === route.stationIp
    && status?.cardId === route.cardId && status.bootId && route.buildId && route.firmwareVersion
    && status.buildId === route.buildId && status.firmwareVersion === route.firmwareVersion
    && status.buildNumber === route.buildNumber && stationAddress(route.host, status.wifi) === route.stationIp);
}

export function mayStartCounting(status) {
  return status?.knownGoodProject === false && !status.projectId && !status.projectFingerprint
    && classifyCardReadiness(status).state === 'blank'
    || status?.projectId === BENCH_PROJECT_ID && status.provisionalSetup !== false && isBenchProjectEvidence(status);
}

function temporary(status, original) {
  return status?.provisionalSetup === true && status.projectId === BENCH_PROJECT_ID
    && status.knownGoodProject === true && original?.provisionalSetup === true
    && original.projectId === BENCH_PROJECT_ID && !!original.projectFingerprint
    && status.projectFingerprint === original.projectFingerprint
    && original.projectRevision != null && status.projectRevision === original.projectRevision
    && (status.projectHead || '') === (original.projectHead || '');
}

// Only the candidate staged by this exact request can be retired. Each
// restart needs two independent status reads before the next mutation.
export async function clearTemporaryDiscovery({
  original, activationId, candidate, readStatus, readWiring, rollback, clearOnce,
  selected, report, route = () => '', wait = () => new Promise(resolve => setTimeout(resolve, 500)),
}) {
  if (!temporary(original, original) || !original.cardId || !original.bootId || !selected(original)) fail(CHANGED);
  const expectedCard = { id: original.cardId, firmwareVersion: original.firmwareVersion, buildId: original.buildId };
  const checkCard = status => {
    if (!selected() || !status?.bootId || status.cardId !== original.cardId || status.ok !== true
      || status.buildId !== original.buildId || status.firmwareVersion !== original.firmwareVersion
      || status.buildNumber !== original.buildNumber
      || wifiJoinPending(status.wifi)) fail(CHANGED);
  };
  const fresh = async previous => {
    const host = route();
    const status = await readStatus();
    checkCard(status);
    if (host !== route() || !temporary(status, original) || status.bootId !== previous.bootId || !selected(status)) fail(CHANGED);
    return status;
  };
  async function afterRestart(previous, blank) {
    let first = '';
    let firstRoute = '';
    for (let attempt = 0; attempt < 24; attempt++) {
      await wait();
      if (!selected()) fail(CHANGED);
      const host = route();
      const status = await readStatus().catch(() => null);
      if (!status || host !== route()) continue;
      checkCard(status);
      if (status.bootId === previous.bootId) {
        if (first || !temporary(status, original)) fail(CHANGED);
        continue;
      }
      if (first && first !== status.bootId) fail(CHANGED);
      const classified = classifyCardReadiness(status, { expectedCard });
      if (blank ? classified.state !== 'blank' || status.provisionalSetup === true
        : !temporary(status, original) || classified.state !== 'connected') fail(CHANGED);
      report(status);
      if (first && firstRoute === host && host === route() && selected(status)) return status;
      first = status.bootId;
      firstRoute = host;
    }
    fail(blank ? NO_CLEAR : CHANGED);
  }
  const expectIdle = wiring => {
    if (!['known-good', 'rolled-back'].includes(wiring?.state) || wiring.activationId
      || wiring.raw?.discoveryActive || wiring.raw?.hasCandidate
      || (wiring.cardId && wiring.cardId !== original.cardId)) fail(WIRING_BUSY);
  };
  let status = await fresh(original);
  const wiring = await readWiring();
  if (candidate) {
    if (!activationId || wiring?.state !== 'staged' || wiring.app !== 'Lightweaver'
      || wiring.activationId !== activationId || wiring.cardId !== status.cardId
      || wiring.raw?.bootedCandidate || wiring.raw?.discoveryActive
      || (wiring.projectFingerprint && wiring.projectFingerprint !== candidate.projectFingerprint)
      || (wiring.projectRevision != null && wiring.projectRevision !== candidate.projectRevision)) fail(WIRING_BUSY);
    if (status.capabilities?.controllerLease) {
      if (!selected(status)) fail(CHANGED);
      const result = await rollback(activationId);
      if (!result?.ok || result.state !== 'rolled-back' || result.activationId !== activationId) fail(WIRING_BUSY);
      status = await afterRestart(status, false);
      expectIdle(await readWiring());
    }
  } else {
    expectIdle(wiring);
  }
  status = await fresh(status);
  const result = await clearOnce(status);
  if (!result?.ok || result.accepted !== true || result.wifiPreserved !== true || result.requiresReboot !== true) fail(NO_CLEAR);
  return afterRestart(status, true);
}
