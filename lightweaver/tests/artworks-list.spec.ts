import { readFile } from 'node:fs/promises';
import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { openCardHome } from './harness/cardHomeSetup';
import { cardState } from './harness/cardStates';
import { useOwnerLayout } from './harness/ownerLayout';

// Screenshots are taken at twice the pixel density when a shot path is given.
if (process.env.LW_SHOT_FIND || process.env.LW_SHOT_HOME) test.use({ deviceScaleFactor: 2 });

async function openProjects(page: Page) {
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await expect(dialog).toBeVisible();
  // Artworks and places is its own page on Home.
  await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  return dialog;
}

test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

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
  await dialog.getByRole('button', { name: 'Account', exact: true }).click();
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

const NEW_CARD_ID = 'lw-b0fe81f61b44';

test('an owner makes a place with three pieces in one go, in the order typed', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  fixture.seed('Lotus piece');
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'New place' }).click();
  await list.getByLabel('Place name').fill('Austin');
  await list.getByLabel('Pieces, one name per line').fill('  Lotus \n\n Tree\nRings  ');
  await list.getByLabel('Project for the pieces').selectOption({ label: 'Lotus piece' });
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT, scale: 'device' });
  await list.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(list.getByTestId('artwork-row')).toHaveCount(3);
  await expect(list.getByTestId('artwork-row').locator('strong')).toHaveText(['Lotus', 'Tree', 'Rings']);
  const made = [...fixture.artworks.values()].sort((a: any, b: any) => a.position - b.position);
  expect(made.map((item: any) => [item.name, item.position, item.cardId ?? null])).toEqual([['Lotus', 0, null], ['Tree', 1, null], ['Rings', 2, null]]);
  expect(new Set(made.map((item: any) => item.placeId)).size).toBe(1);
});

test('an owner types a card id the account has never seen, and a wrong one is refused with a sentence', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Edit Lotus' }).click();
  await list.getByLabel('Card', { exact: true }).selectOption({ label: 'Type a card id' });
  const field = list.getByLabel('Card id');
  await expect(list).toContainText('It is printed in Studio when the card is connected, for example lw-b0fe81f61b44.');

  await field.fill('lw-123');
  await expect(list).toContainText('A card id looks like lw-b0fe81f61b44');
  await expect(list.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await field.fill(`  ${NEW_CARD_ID.toUpperCase()} `);
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => [...fixture.artworks.values()][0].cardId).toBe(NEW_CARD_ID);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);
});

async function attachFixture(role: 'owner' | 'customer') {
  const fixture = new LibraryFixture(role, role === 'owner' ? undefined : 'client@example.test');
  if (role === 'customer') fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0 });
  fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1 });
  if (role === 'customer') fixture.grantArtworks('client', { placeId: austin.id });
  return { fixture, lotus };
}

function connectableCard() {
  return createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true } as any, { timing: 'fast', cardId: NEW_CARD_ID }).card;
}

const ATTACH_LINE = 'The connected card is not one of your pieces yet.';

test('an owner connected to a card on no artwork attaches it to a piece with one press', async ({ page }) => {
  const { fixture } = await attachFixture('owner');
  const card = connectableCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);

  const dialog = await openProjects(page);
  const line = dialog.getByTestId('attach-card');
  await expect(line).toContainText(ATTACH_LINE, { timeout: 60000 });
  await expect(line.getByRole('button', { name: 'Attach' })).toBeDisabled();
  await expect(line.getByLabel('Artwork for the connected card').locator('option')).toHaveText(['Choose an artwork', 'Austin: Lotus', 'Austin: Tree']);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);
  if (process.env.LW_SHOT_ATTACH) await page.screenshot({ path: process.env.LW_SHOT_ATTACH, scale: 'device' });

  await line.getByLabel('Artwork for the connected card').selectOption({ label: 'Austin: Tree' });
  await line.getByRole('button', { name: 'Attach' }).click();
  await expect.poll(() => [...fixture.artworks.values()].find((item: any) => item.name === 'Tree')?.cardId).toBe(NEW_CARD_ID);
  // The card now belongs to a piece, so the line goes away. The card itself is not written.
  await expect(dialog.getByTestId('attach-card')).toHaveCount(0);
  expect(card.requests.filter(request => request.method === 'POST' && request.path !== '/api/owner/capability')).toEqual([]);
});

