import { cardReportedLedCount, deriveCardLifecycle, studioTypedLedCount } from './cardLifecycle.js';
import { sanitizeProjectId } from './projectIdentity.js';
import { lifecycleLabel } from './projectLifecycle.js';
import { cardLooksUnreadable } from './cardLookReadState.js';
import { projectCopyKind } from './projectCopyLabel.js';
import { layoutBackupWarning } from './cardLayoutBackup.js';

// A direct or bridge ping can carry the raw firmware field. The Card page
// may still hold a different source from earlier in this very same boot.
function outputSource(reading) {
  const value = reading?.lwOutput?.sourceClass ?? reading?.outputSourceClass;
  return typeof value === 'string' ? value.trim() : '';
}

function playbackOf(r, status, verified) {
  if (!verified || r.safeMode) return { state: r.safeMode ? 'fault' : 'unknown', patternId: '', source: '' };
  const source = outputSource(r) || outputSource(status);
  const playlist = r.playlist || status?.playlist;
  const state = ['artnet', 'e131', 'external'].includes(source) ? 'externally-driven'
    : playlist?.playing === true ? 'playing' : playlist?.configured === true && playlist?.playing === false ? 'paused' : 'unknown';
  return { state, patternId: playlist?.patternId || r.currentPatternId || status?.currentPatternId || '', source };
}

// The save review is a separate page from installed controls. Keep its
// identity row on the same card evidence, even if a draft lists just the
// single pin used for discovery. An absent report is not a discovery count.
export function reviewCardOutputs(session, task) {
  if (task !== 'install-project' || !session?.capabilities?.installedControl
    || session.observation?.freshness !== 'current') return null;
  const outputs = session.installation?.outputs;
  return Array.isArray(outputs) && outputs.every(output => Number.isInteger(output?.pin)
    && Number.isSafeInteger(output?.pixels) && output.pixels > 0) ? outputs : [];
}

