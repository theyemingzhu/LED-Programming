// What a person can do with a card that answered, or with a wiped one: open the
// piece on it, put another saved piece on it, or start a new piece for it.
// Opening a piece and starting a new one never write to the card. Only putPiece
// does, and only behind a press that names what is replaced with what.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useCardActions } from './CardActionsProvider.jsx';
import { CARD_LOOK_MS, useCardTabs } from './CardTabsContext.jsx';
import { EMPTY_CARD_BACKUP, readInstalledBackup, guardStarterPickup, useOpenCardProject } from './CardPickup.jsx';
import { LOAD_VERSION_ROUTE } from '../lib/artworkSend.js';
import { cardIdAtHand, disconnectCardLink, getCardLinkState, isCardLinkConnected, projectAfterLayoutBackup } from '../lib/cardLink.js';
import { pendingLayoutBackup } from '../lib/installedLayoutBackup.js';
import { canFollowPickerCopy } from '../lib/cardPickup.js';
import { departingTabPickup } from '../lib/cardTabRecovery.js';
import { readKeepOwed } from '../lib/keepOnPiece.js';
import { beginCardSwitch } from '../lib/cardSwitch.js';
import { switchTargetKey } from '../lib/cardTabs.js';
import { canControlCard, cardControlGeneration, watchTabDestination } from '../lib/cardController.js';
import { getFrameEvidence, getLightsDirector } from '../lib/lightsDirector.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { classifyCardReadiness, installedProjectIdFromCardStatus } from '../lib/cardReadiness.js';
import { interruptedStatusRead, probeCardTransport, probeKnownStation } from '../lib/cardTransport.js';
import { suspendLights } from '../lib/lightsHold.js';
import { guardSwitchedEditor } from '../lib/installedLook.js';
import { savedPiece } from '../lib/cardMemory.js';
import { replacementTarget } from '../lib/cardSearchStatus.js';
import { matchesPickerProject, rememberPickerCard, selectPickerCard, wifiJoinPending } from '../lib/cardPicker.js';
import { buildHomeItems, sortHomeItems } from '../lib/homeItems.js';
import { lifecycleLabel } from '../lib/projectLifecycle.js';
import {
  createProjectLibraryRecord, listProjectLibraryRecords, saveProjectLibraryRecord,
  PROJECT_LIBRARY_FULL, PROJECT_LIBRARY_LIMIT, ProjectLibraryFullError,
} from '../lib/projectStorage.js';

const CONNECT_PROBLEMS = {
  'card-busy': 'This card is busy with another task. Let that finish, then try again.',
  'exact-writes-unavailable': 'This card needs a card update before Studio can use it. Open the connection options to update it.',
  'storage-unavailable': 'This browser could not remember the card. Free up browser storage, then try again.',
  'connection-superseded': 'The connection changed while Studio was checking. Try again.',
  'wrong-card': 'A different card answers there now. Look again.',
  'wifi-pending': 'This card is still joining Wi-Fi. Check again when it finishes.',
};
const OPEN_PROBLEM = 'The card is connected, but its piece did not open. Nothing was changed on the card. Try again.';
const CHANGED_TARGET = { ok: false, message: 'The project on this card changed. Find the card again before replacing it.' };

/** Moves Studio's one link to this card. Nothing opens and nothing is written. */
export async function linkToCard(card, { signal, expectedProject, liveSwitch, readTabLabels } = {}) {
  if (signal?.aborted) return { ok: false, reason: 'cancelled' };
  const live = getCardLinkState();
  if (isCardLinkConnected(live) && live.card?.id === card.id) {
    if (wifiJoinPending(live.readiness?.wifi)) return { ok: false, reason: 'wifi-pending', message: CONNECT_PROBLEMS['wifi-pending'] };
    return matchesPickerProject(live.readiness, projectAfterLayoutBackup(live, expectedProject)) ? { ok: true } : CHANGED_TARGET;
  }
  // keepProject: what to open is the person's choice here, so the automatic
  // pick-up of the card's piece stands back.
  const result = await selectPickerCard(card, {
    connect: true, explicitReconnect: true, keepProject: true, signal, expectedProject, liveSwitch, readTabLabels,
  });
  if (signal?.aborted || result.reason === 'cancelled') return { ok: false, reason: 'cancelled' };
  if (result.reason === 'card-project-mismatch') return CHANGED_TARGET;
  if (!result.connected) return { ok: false, reason: result.reason, message: CONNECT_PROBLEMS[result.reason] || 'The card stopped answering. Check that it has power, then look again.' };
  if (result.card) rememberPickerCard(result.card);
  return { ok: true, selection: result };
}

