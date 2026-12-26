// Pieces of a place as one wall: the row of buttons (All, 1, 2, 3) in "All
// together", and the maker's full screen wall view (`wall=<place id>`).
// Contract: docs/place-set.md. Three square pieces of 400 lights, and a tree
// with a round mandala, each piece on its own practice card.
import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture, portable } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { mandalaProject, treeProject } from './harness/wallShapes.js';

test.describe.configure({ timeout: 150000 });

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

const SQUARES = ['Lotus', 'Tree', 'Rings'].map(name => ({ name, project: squareProject(name) }));
// One hex digit, so a wall may have up to 16 cards.
const cardIdAt = (position: number) => `lw-0123456789b${position.toString(16)}`;
const NAMES = ['Lotus', 'Tree', 'Mandala', 'Rings', 'Fern', 'Moon', 'River', 'Star', 'Shell', 'Leaf', 'Wave', 'Dune'];
const squares = (count: number) => NAMES.slice(0, count).map(name => ({ name, project: squareProject(name) }));
const TREE_AND_MANDALA = [{ name: 'Tree', project: treeProject() }, { name: 'Mandala', project: mandalaProject() }];

async function wallFixture(page: Page, role: 'owner' | 'worker' | 'customer', { sharedClock = false, wallPicture = [] as boolean[], made = SQUARES as { name: string; project: any }[] } = {}) {
  const fixture = new LibraryFixture(role === 'customer' ? 'customer' : role, role === 'owner' ? undefined : 'person@example.test');
  if (role !== 'owner') fixture.addAccount('person', role, { displayName: 'Person', mustChangePassword: false });
  const place = fixture.seedPlace('Austin wall');
  const cards = made.map(({ name, project: drawing }, position) => {
    const cardId = cardIdAt(position);
    const project = fixture.seed(name, { revisions: [drawing] });
    const artwork = fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, cardId, position, publishedRevision: 1, installedRevision: 1, cardHostname: `${cardId}.local`, cardAddress: `192.168.1.${30 + position}` });
    if (role === 'customer') fixture.grantArtworks('person', { artworkId: artwork.id });
    return createPracticeCard({
      ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: LOOKS, currentIndex: 0, currentId: LOOKS[0].id, sharedClock, wallPicture: wallPicture[position] === true,
    } as any, { cardId }).card;
  });
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, [`${cardIdAt(index)}.local`, `192.168.1.${30 + index}`]);
  return { fixture, cards, place };
}

const controls = (card: any) => card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST');
const found = (page: Page) => expect(page.getByTestId('place-panel').getByTestId('place-chooser')).toBeVisible({ timeout: 30000 });
const choice = (view: Locator, name: string) => view.getByTestId('place-chooser').getByRole('radio', { name, exact: true });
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

async function openWall(page: Page, placeId: string, count = 3) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#screen=layout&home=artworks&wall=${placeId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('wall-found')).toHaveText(`${count} of ${count} found`, { timeout: 30000 });
  return page.getByTestId('wall-view');
}

