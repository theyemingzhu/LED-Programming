import { ARTWORK_READONLY_KIND } from './artworkSend.js';
import { isCardLinkConnected } from './cardConnectionFlow.js';
import { canReadWithoutControl, cardControlBinding, cardControlGeneration } from './cardController.js';
import { cardProjectFingerprintVariants, matchesCardProjectEvidence, resolveCardProject } from './cardProjectResolver.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { sameProjectLibraryRecordSnapshot } from './projectStorage.js';
import { readKeepOwed } from './keepOnPiece.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { LAYOUT_BACKUP_KIND } from './cardLayoutBackup.js';

// A card can identify a drawing but cannot distinguish two library records
// with the same embedded ID. Require the settled record and its fresh read to
// agree before keeping the editor, its compositions and its undo history.
function sameOnlineProject(online, remote, snapshot) {
  const document = snapshot.project;
  const matches = online?.projects?.filter(item => item.embeddedProjectId === document?.id) || [];
  const same = item => item?.id === snapshot.remoteId && item.embeddedProjectId === document.id
    && !item.archived && !item.draftOfProjectId && item.createdBy === remote.createdBy && item.revision === remote.revision;
  return Boolean(document?.id && remote?.createdBy && Number.isSafeInteger(remote.revision) && remote.revision > 0
    && !remote.missingRecordingNotice && ![document, remote.document].some(copy =>
      copy?.origin?.kind === 'card-partial' || copy?.origin?.kind === ARTWORK_READONLY_KIND)
    && matches.length === 1 && same(matches[0]) && same(online.active) && same(remote));
}

// Older versions could keep an extra partial when a verified browser
// copy gained its first card binding. Both documents must otherwise be
// identical. Neither library destination is a safe one to choose.
function bindingOnlyPair(match, evidence) {
  if (match.status !== 'ambiguous' || match.source !== 'browser' || match.matches.length !== 2) return false;
  const bound = match.matches.find(row => row.project.cardBinding);
  const plain = match.matches.find(row => !row.project.cardBinding);
  if (!bound?.recordId || !plain?.recordId || bound.recordId === plain.recordId) return false;
  const { cardBinding, ...project } = bound.project;
  return cardBinding.cardId === evidence.cardId && cardBinding.projectRevision === evidence.projectRevision
    && project.origin?.kind === 'card-partial' && project.origin.cardId === evidence.cardId
    && sameProjectLibraryRecordSnapshot(project, plain.project);
}

// Repeated pickups can leave several clean receipts for the same installation.
// The editor adds empty starter fields and stamps the pickup time. Compare all
// other content exactly. No browser record becomes a destination for this read.
function partialContent(project, evidence, fromCard = false) {
  const { origin, cardBinding, layout, backup, ...rest } = project;
  if ((!fromCard || origin) && (origin?.kind !== 'card-partial' || origin.cardId !== evidence.cardId)) return null;
  if (cardBinding && (cardBinding.cardId !== evidence.cardId || cardBinding.projectRevision !== evidence.projectRevision)) return null;
  if ((!fromCard && backup) || !layout || (layout.svgText !== '' && layout.svgText !== null)
    || layout.layers?.length || layout.layerOrder?.length || layout.backgroundImage) return null;
  return { ...rest, layout: { stripCountOverrides: {}, stripDensities: {}, sectionFamilies: [], ...layout, svgText: '' } };
}

function repeatedPartials(match, evidence) {
  if (match.status !== 'ambiguous' || match.source !== 'browser') return null;
  const rows = match.matches;
  if (!rows.some(row => row.project.cardBinding) || new Set(rows.map(row => row.recordId)).size !== rows.length) return null;
  const expected = partialContent(rows[0].project, evidence);
  return expected && rows.every(({ candidate, project, recordId }) =>
    recordId && Number.isSafeInteger(candidate.createdAt) && candidate.createdAt > 0 && candidate.createdAt === candidate.updatedAt
    && sameProjectLibraryRecordSnapshot(expected, partialContent(project, evidence))) ? expected : null;
}

