// The one whole-project save a blank card takes as its first project.
//
// Two places press it: Save to card on a blank card
// (components/card/BlankCardFirstInstall.jsx) and the piece setup, where
// "Install Tree on this card" is the person's own go-ahead for this write
// (docs/blank-card-path.md). Neither runs without a press.
import { pushConfigToCard, readCardProjectEvidence, readCardStatusEnvelope } from './cardPushClient.js';
import { connectedCardCapabilities, connectedCardConfigLimitBytes } from './cardCapabilityEvidence.js';
import { cardInstallIdentity } from './cardSaveProject.js';
import { prepareCardDeployment, verifyCardDeployment, waitForCardDeploymentVerification, correlateCardDeploymentReadinessEvidence, CARD_RESTART_WAIT_MS } from './cardDeployment.js';
import { prepareCardStoragePayload } from './cardStoragePayload.js';
import { withStudioHardwareOperation } from './studioHardwareOperation.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, noteCardRestartPlanned, noteCardRestartSettled, reportCardStatusEnvelope } from './cardLink.js';
import { saveInstalledLayoutBackup } from './installedLayoutBackup.js';
import { holdUpdateForCardSave } from './keepOnPiece.js';
import { LAYOUT_BACKUP_TOO_BIG_SENTENCE } from './cardLayoutBackup.js';
import { publishNotice } from './noticeLayer.js';
import { normalizeReact } from './soundReaction.js';

