// Optional config negotiation. No grant, project or playback can be inferred
// from the proposed config. Only the firmware knows the entire persisted file.
import { supportsExactCardWrites } from './cardExactWrites.js';
import { activeCardUpdateState } from './cardLifecycle.js';
import { canControlCard, cardControlBinding, getCardController } from './cardController.js';
import { cardReportsNoTouch } from './cardNeedsTouch.js';
import { cardSwitchPending } from './cardSwitch.js';
import { CARD_FIRMWARE_DEFAULTS } from './cardStoragePayload.js';
import { wifiJoinPending } from './wifiJoinPending.js';

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const revision = value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff;
const sameFloat = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.fround(a) === Math.fround(b);
const ready = status => status?.app === 'Lightweaver' && status.capabilities?.liveLookSave === 1
  && supportsExactCardWrites(status) && status.knownGoodProject === true && status.commandReady === true
  && status.outputReady === true && status.playbackReady === true && status.runtimePhase === 'ready'
  && !status.safeMode && !status.provisionalSetup && !status.hasCandidate && !status.wiringProbation?.active
  && !status.productionJobId && !status.productionJobDigest && !wifiJoinPending(status.wifi)
  && !activeCardUpdateState(status.firmwareUpdate);

function simpleLook(config) {
  if (!hash(config?.projectFingerprint) || !revision(config.projectRevision) || !config.piece?.id
    || typeof config.startupPatternId !== 'string' || !config.startupPatternId
    || !Array.isArray(config.zones) || !config.zones.length || !Array.isArray(config.looks)
    || !config.looks.some(look => look?.id === config.startupPatternId)) return false;
  if (['patterns', 'timeline', 'playlist', 'zoneSets', 'shapeMap', 'recipes', 'productionJobId',
    'productionJobDigest', 'provisional'].some(key => Object.hasOwn(config, key))) return false;
  return config.looks.every(look => look?.id && ['procedural', 'preset', 'combo'].includes(look.mode ?? 'procedural')
    && !['nativeRecipe', 'recipe', 'zoneSet'].some(key => Object.hasOwn(look, key)));
}

function sameOutputs(current, outputs) {
  return Array.isArray(current) && Array.isArray(outputs) && outputs.length > 0 && current.length === outputs.length
    && outputs.every((output, index) => {
      const prior = current[index];
      if (!output?.id || prior?.id !== output.id || prior.pin !== output.pin || prior.pixels !== output.pixels
        || !Array.isArray(prior.segments) || !Array.isArray(output.segments)
        || !output.segments.length || prior.segments.length !== output.segments.length) return false;
      return output.segments.every((segment, i) => segment?.id && prior.segments[i]?.id === segment.id
        && prior.segments[i].count === segment.count && prior.segments[i].direction === (segment.direction ?? 'forward'));
    });
}

// Direct-save capabilities can allow hardware changes without staging. Those
// are still ordinary installs. Compare both fresh reports to the actual body.
export function sameLiveLookHardware(status, info, { led }) {
  const held = status?.led;
  const defaults = CARD_FIRMWARE_DEFAULTS.led;
  return !!(held && led && led.type && held.type === led.type && info.ledType === led.type
    && held.colorOrder === led.colorOrder && held.pixels === led.pixels && info.pixels === led.pixels
    && Number.isSafeInteger(led.maxMilliamps) && held.maxMilliamps === led.maxMilliamps && info.maxMilliamps === led.maxMilliamps
    && sameFloat(info.led?.brightnessLimit, led.brightnessLimit)
    && held.outputGammaEnabled === (led.outputGammaEnabled ?? defaults.outputGammaEnabled)
    && sameFloat(held.outputGammaValue, led.outputGammaValue ?? defaults.outputGammaValue)
    && ['red', 'green', 'blue'].every(key => sameFloat(held.calibration?.[key], led.calibration?.[key] ?? defaults.calibration[key]))
    && sameOutputs(status.outputs, led.outputs) && sameOutputs(info.outputs, led.outputs));
}