test('a customer connected to a card on no artwork is not offered the attach line', async ({ page }) => {
  const { fixture } = await attachFixture('customer');
  const card = connectableCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);

  const home = page.getByTestId('your-pieces');
  await expect(home).toBeVisible({ timeout: 60000 });
  await expect(home.getByTestId('your-pieces-row')).toHaveCount(2);
  await expect(page.getByText(ATTACH_LINE)).toHaveCount(0);
  await expect(page.getByTestId('attach-card')).toHaveCount(0);
});

// ---- Cards found on the Wi-Fi and the Card Home line ------------------------

type Found = { id: string; host: string; address: string; cardName?: string };
const FOUND: Found[] = [
  { id: 'lw-0123456789a1', host: 'lw-0123456789a1.local', address: '192.168.1.21', cardName: 'Lotus' },
  { id: 'lw-0123456789a2', host: 'lw-0123456789a2.local', address: '192.168.1.22' },
  { id: 'lw-0123456789a3', host: 'lw-0123456789a3.local', address: '192.168.1.23' },
];

function foundCard(entry: Found) {
  const spec = { ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true,
    ...(entry.cardName ? { cardNameSupported: true, cardName: entry.cardName } : {}) } as any;
  return createPracticeCard(spec, { cardId: entry.id }).card;
}

// The cards are on the account (so the search knows where to try first) and on
// two practice hosts each. Every other address on the subnet fails at once.
async function installFound(page: Page, entries: Found[]) {
  await page.route(/^http:\/\/192\.168\.1\.\d+\//, route => route.abort('connectionrefused'));
  for (const entry of entries) await foundCard(entry).install(page, [entry.host, entry.address]);
}

test('an owner finds two new cards on the Wi-Fi and makes a new place with two pieces from them', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const berlin = fixture.seedPlace('Berlin');
  // The third card is already a piece, so it is counted and not offered.
  fixture.seedArtwork({ name: 'Moss', placeId: berlin.id, projectId: project.id, cardId: FOUND[2].id });
  for (const entry of FOUND) fixture.seedAccountCard({ cardId: entry.id, hostname: entry.host, address: entry.address });
  await fixture.install(page);
  await installFound(page, FOUND);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Find cards on this Wi-Fi' }).click();

  const found = list.getByTestId('found-card');
  await expect(found).toHaveCount(2, { timeout: 60000 });
  // Own name first, else "Piece 1"; both checked; the card already on an artwork is not listed.
  await expect(found.nth(0)).toContainText('Lotus');
  await expect(found.nth(0).getByLabel(/Piece name for card/)).toHaveValue('Lotus');
  await expect(found.nth(1).getByLabel(/Piece name for card/)).toHaveValue('Piece 1');
  await expect(found.getByRole('checkbox')).toHaveCount(2);
  await expect(found.nth(0).getByRole('checkbox')).toBeChecked();
  await expect(found.nth(1).getByRole('checkbox')).toBeChecked();
  await expect(list).toContainText('1 card here is already a piece.');
  await expect(list.getByRole('button', { name: 'Make these pieces' })).toBeDisabled();
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);

  await list.getByLabel('Place for these pieces').selectOption({ label: 'New place' });
  await list.getByLabel('New place name').fill('Austin');
  await list.getByLabel('Project for the pieces').selectOption({ label: 'Lotus piece' });
  await found.nth(1).getByLabel(/Piece name for card/).fill('Tree');
  if (process.env.LW_SHOT_FIND) await page.screenshot({ path: process.env.LW_SHOT_FIND, scale: 'device' });
  await list.getByRole('button', { name: 'Make these pieces' }).click();

  await expect(list.getByTestId('found-card')).toHaveCount(0);
  await expect.poll(() => [...fixture.artworks.values()].filter((item: any) => item.placeId !== berlin.id).length).toBe(2);
  const made = [...fixture.artworks.values()].filter((item: any) => item.placeId !== berlin.id).sort((a: any, b: any) => a.position - b.position) as any[];
  expect(made.map(item => [item.name, item.position, item.cardId])).toEqual([['Lotus', 0, FOUND[0].id], ['Tree', 1, FOUND[1].id]]);
  expect(new Set(made.map(item => item.placeId)).size).toBe(1);
  expect([...fixture.places.values()].map(place => place.name).sort()).toEqual(['Austin', 'Berlin']);
  // Where each card was seen is remembered, so All together can find it from any browser.
  expect(made.map(item => item.cardAddress)).toEqual([FOUND[0].address, FOUND[1].address]);
  for (const item of made) expect(item.cardHostname === null || /\.local$/.test(item.cardHostname)).toBe(true);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);
});

