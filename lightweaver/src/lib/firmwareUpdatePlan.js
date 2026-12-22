// What installing will actually DO to the card in front of you.
//
// The install screen used to state only the firmware it was about to write. That
// answers "what is this?" but not the question an owner is really asking, which
// is "am I changing anything, and in which direction?" — and installing is never
// free: it wipes the card's Wi-Fi, its piece and its settings every time, even
// when the firmware being written is the one already on it.
//
// Both numbers are the same quantity: the card compiles in LW_BUILD_NUMBER and
// the signed manifest carries buildNumber, each the commit count of the same
// build lineage. So they compare as plain integers. A 0 or missing number means
// the card predates numbered builds, and then only "is it the same build id"
// can honestly be answered.
//
// The one rule: never imply knowledge that is not there. A card this browser has
// never met has an UNKNOWN current firmware, and the screen must say so rather
// than quietly showing only the target and letting it read as the answer.

import { isLocalCardHost } from './cardConnection.js';
import { isCardTransportConnected } from './cardConnectionFlow.js';
import { classifyCardReadiness } from './cardReadiness.js';

function buildNumberOf(source) {
  const value = Number(source?.buildNumber);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

// `/api/status` publishes updater support inside the canonical capabilities
// envelope. A similarly named top-level object is not authority to expose a
// network mutation path.
export function cardSupportsNetworkFirmwareUpdate(readiness = {}) {
  const capability = readiness?.capabilities?.firmwareUpdate;
  return capability?.version === 1
    && capability.network === true
    && readiness.firmwareUpdateReady !== false;
}

// A factory card cannot accept ordinary lighting commands, but its firmware
// updater can independently report that it is ready. Admit that one narrow
// update door only from the link's current, exact status envelope. The normal
// command-ready update path remains separate, including its USB fallback when
// firmwareUpdateReady is temporarily false.
export function factoryCardReadyForNetworkFirmwareUpdate(link = {}, {
  bridge = null,
  bridgePageOpen = false,
} = {}) {
  if (!isCardTransportConnected(link) || !isLocalCardHost(link.host)
    || !link.readiness || !link.card || link.requiresStableRevalidation) return false;
  const status = link.readiness;
  const classified = classifyCardReadiness(status, {
    expectedCard: link.expectedCard || link.card,
    expectedCardId: link.card.id || link.card.cardId || '',
  });
  if (classified.state !== 'blank' || classified.runtimePhase !== 'factory'
    || classified.commandReady !== false || classified.firmwareUpdateReady !== true
    || !classified.bootId || classified.bootId !== link.validatedBootId
    || classified.cardId !== (link.card.id || link.card.cardId)
    || classified.firmwareVersion !== link.card.firmwareVersion
    || classified.buildId !== link.card.buildId
    || !cardSupportsNetworkFirmwareUpdate(status)) return false;
  if (link.state === 'connected-bridge') {
    if (!bridgePageOpen || !bridge?.verified || bridge.host !== link.host
      || !Number.isSafeInteger(link.bridgeLifecycle)
      || bridge.lifecycle !== link.bridgeLifecycle) return false;
  }
  return true;
}

// Software authorization arrived after the preserving network updater. Keep
// this as a separate advertised bit so Studio sends older cards without it to
// the preserving USB update path.
export function cardSupportsSoftwareFirmwareUpdateGrant(readiness = {}) {
  const capability = readiness?.capabilities?.firmwareUpdate;
  return capability?.version === 1
    && capability.network === true
    && capability.softwareGrant === true;
}

export function normalizeFirmwareUpdateCard(card = null) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return null;
  const id = String(card.id || card.cardId || '').trim().toLowerCase();
  return { ...card, id, cardId: id };
}

function buildIdOf(source) {
  return String(source?.buildId || '').trim().toLowerCase();
}

function versionOf(source) {
  return String(source?.firmwareVersion || '').trim();
}

