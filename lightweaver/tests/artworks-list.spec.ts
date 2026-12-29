import { readFile } from 'node:fs/promises';
import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture, portable } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { openCardHome } from './harness/cardHomeSetup';
import { cardState } from './harness/cardStates';
import { allowLocalNetwork } from './harness/bridgeTransport';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';
import { useOwnerLayout } from './harness/ownerLayout';

// Screenshots are taken at twice the pixel density when a shot path is given.
if (process.env.LW_SHOT_FIND || process.env.LW_SHOT_HOME) test.use({ deviceScaleFactor: 2 });

async function openProjects(page: Page) {
  await page.getByTestId('topbar-brand').click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await expect(dialog).toBeVisible();
  // Artworks and places is its own page on Home.
  await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  return dialog;
}

test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

test('an owner makes a place and an artwork, sees no version sent online, and opens its project by picking it', async ({ page }) => {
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
  await expect(row.getByTestId('artwork-status')).toHaveText('No version sent online');
  await expect(row.getByTestId('artwork-plate')).toHaveText('AR-7K2M9QXP');
  expect(fixture.artworks.size).toBe(1);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|customer draft/i);

  await list.getByRole('button', { name: 'Done' }).click();
  await row.getByRole('button', { name: /^Lotus\b/ }).click();
  await expect(page.locator('.crumb .proj')).toHaveText('Lotus piece');

  dialog = await openProjects(page);
  await expect(dialog.getByTestId('artwork-row').getByRole('button', { name: /^Lotus\b/ })).toHaveAttribute('aria-current', 'true');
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
  expect(made.origin).toBe('https://led.mandalacodes.com');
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

const SKY = 'lw-40402bad4f7c';
const SPIRIT = 'lw-283e4e8fee68';

async function openArtworkBench(page: Page, mode: 'unassigned' | 'offline' | 'online' | 'blank' | 'wrong-card',
  stale = false, assignment: 'own' | 'copied' | 'shared' | 'reassigned' = 'own', role: 'owner' | 'worker' = 'owner') {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const fixture = new LibraryFixture(role);
  const place = fixture.seedPlace('Art Studio');
  const savedTree = portable('Tree');
  savedTree.layout.starterPending = false;
  const tree = fixture.seed('Tree', assignment === 'own' ? {} : { revisions: [savedTree] });
  const responding = mode === 'online' || mode === 'blank';
  const document = portable('Mandala');
  document.layout.starterPending = false;
  const mandala = responding ? fixture.seed('Mandala', mode === 'blank' ? { revisions: [document] } : {}) : tree;
  const first = fixture.seedArtwork({ name: 'Tree', placeId: place.id, projectId: tree.id, cardId: SKY });
  const second = fixture.seedArtwork({ name: 'Mandala', placeId: place.id, projectId: ['copied', 'shared'].includes(assignment) ? tree.id : mandala.id,
    cardId: mode === 'unassigned' ? null : SPIRIT, position: 1 });
  const host = '192.168.18.70';
  const other = '192.168.18.22';
  const make = (id: string, project: typeof tree) => createPracticeCard({
    ...cardState('installed-different'), projectId: project.document.id, projectName: project.title, exactWrites: true, ownerNoTouch: true,
  } as any, { cardId: id, timing: 'real', overrides: { spontaneousSilence: null, unsettledAfterRestart: null } }).card;
  const sky = make(SKY, tree);
  const spirit = mode === 'blank'
    ? createPracticeCard({ ...cardState('factory-blank'), exactWrites: true, ownerNoTouch: true } as any, {
      cardId: SPIRIT, timing: 'real', overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
    }).card
    : make(SPIRIT, assignment === 'shared' ? tree : mandala);
  spirit.state.bootId = 'other-card';
  const skyRow = fixture.seedAccountCard({ cardId: SKY, address: host });
  Object.assign(skyRow, { projectId: tree.document.id, projectTitle: 'Tree' });
  if (assignment === 'reassigned') Object.assign(skyRow, { projectId: mandala.document.id, projectTitle: 'Mandala' });
  if (responding || mode === 'wrong-card') fixture.seedAccountCard({ cardId: SPIRIT, address: other });
  await fixture.install(page);
  await sky.install(page, mode === 'wrong-card' ? [host, other] : [host]);
  if (responding) await spirit.install(page, [other]);
  await page.addInitScript(({ id, host, current }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address: host }));
    localStorage.setItem('lw_chip_card_host', host);
    localStorage.setItem('lightweaver.currentArtwork.v1', current);
  }, { id: SKY, host, current: stale ? second.id : first.id });
  await allowLocalNetwork(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(`.ct-tab[data-card="${SKY}"]`)).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
  const list = (await openProjects(page)).getByTestId('artworks-list');
  const row = list.getByTestId('artwork-row').filter({ hasText: 'Mandala' });
  const writes = () => [...sky.requests, ...spirit.requests].filter(entry => entry.method === 'POST' && entry.path === '/api/config');
  return { fixture, list, row, first, second, writes, spirit, sky };
}

