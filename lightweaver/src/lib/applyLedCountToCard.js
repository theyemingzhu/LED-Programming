import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import {
  BENCH_DEFAULT_PORT_PIXELS, BENCH_MAX_MILLIAMPS, BENCH_PROJECT_ID, BENCH_PROJECT_REVISION,
  buildBenchConfig, isBenchProjectEvidence, isUncountedDiscoveryHeadroom,
} from './benchConfig.js';
import { projectSkeletonFromCardStatus } from './discoveryCommit.js';
import {
  pushConfigToCard,
  withCardReadRetry,
  cardGaveNoAnswer,
  cardPixelAllocationNeedsTest,
  assertCardPixelAllocationCanBeTested,
  CardPushError,
  readCardFirmwareInfoEnvelope,
  readCardStatusEnvelope,
  shouldDirectApplyLedCountChange,
} from './cardPushClient.js';
import { reconcileWiringToStrips } from './wiringModel.js';
import { getCardWiringStatus } from './cardWiringSafety.js';
import { getCardLinkState } from './cardLink.js';
import { assertCardOutputCapacity } from './cardHardwareContract.js';

function currentLinkTransport() {
  try { return getCardLinkState()?.transport || undefined; } catch { return undefined; }
}
import { PORT_ROLE_STRIP } from './portRoles.js';

function isOnlyLedLengthChange(current = {}, runtimePackage = {}) {
  const target = runtimePackage.config || runtimePackage;
  const before = current.outputs;
  const after = target.led?.outputs;
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length || !before.length) return false;
  if (String(current.ledType || current.led?.type || '') !== String(target.led?.type || '')) return false;
  if (Number(current.maxMilliamps ?? current.led?.maxMilliamps) !== Number(target.led?.maxMilliamps)) return false;
  let changed = 0;
  for (let index = 0; index < before.length; index += 1) {
    const live = before[index];
    const next = after[index];
    const liveSegments = live?.segments;
    const nextSegments = next?.segments;
    if (!live?.id || live.id !== next?.id || Number(live.pin ?? live.gpio) !== Number(next.pin)
      || !Array.isArray(liveSegments) || !Array.isArray(nextSegments) || liveSegments.length !== nextSegments.length) return false;
    for (let segment = 0; segment < liveSegments.length; segment += 1) {
      if (!liveSegments[segment]?.id || liveSegments[segment].id !== nextSegments[segment]?.id
        || (liveSegments[segment].direction || 'forward') !== (nextSegments[segment].direction || 'forward')) return false;
    }
    if (Number(live.pixels) !== Number(next.pixels)) changed += 1;
  }
  return changed === 1;
}

function isLiveBenchHeadroom(status = {}) {
  const outputs = status.outputs;
  return (status.projectId || status.piece?.id) === BENCH_PROJECT_ID
    && Array.isArray(outputs) && outputs.length > 0
    && outputs.every(output => Number(output.pixels) === BENCH_DEFAULT_PORT_PIXELS);
}

function sameOutputEvidence(left = [], right = []) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((output, index) => {
    const other = right[index];
    if (!output?.id || output.id !== other?.id || Number(output.pin) !== Number(other.pin)
      || Number(output.pixels) !== Number(other.pixels)) return false;
    const segments = output.segments;
    const otherSegments = other.segments;
    return Array.isArray(segments) && Array.isArray(otherSegments)
      && segments.length === otherSegments.length
      && segments.every((segment, part) => segment?.id && segment.id === otherSegments[part]?.id
        && Number(segment.count) === Number(otherSegments[part]?.count)
        && (segment.direction || 'forward') === (otherSegments[part]?.direction || 'forward'));
  });
}

function joinExactCountEvidence(status = {}, firmware = {}) {
  if (!status.cardId || status.cardId !== firmware.cardId
    || !status.bootId || status.bootId !== firmware.bootId
    || !Number.isSafeInteger(status.buildNumber) || status.buildNumber !== firmware.buildNumber
    || !firmware.buildId || !firmware.firmwareVersion
    || status.projectRevision !== firmware.projectRevision
    || !status.projectFingerprint || status.projectFingerprint !== firmware.projectFingerprint
    || status.provisionalSetup !== firmware.provisionalSetup
    || status.led?.type !== firmware.ledType
    || status.led?.colorOrder !== firmware.outputColor?.colorOrder
    || Number(status.maxMilliamps) !== Number(firmware.maxMilliamps)
    || !sameOutputEvidence(status.outputs, firmware.outputs)) return null;
  return {
    ...status,
    ledType: firmware.ledType,
    outputColor: firmware.outputColor,
    controls: firmware.controls,
    led: { ...status.led, brightnessLimit: firmware.led?.brightnessLimit },
  };
}

