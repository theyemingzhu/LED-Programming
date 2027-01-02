// Card actions, mounted once at the Shell: the shared service behind every
// screen-level card operation that used to be duplicated or prop-drilled.
//
//   adoptCardProject  — the guarded adoption machine (lib/cardProjectAdoption)
//                       bound to the app-level save barrier, association, and
//                       verification handlers. Screens supply only their UI
//                       seams (report/openPatterns/flight refs) per call.
//   recoverLights     — lib/cardRecoverLights.recoverCardLightsVerified.
//   importProjectFile — THE project-file import (lib/projectTransfer.js) with
//                       the app's replaceProject and the app's canonical
//                       association cleanup (browser record + in-memory
//                       snapshot, cloud detach, save-block reset). Every
//                       screen-level import goes through this so all four
//                       surfaces share one cleanup behavior.
//   openInstalledCardControl — opens the card's installed playback controls.
//
// The provider mounts unconditionally above the screen switch and its value
// is memoized, so its identity never changes across renders — this codebase
// has remount-reset-guard history (see THINKING.md 2026-08-07), and a
// conditional provider would reset every consumer's state below it. Fresh
// app-level values are read through a ref at call time instead of re-creating
// the callbacks.
//
// CardOverview (lw-card.jsx) deliberately keeps binding the adoption machine
// from its own props rather than this context: tests/card-workspace.spec.ts
// renders CardScreen standalone with harness-injected handlers, and that
// prop contract is the proof the machine is exercised against. The provider
// exists for screens that never received the handlers as props (Setup).
import React, { createContext, useCallback, useContext, useMemo, useRef } from 'react';
import { guardedResolutionRun } from '../lib/cardProjectAdoption.js';
import { openVerifiedTabCopy } from '../lib/cardTabProject.js';
import { readCardFirmwareInfoEnvelope, readCardProjectEvidence, readCardStatusEnvelope } from '../lib/cardPushClient.js';
import { loadProductionJobFromIndexEntry, loadProductionJobIndex } from '../lib/productionJobPackage.js';
import { readCardPatternsFromCard, readCardZonesFromCard } from '../lib/cardLiveControl.js';
import { recoverCardLightsVerified } from '../lib/cardRecoverLights.js';
import { importProjectFromPickedFile } from '../lib/projectTransfer.js';
import { installedProjectIdFromCardStatus } from '../lib/cardReadiness.js';
import { studioFingerprintForCard } from '../lib/cardCapabilityEvidence.js';
import { getCardLinkState, isCardLinkConnected } from '../lib/cardLink.js';
import { clearAbandonedCardEditIntent, readCardEditIntent } from '../lib/cardEditIntent.js';
import {
  clearCardEditAuthorization,
  issueCardEditAuthorization,
  issueSignedProductionCardEditAuthorization,
} from '../lib/cardEditAuthorization.js';

const CardActionsContext = createContext(null);

export function useCardActions() {
  return useContext(CardActionsContext);
}

