import { cardControlBinding } from './cardController.js';
import { PHYSICAL_FRAME_BRIDGE_VERSION } from './cardFrameStream.js';
import { sameCountingRoute } from './stripDiscoveryRecovery.js';
import { beginStudioHardwareOperation } from './studioHardwareOperation.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { discoveryCardId } from './stripDiscoveryStore.js';
import { BENCH_PROJECT_ID, isBenchProjectEvidence } from './benchConfig.js';
import { isCountRestartCandidate, recordStatusRead, statusReadBefore } from './cardConnection.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { activeCardUpdateState } from './cardLifecycle.js';

export const COUNT_ORDER_UNSUPPORTED = 'Update the card software, then reopen the local card page to count lights in wiring order.';
export function countBridgeBlocker(transport, version) {
  return transport === 'bridge' && version > 0 && version < PHYSICAL_FRAME_BRIDGE_VERSION
    ? COUNT_ORDER_UNSUPPORTED : '';
}

// A route or a reload is never a request to light a strip. Only the setup
// button in this tab can pass a test across its navigation to discovery.
let pending = null;
export function discoveryTarget(link) {
  const binding = discoveryCardId(link) && cardControlBinding(link);
  return binding ? JSON.stringify([binding, link.host, link.transport, link.operationGeneration]) : '';
}

export function requestDiscoverySweep(link, now = Date.now()) {
  const target = discoveryTarget(link);
  pending = target ? { target, expires: now + 10_000 } : null;
}

export function consumeDiscoverySweep(target, now = Date.now()) {
  const request = pending;
  pending = null;
  return !!target && request?.target === target && request.expires > now;
}

// After an asynchronous controller claim, check both the exact selection
// and this action. A second gesture may already own a newer grant.
export async function startDiscoveryTest(target, { readLink, begin, screen, active, stream }) {
  const link = readLink();
  const changed = { ok: false, message: 'The card changed. Check the connection and try again.' };
  if (!target || !active() || target !== discoveryTarget(link)) return changed;
  const held = await begin(link, screen);
  if (!held.ok) return held;
  const current = () => target === discoveryTarget(readLink()) && held.current();
  if (!active() || !current()) {
    held.end();
    return changed;
  }
  const test = { ...held, current };
  if (!stream || link.transport !== 'direct') return test;

  // Counting uses a dedicated stream outside the lights director. While
  // it owns a route, poll that route rather than racing the same card's
  // other addresses. A genuine change still retires the test above.
  const finish = globalThis.window?.dispatchEvent && beginStudioHardwareOperation('discovery-count');
  const owner = { ...test, end() { finish?.(); held.end(); } };
  try {
    return await prepareCountStream(owner, link, active, stream);
  } catch (error) {
    owner.end();
    throw error;
  }
}

// The temporary counting layout has just restarted the card. The controller
// test protects the job, but the direct frame lease also needs a permission
// from this boot. Never reuse a pre-install grant or renew a replacement.
async function prepareCountStream(held, link, active, { permission, readAuthority, lost }) {
  const failure = { ok: false, message: 'Studio could not confirm permission to light this strip. Check the card and try again.' };
  if (!supportsExactCardWrites(link.readiness)) return held;

  const { host, validatedBootId: expectedBootId, operationGeneration } = link;
  const expectedCardId = link.card.id;
  const ask = async () => {
    try { return await permission(host, { socketOpen: false, expectedCardId, expectedBootId }); }
    catch { return false; }
  };
  const granted = await ask();
  const authority = readAuthority(host);
  const current = () => held.current() && authority?.exactWritesRequired === true
    && authority.cardId === expectedCardId && authority.bootId === expectedBootId
    && authority.operationGeneration === operationGeneration && readAuthority(host) === authority
    && !authority.readOnlyPermission && Boolean(authority.ownerCapability);
  if (!granted || !active() || !current()) { held.end(); return failure; }

  let stopped = false;
  let timer;
  const stopRenewing = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const schedule = () => {
    const remaining = authority.ownerCapabilityRemainingMs ?? 60000;
    timer = setTimeout(async () => {
      if (stopped || !active()) return;
      const renewed = current() && await ask();
      if (stopped || !active()) return;
      if (renewed && current()) schedule();
      else { stopRenewing(); lost(failure.message); }
    }, Math.max(1000, Math.min(30000, remaining / 2)));
  };
  schedule();
  return { ok: true, authority, current, stopRenewing, end() { stopRenewing(); held.end(); } };
}

// The light check can survive a boot change, but another project on the
// same card must never receive a frame made for the previous output order.
export function countSetupMatches(link, expected, layout) {
  const status = link?.readiness;
  return status?.playbackReady !== false && status?.outputReady !== false && status?.commandReady !== false
    && sameCountSetup(link, expected, layout);
}

// A starting card may be identified for a status read before it is
// ready for frames. Only countSetupMatches above authorizes playback.
export function sameCountSetup(link, expected, layout) {
  const status = link?.readiness;
  if (!expected || !discoveryTarget(link) || !sameCountingRoute(link, expected)
    || status.cardId !== expected.cardId || !isBenchProjectEvidence(status)
    || status.projectId !== BENCH_PROJECT_ID) return false;
  if (expected.projectRevision != null && status.projectRevision !== expected.projectRevision) return false;
  if (expected.projectFingerprint && status.projectFingerprint !== expected.projectFingerprint) return false;
  if (expected.projectHead && status.projectHead !== expected.projectHead) return false;
  return sameCountOutputs(status.outputs, layout, expected.projectFingerprint);
}