test('a worker finds new cards on the Wi-Fi and makes a new place with pieces from them, and sees no Edit control', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  fixture.seed('Lotus piece');
  for (const entry of FOUND) fixture.seedAccountCard({ cardId: entry.id, hostname: entry.host, address: entry.address });
  await fixture.install(page);
  await installFound(page, FOUND);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  // A worker adds; nothing here edits or removes.
  await expect(list.getByRole('button', { name: 'New place' })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await list.getByRole('button', { name: 'Find cards on this Wi-Fi' }).click();

  const found = list.getByTestId('found-card');
  await expect(found).toHaveCount(3, { timeout: 60000 });
  await list.getByLabel('Place for these pieces').selectOption({ label: 'New place' });
  await list.getByLabel('New place name').fill('Austin');
  await list.getByLabel('Project for the pieces').selectOption({ label: 'Lotus piece' });
  await list.getByRole('button', { name: 'Make these pieces' }).click();

  await expect(list.getByTestId('found-card')).toHaveCount(0);
  await expect.poll(() => fixture.artworks.size).toBe(3);
  expect([...fixture.places.values()].map(place => place.name)).toEqual(['Austin']);
  expect([...fixture.artworks.values()].map((item: any) => item.cardId).sort()).toEqual(FOUND.map(entry => entry.id).sort());
  await expect(list.getByTestId('artwork-row')).toHaveCount(3);
  await expect(list.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);
});

test('an owner puts found cards in the order they hang, makes the place, and is offered to try them together', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  fixture.seed('Lotus piece');
  for (const entry of FOUND) fixture.seedAccountCard({ cardId: entry.id, hostname: entry.host, address: entry.address });
  await fixture.install(page);
  await installFound(page, FOUND);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Find cards on this Wi-Fi' }).click();

  const found = list.getByTestId('found-card');
  await expect(found).toHaveCount(3, { timeout: 60000 });
  await expect(list).toContainText('Drag the pieces into the order they hang. Press Glow to see which is which.');
  // The middle of three is where a ripple starts.
  await expect(found.nth(1)).toContainText('Ripple starts here');
  await expect(list.getByText('Ripple starts here')).toHaveCount(1);

  // The first card goes to the end with the keyboard.
  await found.nth(0).getByRole('button', { name: /^Move card/ }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(list.getByText('Piece 3 of 3')).toBeAttached();
  await expect(found.nth(2).getByLabel(/Piece name for card/)).toHaveValue('Lotus');
  await expect(found.nth(0).getByLabel(/Piece name for card/)).toHaveValue('Piece 1');

  // Glow answers in one line and leaves the card as it was.
  await found.nth(0).getByRole('button', { name: /^Glow card/ }).click();
  await expect(list.getByTestId('found-glow-status')).toContainText(/Card [0-9A-F]+ (dipped and came back|did not answer|has its lights off)/, { timeout: 30000 });

  await list.getByLabel('Place for these pieces').selectOption({ label: 'New place' });
  await list.getByLabel('New place name').fill('Austin');
  await list.getByLabel('Project for the pieces').selectOption({ label: 'Lotus piece' });
  await list.getByRole('button', { name: 'Make these pieces' }).click();

  await expect.poll(() => fixture.artworks.size).toBe(3);
  const made = [...fixture.artworks.values()].sort((a: any, b: any) => a.position - b.position) as any[];
  expect(made.map(item => [item.name, item.position, item.cardId])).toEqual([
    ['Piece 1', 0, FOUND[1].id], ['Piece 2', 1, FOUND[2].id], ['Lotus', 2, FOUND[0].id],
  ]);

  const line = list.getByTestId('try-together');
  await expect(line).toContainText('Austin has 3 pieces.');
  await line.getByRole('button', { name: 'Try them together' }).click();
  await expect(line).toHaveCount(0);
  await expect(page.getByTestId('place-panel')).toBeVisible();
});

