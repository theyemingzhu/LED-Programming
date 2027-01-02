// Card Home, the footer chip and the install action all ask the same question:
// how does the open project relate to the project the connected card plays?
// This hook gathers the inputs (card link, open project, signed-in library,
// this browser's memory), asks lib/cardProjectLink.js, and runs the action the
// answer offers. Nothing here decides wording.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { deferPassiveLayoutRead, getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { getCardWriteLeaseRegistry } from '../lib/cardWriteLease.js';
import { whenPickupVisible } from '../lib/passiveCardPickup.js';
import { cardSwitchPending, subscribeCardSwitch } from '../lib/cardSwitch.js';
import { getCardController } from '../lib/cardController.js';
import { guardSwitchedEditor } from '../lib/installedLook.js';
import { classifyCardReadiness, installedProjectIdFromCardStatus } from '../lib/cardReadiness.js';
import { useProject } from '../state/ProjectContext.jsx';
import { useCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useOpenArtwork } from '../components/projects/useOpenArtwork.js';
import { useCardActions } from './CardActionsProvider.jsx';
import { EMPTY_CARD_BACKUP, readCardBackupResult, useOpenCardProject } from './CardPickup.jsx';
import { deriveCardProjectLink, libraryVersionForPartial, verifyLibraryVersion } from '../lib/cardProjectLink.js';
import { studioFingerprintsForCard } from '../lib/cardCapabilityEvidence.js';
import { reconcileCardProjectFingerprint } from '../lib/cardProjectResolver.js';
import { readCardProjectMemory, rememberCardProject } from '../lib/cardProjectMemory.js';
import { projectFromCardParts } from '../lib/cardPickup.js';
import { projectSkeletonFromCardStatus } from '../lib/discoveryCommit.js';
import { createDefaultProject, createProjectId } from '../lib/projectModel.js';
import { projectCopyKind } from '../lib/projectCopyLabel.js';
import { PROJECT_LIBRARY_FULL } from '../lib/projectStorage.js';
import { cardElement } from '../lib/cardElements.js';
import { LOAD_VERSION_ROUTE, NOTHING_SENT_SENTENCE, newVersionForCard, nothingSentError, publishedLoadState } from '../lib/artworkSend.js';
import { wifiJoinPending } from '../lib/wifiJoinPending.js';

// A customer's Load is the ordinary install handoff: the save starts on its own
// and replace=project says the press was the intent to replace whatever the card
// plays. Its finish line is Patterns, which a read-only artwork project cannot
// reach, so the route settles on Card Home (lib/artworkSend.js).
export { LOAD_VERSION_ROUTE };
export const INSTALL_ROUTE = '#screen=card&section=setup&task=install-project&next=patterns';
const LOAD_CHANGED = 'The card or version changed while opening. Check the card and choose the version again. Nothing was sent.';
const REPLACE_ROUTE = `${INSTALL_ROUTE}&replace=project`;

function useLibrarySafely() {
  // Some screens render without the library provider (standalone tests).
  try { return useCloudLibrary(); } catch { return null; }
}

/** Suggest a name only when making a new project from a card's strips. */
export function nameForCardStrips(cardId) {
  const element = cardElement(cardId);
  if (element) return `${element} strips`;
  const short = String(cardId || '').replace(/^lw-/, '').slice(0, 6);
  return short ? `Card ${short} strips` : 'Card strips';
}

function backupSelectionKey(link) {
  const status = link?.readiness;
  return JSON.stringify([
    link?.card?.id, status?.cardId, status?.bootId, link?.validatedBootId,
    installedProjectIdFromCardStatus(status), status?.projectHead, status?.projectRevision, status?.projectFingerprint,
    link?.host, link?.transport, link?.operationGeneration, link?.disconnectGeneration,
  ]);
}

function sameLoadTarget(route, target) {
  const live = getCardLinkState();
  return window.location.hash === route && !cardSwitchPending()
    && isCardLinkConnected(live) && !live.missedPings
    && !wifiJoinPending(live.readiness?.wifi) && backupSelectionKey(live) === target;
}