test('from a phone: All plays every piece, a number plays that piece alone, and the choice is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer', { sharedClock: true });
  const panel = await openCustomerPanel(page);
  const sentence = page.getByTestId('place-sentence');
  await expect(panel.getByTestId('place-open-wall')).toHaveCount(0);
  await expect(panel.getByTestId('place-wall-strip')).toBeVisible();
  await expect(panel.getByRole('radio')).toHaveCount(4);
  await expect(choice(panel, 'All')).toHaveAttribute('aria-checked', 'true');
  await expect(choice(panel, '1, Left, Lotus')).toHaveAttribute('title', 'Lotus');
  await expect(choice(panel, '3, Right, Rings')).toHaveAttribute('aria-checked', 'false');
  await expect(panel.getByTestId('place-row')).toHaveCount(3);
  await expect(panel.getByTestId('place-row').first()).toContainText('1 · Left');
  // Four buttons, one row, inside the screen.
  const boxes = await panel.getByRole('radio').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  expect(new Set(boxes.map(box => box.y)).size).toBe(1);
  expect(boxes[3].x + boxes[3].width).toBeLessThanOrEqual(390);
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
  // Opening and choosing send nothing.
  for (const card of cards) expect(controls(card)).toHaveLength(0);

  // All: one press reaches every piece, and the look passes from left to right.
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(sentence).toHaveText('Changed on 3 of 3. Playing left to right. One picture across the pieces needs a card update.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean', 'ocean']);
  const clocks = cards.map(card => (card.state as any).sharedClockMs);
  expect([clocks[0] - clocks[1], clocks[1] - clocks[2]]).toEqual([600, 600]);
  await expect(panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on every piece');
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(sentence).toHaveText('Changed on 3 of 3.');
  for (const card of cards) expect(controls(card).at(-1).body).toEqual({ brightness: 0.4 });

  // Piece 2 alone: its look, its brightness, play and off, and not one word to the others.
  const before = cards.map(card => controls(card).length);
  await choice(panel, '2, Middle, Tree').click();
  await expect(choice(panel, '2, Middle, Tree')).toHaveAttribute('aria-checked', 'true');
  await expect(sentence).toHaveCount(0);
  await expect(panel.getByTestId('place-row')).toHaveCount(0);
  await expect(panel.getByTestId('place-more')).toHaveCount(0);
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree');
  await expect(panel.getByLabel('Brightness of Tree')).toHaveValue('40');
  expect(cards.map(card => controls(card).length)).toEqual(before);
  const strip = panel.getByTestId('place-wall-strip').locator('[data-chosen]');
  expect(await strip.evaluateAll(items => items.map(item => (item as HTMLElement).dataset.chosen))).toEqual(['no', 'yes', 'no']);

  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Plasma' }).click();
  await expect(sentence).toHaveText('Changed on Tree.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'plasma', 'ocean']);
  await panel.getByLabel('Brightness of Tree').fill('25');
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ brightness: 0.25 });
  await panel.getByRole('button', { name: /^(Play|Pause) Tree$/ }).click();
  await expect.poll(() => Object.keys(controls(cards[1]).at(-1).body)).toEqual(['playlist']);
  await panel.getByRole('button', { name: 'Turn off' }).click();
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ blackout: true });
  await panel.getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ blackout: false });
  expect(controls(cards[0])).toHaveLength(before[0]);
  expect(controls(cards[2])).toHaveLength(before[2]);

  // The slider follows the choice; a press on the drawing chooses too, and so do the arrow keys.
  await panel.getByTestId('place-wall-strip').locator('.wall-piece').nth(2).click();
  await expect(choice(panel, '3, Right, Rings')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByLabel('Brightness of Rings')).toHaveValue('40');
  await choice(panel, '3, Right, Rings').press('ArrowRight');
  await expect(choice(panel, 'All')).toBeFocused();
  await expect(choice(panel, 'All')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByTestId('place-playing')).toContainText('different looks');
  await choice(panel, 'All').press('ArrowLeft');
  await choice(panel, '3, Right, Rings').press('ArrowLeft');
  await expect(choice(panel, '2, Middle, Tree')).toBeFocused();

  // The page is read again: piece 2 is still the one.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  await expect(choice(panel, '2, Middle, Tree')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByLabel('Brightness of Tree')).toHaveValue('25');
});

test('on a small phone the open fold scrolls and squeezes nothing flat', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await wallFixture(page, 'customer', { sharedClock: true });
  const panel = await openCustomerPanel(page);
  await panel.getByTestId('place-more').locator('summary').click();
  await expect(panel.getByLabel('Look for Lotus')).toBeVisible();
  const height = async (id: string) => (await panel.getByTestId(id).boundingBox())!.height;
  expect(await height('place-chooser')).toBeGreaterThanOrEqual(44);
  expect(await height('place-wall-strip')).toBeGreaterThanOrEqual(80);
  expect(await height('wall-looks')).toBeGreaterThanOrEqual(48);
});

