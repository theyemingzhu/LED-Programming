// The card is where browsers meet, on every screen. Card Home runs its own
// pick-up (lw-setup.jsx); this covers a fresh browser that opens straight onto
// any other screen, such as a #screen=pattern link. Same guard, same
// adoption machine, once per card boot. It renders nothing.
//
// useOpenCardProject is the same adoption, run on the owner's request:
// "Open the card's version" after another window changed the card. The
// adoption machine saves this window's own work first (the project-switch
// save barrier), so nothing open here is lost.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { cardSwitchPending, subscribeCardSwitch } from '../lib/cardSwitch.js';
import { canRecoverSvg, connectedSvgArtwork, readSvgConnection, svgImportTarget, svgRecoveryControl } from '../lib/reconnectSvg.js';
import { BEFORE_ACCOUNT_CHANGE, watchAccountChanges } from '../lib/studioAccountEvents.js';
import { useCardActions } from './CardActionsProvider.jsx';
import { deferPassiveLayoutRead, getCardLinkState } from '../lib/cardLink.js';
import { whenPickupVisible } from '../lib/passiveCardPickup.js';
import { cardPickupKey, noteOpenedPickerCopy, projectFromCardParts, recoveredProjectFromCardParts } from '../lib/cardPickup.js';
import { automaticPickupCurrent, keepProjectForCardControls } from '../lib/cardPicker.js';
import { studioFingerprintForCard } from '../lib/cardCapabilityEvidence.js';
import { createProjectLibraryRecord, listProjectLibraryRecords, saveProjectLibraryRecord } from '../lib/projectStorage.js';
import { returningTabPickup, verifiedTabRecovery } from '../lib/cardTabRecovery.js';
import { createProjectId } from '../lib/projectModel.js';
import { ARTWORK_READONLY_KIND } from '../lib/artworkSend.js';
import { cardCopyOrigin, cardPartialOrigin } from '../lib/projectCopyLabel.js';
import { installedProjectIdFromCardStatus } from '../lib/cardReadiness.js';
import { lifecycleLabel } from '../lib/projectLifecycle.js';
import { getActiveCardTransportAuthority } from '../lib/cardTransport.js';
import { readCardLayoutBackup } from '../lib/cardLayoutBackup.js';
import { saveInstalledLayoutBackup } from '../lib/installedLayoutBackup.js';

// Consumers share the same result, including a confirmed empty list.
// Missing permission and incomplete reads stay retryable. Hold only the latest
// card, boot and project head, and discard it on a successful backup write.
export const EMPTY_CARD_BACKUP = Symbol('empty card backup');
let backupRead = null;
export function readCardBackupResult(cardLink, verifiedAuthority = null) {
  const cardId = String(cardLink?.card?.id || cardLink?.readiness?.cardId || '').trim();
  const bootId = String(cardLink?.readiness?.bootId || '');
  if (!cardId || !bootId) return Promise.resolve(null);
  const key = JSON.stringify([cardId, bootId, cardLink.readiness.projectHead || '', cardLink.disconnectGeneration]);
  if (backupRead?.key === key) return backupRead.read;
  const authority = verifiedAuthority || getActiveCardTransportAuthority(cardLink.host);
  if (!authority || authority.cardId !== cardId || authority.bootId !== bootId) return Promise.resolve(null);
  const check = {};
  const read = readCardLayoutBackup({ authority, emptyResult: EMPTY_CARD_BACKUP, layoutCheck: check, layoutLink: cardLink });
  backupRead = { key, read, check };
  read.then(value => { if (!value && backupRead?.read === read) backupRead = null; });
  return read;
}
export async function readCardBackupOnce(cardLink) {
  const result = await readCardBackupResult(cardLink);
  return result === EMPTY_CARD_BACKUP ? null : result;
}
// An installed playback config and the editable layout are separate stores.
// A different project or a superseded head must not become the open draft.
export async function readInstalledBackup(link, emptyResult = null, tabView) {
  const initial = link?.readiness;
  const id = installedProjectIdFromCardStatus(initial || {});
  if (!id || !initial?.projectHead || !initial.bootId) return null;
  const found = await readCardBackupResult(link);
  if (found === EMPTY_CARD_BACKUP) {
    if (tabView) tabView.tabReason = 'layout-empty';
    return emptyResult;
  }
  if (found?.projectId === id && found?.head === initial.projectHead) return found;
  if (found && tabView) tabView.tabReason = 'layout-project';
  return null;
}