export function useCardProjectLink() {
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const { projectId, projectName, origin: projectOrigin, starterPending, serializeProject, replaceProject, projectLifecycle, readProjectLifecycle, isProjectLifecycleMarkerCurrent, readStudioFingerprints } = useProject();
  const switchingCard = useSyncExternalStore(subscribeCardSwitch,
    () => cardSwitchPending(projectLifecycle, readProjectLifecycle?.()), cardSwitchPending);
  const library = useLibrarySafely();
  const openArtwork = useOpenArtwork(library);
  const cardActions = useCardActions();
  const openCardProject = useOpenCardProject();

  const [backupRead, setBackupRead] = useState(null);

  const connected = isCardLinkConnected(cardLink);
  const readiness = cardLink?.readiness || null;
  const cardId = String(cardLink?.card?.id || readiness?.cardId || '').trim();
  const installedId = readiness ? installedProjectIdFromCardStatus(readiness) : '';
  const blank = Boolean(readiness) && classifyCardReadiness(readiness, { expectedCard: cardLink?.expectedCard }).state === 'blank';

  // This comparison is hidden during the handoff. Once settled, use one
  // build of both variants for the installed match and the draft check.
  const openFingerprints = connected && projectId && !switchingCard
    ? readStudioFingerprints?.(serializeProject, cardLink, projectLifecycle) ?? studioFingerprintsForCard(serializeProject(), cardLink)
    : [];
  const openFingerprint = reconcileCardProjectFingerprint(openFingerprints, readiness?.projectFingerprint);
  // Has the open project moved on since this browser installed it on (or
  // adopted it from) this card? Only a record bound to exactly what the card
  // reports can answer: the card must hold the record's install, and the
  // project's structure must no longer be the one the record names. Without
  // such a record the answer is unknown, and nothing is claimed.
  const installation = projectLifecycle?.installation || null;
  const draftMoved = useMemo(() => {
    const cardFp = String(readiness?.projectFingerprint || '').trim().toLowerCase();
    const recorded = String(installation?.studioFingerprint || '').trim().toLowerCase();
    if (!openFingerprints.length || !installation || !recorded || !cardFp) return null;
    if (String(installation.cardId || '').trim() !== cardId) return null;
    if (String(installation.projectFingerprint || '').trim().toLowerCase() !== cardFp) return null;
    return !openFingerprints.some(value => String(value || '').toLowerCase() === recorded);
  }, [installation, readiness?.projectFingerprint, cardId, openFingerprints]);
  const bootKey = backupSelectionKey(cardLink);
  const statusOnly = deferPassiveLayoutRead(cardLink);
  // An old result cannot describe the new card, even for the render before
  // the effect runs. Only an actual empty list confirms there is no copy.
  const backupPending = backupRead?.key !== bootKey;
  const backup = backupPending ? null : backupRead.backup;
  // The offline layout copy, read once per card boot while connected.
  useEffect(() => {
    // A stream can start or end without changing an already checked layout.
    if (connected && !backupPending) return;
    let live = true;
    setBackupRead(null);
    let timer = null;
    let cancelWait;
    // The card's transport can still be settling right after connect, so a
    // miss is asked again a few times. Silence still proves nothing.
    const current = link => live && isCardLinkConnected(link) && backupSelectionKey(link) === bootKey;
    const retry = tries => { timer = setTimeout(() => attempt(tries), 1500); };
    const attempt = tries => {
      if (live) cancelWait = whenPickupVisible(() => read(tries));
    };
    const read = tries => {
      const link = getCardLinkState();
      if (!current(link) || deferPassiveLayoutRead(link)) return;
      // A passive layout check asks for its own permission. Let the writer
      // finish on this card first, without spending any read attempts.
      // putPiece releases the switch after publishing the automatic install
      // route, before its writer can mount and claim the controller.
      const replacing = link.readiness?.capabilities?.controllerLease && window.location.hash === LOAD_VERSION_ROUTE;
      const writers = getCardWriteLeaseRegistry();
      if (replacing || writers.holds(cardId) || writers.readOwner(cardId)) return retry(tries);
      readCardBackupResult(link).then(found => {
        if (!current(getCardLinkState())) return;
        if (found === EMPTY_CARD_BACKUP) { setBackupRead({ key: bootKey, backup: null }); return; }
        if (found) {
          if (found.projectId === installedId && (!readiness?.projectHead || found.head === readiness.projectHead)) {
            setBackupRead({ key: bootKey, backup: found });
          }
          return;
        }
        if (tries > 1) retry(tries - 1);
      });
    };
    if (connected && cardId && !statusOnly) attempt(6);
    return () => { live = false; cancelWait?.(); if (timer) clearTimeout(timer); };
  }, [connected, cardId, bootKey, installedId, readiness?.projectHead, statusOnly, backupPending]);
  // Never merge an unrelated browser record into a cloud match. Factory-blank
  // cards get the separate read-only suggestion on Card Home.
  const memory = cardId ? readCardProjectMemory()[cardId] || null : null;
  const signedIn = library?.session?.status === 'authenticated';
  const active = library?.activeProjects;
  // "Not in the library" is only true once the library has said so: a signed-in
  // list that has finished loading (and a role that has a library), or a
  // session known to be signed out. Never while either is still loading.
  const role = library?.session?.role || null;
  const libraryReady = Boolean(library) && (signedIn
    ? library.librarySettled === true && (role === 'owner' || role === 'worker')
    : library.session?.status === 'unauthenticated');
  const partialCopy = useMemo(() => {
    if (!connected || !projectOrigin) return null;
    const project = serializeProject();
    return projectCopyKind(project) === 'card-partial' ? project : null;
  }, [connected, projectOrigin, serializeProject]);
  const partial = Boolean(partialCopy);
  const version = partial && installedId === projectId && readiness?.cardId === cardId
    && readiness.bootId && readiness.bootId === cardLink.validatedBootId && !wifiJoinPending(readiness.wifi)
    ? libraryVersionForPartial(library, cardId, partialCopy) : null;
  const versionKey = version && JSON.stringify([bootKey, version.id, version.revision, version.createdBy,
    version.hash, version.title, version.boundCardId, version.boundCardRevision,
    library.session.accountId || library.session.id || library.session.username, role]);
  const offered = useRef(null);
  useEffect(() => {
    offered.current = versionKey;
    return () => { offered.current = null; };
  }, [versionKey]);
  const libraryMatch = useMemo(() => {
    const found = installedId && Array.isArray(active)
      ? active.find(project => project.embeddedProjectId === installedId) : null;
    return found ? {
      cloudId: found.id,
      canOpenVersion: Boolean(version && version.id === found.id),
      title: found.title || '',
      revision: found.revision,
      updatedAt: found.updatedAt,
      cardRevision: found.boundCardRevision,
      fingerprint: found.projectFingerprint,
    } : null;
  }, [active, installedId, version]);
  // The same record, found among the archived projects.
  const archivedList = library?.archivedProjects;
  const archivedRecord = useMemo(() => (installedId && Array.isArray(archivedList)
    ? archivedList.find(project => project.embeddedProjectId === installedId) || null : null), [archivedList, installedId]);
  const archivedMatch = useMemo(() => (archivedRecord ? {
    cloudId: archivedRecord.id,
    title: archivedRecord.title || '',
    revision: archivedRecord.revision,
    updatedAt: archivedRecord.updatedAt,
    cardRevision: archivedRecord.boundCardRevision,
    fingerprint: archivedRecord.projectFingerprint,
  } : null), [archivedRecord]);
  // After an unarchive the active list arrives on a later render.
  const activeRef = useRef(active);
  activeRef.current = active;
  const artworks = library?.artworks;
  const openRemoteId = library?.activeRemoteProject?.id || '';
  const newVersion = useMemo(
    () => (signedIn && connected ? newVersionForCard(artworks, cardId, {
      role, openProjectId: openRemoteId, openDocumentId: projectId, installedId,
    }) : null),
    [artworks, cardId, connected, openRemoteId, projectId, installedId, role, signedIn],
  );

  const link = useMemo(() => {
    if (!connected || !readiness) return null;
    return deriveCardProjectLink({
      card: {
        blank,
        cardId,
        projectId: installedId,
        projectName: readiness.projectName || readiness.piece?.name || '',
        projectFingerprint: readiness.projectFingerprint || '',
        projectRevision: Number(readiness.projectRevision),
        provisionalSetup: readiness.provisionalSetup,
        outputs: readiness.outputs,
      },
      libraryMatch,
      archivedMatch,
      signedIn,
      libraryReady,
      role,
      backup, backupPending,
      account: library?.session?.status === 'authenticated'
        ? { id: library.session.accountId || library.session.id || '', username: library.session.username || '' } : null,
      newVersion,
      openProject: { id: projectId, name: projectName, fingerprint: openFingerprint, starterPending, origin: projectOrigin,
        installedCardId: installation?.cardId, draftMoved, partial },
    });
  }, [archivedMatch, backup, backupPending, blank, cardId, connected, draftMoved, installation?.cardId, installedId, library?.session, libraryMatch, libraryReady, newVersion, openFingerprint, partial, projectId, projectName, projectOrigin, readiness, role, signedIn, starterPending]);

  // Remember the library record beside the card, so another visit can find it.
  const staleCloudId = Boolean(libraryMatch && memory && cardId && memory.projectId === installedId
    && memory.cloudId !== libraryMatch.cloudId);
  useEffect(() => {
    if (staleCloudId) rememberCardProject(cardId, { ...memory, cloudId: libraryMatch.cloudId });
  }, [staleCloudId, cardId, libraryMatch?.cloudId]);

  const makeFromStrips = useCallback(async () => {
    const parts = projectSkeletonFromCardStatus(getCardLinkState()?.readiness || {});
    if (!parts.strips?.length) return { ok: false, reason: 'no-strips' };
    const saved = await cardActions?.saveBeforeSwitch?.();
    if (saved && !saved.ok) return { ok: false, reason: saved.reason };
    const project = {
      ...projectFromCardParts(createDefaultProject(), parts, null),
      id: createProjectId(),
      name: nameForCardStrips(cardId),
    };
    return replaceProject(project, { confirmDiscard: () => true });
  }, [cardActions, cardId, replaceProject]);

  // Unarchive the card's project, then open it as "Open <title>" does. A failed
  // unarchive reports an error and changes nothing.
  const restoreArchived = useCallback(async ({ report } = {}) => {
    const record = archivedRecord;
    if (!record || !library?.unarchiveProject) return { ok: false, reason: 'not-in-archive' };
    const restored = await library.unarchiveProject(record);
    if (!restored?.ok) {
      report?.({ status: 'error', message: 'Studio could not restore this project from your archive, so nothing was changed.' });
      return { ok: false, reason: restored?.reason || 'restore-failed' };
    }
    // The open step reads the active list through a ref that follows renders.
    for (let tries = 0; tries < 40 && !(activeRef.current || []).some(project => project.id === record.id); tries += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return openCardProject({ cloudId: record.id, report });
  }, [archivedRecord, library, openCardProject]);

  // Opening the published version updates the live marker immediately.
  // The installer also needs the matching rendered project. A hash change
  // can otherwise start it from the previous render, even for the same ID.
  const [openingVersion, setOpeningVersion] = useState(null);
  useEffect(() => {
    if (!openingVersion) return;
    const { marker, artworkId, version, route, target, report, stillOpen } = openingVersion;
    // switchingCard includes this render gap as well as actual card switches.
    // Wait only for this exact pending document while the selected card stays put.
    const current = signedIn && stillOpen() && isProjectLifecycleMarkerCurrent(marker) && sameLoadTarget(route, target)
      && newVersion?.artworkId === artworkId && !newVersion.maker && newVersion.version === version;
    const state = publishedLoadState(openingVersion, { lifecycle: projectLifecycle, origin: projectOrigin, role, current });
    if (state === 'waiting') return;
    setOpeningVersion(null);
    if (state !== 'ready' || switchingCard) {
      report?.({ status: 'error', message: LOAD_CHANGED });
      return;
    }
    window.location.hash = LOAD_VERSION_ROUTE;
  }, [openingVersion, projectLifecycle, projectOrigin, role, newVersion, signedIn, switchingCard, isProjectLifecycleMarkerCurrent]);

  const run = useCallback(async (actionId, { report } = {}) => {
    // A menu or a click queued before the switch cannot authorize a save to
    // the new card, even if the originating control has since disappeared.
    const current = getCardLinkState();
    if (cardSwitchPending(projectLifecycle, readProjectLifecycle?.())
      || current.operationGeneration !== cardLink.operationGeneration || current.card?.id !== cardLink.card?.id
      || current.readiness?.bootId !== readiness?.bootId) return { ok: false, reason: 'card-project-mismatch' };
    // A published version belongs to this exact artwork and card. A delayed
    // press must not pick up a later connection or bypass the Open check.
    if (link?.artworkId && (actionId === 'open-artwork-project' || actionId === 'save-changes')) {
      const now = getCardLinkState();
      if (!newVersion?.maker || newVersion.artworkId !== link.artworkId || (actionId === 'save-changes' && !newVersion.projectOpen)
        || !isCardLinkConnected(now) || now.card?.id !== cardId || now.operationGeneration !== cardLink.operationGeneration
        || now.readiness?.bootId !== readiness?.bootId || wifiJoinPending(now.readiness?.wifi)
        || installedProjectIdFromCardStatus(now.readiness) !== installedId) {
        report?.({ status: 'error', message: 'The card or project changed. Check the card and open the piece again.' });
        return { ok: false, reason: 'card-project-mismatch' };
      }
    }
    switch (actionId) {
      case 'open-library-version': {
        // The ordinary library opener saves this copy first. Recheck the
        // selection, the editor and the downloaded document before replacing it.
        const marker = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
        const control = getCardController(cardId);
        const stillCurrent = () => {
          const live = getCardLinkState();
          const now = getCardController(cardId);
          return versionKey && offered.current === versionKey && isProjectLifecycleMarkerCurrent(marker)
            && now.state !== 'checking' && now.generation === control.generation
            && !cardSwitchPending() && isCardLinkConnected(live) && !wifiJoinPending(live.readiness?.wifi)
            && backupSelectionKey(live) === bootKey;
        };
        if (link?.primary?.id !== actionId || !stillCurrent()) return { ok: false, reason: 'card-project-mismatch' };
        const checkEditor = guardSwitchedEditor(cardLink, readProjectLifecycle);
        return openCardProject({ cloudId: version.id, report, switchCheck: {
          current: stillCurrent, verify: remote => stillCurrent() && verifyLibraryVersion(version, remote, cardId),
          // This opens a drawing only, even if its playback matches the card.
          onReplaced: () => checkEditor({ untilEdit: true }),
        } });
      }
      case 'open-library-project':
        return openCardProject({ cloudId: libraryMatch?.cloudId, report });
      case 'open-offline-backup':
        return openCardProject({ useBackup: true, backup, report });
      case 'keep-card-version':
        return backup
          ? openCardProject({ useBackup: true, backup, report })
          : openCardProject({ rebuild: true, report });
      case 'restore-archived':
        return restoreArchived({ report });
      case 'take-a-copy':
        return backup
          ? openCardProject({ useBackup: true, backup, asCopy: true, report })
          : openCardProject({ rebuild: true, asCopy: true, report });
      case 'rebuild-from-card':
        return openCardProject({ rebuild: true, report });
      case 'sign-in':
        library?.signIn?.();
        return { ok: true };
      case 'save-online': {
        // The open document already carries the card's project id, so the
        // library record keeps it and other computers recognise the card.
        const saved = await library?.createProject?.(projectName);
        if (saved?.ok) {
          const message = saved.project?.summary?.art === true
            ? 'Saved online with artwork.'
            : partial ? 'Partial copy saved online. The original artwork is still missing.' : 'Saved online.';
          report?.({ status: 'saved', message });
          return { ok: true };
        }
        report?.({ status: 'error', message: 'Online save unconfirmed. Check the online library before trying again.' });
        return { ok: false, reason: saved?.reason || 'save-online-failed' };
      }
      case 'sign-in-to-save':
        library?.signIn?.();
        return { ok: true };
      case 'keep-and-save':
        if (link?.secondary?.id !== actionId || current.readiness?.projectHead !== readiness?.projectHead
          || installedProjectIdFromCardStatus(current.readiness) !== installedId) return { ok: false, reason: 'card-project-mismatch' };
        window.location.hash = REPLACE_ROUTE;
        return { ok: true };
      case 'save-open':
        window.location.hash = REPLACE_ROUTE;
        return { ok: true };
      case 'save-changes':
        // Same project, newer draft: the ordinary install task, not a replace.
        window.location.hash = INSTALL_ROUTE;
        return { ok: true };
      case 'load-artwork-version': {
        // A customer: open what the owner sent, read-only, and run the ordinary save.
        const artwork = (library?.artworks || []).find(item => item.id === link?.artworkId);
        if (!artwork || !library?.openArtworkReadOnly) return { ok: false, reason: 'artwork-missing' };
        const route = window.location.hash;
        const before = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
        const canApply = () => isProjectLifecycleMarkerCurrent(before) && sameLoadTarget(route, bootKey);
        if (!newVersion || newVersion.maker || newVersion.artworkId !== artwork.id || !canApply()) {
          return { ok: false, reason: 'card-project-mismatch' };
        }
        library.selectArtwork(artwork.id);
        const opened = await library.openArtworkReadOnly(artwork, { canApply });
        if (!opened?.ok) {
          if (opened?.reason === 'superseded') report?.({ status: 'error', message: LOAD_CHANGED });
          else if (nothingSentError(opened?.error)) report?.({ status: 'error', message: NOTHING_SENT_SENTENCE });
          return opened || { ok: false, reason: 'open-failed' };
        }
        setOpeningVersion({
          marker: opened.marker, stillOpen: opened.stillOpen, artworkId: artwork.id, version: newVersion.version,
          route, cardId, target: bootKey, report,
        });
        return { ok: true };
      }
      case 'open-artwork-project': {
        // An owner or worker: the artwork's project from the library, then Save to card as usual.
        const artwork = (library?.artworks || []).find(item => item.id === link?.artworkId);
        if (!artwork) return { ok: false, reason: 'artwork-missing' };
        const opened = await openArtwork(artwork);
        if (!opened?.ok) {
          report?.({ status: 'error', message: opened?.error?.message || 'The artwork could not be opened.' });
          return opened || { ok: false, reason: 'open-failed' };
        }
        return opened;
      }
      case 'make-from-strips': {
        const made = await makeFromStrips();
        if (made?.reason === 'library-full') report?.({ status: 'error', message: PROJECT_LIBRARY_FULL.message });
        return made;
      }
      default:
        return { ok: false, reason: 'unknown-action' };
    }
  }, [backup, libraryMatch, library, link?.artworkId, link?.secondary?.id, readiness?.projectHead, makeFromStrips, partial, projectName, openCardProject, restoreArchived,
    cardId, cardLink?.card?.id, cardLink?.operationGeneration, readiness?.bootId, installedId, newVersion, openArtwork,
    projectLifecycle, readProjectLifecycle, isProjectLifecycleMarkerCurrent, version, versionKey, bootKey, link?.primary?.id]);

  return { link: switchingCard ? null : link, run, cardId, installedId };
}