test('a chosen piece that is not there says so, and the others are not touched', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer');
  await cards[1].goOffline();
  const panel = await openCustomerPanel(page);
  await choice(panel, '2, Middle, Tree').click();
  await expect(panel.getByTestId('place-row')).toHaveText(/Open Tree.*not found on this network/);
  await expect(panel.getByTestId('place-controls')).toHaveCount(0);
  await choice(panel, '1, Left, Lotus').click();
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Lotus.');
  // The slider came and went with the choice, and still sends once.
  await panel.getByLabel('Brightness of Lotus').fill('30');
  await expect.poll(() => controls(cards[0]).slice(1).map((request: any) => request.body)).toEqual([{ brightness: 0.3 }]);
  await choice(panel, 'All').click();
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 2 of 3. Tree was not found on this network.');
  expect(controls(cards[1])).toHaveLength(0);
});

test('two pieces of any shape hang as one wall: a tree and a mandala, true to size, one picture across both', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { sharedClock: true, made: TREE_AND_MANDALA });
  const wall = await openWall(page, place.id, 2);
  await expect(wall.getByTestId('wall-card').nth(0)).toContainText('1 · Left');
  await expect(wall.getByTestId('wall-card').nth(0)).toContainText('554 lights · found');
  await expect(wall.getByTestId('wall-card').nth(1)).toContainText('2 · Right');
  await expect(wall.getByTestId('wall-card').nth(1)).toContainText('300 lights · found');
  const [tree, mandala] = await wall.getByTestId('wall-piece').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  // 900 x 1200 mm beside 600 x 600 mm, level with each other.
  expect(tree.width / mandala.width).toBeCloseTo(1.5, 1);
  expect(tree.height / mandala.height).toBeCloseTo(2, 1);
  expect(tree.y + tree.height / 2).toBeCloseTo(mandala.y + mandala.height / 2, 0);
  expect(tree.x + tree.width).toBeLessThan(mandala.x);

  await wall.getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on 2 of 2. Playing left to right. One picture across the pieces needs a card update.');
  expect(cards.map(card => card.state.currentId)).toEqual(['aurora', 'aurora']);
  // Both pieces are drawn lit.
  const lit = await wall.getByTestId('wall-piece').locator('canvas').evaluateAll(items => items.map(item => {
    const canvas = item as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return data.some((value, index) => index % 4 !== 3 && value > 100);
  }));
  expect(lit).toEqual([true, true]);

  await choice(wall, '2, Right, Mandala').click();
  await wall.getByRole('button', { name: 'Ember' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => card.state.currentId)).toEqual(['aurora', 'ember']);
});

test('cards that can show their part of one picture are told where they hang, once, and come off the wall again', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { sharedClock: true, wallPicture: [true, true, true] });
  const wall = await openWall(page, place.id);
  const said = page.getByTestId('wall-sentence');
  const walls = () => cards.map(card => controls(card).filter((request: any) => 'wall' in request.body).map((request: any) => request.body.wall));
  for (const card of cards) expect(controls(card)).toHaveLength(0);

  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(said).toHaveText('Changed on 3 of 3. Playing one picture across the 3 pieces.');
  // Three squares of 300 with 60 between them: 1020 across. One time on every card.
  const places = walls().map(list => list[0]);
  expect(walls().map(list => list.length)).toEqual([1, 1, 1]);
  places.forEach((at, index) => {
    expect(at.x).toBeCloseTo((index * 360) / 1020, 5);
    expect([at.y, at.s, at.w, at.h].map(value => Math.round(value * 1000))).toEqual([0, 294, 1000, 294]);
  });
  expect(new Set(cards.map(card => (card.state as any).sharedClockMs)).size).toBe(1);
  // The look goes first, then the wall, then the time.
  expect(controls(cards[0]).map((request: any) => Object.keys(request.body)[0])).toEqual(['patternId', 'wall', 'clockMs']);

  // Another look: they already hang there. After a fresh look at the cards too.
  await wall.getByRole('button', { name: 'Aurora' }).click();
  await expect(said).toHaveText('Changed on 3 of 3. Playing one picture across the 3 pieces.');
  await wall.getByRole('button', { name: 'Look again' }).click();
  await expect(page.getByTestId('wall-found')).toHaveText('3 of 3 found', { timeout: 30000 });
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(said).toHaveText('Changed on 3 of 3. Playing one picture across the 3 pieces.');
  expect(walls().map(list => list.length)).toEqual([1, 1, 1]);

  // One piece alone takes only that piece off, before its look.
  await choice(wall, '2, Middle, Tree').click();
  await wall.getByRole('button', { name: 'Plasma' }).click();
  await expect(said).toHaveText('Changed on Tree.');
  expect(walls().map(list => list.at(-1) === null)).toEqual([false, true, false]);
  expect(controls(cards[1]).slice(-2).map((request: any) => Object.keys(request.body)[0])).toEqual(['wall', 'patternId']);

  // Same look on each: nobody keeps a part.
  await choice(wall, 'All').click();
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(said).toHaveText('Changed on 3 of 3. Playing one picture across the 3 pieces.');
  expect(cards.map(card => Boolean((card.state as any).wall))).toEqual([true, true, true]);
  await wall.getByTestId('wall-way-same').click();
  await expect(said).toHaveText('3 pieces are in step.');
  expect(cards.map(card => (card.state as any).wall)).toEqual([null, null, null]);
});

