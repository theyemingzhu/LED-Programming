// One piece from the bench to its owner: build it, test it, hand it over.
import { expect, test } from './studioTest';
import type { Page } from '@playwright/test';

import { openCardHome } from './harness/cardHomeSetup';
import { cardState } from './harness/cardStates';
import { LibraryFixture } from './harness/libraryFixture';
import { useOwnerLayout } from './harness/ownerLayout';
import { createPracticeCard } from './harness/practiceTiming';

const CARD = 'lw-b0fe81f61b44';
const SHOTS = process.env.LW_PIECE_SHOTS;
if (SHOTS) test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

// Rings of lights, wired to one output each, as a cut-wood piece carries them.
function rings(name: string, sizes: Array<[number, number]>) {
  const strips = sizes.map(([count, radius], ring) => ({
    id: `ring-${ring}`, name: `Ring ${ring + 1}`, pixelCount: count,
    pixels: Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2;
      const petal = 1 + 0.12 * Math.cos(angle * 8) * (ring % 2 ? 1 : -1);
      return { x: 200 + Math.cos(angle) * radius * petal, y: 200 + Math.sin(angle) * radius * petal };
    }),
  }));
  return {
    version: 3, id: `lwproj-${name.toLowerCase().replace(/\W/g, '')}`, name,
    layout: {
      strips, starterPending: false, viewBox: '0 0 400 400',
      wiring: {
        runs: strips.map(strip => ({ id: `run-${strip.id}`, source: { stripId: strip.id } })),
        outputs: [{ id: 'out1', pin: 18, runIds: strips.map(strip => `run-${strip.id}`) }],
      },
    },
    pattern: { activePatternId: 'aurora', masterBrightness: 1 }, show: {}, live: {}, devices: {},
  } as any;
}

function bench() {
  const fixture = new LibraryFixture('owner');
  const place = fixture.seedPlace('Workshop');
  const project = fixture.seed('Low Sun', { revisions: [rings('Low Sun', [[64, 170], [48, 115], [28, 60]])] });
  const lowSun = fixture.seedArtwork({ name: 'Low Sun', placeId: place.id, projectId: project.id, cardId: CARD, publishedRevision: 1, installedRevision: 1, position: 0 });
  return { fixture, place, project, lowSun };
}

const openPiece = (page: Page, id: string) => page.goto(`/#screen=layout&home=artworks&of=${id}`, { waitUntil: 'domcontentloaded' });
const check = (page: Page, id: string) => page.getByTestId(`piece-check-${id}`);

test('the pieces list shows how far each piece is, and opens its page', async ({ page }) => {
  const { fixture, place, lowSun } = bench();
  const others = [
    ['Tide', [[72, 175], [40, 90]], 'AR-7K2M9QXP'], ['Night Garden', [[36, 150], [60, 120], [20, 40]], null],
  ] as const;
  others.forEach(([name, sizes, plate], index) => {
    const project = fixture.seed(name, { revisions: [rings(name, sizes as any)] });
    fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, registryCode: plate, position: index + 1, ...(plate ? { cardId: 'lw-aaaaaaaaaaaa', installedRevision: 1 } : {}) });
  });
  const tide = [...fixture.artworks.values()].find(item => item.name === 'Tide')!;
  fixture.claimedPlates = ['AR-7K2M9QXP'];
  fixture.checkResults[tide.id] = {
    strips: { done: true, detail: { leds: 112, strips: 2 }, updatedAt: '2026-12-20T14:10:00.000Z' },
    overnight: { done: true, detail: { phase: 'passed', cardId: 'lw-aaaaaaaaaaaa', ranMs: 34800000 }, updatedAt: '2026-12-21T08:00:00.000Z' },
    card: { done: true, detail: { name: 'Tide', plate: 'AR-7K2M9QXP' }, updatedAt: '2026-12-21T08:00:00.000Z' },
  };
  await fixture.install(page);
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });

  const row = page.getByTestId('artwork-row').filter({ hasText: 'Low Sun' });
  await expect(row.getByTestId('piece-bar')).toContainText('Next:');
  const tideBar = page.getByTestId('artwork-row').filter({ hasText: 'Tide' }).getByTestId('piece-bar');
  await expect(tideBar.locator('[data-state="done"]')).toHaveText([/Test/, /Hand over/]);
  await shot(page, 'pieces');
  await row.getByTestId('piece-bar').click();
  await expect(page.getByTestId('piece-page')).toBeVisible();
  expect(page.url()).toContain(`of=${lowSun.id}`);
  await page.getByRole('button', { name: 'All pieces' }).click();
  await expect(page.getByTestId('artwork-row')).toHaveCount(3);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Low Sun' }).click();
  await expect(page.getByLabel('Artwork name')).toHaveValue('Low Sun');
  // The form opens inside its own card, under the name.
  const card = (await row.boundingBox())!;
  const field = (await page.getByLabel('Artwork name').boundingBox())!;
  expect(field.x + field.width).toBeLessThanOrEqual(card.x + card.width);
  await shot(page, 'pieces-edit');
});