for (const mode of ['unassigned', 'offline', 'wrong-card'] as const) {
  test(`opening an ${mode} Mandala never leaves Sky controlling it`, async ({ page }) => {
    const { list, row, first, writes } = await openArtworkBench(page, mode);
    await expect(row).toContainText('Uses Tree');
    await row.locator('.artworks-pick').click();
    await expect(list.getByRole('alert')).toContainText(mode === 'unassigned' ? 'Choose a card for Mandala' : 'Neon', { timeout: 8_000 });
    await expect(row.locator('.artworks-pick')).not.toHaveAttribute('aria-current', 'true');
    expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(first.id);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SKY);
    expect(writes()).toEqual([]);
  });
}

for (const mode of ['online', 'blank'] as const) test('a Mandala row still assigned to Tree cannot silently redirect a save to Sky with Spirit ' + mode, async ({ page }, info) => {
  const { list, row, first, second, writes, spirit } = await openArtworkBench(page, mode, false, 'copied');
  await expect(row).toContainText('Uses Tree');
  await row.locator('.artworks-pick').click();
  await expect.poll(async () => !await list.isVisible() || await list.getByRole('alert').isVisible(), { timeout: 16_000 }).toBe(true);
  await page.waitForTimeout(2_000);
  await page.screenshot({ path: info.outputPath('copied-' + mode + '.png') });
  const current = await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'));
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id);
  if (await list.isVisible()) {
    await expect.soft(row.getByTestId('artwork-send')).toContainText('Tree', { timeout: 1_200 });
    await expect(list.getByRole('alert')).toContainText(/Tree/);
    await expect(list.getByRole('alert')).toContainText(/Mandala|Neon/);
    // The notice must not be hidden below the last place at laptop height.
    await expect(list.getByRole('alert')).toBeInViewport({ ratio: 0.98, timeout: 2_000 });
    expect(current).toBe(first.id);
  } else {
    expect(current).toBe(second.id);
    expect(id).toBe(SPIRIT);
    await expect.soft(page.getByRole('button', { name: /Save to Oxygen|Put on Oxygen/ })).toHaveCount(0, { timeout: 1300 });
    await expect.soft(page.getByTestId('project-on-card')).not.toHaveText('on Oxygen', { timeout: 1300 });
    await expect.soft(page.locator(`.ct-tab[data-card="${SKY}"]`)).not.toHaveAttribute('data-edited', 'true', { timeout: 1300 });
  }
  expect(writes()).toEqual([]);
  expect(spirit.requests.filter(r => r.method === 'POST' && ['/api/control', '/api/stream/frame'].includes(r.path))).toEqual([]);
});

test('a worker opening the copied Mandala from its checklist gets a safe way back', async ({ page }, info) => {
  const { row, first, writes } = await openArtworkBench(page, 'online', false, 'copied', 'worker');
  await row.getByTestId('piece-bar').click();
  await page.getByRole('button', { name: 'Open in Studio' }).click();
  const notice = page.getByTestId('piece-notice');
  await expect.soft(notice).toContainText('Tree', { timeout: 6_000 });
  await page.screenshot({ path: info.outputPath('copied-worker.png') });
  await expect.soft(notice).toContainText(/Mandala|Neon/, { timeout: 1_500 });
  expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(first.id);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SKY);
  expect(writes()).toEqual([]);
});