test('one card that cannot join keeps the look passing from left to right, and is named', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { sharedClock: true, wallPicture: [true, true, false] });
  const wall = await openWall(page, place.id);
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on 3 of 3. Playing left to right. One picture across the pieces needs a card update on Rings.');
  const clocks = cards.map(card => (card.state as any).sharedClockMs);
  expect([clocks[0] - clocks[1], clocks[1] - clocks[2]]).toEqual([600, 600]);
  for (const card of cards) expect(controls(card).some((request: any) => 'wall' in request.body)).toBe(false);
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

  // A press on a piece chooses it and moves nothing; All brings the ways of playing back.
  await wall.getByTestId('wall-piece').nth(1).click();
  await expect(choice(wall, '2, Middle, Tree')).toHaveAttribute('aria-checked', 'true');
  await expect(wall.getByTestId('wall-own')).toHaveText('Only Tree is chosen. Choose All to play the pieces together.');
  expect(await order(page)).toEqual(['Lotus', 'Tree', 'Rings']);
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on Tree.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 1, 0]);
  await wall.getByTestId('wall-piece').nth(2).press('Enter');
  await expect(choice(wall, '3, Right, Rings')).toHaveAttribute('aria-checked', 'true');
  await choice(wall, 'All').click();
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
  await wall.getByTestId('wall-piece').first().click();
  await expect(choice(wall, '1, Left, Lotus')).toHaveAttribute('aria-checked', 'true');
  await choice(wall, 'All').click();
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on 3 of 3. Not playing left to right yet. Lotus, Tree and Rings need a card update first.');
  for (const card of cards) expect(controls(card)).toHaveLength(1);
});

test('the wall address gives a customer nothing but their own list', async ({ page }) => {
  const { place } = await wallFixture(page, 'customer');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#screen=layout&home=artworks&wall=${place.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('wall-view')).toHaveCount(0);
});

const linkCards = (panel: Locator) => panel.getByTestId('link-card').locator('strong');
const plays = (panel: Locator, name: string) => panel.getByRole('switch', { name: `${name} plays with the others` });
const idsOf = (fixture: LibraryFixture, names: string[]) => names.map(name => [...fixture.artworks.values()].find(artwork => artwork.name === name)!.id);
async function openLinking(panel: Locator) {
  await panel.getByRole('button', { name: 'Linked pieces', exact: true }).click();
  await expect(panel.getByTestId('link-step')).toBeVisible();
}