// A library lookup or the layout read may finish after a screen change,
// a draft edit, a different card or a reboot. Check again inside replaceProject.
export function guardStarterPickup(link, readLifecycle, stillHere) {
  const before = link.readiness;
  const { generation, editedRevision } = readLifecycle();
  return () => {
    const active = getCardLinkState();
    const lifecycle = readLifecycle();
    return stillHere() && lifecycle.generation === generation && lifecycle.editedRevision === editedRevision
      && lifecycleLabel(lifecycle) === 'New project'
      && active.disconnectGeneration === link.disconnectGeneration
      && ['connected-direct', 'connected-bridge'].includes(active.state)
      && ['cardId', 'bootId', 'projectId', 'projectFingerprint', 'projectHead'].every(key =>
        active.readiness?.[key] === before?.[key]);
  };
}
export function automaticStarterCurrent(selected, readLifecycle, current = automaticPickupCurrent(selected), savedMatch = false) {
  const link = { ...selected, card: { ...selected.card }, readiness: { ...selected.readiness } };
  return guardStarterPickup(link, readLifecycle, () => {
    const live = getCardLinkState();
    return current() && !deferPassiveLayoutRead(live, { starter: true, savedMatch }) && live.card?.id === link.card?.id && live.validatedBootId === link.validatedBootId
      && live.operationGeneration === link.operationGeneration && live.host === link.host && live.transport === link.transport
      && live.readiness?.projectRevision === link.readiness?.projectRevision;
  });
}

export function forgetCardBackupReads() { backupRead = null; }

// The reconnected app and the writer both need the previous owner. Share
// that read for this exact boot and head, including a truly empty store.
export async function saveCardBackupAfterInstall(options) {
  const result = await saveInstalledLayoutBackup({
    ...options,
    read: async ({ authority, card, emptyResult, layoutCheck }) => {
      const reading = readCardBackupResult({
        host: authority.host, card: { id: card.cardId }, readiness: card,
        operationGeneration: authority.operationGeneration,
        disconnectGeneration: getCardLinkState().disconnectGeneration,
      }, authority);
      // Capture this exact shared read before a failure evicts it.
      const check = backupRead?.read === reading ? backupRead.check : null;
      const previous = await reading;
      if (!previous && layoutCheck && check) Object.assign(layoutCheck, check);
      return previous === EMPTY_CARD_BACKUP ? emptyResult : previous;
    },
  });
  if (result.ok) forgetCardBackupReads();
  return result;
}

