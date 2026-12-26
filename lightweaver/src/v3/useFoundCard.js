// What a person can do with a card that answered, or with a wiped one: open the
// piece on it, put another saved piece on it, or start a new piece for it.
// Opening a piece and starting a new one never write to the card. Only putPiece
// does, and only behind a press that names what is replaced with what.
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { useCardActions } from './CardActionsProvider.jsx';
import { readInstalledBackup, guardStarterPickup, useOpenCardProject } from './CardPickup.jsx';
import { LOAD_VERSION_ROUTE } from './useCardProjectLink.js';
import { getCardLinkState, isCardLinkConnected } from '../lib/cardLink.js';
import { savedPiece } from '../lib/cardMemory.js';
import { rememberPickerCard, selectPickerCard } from '../lib/cardPicker.js';
import { buildHomeItems, sortHomeItems } from '../lib/homeItems.js';
import { lifecycleLabel } from '../lib/projectLifecycle.js';
import { createProjectLibraryRecord, listProjectLibraryRecords, saveProjectLibraryRecord } from '../lib/projectStorage.js';

const CONNECT_PROBLEMS = {
  'card-busy': 'This card is busy with another task. Let that finish, then try again.',
  'exact-writes-unavailable': 'This card needs a card update before Studio can use it. Open the connection options to update it.',
  'storage-unavailable': 'This browser could not remember the card. Free up browser storage, then try again.',
  'connection-superseded': 'The connection changed while Studio was checking. Try again.',
  'wrong-card': 'A different card answers there now. Look again.',
};
const OPEN_PROBLEM = 'The card is connected, but its piece did not open. Nothing was changed on the card. Try again.';

/** Moves Studio's one link to this card. Nothing opens and nothing is written. */
export async function linkToCard(card) {
  const live = getCardLinkState();
  if (isCardLinkConnected(live) && live.card?.id === card.id) return { ok: true };
  // keepProject: what to open is the person's choice here, so the automatic
  // pick-up of the card's piece stands back.
  const result = await selectPickerCard(card, { connect: true, explicitReconnect: true, keepProject: true });
  if (!result.connected) return { ok: false, message: CONNECT_PROBLEMS[result.reason] || 'The card stopped answering. Check that it has power, then look again.' };
  if (result.card) rememberPickerCard(result.card);
  return { ok: true };
}

export function useFoundCard() {
  const { serializeProject, projectLifecycle, readProjectLifecycle } = useProject();
  const cloud = useOptionalCloudLibrary();
  const cardActions = useCardActions();
  const openCardProject = useOpenCardProject();
  const lifecycle = () => readProjectLifecycle?.() || projectLifecycle || {};
  const cloudProjects = cloud?.activeProjects;
  const artworks = cloud?.artworks;
  const accountCards = cloud?.cards;
  const memory = useMemo(() => ({
    cloudProjects: cloudProjects || [], artworks: artworks || [], accountCards: accountCards || [],
    browserRecords: listProjectLibraryRecords(),
  }), [cloudProjects, artworks, accountCards]);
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
    if (card.noProject) return true;
    const link = getCardLinkState();
    const projectId = String(link.readiness?.projectId || card.projectId || '');
    if (savedPiece(projectId, { ...memoryRef.current, browserRecords: listProjectLibraryRecords() })) return true;
    const backup = await readInstalledBackup(link).catch(() => null);
    if (!backup?.project) return false;
    try {
      const record = createProjectLibraryRecord({ ...backup.project, id: backup.projectId || projectId });
      saveProjectLibraryRecord(record);
      if (cloud?.session?.status === 'authenticated') await cloud.importProject?.(record.project);
      return true;
    } catch { return false; }
  }, [cloud]);

  const saveOpenWork = useCallback(async () => {
    if (starter) return true;
    return (await cardActions?.saveBeforeSwitch?.())?.ok === true;
  }, [cardActions, starter]);

  const openPiece = useCallback(async card => {
    const connected = await linkToCard(card);
    if (!connected.ok) return connected;
    let message = '';
    const report = value => { if (value?.message) message = value.message; };
    const starterCurrent = starter ? guardStarterPickup(getCardLinkState(), lifecycle, () => true) : undefined;
    const result = await openCardProject({ report, starterCurrent });
    return result?.ok ? { ok: true } : { ok: false, message: message || OPEN_PROBLEM };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCardProject, starter]);

  const prepare = useCallback(async (card, { withoutCopy = false } = {}) => {
    const connected = await linkToCard(card);
    if (!connected.ok) return connected;
    if (!withoutCopy && !await keepPieceOnCard(card)) return { ok: false, reason: 'no-copy' };
    if (!await saveOpenWork()) return { ok: false, message: 'Studio could not save the open design first, so nothing changed.' };
    return { ok: true };
  }, [keepPieceOnCard, saveOpenWork]);

  const putPiece = useCallback(async (card, item, options) => {
    const ready = await prepare(card, options);
    if (!ready.ok) return ready;
    if (item.source !== 'open') {
      const opened = await cardActions?.openPieceItem?.(item);
      if (!opened?.ok) return { ok: false, message: opened?.reason === 'cancelled' ? '' : 'That piece did not open. Nothing was changed on the card.' };
    }
    window.location.hash = LOAD_VERSION_ROUTE;
    return { ok: true };
  }, [cardActions, prepare]);

  const newPiece = useCallback(async (card, options) => {
    const ready = await prepare(card, options);
    if (!ready.ok) return ready;
    const started = await cardActions?.startNewPiece?.();
    return started?.ok ? { ok: true } : { ok: false, message: started?.reason === 'cancelled' ? '' : 'Studio could not start a new piece. Nothing was changed on the card.' };
  }, [cardActions, prepare]);

  // A layout with no card yet. The open one is saved first; no card is asked anything.
  const newLayout = useCallback(async () => {
    if (!await saveOpenWork()) return { ok: false, message: 'Studio could not save the open layout first, so nothing changed.' };
    return await cardActions?.startNewPiece?.() || { ok: false };
  }, [cardActions, saveOpenWork]);

  return {
    memory, pieces, starter, project, remoteId: cloud?.activeRemoteProject?.id || '',
    saveOpenWork, openItem: item => cardActions?.openPieceItem?.(item),
    openPiece, putPiece, newPiece, newLayout,
  };
}
