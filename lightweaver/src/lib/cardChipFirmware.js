import { switchTargetKey } from './cardTabs.js';
import { classifyFooterFirmwareStatus } from './footerFirmwareStatus.js';

// Same freshness window as the Control panel. No persistent picker or
// account version, and no carried-over result from a previous selection.
export const CHIP_FRESH_MS = 35000;

export function chipFirmware(tab, link, release, now = Date.now(), row) {
  if (!tab || tab.firstCheck || tab.wifiPending || tab.restarting || row?.stale
    || !['on', 'problem'].includes(tab.dot)) return null;
  const { id, answer, poll } = tab;
  let reading;
  if (tab.isLive) {
    if (!switchTargetKey(link) || link.card.id !== id || !link.host || link.handoffCorrelation || link.missedPings
      || (link.expectedCard?.id && link.expectedCard.id !== id)) return null;
    reading = link.readiness;
    if (reading.ok === false || (link.card.buildId && link.card.buildId !== reading.buildId)
      || (link.card.buildNumber && link.card.buildNumber !== reading.buildNumber)) return null;
  } else {
    const station = poll?.station;
    if (!answer?.reachable || !answer.exact || answer.cardId !== id || !answer.bootId || !answer.host
      || !station?.exactWrites || station.wifiPending || station.incompatible
      || station.id !== id || station.bootId !== answer.bootId || station.host !== answer.host
      || tab.record?.id !== id || tab.record.host !== answer.host || poll.missed || poll.bootId !== answer.bootId
      || !Number.isFinite(poll.checkedAt) || now < poll.checkedAt || now - poll.checkedAt > CHIP_FRESH_MS) return null;
    reading = { bootId: answer.bootId, buildId: answer.buildId, buildNumber: answer.firmwareBuild,
      firmwareVersion: answer.displayFirmwareVersion, controller: answer.controller, firmwareReviewBlocked: answer.firmwareReviewBlocked };
  }
  const { buildNumber: build, buildId, bootId, firmwareVersion } = reading;
  if (typeof bootId !== 'string') return null;
  if (row && (row.id !== id || (row.buildNumber && row.buildNumber !== build)
    || (row.bootLabel && !bootId.toUpperCase().startsWith('BOOT-' + row.bootLabel + '-')))) return null;
  const version = typeof firmwareVersion === 'string' && /^\d+\.\d+\.\d+$/.test(firmwareVersion) ? firmwareVersion : '';
  const verdict = classifyFooterFirmwareStatus(reading, release);
  const numbered = Number.isSafeInteger(build) && build > 0;
  if (!numbered && (!tab.isLive || verdict.state !== 'legacy')) return null;
  const update = !row?.busy && !reading.controller?.busy && !reading.safeMode && !reading.provisionalSetup
    && !reading.wiringProbation?.active && !reading.firmwareReviewBlocked && verdict.actionable;
  return { build: numbered ? build : null, version, buildId, bootId, update, latest: verdict.releaseBuildNumber };
}