function countedBenchPackage(status, { pixels, pin }) {
  const live = Array.isArray(status.outputs) ? status.outputs : [];
  if ((status.projectId || status.piece?.id) !== BENCH_PROJECT_ID || status.projectRevision !== BENCH_PROJECT_REVISION
    || !status.projectFingerprint || live.length !== 1
    || (status.provisionalSetup !== true && !isLiveBenchHeadroom(status))) return null;
  const output = live[0];
  const gpio = Number(output.pin ?? output.gpio);
  if (gpio !== Number(pin ?? gpio) || output.id !== `bench-${gpio}`
    || output.segments?.length !== 1 || output.segments[0]?.id !== `bench-${gpio}-full`
    || output.segments[0]?.direction !== 'forward') return null;
  const controls = status.controls;
  const encoder = controls?.encoder;
  const currentLimit = Number(status.maxMilliamps);
  const colorOrder = status.outputColor?.colorOrder;
  if (!encoder || !Number.isSafeInteger(currentLimit) || currentLimit < 100
    || currentLimit > BENCH_MAX_MILLIAMPS || !colorOrder || !status.ledType) return null;
  const built = buildBenchConfig([{ pin: gpio, role: PORT_ROLE_STRIP, pixelCount: pixels }], {
    pixelsPerPort: { [gpio]: pixels },
    ledType: status.ledType,
    colorOrder,
    maxMilliamps: currentLimit,
    brightnessLimit: status.led?.brightnessLimit,
    controls: {
      encoder: {
        a: encoder.a, b: encoder.b, press: encoder.press,
        alternatePress: encoder.configuredAlternatePress,
        rotateDirection: encoder.rotateDirection,
        brightnessStep: encoder.brightnessStep,
      },
      previous: controls.previous, next: controls.next, blackout: controls.blackout,
      brightness: controls.brightnessAnalog, statusLed: controls.statusLed,
    },
    maxPixels: status.limits?.pixels,
  });
  if (!built.config || built.totalPixels !== Number(pixels)) return null;
  return { format: 'lightweaver-card-runtime-package', config: built.config };
}

export function projectForTypedLedCount(project = {}) {
  const strips = Array.isArray(project.strips) && project.strips.length
    ? project.strips
    : (Array.isArray(project.layout?.strips) ? project.layout.strips : []);
  const wiring = reconcileWiringToStrips(project.wiring || project.layout?.wiring, strips);
  const typedPixels = strips.reduce((sum, strip) => {
    const count = Math.trunc(Number(strip?.pixelCount ?? strip?.pixels?.length) || 0);
    return sum + (count > 0 ? count : 0);
  }, 0);
  const configured = Array.isArray(project.standaloneController?.outputs)
    ? project.standaloneController.outputs
    : [];
  const outputs = typedPixels > 0 && configured.length === 1
    ? [{ ...configured[0], pixels: typedPixels }]
    : configured;
  return {
    ...project,
    strips,
    wiring,
    standaloneController: {
      ...(project.standaloneController || {}),
      outputs,
    },
  };
}

export function cardStatusWithPixelCount(status = {}, { pixels, pin } = {}) {
  const count = Math.trunc(Number(pixels));
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error('LED count must be a positive whole number.');
  }
  const outputs = Array.isArray(status.outputs) ? status.outputs : [];
  const live = outputs.filter(output => Math.trunc(Number(output?.pixels) || 0) > 0);
  const targetPin = pin == null || pin === ''
    ? (live.length === 1 ? Number(live[0].pin ?? live[0].gpio) : null)
    : Number(pin);
  if (!Number.isFinite(targetPin)) {
    throw new Error('Say which GPIO when the card has more than one strip.');
  }
  const target = live.find(output => Number(output.pin ?? output.gpio) === targetPin);
  if (!target) throw new Error(`No strip on GPIO ${targetPin}.`);
  const segments = Array.isArray(target.segments) ? target.segments : [];
  if (segments.length > 1) {
    throw new Error('This output is split into more than one run. That is a wiring change, not a length change.');
  }
  const nextOutputs = outputs.map(output => {
    if (Number(output.pin ?? output.gpio) !== targetPin) return output;
    const nextSegments = segments.length === 1
      ? [{ ...segments[0], count }]
      : [{ id: `${output.id || 'out'}-full`, count, direction: 'forward' }];
    return { ...output, pixels: count, count, segments: nextSegments };
  });
  const total = nextOutputs.reduce((sum, output) => sum + Math.trunc(Number(output.pixels) || 0), 0);
  return {
    ...status,
    outputs: nextOutputs,
    led: { ...(status.led || {}), pixels: total },
  };
}

