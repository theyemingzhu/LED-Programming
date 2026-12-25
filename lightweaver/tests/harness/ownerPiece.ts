// An owner's piece with a practice card behind it, open on its Looks tab.
import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { prepareCardDeployment } from '../../src/lib/cardDeployment.js';
import { LibraryFixture } from './libraryFixture';
import { createPracticeCard } from './practiceTiming';
import { cardState } from './cardStates';

export const CARD_ID = 'lw-0123456789a1';
export const HOST = 'lw-0123456789a1.local';
export const PROJECT = JSON.parse(readFileSync(new URL('../fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
export const MAKER = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));

export async function openOwnerPiece(page: Page, { card: extra = {}, hash = '', restart = 600, sent = 1 }: { card?: Record<string, unknown>; hash?: string; restart?: number; sent?: number } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus', { revisions: Array.from({ length: sent }, () => PROJECT) });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, publishedRevision: sent, installedRevision: 1 });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, layerFlow: true, largeTables: true, configFileStore: true, patternBank: 3,
    patterns: MAKER, currentIndex: 0, currentId: MAKER[0].id, ...extra,
  } as any;
  const { card } = createPracticeCard(spec, { cardId: CARD_ID, restartAfterSaveMs: restart });
  // The card holds the maker's version already, wired as it is.
  const held = prepareCardDeployment({
    projectId: PROJECT.id, projectName: PROJECT.name, projectRevision: 1, strips: PROJECT.layout.strips, patchBoard: PROJECT.layout.patchBoard,
    wiring: PROJECT.layout.wiring, standaloneController: PROJECT.devices.standaloneController,
  }).config;
  card.state.projectId = PROJECT.id;
  card.state.explicitOutputs = held.led.outputs;
  card.state.pin = held.led.outputs[0].pin;
  card.state.pixels = held.led.pixels;
  Object.assign(card.state, { ledType: held.led.type, maxMilliamps: held.led.maxMilliamps, maxMilliampsSource: 'config' });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  if (hash) await page.evaluate(value => { window.location.hash = value; }, hash);
  return { fixture, card, artwork, stored: () => fixture.ownerSets.get(artwork.id)?.set as any };
}