// A library response can arrive after a reboot, an address reassignment, or
// a different document taking this saved entry's place. Recheck before the
// editor replaces the previous design, then guard the actual React commit.
function switchCheckFor(selected, stillSelected, signal, expectedProject) {
  // The project may be reinstalled without a reboot or a change of name.
  // Freeze the actual answer, including when the picker had only an ID.
  const cardId = selected.card.id;
  const projectId = installedProjectIdFromCardStatus(selected.readiness);
  const blank = selected.cardBlank === true;
  const frozen = { ...selected.readiness };
  const { bootId, projectRevision, projectFingerprint } = frozen;
  const { host, operationGeneration, disconnectGeneration } = selected;
  let checkingLayout = false, passiveView = false, unanswered = false;
  // A join can start during the read without changing the boot or project.
  // Once seen, this switch must stop, even if a later cached answer looks ready.
  let wifiPending = wifiJoinPending(selected.readiness?.wifi);
  const matches = next => {
    if (next?.cardId !== cardId) return false;
    if (passiveView && (next.controller?.active || next.controller?.busy || next.requestedPixels !== frozen.requestedPixels || !next.knownGoodProject
      || !next.commandReady || !next.outputReady || next.safeMode || next.provisionalSetup)) return false;
    if (wifiJoinPending(next.wifi)) wifiPending = true;
    if (blank && classifyCardReadiness(next, { expectedCardId: cardId }).blank !== true) return false;
    const live = getCardLinkState();
    const { projectHead } = projectAfterLayoutBackup(live, frozen) || {};
    return !wifiPending && next.bootId === bootId
      && next.projectRevision === projectRevision && next.projectFingerprint === projectFingerprint && next.projectHead === projectHead
      && installedProjectIdFromCardStatus(next) === projectId && matchesPickerProject(next, projectAfterLayoutBackup(live, expectedProject));
  };
  const current = () => {
    if (signal?.aborted || !stillSelected()) return false;
    const live = getCardLinkState();
    return (!checkingLayout || (live.host === host && live.state === 'connected-direct' && live.validatedBootId === bootId
      && live.operationGeneration === operationGeneration && live.disconnectGeneration === disconnectGeneration))
      && matches(live.readiness);
  };
  const verifyTarget = async ({ offlineLayout = false, passiveView: passive = false } = {}) => {
    passiveView ||= passive;
    checkingLayout ||= offlineLayout && selected.state === 'connected-direct';
    if (!current()) return false;
    if (selected.state !== 'connected-direct') return true;
    // After streaming the offline copy a busy card may take longer to
    // answer. Give only the existing silent-GET retry the same four seconds
    // as the initial selection. No other address or command is tried.
    let retry = false;
    const probe = await probeKnownStation({ host, expectedCardId: cardId, signal }, current, checkingLayout ? options => {
      const timeoutMs = retry ? 4000 : options.timeoutMs;
      retry = true;
      return probeCardTransport({ ...options, timeoutMs });
    } : undefined);
    unanswered = checkingLayout && interruptedStatusRead(probe) && current();
    return probe.connected && matches(probe.readiness) && current();
  };
  const verify = remote => Boolean(projectId && remote?.document?.id === projectId) && verifyTarget();
  return { current, verify, verifyTarget, projectId, get wifiPending() { return wifiPending; }, get unanswered() { return unanswered; } };
}

// Never infer the previous installation from the tab or from a later poll.
// The card at the same address could have restarted or been given new work.
function returnTarget(link, allowEmptyHead = false) {
  const id = link.card?.id;
  const status = link.readiness;
  const projectId = installedProjectIdFromCardStatus(status);
  if (!isCardLinkConnected(link) || !id || !link.host || status?.cardId !== id || !projectId || wifiJoinPending(status.wifi)
    || !status.bootId || status.bootId !== link.validatedBootId || !Number.isSafeInteger(status.projectRevision)
    || !status.projectFingerprint || (!status.projectHead && !(allowEmptyHead && status.projectHead === ''))) return null;
  const { bootId, projectRevision, projectFingerprint, projectHead } = status;
  return { id, host: link.host, expectedProject: { projectId, bootId, projectRevision, projectFingerprint, projectHead } };
}