export function useOpenCardProject() {
  const { serializeProject, replaceProject, markProjectInstalled, readProjectLifecycle, isProjectLifecycleMarkerCurrent, origin } = useProject();
  const cardActions = useCardActions();
  // Read live: an adoption that began before a piece was opened must still see it.
  const originRef = useRef(origin);
  originRef.current = origin;
  return useCallback(async ({ report = () => {}, keepCopy = false, rebuild = false, cloudId = '', backup = null, useBackup = false, asCopy = false, starterCurrent, switchCheck, preferInstalled = false, prior, readTabRecords, readLayout = readInstalledBackup } = {}) => {
    if (!cardActions?.adoptCardProject) return { ok: false, reason: 'unavailable' };
    if (keepCopy) {
      // This window's work shares the card project's id, so the save barrier
      // alone would store it under the record the card's version replaces.
      // Keep it as its own saved project before anything is replaced.
      try {
        const mine = serializeProject();
        saveProjectLibraryRecord(createProjectLibraryRecord({
          ...mine,
          id: createProjectId(),
          name: `Copy of ${String(mine?.name || 'Untitled Project').trim() || 'Untitled Project'}`,
        }));
      } catch (error) {
        report({ status: 'error', message: 'Studio could not keep a copy of this window\'s project, so nothing was replaced.' });
        return { ok: false, reason: 'copy-failed', error };
      }
    }
    // "Make my own copy": the same strips and wiring under a NEW project id,
    // marked as a copy of the card's project. It is not installed on the card,
    // so nothing here marks it so; saving it to the card does that.
    const copyIdentity = () => {
      const link = getCardLinkState();
      return {
        sourceProjectId: installedProjectIdFromCardStatus(link?.readiness || {}),
        cardId: String(link?.card?.id || link?.readiness?.cardId || '').trim(),
      };
    };
    const targetCurrent = before => {
      const now = getCardLinkState();
      return ['connected-direct', 'connected-bridge'].includes(now.state)
        && now.card?.id === before.card?.id && now.readiness?.cardId === before.card?.id
        && now.operationGeneration === before.operationGeneration && now.disconnectGeneration === before.disconnectGeneration
        && (!switchCheck || switchCheck.current())
        && ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
          .every(key => now.readiness?.[key] === before.readiness?.[key]);
    };
    // Card copies have no library save destination. The outgoing association
    // cannot follow the replacement, even if both cards use the same project ID.
    const detachPrevious = async (replacement, before) => {
      const changed = { ok: false, reason: 'card-project-mismatch', replacementCommitted: true };
      try {
        const association = await cardActions.onMatchedProjectLoaded({ source: 'unassociated', expectedMarker: replacement.marker });
        if (!association?.ok) return { ...changed, reason: association?.reason || 'association-handoff-failed' };
        if (!isProjectLifecycleMarkerCurrent(replacement.marker) || !targetCurrent(before)) return changed;
        return null;
      } catch { return changed; }
    };
    const recordInstallation = (replacement, status, readiness, pickup) => {
      const marker = replacement.marker || {};
      markProjectInstalled?.({
        generation: marker.generation,
        revision: marker.revision,
        cardId: status?.cardId || readiness.cardId || '',
        projectRevision: Number(status?.projectRevision ?? readiness.projectRevision),
        projectFingerprint: status?.projectFingerprint || readiness.projectFingerprint || '',
        studioFingerprint: studioFingerprintForCard(replacement.project, getCardLinkState(), status?.projectFingerprint || readiness.projectFingerprint),
        verified: true,
      }, pickup ? { adoptedProject: replacement.project } : { project: replacement.project });
    };
    const applyCardParts = async (parts, status = null, { canApply } = {}) => {
      // The card reads can finish after the owner has started editing the
      // blank project. Check both the live card and the original workspace
      // again when React is actually ready to install the replacement.
      const current = () => (!starterCurrent || starterCurrent()) && (!switchCheck || switchCheck.current()) && (!canApply || canApply());
      if (!current()) return { ok: false, reason: 'cancelled' };
      if (!Array.isArray(parts?.strips) || !parts.strips.length) return { ok: false, reason: 'no-strips' };
      if (asCopy) {
        const replacement = await replaceProject({
          ...recoveredProjectFromCardParts(parts, status),
          id: createProjectId(),
          origin: cardCopyOrigin({ ...copyIdentity(), partial: true }),
        }, { confirmDiscard: () => true, canApply: current });
        return replacement?.ok ? { ok: true } : { ok: false, reason: replacement?.reason || 'replace-failed' };
      }
      // A piece opened read-only keeps its marker: the card's own parts never
      // replace it. Without this a card that finishes connecting a moment after
      // the piece was opened swaps in a project that has no marker, and the
      // person is no longer held to the version they were shown.
      if (originRef.current?.kind === ARTWORK_READONLY_KIND) return { ok: false, reason: 'read-only-artwork' };
      const selected = getCardLinkState();
      const readiness = selected.readiness || {};
      const pickup = Boolean(switchCheck || starterCurrent);
      if (pickup && (!status?.projectId || status.projectId !== readiness.projectId
        || (switchCheck && !await switchCheck.verifyTarget()) || !current())) return { ok: false, reason: 'card-project-mismatch' };
      // Switching cards opens a fresh document. Only an explicit import into
      // the owner's open layout should retain its name and Studio-only data.
      const project = pickup ? recoveredProjectFromCardParts(parts, status) : projectFromCardParts(serializeProject(), parts, status);
      const replacement = await replaceProject(project, { confirmDiscard: () => true, canApply: current });
      if (!replacement?.ok) return { ok: false, reason: replacement?.reason || 'replace-failed' };
      if (pickup) {
        const failed = await detachPrevious(replacement, selected);
        if (failed) return failed;
      }
      recordInstallation(replacement, status, readiness, pickup);
      return { ok: true };
    };
    const returning = prior && preferInstalled && switchCheck && !starterCurrent && !useBackup && !asCopy && !cloudId && !rebuild
      ? returningTabPickup(getCardLinkState, prior, readTabRecords || listProjectLibraryRecords) : null;
    // New card layouts keep the SVG. Older copies may carry only strips and wiring.
    const openBackup = async (found, selected = getCardLinkState(), tabCurrent, tabSaved, { passiveView = false } = {}) => {
      if (!found?.project) return { ok: false, reason: 'no-backup' };
      if (starterCurrent && !starterCurrent()) return { ok: false, reason: 'cancelled' };
      if (originRef.current?.kind === ARTWORK_READONLY_KIND) return { ok: false, reason: 'read-only-artwork' };
      const cardId = String(selected?.card?.id || '').trim();
      const lifecycle = readProjectLifecycle();
      const before = { generation: lifecycle.generation, revision: lifecycle.editedRevision };
      const current = () => (!tabCurrent || tabCurrent()) && (!starterCurrent || starterCurrent())
        && targetCurrent(selected) && isProjectLifecycleMarkerCurrent(before);
      if (!current() || (!asCopy && (found.projectId !== installedProjectIdFromCardStatus(selected.readiness)
        || found.project.id !== found.projectId || (selected.readiness.projectHead && found.head !== selected.readiness.projectHead)))) {
        return { ok: false, reason: 'card-project-mismatch' };
      }
      const recovery = returning || (!tabCurrent && preferInstalled && switchCheck && !starterCurrent && !useBackup && !asCopy
        ? await verifiedTabRecovery({ link: selected, backup: found, records: readTabRecords || listProjectLibraryRecords,
          inspect: cardActions.adoptCardProject, current }) : null);
      const canApply = () => current() && (!recovery || recovery.unchanged());
      if (!canApply()) return { ok: false, reason: 'card-project-mismatch' };
      // Saving an empty starter would turn it into a library project and
      // defeat the untouched-starter check. Owner-initiated switches still save.
      // The online lookup already passed the same save barrier. Its
      // snapshot must remain current all the way through replacement.
      const saved = starterCurrent ? null : tabSaved || await cardActions.saveBeforeSwitch?.();
      if (!starterCurrent && !saved?.ok) {
        report({ status: 'error', message: 'Studio could not save the current project first, so nothing was replaced.' });
        return { ok: false, reason: saved?.reason || 'save-failed' };
      }
      if (!starterCurrent && switchCheck && !await switchCheck.verifyTarget({ offlineLayout: true, passiveView })) return { ok: false, reason: 'card-project-mismatch' };
      const { cardBinding, ...layout } = found.project;
      const replacement = await replaceProject(recovery ? structuredClone(recovery.project) : (asCopy
        ? {
          ...found.project,
          id: createProjectId(),
          origin: cardCopyOrigin({ sourceProjectId: found.projectId || copyIdentity().sourceProjectId, cardId, partial: true }),
        }
        : {
          ...layout,
          ...(cardBinding?.cardId === cardId ? { cardBinding } : {}),
          ...(found.projectId ? { id: found.projectId } : {}),
          origin: cardPartialOrigin(cardId),
        }), { confirmDiscard: () => true, canApply });
      if (replacement?.ok && !asCopy && selected.readiness?.cardId === cardId) {
        const failed = await detachPrevious(replacement, selected);
        if (failed) return failed;
        if (recovery) {
          if (!replacement.project || !recovery.unchanged(replacement.project)) {
            return { ok: false, reason: 'card-project-mismatch', replacementCommitted: true };
          }
          recordInstallation(replacement, selected.readiness, selected.readiness, true);
          return { ok: true, source: 'browser' };
        }
        noteOpenedPickerCopy(readProjectLifecycle, selected.readiness, found, replacement.marker, passiveView);
      }
      return replacement?.ok ? { ok: true, source: 'backup' } : { ok: false, reason: replacement?.reason || 'replace-failed' };
    };
    if (returning) return openBackup(returning);
    if (useBackup) return openBackup(backup || await readCardBackupOnce(getCardLinkState()));
    // The library's own project first: it carries the real layout and artwork.
    // Rebuilding straight strips from the card is the fallback, or the explicit
    // "Rebuild from the card" request.
    if (!rebuild && cardActions.openLibraryProject) {
      const fromLibrary = await cardActions.openLibraryProject({ cloudId, starterCurrent, switchCheck, preferInstalled,
        readLayout, openLayout: openBackup });
      if (fromLibrary.ok) return { ok: true, source: fromLibrary.source || 'library' };
      if (fromLibrary.replacementCommitted || fromLibrary.reason === 'card-read-timeout'
        || fromLibrary.reason === 'card-project-mismatch') return fromLibrary;
      if (fromLibrary.reason !== 'not-in-library') {
        report({ status: 'error', message: 'Studio could not save the current project first, so nothing was replaced.' });
        return { ok: false, reason: fromLibrary.reason };
      }
      if (cloudId) return { ok: false, reason: 'not-in-library' };
      // Not in any library this browser can read: the card's own layout copy
      // keeps the wiring and strips, which beats guessing straight strips.
      if (starterCurrent && !starterCurrent()) return { ok: false, reason: 'cancelled' };
      const link = getCardLinkState();
      const selected = { ...link, readiness: { ...link.readiness } };
      const found = await readLayout(selected, EMPTY_CARD_BACKUP);
      if (switchCheck && !targetCurrent(selected)) return { ok: false, reason: 'card-project-mismatch' };
      // A failed read on a deliberate switch cannot turn generated strips
      // into a verified replacement for the saved layout. A confirmed empty
      // list or a card with no layout head still permits reconstruction.
      if (switchCheck && selected.readiness?.projectHead && !found) return { ok: false, reason: 'layout-read-failed' };
      if (found && found !== EMPTY_CARD_BACKUP) return openBackup(found, selected);
    }
    if (starterCurrent && !starterCurrent()) return { ok: false, reason: 'cancelled' };
    return cardActions.adoptCardProject({ strategy: 'reconstruct', applyCardParts, isCurrent: starterCurrent,
      preserveCurrentProject: Boolean(switchCheck && !starterCurrent), openPatterns: () => {}, report });
  }, [cardActions, serializeProject, replaceProject, markProjectInstalled, readProjectLifecycle, isProjectLifecycleMarkerCurrent]);
}