test('finding cards with every card already a piece says so in one line and offers nothing to make', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  for (const entry of FOUND.slice(0, 2)) {
    fixture.seedArtwork({ name: entry.id, placeId: austin.id, projectId: project.id, cardId: entry.id, cardAddress: entry.address });
  }
  await fixture.install(page);
  await installFound(page, FOUND.slice(0, 2));
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const list = dialog.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Find cards on this Wi-Fi' }).click();
  await expect(list).toContainText('2 cards here are already pieces.', { timeout: 60000 });
  await expect(list.getByTestId('found-card')).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'Make these pieces' })).toHaveCount(0);
  expect(fixture.artworks.size).toBe(2);
});

async function homeFixture(role: 'owner' | 'customer', { attached = false } = {}) {
  const fixture = new LibraryFixture(role, role === 'owner' ? undefined : 'client@example.test');
  if (role === 'customer') fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, ...(attached ? { cardId: NEW_CARD_ID } : {}) });
  if (role === 'customer') fixture.grantArtworks('client', { placeId: austin.id });
  return { fixture, lotus, austin };
}

const HOME_LINE = 'This card is not one of your pieces yet.';

test('Card Home offers an owner on an unattached card one row, adds it to a place, and Not now hides it for that card', async ({ page }) => {
  const { fixture, austin } = await homeFixture('owner');
  const card = connectableCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();

  const row = page.getByTestId('card-add-to-place');
  await expect(row).toContainText(HOME_LINE, { timeout: 60000 });
  await expect(row.getByTestId('card-add-to-place-button')).toBeHidden();
  await row.locator('summary').click();
  await expect(row.locator('button')).toHaveText(['Add it to a place', 'Not now']);
  // The setup action and the expanded place controls share the project's inset.
  const panel = page.locator('.lw-mod-status').filter({ has: row });
  const setup = panel.getByTestId('board-setup-connect');
  const field = panel.locator('.lw-identity-project');
  await expect(setup).toBeVisible();
  const bounds = async (locator: Locator) => (await locator.boundingBox())!;
  const header = await bounds(panel.locator('.lw-mod-head').first());
  const action = await bounds(setup);
  const project = await bounds(field);
  const message = await bounds(row.locator('.lw-card-check span'));
  const add = await bounds(row.getByTestId('card-add-to-place-button'));
  if (process.env.LW_PANEL_SHOT) await panel.screenshot({ path: process.env.LW_PANEL_SHOT });
  expect(Math.abs(message.x - project.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(add.x - project.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(action.x + action.width - project.x - project.width)).toBeLessThanOrEqual(1);
  expect(action.height).toBeLessThanOrEqual(header.height);
  expect(await setup.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  })).toBe(1);
  const online = await bounds(panel.getByTestId('card-project-link-primary'));
  expect(Math.abs(online.x - project.x)).toBeLessThanOrEqual(1);
  expect(add.y - message.y - message.height).toBeGreaterThanOrEqual(8);
  if (process.env.LW_SHOT_HOME) await page.screenshot({ path: process.env.LW_SHOT_HOME, scale: 'device' });

  await row.getByRole('button', { name: 'Add it to a place' }).click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  const form = dialog.getByTestId('add-card-form');
  await expect(form).toBeVisible();
  await expect(form.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await form.getByLabel('Place for this card').selectOption({ label: 'Austin' });
  await form.getByLabel('Piece name').fill('Rings');
  await form.getByLabel('Project for this piece').selectOption({ label: 'Lotus piece' });
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => [...fixture.artworks.values()].find((item: any) => item.name === 'Rings')?.cardId).toBe(NEW_CARD_ID);
  const rings = [...fixture.artworks.values()].find((item: any) => item.name === 'Rings') as any;
  expect([rings.placeId, rings.position]).toEqual([austin.id, 1]);
  await expect(dialog.getByTestId('add-card-form')).toHaveCount(0);
  expect(card.requests.filter(request => request.method === 'POST' && request.path !== '/api/owner/capability')).toEqual([]);
  await expect(page.getByTestId('card-add-to-place')).toHaveCount(0);
});

