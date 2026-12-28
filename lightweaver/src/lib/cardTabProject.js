import { ARTWORK_READONLY_KIND } from './artworkSend.js';
import { isCardLinkConnected } from './cardConnectionFlow.js';
import { cardProjectFingerprintVariants, matchesCardProjectEvidence, resolveCardProject } from './cardProjectResolver.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { sameProjectLibraryRecordSnapshot } from './projectStorage.js';

// Only a deliberate card tab follows the installed version. A null result
// keeps the normal library choice, including a newer or richer online draft.
export function openVerifiedTabCopy({
  remote, link, readBrowserProjects, openPieceItem, onMatchedProjectVerified,
  canApply, stillCurrent, verifyTarget,
}) {
  const status = link?.readiness;
  const projectId = installedProjectIdFromCardStatus(status);
  if (!isCardLinkConnected(link) || !status?.cardId || link.card?.id !== status.cardId
    || !status.bootId || link.validatedBootId !== status.bootId || !status.projectHead
    || status.productionJobId || status.productionJobDigest
    || !projectId || remote?.document?.id !== projectId || (remote.embeddedProjectId && remote.embeddedProjectId !== projectId)
    || remote.archived || !readBrowserProjects || !openPieceItem || !onMatchedProjectVerified) return null;
  const evidence = { ...status, projectId };
  const fingerprints = cardProjectFingerprintVariants(remote.document, evidence.capabilities);
  if (!fingerprints[0] || fingerprints.includes(evidence.projectFingerprint)) return null;
  const resolve = () => resolveCardProject({ evidence, browserProjects: readBrowserProjects() });
  const match = resolve();
  if (match.status !== 'match' || !match.recordId) return null;
  const { origin, cardBinding } = match.project;
  if (origin?.kind === ARTWORK_READONLY_KIND || (origin?.cardId && origin.cardId !== evidence.cardId)
    || (cardBinding?.cardId && cardBinding.cardId !== evidence.cardId)) return null;
  const snapshot = { recordId: match.recordId, record: match.candidate };
  return open();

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