test('a look, a check of your own, a plate and a printed card are kept with the piece', async ({ page }) => {
  const { fixture, lowSun } = bench();
  fixture.registryPlates = [{ code: 'AR-3HJ4N5RT', title: 'Low Sun', edition: 'Unique' }];
  await page.addInitScript(() => { window.print = () => {}; });
  await fixture.install(page);
  await openPiece(page, lowSun.id);

  await expect(check(page, 'lights')).toContainText('140 lights on 3 strips');
  await expect(check(page, 'looks')).toHaveAttribute('data-done', 'true');
  await check(page, 'strips').getByRole('button', { name: 'It is right' }).click();
  await expect(check(page, 'strips')).toHaveAttribute('data-done', 'true');
  expect(fixture.checkResults[lowSun.id].strips.detail).toEqual({ leds: 140, strips: 3 });

  await page.getByRole('textbox', { name: 'A check of your own' }).fill('Oil the wood');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await check(page, 'own').getByRole('button', { name: 'Mark as done' }).click();
  await expect(check(page, 'own')).toHaveAttribute('data-done', 'true');

  await expect(check(page, 'owner')).toContainText('Needs the plate number first');
  await check(page, 'plate').getByRole('button', { name: 'Choose' }).click();
  await page.getByRole('combobox', { name: 'Plate code' }).fill('AR-3HJ4N5RT');
  await check(page, 'plate').getByRole('button', { name: 'Save' }).click();
  await expect(check(page, 'plate')).toHaveAttribute('data-done', 'true');
  await expect(check(page, 'owner').getByRole('link', { name: 'Invite' })).toBeVisible();

  await check(page, 'card').getByRole('button', { name: 'Print' }).click();
  const card = page.getByTestId('handoff-card');
  await expect(card.getByTestId('handoff-plate')).toHaveText('Plate AR-3HJ4N5RT');
  await shot(page, 'printed-card');
  await card.getByRole('button', { name: 'Print' }).click();
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(check(page, 'card')).toHaveAttribute('data-done', 'true');
  expect(await page.getByTestId('piece-page').innerText()).not.toMatch(/—|keeper|grant/);
  await shot(page, 'piece-page');

  // It is all still there after a reload.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(check(page, 'own')).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('piece-next')).toHaveText('Next: connect its card once');
});

test('a new piece like this copies the project and starts its own checks', async ({ page }) => {
  const { fixture, lowSun, project } = bench();
  fixture.checkResults[lowSun.id] = { strips: { done: true, detail: { leds: 140, strips: 3 }, updatedAt: '2026-12-20T14:10:00.000Z' } };
  await fixture.install(page);
  await openPiece(page, lowSun.id);
  await page.getByRole('button', { name: 'New piece like this' }).click();
  await page.getByLabel('Name of the new piece').fill('High Sun');
  await page.getByRole('button', { name: 'Make it' }).click();
  await expect(page.getByRole('heading', { name: 'High Sun', exact: true })).toBeVisible();
  const made = [...fixture.artworks.values()].find(item => item.name === 'High Sun')!;
  expect(made.projectId).not.toBe(project.id);
  expect([made.cardId, made.registryCode]).toEqual([null, null]);
  await expect(check(page, 'lights')).toHaveAttribute('data-done', 'true');
  await expect(check(page, 'strips')).not.toHaveAttribute('data-done', 'true');
  await expect(check(page, 'overnight')).toContainText('Needs a card first');
});

test('the overnight test follows the card from the pulled plug to the morning, and says why it failed', async ({ page }) => {
  const { fixture, lowSun } = bench();
  const card = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true } as any, { timing: 'fast', cardId: CARD }).card;
  const state = card.state as any;
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  await expect.poll(() => card.requests.some(request => request.path === '/api/status')).toBe(true);
  await page.evaluate(id => { window.location.hash = `#screen=card&home=artworks&of=${id}`; }, lowSun.id);
  const row = check(page, 'overnight');
  const boot = (id: string, resetReason: number, uptimeMs: number) => { state.bootId = id; state.resetReason = resetReason; state.bootedAt = Date.now() - uptimeMs; };

  await row.getByRole('button', { name: 'Start tonight' }).click({ timeout: 60_000 });
  await expect(row).toContainText('Pull the plug. Count to ten. Plug it back in.');
  await expect(check(page, 'update')).toContainText('Card build');
  await shot(page, 'overnight-1-tonight');

  boot('boot-night', 1, 20_000);
  await expect(row).toContainText('It came back by itself. Leave it on.', { timeout: 60_000 });
  await shot(page, 'overnight-2-running');

  boot('boot-night', 1, 9 * 3600_000 + 40 * 60_000);
  await row.getByRole('button', { name: 'Look now' }).click();
  await expect(row).toContainText('On for 9 h 40 min without a restart', { timeout: 60_000 });
  await expect(row).toHaveAttribute('data-done', 'true');
  await shot(page, 'overnight-3-passed');

  await row.getByRole('button', { name: 'Test again' }).click();
  await expect(row).toContainText('Pull the plug.');
  boot('boot-night-2', 1, 20_000);
  await expect(row).toContainText('Leave it on.', { timeout: 60_000 });
  state.lastCrash = { sequence: 1, resetReason: 9, reason: 'brownout', phase: 'idle', task: '', uptimeMs: 1000, freeHeap: 1, minFreeHeap: 1, pc: '0x00000000', backtrace: [] };
  boot('boot-dip', 9, 5 * 3600_000);
  await row.getByRole('button', { name: 'Look now' }).click();
  await expect(row).toContainText('because the power dipped', { timeout: 60_000 });
  await expect(row).toContainText('Try a stronger supply');
  await shot(page, 'overnight-4-failed');
  // The test only ever reads the card.
  expect(card.requests.filter(request => request.method === 'POST' && request.path !== '/api/owner/capability')).toEqual([]);
});

test('a customer never sees the checks', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const place = fixture.seedPlace('Austin');
  const piece = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: fixture.seed('Lotus').id });
  fixture.grantArtworks('client', { placeId: place.id });
  const asked: string[] = [];
  page.on('request', request => { if (request.url().includes('piece-checks')) asked.push(request.url()); });
  await fixture.install(page);
  await openPiece(page, piece.id);
  await expect(page.getByText('Lotus').first()).toBeVisible();
  await expect(page.getByTestId('piece-page')).toHaveCount(0);
  expect(asked).toEqual([]);
});