// The card can be opened from any screen, including Card itself. Older
// layouts may contain nothing but the physical strips. Once the install is
// verified, read one listed drawing without opening it as the active project.
function useCardArtwork(cardLink) {
  const library = useOptionalCloudLibrary();
  const { origin, svgText, projectLoading, projectLifecycle, readProjectLifecycle, serializeProject,
    projectReplacementPending, isProjectLifecycleMarkerCurrent, recoverCardArtwork } = useProject();
  const switching = useSyncExternalStore(subscribeCardSwitch, cardSwitchPending, cardSwitchPending);
  const { generation, editedRevision: revision } = projectLifecycle;
  const project = useMemo(() => origin?.kind === 'card-partial' && !svgText && !revision
    && !projectLoading && !projectReplacementPending && !switching ? serializeProject() : null,
  [origin, svgText, revision, projectLoading, projectReplacementPending, switching, serializeProject]);
  const target = project && svgImportTarget(library, cardLink, project);
  const key = target?.record?.summary?.art && projectLifecycle.installation?.verified ? target.key : '';
  const latest = useRef(null);
  const attempted = useRef(null);
  useLayoutEffect(() => { latest.current = { library, project }; });
  useEffect(() => {
    if (!key || attempted.current === generation) return;
    const marker = { generation, revision };
    const control = svgRecoveryControl(cardLink);
    let active = true;
    const cancel = () => { active = false; };
    const current = () => active && !document.hidden && !document.prerendering
      && isProjectLifecycleMarkerCurrent(marker) && !cardSwitchPending()
      && latest.current.project === project
      && svgImportTarget(latest.current.library, getCardLinkState(), project).key === key;
    const eligible = () => current() && canRecoverSvg(project, getCardLinkState(), readProjectLifecycle(), control);
    const recover = async () => {
      if (!eligible()) return;
      attempted.current = generation;
      const drawing = await readSvgConnection({ target, partial: project, library, current });
      if (!drawing || !current()) return;
      const { parseLayoutSvg } = await import('../lib/parseLayoutSvg.js');
      if (!eligible()) return;
      const parsed = parseLayoutSvg(drawing.text);
      if (parsed.error || !current()) return;
      const artwork = connectedSvgArtwork(parsed, project.layout, drawing);
      recoverCardArtwork(project, marker, artwork, drawing.strips);
    };
    const unwatch = watchAccountChanges(cancel);
    window.addEventListener(BEFORE_ACCOUNT_CHANGE, cancel);
    const stop = whenPickupVisible(() => {
      // A missing or unreadable drawing leaves the original project intact.
      Promise.resolve().then(recover).catch(() => {});
    });
    return () => {
      cancel();
      stop?.();
      unwatch();
      window.removeEventListener(BEFORE_ACCOUNT_CHANGE, cancel);
    };
  }, [key, project, generation, revision, isProjectLifecycleMarkerCurrent, readProjectLifecycle, recoverCardArtwork]);
}

