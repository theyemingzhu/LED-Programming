import { ARTWORK_READONLY_KIND } from './artworkSend.js';
import { isCardLinkConnected } from './cardConnectionFlow.js';
import { cardReportedLedCount, studioTypedLedCount } from './cardLifecycle.js';
import { canReadWithoutControl, cardControlBinding, cardControlGeneration } from './cardController.js';
import { cardProjectFingerprintVariants, matchesCardProjectEvidence, resolveCardProject } from './cardProjectResolver.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { hasRealArtwork } from './projectCopyLabel.js';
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

// Newer layout backups also carry the drawing. Only the independently
// verified card read can supply it. Never infer artwork from a matching
// playback hash or choose between a local drawing and the card's drawing.
function illustratedTabView(project, evidence, originals) {
  const { layout, origin } = project;
  if (!hasRealArtwork(project) || !Array.isArray(layout.layers) || !layout.layers.length || layout.backgroundImage
    || (origin && (origin.kind !== 'card-partial' || origin.cardId !== evidence.cardId))) return false;
  return originals.every(({ project: local }) => {
    // Old pickup receipts can have an earlier revision. None of those
    // bindings are imported or used to verify the current installation.
    const { cardBinding, ...partial } = local;
    return (!cardBinding || cardBinding.cardId === evidence.cardId) && partialContent(partial, evidence);
  });
}

// Only a deliberate tab opening another project follows an installed browser
// copy. A null result keeps the ordinary library open path.
export function openVerifiedTabCopy({
  remote, link, saved, online, readBrowserProjects, openPieceItem, onMatchedProjectVerified,
  canApply, stillCurrent, verifyTarget, readLayout, openLayout, tabView,
}) {
  const note = reason => { if (tabView) tabView.tabReason = reason; };
  note('proof-gate');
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
  if (!fingerprints[0] || fingerprints.includes(evidence.projectFingerprint)) {
    note('online-check');
    return null;
  }
  const resolve = browserProjects => Array.isArray(browserProjects)
    ? resolveCardProject({ evidence, browserProjects }) : { status: 'invalid' };
  const sameId = rows => Array.isArray(rows) ? rows.filter(row => row?.project?.id === projectId) : null;
  const rows = readBrowserProjects();
  const match = resolve(rows);
  if (tabView && Array.isArray(rows) && match.status !== 'invalid') {
    tabView.tabCopies = Math.min(24, sameId(rows).length);
    tabView.tabMatches = Math.min(24, match.matches?.length ?? Number(match.status === 'match'));
  }
  // A deliberate tab press can view a verified card layout independently of
  // conflicting saved drafts. Never select a destination among those drafts.
  const view = tabView && (match.status === 'none' || (match.status === 'ambiguous' && match.source === 'browser'));
  const pair = !view && bindingOnlyPair(match, evidence);
  const repeated = !view && !pair && repeatedPartials(match, evidence);
  if ((match.status === 'none' || pair || repeated || view) && readLayout && openLayout && saved?.ok && current?.project?.id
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
    const originals = view ? structuredClone(sameId(rows)) : (pair || repeated) && structuredClone(candidates(match));
    if (view && (originals.some(row => !row.id) || new Set(originals.map(row => row.id)).size !== originals.length)) return null;
    const passive = view || repeated;
    if (passive && !canReadWithoutControl(link)) return null;
    const binding = passive && cardControlBinding(link);
    const generation = passive && cardControlGeneration(evidence.cardId);
    const valid = () => {
      if (!canApply() || !stillCurrent() || readKeepOwed().includes(projectId)) return false;
      if (passive && (link.missedPings || link.readiness.controller?.active || link.readiness.controller?.busy
        || !canReadWithoutControl(link) || cardControlBinding(link) !== binding
        || cardControlGeneration(evidence.cardId) !== generation)) return false;
      if (view) return sameProjectLibraryRecordSnapshot(originals, sameId(readBrowserProjects()));
      const next = resolve(readBrowserProjects());
      return originals ? sameProjectLibraryRecordSnapshot(originals, candidates(next)) : next.status === 'none';
    };
    if (!valid()) return changed;
    note('layout-read');
    const found = await readLayout(link, null, tabView);
    if (!valid()) return changed;
    const copy = found?.project;
    if (!copy) return null;
    note('layout-project');
    if (found.head !== evidence.projectHead || found.projectId !== projectId || copy.id !== projectId
      || copy.backup?.kind !== LAYOUT_BACKUP_KIND || copy.origin?.kind === ARTWORK_READONLY_KIND
      || (copy.origin?.cardId && copy.origin.cardId !== evidence.cardId)
      || (copy.cardBinding?.cardId && copy.cardBinding.cardId !== evidence.cardId)) return null;
    note('layout-differs');
    if (!matchesCardProjectEvidence(copy, evidence)) return null;
    if (view) {
      // A backup may contain a binding from before this install. Never
      // import that receipt as authority, even when the revision repeats.
      const { cardBinding, ...layout } = copy;
      if (cardBinding && (cardBinding.cardId !== evidence.cardId || !Number.isSafeInteger(cardBinding.projectRevision)
        || cardBinding.projectRevision < 0)) return null;
      const count = cardReportedLedCount(evidence);
      if (count && count !== studioTypedLedCount(layout)) return null;
      if (!partialContent(layout, evidence, true) && !illustratedTabView(layout, evidence, originals)) return null;
      note('view-unconfirmed');
      return openLayout({ ...found, project: layout }, link, valid, saved, { passiveView: true });
    }
    if (repeated && !sameProjectLibraryRecordSnapshot(repeated, partialContent(copy, evidence, true))) return null;
    return openLayout(found, link, valid, saved);
  }

  async function open() {
    // The device opener validates and associates the browser record under
    // its existing lock. Check the entire snapshot, including unsent artwork
    // that does not participate in the installed runtime fingerprint.
    const result = await openPieceItem({ source: 'device', raw: match.candidate }, {
      canApply: () => {
        if (!canApply()) return false;
        const fresh = resolve(readBrowserProjects());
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