test('Not now hides the Card Home row for that card in this browser', async ({ page }) => {
  const { fixture } = await homeFixture('owner');
  const card = connectableCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();

  const row = page.getByTestId('card-add-to-place');
  await expect(row).toContainText(HOME_LINE, { timeout: 60000 });
  await expect(row.getByTestId('card-add-to-place-button')).toBeHidden();
  await row.locator('summary').click();
  await row.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByTestId('card-add-to-place')).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('lightweaver.addCardNotNow.v1:')))).toEqual([`lightweaver.addCardNotNow.v1:${NEW_CARD_ID}`]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('card-check-version')).toHaveCount(0);
  await page.waitForTimeout(3000);
  await expect(page.getByTestId('card-add-to-place')).toHaveCount(0);
});

test('Card Home shows no add row for a card already on an artwork, nor for a customer', async ({ page }) => {
  const attached = await homeFixture('owner', { attached: true });
  const card = connectableCard();
  await attached.fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-check-version')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('card-add-to-place')).toHaveCount(0);
  await expect(page.getByText(HOME_LINE)).toHaveCount(0);
});

test('Card Home shows a customer on an unattached card no add row', async ({ page }) => {
  const { fixture } = await homeFixture('customer');
  const card = connectableCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await expect(page.getByTestId('your-pieces')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('card-add-to-place')).toHaveCount(0);
  await expect(page.getByText(HOME_LINE)).toHaveCount(0);
});

async function currentTreeCard() {
  const { buildId, buildNumber, firmwareVersion } = JSON.parse(
    await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8')
  );
  const { card } = createPracticeCard({
    ...cardState('installed-match'), projectName: 'Tree', ownerNoTouch: true, buildId, buildNumber, firmwareVersion,
  }, { timing: 'fast', cardId: NEW_CARD_ID });
  return card;
}