test('a remembered former installation cannot take back the verified blank Spirit after five seconds', async ({ page }, info) => {
  const { row, list, second, writes } = await openArtworkBench(page, 'blank', false, 'reassigned');
  await row.locator('.artworks-pick').click();
  await expect(list).not.toBeVisible();
  const who = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id);
  await expect.poll(who).toBe(SPIRIT);
  await page.screenshot({ path: info.outputPath('former-just-opened.png') });
  await page.waitForTimeout(10_000);
  await page.screenshot({ path: info.outputPath('former-after-quiet.png') });
  expect(await who()).toBe(SPIRIT);
  expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(second.id);
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'blank', { timeout: 2_000 });
  expect(writes()).toEqual([]);
});

for (const copied of [true, false]) test('a published Mandala shortcut in Card ' + (copied
  ? 'cannot silently pick the Tree linked to Sky'
  : 'opens a deliberate replacement for review without sending it'), async ({ page }, info) => {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await useOwnerLayout(page);
  const library = new LibraryFixture('owner');
  const place = library.seedPlace('Studio');
  const mapped = portable('Tree');
  mapped.layout.starterPending = false;
  const tree = library.seed('Tree', { revisions: [mapped] });
  library.seedArtwork({ name: 'Tree', placeId: place.id, cardId: SKY, projectId: tree.id, installedRevision: 1, publishedRevision: 1 });
  const own = portable('Mandala Summer');
  own.layout.starterPending = false;
  const artwork = library.seedArtwork({ name: 'Mandala', placeId: place.id, cardId: SPIRIT, position: 1,
    projectId: copied ? tree.id : library.seed(own.name, { revisions: [own] }).id, publishedRevision: 1 });
  Object.assign(library.seedAccountCard({ cardId: SKY }), { projectId: mapped.id, projectTitle: 'Tree' });
  library.seedAccountCard({ cardId: SPIRIT });
  await library.install(page);
  const { card } = createPracticeCard({ ...cardState('installed-different'), ownerNoTouch: true, exactWrites: true,
    projectName: 'Mandala', projectId: 'lwproj-mandala' }, { cardId: SPIRIT, timing: 'fast' });
  await card.install(page);
  await openCardHome(page, card);
  const primary = page.getByTestId('card-project-link-primary');
  await expect(primary).toHaveText('Open Mandala', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(primary).toBeVisible({ timeout: 6_000 });
  if (copied) await page.screenshot({ path: info.outputPath('before-open-mandala.png') });
  await primary.click();
  if (copied) {
    const link = page.getByTestId('card-project-link');
    await expect.soft(link).toContainText('Tree', { timeout: 6_000 });
    await page.screenshot({ path: info.outputPath('open-mandala-card.png') });
    await expect.soft(link).toBeVisible({ timeout: 2_000 });
    await expect(page.getByText('Continue Tree', { exact: true })).not.toBeVisible({ timeout: 2_000 });
    await expect(primary).not.toHaveText('Save to card', { timeout: 2_000 });
  } else {
    await expect.poll(() => page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(artwork.id);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(own.id);
    await page.screenshot({ path: info.outputPath('review-mandala-card.png') });
  }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SPIRIT);
  expect(card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/projects/commit', '/api/wiring/candidate', '/api/wiring/activate'].includes(r.path))).toEqual([]);
});

test('an intentional shared Tree on both cards still selects Spirit for the Mandala row', async ({ page }, info) => {
  const { list, row, second, writes } = await openArtworkBench(page, 'online', false, 'shared');
  await expect(row).toContainText('Uses Tree');
  await row.locator('.artworks-pick').click();
  await expect(list).not.toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2_000);
  await page.screenshot({ path: info.outputPath('shared-tree-on-both.png') });
  await expect(page.locator(`.ct-tab[data-card="${SPIRIT}"]`)).toHaveAttribute('data-edited', 'true', { timeout: 4_000 });
  expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(second.id);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SPIRIT);
  expect(writes()).toEqual([]);
});

test('opening an online Mandala changes both the artwork and the exact card', async ({ page }) => {
  const { list, row, second, writes } = await openArtworkBench(page, 'online');
  await row.locator('.artworks-pick').click();
  await expect(list).not.toBeVisible();
  await expect(page.locator(`.ct-tab[data-card="${SPIRIT}"]`)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
  expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(second.id);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SPIRIT);
  expect(writes()).toEqual([]);
});