// Only a deliberate warm tab press can overlap the outgoing stream stop.
// The poll pins the destination. It never replaces the press's own GET.
function liveTabGuard(before, card, tab) {
  const next = tab.answer;
  const age = Date.now() - tab.poll.checkedAt;
  const id = before.card.id;
  if (before.state !== 'connected-direct' || before.transport !== 'direct' || before.missedPings
    || id === card.id || before.host === card.host || card.wifiChoice
    || !(age >= 0 && age < CARD_LOOK_MS) || !next?.exact || !next.bootId || next.bootId !== tab.poll.bootId
    || next.cardId !== card.id || next.host !== card.host || !next.projectId || !next.projectFingerprint
    || !Number.isSafeInteger(next.projectRevision) || !next.projectHead) return null;
  const frame = getFrameEvidence(id);
  if (frame?.level !== 'screen' || !['pattern', 'layout'].includes(frame.screen)
    || frame.bootId !== before.validatedBootId || frame.projectId !== before.readiness.projectId
    || !getLightsDirector().isFollowing(id) || !canControlCard(before)) return null;
  const key = switchTargetKey(before);
  if (!key) return null;
  const { host, transport } = before;
  const generation = cardControlGeneration(id);
  const destination = watchTabDestination(next);
  const started = performance.now();
  return () => {
    const live = getCardLinkState();
    // Include the stop in the ordinary four-second direct read window.
    const elapsed = performance.now() - started;
    return elapsed >= 0 && elapsed < 4000 && !live.missedPings && live.host === host && live.transport === transport
      && switchTargetKey(live) === key && generation === cardControlGeneration(id)
      && destination() && canControlCard(live);
  };
}

