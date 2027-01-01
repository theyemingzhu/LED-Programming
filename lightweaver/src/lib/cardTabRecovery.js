import { cardProjectConfig, cardProjectFingerprintVariants, sameCardProjectEvidence } from './cardProjectResolver.js';
import { matchingPickupRecords, recoveredProjectFromCardParts } from './cardPickup.js';
import { LAYOUT_BACKUP_KIND } from './cardLayoutBackup.js';
import { sameProjectLibraryRecordSnapshot } from './projectStorage.js';
import { isCardLinkConnected } from './cardConnectionFlow.js';
import { cardHoldsDesign, readKeepOwed } from './keepOnPiece.js';
import { currentInstallation } from './projectLifecycle.js';
import { wifiJoinPending } from './wifiJoinPending.js';

function compiled(project, status) {
  return (status.capabilities ? [status.capabilities, undefined] : [undefined])
    .map(caps => cardProjectConfig(project, caps));
}

// A layout intentionally omits artwork. A changed hash, title or currently
// playing pattern alone does not prove its saved playback is out of date.
function differentPlayback(saved, live) {
  const ids = entries => entries?.map(row => row.id);
  const before = ids(saved?.looks);
  const after = ids(live?.looks);
  if (!before?.length || !after?.length || !before.every(Boolean) || !after.every(Boolean)) return false;
  return before.length !== after.length || before.some((id, i) => id !== after[i])
    || Boolean(saved.startupPatternId && live.startupPatternId && saved.startupPatternId !== live.startupPatternId);
}

// Setup starts with the serialized, mounted starter. A tab uses a clean
// default document. Treat only the starter's empty collections as defaults.
function withStarterDefaults(project) {
  return { ...project, layout: { projectWarnings: [], sectionFamilies: [],
    stripDensities: {}, stripCountOverrides: {}, ...project.layout } };
}

function provesReadback(read, expected, record, saved) {
  const { status, firmwareInfo, patterns, parts } = read || {};
  const same = value => value?.cardId === expected.cardId && value.bootId === expected.bootId
    && (value.projectId || value.piece?.id) === expected.projectId
    && (!value.piece?.id || value.piece.id === expected.projectId)
    && value.projectRevision === expected.projectRevision && value.projectFingerprint === expected.projectFingerprint;
  if (!read?.ok || !same(status) || !same(firmwareInfo) || status.projectHead !== expected.projectHead
    || !parts?.strips?.length || !patterns?.patterns?.length || firmwareInfo.lookCount !== patterns.patterns.length
    || !saved.every(config => differentPlayback(config, { looks: patterns.patterns }))) return false;
  const project = recoveredProjectFromCardParts(parts, status);
  return matchingPickupRecords({ ...withStarterDefaults(project), cardBinding: record.project.cardBinding },
    [{ ...record, project: withStarterDefaults(record.project) }]).length === 1;
}

function readyForRecovery(link) {
  const status = link?.readiness;
  const cardId = link?.card?.id;
  return Boolean(isCardLinkConnected(link) && cardId && status?.cardId === cardId && status.bootId
    && link.validatedBootId === status.bootId && status.knownGoodProject && status.commandReady
    && status.outputReady && !status.provisionalSetup && !status.safeMode && !wifiJoinPending(status.wifi)
    && !status.productionJobId && !status.productionJobDigest && Number.isSafeInteger(status.projectRevision)
    && status.projectRevision >= 0 && /^[a-f0-9]{16,64}$/.test(status.projectFingerprint || '')
    && status.projectId && typeof status.projectHead === 'string');
}