export function projectFromCountedCardStatus(status = {}, options = {}) {
  const counted = cardStatusWithPixelCount(status, options);
  const skeleton = projectSkeletonFromCardStatus(counted);
  return {
    projectId: String(status.projectId || status.piece?.id || ''),
    projectName: String(status.piece?.name || 'Lightweaver Piece'),
    strips: skeleton.strips,
    patchBoard: skeleton.patchBoard,
    wiring: { ...skeleton.wiring, locked: false, verified: false },
    standaloneController: {
      outputs: skeleton.outputs,
      led: {
        type: counted.led?.type || skeleton.led?.type,
        colorOrder: counted.led?.colorOrder,
        maxMilliamps: counted.led?.maxMilliamps ?? counted.maxMilliamps ?? skeleton.led?.maxMilliamps,
        outputGammaEnabled: counted.led?.outputGammaEnabled,
        outputGammaValue: counted.led?.outputGammaValue,
        calibration: counted.led?.calibration,
        ...skeleton.led,
      },
      defaultLook: { patternId: status.currentPatternId || 'aurora' },
    },
  };
}

// The address may answer for a different card by the time the reads finish.
// Keep the temporary setup that the worker actually selected as the target.
function sameSetup(expected, actual) {
  return Boolean(expected?.cardId && expected.bootId && isBenchProjectEvidence(actual)
    && actual.cardId === expected.cardId && actual.bootId === expected.bootId
    && (!expected.projectId || (actual.projectId || actual.piece?.id) === expected.projectId)
    && (!expected.projectFingerprint || actual.projectFingerprint === expected.projectFingerprint)
    && (expected.projectRevision == null || actual.projectRevision === expected.projectRevision));
}

// Only a positive project replacement followed by a positive card receipt
// allows Setup to turn the strip on and clear the worker's input.
export async function applySetupLedCount({
  host, pixels, pin, status, expectedSetup, stillCounting, applyCardParts, writeCount = applyLedCountOnCard,
}) {
  if (!host || !stillCounting() || !sameSetup(expectedSetup, status || expectedSetup)) {
    return { applied: false, message: 'Reconnect this card before setting the count.' };
  }
  const nextStatus = cardStatusWithPixelCount(status || expectedSetup, { pixels, pin });
  if (isUncountedDiscoveryHeadroom(nextStatus)) {
    return { applied: false, message: `For exactly ${pixels} lights, set the strip’s LED count in Layout. Setup uses that number for testing.` };
  }
  const edit = await applyCardParts(projectSkeletonFromCardStatus(nextStatus), nextStatus, { canApply: stillCounting });
  if (edit?.ok !== true) {
    return { applied: false, message: 'Studio couldn’t set the count. Nothing was sent to the card. Check the strip in Layout.' };
  }
  const written = stillCounting()
    ? await writeCount({ host, pixels, pin, expectedSetup, stillCounting })
    : null;
  if (written?.applied === true || written?.reason === 'already-set') return { ...written, confirmed: true };
  const checkWiring = ['not-a-length-change', 'wiring-candidate-active', 'requires-light-test', 'staged-candidate'].includes(written?.reason);
  const next = checkWiring ? 'Check the wiring and test the lights.' : 'Reconnect this card and check the count.';
  return { applied: false, message: `The project shows ${pixels} lights in Studio. The card hasn’t confirmed that count. ${next}` };
}

function matchesCount(status, runtimePackage) {
  const config = runtimePackage?.config;
  return Boolean(status.outputReady !== false && status.outputInitialization?.ok !== false
    && config?.led?.outputs?.length && sameOutputEvidence(status.outputs, config.led.outputs)
    && (!config.projectFingerprint || status.projectFingerprint === config.projectFingerprint));
}

