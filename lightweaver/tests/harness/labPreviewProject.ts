import type { Page } from '@playwright/test';
import { cardProjectFingerprint } from '../../src/lib/cardProjectResolver.js';
import { createDefaultProject } from '../../src/lib/projectModel.js';

// The preview must be able to verify both ends before creating a stream.
// Keep the editor and the simulated installed project independent of reloads.
export async function installLabProject(page: Page) {
  const project = createDefaultProject();
  project.id = 'lwproj-preview-practice';
  project.name = 'Preview practice';
  project.layout.starterPending = false;
  const identity = {
    version: 1, id: 'lw-510000000002', name: 'Test card', host: 'lightweaver.local',
    address: 'lightweaver.local', firmwareVersion: '1.0.0', buildId: 'test-build',
  };
  await page.addInitScript(({ project, identity }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', identity.host);
    localStorage.setItem('lw_chip_card_host', identity.host);
    if (!localStorage.getItem('lw_autosave_v3')) localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, { project, identity });
  return {
    cardId: identity.id, name: identity.name, firmwareVersion: identity.firmwareVersion, buildId: identity.buildId,
    app: 'Lightweaver', provisioningContractVersion: 1, bootId: 'preview-boot', runtimePhase: 'ready',
    knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true,
    projectId: project.id, projectRevision: 1, projectFingerprint: cardProjectFingerprint(project),
  };
}
