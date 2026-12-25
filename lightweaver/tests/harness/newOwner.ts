// Someone's first evening with a piece: nobody is signed in, and a practice card
// holds the maker's version, wired as it is. Used by the walk behind the
// playbook and by the specs of the one way in.
import { type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { prepareCardDeployment } from '../../src/lib/cardDeployment.js';
import { LibraryFixture } from './libraryFixture';
import { createPracticeCard } from './practiceTiming';
import { cardState } from './cardStates';

export const PLATE = 'AR-ABCD2345';
export const CARD_ID = 'lw-0123456789a1';
export const HOST = 'lw-0123456789a1.local';
export const EMAIL = 'you@example.com';
export const PROJECT = JSON.parse(readFileSync(new URL('../fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
export const MAKER = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));
export const LINK = `#screen=pieces&host=${HOST}&cardId=${CARD_ID}&name=Lotus&plate=${PLATE}`;

// Someone who was given a piece: an account they have not signed in to yet, and
// the piece itself, plugged in but not on their Wi-Fi.
export async function newOwner(page: Page, { address = '192.168.1.20', offline = true, iphone = false, card: extra = {} }: { address?: string; offline?: boolean; iphone?: boolean; card?: Record<string, unknown> } = {}) {
  const fixture = new LibraryFixture(null, EMAIL);
  fixture.addAccount('client', 'customer', { displayName: EMAIL, mustChangePassword: false });
  fixture.markOwnerGuideSeen = false;
  fixture.emailSignInAs = 'client';
  const project = fixture.seed('Lotus', { revisions: [PROJECT] });
  const place = fixture.seedPlace('Home');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, registryCode: PLATE, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { placeId: place.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const { card } = createPracticeCard({
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, layerFlow: true, largeTables: true, configFileStore: true, patternBank: 3,
    patterns: MAKER, currentIndex: 0, currentId: MAKER[0].id, ...extra,
  } as any, { cardId: CARD_ID, restartAfterSaveMs: 600 });
  // The card holds the maker's version already, wired as it is.
  const held = prepareCardDeployment({
    projectId: PROJECT.id, projectName: PROJECT.name, projectRevision: 1, strips: PROJECT.layout.strips, patchBoard: PROJECT.layout.patchBoard,
    wiring: PROJECT.layout.wiring, standaloneController: PROJECT.devices.standaloneController,
  }).config;
  // A real card says which pattern each part of a look plays.
  card.state.patterns = MAKER.map((look: any) => ({ ...look, zones: held.looks.find((item: any) => item.id === look.id)?.zones }));
  Object.assign(card.state, {
    projectId: PROJECT.id, explicitOutputs: held.led.outputs, pin: held.led.outputs[0].pin, pixels: held.led.pixels,
    ledType: held.led.type, maxMilliamps: held.led.maxMilliamps, maxMilliampsSource: 'config',
  });
  await fixture.install(page);
  if (!iphone) await card.install(page, [HOST, address]);
  if (offline) await card.goOffline();
  // Chrome on a phone has already been told it may look for the piece.
  await page.addInitScript(() => {
    (window as any).__lwSecure = true;
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor: any) => (descriptor?.name === 'local-network-access'
      ? Promise.resolve({ state: 'granted' } as PermissionStatus) : query(descriptor));
  });
  return { card, fixture, stored: () => fixture.ownerSets.get(artwork.id)?.set as any };
}
