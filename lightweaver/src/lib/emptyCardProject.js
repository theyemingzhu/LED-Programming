import { isCardTransportConnected } from './cardConnectionFlow.js';
import { classifyCardReadiness } from './cardReadiness.js';
import { normalizeCardBinding } from './projectModel.js';
import { installedByThisBrowser } from './projectLifecycle.js';
import { hasRealArtwork, projectCopyKind } from './projectCopyLabel.js';

// Installing the unchanged project does not increase its edited revision.
// The link still needs one ordinary, version-checked save to the same record.
// Observing a card, restoring a browser note or opening a buyer's copy must
// never cause a new online revision by itself.
export function needsCardBindingSave(remote, document, lifecycle, account, acknowledgedBinding, pendingPlayback) {
  const binding = document?.cardBinding;
  if (!binding || !remote?.id || remote.archived || remote.draftOfProjectId || remote.missingRecordingNotice
    || account?.status !== 'authenticated' || !['owner', 'worker'].includes(account.role)
    || account.mustChangePassword || !document.id || document.id !== remote.embeddedProjectId
    || (remote.summary?.art && !hasRealArtwork(document)) || projectCopyKind(document) === 'card-partial') return false;
  const installation = installedByThisBrowser(lifecycle);
  if (!installation?.verified || installation.cardId !== binding.cardId
    || installation.projectRevision !== binding.projectRevision) return false;
  // Reopening the drawing starts its edit count over. Even the same binding
  // can have new playback committed after the selection was saved online.
  if (pendingPlayback === installation) return true;
  if (binding.cardId === remote.boundCardId && binding.projectRevision === remote.boundCardRevision) return false;
  return binding.cardId !== acknowledgedBinding?.cardId || binding.projectRevision !== acknowledgedBinding?.projectRevision;
}

// An empty card has no installed project to match. Its full hardware identity
// can suggest an online drawing to review. This never grants command access.
function onlyDrawingForCard(projects, cardId) {
  const matches = projects?.filter(project => project.boundCardId === cardId) || [];
  if (matches.length !== 1) return null;
  const [item] = matches;
  if (!item.id || !item.title || !item.embeddedProjectId || item.archived || item.draftOfProjectId
    || !Number.isSafeInteger(item.revision) || item.revision < 1
    || !Number.isSafeInteger(item.boundCardRevision) || item.boundCardRevision < 0
    || item.summary?.art !== true) return null;
  return item;
}

export function emptyCardProjectOffer(link, library) {
  if (!isCardTransportConnected(link) || link.cardBlank !== true || link.missedPings
    || link.requiresStableRevalidation || link.candidateBootId || link.rivalBootId) return null;
  const { readiness, expectedCard } = link;
  if (!readiness?.cardId || readiness.cardId !== link.card?.id
    || readiness.bootId !== link.validatedBootId
    || classifyCardReadiness(readiness, { expectedCard }).state !== 'blank') return null;
  const account = library?.session;
  if (account?.status !== 'authenticated' || !['owner', 'worker'].includes(account.role)
    || account.mustChangePassword || account.projectListUnavailable || !library.librarySettled
    || library.restoringOnlineProject || library.differentDraftAccount
    || library.firstSave?.pending || !library.syncState?.online || library.syncState.conflict) return null;
  const record = onlyDrawingForCard(library.activeProjects, readiness.cardId);
  if (!record || record.id === library.activeRemoteProject?.id
    || library.archivedProjects?.some(item => item.id === record.id)) return null;
  const key = JSON.stringify([
    readiness.cardId, readiness.bootId, readiness.buildId, link.state, link.host, link.disconnectGeneration,
    account.accountId || account.id || account.username || account.email, account.role, record.id, record.revision,
    record.embeddedProjectId, record.boundCardRevision, record.title,
  ]);
  return { key, record };
}

// The list may have changed since the choice appeared. Require the fresh list
// and the exact downloaded revision to agree, including its source drawing.
export function verifyEmptyCardProject(record, remote, [active, archived]) {
  const current = onlyDrawingForCard(active, record.boundCardId);
  const binding = normalizeCardBinding(remote?.document?.cardBinding);
  return current?.id === record.id && remote?.id === record.id && !remote.archived
    && !remote.draftOfProjectId && !remote.missingRecordingNotice
    && remote.embeddedProjectId === record.embeddedProjectId && remote.boundCardId === record.boundCardId
    && remote.boundCardRevision === record.boundCardRevision && remote.summary?.art === true
    && remote.document?.cardBinding?.projectRevision === record.boundCardRevision
    && !archived.some(item => item.id === record.id)
    && record.revision === current.revision && record.revision === remote.revision
    && current.embeddedProjectId === record.embeddedProjectId && remote.document?.id === record.embeddedProjectId
    && current.boundCardRevision === record.boundCardRevision
    && binding?.cardId === record.boundCardId && binding.projectRevision === record.boundCardRevision
    && hasRealArtwork(remote.document);
}