test('a customer links two of three pieces: All reaches those two, and the third keeps its own controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, cards } = await wallFixture(page, 'customer', { sharedClock: true });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-linked')).toHaveText('3 pieces play together', { timeout: 60000 });
  const panel = await openCustomerPanel(page);
  await openLinking(panel);
  await expect(panel.getByTestId('link-card')).toHaveCount(3);
  await expect(panel.getByTestId('link-card').nth(1)).toContainText('2 · Middle · found');

  // Blink shows which piece on the wall it is: that one dips, the others are told nothing.
  await panel.getByRole('button', { name: 'Blink Tree' }).click();
  await expect(panel.getByTestId('link-sentence')).toHaveText('Tree dipped and came back.', { timeout: 15000 });
  expect(cards.map(card => controls(card).length > 0)).toEqual([false, true, false]);

  await plays(panel, 'Tree').click();
  await expect(panel.getByTestId('link-card').nth(1)).toContainText('On its own · found');
  await expect(panel.getByTestId('link-card').nth(2)).toContainText('2 · Right');
  expect(fixture.linkSaves).toEqual([]);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-step')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Linked pieces', exact: true })).toBeFocused();
  expect(fixture.linkSaves).toEqual([idsOf(fixture, ['Lotus', 'Rings'])]);

  await expect(panel.getByRole('radio')).toHaveCount(3);
  await expect(choice(panel, '2, Right, Rings')).toBeVisible();
  await expect(panel.getByTestId('place-wall-strip').locator('.wall-piece')).toHaveCount(2);
  const treeSaw = controls(cards[1]).length;
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 2 of 2. Playing left to right.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ember', 'ocean']);
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 2 of 2.');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on the linked pieces');
  await panel.getByRole('button', { name: 'All off' }).click();
  await expect(panel.getByRole('button', { name: 'All on' })).toBeVisible();
  expect(controls(cards[1])).toHaveLength(treeSaw);

  // The third piece, on its own: its look, its brightness, off, and not one word to the two.
  const own = panel.getByTestId('own-piece');
  await expect(own).toHaveCount(1);
  const before = [0, 2].map(index => controls(cards[index]).length);
  await own.getByLabel('Look for Tree').selectOption({ label: 'Plasma' });
  await expect.poll(() => cards[1].state.currentId).toBe('plasma');
  await expect(own.getByLabel('Brightness of Tree')).toBeEnabled();
  await own.getByLabel('Brightness of Tree').fill('25');
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ brightness: 0.25 });
  await expect(own.getByLabel('Brightness of Tree')).toHaveValue('25');
  await own.getByRole('button', { name: 'Turn off Tree' }).click();
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ blackout: true });
  expect([0, 2].map(index => controls(cards[index]).length)).toEqual(before);

  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('your-pieces-linked')).toHaveText('2 pieces play together');
});

test('unlinking a piece takes it off the wall, and the other two are fitted again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer', { sharedClock: true, wallPicture: [true, true, true] });
  const panel = await openCustomerPanel(page);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3. Playing one picture across the 3 pieces.');
  await openLinking(panel);
  await plays(panel, 'Tree').click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-step')).toHaveCount(0);
  await expect.poll(() => (cards[1].state as any).wall).toBe(null);
  // Two squares of 300 with 60 between them: the right one starts at 360 of 660.
  await expect.poll(() => (cards[2].state as any).wall?.x).toBeCloseTo(360 / 660, 5);
  expect((cards[0].state as any).wall).toMatchObject({ x: 0, w: 1 });
  await expect(page.getByTestId('place-sentence')).toHaveText('Playing one picture across the 2 pieces.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean', 'ocean']);
});

test('the order of the linked pieces is dragged or moved with the arrow keys, and is there after a reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture } = await wallFixture(page, 'customer', { sharedClock: true });
  let panel = await openCustomerPanel(page);
  await openLinking(panel);
  const box = async (index: number) => (await panel.getByTestId('link-card').nth(index).boundingBox())!;
  const [first, last] = [await box(0), await box(2)];
  await page.mouse.move(first.x + 20, first.y + 20);
  await page.mouse.down();
  await page.mouse.move(first.x + 20, last.y + last.height, { steps: 6 });
  await page.mouse.up();
  await expect(linkCards(panel)).toHaveText(['Tree', 'Rings', 'Lotus']);
  // The handle keeps the focus, so a second press moves the same piece again.
  const handle = panel.getByRole('button', { name: /^Move Lotus/ });
  await handle.press('ArrowLeft');
  await expect(linkCards(panel)).toHaveText(['Tree', 'Lotus', 'Rings']);
  await expect(handle).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(linkCards(panel)).toHaveText(['Tree', 'Lotus', 'Rings']);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(choice(panel, '1, Left, Tree')).toBeVisible();
  expect(fixture.linkSaves).toEqual([idsOf(fixture, ['Tree', 'Lotus', 'Rings'])]);
  // The place itself is the maker's: where the pieces hang there did not move.
  expect([...fixture.artworks.values()].map(artwork => artwork.position)).toEqual([0, 1, 2]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  panel = page.getByTestId('place-panel');
  await expect(choice(panel, '1, Left, Tree')).toBeVisible();
  await expect(choice(panel, '2, Middle, Lotus')).toBeVisible();
  // Done with nothing changed saves nothing.
  await openLinking(panel);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-step')).toHaveCount(0);
  expect(fixture.linkSaves).toHaveLength(1);
});

