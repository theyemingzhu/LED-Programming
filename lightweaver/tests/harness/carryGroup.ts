import { expect, type Page } from '@playwright/test';
import { LibraryFixture } from './libraryFixture';
import { createPracticeCard } from './practiceTiming';
import { cardState } from './cardStates';
import { mandalaProject, treeProject } from './wallShapes.js';

export const GROUP_LOOKS = [{ id: 'ember', label: 'Ember' }, { id: 'ocean', label: 'Ocean' }, { id: 'aurora', label: 'Aurora' }];

export async function openCarryGroup(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = new LibraryFixture('customer', 'person@example.test');
  fixture.addAccount('person', 'customer', { displayName: 'Person', mustChangePassword: false });
  const place = fixture.seedPlace('Austin wall');
  const made = [{ name: 'Tree', drawing: treeProject() }, { name: 'Mandala', drawing: mandalaProject() }];
  const artworks: any[] = [];
  const cards = made.map(({ name, drawing }, position) => {
    const cardId = `lw-0123456789b${position}`;
    const project = fixture.seed(name, { revisions: [drawing] });
    const artwork = fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, cardId, position, publishedRevision: 1, installedRevision: 1, cardHostname: `${cardId}.local`, cardAddress: `192.168.1.${30 + position}` });
    fixture.grantArtworks('person', { artworkId: artwork.id });
    artworks.push(artwork);
    return createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: GROUP_LOOKS, currentIndex: 0, currentId: 'ember', sharedClock: true } as any, { cardId }).card;
  });
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, [`lw-0123456789b${index}.local`, `192.168.1.${30 + index}`]);
  const open = async () => {
    await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
    await expect(page.getByTestId('place-chooser')).toBeVisible({ timeout: 30000 });
    return page.getByTestId('place-panel');
  };

  return { panel: await open(), cards, fixture, place, artworks, open };
}
