import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';

async function openProjects(page: Page) {
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('an owner makes a place and an artwork, sees it as not sent yet, and opens its project by picking it', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  fixture.seed('Lotus piece');
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  let dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  // With nothing yet, the owner sees one quiet control.
  await expect(list.getByRole('button', { name: 'New place' })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);

  await list.getByRole('button', { name: 'New place' }).click();
  await list.getByLabel('Place name').fill('Austin');
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list.getByTestId('artworks-place')).toContainText('Austin');

  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Add artwork', exact: true }).click();
  await list.getByLabel('New artwork name').fill('Lotus');
  await list.getByLabel('New artwork project').selectOption({ label: 'Lotus piece' });
  await list.getByLabel('New artwork plate code').fill('ar-7k2m9qxp');
  await expect(list.getByLabel('New artwork plate code')).toHaveValue('AR-7K2M9QXP');
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|customer draft/i);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });
  await list.getByRole('button', { name: 'Add artwork', exact: true }).last().click();

  const row = list.getByTestId('artwork-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Lotus');
  await expect(row.getByTestId('artwork-status')).toHaveText('not sent yet');
  await expect(row.getByTestId('artwork-plate')).toHaveText('AR-7K2M9QXP');
  expect(fixture.artworks.size).toBe(1);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|customer draft/i);

  await list.getByRole('button', { name: 'Done' }).click();
  await row.getByRole('button', { name: /Lotus/ }).click();
  await expect(page.locator('.crumb .proj')).toHaveText('Lotus piece');

  dialog = await openProjects(page);
  await expect(dialog.getByTestId('artwork-row').getByRole('button', { name: /Lotus/ })).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe([...fixture.artworks.keys()][0]);
});

test('an owner finds a plate by title, picks it with the keyboard, and can still type a code by hand', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id });
  fixture.registryPlates = [
    { code: 'AR-7K2M9QXP', title: 'Lotus Rising', edition: 'Edition 3' },
    { code: 'AR-3HJ4N5RT', title: 'Moss Garden', edition: 'Unique' },
  ];
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Edit Lotus' }).click();

  const field = list.getByRole('combobox', { name: 'Plate code' });
  await field.fill('moss');
  const options = list.getByRole('listbox', { name: 'Plate matches' }).getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('AR-3HJ4N5RT');
  await expect(options.first()).toContainText('Moss Garden');
  await expect(options.first()).toContainText('Unique');
  await field.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await field.press('Enter');
  await expect(field).toHaveValue('AR-3HJ4N5RT');
  await expect(options).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|customer draft/i);
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list.getByTestId('artwork-plate')).toHaveText('AR-3HJ4N5RT');

  // With nothing to offer, a code typed by hand is still taken.
  fixture.registryPlates = [];
  await list.getByRole('button', { name: 'Edit Lotus' }).click();
  const again = list.getByRole('combobox', { name: 'Plate code' });
  await again.fill('ar-9zz8y7x6');
  await expect(list.getByRole('listbox', { name: 'Plate matches' }).getByRole('option')).toHaveCount(0);
  await expect(again).toHaveValue('AR-9ZZ8Y7X6');
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list.getByTestId('artwork-plate')).toHaveText('AR-9ZZ8Y7X6');
});

test('an owner puts an artwork first in its place, and a place that holds artworks offers no remove', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0 });
  fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1 });
  fixture.seedArtwork({ name: 'Rings', placeId: austin.id, projectId: project.id, position: 2 });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  const names = () => list.getByTestId('artwork-row').locator('strong').allTextContents();
  await expect.poll(names).toEqual(['Lotus', 'Tree', 'Rings']);

  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Edit Rings' }).click();
  await list.getByLabel('Position').selectOption('0');
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(names).toEqual(['Rings', 'Lotus', 'Tree']);

  // A place cannot be removed while it holds artworks: no button is offered for it.
  await expect(list.getByRole('button', { name: 'Remove Austin' })).toHaveCount(0);
});