test('Card names the account supplying online projects next to the load action', async ({ page }) => {
  const fixture = new LibraryFixture('owner', 'studio.projects.north.gallery@example.test');
  fixture.seed('Lotus piece');
  const card = await currentTreeCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-add-to-place')).toBeVisible({ timeout: 60000 });
  const chooser = page.getByRole('region', { name: 'Choose a project' });
  await expect(chooser).toBeVisible();
  await expect(chooser).toContainText(fixture.email, { timeout: 4000 });
  await expect(chooser).toContainText(/online projects/i);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const account = chooser.getByTestId('card-project-account');
    await account.scrollIntoViewIfNeeded();
    await expect(account).toBeInViewport({ ratio: 1 });
    expect(await account.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/account-' + width + '.png' });
  }
  await page.setViewportSize({ width: 1440, height: 844 });
  await chooser.getByRole('button', { name: 'Load an existing project' }).click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await expect(projects).toContainText(fixture.email);
  await expect(projects).toContainText('Lotus piece');
  await projects.getByRole('button', { name: 'Online library', exact: true }).click();
  await projects.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(projects.getByTestId('home-status')).toContainText('Not signed in');
  await page.keyboard.press('Escape');
  await expect(chooser).toBeVisible();
  await expect(chooser).not.toContainText(fixture.email);
  await expect(chooser).toContainText(/saved in this browser/i);
});

async function signedOutCard(page: Page) {
  const fixture = new LibraryFixture(null, 'gallery@example.test');
  fixture.emailSignInAs = 'gallery';
  fixture.seed('Garden at night');
  const card = await currentTreeCard();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  const chooser = page.getByRole('region', { name: 'Choose a project' });
  await expect(chooser.getByRole('button', { name: 'Start a new project' })).toBeVisible();
  return { chooser, card };
}

test('Card sign-in takes the owner directly to online projects', async ({ page }) => {
  const { chooser } = await signedOutCard(page);
  const login = chooser.getByRole('button', { name: 'Sign in to load online projects' });
  await expect(login).toBeVisible({ timeout: 3000 });
  await login.click();
  const signIn = page.getByTestId('sign-in-dialog');
  await signIn.getByLabel('Email address').fill('gallery@example.test');
  await signIn.getByRole('button', { name: 'Email me a code' }).click();
  await signIn.getByLabel('Sign-in code').fill('123456');
  await signIn.getByRole('button', { name: 'Verify code' }).click();
  await expect(signIn).toBeHidden();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await expect(projects.getByRole('button', { name: 'Open Garden at night', exact: true })).toBeVisible();
});

test('Card puts flashing last and opens a review without login or device access', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).usbPrompts = 0;
    Object.defineProperty(navigator, 'serial', {
      configurable: true, value: {
        getPorts: async () => [],
        requestPort: async () => {
          (window as any).usbPrompts++;
          throw new DOMException('Cancelled', 'NotFoundError');
        },
      },
    });
  });
  const { chooser, card } = await signedOutCard(page);
  const options = page.locator('.card-first-run-options');
  const flash = options.getByRole('button', { name: 'Flash card and start fresh', exact: true });
  await expect(flash).toBeVisible({ timeout: 3000 });
  await expect(options.getByRole('button').last()).toHaveAccessibleName('Flash card and start fresh');
  await expect(options).toContainText(/erase/i);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await chooser.getByRole('button', { name: 'Start a new project' }).scrollIntoViewIfNeeded();
    await expect(chooser.getByRole('button', { name: 'Start a new project' })).toBeInViewport({ ratio: 1 });
    if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/choices-' + width + '.png' });
  }
  await flash.click();
  const review = page.getByRole('dialog', { name: 'Flash card and start fresh' });
  await expect(review).toBeVisible();
  await expect(review).toContainText(/Wi.Fi/);
  await expect(review).toContainText(/projects/i);
  if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/flash-review.png' });
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(review).toBeHidden();
  await expect(chooser.getByRole('button', { name: 'Start a new project' })).toBeVisible();
  await flash.click();
  await review.getByRole('button', { name: 'Open installer' }).click();
  await expect(page).toHaveURL(/section=install/);
  await page.getByText('Need another way?', { exact: true }).click({ timeout: 10000 });
  await page.getByRole('button', { name: 'Factory reset and reinstall', exact: true }).click();
  await expect(page.getByText(/Factory reset permanently removes/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).usbPrompts)).toBe(0);
  await expect(page.getByTestId('sign-in-dialog')).toHaveCount(0);
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
});
