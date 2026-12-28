import { getCardLinkState, getSharedCardLink, isCardLinkUserDisconnected, sameLayoutBackupSelection } from './cardLink.js';
import { cardNeedsTouch } from './cardNeedsTouch.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { getActiveCardTransportAuthority, reacquireCardTransportAuthority } from './cardTransport.js';
import { LAYOUT_BACKUP_KIND, readCardLayoutBackup, writeCardLayoutBackup } from './cardLayoutBackup.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const skipped = reason => ({ ok: false, reason });
const empty = Symbol('no previous copy');
let writing = null;

// A commit can be visible in /status before its independent readback.
export function pendingLayoutBackup(link) {
  return sameLayoutBackupSelection(link, writing?.copy) ? writing.done : null;
}

// A verified playback save is also the source of the next offline pickup.
// Read back the exact installed revision before updating the layout. A late
// completion from another boot or project must never overwrite a newer copy.
export async function saveInstalledLayoutBackup({
  host, project, prepared, session, previousStatus, replaceProject = false, firstInstall = null,
  linkState = getCardLinkState, getAuthority = getActiveCardTransportAuthority,
  reacquire = reacquireCardTransportAuthority, read = readCardLayoutBackup,
  write = writeCardLayoutBackup, wait = delay,
  publish = event => getSharedCardLink().dispatch(event),
} = {}) {
  try {
    const cardId = prepared?.cardId;
    const config = prepared?.config;
    if (!cardId || !project?.id || !config?.projectFingerprint || config.piece?.id !== project.id) {
      return skipped('missing-evidence');
    }
    const link = linkState();
    if (cardNeedsTouch(previousStatus || link)) return skipped('touch-required');
    const stillSelected = () => {
      const current = linkState();
      if (firstInstall && ((current?.host && current.host !== host)
        || wifiJoinPending(current?.readiness?.wifi)
        || (current?.readiness?.bootId && current.readiness.bootId !== firstInstall.bootId))) return false;
      return !isCardLinkUserDisconnected(current) && current?.disconnectGeneration === link?.disconnectGeneration
        && (current?.card?.id || current?.expectedCard?.id) === cardId;
    };
    let authority = getAuthority(host);
    let status;
    // A save can retire the old boot's authority before the shared link has
    // caught up. Only reconnect to the card that accepted this exact save.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await wait(1200);
      if (!stillSelected()) return skipped('card-changed');
      if (!authority || authority.revoked || attempt) {
        const fresh = await reacquire({
          host, expectedCardId: cardId, transport: linkState().transport, timeoutMs: 3000,
        }).catch(() => null);
        authority = fresh?.connected ? fresh : null;
      }
      if (!authority) continue;
      if (authority.cardId !== cardId) return skipped('card-changed');
      status = await authority.request('/api/status', { signal: AbortSignal.timeout(3000) }).catch(() => null);
      if (status?.bootId && authority.bootId === status.bootId) break;
      status = null;
    }
    if (!status || !stillSelected() || status.cardId !== cardId) return skipped('card-changed');
    if (cardNeedsTouch(status)) return skipped('touch-required');
    if (status.projectId !== project.id || status.projectFingerprint !== config.projectFingerprint
      || status.projectRevision !== config.projectRevision || !status.knownGoodProject
      || status.wiringProbation?.active || !status.commandReady) return skipped('project-changed');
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
      const existing = await read({ authority, card: status, emptyResult: empty });
      if (!existing) return skipped('unreadable-copy');
      if (existing !== empty) {
        if (firstInstall) return skipped('head-conflict');
        if (existing.head !== head || (previousStatus && (previousStatus.projectHead || null) !== head)) return skipped('head-conflict');
        if (existing.project?.backup?.kind !== LAYOUT_BACKUP_KIND) return skipped('full-project');
        if (existing.projectId !== project.id && !replaceProject) return skipped('different-project');
        if (existing.projectId === project.id) owner ||= existing.owner;
      }
    }
    if (!stillSelected() || authority.revoked) return skipped('card-changed');
    const { operationGeneration, disconnectGeneration } = linkState();
    const { bootId, projectId, projectRevision, projectFingerprint, projectHead } = status;
    const copy = {
      host: authority.host || host, operationGeneration, disconnectGeneration,
      cardId, bootId, projectId, projectRevision, projectFingerprint, projectHead,
    };
    const pending = { copy };
    writing = pending;
    try {
      pending.done = write({
        authority, project, card: status, owner, expectedHead: head, signal: AbortSignal.timeout(45000),
      });
      const result = await pending.done;
      if (result?.ok && result.verifiedHead && writing === pending && !authority.revoked && stillSelected()) {
        publish({ type: 'layout-backup-verified', copy: { ...copy, verifiedHead: result.verifiedHead } });
      }
      return result;
    } finally {
      if (writing === pending) writing = null;
    }
  } catch {
    // The main save was already verified. Only the offline copy can fail here.
    return skipped('failed');
  }
}
