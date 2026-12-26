// Pieces of a place as one wall: the lock in "All together", and the maker's
// full screen wall view (`wall=<place id>`). Contract: docs/place-set.md.
// Three square pieces of 400 lights, each on its own practice card.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture, portable } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 150000 });

const NAMES = ['Lotus', 'Tree', 'Rings'];
const LOOKS = [{ id: 'ember', label: 'Ember' }, { id: 'ocean', label: 'Ocean' }, { id: 'aurora', label: 'Aurora' }, { id: 'plasma', label: 'Plasma' }];

// A square traced by 400 lights, starting at its top left corner.
function squareProject(name: string) {
  const project = portable(name) as any;
  const side = 300;
  const pixels = Array.from({ length: 400 }, (_, index) => {
    const edge = Math.floor(index / 100); const along = ((index % 100) / 100) * side;
    return [{ x: along, y: 0 }, { x: side, y: along }, { x: side - along, y: side }, { x: 0, y: side - along }][edge];
  });
  project.layout.strips = [{ id: 'square', name: 'Square', pixels, pts: pixels, pixelCount: 400 }];
  return project;
}

async function wallFixture(page: Page, role: 'owner' | 'worker' | 'customer', { sharedClock = false } = {}) {
  const fixture = new LibraryFixture(role === 'customer' ? 'customer' : role, role === 'owner' ? undefined : 'person@example.test');
  if (role !== 'owner') fixture.addAccount('person', role, { displayName: 'Person', mustChangePassword: false });
  const place = fixture.seedPlace('Austin wall');
  const cards = NAMES.map((name, position) => {
    const cardId = `lw-0123456789b${position}`;
    const project = fixture.seed(name, { revisions: [squareProject(name)] });
    const artwork = fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, cardId, position, publishedRevision: 1, installedRevision: 1, cardHostname: `${cardId}.local`, cardAddress: `192.168.1.${30 + position}` });
    if (role === 'customer') fixture.grantArtworks('person', { artworkId: artwork.id });
    return createPracticeCard({
      ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: LOOKS, currentIndex: 0, currentId: LOOKS[0].id, sharedClock,
    } as any, { cardId }).card;
  });
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, [`lw-0123456789b${index}.local`, `192.168.1.${30 + index}`]);
  return { fixture, cards, place };
}

const controls = (card: any) => card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST');
const found = (page: Page) => expect(page.getByTestId('place-panel').locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
const order = (page: Page) => page.getByTestId('wall-card').locator('strong').allTextContents();

async function openPanel(page: Page) {
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'All together' }).click();
  await found(page);
  return page.getByTestId('place-panel');
}

async function openCustomerPanel(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  return page.getByTestId('place-panel');
}

async function openWall(page: Page, placeId: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#screen=layout&home=artworks&wall=${placeId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('wall-found')).toHaveText('3 of 3 found', { timeout: 30000 });
  return page.getByTestId('wall-view');
}

test('locked pieces play as one wall from a phone, and unlocked they have their own looks again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer', { sharedClock: true });
  const panel = await openCustomerPanel(page);
  await expect(panel.getByTestId('place-open-wall')).toHaveCount(0);
  const lock = panel.getByTestId('place-lock');
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await expect(lock).toHaveText('On their own');
  await expect(panel.getByTestId('place-wall-strip')).toBeVisible();
  await expect(panel.getByLabel('Look for Tree')).toBeVisible();

  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  await expect(lock).toHaveText('Together');
  await expect(panel.getByLabel(/^Look for (Lotus|Tree|Rings)$/)).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Ripple', exact: true })).toHaveCount(0);
  await expect(panel.getByTestId('place-look-all')).toHaveCount(0);
  await expect(panel.getByTestId('place-row')).toHaveText(['1 · LeftLotusEmber', '2 · MiddleTreeEmber', '3 · RightRingsEmber']);
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ember on every piece');
  for (const card of cards) expect(controls(card)).toHaveLength(0);

  // One press: the look goes to all three, then each clock, one step later from left to right.
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3. Playing left to right. A seamless picture across the pieces needs the next card update.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean', 'ocean']);
  const clocks = cards.map(card => (card.state as any).sharedClockMs);
  expect([clocks[0] - clocks[1], clocks[1] - clocks[2]]).toEqual([600, 600]);
  await expect(panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'true');

  await panel.getByLabel('Brightness for the whole wall').fill('40');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const card of cards) expect(controls(card).at(-1).body).toEqual({ brightness: 0.4 });

  // The lock is remembered in this browser, and letting go brings today's panel back.
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click();
  await found(page);
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  await lock.click();
  await expect(panel.getByLabel('Look for Tree')).toBeVisible();
  await expect(panel.getByTestId('place-look-all')).toBeVisible();
});