test('with nothing linked each piece has its own controls, and a save that fails changes nothing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { fixture, cards } = await wallFixture(page, 'customer');
  const panel = await openCustomerPanel(page);
  await openLinking(panel);
  for (const name of ['Lotus', 'Tree', 'Rings']) await plays(panel, name).click();
  // Everything fits the small screen, and a thumb can press it.
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  for (const name of ['Blink Tree', 'Done', 'Cancel']) expect((await panel.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);

  let refuse = true;
  await page.route('**/api/library/places/*/link', route => (refuse && route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'The library is not available.' } }) }) : route.fallback()));
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-sentence')).toHaveText('Not saved, so the pieces are linked as they were. The library is not available.');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(4);
  refuse = false;

  await openLinking(panel);
  for (const name of ['Lotus', 'Tree', 'Rings']) await plays(panel, name).click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('place-not-linked')).toHaveText('Link pieces to play them together.');
  await expect(panel.getByTestId('place-chooser')).toHaveCount(0);
  await expect(panel.getByTestId('place-wall-strip')).toHaveCount(0);
  await expect(panel.getByTestId('own-piece')).toHaveCount(3);
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  await panel.getByLabel('Look for Rings').selectOption({ label: 'Aurora' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Rings.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1]);
  expect(fixture.linkSaves).toEqual([[]]);
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('your-pieces-linked')).toHaveCount(0);

  // And back again.
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click();
  await openLinking(panel);
  for (const name of ['Rings', 'Lotus']) await plays(panel, name).click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(3);
});

test('someone who sees only some of the linked pieces sees those, and is not offered a change', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, place } = await wallFixture(page, 'customer');
  fixture.placeLinks.set(place.id, idsOf(fixture, ['Rings', 'Tree', 'Lotus']));
  const lotus = idsOf(fixture, ['Lotus'])[0];
  fixture.artworkGrants = fixture.artworkGrants.filter(grant => grant.artworkId !== lotus);
  const panel = await openCustomerPanel(page);
  await expect(panel.getByRole('radio')).toHaveCount(3);
  await expect(choice(panel, '1, Left, Rings')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Linked pieces', exact: true })).toHaveCount(0);
  await expect(panel).not.toContainText('Lotus');
});

test('the wall view shows the linked pieces, and an owner who moves one keeps the list and the place in one order', async ({ page }) => {
  const { fixture, place } = await wallFixture(page, 'owner', { sharedClock: true });
  fixture.placeLinks.set(place.id, idsOf(fixture, ['Rings', 'Lotus']));
  const wall = await openWall(page, place.id, 2);
  expect(await order(page)).toEqual(['Rings', 'Lotus']);
  await wall.getByTestId('wall-piece').nth(0).press('ArrowRight');
  await expect(page.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(await order(page)).toEqual(['Lotus', 'Rings']);
  expect(fixture.placeLinks.get(place.id)).toEqual(idsOf(fixture, ['Lotus', 'Rings']));
  await wall.getByTestId('wall-piece').nth(0).press('ArrowRight');
  await expect.poll(() => fixture.placeLinks.get(place.id)).toEqual(idsOf(fixture, ['Rings', 'Lotus']));
  const hung = [...fixture.artworks.values()].sort((a, b) => a.position - b.position).map(artwork => artwork.name);
  expect(hung.indexOf('Rings')).toBeLessThan(hung.indexOf('Lotus'));
});

// The tiles of a wall of four pieces or more: top and left of each, without the All button.
const tileBoxes = (view: Locator) => view.getByTestId('place-chooser').getByRole('radio')
  .evaluateAll(items => items.slice(1).map(item => item.getBoundingClientRect().toJSON()));

test('three pieces keep the row of words, four get tiles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, place } = await wallFixture(page, 'customer', { made: squares(4) });
  const panel = await openCustomerPanel(page);
  await expect(panel.getByRole('radio')).toHaveText(['All 4', '1', '2', '3', '4']);
  fixture.placeLinks.set(place.id, idsOf(fixture, NAMES.slice(0, 3)));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  await expect(panel.getByRole('radio')).toHaveText(['All', '1Left', '2Middle', '3Right']);
  await expect(panel.getByTestId('place-who')).toHaveCount(0);
  await expect(panel.locator('.place-tiles')).toHaveCount(0);
});