export function setupCountMatchesRestart(status, expectedSetup, runtimePackage) {
  return Boolean(expectedSetup?.cardId && status?.cardId === expectedSetup.cardId
    && status.bootId && status.bootId !== expectedSetup.bootId && matchesCount(status, runtimePackage));
}

export async function applyTypedLedCountToCard({
  host,
  project,
  runtimePackage: suppliedRuntimePackage,
  expectedEvidence,
  expectedSetup,
  stillCounting,
  canApply,
  pushConfig = pushConfigToCard,
  readEvidence = readCardStatusEnvelope,
  retry = {},
  transport = currentLinkTransport(),
} = {}) {
  if (!host) return { applied: false, reason: 'disconnected' };
  const runtimePackage = suppliedRuntimePackage || buildCardRuntimePackageFromProject(projectForTypedLedCount(project));
  let evidence;
  try {
    evidence = await withCardReadRetry(() => readEvidence({ host, transport }), retry);
  } catch {
    return { applied: false, reason: 'unreachable' };
  }
  if (canApply && !canApply(evidence)) return { applied: false, reason: 'status-changed' };
  if (expectedSetup && (!sameSetup(expectedSetup, evidence) || (stillCounting && !stillCounting()))) {
    return { applied: false, reason: 'status-changed' };
  }
  if (expectedEvidence && (evidence.cardId !== expectedEvidence.cardId
    || evidence.bootId !== expectedEvidence.bootId
    || evidence.buildNumber !== expectedEvidence.buildNumber
    || evidence.projectFingerprint !== expectedEvidence.projectFingerprint
    || !sameOutputEvidence(evidence.outputs, expectedEvidence.outputs))) {
    return { applied: false, reason: 'status-changed' };
  }
  // Re-entering a verified count can still light the strip without a write.
  // A generic refusal to resize is not proof that the count already matches.
  if (expectedSetup && expectedEvidence && evidence.outputReady === true && matchesCount(evidence, runtimePackage)) {
    return { applied: false, reason: 'already-set', runtimePackage };
  }
  if (!shouldDirectApplyLedCountChange(evidence, runtimePackage)
    || !isOnlyLedLengthChange(evidence, runtimePackage)) {
    return { applied: false, reason: 'not-a-length-change' };
  }
  assertCardOutputCapacity(runtimePackage, evidence);
  assertCardPixelAllocationCanBeTested(evidence, runtimePackage);
  if (cardPixelAllocationNeedsTest(evidence, runtimePackage)) {
    return { applied: false, reason: 'requires-light-test' };
  }
  let result;
  let uncertainReply;
  try {
    result = await pushConfig(runtimePackage, {
      host,
      transport,
      ...(expectedSetup ? { expectedCardId: expectedSetup.cardId } : {}),
      ...(canApply ? { canApply } : {}),
      reboot: 'if-needed',
      autoDiscover: false,
    });
  } catch (error) {
    if (error?.reason === 'requires-light-test') return { applied: false, reason: 'requires-light-test' };
    // A length change saves and restarts the card at once, and the reply is
    // what a restarting card loses. That is not "did not answer": read the
    // card back through its restart and accept it if it holds the new count
    // (F-E2, todo/plans/false-failures.md). A refusal still fails as before.
    if (!cardGaveNoAnswer(error) || error?.delivery === 'not-sent' || error?.delivery === 'rejected') throw error;
    uncertainReply = error;
  }
  if (result?.state === 'staged' || result?.requiresConfirmation === true) {
    return { applied: false, reason: 'staged-candidate', result, runtimePackage };
  }
  if (expectedSetup && !uncertainReply) {
    if (result?.ok !== true || result.saved === false || result.accepted === false) {
      return { applied: false, reason: 'count-unconfirmed' };
    }
    // The HTTP client also returns a bare OK for an unreadable reply. Check
    // the actual output once, without another write. Restart has its own check.
    if (result.saved !== true && !result.rebooting && !result.requiresReboot) {
      const after = await readEvidence({ host, transport }).catch(() => null);
      if (after?.cardId !== expectedSetup.cardId || after.bootId !== expectedSetup.bootId
        || after.outputReady !== true || !matchesCount(after, runtimePackage)) {
        return { applied: false, reason: 'count-unconfirmed' };
      }
    }
  }
  const expectOutputProof = evidence.pixelCapacity?.candidateRollback === true;
  if (uncertainReply || (expectOutputProof && (result?.requiresReboot || result?.rebooting))) {
    const config = runtimePackage.config || runtimePackage;
    const wanted = Number(config?.led?.pixels) || 0;
    const deadline = Date.now() + 45000;
    let landed = false;
    for (let attempt = 0; !landed && Date.now() < deadline; attempt += 1) {
      if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 1000));
      const after = await readEvidence({ host, transport }).catch(() => null);
      if (!after || (evidence.cardId && after.cardId !== evidence.cardId)
          || (evidence.buildId && after.buildId !== evidence.buildId)) continue;
      if (expectOutputProof && (!after.bootId || after.bootId === evidence.bootId)) continue;
      if (after.outputInitialization?.ok === false) {
        throw new CardPushError('count-output-not-ready', after.outputInitialization.message || 'The card could not initialize the saved LED count.');
      }
      const pixels = Number(after?.led?.pixels ?? after?.pixels);
      landed = wanted > 0 && pixels === wanted && after.outputReady !== false;
      if (expectOutputProof) landed = landed && after.outputReady === true && after.outputDriverReady === true
        && Number(after.pixelCapacity?.allocatedBoot) >= wanted
        && sameOutputEvidence(after.outputs, config.led.outputs)
        && (!config.projectFingerprint || after.projectFingerprint === config.projectFingerprint);
    }
    if (!landed) throw uncertainReply || new CardPushError('count-readback', 'The card did not verify the saved count and working outputs after restarting.');
    if (uncertainReply) result = { ok: true, rebooting: true, replyLost: true };
  }
  return { applied: true, result, runtimePackage };
}