for (const change of ['none', 'restart', 'join', 'new project']) {
  const event = change === 'none' ? 'no interruption' : 'a ' + change;
  test('opening a saved Mandala on a blank replacement from Sky stays read-only with ' + event, async ({ page }, info) => {
    const { fixture, list, row, first, second, spirit, sky } = await openArtworkBench(page, 'blank');
    const writes = (c: typeof sky) => c.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path);
    let previousStream = 0;
    fixture.holdRead(second.projectId);
    try {
      await row.locator('.artworks-pick').click();
      await expect(page.getByTestId('card-opening')).toContainText('Mandala on Neon', { timeout: 8500 });
      // Stop as soon as the user-facing error appears. Do not wait for a
      // library response after the card selection itself was refused.
      const result = await Promise.race([
        fixture.delayedReadStarted!.then(() => 'loading'),
        list.getByRole('alert').waitFor({ state: 'visible', timeout: 9500 }).then(() => 'failed'),
      ]);
      expect(result).toBe('loading');
      // Layout may already have started a preview on Sky. The old stream
      // must be stopped by now. No draft or command can go to either card
      // while Studio is waiting for the assigned project.
      const initial = writes(sky);
      expect(initial.filter(p => !['/api/stream/frame', '/api/stream/lease', '/api/stream/stop'].includes(p))).toEqual([]);
      if (initial.includes('/api/stream/lease')) expect(initial.at(-1)).toBe('/api/stream/stop');
      previousStream = initial.length;
      await page.waitForTimeout(350);
      expect(writes(sky)).toEqual(initial);
      expect(writes(spirit)).toEqual([]);
      if (change === 'restart') spirit.state.bootId = 'changed-after-selection';
      if (change === 'join') Object.assign(spirit.state, { stationIp: '192.168.18.22', wifiHandoffGeneration: 42 });
      if (change === 'new project') Object.assign(spirit.state, {
        projectId: 'lwproj-other', projectName: 'Another piece', projectRevision: 29,
        projectFingerprint: '7'.repeat(32), pixels: 44,
      });
    } finally {
      fixture.releaseRead();
    }
    if (change === 'none') {
      await expect(list).toBeHidden();
      expect(spirit.state.projectId).toBe('');
    } else {
      await expect(list.getByRole('alert')).toBeVisible({ timeout: 10_000 });
      await expect(row.locator('.artworks-pick')).not.toHaveAttribute('aria-current', 'true');
    }
    await page.screenshot({ path: info.outputPath('blank-switch-' + change.replace(' ', '-') + '.png') });
    expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(change === 'none' ? second.id : first.id);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(change === 'none' ? SPIRIT : SKY);
    expect(writes(spirit)).toEqual([]);
    expect(writes(sky).slice(previousStream)).toEqual([]);
  });
}

for (const screen of ['Layout', 'Patterns']) test('a verified empty Spirit offers setup after opening a mapped Mandala in ' + screen, async ({ page }, info) => {
  const { row, list, sky, spirit } = await openArtworkBench(page, 'blank');
  await row.locator('.artworks-pick').click();
  await expect(list).toBeHidden();
  const layout = screen === 'Layout';
  const name = layout ? 'blank-needs-project' : 'blank-from-patterns';
  if (!layout) await page.getByRole('button', { name: 'Patterns', exact: true }).click();
  const selected = page.locator('.ct-tab[data-card="' + SPIRIT + '"]');
  await expect(selected).toHaveAttribute('data-dot', 'on');
  await expect(page.getByTestId('card-tabs').locator('.card-status-state')).toHaveText('Needs project');
  await expect.soft(page.getByTestId('piece-status')).not.toContainText(/Reconnecting|will follow again by itself/i, { timeout: 3200 });
  await page.screenshot({ path: info.outputPath(name + '.png') });
  const action = page.getByTestId(layout ? 'layout-check-and-install' : 'pattern-install-on-card').first();
  await expect.soft(action).toHaveAccessibleName(/Neon|[Ss]ave to card|[Ss]et up|[Nn]eeds project|[Tt]est and save/i, { timeout: 1600 });
  await action.click({ timeout: 3000 });
  await expect.soft(page.getByTestId('blank-card-save')).toBeVisible({ timeout: 7500 });
  await page.screenshot({ path: info.outputPath(name + '-action.png') });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SPIRIT);
  expect(spirit.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path)).toEqual([]);
  expect(sky.requests.filter(r => r.method === 'POST' && !['/api/owner/capability','/api/stream/frame','/api/stream/lease','/api/stream/stop'].includes(r.path))).toEqual([]);
});