test('an owner opens the wall, says how it plays, and reorders the pieces', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { fixture, cards } = await wallFixture(page, 'owner', { sharedClock: true });
  const panel = await openPanel(page);
  await panel.getByTestId('place-open-wall').click();
  const wall = page.getByTestId('wall-view');
  await expect(page).toHaveURL(/wall=/);
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('wall-found')).toHaveText('3 of 3 found', { timeout: 30000 });
  await expect(wall.getByTestId('wall-card').first()).toContainText('400 lights · found');
  await expect(wall.getByTestId('wall-own')).toBeVisible();

  await wall.getByTestId('place-lock').click();
  await expect(wall.getByTestId('wall-way-one')).toHaveAttribute('aria-pressed', 'true');
  await wall.getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('wall-sentence')).toContainText('Playing left to right.');
  await wall.getByTestId('wall-way-same').click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('3 pieces are in step.');
  expect(new Set(cards.map(card => (card.state as any).sharedClockMs)).size).toBe(1);

  // Blink touches one piece only and puts its brightness back.
  const before = cards.map(card => controls(card).length);
  await wall.getByRole('button', { name: 'Blink Tree' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Tree dipped and came back.', { timeout: 15000 });
  expect(controls(cards[0])).toHaveLength(before[0]);
  expect(controls(cards[1]).length).toBeGreaterThan(before[1]);

  // Drag the first piece past the last one.
  const boxes = await wall.getByTestId('wall-piece').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  await page.mouse.move(boxes[0].x + boxes[0].width / 2, boxes[0].y + 40);
  await page.mouse.down();
  await page.mouse.move(boxes[2].x + boxes[2].width, boxes[0].y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(await order(page)).toEqual(['Tree', 'Rings', 'Lotus']);
  const saved = () => [...fixture.artworks.values()].sort((a, b) => a.position - b.position).map(artwork => artwork.name);
  expect(saved()).toEqual(['Tree', 'Rings', 'Lotus']);

  // The arrow keys do the same. A refused save leaves the order as it was, on screen and in the library.
  const lotus = [...fixture.artworks.values()].find(artwork => artwork.name === 'Lotus')!;
  let refuse = true;
  await page.route(`**/api/library/artworks/${lotus.id}`, route => (refuse && route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'The library is not available.' } }) }) : route.fallback()));
  await wall.getByTestId('wall-piece').nth(2).press('ArrowLeft');
  await expect(page.getByTestId('wall-sentence')).toContainText('The order was not saved, so it is as it was.');
  expect(await order(page)).toEqual(['Tree', 'Rings', 'Lotus']);
  expect(saved()).toEqual(['Tree', 'Rings', 'Lotus']);
  refuse = false;
  await wall.getByTestId('wall-piece').nth(2).press('ArrowLeft');
  await expect(page.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(saved()).toEqual(['Tree', 'Lotus', 'Rings']);

  // Close goes back to All together of the same place.
  await wall.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('place-panel')).toBeVisible();
  await expect(page).not.toHaveURL(/wall=/);
});

test('a worker sees the order but cannot change it, and cards of today are told apart honestly', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'worker');
  const wall = await openWall(page, place.id);
  await expect(wall.getByTestId('wall-piece').first()).not.toHaveAttribute('data-movable', 'true');
  await wall.getByTestId('place-lock').click();
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toContainText('Changed on 3 of 3. Not playing left to right yet.');
  for (const card of cards) expect(controls(card)).toHaveLength(1);
});

test('the wall address gives a customer nothing but their own list', async ({ page }) => {
  const { place } = await wallFixture(page, 'customer');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#screen=layout&home=artworks&wall=${place.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('wall-view')).toHaveCount(0);
});

test.describe('wall screenshots', () => {
  test.skip(!process.env.LW_SHOT, 'screenshots are made on request');
  test.use({ deviceScaleFactor: 2 });
  const dir = process.env.LW_SHOT_DIR || '/mnt/project-files/three-as-one-1226/';

  test('screenshot the wall', async ({ page }) => {
    const { place } = await wallFixture(page, 'owner', { sharedClock: true });
    const wall = await openWall(page, place.id);
    await wall.getByTestId('place-lock').click();
    await wall.getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('wall-sentence')).toContainText('Playing left to right.');
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${dir}built-wall.png` });
  });

  test('screenshot the phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await wallFixture(page, 'customer', { sharedClock: true });
    const panel = await openCustomerPanel(page);
    await panel.getByLabel('Look for Tree').selectOption({ label: 'Ocean' });
    await panel.getByLabel('Look for Rings').selectOption({ label: 'Aurora' });
    await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Rings.');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-phone-unlocked.png` });
    await panel.getByTestId('place-lock').click();
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ember' }).click();
    await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-phone-locked.png` });
  });
});
