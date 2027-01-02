// The card is where browsers meet. A browser holding only the untouched
// starter picks up the card's project by itself, on any screen.
import { adoptedProjectName } from './cardProjectAdoption.js';
import { currentInstallation, hasUnsavedChanges, lifecycleLabel } from './projectLifecycle.js';
import { createDefaultProject, migrateProject } from './projectModel.js';
import { canonicalProjectJson } from './projectRepository.js';

const FINGERPRINT = /^[a-f0-9]{16,64}$/;

// An embedded ID is not a library destination. A card can share that ID
// with another card, a full Studio original and older drafts. Compare the
// entire saved partial document, ignoring only when its provenance was read.
export function matchingPickupRecords(project, records, { leaving = false } = {}) {
  const id = project?.origin?.cardId;
  if (!id || !project.id || project.origin.kind !== 'card-partial') return [];
  const comparable = candidate => {
    if (candidate?.id !== project.id || candidate.origin?.kind !== 'card-partial'
      || candidate.origin.cardId !== id || (candidate.cardBinding && candidate.cardBinding.cardId !== id)) return '';
    const copy = migrateProject(candidate);
    if (!copy?.origin) return '';
    // Only the outgoing save check may equate defaults added at startup
    // and the two empty SVG forms. Association and pickup stay exact.
    const layout = leaving ? {
      stripCountOverrides: {}, stripDensities: {}, sectionFamilies: [], ...copy.layout,
      ...(copy.layout.svgText === null && { svgText: '' }),
    } : copy.layout;
    return canonicalProjectJson({
      ...copy, layout, origin: { ...copy.origin, at: 0 },
      ...(copy.cardBinding && { cardBinding: { ...copy.cardBinding, at: 0 } }),
    });
  };
  const expected = comparable(project);
  return expected ? records.filter(record => comparable(record.project) === expected) : [];
}

// Layout-only copies omit artwork and cannot be marked as full installs.
// Keep their exact adoption proof only in this editor and only for that load.
const openedLayouts = new WeakMap();
const copyKey = (status, generation, revision) => JSON.stringify([generation, revision,
  status.cardId, status.bootId, status.projectId, status.projectHead, status.projectRevision, status.projectFingerprint]);

export function noteOpenedPickerCopy(read, status, backup, marker, passiveView = false) {
  if (!read || !marker || !status?.projectHead || status.projectHead !== backup?.head
    || !status.projectId || status.projectId !== backup.projectId || backup.project?.id !== status.projectId) return;
  openedLayouts.set(read, { key: copyKey(status, marker.generation, marker.revision),
    view: passiveView && { bootId: status.bootId, projectHead: status.projectHead } });
}

// The link has moved by the time the outgoing save runs. Match this editor's
// receipt and installation, never the newly selected card or a persisted ID.
export function isPassivePickerView(read, project, marker) {
  const opened = openedLayouts.get(read);
  const installed = currentInstallation(read());
  return Boolean(opened?.view && marker.revision === 0 && installed?.verified
    && installed.cardId === project.origin?.cardId && installed.projectFingerprint === installed.studioFingerprint
    && opened.key === copyKey({ ...opened.view, ...installed, projectId: project.id }, marker.generation, marker.revision));
}

// Only the explicit Connect action may switch from an untouched, installed
// design. A restored draft, a remembered name or a matching id is insufficient.
export function canFollowPickerCopy({ project, read, status, next, pending = false, freshRecovery }) {
  const state = read?.();
  if (!state || pending || hasUnsavedChanges(state) || state.restored || state.editedRevision !== 0
    || !status?.cardId || !status.bootId || status.commandReady !== true || status.knownGoodProject !== true
    || status.provisionalSetup || status.safeMode || status.productionJobId || typeof status.projectHead !== 'string'
    || !Number.isSafeInteger(status.projectRevision) || !FINGERPRINT.test(status.projectFingerprint || '')
    || !project?.id || project.id !== status.projectId || project.layout?.starterPending
    || !next?.id || next.id === status.cardId || !next.projectId || next.noProject) return false;
  const sharedId = next.projectId === project.id;
  if (!sharedId && status.projectHead && project.origin?.kind === 'card-partial' && project.origin.cardId === status.cardId
    && openedLayouts.get(read)?.key === copyKey(status, state.generation, state.editedRevision)) return true;
  // A reconstruction has an installation receipt and its own saved first
  // view, not a layout receipt. The source may have no offline layout at all.
  // Keep the stricter shared-ID and full-library requirements unchanged.
  if (!status.projectHead && (sharedId || !project.origin)) return false;
  if (sharedId || project.origin) {
    if (!next.exactWrites || !next.wifiChoice?.binding || next.wifiChoice.id !== next.id || next.wifiChoice.host !== next.host
      || !Number.isSafeInteger(next.projectRevision) || next.projectRevision < 0
      || !FINGERPRINT.test(next.projectFingerprint || '') || next.projectFingerprint === status.projectFingerprint
      || project.origin?.kind !== 'card-partial' || project.origin.cardId !== status.cardId
      || project.cardBinding?.cardId !== status.cardId || project.cardBinding.projectRevision !== status.projectRevision
      || !freshRecovery?.()) return false;
  }
  const installed = currentInstallation(state);
  return installed?.verified === true && installed.cardId === status.cardId
    && installed.projectRevision === status.projectRevision && installed.projectFingerprint === status.projectFingerprint;
}