test('a verified empty Spirit cannot receive a new layout before it has lights', async ({ page }, info) => {
  const { row, list, spirit, writes } = await openArtworkBench(page, 'blank');
  await row.locator('.artworks-pick').click();
  await expect(list).toBeHidden();
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-new-layout').click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Untitled Project');
  const action = page.getByTestId('layout-check-and-install').first();
  await expect(action).toBeVisible();
  await page.screenshot({ path: info.outputPath('blank-layout-blank-card.png') });
  await expect(action).toBeDisabled({ timeout: 2000 });
  await expect(action).toHaveAttribute('title', /add lights/i);
  expect(spirit.state.projectId).toBe('');
  expect(writes()).toEqual([]);
});

test('a Spirit restart during an artwork read keeps Sky and the previous project', async ({ page }) => {
  const { fixture, list, row, first, second, writes, spirit } = await openArtworkBench(page, 'online');
  fixture.holdRead(second.projectId);
  await row.locator('.artworks-pick').click();
  await fixture.delayedReadStarted;
  spirit.state.bootId = 'restart-during-artwork-read';
  fixture.releaseRead();
  await expect(list.getByRole('alert')).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SKY);
  expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(first.id);
  expect(writes()).toEqual([]);
});

test('a failed Mandala project read restores the previous card and keeps its project', async ({ page }) => {
  const { fixture, list, row, first, writes } = await openArtworkBench(page, 'online');
  fixture.projectReadFailures.push(404);
  await row.locator('.artworks-pick').click();
  await expect(list.getByRole('alert')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id), { timeout: 2500 }).toBe(SKY);
  expect(await page.evaluate(() => localStorage.getItem('lightweaver.currentArtwork.v1'))).toBe(first.id);
  expect(writes()).toEqual([]);
});

test('an old current Mandala selection cannot mark the wrong card current or open it from its checklist', async ({ page }) => {
  const { row, writes } = await openArtworkBench(page, 'offline', true);
  await expect(row.locator('.artworks-pick')).not.toHaveAttribute('aria-current', 'true', { timeout: 1500 });
  await row.getByTestId('piece-bar').click();
  await page.getByRole('button', { name: 'Open in Studio' }).click();
  await expect(page.getByTestId('piece-notice')).toContainText('Neon');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(SKY);
  expect(writes()).toEqual([]);
});

