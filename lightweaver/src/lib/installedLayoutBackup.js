import { getCardLinkState, getSharedCardLink, isCardLinkUserDisconnected, isCardTransportConnected, sameLayoutBackupSelection } from './cardLink.js';
import { cardNeedsTouch } from './cardNeedsTouch.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { samePatternSaveTarget } from './patternGate.js';
import { classifyCardReadiness } from './cardReadiness.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { activeCardUpdateState } from './cardLifecycle.js';
import { recordStatusRead } from './cardConnection.js';
import { canControlCard, cardControlGeneration, getCardController, knownController, observeCardController } from './cardController.js';
import { getActiveCardTransportAuthority, reacquireCardTransportAuthority, readPersistedCardIdentity } from './cardTransport.js';
import { getCardWriteLeaseRegistry } from './cardWriteLease.js';
import { cardSwitchPending } from './cardSwitch.js';
import { LAYOUT_BACKUP_KIND, noteLayoutIssue, readCardLayoutBackup, writeCardLayoutBackup } from './cardLayoutBackup.js';
import { layoutBackupSignal } from './cardProjectRepository.js';
import { hasRealArtwork, projectCopyKind } from './projectCopyLabel.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const skipped = reason => ({ ok: false, reason });
const empty = Symbol('no previous copy');
let writing = null;

// A commit can be visible in /status before its independent readback.
export function pendingLayoutBackup(link) {
  return sameLayoutBackupSelection(link, writing?.copy) ? writing.done : null;
}

// A Patterns config applied without a reboot has no revalidation polls.
// Use this read only to advance that exact previous installation to the
// one just proved by firmware-info. Leave newer readings and boots alone.
function canRefreshPatternSave(save, before, link, status) {
  const live = link.readiness;
  // Before the first layout, the reported head can mirror the installed
  // fingerprint. Both independent reads must prove the new config below.
  // The layout reader still has to confirm the store is actually empty.
  const movedFingerprint = before?.projectHead === before?.projectFingerprint
    && /^[a-f0-9]{16,64}$/.test(before?.projectFingerprint)
    && status.projectHead === status.projectFingerprint && /^[a-f0-9]{64}$/.test(status.projectFingerprint)
    && !(link.layoutBackup?.cardId === status.cardId && link.layoutBackup.bootId === status.bootId);
  if (!save.current() || !samePatternSaveTarget(save.link, before, link) || !isCardTransportConnected(link)
    || link.expectedCard?.id !== status.cardId || link.requiresStableRevalidation || link.handoffCorrelation
    || !classifyCardReadiness(live, { expectedCard: link.expectedCard }).connected
    || live.hasCandidate || live.wiringProbation?.active || wifiJoinPending(live.wifi) || activeCardUpdateState(live.firmwareUpdate)
    || !before.projectFingerprint || !Number.isSafeInteger(before.projectRevision)
    || live.projectFingerprint !== before.projectFingerprint || live.projectRevision !== before.projectRevision
    || live.projectHead !== before.projectHead || (status.projectHead !== before.projectHead && !movedFingerprint)
    || !['cardId', 'bootId', 'firmwareVersion', 'buildId', 'projectId']
      .every(key => status[key] === before[key] && status[key] === save.evidence?.[key])
    || status.projectRevision !== save.evidence.projectRevision || status.projectFingerprint !== save.evidence.projectFingerprint
    || status.buildNumber !== live.buildNumber || status.ok !== true || status.playbackReady !== true
    || status.hasCandidate || wifiJoinPending(status.wifi) || activeCardUpdateState(status.firmwareUpdate)
    || (link.expectedCard.exactWritesRequired && !supportsExactCardWrites(status))
    || (Number.isFinite(live.uptimeMs) && !(Number.isFinite(status.uptimeMs) && status.uptimeMs >= live.uptimeMs))) return false;
  return classifyCardReadiness(status, { expectedCard: link.expectedCard }).connected;
}