// A reconstructed project has two fingerprints. Keep the verified pair
// only for this window's deliberate tab switch, never as a save destination.
export function departingTabPickup(link, project, lifecycle, records) {
  const status = link?.readiness;
  const installation = currentInstallation(lifecycle);
  if (project?.origin?.kind !== 'card-partial' || lifecycle?.editedRevision !== 0 || !readyForRecovery(link)
    || project.layout?.svgText || project.layout?.layers?.length || link.requiresStableRevalidation || link.missedPings
    || project.origin.cardId !== status.cardId || project.cardBinding?.cardId !== status.cardId
    || project.cardBinding.projectRevision !== status.projectRevision || readKeepOwed().includes(project.id)
    || !cardHoldsDesign({ installation, readiness: status, cardId: status.cardId, projectId: project.id })
    || !cardProjectFingerprintVariants(project, status.capabilities).includes(installation.studioFingerprint)) return null;
  // Compare startup defaults only on departure. Pin the actual saved
  // document, including its identity, for strict rechecks on return.
  const [record] = matchingPickupRecords(project, records(), { leaving: true });
  if (!record?.id) return null;
  const { cardId, bootId, buildId, firmwareVersion, projectId, projectRevision, projectFingerprint, projectHead } = status;
  return { record, status: { cardId, bootId, buildId, firmwareVersion, projectId, projectRevision, projectFingerprint, projectHead } };
}

// The recent-project reader rechecks storage before returning an immutable
// record. If anything in the library changed, compare the full saved copy.
function sameSavedCopy(record, current) {
  return (record === current && Object.isFrozen(record)) || sameProjectLibraryRecordSnapshot(record, current);
}

export function returningTabPickup(readLink, { status, record }, records) {
  const unchanged = opened => {
    const link = readLink();
    const live = link?.readiness;
    return readyForRecovery(link) && !link.requiresStableRevalidation && !link.missedPings
      && sameCardProjectEvidence(status, live) && live.bootId === status.bootId && live.projectHead === status.projectHead
      && !readKeepOwed().includes(status.projectId)
      && sameSavedCopy(record, records().find(row => row.id === record.id))
      && (!opened || matchingPickupRecords(opened, [record]).length === 1);
  };
  return unchanged() ? { project: record.project, projectId: status.projectId, head: status.projectHead, unchanged } : null;
}

// A playback save can succeed while the independent layout store retains
// its old head. Only a deliberate tab switch can prefer a known recovery.
// Never pick the most recent draft or treat a shared project ID as proof.
export async function verifiedTabRecovery({ link, backup, records, inspect, current }) {
  const status = link.readiness;
  const cardId = link.card?.id;
  if (!readyForRecovery(link) || !status.projectHead || backup.head !== status.projectHead
    || backup.projectId !== status.projectId || backup.project?.id !== status.projectId
    || backup.project.backup?.kind !== LAYOUT_BACKUP_KIND) return null;

  const find = () => {
    if (readKeepOwed().includes(status.projectId)) return null;
    const matches = records().filter(({ project }) => project?.id === status.projectId
      && project.origin?.kind === 'card-partial' && project.origin.cardId === cardId
      && project.cardBinding?.cardId === cardId && project.cardBinding.projectRevision === status.projectRevision);
    return matches.length === 1 ? matches[0] : null;
  };
  const record = find();
  if (!record?.id || record.updatedAt !== record.createdAt || record.project.layout?.svgText
    || record.project.layout?.layers?.length) return null;
  const saved = compiled(backup.project, status);
  if (saved.some(config => !config?.projectFingerprint || config.projectFingerprint === status.projectFingerprint)) return null;
  const exact = compiled(record.project, status).find(config => config?.projectFingerprint === status.projectFingerprint);
  if (exact) {
    if (!saved.every(config => differentPlayback(config, exact))) return null;
  } else {
    // A previous read of the installed strips has a different Studio hash.
    // Require the complete same-card readback to reproduce that entire record.
    const read = await inspect({ strategy: 'reconstruct', inspectPickup: true, isCurrent: current });
    if (!provesReadback(read, status, record, saved)) return null;
  }
  return { project: record.project, unchanged: opened => sameSavedCopy(record, find())
    && (!opened || matchingPickupRecords(opened, [record]).length === 1) };
}