// A picker selection is only half of a switch. Keep the old controls away
// from the new link until the matching design has actually opened.
export async function openOnCard(card, open, { signal, label = 'Opening the piece…', preserveFailureMessage = false,
  allowBlank = false, readBlank = false, allowEmptySourceHead = false, expectedProject, tab, readTabLabels } = {}) {
  const cancelled = { ok: false, reason: 'cancelled' };
  if (signal?.aborted) return cancelled;
  const finish = beginCardSwitch(card.id, label);
  if (!finish) return { ok: false, reason: 'card-busy', message: 'Another piece is still opening.' };
  const before = getCardLinkState();
  const previous = returnTarget(before, allowEmptySourceHead);
  // An assigned artwork can be read for a verified replacement that has no
  // commands yet. An older picker record may not even have its address.
  // Installation and writes always keep their normal selection checks.
  const reuseBlank = readBlank && before.cardBlank === true && cardIdAtHand(before) === card.id;
  try {
    const guard = previous && tab?.poll && liveTabGuard(before, card, tab);
    const stopped = suspendLights('card-switch');
    if (!guard) await stopped;
    const copying = before.card?.id === card.id && pendingLayoutBackup(before);
    if (copying) {
      await copying.catch(() => null);
      const current = getCardLinkState();
      if (current.operationGeneration !== before.operationGeneration || current.card?.id !== card.id
        || current.disconnectGeneration !== before.disconnectGeneration || current.host !== before.host
        || !matchesPickerProject(current.readiness, projectAfterLayoutBackup(current, before.readiness))) return CHANGED_TARGET;
    }
    if (reuseBlank && signal?.aborted) return cancelled;
    // A busy or invalid choice may return even before the probe. Keep the
    // switch locked until the outgoing stream has settled in that case too.
    const linked = reuseBlank ? { ok: true } : guard
      ? await linkToCard(card, { signal, expectedProject: tab.answer, liveSwitch: { stopped, current: guard }, readTabLabels }).finally(() => stopped)
      : await linkToCard(card, { signal, expectedProject, readTabLabels });
    if (linked.reason === 'wifi-pending') return linked;
    const selected = getCardLinkState();
    // An empty card cannot play yet, but it can receive its first design.
    const blank = (allowBlank || readBlank) && selected.cardBlank && cardIdAtHand(selected) === card.id;
    if (reuseBlank && (wifiJoinPending(before.readiness?.wifi) || wifiJoinPending(selected.readiness?.wifi))) {
      return { ok: false, reason: 'wifi-pending', message: CONNECT_PROBLEMS['wifi-pending'] };
    }
    if (reuseBlank && (!blank || !before.validatedBootId || before.validatedBootId !== selected.readiness?.bootId
      || selected.validatedBootId !== before.validatedBootId || selected.operationGeneration !== before.operationGeneration)) return CHANGED_TARGET;
    if (selected.card?.id !== card.id || (!isCardLinkConnected(selected) && !blank)) {
      return linked.ok ? { ok: false, message: CONNECT_PROBLEMS['connection-superseded'] } : linked;
    }
    const selection = readPersistedCardIdentity()?.pickerSelectionId;
    const stillSelected = () => {
      const now = getCardLinkState();
      return now.card?.id === card.id && (selection ? readPersistedCardIdentity()?.pickerSelectionId === selection
        : now.operationGeneration === selected.operationGeneration);
    };
    let result = linked.ok ? cancelled : linked;
    if (linked.ok && !signal?.aborted) {
      const check = switchCheckFor(selected, stillSelected, signal, expectedProject);
      try { result = await open(selected, check, linked.selection); }
      catch { result = { ok: false, reason: 'open-failed' }; }
      if (check.wifiPending && !result?.ok) result = { ...result, reason: 'wifi-pending' };
      else if (check.unanswered && result?.reason === 'card-project-mismatch') result = { ...result, reason: 'card-no-answer' };
      if (result?.ok && !signal?.aborted) return result;
    }
    const failed = message => signal?.aborted || result?.reason === 'cancelled'
      ? cancelled : { ...result, ok: false, message };
    // The editor can commit before an account change rejects the association.
    // Rolling back only the link would put that new document on the old card.
    if (result?.replacementCommitted || (result?.ok && signal?.aborted)) {
      if (!stillSelected()) return failed(CONNECT_PROBLEMS['connection-superseded']);
      disconnectCardLink();
      return failed('The design opened but the connection changed. Studio disconnected. Choose the card again.');
    }
    // A later independent choice must not be undone by this attempt either.
    const readProblem = result?.reason === 'wifi-pending' ? CONNECT_PROBLEMS['wifi-pending']
      : result?.reason === 'card-no-answer' ? 'The card did not answer the final check. Try opening it again.'
      : result?.reason === 'card-read-timeout' ? 'Opening the saved project timed out.'
      : result?.reason === 'layout-read-failed' ? 'Studio could not read the saved layout. Try opening the card again.'
      : result?.reason === 'card-project-mismatch' ? 'The card or project changed while Studio was opening the piece.' : '';
    const problem = readProblem || (preserveFailureMessage && result?.message ? result.message : 'The piece did not open.');
    if (stillSelected() && previous) {
      if (previous.id === card.id) {
        // linkToCard would reuse the cached live link for the same card.
        const check = switchCheckFor(before, stillSelected, undefined, previous.expectedProject);
        if (before.state === 'connected-direct' && await check.verifyTarget().catch(() => false)
          && check.current()) return failed(readProblem || result?.message || OPEN_PROBLEM);
      } else {
        const restored = await linkToCard(previous, { expectedProject: previous.expectedProject }).catch(() => null);
        const current = getCardLinkState();
        if (restored?.ok && current.card?.id === previous.id && readPersistedCardIdentity()?.id === previous.id
          && isCardLinkConnected(current) && matchesPickerProject(current.readiness, previous.expectedProject)) {
          return failed(`${problem} Studio returned to the previous card.`);
        }
      }
    }
    // A concurrent picker change can invalidate storage during the return
    // probe while this window still holds the rejected card's live link.
    const current = getCardLinkState();
    if (stillSelected() || (current.card?.id === card.id && current.operationGeneration === selected.operationGeneration)) {
      disconnectCardLink();
      return failed(`${problem} Studio disconnected to keep the open design from changing this card.`);
    }
    return failed(result?.message || CONNECT_PROBLEMS['connection-superseded']);
  } finally {
    finish();
  }
}