function stableSemverOf(source) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(versionOf(source));
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function compareStableSemver(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

// Development images use a non-release identity. A strictly newer version
// can warn about going backwards, never prove that an image is signed or
// equal to a release. Numbered and unversioned cards keep their own rules.
export function developmentFirmwareAheadOfRelease(installed, available) {
  if (typeof installed?.buildId !== 'string' || buildIdOf(installed) !== 'dev'
    || (installed.buildNumber != null && installed.buildNumber !== 0)
    || typeof available?.buildId !== 'string' || !/^[0-9a-f]{40}$/.test(available.buildId)
    || !Number.isSafeInteger(available.buildNumber) || available.buildNumber < 1
    || typeof installed.firmwareVersion !== 'string' || typeof available.firmwareVersion !== 'string') return false;
  const running = stableSemverOf(installed);
  const published = stableSemverOf(available);
  return Boolean(running && published && compareStableSemver(running, published) > 0);
}

/**
 * A short label for one firmware: "Build 1092", or the short revision when the
 * build predates numbered builds, or '' when nothing is known.
 */
export function firmwareLabel(source) {
  const number = buildNumberOf(source);
  if (number) return `Build ${number}`;
  const buildId = buildIdOf(source);
  return buildId ? `Build ${buildId.slice(0, 12)}` : '';
}

/**
 * Compare what the card is running with what is about to be installed.
 *
 *   state: 'unknown'  — this browser has never heard from this card
 *          'same'     — the card is already running this exact build
 *          'update'   — the available build is newer
 *          'downgrade'— the available build is older than the card's
 *          'sideways' — both known, neither number comparable, ids differ
 *
 * `installedLabel` / `availableLabel` are ready to print. `headline` is the one
 * sentence the install screen shows; `caution` is the part that must not be
 * lost — installing erases the card whichever direction it goes.
 */
export function describeFirmwareUpdate({ installed = null, available = null } = {}) {
  const availableLabel = firmwareLabel(available);
  const installedLabel = firmwareLabel(installed);
  const caution = 'Either way this erases the card\'s Wi-Fi, its piece and its settings.';

  if (!availableLabel) {
    return { state: 'unknown', installedLabel: '', availableLabel: '', headline: '', caution };
  }
  // The official line already names the release. Headlines here use Build only
  // so a stale remembered VERSION cannot contradict it.
  const target = availableLabel;

  if (!installedLabel) {
    return {
      state: 'unknown',
      installedLabel: '',
      availableLabel,
      headline: `Studio does not know what firmware is on this card yet. This installs ${target}.`,
      caution,
    };
  }

  const installedNumber = buildNumberOf(installed);
  const availableNumber = buildNumberOf(available);
  const sameId = buildIdOf(installed) && buildIdOf(installed) === buildIdOf(available);

  if (sameId || (installedNumber && installedNumber === availableNumber)) {
    return {
      state: 'same',
      installedLabel,
      availableLabel,
      headline: 'This card is already on the official firmware. Installing again changes nothing about the firmware.',
      caution,
    };
  }
  if (installedNumber && availableNumber) {
    const newer = availableNumber > installedNumber;
    return {
      state: newer ? 'update' : 'downgrade',
      installedLabel,
      availableLabel,
      headline: newer
        ? `This card is on ${installedLabel}. This updates it to ${target}.`
        : `This card is on ${installedLabel}, which is NEWER than the ${availableLabel} available here. Installing takes it backwards.`,
      caution,
    };
  }
  const installedSemver = (installed?.source === 'usb-flash' || developmentFirmwareAheadOfRelease(installed, available))
    ? stableSemverOf(installed) : null;
  const availableSemver = stableSemverOf(available);
  const semverDirection = installedSemver && availableSemver
    ? compareStableSemver(installedSemver, availableSemver)
    : 0;
  if (semverDirection !== 0) {
    const newer = semverDirection < 0;
    return {
      state: newer ? 'update' : 'downgrade',
      installedLabel,
      availableLabel,
      headline: newer
        ? `This card is on ${installedLabel}. This updates it to ${target}.`
        : `This card is on ${installedLabel}, which is NEWER than the ${availableLabel} available here. Installing takes it backwards.`,
      caution,
    };
  }
  // One side has no number to compare — say what changes without claiming a
  // direction that cannot be proven.
  return {
    state: 'sideways',
    installedLabel,
    availableLabel,
    headline: `This card is on ${installedLabel}. This replaces it with ${target}.`,
    caution,
  };
}

/**
 * Pick the most trustworthy account of what the card is running.
 *
 * A live link beats a remembered one, and a remembered identity only counts when
 * it is the SAME card that is plugged in — otherwise the screen would report the
 * last card's firmware for the one on the desk, which is worse than saying
 * nothing. `hardware.cardId` comes from the USB inspection.
 */
export function resolveInstalledFirmware({ linkedCard = null, rememberedCard = null, hardware = null } = {}) {
  const plugged = String(hardware?.cardId || '').trim().toLowerCase();
  const matches = (candidate) => {
    if (!candidate || !firmwareLabel(candidate)) return false;
    if (!plugged) return true;
    const id = String(candidate.id || candidate.cardId || '').trim().toLowerCase();
    return !id || id === plugged;
  };
  if (['usb-flash', 'usb-runtime'].includes(hardware?.source) && matches(hardware)) return hardware;
  if (matches(linkedCard)) return linkedCard;
  if (matches(rememberedCard)) return rememberedCard;
  return null;
}