// A presentation of existing evidence, never a new transport or write gate.
export function deriveCardSessionView({ link = {}, project = null, lifecycle = null, status = null, projectLifecycle = null, layoutIssue = '' } = {}) {
  const life = lifecycle || deriveCardLifecycle({ link, project });
  const r = link.readiness || {};
  const current = ['connected-direct', 'connected-bridge'].includes(link.state)
    && Boolean(r.bootId) && life.exactCard && (!link.validatedBootId || link.validatedBootId === r.bootId);
  const freshness = current ? 'current' : r.bootId ? 'stale' : 'checking';
  const installedControl = current && life.commandReady && !r.safeMode
    && ['ready','project-mismatch','length-mismatch','content-mismatch'].includes(life.state);
  const id = sanitizeProjectId(project?.id || project?.projectId);
  const cardId = sanitizeProjectId(r.projectId);
  const fp = String(project?.fingerprint || project?.projectFingerprint || '').toLowerCase();
  const cardFp = String(r.projectFingerprint || '').toLowerCase();
  const freshStatus = status?.cardId === (r.cardId || link.card?.id) && status?.bootId === r.bootId ? status : null;
  // The project can change without a reboot. A separate status read may
  // supply the missing title only for the installation in the live reply.
  const sameInstallation = current && freshStatus && r.projectId
    && (freshStatus.projectId ?? freshStatus.piece?.id) === r.projectId
    && (!freshStatus.piece?.id || freshStatus.piece.id === r.projectId)
    && (r.projectRevision == null || freshStatus.projectRevision === r.projectRevision)
    && (!cardFp || String(freshStatus.projectFingerprint || '').toLowerCase() === cardFp)
    && (!r.projectHead || freshStatus.projectHead === r.projectHead);
  // A link can omit the wiring count. Use the Card page's read for both
  // the comparison and the row, only on this exact installation. A count
  // already supplied by the current link takes priority over an older read.
  const linkedCount = cardReportedLedCount(r);
  const checkedStatus = sameInstallation && /^[a-f0-9]{16,64}$/.test(cardFp) && Number.isSafeInteger(r.projectRevision)
    && r.projectRevision >= 0 && r.cardId && r.cardId === link.card?.id
    && r.identityValid !== false && freshStatus.identityValid !== false ? freshStatus : null;
  const readCount = cardReportedLedCount(checkedStatus);
  const cardCount = linkedCount || readCount;
  const outputs = Array.isArray(r.outputs) && r.outputs.length ? r.outputs
    : readCount && readCount === cardCount && Array.isArray(checkedStatus.outputs) ? checkedStatus.outputs : [];
  const studioCount = studioTypedLedCount(project);
  const countDiffers = life.state === 'length-mismatch'
    || (installedControl && id && id === cardId && studioCount > 0 && cardCount > 0 && studioCount !== cardCount);
  // A starter nobody has touched is not a draft: it holds no owner work.
  // starterPending survives a rename or a saved look, so the project
  // lifecycle must also still read 'New project' (no edits, nothing restored).
  const untouchedStarter = project?.layout?.starterPending === true
    && (!projectLifecycle || lifecycleLabel(projectLifecycle) === 'New project');
  let relationship = !project || untouchedStarter ? 'none' : 'unknown';
  if (untouchedStarter) { /* nothing to compare */ }
  // A recorded installation can still identify the project while Studio has
  // newer, unsent edits. Compare current evidence before the saved identity.
  else if (countDiffers || life.state === 'content-mismatch') relationship = 'differs';
  // L1: never "matches" while this card's look list could not be read whole.
  else if (life.exactProject && !cardLooksUnreadable(r.cardId || link.card?.id)) relationship = 'matches';
  else if (id && cardId && id !== cardId || fp && cardFp && fp !== cardFp) relationship = 'differs';
  // An exact playback match says nothing about the artwork in this document.
  const partial = projectCopyKind(project) === 'card-partial';
  const changedDomains = countDiffers ? ['wiring'] : [];
  const installationState = r.safeMode ? 'recovery' : r.provisionalSetup ? 'provisional'
    : link.cardBlank === true ? 'empty' : r.knownGoodProject === true ? 'installed' : 'unknown';
  const title = r.projectName || (sameInstallation && (freshStatus.projectName || freshStatus.piece?.name));
  const reportedTitle = typeof title === 'string' ? title.trim() : '';
  const namesDiffer = reportedTitle && project?.name && reportedTitle !== project.name;
  // The installed fingerprint proves playback. Only a separate readback
  // verifies the editable layout saved by this window.
  const showLayoutIssue = layoutIssue && installedControl && r.identityValid !== false && installationState === 'installed'
    && relationship === 'matches' && (!partial || layoutIssue === 'svg-protected') && !namesDiffer;
  const layoutNotice = showLayoutIssue
    ? layoutIssue === 'full'
      ? 'Playback matches. The offline backup did not fit on the card. Keep the original project.'
      : layoutBackupWarning(layoutIssue) || 'Playback matches. Keep the original project until the layout is verified.'
    : '';
  const verifiedPlayback = current && r.identityValid !== false
    && (!r.cardId || !link.card?.id || r.cardId === link.card.id);
  const summaryCode = life.state === 'wrong-card' ? 'WRONG_CARD' : !current ? (freshness === 'stale' ? 'DISCONNECTED' : 'CHECKING')
    : installationState === 'recovery' ? 'RECOVERY_REQUIRED' : installationState === 'empty' ? 'EMPTY'
    : installationState === 'provisional' ? 'SETUP_IN_PROGRESS' : installedControl ? 'INSTALLED_READY' : 'UNSUPPORTED';
  return {
    schemaVersion: 1,
    identity: { cardId: r.cardId || link.card?.id || '', bootId: r.bootId || '' },
    observation: { freshness, observedAt: link.acknowledgedAt || null },
    connection: { state: current ? 'Connected' : freshness === 'stale' ? 'Reconnecting · last seen' : life.connectionLabel, reason: life.reason },
    installation: { state: installationState, projectId: cardId, name: reportedTitle || 'Installed project', outputs, pixels: cardCount, revision: r.projectRevision, fingerprint: cardFp, wiringDigest: r.wiringDigest || '' },
    playback: playbackOf(r, freshStatus, verifiedPlayback),
    draft: { relationship, changedDomains, partial },
    checks: { count: 'unknown', colour: 'unknown', direction: 'unknown', source: 'No card-bound physical confirmation reported' },
    capabilities: { installedControl, draftEdit: installedControl && relationship === 'matches', projectReadback: current },
    summaryCode,
    ...(layoutNotice ? { layoutNotice } : {}),
    primaryAction: installedControl ? 'Control installed project' : life.label,
    differenceCopy: untouchedStarter || !current ? '' : relationship === 'matches'
      ? namesDiffer ? 'The project names differ.'
        : layoutNotice || (partial ? 'Playback matches. This copy lacks the original artwork.' : 'Studio and the card match.')
      : relationship === 'differs'
      ? changedDomains.includes('wiring') ? 'The light counts in Studio and on the card differ.' : 'The project in Studio differs from the one on the card.'
      : 'Studio can’t confirm that these copies match.',
  };
}