// A verified playback save is also the source of the next offline pickup.
// Read back the exact installed revision before updating the layout. A late
// completion from another boot or project must never overwrite a newer copy.
export async function saveInstalledLayoutBackup({
  host, project, prepared, session, previousStatus, verifiedBootId, replaceProject = false, firstInstall = null, sameBootSave = null,
  linkState = getCardLinkState, getAuthority = getActiveCardTransportAuthority,
  reacquire = reacquireCardTransportAuthority, read = readCardLayoutBackup,
  write = writeCardLayoutBackup, wait = delay, layoutCheck,
  currentReplacement, checkForController = (link, current) => getSharedCardLink().checkForController(link, current),
  publish = event => getSharedCardLink().dispatch(event),
} = {}) {
  try {
    if (layoutCheck) layoutCheck.stage = 'status';
    const cardId = prepared?.cardId;
    const config = prepared?.config;
    if (!cardId || !project?.id || !config?.projectFingerprint || config.piece?.id !== project.id) {
      return skipped('missing-evidence');
    }
    const link = linkState();
    if (cardNeedsTouch(previousStatus || link)) return skipped('touch-required');
    const generation = sameBootSave && knownController(cardId) ? cardControlGeneration(cardId) : null;
    const sameGrant = current => generation === null
      || (cardControlGeneration(cardId) === generation && canControlCard(current));
    let settling;
    const stillSelected = verifiedHead => {
      const current = linkState();
      if (settling) {
        if (!sameLayoutBackupSelection(current, settling) || current.transport !== settling.transport) return false;
        const head = current.readiness.projectHead;
        if (head !== settling.projectHead && (!verifiedHead || head !== verifiedHead)) return false;
      }
      if (firstInstall && ((current?.host && current.host !== host)
        || wifiJoinPending(current?.readiness?.wifi)
        || (current?.readiness?.bootId && current.readiness.bootId !== firstInstall.bootId))) return false;
      return !isCardLinkUserDisconnected(current) && current?.disconnectGeneration === link?.disconnectGeneration
        && (current?.card?.id || current?.expectedCard?.id) === cardId;
    };
    let authority = getAuthority(host);
    let status, reading, started;
    // A save can retire the old boot's authority before the shared link has
    // caught up. Only reconnect to the card that accepted this exact save.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await wait(1200);
      if (!stillSelected()) return skipped('card-changed');
      if (settling && authority.revoked) return skipped('card-changed');
      if (!authority || authority.revoked || (attempt && !settling)) {
        const fresh = await reacquire({
          host, expectedCardId: cardId, transport: linkState().transport, timeoutMs: 3000,
        }).catch(() => null);
        authority = fresh?.connected ? fresh : null;
      }
      if (!authority) continue;
      if (authority.cardId !== cardId) return skipped('card-changed');
      if (sameBootSave) {
        reading = linkState();
        started = performance.now();
      }
      const signal = AbortSignal.timeout(3000);
      status = await authority.request('/api/status', { signal }).catch(error => {
        if (attempt === 2) noteLayoutIssue(layoutCheck, error, signal);
        return null;
      });
      if (verifiedBootId && status?.bootId && status.bootId !== verifiedBootId) return skipped('card-changed');
      if (status?.bootId && authority.bootId === status.bootId) {
        // Firmware-info can prove the saved config before the new boot
        // accepts commands. Spend only the remaining status reads on this
        // exact installation, before requesting any upload permission.
        if (!settling && (!verifiedBootId || verifiedBootId === previousStatus?.bootId || status.commandReady !== false)) break;
        if (status.ok !== true || status.cardId !== cardId || !previousStatus?.bootId || previousStatus.cardId !== cardId
          || status.buildId !== previousStatus.buildId || status.firmwareVersion !== previousStatus.firmwareVersion
          || status.projectId !== project.id || status.projectRevision !== config.projectRevision
          || status.projectFingerprint !== config.projectFingerprint || status.projectHead !== previousStatus.projectHead
          || status.knownGoodProject !== true || status.hasCandidate || status.wiringProbation?.active || status.provisionalSetup
          || status.safeMode || wifiJoinPending(status.wifi) || activeCardUpdateState(status.firmwareUpdate)
          || cardNeedsTouch(status)) return skipped('project-changed');
        if (status.commandReady === true) {
          if (!classifyCardReadiness(status, { expectedCard: previousStatus }).connected) return skipped('not-ready');
          break;
        }
        if (status.commandReady !== false || attempt === 2) return skipped('not-ready');
        const current = linkState();
        settling ||= { cardId, host, transport: current.transport, operationGeneration: current.operationGeneration,
          disconnectGeneration: current.disconnectGeneration, bootId: verifiedBootId, projectId: project.id,
          projectRevision: config.projectRevision, projectFingerprint: config.projectFingerprint, projectHead: status.projectHead };
        continue;
      }
      if (settling) return skipped('card-changed');
      status = null;
    }
    if (!status || !stillSelected() || status.cardId !== cardId) return skipped('card-changed');
    if (cardNeedsTouch(status)) return skipped('touch-required');
    if (status.projectId !== project.id || status.projectFingerprint !== config.projectFingerprint
      || status.projectRevision !== config.projectRevision || !status.knownGoodProject
      || status.wiringProbation?.active || !status.commandReady) return skipped('project-changed');
    if (sameBootSave && reading === linkState() && host === reading.host && !authority.revoked
      && canRefreshPatternSave(sameBootSave, previousStatus, reading, status)) {
      if (!sameGrant(reading)) return skipped('card-changed');
      publish({
        type: reading.transport === 'bridge' ? 'bridge-ping-ok' : 'direct-ping-ok',
        host, bridgeLifecycle: reading.bridgeLifecycle, readiness: recordStatusRead(status, started), explicitRecheck: true,
      });
      // The layout reader runs before the editor's next layout effect. Match
      // its existing grant to this accepted config now, never claim another.
      if (generation !== null) {
        const current = linkState();
        if (authority.revoked || current.readiness !== status || generation !== cardControlGeneration(cardId)
          || !samePatternSaveTarget(sameBootSave.link, previousStatus, current)) return skipped('card-changed');
        observeCardController(current);
        if (current !== linkState() || !sameGrant(current)) return skipped('card-changed');
      }
    }
    const head = status.projectHead || null;
    if (firstInstall && (firstInstall.cardId !== cardId || firstInstall.bootId !== status.bootId
      || firstInstall.buildId !== status.buildId || wifiJoinPending(status.wifi)
      || firstInstall.projectId !== status.projectId || firstInstall.projectFingerprint !== status.projectFingerprint
      || firstInstall.projectRevision !== status.projectRevision || (firstInstall.projectHead || null) !== head)) {
      return skipped('project-changed');
    }
    let owner = session?.status === 'authenticated' && session.username
      ? { accountId: session.username, name: session.displayName || session.username } : null;
    if (head || firstInstall) {
      if (layoutCheck) layoutCheck.stage = 'previous';
      const existing = await read({ authority, card: status, emptyResult: empty, layoutCheck });
      if (!existing) return skipped('unreadable-copy');
      if (existing !== empty) {
        if (firstInstall) return skipped('head-conflict');
        if (existing.head !== head || (previousStatus && (previousStatus.projectHead || null) !== head)) return skipped('head-conflict');
        if (existing.project?.backup?.kind !== LAYOUT_BACKUP_KIND) return skipped('full-project');
        if (existing.projectId !== project.id && !replaceProject) return skipped('different-project');
        // A partial playback reconstruction has no drawing to save. Matching
        // project IDs and layout heads do not prove the paths still line up.
        if (!replaceProject && projectCopyKind(project) === 'card-partial' && hasRealArtwork(existing.project)) {
          return skipped('svg-protected');
        }
        if (existing.projectId === project.id) owner ||= existing.owner;
      }
    }
    if (!stillSelected() || authority.revoked || !sameGrant(linkState())) return skipped('card-changed');
    const { operationGeneration, disconnectGeneration } = linkState();
    const { bootId, projectId, projectRevision, projectFingerprint, projectHead } = status;
    const copy = {
      host: authority.host || host, operationGeneration, disconnectGeneration,
      cardId, bootId, projectId, projectRevision, projectFingerprint, projectHead,
    };
    const pending = { copy };
    writing = pending;
    try {
      if (layoutCheck) layoutCheck.stage = 'prepare';
      // A direct Card replacement can return to Patterns before the first
      // normal status poll. If its layout GET was refused, ask for status
      // sooner while this exact writer is current. The commit is not proof.
      const selected = replaceProject && currentReplacement && readPersistedCardIdentity();
      const watchRefusal = selected?.id === cardId && authority.exactWritesRequired && supportsExactCardWrites(status)
        && !status.capabilities?.controllerLease && typeof projectHead === 'string';
      const onReadRefused = sameCommit => {
        const writerGeneration = cardControlGeneration(cardId);
        const current = () => {
          const live = linkState(), paired = readPersistedCardIdentity(), writers = getCardWriteLeaseRegistry();
          return (!writing || writing === pending) && currentReplacement(bootId) && sameCommit()
            && !cardSwitchPending() && getAuthority(host) === authority && sameLayoutBackupSelection(live, copy)
            && live.state === 'connected-direct' && live.transport === 'direct' && !live.missedPings
            && live.expectedCard?.id === cardId && live.readiness.projectHead === projectHead
            && supportsExactCardWrites(live.readiness) && !live.readiness.capabilities?.controllerLease
            && !live.readiness.hasCandidate && !live.readiness.wiringProbation?.active
            && authority.operationGeneration === operationGeneration && paired?.id === cardId
            && paired.pickerSelectionId === selected.pickerSelectionId && paired.exactWritesRequired
            && writerGeneration === cardControlGeneration(cardId) && canControlCard(live) && !getCardController(cardId).busy
            && !writers.holds(cardId) && !writers.readOwner(cardId);
        };
        if (writing === pending && current()) checkForController(linkState(), current);
      };
      pending.done = write({
        authority, project, card: status, owner, expectedHead: head, layoutCheck,
        signal: layoutBackupSignal(watchRefusal ? onReadRefused : undefined),
      });
      const result = await pending.done;
      if (result?.ok && result.verifiedHead && writing === pending && !authority.revoked && stillSelected(result.verifiedHead)) {
        publish({ type: 'layout-backup-verified', copy: { ...copy, verifiedHead: result.verifiedHead } });
      }
      return result;
    } finally {
      if (writing === pending) writing = null;
    }
  } catch (error) {
    noteLayoutIssue(layoutCheck, error);
    // The main save was already verified. Only the offline copy can fail here.
    return skipped('failed');
  }
}