export function CardActionsProvider({ deps, children }) {
  // Always-fresh app values without ever changing callback identity.
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const adoptCardProject = useCallback(async (options = {}) => {
    const app = depsRef.current;
    const {
      report = () => {},
      openPatterns = () => { window.location.hash = '#screen=pattern'; },
      flight = null,
      requestProbe = () => {},
      applyCardParts = null,
      replaceProject = null,
      ...params
    } = options;
    const cardLink = app.cardLink;
    return guardedResolutionRun({
      context: {
        ready: isCardLinkConnected(cardLink),
        cardLink,
        cardHost: app.cardHost,
        currentProject: app.serializeProject(),
        projectGeneration: app.projectGeneration,
        activeCloudProjects: app.activeCloudProjects,
        browserProjects: app.browserProjects,
      },
      getLatestContext: () => {
        const latest = depsRef.current;
        return {
          ready: isCardLinkConnected(latest.cardLink),
          cardLink: latest.cardLink,
          currentProject: latest.serializeProject(),
          projectGeneration: latest.projectGeneration,
          browserProjects: latest.browserProjects,
        };
      },
      getSharedCardLink: getCardLinkState,
      isCardLinkConnected,
      io: {
        readCardProjectEvidence,
        readCardStatusEnvelope,
        loadProductionJobIndex,
        loadProductionJobFromIndexEntry,
        readCloudProject: app.readCloudProject,
        readBrowserProjects: app.readBrowserProjects,
        readCardPatternsFromCard,
        readCardZonesFromCard,
        readCardFirmwareInfoEnvelope,
      },
      actions: {
        replaceProject: replaceProject || app.replaceProject,
        saveBeforeCardProjectSwitch: app.saveBeforeCardProjectSwitch,
        isProjectSwitchSnapshotCurrent: app.isProjectSwitchSnapshotCurrent,
        openMatchingCardProject: app.openMatchingCardProject,
        onMatchedProjectLoaded: app.onMatchedProjectLoaded,
        onMatchedProjectVerified: app.onMatchedProjectVerified,
        applyCardParts,
      },
      authorization: {
        clearCardEditAuthorization,
        issueCardEditAuthorization,
        issueSignedProductionCardEditAuthorization,
        clearAbandonedCardEditIntent,
        getCardEditIntent: () => readCardEditIntent(window.location.search, getCardLinkState()),
      },
      ui: { report, openPatterns },
      // A caller that wants cross-call single-flight passes its own ref-like
      // objects; a per-call default keeps one run internally consistent.
      flight: flight || {
        inFlight: { current: false },
        pendingProbe: { current: null },
        probeSignature: { current: '' },
      },
      requestProbe,
    }, params);
  }, []);

  const recoverLights = useCallback(
    (look = {}, options = {}) => recoverCardLightsVerified(look, options),
    [],
  );

  const importProjectFile = useCallback(
    (file, replaceProject = null) => importProjectFromPickedFile(file, {
      replaceProject: replaceProject || depsRef.current.replaceProject,
      ...depsRef.current.projectImportCleanup,
    }),
    [],
  );

  const saveSceneDraft = useCallback(async () => {
    const app = depsRef.current;
    if (!app.cardLifecycle?.installedControlsReady
      || !['ready', 'content-mismatch'].includes(app.cardLifecycle.state)
      || !app.serializeProject()?.expressionScenes?.playbackSceneId) {
      return { ok: false, message: 'The installed project changed. Read the card again before saving this draft.' };
    }
    return app.saveProjectToCard?.();
  }, []);

  const openInstalledCardControl = useCallback(() => depsRef.current.openInstalledCardControl?.(), []);
  // The project-switch save barrier, for a caller that is about to replace the open project.
  const saveBeforeSwitch = useCallback(async () => {
    try { return (await depsRef.current.saveBeforeCardProjectSwitch?.()) || { ok: false, reason: 'unavailable' }; }
    catch { return { ok: false, reason: 'authoritative-save-failed' }; }
  }, []);

  // Open the library project the connected card plays: the signed-in library's
  // record whose embedded project id is the card's installed project id. The
  // current work is saved first. A differing online draft still opens unless
  // the card tab found a verified installed copy here or on the card.
  const openLibraryProject = useCallback(async ({ cloudId = '', starterCurrent, switchCheck, preferInstalled = false, readLayout, openLayout } = {}) => {
    const app = depsRef.current;
    const link = getCardLinkState();
    const readiness = link?.readiness || {};
    const projectId = installedProjectIdFromCardStatus(readiness);
    const findIn = list => (cloudId
      ? list.find(project => project.id === cloudId)
      : list.find(project => project.embeddedProjectId && project.embeddedProjectId === projectId));
    let meta = findIn(Array.isArray(app.activeCloudProjects) ? app.activeCloudProjects : []);
    // A card can answer before the signed-in library has listed its projects
    // (a new computer, first connect). Ask the library once before deciding
    // the project is not in it, or the card's bare strips would open in place
    // of the real project with its artwork.
    if (!meta && app.refreshCloudProjects) {
      try {
        const lists = await app.refreshCloudProjects();
        meta = findIn(Array.isArray(lists?.active) ? lists.active : []);
      } catch { /* offline or signed out: the list in hand stands */ }
    }
    if (!meta || !app.openLibraryProject) return { ok: false, reason: 'not-in-library' };
    let saved;
    if (starterCurrent) {
      if (!starterCurrent()) return { ok: false, reason: 'cancelled' };
    } else {
      try { saved = await app.saveBeforeCardProjectSwitch?.(); } catch { saved = { ok: false, reason: 'authoritative-save-failed' }; }
      if (!saved?.ok) return { ok: false, reason: saved?.reason || 'save-failed' };
    }
    const canApply = switchCheck ? () => switchCheck.current() && (!starterCurrent || starterCurrent()) : starterCurrent;
    const openInstalledCopy = preferInstalled && !cloudId && switchCheck
      ? (remote, beforeReplace, sessionCurrent, online) => openVerifiedTabCopy({
        remote, link, saved, online, readLayout, openLayout, readBrowserProjects: app.readBrowserProjects,
        tabView: switchCheck.tabView,
        openPieceItem: app.openPieceItem, onMatchedProjectVerified: app.onMatchedProjectVerified,
        canApply: () => beforeReplace() && (starterCurrent ? true : Boolean(saved?.snapshot && app.isProjectSwitchSnapshotCurrent(saved.snapshot))),
        stillCurrent: () => sessionCurrent() && switchCheck.current() && isCardLinkConnected(getCardLinkState()),
        verifyTarget: switchCheck.verifyTarget,
      }) : undefined;
    const result = await app.openLibraryProject(meta.id, { force: true, canApply, verifyBeforeApply: switchCheck?.verify,
      onReplaced: switchCheck?.onReplaced, openInstalledCopy });
    if (result?.replacementCommitted) return result;
    if (!result?.ok) return { ok: false, reason: result?.reason || 'open-failed' };
    if (result.source === 'browser' || result.source === 'backup') return result;
    if (result.source === 'current' && (!canApply() || !app.isProjectSwitchSnapshotCurrent(saved.snapshot))) {
      return { ok: false, reason: 'card-project-mismatch' };
    }
    const document = result.project?.document;
    const cardId = String(link?.card?.id || readiness.cardId || '').trim();
    const cardFingerprint = String(readiness.projectFingerprint || '').trim().toLowerCase();
    const studioFingerprint = document ? studioFingerprintForCard(document, link, cardFingerprint) : '';
    if (document && cardId && document.id === projectId && cardFingerprint && studioFingerprint === cardFingerprint) {
      const lifecycle = app.readProjectLifecycle?.() || {};
      app.markProjectInstalled?.({
        generation: lifecycle.generation,
        revision: lifecycle.editedRevision,
        cardId,
        projectRevision: Number(readiness.projectRevision),
        projectFingerprint: cardFingerprint,
        studioFingerprint,
        verified: true,
      }, { project: document });
    }
    return { ok: true, cloudId: meta.id, title: meta.title || document?.name || '' };
  }, []);

  // The manual "Check for a new version" press. One read of the signed card
  // release, and the same Card update flow the update box starts. Never timed.
  const checkFirmwareRelease = useCallback(() => (
    depsRef.current.checkFirmwareRelease?.() || Promise.resolve({ reached: false, cardUpdate: false })
  ), []);
  const startCardUpdate = useCallback(() => depsRef.current.startCardUpdate?.(), []);

  const openPieceItem = useCallback((item, checks) => depsRef.current.openPieceItem?.(item, checks), []);
  const onMatchedProjectLoaded = useCallback(options => depsRef.current.onMatchedProjectLoaded(options), []);
  const startNewPiece = useCallback(checks => depsRef.current.startNewPiece?.(checks), []);

  const value = useMemo(
    () => ({
      openPieceItem, startNewPiece, onMatchedProjectLoaded,
      adoptCardProject, recoverLights, importProjectFile, openInstalledCardControl, saveSceneDraft, openLibraryProject,
      saveBeforeSwitch, checkFirmwareRelease, startCardUpdate,
    }),
    [adoptCardProject, recoverLights, importProjectFile, openInstalledCardControl, saveSceneDraft, openLibraryProject, saveBeforeSwitch, checkFirmwareRelease, startCardUpdate, openPieceItem, startNewPiece, onMatchedProjectLoaded],
  );
  return <CardActionsContext.Provider value={value}>{children}</CardActionsContext.Provider>;
}