function sameCountOutputs(outputs, layout, fingerprint) {
  // Earlier software reports only the project fingerprint; if outputs
  // are present they must also agree, in order, with the frame builder.
  if (!Array.isArray(outputs) || !outputs.length) return Boolean(fingerprint);
  return outputs.length === layout?.length && outputs.every((out, index) =>
    out && layout[index] && (out.pin ?? out.gpio) === layout[index].pin && out.pixels === layout[index].count);
}

// A first reply that is already ready ends installer polling. Setup reads
// status again on entering revalidation. Only that exact candidate may use
// the first live answer, with all the same checks as the installer's poll.
const readyCountChecks = new WeakMap();
export function captureCountSetupRecheck(link, host, transport) {
  const check = readyCountChecks.get(link);
  if (!check || check.readLink() !== link || host !== link.host || transport !== 'direct') return;
  const started = performance.now();
  return status => {
    if (readyCountChecks.get(link) !== check) return;
    readyCountChecks.delete(link);
    const first = check.status;
    if (!check.waiting() || !status || status === first || statusReadBefore(status, started)
      || status.projectHead !== first.projectHead
      || (Number.isFinite(first.uptimeMs) && (!Number.isFinite(status.uptimeMs) || status.uptimeMs < first.uptimeMs))
      || (supportsExactCardWrites(first) && !supportsExactCardWrites(status))
      || (first.capabilities?.controllerLease && !status.capabilities?.controllerLease)) return;
    reportCountStatus({ host, transport }, check, link, started, status);
  };
}

// The installer already polls the selected station. Share each eligible GET
// once with the normal two-read boot check, never a POST result or a cached
// snapshot. A slow background ping need not hold up the first counting frames.
export async function readCountInstallStatus(options, check) {
  const before = check.readLink();
  const started = performance.now();
  return reportCountStatus(options, check, before, started, await check.read(options));
}

function reportCountStatus(options, check, before, started, status) {
  const { source, bench, readLink, selected, report, waiting } = check;
  if (options.transport !== 'direct' || source.transport !== 'direct' || options.host !== source.host
    || before !== readLink() || !selected() || before.disconnectGeneration !== source.disconnectGeneration
    || !source.expectedCard?.id || source.expectedCard.id !== source.readiness.cardId
    || before.expectedCard?.id !== source.expectedCard.id
    || before.expectedCard.pickerSelectionId !== source.expectedCard.pickerSelectionId) return status;

  const prior = source.readiness;
  if (!status?.bootId || status.bootId === source.validatedBootId || status.ok !== true || status.app !== 'Lightweaver'
    || status.cardId !== prior.cardId || !prior.buildId || status.buildId !== prior.buildId
    || status.buildNumber !== prior.buildNumber || !prior.firmwareVersion || status.firmwareVersion !== prior.firmwareVersion
    || (supportsExactCardWrites(prior) && !supportsExactCardWrites(status))
    || (prior.capabilities?.controllerLease && !status.capabilities?.controllerLease)
    || wifiJoinPending(status.wifi) || activeCardUpdateState(status.firmwareUpdate) || status.safeMode
    || status.runtimePhase !== 'ready' || status.knownGoodProject !== true || status.provisionalSetup !== true) return status;

  const { config, layout } = bench;
  if (status.projectId !== BENCH_PROJECT_ID || status.projectRevision !== config.projectRevision
    || !config.projectFingerprint || status.projectFingerprint !== config.projectFingerprint
    || !Array.isArray(status.outputs) || !status.outputs.length || !sameCountOutputs(status.outputs, layout)) return status;
  const target = discoveryTarget(source);
  const first = target && discoveryTarget(before) === target;
  const ready = status.commandReady === true && status.outputReady === true && status.playbackReady === true;
  if (!first && !(isCountRestartCandidate(before, source, status.bootId) && ready)) return status;
  report({ host: source.host, transport: 'direct', status: recordStatusRead(status, started) });
  if (first && ready && waiting) {
    const candidate = readLink();
    if (isCountRestartCandidate(candidate, source, status.bootId)) readyCountChecks.set(candidate, { ...check, status });
  }
  return status;
}

// A page can reload while its last light test is still protected. Only a
// fresh observation of this same card can enable the next deliberate test.
export function discoveryResumeBlocker(link, run, control, observed) {
  const setup = run?.session?.countSetup;
  if (!discoveryTarget(link) || run?.cardId !== link.card.id
    || cardControlBinding(observed) !== cardControlBinding(link)
    || observed.host !== link.host || observed.transport !== link.transport
    || !control || control.state === 'checking') {
    return 'Waiting for Studio to verify the card and its controls.';
  }
  if (!setup?.bootId || !countSetupMatches(link, setup, run.session.benchLayout)) {
    return 'Reconnect the card with the same counting setup to continue.';
  }
  if (control.busy || control.state === 'busy') {
    if (control.screen === 'Count lights') {
      const owner = control.label ? ` in ${control.label}` : '';
      return `Wait for the strip count${owner} to finish.`
        + (control.localOnly ? ' If you just reloaded, the previous test can stay protected for up to 15 seconds.' : '');
    }
    return control.label ? `Wait for the save or test in ${control.label} to finish.`
      : control.message || 'Wait for the save or test to finish.';
  }
  if (!['free', 'owned'].includes(control.state)) {
    return control.label ? `${control.label} has control. Wait for it to release the card.`
      : 'Take control of this card before continuing.';
  }
  return '';
}