export async function applyLedCountOnCard({
  host,
  pixels,
  pin,
  readStatus = readCardStatusEnvelope,
  readFirmwareInfo = readCardFirmwareInfoEnvelope,
  readWiring = getCardWiringStatus,
  // A quiet card is asked again (3 tries, 3 s apart) before Studio says it
  // did not take the count. todo/plans/false-failures.md, sweep item S2.
  retry = {},
  // The card link's own route. Forcing 'direct' here meant that on the hosted
  // https Studio the browser blocked every read before it left the page, so
  // the card never saw the request and the owner read "the card did not take
  // it" (real card, 2026-11-21; F-E2 in todo/plans/false-failures.md).
  transport = currentLinkTransport(),
  ...rest
} = {}) {
  if (!host) return { applied: false, reason: 'disconnected' };
  let wiring;
  try {
    wiring = await withCardReadRetry(() => readWiring({ host, transport }), retry);
  } catch {
    return { applied: false, reason: 'wiring-unreachable' };
  }
  if (wiring?.state !== 'known-good' || wiring?.hasCandidate === true) {
    return { applied: false, reason: 'wiring-candidate-active' };
  }
  let status;
  try {
    status = await withCardReadRetry(() => readStatus({ host, transport }), retry);
  } catch {
    return { applied: false, reason: 'unreachable' };
  }
  if (wiring.cardId && status.cardId && wiring.cardId !== status.cardId) {
    return { applied: false, reason: 'wrong-card' };
  }
  if (rest.expectedSetup && !sameSetup(rest.expectedSetup, status)) {
    return { applied: false, reason: 'status-changed' };
  }
  if ((status.projectId || status.piece?.id) === BENCH_PROJECT_ID
    && (status.provisionalSetup === true || isLiveBenchHeadroom(status))) {
    let firmware;
    try {
      firmware = await withCardReadRetry(() => readFirmwareInfo({ host, transport }), retry);
    } catch {
      return { applied: false, reason: 'firmware-unreachable' };
    }
    const exact = joinExactCountEvidence(status, firmware);
    if (!exact) return { applied: false, reason: 'firmware-evidence-mismatch' };
    const runtimePackage = countedBenchPackage(exact, { pixels, pin });
    if (!runtimePackage) return { applied: false, reason: 'bench-evidence-incomplete' };
    return applyTypedLedCountToCard({ host, runtimePackage, expectedEvidence: exact, retry, transport, ...rest });
  }
  const project = projectFromCountedCardStatus(status, { pixels, pin });
  return applyTypedLedCountToCard({ host, project, retry, transport, ...rest });
}
