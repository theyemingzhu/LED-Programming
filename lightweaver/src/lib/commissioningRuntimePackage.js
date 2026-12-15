// The package a restore writes back, built from the saved project snapshot.
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { reactionCapabilityOnly } from './soundReaction.js';

// `cardCapabilities` are the card's own, from its status envelope. Only the
// sound-reaction part is used: a restore must keep the reactions a card plays,
// but must not start writing zone sets, arrangements or native flow it did not
// write before. Without it (an older card, or no capabilities) the output is
// exactly what it was.
export function runtimePackageFromSnapshot(snapshot = {}, identity = {}, cardCapabilities = null) {
  return buildCardRuntimePackageFromProject({
    cardCapabilities: reactionCapabilityOnly(cardCapabilities),
    projectId: snapshot.id,
    projectName: snapshot.name,
    projectRevision: identity.revision,
    projectFingerprint: identity.fingerprint,
    productionJobId: identity.productionJobId,
    productionJobDigest: identity.productionJobDigest,
    strips: snapshot.layout?.strips || [],
    patchBoard: snapshot.layout?.patchBoard || null,
    wiring: snapshot.layout?.wiring || null,
    symmetry: snapshot.layout?.symmetry || null, sidesMirrored: snapshot.pattern?.sidesMirrored !== false,
    groupings: snapshot.layout?.groupings || null,
    symSettings: snapshot.symSettings || null,
    standaloneController: snapshot.devices?.standaloneController || {},
  });
}
