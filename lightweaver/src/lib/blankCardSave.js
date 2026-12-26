// The one whole-project save a blank card takes as its first project.
//
// Two places press it: Save to card on a blank card
// (components/card/BlankCardFirstInstall.jsx) and the piece setup, where
// "Install Tree on this card" is the person's own go-ahead for this write
// (docs/blank-card-path.md). Neither runs without a press.
import { pushConfigToCard, readCardProjectEvidence, readCardStatusEnvelope } from './cardPushClient.js';
import { connectedCardCapabilities, connectedCardConfigLimitBytes } from './cardCapabilityEvidence.js';
import { prepareCardDeployment, verifyCardDeployment, waitForCardDeploymentVerification, correlateCardDeploymentReadinessEvidence, CARD_RESTART_WAIT_MS } from './cardDeployment.js';
import { prepareCardStoragePayload } from './cardStoragePayload.js';
import { withStudioHardwareOperation } from './studioHardwareOperation.js';
import { readPersistedCardIdentity } from './cardIdentity.js';
import { getCardLinkState, noteCardRestartPlanned, noteCardRestartSettled } from './cardLink.js';
import { normalizeReact } from './soundReaction.js';

// Answers the read-back that proved the save. Throws when it did not land.
//   resume      an earlier try may have landed: if the card already plays exactly
//               this project, nothing is written again.
//   onLoaded    the card reports the project; it may still be starting its lights.
export async function saveProjectToBlankCard({
  projectId, projectName, strips, wiring, compiledWiring, projectLifecycle, markProjectInstalled,
  board, controller, host, transport, resume = false,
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
      const identity = readPersistedCardIdentity();
      const card = getCardLinkState().card || {};
      return { cardId: identity?.id || card.cardId || '', buildId: identity?.buildId || card.buildId || '', capabilities };
    })());
    prepareCardStoragePayload(prepared.runtimePackage, { maxBytes: connectedCardConfigLimitBytes() });
    const link = getCardLinkState();
    const fromBootId = link.validatedBootId || link.readiness?.bootId || '';
    // Project evidence joined with the card's status, as the ordinary
    // install reads it (CardPushControl readReadyDeploymentEvidence):
    // project evidence alone carries no readiness, so requireReady
    // could never pass and a landed install read as failed.
    const readEvidence = async () => {
      const route = { host, transport: transport || link.transport };
      const [project, status] = await Promise.all([readCardProjectEvidence(route), readCardStatusEnvelope(route)]);
      return { ...correlateCardDeploymentReadinessEvidence(project, status), readiness: status };
    };
    const finish = verification => {
      markProjectInstalled({
        revision,
        generation,
        cardId: verification.cardId,
        projectRevision: prepared.config.projectRevision,
        projectFingerprint: prepared.config.projectFingerprint,
      });
      onInstalled(verification.cardId);
      return verification;
    };
    let loaded = false;
    if (resume) {
      let held = { ok: false };
      try { held = verifyCardDeployment(prepared, await readEvidence(), { requireReady: true }); } catch { /* The save below asks again. */ }
      if (held.ok) { onLoaded(); return finish(held); }
    }
    try {
      // Say "restarting" only once the card has the project. Said before the
      // write, it takes the link out of "connected", and a card that takes
      // exact writes only is then refused by Studio's own guard: nothing is sent.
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
      const verification = await waitForCardDeploymentVerification(prepared, {
        // Project evidence joined with the card's status, as the ordinary
        // install reads it (CardPushControl readReadyDeploymentEvidence):
        // project evidence alone carries no readiness, so requireReady
        // could never pass and a landed install read as failed.
        readEvidence: async () => {
          const evidence = await readEvidence();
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
      return finish(verification);
    } finally {
      noteCardRestartSettled();
    }
  });
}