test('six pieces: numbered tiles in the linked order, one or all, and a look reaches only who is chosen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { fixture, cards, place } = await wallFixture(page, 'customer', { sharedClock: true, made: squares(6) });
  // The saved order is not the order they hang in, and it wins.
  fixture.placeLinks.set(place.id, idsOf(fixture, ['Tree', 'Lotus', 'Mandala', 'Rings', 'Fern', 'Moon']));
  await cards[5].goOffline();
  const panel = await openCustomerPanel(page);
  const who = panel.getByTestId('place-who');
  const radios = panel.getByRole('radiogroup', { name: 'Which pieces' }).getByRole('radio');
  await expect(radios).toHaveText(['All 6', '1', '2', '3', '4', '5', '6']);
  await expect(choice(panel, 'Piece 1, Tree')).toHaveAttribute('title', 'Tree');
  await expect(choice(panel, 'Piece 2, Lotus')).toBeVisible();
  await expect(choice(panel, 'Piece 6, Moon, not found on this network')).toHaveAttribute('data-found', 'no');
  await expect(choice(panel, 'All 6')).toHaveAttribute('aria-checked', 'true');
  await expect(who).toHaveText('Playing on all 6');
  // One row, inside a small screen, each big enough for a thumb.
  const boxes = await tileBoxes(panel);
  expect(new Set(boxes.map(box => box.y)).size).toBe(1);
  for (const box of boxes) { expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44); }
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  const edge = (name: string) => choice(panel, name).evaluate(item => getComputedStyle(item).borderColor);
  const included = await edge('Piece 1, Tree');

  // Piece 3 alone. Choosing sends nothing, and the look goes to that card only.
  await choice(panel, 'Piece 3, Mandala').click();
  await expect(who).toHaveText('Playing on 3 · Mandala');
  await expect(panel.getByRole('radio', { checked: true })).toHaveText(['3']);
  expect(await edge('Piece 1, Tree')).not.toBe(included);
  for (const card of cards) expect(controls(card)).toHaveLength(0);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Plasma' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1, 0, 0, 0]);
  await expect(panel.getByTestId('place-playing')).toHaveText('Look: Plasma');

  // The arrow keys walk the tiles in order and come round through All.
  await choice(panel, 'Piece 3, Mandala').press('ArrowRight');
  await expect(choice(panel, 'Piece 4, Rings')).toBeFocused();
  await expect(who).toHaveText('Playing on 4 · Rings');
  await page.keyboard.press('End');
  await expect(choice(panel, 'Piece 6, Moon, not found on this network')).toBeFocused();
  await expect(panel.getByTestId('place-row')).toHaveText(/Open Moon.*not found on this network/);
  await page.keyboard.press('ArrowRight');
  await expect(choice(panel, 'All 6')).toBeFocused();
  await expect(who).toHaveText('Playing on all 6');

  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 5 of 6.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ember']);
});

test('twelve pieces make two rows of six, and All reaches every one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer', { sharedClock: true, made: squares(12) });
  const panel = await openCustomerPanel(page);
  await expect(panel.getByRole('radio')).toHaveText(['All 12', ...NAMES.map((_, index) => `${index + 1}`)]);
  const boxes = await tileBoxes(panel);
  const rows = [...new Set(boxes.map(box => box.y))];
  expect(rows.map(y => boxes.filter(box => box.y === y).length)).toEqual([6, 6]);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 12 of 12.', { timeout: 30000 });
  expect(cards.map(card => card.state.currentId)).toEqual(NAMES.map(() => 'aurora'));
  await choice(panel, 'Piece 12, Dune').click();
  await expect(panel.getByTestId('place-who')).toHaveText('Playing on 12 · Dune');
});