// A Guest who explicitly connects a second installed card can follow its
// offline layout. Use the same switch lock and rollback as a card tab. This
// never runs as a result of a poll, a reload or a Verify-only address check.
export function usePickerConnection() {
  const { serializeProject, readProjectLifecycle, hasSavedCardPickup } = useProject();
  const cloud = useOptionalCloudLibrary();
  const guest = useRef(false);
  guest.current = cloud?.session?.status === 'unauthenticated' && !cloud.activeRemoteProject;
  const openCardProject = useOpenCardProject();
  return (card, options) => {
    const before = getCardLinkState();
    if (!guest.current || !options.connect || !card.exactWrites || !returnTarget(before, true)
      || before.expectedCard?.id !== before.card.id || before.missedPings || pendingLayoutBackup(before)) {
      return selectPickerCard(card, options);
    }
    const project = serializeProject();
    const generation = readProjectLifecycle().generation;
    const sharedId = project.id === card.projectId;
    const unchanged = () => guest.current && generation === readProjectLifecycle().generation && canFollowPickerCopy({
      project, read: readProjectLifecycle, status: before.readiness, next: card, pending: readKeepOwed().includes(project.id),
      freshRecovery: () => options.explicitReconnect && hasSavedCardPickup?.({ project, marker: { generation, revision: 0 } }, { fresh: true }),
    });
    if (!unchanged()) return selectPickerCard(card, options);
    return openOnCard(card, async (selected, check, selection) => {
      if (!selection?.connected || !unchanged() || !check.current()) return CHANGED_TARGET;
      const status = selected.readiness;
      // A shared ID would make the previous layout look like this card's.
      // Keep the old editor and card together if there is no proven copy.
      const withoutCopy = sharedId ? { ok: false, message: 'Studio could not verify this card’s offline layout.' } : selection;
      if (!status.projectHead || !status.knownGoodProject || !status.commandReady
        || status.provisionalSetup || status.safeMode || status.productionJobId) return withoutCopy;
      const backup = await readInstalledBackup(selected, EMPTY_CARD_BACKUP);
      if (!unchanged() || !await check.verifyTarget() || !unchanged()) return CHANGED_TARGET;
      if (backup === EMPTY_CARD_BACKUP) return withoutCopy;
      if (!backup?.project) return sharedId ? withoutCopy : CHANGED_TARGET;
      // No owner work exists here. Do not write the previous partial copy
      // into the library over a full original, even as a switch backup.
      const opened = await openCardProject({ useBackup: true, backup, starterCurrent: unchanged, switchCheck: check });
      return opened.ok ? selection : opened;
    }, { signal: options.signal, expectedProject: card, preserveFailureMessage: sharedId,
      allowEmptySourceHead: before.readiness.projectHead === '', label: 'Opening the installed piece…' });
  };
}

