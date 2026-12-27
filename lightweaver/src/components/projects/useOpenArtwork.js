import { useEffect, useRef } from 'react';
import { sharedArtworkMismatch } from '../../lib/artworkSend.js';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { readPersistedCardIdentity } from '../../lib/cardIdentity.js';
import { cardIdAtHand, getCardLinkState, isCardTransportConnected } from '../../lib/cardLink.js';
import { independentArtworkProject } from '../../lib/cardMemory.js';
import { installedProjectIdFromCardStatus } from '../../lib/cardReadiness.js';
import { holdCardPickup, mergeAccountCards, readCardPickerRecords } from '../../lib/cardPicker.js';
import { cardTabRecords } from '../../lib/cardTabs.js';
import { canManageStudio } from '../../lib/studioAccess.js';
import { waitForCardStartup } from '../../lib/studioCardBootstrap.js';
import { cardSwitchPending } from '../../lib/cardSwitch.js';
import { openOnCard } from '../../v3/useFoundCard.js';

const problem = message => ({ ok: false, error: { message } });
const cancelled = { ok: false, reason: 'cancelled' };

// A remembered card may reconnect while the library is reading. That is
// different from starting with live controls or choosing another target.
function offlineDrawing(artwork, latest) {
  const link = getCardLinkState();
  if (isCardTransportConnected(link) || link.card?.id) return null;
  const remembered = readPersistedCardIdentity();
  const id = remembered?.id || link.expectedCard?.id || '';
  const selection = remembered?.pickerSelectionId || link.expectedCard?.pickerSelectionId || '';
  const previous = latest.current.currentArtwork?.id;
  const current = document => {
    const library = latest.current;
    const now = getCardLinkState();
    const saved = readPersistedCardIdentity();
    if (!library || library.currentArtwork?.id !== previous || (remembered && !saved)
      || (saved?.id || now.expectedCard?.id || '') !== id
      || (saved?.pickerSelectionId || now.expectedCard?.pickerSelectionId || '') !== selection
      || (now.expectedCard?.pickerSelectionId && now.expectedCard.pickerSelectionId !== selection)
      || [now.expectedCard?.id, now.card?.id, now.readiness?.cardId, now.discoveredCard?.id].some(other => other && other !== id)) return false;
    const remoteId = artwork.projectId;
    const cloudProjects = library.activeProjects || [];
    const project = document || { id: cloudProjects.find(item => item.id === remoteId)?.embeddedProjectId };
    const installed = installedProjectIdFromCardStatus(now.readiness);
    if (isCardTransportConnected(now) && (!id || cardIdAtHand(now) !== id || !installed || installed === project.id)) return false;
    return independentArtworkProject(project, {
      remoteId, cloudProjects, accountCards: library.cards, artworks: library.artworks, pickerCards: readCardPickerRecords(),
    });
  };
  return { id, current };
}

// Opening a maker's piece must move both the design and its live destination.
// A failed selection leaves the chooser up. An unassigned piece can still be
// opened for design work when there is no current or automatic card target.
export function useOpenArtwork(library) {
  const pending = useRef(null);
  const latest = useRef(library);
  latest.current = library;
  useEffect(() => () => pending.current?.abort(), []);

  return async artwork => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const target = artwork.cardId;
    const projectId = artwork.projectId;
    const projects = library.activeProjects || [];
    const cards = library.cards || [];
    const project = projects.find(row => row.id === artwork.projectId);
    const drawing = !target && offlineDrawing(artwork, latest);
    const assigned = () => {
      const row = latest.current?.artworks?.find(item => item.id === artwork.id);
      return row?.projectId === projectId && row?.cardId === target;
    };
    const needsCard = () => problem(`Choose a card for ${artwork.name} before opening it. Check its project in Artworks and places.`);
    if (!target && !drawing?.current()) return needsCard();

    // The project read (and any discard prompt) may outlive the selection.
    const open = async (selected = getCardLinkState(), check) => {
      let requested;
      const canApply = () => {
        const now = getCardLinkState();
        return !signal.aborted && (!check || check.current()) && assigned()
          && (target ? cardIdAtHand(now) === target && now.operationGeneration === selected.operationGeneration : drawing.current(requested));
      };
      const changed = problem('The card or project changed. Choose the piece again.');
      if (!canApply()) return changed;
      // The editor follows the card that holds this design. An uninstalled
      // shared assignment could silently send Save to the other piece.
      const conflict = () => check && requested && sharedArtworkMismatch(latest.current?.artworks, artwork, requested.id, check.projectId);
      const verifyBeforeApply = async remote => {
        const id = remote?.document?.id;
        if (!id || (project?.embeddedProjectId && project.embeddedProjectId !== id) || (check && !await check.verifyTarget())) return false;
        requested = remote.document;
        return canApply() && !conflict();
      };
      const result = await library.openProject(artwork.projectId, { canApply: () => canApply() && !conflict(), verifyBeforeApply });
      if (result?.replacementCommitted) return result;
      if (!target && !signal.aborted && result?.reason === 'card-project-mismatch') return needsCard();
      if (signal.aborted || !canApply()) return { ...(signal.aborted ? cancelled : changed), replacementCommitted: result?.ok === true };
      if (!result?.ok && conflict()) {
        const title = project?.title || artwork.projectTitle || requested.name || 'a shared project';
        const action = canManageStudio(latest.current.session)
          ? `Check the project in Artworks and places. To share it, choose ${title} in ${name}’s card menu.`
          : 'Ask the owner to check the project in Artworks and places.';
        const state = selected.cardBlank ? 'is empty' : 'has a different project';
        const message = `${artwork.name} uses ${title}, which is also assigned to another card. ${name} ${state}. ${action}`;
        return { ok: false, reason: 'shared-project', message };
      }
      if (result?.ok) library.selectArtwork(artwork.id);
      return result;
    };
    if (!target) {
      const release = holdCardPickup(drawing.id, signal);
      try { return await open(); } finally { release(); }
    }
    const name = cardDisplayName(target, undefined, { accountName: cards.find(card => card.cardId === target)?.name || '' });
    const records = cardTabRecords(mergeAccountCards(readCardPickerRecords(), cards), [artwork]);
    const record = records.find(row => row.id === target) || { id: target };
    const failed = `Connect ${name} before opening ${artwork.name}.`;
    const waiting = cardIdAtHand(getCardLinkState()) !== target && !record.host && !record.address && !record.hostname;
    const release = holdCardPickup(target, signal);
    let result;
    try {
      let expectedProject;
      if (waiting) {
        const returned = await waitForCardStartup(target, { signal, current: () => !cardSwitchPending() && assigned() });
        if (signal.aborted) return cancelled;
        if (!returned || returned !== getCardLinkState() || !assigned()) return problem(failed);
        expectedProject = { ...returned.readiness, projectId: installedProjectIdFromCardStatus(returned.readiness) };
      }
      result = await openOnCard(record, open, { signal, expectedProject, readBlank: true, preserveFailureMessage: true, label: `Opening ${artwork.name} on ${name}…` });
    } finally {
      release();
    }
    if (signal.aborted || result?.reason === 'cancelled') return cancelled;
    if (result?.reason === 'shared-project') return problem(result.message);
    return result?.ok ? result : problem(`${artwork.name} did not open on ${name}. ${result?.message || failed}`);
  };
}