test('the wall view has the same tiles, in the side panel, and the bar stays one row', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { sharedClock: true, made: squares(6) });
  const wall = await openWall(page, place.id, 6);
  await expect(wall.locator('.wall-bar').getByRole('radio')).toHaveCount(0);
  const boxes = await tileBoxes(wall.locator('.wall-side'));
  expect(new Set(boxes.map(box => box.y)).size).toBe(1);
  for (const box of boxes) expect(box.width).toBeGreaterThanOrEqual(44);
  await wall.getByTestId('wall-piece').nth(2).press('Enter');
  await expect(choice(wall, 'Piece 3, Mandala')).toHaveAttribute('aria-checked', 'true');
  await expect(wall.getByTestId('place-who')).toHaveText('Playing on 3 · Mandala');
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1, 0, 0, 0]);
});

test.describe('wall screenshots', () => {
  test.skip(!process.env.LW_SHOT, 'screenshots are made on request');
  test.use({ deviceScaleFactor: 2 });
  const dir = process.env.LW_SHOT_DIR || '/mnt/project-files/three-as-one-1226/';

  // `made` pieces on the wall with a look on all; then, if asked, one piece chosen.
  async function shootWall(page: Page, name: string, made = SQUARES as { name: string; project: any }[], one: [string, string] | null = null) {
    const { place } = await wallFixture(page, 'owner', { sharedClock: true, made });
    const wall = await openWall(page, place.id, made.length);
    await wall.getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('wall-sentence')).toContainText('Playing left to right.');
    if (one) {
      await choice(wall, one[0]).click();
      await wall.getByRole('button', { name: one[1] }).click();
      await expect(page.getByTestId('wall-sentence')).toContainText('Changed on');
    }
    await page.mouse.move(5, 500);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${dir}${name}.png` });
  }

  test('screenshot the wall, all chosen', ({ page }) => shootWall(page, 'built-wall-all'));
  test('screenshot the wall, one piece chosen', ({ page }) => shootWall(page, 'built-wall-one-piece', SQUARES, ['2, Middle, Tree', 'Ocean']));
  test('screenshot a tree and a mandala', ({ page }) => shootWall(page, 'built-wall-tree-mandala', TREE_AND_MANDALA));

  test('screenshot the phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await wallFixture(page, 'customer', { sharedClock: true });
    const panel = await openCustomerPanel(page);
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-phone-all.png` });
    await choice(panel, '2, Middle, Tree').click();
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
    await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Tree.');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-phone-one-piece.png` });
  });

  for (const [count, name, one] of [[3, 'built-chooser-3', ''], [6, 'built-chooser-6-one', 'Piece 3, Mandala'], [12, 'built-chooser-12-all', '']] as [number, string, string][]) {
    test(`screenshot the chooser with ${count} pieces`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await wallFixture(page, 'customer', { sharedClock: true, made: squares(count) });
      const panel = await openCustomerPanel(page);
      await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
      await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.', { timeout: 30000 });
      if (one) {
        await choice(panel, one).click();
        await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
        await expect(page.getByTestId('place-sentence')).toContainText('Changed on');
      }
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${dir}${name}.png` });
    });
  }
  test('screenshot the wall view with 6 pieces', ({ page }) => shootWall(page, 'built-chooser-wall-6', squares(6), ['Piece 3, Mandala', 'Ocean']));

  test('screenshot linking', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await wallFixture(page, 'customer', { sharedClock: true });
    const panel = await openCustomerPanel(page);
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.');
    await openLinking(panel);
    await plays(panel, 'Rings').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-link-step.png` });
    await panel.getByRole('button', { name: 'Done' }).click();
    await expect(panel.getByRole('radio')).toHaveCount(3);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-link-done.png` });
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('your-pieces-linked')).toHaveText('2 pieces play together');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-your-pieces-linked.png` });
  });
});