test('closing a slow artwork request protects later edits without a stale discard prompt', async ({ page }, info) => {
  const fixture = new LibraryFixture('worker');
  const place = fixture.seedPlace('Art Studio');
  const target = fixture.seed('Mandala');
  fixture.seedArtwork({ name: 'Mandala', placeId: place.id, projectId: target.id });
  await fixture.install(page);
  await page.goto('/#screen=card&section=preferences', { waitUntil: 'domcontentloaded' });
  const dialog = await openProjects(page);
  fixture.holdRead(target.id);
  await dialog.getByTestId('artwork-row').locator('.artworks-pick').click();
  await fixture.delayedReadStarted;
  await dialog.getByRole('button', { name: 'Close Projects' }).click();
  await page.getByLabel('Project name').fill('Later local work');
  const late = page.waitForResponse(response => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/library/projects/' + target.id, { timeout: 7_000 });
  await page.evaluate(() => {
    let asked = false;
    const monitor = new MutationObserver(() => {
      if (document.body.innerText.includes('Replace current project?')) asked = true;
    });
    monitor.observe(document.body, { childList: true, subtree: true, characterData: true });
    (window as any).__discardAsked = () => { monitor.disconnect(); return asked; };
  });
  fixture.releaseRead();
  const response = await late;
  expect(response.ok()).toBe(true);
  expect((await response.json()).project.id).toBe(target.id);
  await page.waitForTimeout(1_500);
  const discard = page.getByRole('dialog', { name: 'Replace current project?' });
  await page.screenshot({ path: info.outputPath('cancel-avoids-discard.png') });
  expect(await page.evaluate(() => (window as any).__discardAsked())).toBe(false);
  await expect(discard).toBeHidden();
  await expect(page.getByLabel('Project name')).toHaveValue('Later local work', { timeout: 1500 });
  expect(target.revision).toBe(1);
  expect(target.document.name).toBe('Mandala');
});

test('New place never silently gives Mandala the Tree project when only Tree is saved', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  fixture.seed('Tree');
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const list = (await openProjects(page)).getByTestId('artworks-list');
  await list.getByRole('button', { name: 'New place' }).click();
  await list.getByLabel('Place name').fill('Art Studio');
  await list.getByLabel('Pieces, one name per line').fill('Tree\nMandala');
  await expect(list.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect(list.getByLabel('Project for Mandala', { exact: true })).toHaveValue('');
  await expect(list).toContainText('This does not copy a design from a card.');
  expect(fixture.artworks.size).toBe(0);
  expect(fixture.places.size).toBe(0);
});

test('New place shows each matching project and keeps explicit choices with each piece', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const tree = fixture.seed('Tree');
  const mandala = fixture.seed('Mandala');
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const list = (await openProjects(page)).getByTestId('artworks-list');
  await list.getByRole('button', { name: 'New place' }).click();
  await list.getByLabel('Place name').fill('Art Studio');
  const names = list.getByLabel('Pieces, one name per line');
  await names.fill('Tree\nMandala');
  await expect(list.getByLabel('Project for Tree', { exact: true })).toHaveValue(tree.id);
  await expect(list.getByLabel('Project for Mandala', { exact: true })).toHaveValue(mandala.id);
  await names.fill('Tree\nLotus');
  await expect(list.getByLabel('Project for Lotus')).toHaveValue('');
  await list.getByLabel('Project for Lotus').selectOption(mandala.id);
  await names.fill('Lotus\nTree');
  await list.getByRole('button', { name: 'Save', exact: true }).click();
  const rows = list.getByTestId('artwork-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Uses Mandala');
  expect([...fixture.artworks.values()].map(artwork => [artwork.name, artwork.projectId]))
    .toEqual([['Lotus', mandala.id], ['Tree', tree.id]]);
});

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

test('cards with the same account name and last four digits have distinct choices in a place', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const place = fixture.seedPlace('Art Studio');
  fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id });
  const first = 'lw-001000114f7c', second = 'lw-001000224f7c';
  fixture.seedAccountCard({ cardId: second, name: 'gallery', address: '192.168.18.88' });
  fixture.seedAccountCard({ cardId: first, name: 'Gallery', address: '192.168.18.87' });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const list = (await openProjects(page)).getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: 'Edit Lotus' }).click();
  const select = list.getByLabel('Card', { exact: true });
  for (const [label, id] of [['Oxygen · Gallery', first], ['Neon · gallery', second]]) {
    await expect(select.locator(`option[value="${id}"]`)).toHaveText(label);
    await select.selectOption({ label });
    await expect(select).toHaveValue(id);
  }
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