export function CardPickup({ cardLink, active }) {
  useCardArtwork(cardLink);
  const { serializeProject, projectLifecycle, readProjectLifecycle } = useProject();
  const openCardProject = useOpenCardProject();
  const doneRef = useRef('');
  const connected = ['connected-direct', 'connected-bridge'].includes(cardLink?.state);
  const readiness = cardLink?.readiness || {};
  const key = active && !keepProjectForCardControls(cardLink) && !deferPassiveLayoutRead(cardLink, { starter: true }) ? cardPickupKey({
    project: serializeProject(), projectLifecycle, connected, readiness, cardId: cardLink?.card?.id,
  }) : '';

  useEffect(() => {
    if (!key || doneRef.current === key) return;
    doneRef.current = key;
    // Quiet by design: the owner did nothing, so a failure raises no alert;
    // Card Home still offers "Open installed project".
    let active = true;
    const current = automaticStarterCurrent(cardLink, readProjectLifecycle);
    const starterCurrent = () => active && current();
    // The page can become hidden while the library lookup is in flight.
    // Check again before starting a new read, without pausing a shared read.
    let cancelWait;
    const readLayout = (link, empty) => new Promise(resolve => {
      if (!starterCurrent()) { resolve(null); return; }
      const cancel = whenPickupVisible(() => resolve(starterCurrent() ? readInstalledBackup(link, empty) : null));
      if (cancel) cancelWait = () => { cancel(); resolve(null); };
    });
    cancelWait = whenPickupVisible(() => {
      if (starterCurrent()) openCardProject({ starterCurrent, readLayout }).catch(error => console.warn('Lightweaver card pick-up did not complete', error));
    });
    return () => { active = false; cancelWait?.(); doneRef.current = ''; };
  }, [key]);
  return null;
}
