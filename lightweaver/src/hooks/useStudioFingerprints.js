import { useMemo } from 'react';
import { studioFingerprintsForCard } from '../lib/cardCapabilityEvidence.js';

// One immutable structural comparison per ProjectProvider snapshot. The
// caller still checks installation, readiness and permissions independently.
// A contributor can change between render and a passive effect. Scenes also
// use the entire document, so those callers must do their own fresh build.
export function useStudioFingerprintReader(serializeProject, cardLink, { generation, editedRevision }, snapshotCurrent) {
  const stable = cardLink && snapshotCurrent?.(cardLink, generation, editedRevision);
  return useMemo(() => {
    if (!stable) return null;
    const project = serializeProject();
    if (project?.expressionScenes?.playbackSceneId) return null;
    const variants = Object.freeze(studioFingerprintsForCard(project, cardLink));
    return (serialize, link, lifecycle) =>
      serialize === serializeProject && link === cardLink
        && lifecycle?.generation === generation && lifecycle.editedRevision === editedRevision
        && snapshotCurrent(cardLink, generation, editedRevision) ? variants : null;
  }, [serializeProject, cardLink, generation, editedRevision, snapshotCurrent, stable]);
}