// Only a deliberate tab opening another project follows an installed browser
// copy. A null result keeps the ordinary library open path.
export function openVerifiedTabCopy({
  remote, link, saved, online, readBrowserProjects, openPieceItem, onMatchedProjectVerified,
  canApply, stillCurrent, verifyTarget, readLayout, openLayout,
}) {
  const status = link?.readiness;
  const projectId = installedProjectIdFromCardStatus(status);
  const identified = isCardLinkConnected(link) && status?.cardId && link.card?.id === status.cardId
    && status.bootId && link.validatedBootId === status.bootId && !status.productionJobId && !status.productionJobDigest
    && projectId && remote?.document?.id === projectId && (!remote.embeddedProjectId || remote.embeddedProjectId === projectId)
    && !remote.archived;
  const current = saved?.snapshot;
  if (current?.remoteId && (current.project?.id === projectId || current.remoteId === remote?.id)) {
    if (!identified || !saved.ok || saved.destination !== 'cloud' || !canApply() || !stillCurrent()
      || !sameOnlineProject(online, remote, current)) return { ok: false, reason: 'card-project-mismatch' };
    // Only the caller's exact fingerprint check can certify this installation.
    return { ok: true, source: 'current', project: { ...remote, document: current.project } };
  }
  if (!identified || !status.projectHead || !readBrowserProjects || !openPieceItem || !onMatchedProjectVerified) return null;
  const evidence = { ...status, projectId };
  const fingerprints = cardProjectFingerprintVariants(remote.document, evidence.capabilities);
  if (!fingerprints[0] || fingerprints.includes(evidence.projectFingerprint)) return null;
  const resolve = () => {
    const browserProjects = readBrowserProjects();
    return Array.isArray(browserProjects) ? resolveCardProject({ evidence, browserProjects }) : { status: 'invalid' };
  };
  const match = resolve();
  // The same ID in the library can be an earlier drawing with different
  // output settings. A deliberate tab switch may use the card's exact,
  // independently saved layout if there is no local match or the only
  // differences between partial copies are their verification receipts.
  const pair = bindingOnlyPair(match, evidence);
  const repeated = !pair && repeatedPartials(match, evidence);
  if ((match.status === 'none' || pair || repeated) && readLayout && openLayout && saved?.ok && current?.project?.id
    && current.project.id !== projectId && link.state === 'connected-direct'
    && status.knownGoodProject && status.commandReady && status.outputReady && !status.safeMode
    && !status.provisionalSetup && !wifiJoinPending(status.wifi) && /^[a-f0-9]{64}$/.test(status.projectHead)
    && status.projectHead !== status.projectFingerprint && !readKeepOwed().includes(projectId)) return tryLayout();
  if (match.status !== 'match' || !match.recordId) return null;
  const { origin, cardBinding } = match.project;
  if (origin?.kind === ARTWORK_READONLY_KIND || (origin?.cardId && origin.cardId !== evidence.cardId)
    || (cardBinding?.cardId && cardBinding.cardId !== evidence.cardId)) return null;
  const snapshot = { recordId: match.recordId, record: match.candidate };
  return open();

  async function tryLayout() {
    const changed = { ok: false, reason: 'card-project-mismatch' };
    const candidates = choice => choice.matches?.map(row => row.candidate);
    const originals = (pair || repeated) && structuredClone(candidates(match));
    if (repeated && !canReadWithoutControl(link)) return null;
    const binding = repeated && cardControlBinding(link);
    const generation = repeated && cardControlGeneration(evidence.cardId);
    const valid = () => {
      if (!canApply() || !stillCurrent() || readKeepOwed().includes(projectId)) return false;
      if (repeated && (link.missedPings || link.readiness.controller?.active || link.readiness.controller?.busy
        || !canReadWithoutControl(link) || cardControlBinding(link) !== binding
        || cardControlGeneration(evidence.cardId) !== generation)) return false;
      const next = resolve();
      return originals ? sameProjectLibraryRecordSnapshot(originals, candidates(next)) : next.status === 'none';
    };
    if (!valid()) return changed;
    const found = await readLayout(link);
    if (!valid()) return changed;
    const copy = found?.project;
    if (!copy || found.head !== evidence.projectHead || found.projectId !== projectId
      || copy.backup?.kind !== LAYOUT_BACKUP_KIND || copy.origin?.kind === ARTWORK_READONLY_KIND
      || (copy.origin?.cardId && copy.origin.cardId !== evidence.cardId)
      || (copy.cardBinding?.cardId && copy.cardBinding.cardId !== evidence.cardId)
      || !matchesCardProjectEvidence(copy, evidence)
      || (repeated && !sameProjectLibraryRecordSnapshot(repeated, partialContent(copy, evidence, true)))) return null;
    return openLayout(found, link, valid, saved);
  }

  async function open() {
    // The device opener validates and associates the browser record under
    // its existing lock. Check the entire snapshot, including unsent artwork
    // that does not participate in the installed runtime fingerprint.
    const result = await openPieceItem({ source: 'device', raw: match.candidate }, {
      canApply: () => {
        if (!canApply()) return false;
        const fresh = resolve();
        return fresh.status === 'match' && sameProjectLibraryRecordSnapshot(snapshot, {
          recordId: fresh.recordId, record: fresh.candidate,
        });
      },
    });
    if (!result?.ok) return result || { ok: false, reason: 'open-failed' };
    // Replacing the editor advances its generation and detaches the cloud
    // record. Only the new marker, current session and re-read card can certify it.
    const changed = { ok: false, reason: 'card-project-mismatch', replacementCommitted: true };
    try {
      if (!stillCurrent() || !matchesCardProjectEvidence(result.project, evidence)
        || !await verifyTarget() || !stillCurrent()) return changed;
      const installed = onMatchedProjectVerified({ evidence, expectedMarker: result.marker });
      return installed?.ok ? { ok: true, source: 'browser' } : changed;
    } catch {
      return changed;
    }
  }
}