for (const interruption of ['failed refresh', 'late old list'] as const) {
  test('a confirmed replacement survives a ' + interruption + ' without offering the same card twice', async ({ page }, info) => {
    const fixture = new LibraryFixture('owner');
    const project = fixture.seed('Lotus piece');
    const place = fixture.seedPlace('Austin');
    const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id,
      publishedRevision: 1, installedRevision: 1, cardId: 'lw-0123456789ab' });
    const card = connectableCard();
    await fixture.install(page);
    await card.install(page);
    const before = page.waitForResponse(response => response.url().endsWith('/api/library/artworks') && response.request().method() === 'GET');
    await openCardHome(page, card);
    const oldList = await (await before).json();
    const dialog = await openProjects(page);
    const line = dialog.getByTestId('attach-card');
    await expect(line).toContainText(ATTACH_LINE, { timeout: 25_000 });
    const status = dialog.getByTestId('artwork-status');
    await expect(status).toHaveText('Online version 1 reported installed');
    await line.getByLabel('Artwork for the connected card').selectOption({ label: 'Austin: Lotus (replace its card)' });
    let release!: () => void;
    const hold = new Promise<void>(r => { release = r; });
    let held = false, failures = 0, updates = 0;
    page.on('request', request => {
      if (request.method() === 'PUT' && request.url().endsWith('/artworks/' + lotus.id)) updates++;
    });
    await page.route('**/api/library/artworks', async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (interruption === 'failed refresh' && lotus.cardId === NEW_CARD_ID) {
        failures++;
        return route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'The project library request could not be completed.' } } });
      }
      if (interruption === 'late old list' && !held && lotus.cardId !== NEW_CARD_ID) {
        held = true;
        await hold;
        return route.fulfill({ json: oldList });
      }
      return route.fallback();
    });
    try {
      if (interruption === 'late old list') {
        await dialog.getByRole('button', { name: 'Check for new versions' }).click();
        await expect.poll(() => held).toBe(true);
      }
      await line.getByRole('button', { name: 'Replace card' }).click();
      await expect.poll(() => lotus.cardId).toBe(NEW_CARD_ID);
      if (interruption === 'failed refresh') await expect.poll(() => failures).toBeGreaterThan(0);
      else {
        // Release the original read *after* the new card's seen report and
        // resulting refresh. Neither should hide a late stale assignment.
        await expect(status).toContainText('Online version 1 ready · Last online report');
      }
    } finally { release(); }
    await page.waitForTimeout(1_200);
    await page.screenshot({ path: info.outputPath('replacement-' + interruption.replaceAll(' ', '-') + '.png') });
    await expect.soft(line).toHaveCount(0, { timeout: 1_500 });
    await expect(status).toContainText('Online version 1 ready', { timeout: 1_500 });
    expect(lotus.installedRevision).toBeNull();
    expect(updates).toBe(1);
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toEqual([]);
  });
}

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
  await expect(found.nth(0).getByLabel(/^Piece name for /)).toHaveValue('Lotus');
  await expect(found.nth(1).getByLabel(/^Piece name for /)).toHaveValue('Piece 1');
  await expect(found.getByRole('checkbox')).toHaveCount(2);
  await expect(found.nth(0).getByRole('checkbox')).toBeChecked();
  await expect(found.nth(1).getByRole('checkbox')).toBeChecked();
  await expect(list).toContainText('1 card here is already a piece.');
  await expect(list.getByRole('button', { name: 'Make these pieces' })).toBeDisabled();
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|token|customer draft/i);

  await list.getByLabel('Place for these pieces').selectOption({ label: 'New place' });
  await list.getByLabel('New place name').fill('Austin');
  await expect(list.getByRole('button', { name: 'Make these pieces' })).toBeDisabled();
  await list.getByLabel('Project for the pieces').selectOption({ label: 'Lotus piece' });
  await found.nth(1).getByLabel(/^Piece name for /).fill('Tree');
  if (process.env.LW_SHOT_FIND) await page.screenshot({ path: process.env.LW_SHOT_FIND, scale: 'device' });
  await list.getByRole('button', { name: 'Make these pieces' }).click();

  await expect(list.getByTestId('found-card')).toHaveCount(0);
  await expect.poll(() => [...fixture.artworks.values()].filter((item: any) => item.placeId !== berlin.id).length).toBe(2);
  const made = [...fixture.artworks.values()].filter((item: any) => item.placeId !== berlin.id).sort((a: any, b: any) => a.position - b.position) as any[];
  expect(made.map(item => [item.name, item.position, item.cardId])).toEqual([['Lotus', 0, FOUND[0].id], ['Tree', 1, FOUND[1].id]]);
  expect(new Set(made.map(item => item.projectId)).size).toBe(1);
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
  await found.nth(0).getByRole('button', { name: /^Move / }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(list.getByText('Piece 3 of 3')).toBeAttached();
  await expect(found.nth(2).getByLabel(/^Piece name for /)).toHaveValue('Lotus');
  await expect(found.nth(0).getByLabel(/^Piece name for /)).toHaveValue('Piece 1');

  // Glow answers in one line and leaves the card as it was.
  await found.nth(0).getByRole('button', { name: /^Glow / }).click();
  await expect(list.getByTestId('found-glow-status')).toContainText(/[A-Z][a-z]+ (dipped and came back|did not answer|has its lights off)/, { timeout: 30000 });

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
  await expect(form.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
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
