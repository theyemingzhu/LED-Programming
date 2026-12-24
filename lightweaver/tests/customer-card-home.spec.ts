// A customer who opens a piece lands on a small home for that piece, not the maker's
// Card Home. Every maker door (start a layout, change count, rename, set up this card,
// saved work) is absent; state, version, check for a new version and the way back stay.
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';

const MAKER_DOORS = [
  /Start a layout/, /Change count/, /Open saved work/, /Set up this card/, /Find your card/,
  /First time on this computer/, /Start Lightweaver/, /Rename/i, /Color not confirmed/i,
];

test.use({ deviceScaleFactor: 2 });

async function openedPiece(page) {
  const email = 'client@example.test';
  const fixture = new LibraryFixture('customer', email);
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { placeId: austin.id });
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-row').first().getByRole('button', { name: 'Open Lotus' }).click();
  // On a phone the list opens the piece's Looks remote; its gear leads to the piece's Card Home.
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=(piece|card)(&|$)/);
  // The gear is a plain link to Card Home; follow it the way it navigates.
  if (/screen=piece(&|$)/.test(await page.evaluate(() => window.location.hash))) {
    const href = await page.getByTestId('piece-settings').getAttribute('href');
    await page.evaluate(next => { window.location.hash = next; }, href);
  }
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card/);
}

for (const [label, size] of [['phone 390 px', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]] as const) {
  test(`a customer's piece home has no maker doors, ${label}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openedPiece(page);
    const home = page.getByTestId('customer-piece-home');
    await expect(home).toBeVisible();
    await expect(home.getByRole('heading', { name: 'Lotus' })).toBeVisible();
    await expect(page.getByTestId('customer-piece-version')).toHaveText('Version 1, 10 Dec 2026');
    await expect(page.getByTestId('customer-back-to-pieces')).toBeVisible();
    await expect(page.getByTestId('customer-not-connected')).toBeVisible();
    for (const door of MAKER_DOORS) {
      await expect(page.getByRole('button', { name: door })).toHaveCount(0);
      await expect(page.getByRole('link', { name: door })).toHaveCount(0);
      await expect(home).not.toContainText(door);
    }
    await expect(page.getByLabel('Card tools')).toHaveCount(0);
    if (process.env.LW_SHOT && size.width === 390) await page.screenshot({ path: process.env.LW_SHOT });
    await page.getByTestId('customer-back-to-pieces').click();
    await expect(page.getByTestId('your-pieces')).toBeVisible();
  });
}

test('a customer who types the installer address is sent back to their piece, and the Wi-Fi steps end at the piece', async ({ page }) => {
  await openedPiece(page);
  // The Wi-Fi steps are one press away, and end by looking for the piece.
  await page.getByTestId('customer-new-wifi').click();
  await expect(page.getByTestId('owner-guide')).toHaveAttribute('data-guide-view', 'wifi');
  await page.getByTestId('owner-guide-dot-5').click();
  await page.getByTestId('owner-guide-next').click();
  await expect(page.getByTestId('piece-remote')).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#screen=card&section=install'; });
  await expect(page.getByTestId('customer-piece-home')).toBeVisible();
  await expect(page.getByText('Install or update')).toHaveCount(0);
  await expect(page.getByText(/factory reset/i)).toHaveCount(0);
});