export function useFoundCard() {
  const { serializeProject, projectLifecycle, readProjectLifecycle, isProjectLifecycleMarkerCurrent } = useProject();
  const cloud = useOptionalCloudLibrary();
  const cardActions = useCardActions();
  const cards = useCardTabs();
  const openCardProject = useOpenCardProject();
  const lifecycle = () => readProjectLifecycle?.() || projectLifecycle || {};
  const cloudProjects = cloud?.activeProjects;
  const artworks = cloud?.artworks;
  const accountCards = cloud?.cards;
  const recent = cloud?.recentBrowserProjects;
  const memory = useMemo(() => ({
    cloudProjects: cloudProjects || [], artworks: artworks || [], accountCards: accountCards || [],
    browserRecords: recent || listProjectLibraryRecords(),
  }), [cloudProjects, artworks, accountCards, recent]);
  const memoryRef = useRef(memory);
  memoryRef.current = memory;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const project = serializeProject();
  const starter = project?.layout?.starterPending === true && lifecycleLabel(lifecycle()) === 'New project';

  const pieces = useMemo(() => {
    const online = memory.cloudProjects;
    const onlineIds = new Set(online.map(row => row.embeddedProjectId).filter(Boolean));
    return sortHomeItems(buildHomeItems({
      onlineProjects: online,
      // The same piece saved in both places is one piece to choose.
      browserRecords: memory.browserRecords.filter(record => !onlineIds.has(record.project?.id)),
    }));
  }, [memory]);

  // Before anything else takes a card, the piece on it must be saved somewhere.
  const keepPieceOnCard = useCallback(async card => {
    const link = getCardLinkState();
    const projectId = installedProjectIdFromCardStatus(link.readiness) || card.projectId || '';
    if (card.noProject && !projectId && link.readiness?.cardId === card.id) return { ok: true };
    const browserRecords = listProjectLibraryRecords();
    if (savedPiece(projectId, { ...memoryRef.current, browserRecords })?.confirmed) return { ok: true };
    // A capacity failure must not offer to proceed without the backup.
    if (browserRecords.length >= PROJECT_LIBRARY_LIMIT) return PROJECT_LIBRARY_FULL;
    const missing = { ok: false, reason: 'no-copy' };
    const backup = await readInstalledBackup(link).catch(() => null);
    if (!backup?.project) return missing;
    try {
      const record = createProjectLibraryRecord({ ...backup.project, id: backup.projectId || projectId });
      if (!savedPiece(projectId, { browserRecords: [record] })?.confirmed) return missing;
      saveProjectLibraryRecord(record);
      if (cloud?.session?.status === 'authenticated') await cloud.importProject?.(record.project);
      return { ok: true };
    } catch (error) { return error instanceof ProjectLibraryFullError ? PROJECT_LIBRARY_FULL : missing; }
  }, [cloud]);

  const saveOpenWork = useCallback(async (what = 'layout') => {
    if (starter) return { ok: true };
    const saved = await cardActions?.saveBeforeSwitch?.();
    if (saved?.reason === 'library-full') return PROJECT_LIBRARY_FULL;
    return saved?.ok === true ? { ok: true } : {
      ok: false, message: `Studio could not save the open ${what} first, so nothing changed.`,
    };
  }, [cardActions, starter]);

  const readTabRecords = cloud?.readRecentBrowserProjects || listProjectLibraryRecords;
  // Never carry a departing tab's selection across a change of session.
  const tabPickups = useMemo(() => ({ records: readTabRecords, prior: new Map() }), [readTabRecords]);
  const openPiece = useCallback(async (card, { preferInstalled = false, foundProject = false, tabView } = {}) => {
    const tab = cards?.tabs.find(item => item.id === card.id);
    const pressedTab = preferInstalled && !foundProject ? tab : null;
    const previous = preferInstalled && getCardLinkState();
    const from = previous && lifecycle();
    const leaving = previous && !cloud?.activeRemoteProject
      && departingTabPickup(previous, project, from, tabPickups.records);
    // Find and the tab poll independently. Pin the project the person
    // pressed in Find, including its revision, before changing the link.
    const expectedProject = foundProject && card.projectId ? card : undefined;
    const piece = (expectedProject ? card.projectTitle || card.name : tab?.piece || card.projectTitle) || 'the piece';
    return openOnCard(card, async (selected, switchCheck) => {
      const expected = expectedProject?.projectId || tab?.answer?.projectId || card.projectId;
      if (expected && expected !== switchCheck.projectId) return { ok: false, reason: 'card-project-mismatch' };
      const starterCurrent = starter ? guardStarterPickup(selected, lifecycle, () => true) : undefined;
      let message = '';
      const report = value => { if (value?.message) message = value.message; };
      const current = lifecycle();
      const unedited = leaving && from.generation === current.generation && from.editedRevision === current.editedRevision;
      const prior = preferInstalled && !starter && switchCheck.projectId !== project.id && tabPickups.prior.get(card.id);
      if (pressedTab && !starter && !prior && previous?.card?.id && previous.card.id !== card.id
        && switchCheck.projectId !== project.id) switchCheck.tabView = tabView;
      const checkEditor = guardSwitchedEditor(selected, readProjectLifecycle);
      const result = await openCardProject({ report, starterCurrent, switchCheck, preferInstalled, prior, readTabRecords: tabPickups.records });
      if (result?.ok) checkEditor();
      if (result?.ok && previous?.card?.id) {
        tabPickups.prior.delete(previous.card.id);
        if (unedited) tabPickups.prior.set(previous.card.id, leaving);
      }
      return result?.ok ? { ok: true } : { ...result, ok: false, message: message || OPEN_PROBLEM };
    }, { expectedProject, tab: pressedTab, readTabLabels: pressedTab ? tabPickups.records : undefined,
      label: `Opening ${piece} on ${tab?.displayName || 'the card'}…` });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, openCardProject, starter, project, cloud?.activeRemoteProject, tabPickups]);

  // Choosing a replacement moves the same link as opening a card. Keep both
  // the switch lock and rollback until the backup, save and read have finished.
  const prepare = useCallback((card, options, action) => {
    const generation = readProjectLifecycle?.().generation;
    const expectedProject = options?.expectedProject || replacementTarget(card);
    return openOnCard(card, async (_selected, check) => {
      const canApply = () => mounted.current && generation === readProjectLifecycle?.().generation && check.current();
      if (!canApply()) return CHANGED_TARGET;
      if (!options?.withoutCopy) {
        const kept = await keepPieceOnCard(card);
        if (!kept.ok) return kept;
      }
      if (!canApply()) return CHANGED_TARGET;
      const saved = await saveOpenWork('design');
      if (!saved.ok) return saved;
      if (!await check.verifyTarget() || !canApply()) return CHANGED_TARGET;
      return action(check, canApply);
    }, { label: 'Checking the card and saving the open design…', preserveFailureMessage: true, allowBlank: true, expectedProject });
  }, [keepPieceOnCard, readProjectLifecycle, saveOpenWork]);

  // Choose another commits the lifecycle before React renders the new editor.
  // Keep the switch locked until the install route can see that exact document.
  const rendered = useRef(null);
  const waiting = useRef(null);
  useLayoutEffect(() => {
    rendered.current = { id: project.id, generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
    waiting.current?.();
  }, [project.id, projectLifecycle]);
  useLayoutEffect(() => () => {
    rendered.current = null;
    waiting.current?.();
  }, []);

  const putPiece = useCallback((card, item, options) => prepare(card, options, async (check, canApply) => {
    if (item.source === 'open' && item.id !== project.id) return CHANGED_TARGET;
    if (item.source !== 'open') {
      const target = getCardLinkState();
      const expected = item.raw?.embeddedProjectId;
      const verifyBeforeApply = remote => (!expected || remote?.document?.id === expected) && check.verifyTarget();
      const opened = await cardActions?.openPieceItem?.(item, { canApply, verifyBeforeApply });
      if (opened?.reason === 'card-project-mismatch') return CHANGED_TARGET;
      if (!opened?.ok) return { ...opened, ok: false, message: 'That piece did not open. Nothing was changed on the card.' };
      const id = item.source === 'online' ? opened.project?.document?.id : opened.project?.id;
      const { marker } = opened;
      const route = window.location.hash;
      const current = () => {
        const live = getCardLinkState();
        return rendered.current && isProjectLifecycleMarkerCurrent(marker) && check.current()
          && window.location.hash === route && live.host === target.host && live.transport === target.transport
          && live.operationGeneration === target.operationGeneration && live.disconnectGeneration === target.disconnectGeneration;
      };
      if (current() && rendered.current.generation < marker.generation) {
        await new Promise(resolve => {
          waiting.current = () => {
            if (current() && rendered.current.generation < marker.generation) return;
            waiting.current = null;
            resolve();
          };
        });
      }
      if (!current() || !id || rendered.current.id !== id || rendered.current.generation !== marker.generation
        || rendered.current.revision !== marker.revision) return { ...CHANGED_TARGET, replacementCommitted: true };
    }
    window.location.hash = LOAD_VERSION_ROUTE;
    return { ok: true };
  }), [cardActions, prepare, project.id, isProjectLifecycleMarkerCurrent]);

  const newPiece = useCallback((card, options) => prepare(card, options, async (check, canApply) => {
    const started = await cardActions?.startNewPiece?.({ canApply });
    if (!started?.ok) return { ...started, ok: false, message: 'Studio could not start a new piece. Nothing was changed on the card.' };
    return check.current() ? { ok: true } : { ...CHANGED_TARGET, replacementCommitted: true };
  }), [cardActions, prepare]);

  // A layout with no card yet. The open one is saved first; no card is asked anything.
  const newLayout = useCallback(async () => {
    const saved = await saveOpenWork();
    if (!saved.ok) return saved;
    return await cardActions?.startNewPiece?.() || { ok: false };
  }, [cardActions, saveOpenWork]);

  return {
    memory, pieces, starter, project, tabs: cards?.tabs, remoteId: cloud?.activeRemoteProject?.id || '',
    setSearchRows: cards?.setSearchRows, runSweepBatch: cards?.runSweepBatch,
    saveOpenWork, openItem: item => cardActions?.openPieceItem?.(item),
    openPiece, putPiece, newPiece, newLayout,
  };
}