// Answers the read-back that proved the save. Throws when it did not land.
//   resume      an earlier try may have landed: if the card already plays exactly
//               this project, nothing is written again.
//   verifyOnly  a retry must verify the existing project without sending it.
//   onLoaded    the card reports the project; it may still be starting its lights.
export async function saveProjectToBlankCard({
  projectId, projectName, strips, wiring, compiledWiring, projectLifecycle, markProjectInstalled, studioProject,
  board, controller, host, transport, session, resume = false, verifyOnly = false,
  onMessage = () => {}, onLoaded = () => {}, onInstalled = () => {},
}) {
  return withStudioHardwareOperation('install-project', async () => {
    const revision = projectLifecycle.editedRevision;
    const generation = projectLifecycle.generation;
    // A project with several arrangements may need the card's zone sets,
    // which depend on what this card reports. Only then is it asked, and a
    // card that does not answer is built for as an older one.
    let capabilities = connectedCardCapabilities();
    // A swatch that reacts to sound also needs it: the reaction table is
    // written only for a card that says it plays one.
    const reacts = Object.values(compiledWiring?.groupings?.swatches || {}).some(swatch => normalizeReact(swatch?.react) !== null);
    if (!capabilities && (compiledWiring?.groupings?.groupings?.length > 1 || reacts)) {
      try {
        capabilities = (await readCardProjectEvidence({ host, transport: transport || getCardLinkState().transport }))?.capabilities;
      } catch { capabilities = undefined; }
    }
    const identity = readPersistedCardIdentity();
    const prepared = prepareCardDeployment({
      projectId,
      projectName,
      projectRevision: revision,
      strips,
      patchBoard: board,
      wiring,
      compiledWiring,
      standaloneController: controller,
    }, (() => {
      // The read-back below checks the exact paired card. Without its
      // identity it threw "Exact card identity is required before
      // installation" after a write that had landed (practice card,
      // tests/blank-card-one-write.spec.ts; D10 on the real card).
      const card = getCardLinkState().card || {};
      return { cardId: identity?.id || card.cardId || '', buildId: identity?.buildId || card.buildId || '', capabilities };
    })());
    prepareCardStoragePayload(prepared.runtimePackage, { maxBytes: connectedCardConfigLimitBytes() });
    const installation = cardInstallIdentity(studioProject, prepared.config, capabilities);
    const link = getCardLinkState();
    const fromBootId = link.validatedBootId || link.readiness?.bootId || '';
    // Project evidence joined with the card's status, as the ordinary
    // install reads it (CardPushControl readReadyDeploymentEvidence):
    // project evidence alone carries no readiness, so requireReady
    // could never pass and a landed install read as failed.
    const route = { host, transport: transport || link.transport };
    const readEvidence = async () => {
      const [project, status] = await Promise.all([readCardProjectEvidence(route), readCardStatusEnvelope(route)]);
      return { ...correlateCardDeploymentReadinessEvidence(project, status), readiness: status };
    };
    const installedId = prepared.config.piece?.id || projectId;
    const finish = (verification, status, offlineProject) => {
      // Use the same verified answer now, before the first light check. A
      // later choice in this window or another one must not be undone.
      const current = getCardLinkState();
      const paired = readPersistedCardIdentity();
      const selected = status?.cardId === verification.cardId && status.bootId && status.projectId === installedId
        && (current.card?.id || current.expectedCard?.id) === verification.cardId
        && (!current.readiness?.bootId || current.readiness.bootId === status.bootId)
        && current.host === host && current.disconnectGeneration === link.disconnectGeneration
        && paired?.id === verification.cardId && paired.pickerSelectionId === identity?.pickerSelectionId;
      if (selected) reportCardStatusEnvelope({ ...route, status });
      markProjectInstalled({
        revision,
        generation,
        cardId: verification.cardId,
        ...installation,
      });
      onInstalled(verification.cardId);
      // Only a new, verified save gets an offline copy. A retry that found
      // the project already installed must stay read-only. Ask the store
      // directly here, never rely on a cached "empty" from before the save.
      if (selected && offlineProject) {
        // Playback can proceed while the copy returns, but Studio must not reload.
        const releaseUpdate = holdUpdateForCardSave();
        void saveInstalledLayoutBackup({
          host, prepared, session, project: offlineProject, previousStatus: link.readiness, firstInstall: status,
        }).then(result => {
          if (result.reason === 'too-big') publishNotice({
            key: 'first-install-backup', tone: 'info', title: LAYOUT_BACKUP_TOO_BIG_SENTENCE, source: 'blankCardSave',
          });
        }).finally(releaseUpdate);
      }
      return { ...verification, project: {
        projectId: installedId, projectRevision: prepared.config.projectRevision, projectFingerprint: prepared.config.projectFingerprint,
      } };
    };
    let loaded = false;
    if (resume || verifyOnly) {
      let held = { ok: false };
      let status;
      try {
        const evidence = await readEvidence();
        status = evidence.readiness;
        if (!installedId || (evidence.readiness.projectId ?? evidence.readiness.piece?.id) === installedId) {
          held = verifyCardDeployment(prepared, evidence, { requireReady: true });
        }
      } catch { /* No proof that this card holds the intended project. */ }
      if (held.ok) { onLoaded(); return finish(held, status); }
      if (verifyOnly) throw new Error(`Studio could not confirm ${projectName || 'this project'} on the card. Nothing was written. Check the project on the card before you try again.`);
    }
    try {
      // Say "restarting" only once the card has the project. Said before the
      // write, it takes the link out of "connected", and a card that takes
      // exact writes only is then refused by Studio's own guard: nothing is sent.
      let offlineProject;
      try { offlineProject = studioProject && structuredClone(studioProject); }
      catch { /* An unavailable offline copy cannot block the playback install. */ }
      const pushed = await pushConfigToCard(prepared.runtimePackage, {
        host,
        transport: transport || link.transport,
        autoDiscover: false,
        reboot: 'if-needed',
        allowProjectChange: true,
        allowLayoutChange: true,
        factoryBlank: true,
      });
      // A blank card's first save restarts the card only when the reply
      // says so (reboot: 'if-needed'), the same rule CardPushControl
      // follows. Waiting for a restart that never came held the card link
      // on "restarting" for the full 45 s and then flashed "Not connected"
      // (find-strips-combined way in 1, Fast).
      const restarting = pushed?.rebooting === true || pushed?.requiresReboot === true;
      if (restarting) noteCardRestartPlanned();
      onMessage(restarting ? 'Restarting the card…' : 'Checking the card…');
      let status;
      const verification = await waitForCardDeploymentVerification(prepared, {
        // Project evidence joined with the card's status, as the ordinary
        // install reads it (CardPushControl readReadyDeploymentEvidence):
        // project evidence alone carries no readiness, so requireReady
        // could never pass and a landed install read as failed.
        readEvidence: async () => {
          const evidence = await readEvidence();
          status = evidence.readiness;
          if (!loaded && (!restarting || evidence.bootId !== fromBootId) && verifyCardDeployment(prepared, evidence).ok) {
            loaded = true;
            onLoaded();
          }
          return evidence;
        },
        restartWaitMs: restarting ? CARD_RESTART_WAIT_MS : 0,
        restartFromBootId: restarting ? fromBootId : '',
        requireReady: true,
      });
      return finish(verification, status, offlineProject);
    } finally {
      noteCardRestartSettled();
    }
  });
}