export function captureLiveLookSave(binding, config, getLink, getAuthority, { canApply, lookEdit } = {}) {
  if (!binding?.exactWritesRequired || binding.cardId !== binding.pairedCardId || !binding.bootId
    || !revision(binding.operationGeneration) || !binding.operationGeneration || !simpleLook(config)) return null;
  const before = getLink();
  const prior = before?.readiness;
  if (!ready(prior) || !prior.buildId || !prior.firmwareVersion || prior.projectId !== config.piece.id
    || !revision(prior.projectRevision) || !hash(prior.projectHead) || !hash(prior.projectFingerprint)
    || prior.projectHead === prior.projectFingerprint || prior.projectFingerprint === config.projectFingerprint) return null;
  const authority = getAuthority();
  if (authority?.transport !== 'direct-lna' || !authority.exactWritesRequired || !authority.ownerSessionId
    || authority.readOnlyPermission) return null;
  let capability = authority.ownerCapability;
  const { disconnectGeneration } = before;
  const { cardId, bootId, operationGeneration, host } = binding;
  const { projectId, projectHead, projectFingerprint, projectRevision, buildId, firmwareVersion } = prior;
  // A single installed pattern has no frame stream to renew its permission.
  // At the two-minute save, only the editor that still controls this exact
  // installation can renew an earlier write permission for the same head.
  const expired = !capability;
  if (expired && (!authority.ownerCapabilityExpectedHead || !cardReportsNoTouch(prior)
    || !binding.controlBinding || binding.switching || typeof canApply !== 'function'
    || lookEdit?.projectId !== projectId || typeof lookEdit.isCurrent !== 'function')) return null;
  const stillOwned = (link, parked) => {
    const owner = getCardController(cardId);
    return !cardSwitchPending() && !globalThis.document?.hidden && !owner.busy && owner.generation === binding.controlGeneration
      && binding.controlBinding === cardControlBinding(link) && (parked || canControlCard(link))
      && link.expectedCard?.id === cardId && (link.expectedCard.pickerSelectionId || '') === binding.pickerSelectionId;
  };
  const identified = report => ready(report) && report.cardId === cardId && report.bootId === bootId
    && report.buildId === buildId && report.firmwareVersion === firmwareVersion
    && (report.projectId ?? report.piece?.id) === projectId && (!report.piece?.id || report.piece.id === projectId);
  const matches = (report, status = false) => identified(report)
    && report.projectFingerprint === projectFingerprint && report.projectRevision === projectRevision
    && (status ? report.ok === true && report.projectHead === projectHead
      : report.projectHead === undefined || report.projectHead === projectHead);
  const current = (restart = false) => {
    const link = getLink();
    const parked = restart && authority.holdsRestartPermission?.(capability);
    return authority === getAuthority() && !authority.revoked && !authority.readOnlyPermission
      && (authority.ownerCapability === capability || parked) && authority.ownerCapabilityExpectedHead === projectHead
      && authority.host === host && authority.cardId === cardId && authority.bootId === bootId
      && authority.operationGeneration === operationGeneration && link?.state === 'connected-direct'
      && link.card?.id === cardId && (!link.expectedCard || link.expectedCard.id === cardId)
      && link.validatedBootId === bootId && link.host === host
      && !link.requiresStableRevalidation && !link.missedPings && !link.handoffCorrelation
      && link.operationGeneration === operationGeneration && link.disconnectGeneration === disconnectGeneration
      && matches(link.readiness, true) && (!expired || stillOwned(link, parked));
  };
  const installed = (report, patternId) => report?.cardId === cardId && report.bootId === bootId
    && report.projectId === projectId && report.projectRevision === config.projectRevision
    && report.projectFingerprint === config.projectFingerprint && patternId === config.startupPatternId;
  return {
    matches, current,
    renew: expired && (async (status, info) => {
      if (!current() || lookEdit.isCurrent() !== true || !cardReportsNoTouch(status) || !cardReportsNoTouch(info)
        || status.streaming !== false || status.studioStream) return false;
      // No controller intent. The transport cannot claim an idle card here.
      capability = await authority.issueOwnerCapability({ commissioningProof: 'owner-confirmed-physical-control',
        expectedProjectHead: projectHead, signal: AbortSignal.timeout(3000) });
      return Boolean(capability && current() && lookEdit.isCurrent() === true);
    }),
    headers: () => ({
      'X-Lightweaver-Live-Look': projectFingerprint,
      'X-Lightweaver-Expected-Head': projectHead,
      'X-Lightweaver-Owner-Session': authority.ownerSessionId,
      'X-Lightweaver-Operation-Generation': String(operationGeneration),
      'X-Lightweaver-Capability': capability,
    }),
    saved: reply => reply?.ok === true && reply.requiresReboot === false && reply.liveLookSaved === true
      && !reply.rebooting && !reply.requiresConfirmation && !reply.state && !reply.error
      && revision(reply.stateRevision) && reply.stateRevision > 0 && installed(reply, reply.patternId),
    reboot: reply => reply?.ok === true && reply.liveLookSaved === false && reply.requiresReboot === true
      && reply.cardId === cardId && reply.bootId === bootId && !reply.state && !reply.error && !reply.requiresConfirmation,
    observed: status => status?.ok === true && identified(status) && status.projectHead === projectHead
      && installed(status, status.currentPatternId),
  };
}