/**
 * Whether this browser may open the connected card's project by itself.
 * Only when it holds no owner work (an untouched starter that has not been
 * renamed or edited) and the card proves exactly what it holds. Returns the
 * once-per-boot key, or '' when it must not.
 */
export function cardPickupKey({ project, projectLifecycle, connected, readiness = {}, cardId = '' }) {
  if (!connected || !readiness) return '';
  if (project?.layout?.starterPending !== true) return '';
  if (lifecycleLabel(projectLifecycle || {}) !== 'New project') return '';
  if (readiness.knownGoodProject !== true || readiness.provisionalSetup || readiness.safeMode) return '';
  if (readiness.commandReady === false) return '';
  if (!FINGERPRINT.test(String(readiness.projectFingerprint || '').toLowerCase())) return '';
  if (String(readiness.productionJobId || '')) return '';
  if (!String(readiness.projectId || '')) return '';
  const id = cardId || readiness.cardId || '';
  if (!id || !readiness.bootId) return '';
  return `${id}:${readiness.bootId}`;
}

/** The standalone controller the open project gets from the card's parts. */
export function controllerFromCardParts(currentProject, parts) {
  const nextOutputs = Array.isArray(parts?.outputs) ? parts.outputs : null;
  const installedController = parts?.devices?.standaloneController || parts?.standaloneController || {};
  const base = currentProject?.devices?.standaloneController || {};
  const { recoveredStartup: _previousBootLook, ...previous } = base;
  return {
    ...previous,
    ...installedController,
    ...(installedController.controls ? {
      controls: {
        ...(base.controls || {}),
        ...installedController.controls,
        encoder: { ...(base.controls?.encoder || {}), ...(installedController.controls.encoder || {}) },
      },
    } : {}),
    ...(nextOutputs ? { outputs: nextOutputs } : {}),
    led: {
      ...(base.led || {}),
      ...(installedController.led || {}),
      ...(parts?.led || {}),
      // A card read reports its configured byte order, not a human color
      // observation. Keep any earlier proof only if it still matches.
      ...(parts?.colorOrder ? { colorOrder: parts.colorOrder } : {}),
      ...(nextOutputs ? {
        outputs: nextOutputs,
        pixels: nextOutputs.reduce((sum, output) => sum + Number(output.pixels || 0), 0),
      } : {}),
    },
  };
}

/** The whole project rebuilt from the card's parts, ready for replaceProject. */
export function projectFromCardParts(currentProject, parts, status = null) {
  return {
    ...currentProject,
    ...(status?.projectId ? { id: status.projectId } : {}),
    name: adoptedProjectName(currentProject?.name, status),
    ...(parts?.origin ? { origin: parts.origin } : {}),
    ...(Array.isArray(parts?.portRoles) ? { portRoles: parts.portRoles } : {}),
    layout: {
      ...(currentProject?.layout || {}),
      strips: parts.strips,
      layerGroups: parts.layerGroups || [],
      starterPending: false,
      patchBoard: parts.patchBoard,
      wiring: parts.wiring,
    },
    devices: {
      ...(currentProject?.devices || {}),
      standaloneController: controllerFromCardParts(currentProject, parts),
    },
    // What the card is playing, not this window's last pick. Without this a
    // window that opens the card's version keeps showing its own look.
    ...(status?.currentPatternId && status.currentPatternId !== 'blackout' ? {
      pattern: patternFromCard(currentProject?.pattern, status.currentPatternId),
    } : {}),
  };
}

/** Recover only card-backed content, with empty Studio-only artwork and assets. */
export function recoveredProjectFromCardParts(parts, status) {
  return projectFromCardParts(createDefaultProject(), parts, status);
}

function patternFromCard(previous = {}, patternId) {
  if (previous?.activePatternId === patternId) return previous;
  // The palette belonged to the previous pick; the pattern's own default applies.
  const { palette, ...rest } = previous || {};
  return { ...rest, activePatternId: patternId };
}