test('an owner gives a customer access to a place and to one artwork, and takes it away again', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  const berlin = fixture.seedPlace('Berlin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id });
  fixture.seedArtwork({ name: 'Moss', placeId: berlin.id, projectId: project.id });
  await fixture.install(page);
  await page.goto('/#screen=card&section=preferences', { waitUntil: 'domcontentloaded' });
  const dialog = await openProjects(page);
  await dialog.getByRole('button', { name: 'Online library', exact: true }).click();
  const row = page.getByTestId('account-row').filter({ hasText: '@client' });
  const access = row.getByTestId('artwork-access');
  await expect(access).toContainText('Artwork access');

  await row.getByLabel('Artwork access for client').selectOption({ label: 'Austin' });
  await row.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(access).toContainText('Austin (place)');
  await row.getByLabel('Artwork access for client').selectOption({ label: 'Moss' });
  await row.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(access).toContainText('Moss');
  expect(fixture.artworkGrants.map(grant => [grant.placeId, grant.artworkId])).toEqual([[austin.id, null], [null, expect.any(String)]]);

  await row.getByRole('button', { name: /Remove access to Austin \(place\)/ }).click();
  await expect(access).not.toContainText('Austin (place)');
  expect(fixture.artworkGrants).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|customer draft/i);
});

test('a customer with access to a place sees only that place on Your pieces, and one without access sees the empty home', async ({ page, browser }) => {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  const berlin = fixture.seedPlace('Berlin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, publishedRevision: 1, installedRevision: 1 });
  fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1 });
  fixture.seedArtwork({ name: 'Hidden', placeId: berlin.id, projectId: project.id, position: 0 });
  fixture.grantArtworks('client', { placeId: austin.id });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const list = page.getByTestId('your-pieces');
  await expect(list.getByTestId('your-pieces-row')).toHaveCount(2);
  await expect(list).not.toContainText('Hidden');
  await expect(list).not.toContainText('Berlin');
  await expect(list.getByTestId('your-pieces-row').first()).toContainText('Version 1');
  // A customer never gets owner controls.
  await expect(list.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'New place' })).toHaveCount(0);

  const bare = new LibraryFixture('customer', 'other@example.test');
  bare.seedArtwork({ name: 'Nope', placeId: bare.seedPlace('Austin').id, projectId: bare.seed('Piece').id });
  const context = await browser.newContext();
  const other = await context.newPage();
  await bare.install(other);
  await other.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(other.getByTestId('your-pieces-empty')).toBeVisible();
  await expect(other.getByTestId('your-pieces-row')).toHaveCount(0);
  await context.close();
});

test('an owner makes a private link for the phone, copies it once, and turns it off', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, cardId: 'lw-b0fe81f61b44' });
  fixture.seedAccountCard({ cardId: 'lw-b0fe81f61b44', name: 'Lotus card', address: '192.168.18.70' });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Edit Lotus' }).click();
  const row = list.getByTestId('private-link');
  await expect(row).toContainText('Private link for the phone');
  await expect(row).toContainText('No private link yet.');
  expect(fixture.requestLog.filter(line => line.includes('/link'))).toEqual(['GET /artworks/' + lotus.id + '/link']);

  await row.getByRole('button', { name: 'Make link' }).click();
  const field = row.getByLabel('Private link');
  const url = await field.inputValue();
  const made = new URL(url);
  expect(made.origin).toBe('https://light.mandalacodes.com');
  expect(made.search).toBe('');
  const fragment = new URLSearchParams(made.hash.slice(1));
  expect(fragment.get('host')).toBe('192.168.18.70');
  expect(fragment.get('cardId')).toBe('lw-b0fe81f61b44');
  expect(fragment.get('link')).toBe(fixture.links.get(lotus.id)!.token);
  await expect(row).toContainText('Anyone with this link can load new versions onto this piece. It is shown once.');
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });

  await row.getByRole('button', { name: 'Copy' }).click();
  await expect(row).toContainText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  // The full link is not shown again: close and reopen the editor.
  await list.getByRole('button', { name: 'Cancel' }).click();
  await list.getByRole('button', { name: 'Edit Lotus' }).click();
  const reopened = list.getByTestId('private-link');
  await expect(reopened).toContainText('Made on');
  await expect(reopened.getByLabel('Private link')).toHaveCount(0);
  await expect(reopened.getByRole('button', { name: 'Make a new one' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);

  await reopened.getByRole('button', { name: 'Turn off' }).click();
  await expect(reopened).toContainText('No private link yet.');
  expect(fixture.links.has(lotus.id)).toBe(false);
});
