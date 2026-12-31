// A piece carries on where it left off: what it was last told to play is kept
// with the piece online, and put back after its card was swapped or emptied. A
// linked group is put back on one press. Contracts: docs/owner-looks.md and
// docs/place-set.md, "Carrying on where it left off".
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { MAKER, openOwnerPiece } from './harness/ownerPiece';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { mandalaProject, treeProject } from './harness/wallShapes.js';

test.describe.configure({ timeout: 150000 });

const shot = (page: Page, name: string) => (process.env.LW_SHOTS
  ? page.screenshot({ path: `${process.env.LW_SHOTS}/${name}.png` }) : Promise.resolve());
const controls = (card: any) => card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST').map((request: any) => request.body);
const brightness = (card: any) => controls(card).map((body: any) => body.brightness).filter((value: any) => value !== undefined);

// The card as it is right after a write or a swap: its first look, its own
// brightness, a new start.
let starts = 0;
function startAgain(card: any, looks: { id: string }[]) {
  starts += 1;
  Object.assign(card.state, {
    bootId: `boot-again-${starts}`, bootedAt: Date.now() + 1500, currentIndex: 0, currentId: looks[0].id, brightness: 0.65, playlistPlaying: false,
  });
  for (const zone of card.state.zoneControls.values()) zone.brightness = 0.65;
  card.requests.length = 0;
}

async function openAgain(page: Page) {
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Lotus' }).click({ timeout: 60000 });
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
}

async function pressAndLeave(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  const opened = await openOwnerPiece(page);
  const { card, stored } = opened;
  await page.getByTestId(`piece-look-${MAKER[3].id}`).click();
  await expect.poll(() => stored()?.resume?.look).toBe(MAKER[3].id);
  await page.getByTestId('piece-brightness').fill('40');
  await expect.poll(() => stored()?.resume).toMatchObject({ look: 'combo-aurora', brightness: 0.4, on: true, mode: 'look' });
  await expect(page.getByTestId('piece-resumed')).toHaveCount(0);
  startAgain(card, MAKER);
  await page.waitForTimeout(1600);
  return opened;
}

test('a look and a brightness come back by themselves on a card that started fresh, never brighter', async ({ page }) => {
  const { card, stored } = await pressAndLeave(page);
  await openAgain(page);
  await expect(page.getByTestId('piece-resumed').locator('p')).toHaveText('Lotus picked up where it left off: Aurora, 40%', { timeout: 30000 });
  expect(card.state.currentId).toBe('combo-aurora');
  expect(brightness(card)).toEqual([0.4]);
  // Looks, order and everything else of the owner's are as they were.
  expect(stored()).toMatchObject({ added: [], removed: [], playlists: [], resume: { look: 'combo-aurora', brightness: 0.4 } });
  await shot(page, 'built-resume-piece');

  // Once: opening it again sends nothing.
  card.requests.length = 0;
  await openAgain(page);
  await expect(page.getByTestId(`piece-look-${MAKER[3].id}`)).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  await page.waitForTimeout(1500);
  expect(controls(card)).toEqual([]);
  await expect(page.getByTestId('piece-resumed')).toHaveCount(0);
});

test('Start fresh instead: the first look again, and nothing is remembered', async ({ page }) => {
  const { card, stored } = await pressAndLeave(page);
  await openAgain(page);
  await page.getByTestId('piece-start-fresh').click({ timeout: 30000 });
  await expect(page.getByTestId('piece-resumed')).toHaveText('Lotus starts fresh');
  await expect.poll(() => card.state.currentId).toBe(MAKER[0].id);
  await expect.poll(() => 'resume' in stored()).toBe(false);
  await expect(page.getByTestId(`piece-look-${MAKER[0].id}`)).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'built-resume-start-fresh');
  card.requests.length = 0;
  await openAgain(page);
  await page.waitForTimeout(1500);
  expect(controls(card)).toEqual([]);
});

test('the light changes also when the record cannot be saved, and nobody is told', async ({ page }) => {
  const { card, stored } = await openOwnerPiece(page);
  await page.route('**/api/library/artworks/*/owner-set', route => (route.request().method() === 'PUT' ? route.abort() : route.fallback()));
  await page.getByTestId(`piece-look-${MAKER[3].id}`).click();
  await expect(page.getByTestId(`piece-look-${MAKER[3].id}`)).toHaveAttribute('aria-pressed', 'true');
  expect(card.state.currentId).toBe('combo-aurora');
  await page.waitForTimeout(500);
  expect(stored()?.resume).toBeUndefined();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

const LOOKS = [{ id: 'ember', label: 'Ember' }, { id: 'ocean', label: 'Ocean' }, { id: 'aurora', label: 'Aurora' }];

async function openGroup(page: Page) {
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
    return createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: LOOKS, currentIndex: 0, currentId: 'ember', sharedClock: true } as any, { cardId }).card;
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

test('a group: what All played is offered again on one press, and opening sends nothing', async ({ page }) => {
  const { panel, cards, fixture, place, artworks, open } = await openGroup(page);
  await expect(page.getByTestId('place-put-back')).toHaveCount(0);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  await panel.getByLabel('Brightness on all').fill('40');
  await expect.poll(() => fixture.placePlaying.get(place.id), { timeout: 15000 }).toEqual({ all: { look: 'Ocean', brightness: 0.4 }, own: {} });
  // Each piece remembers it too, and the list of linked pieces was not touched.
  for (const artwork of artworks) await expect.poll(() => fixture.ownerSets.get(artwork.id)?.set.resume).toMatchObject({ look: 'ocean', brightness: 0.4 });
  expect(fixture.linkSaves).toEqual([]);

  for (const card of cards) startAgain(card, LOOKS);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await open();
  const back = page.getByTestId('place-put-back');
  await expect(back).toHaveText('Put the wall back as it was');
  await expect(page.getByTestId('place-playing')).toHaveText('The cards report Ember. Last group choice was Ocean.');
  await expect(page.getByTestId('wall-looks').getByRole('button', { name: 'Ember' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'false');
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  for (const card of cards) expect(controls(card)).toEqual([]);
  await shot(page, 'built-resume-group');
  await back.click();
  await expect.poll(() => cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean']);
  await expect.poll(() => cards.map(card => brightness(card).at(-1))).toEqual([0.4, 0.4]);
  for (const card of cards) expect(Math.max(...brightness(card))).toBeLessThanOrEqual(0.4);
  // Last of all the shared time, so they play in step.
  await expect.poll(() => cards.map(card => controls(card).at(-1).clockMs !== undefined)).toEqual([true, true]);
  await expect(back).toHaveCount(0);
  await expect(page.getByTestId('place-playing')).toHaveText('Playing Ocean on every piece');
});

for (const fault of ['lost reply', 'new boot', 'different look'] as const) {
  test(`a group keeps its verified memory after a delayed read with a ${fault}`, async ({ page }) => {
    const { panel, cards, fixture, place, artworks } = await openGroup(page);
    const looks = panel.getByTestId('wall-looks');
    const record = (index: number) => fixture.ownerSets.get(artworks[index].id);
    await looks.getByRole('button', { name: 'Aurora' }).click();
    for (const i of [0, 1]) await expect.poll(() => record(i)?.set.resume?.look).toBe('aurora');
    const trusted = structuredClone(fixture.placePlaying.get(place.id));
    expect(trusted.all.look).toBe('Aurora');
    const right = structuredClone(record(1));

    const other = cards[1];
    let reads = 0;
    await page.route('**/api/zones', route => {
      const host = new URL(route.request().url()).hostname;
      if (host === 'lw-0123456789b1.local' || host === '192.168.1.31') {
        reads++;
        if (fault === 'lost reply') return route.abort();
      }
      return route.fallback();
    });
    // Both cards accept the command. Only the later read for the library
    // is affected. It must not replace an earlier verified restore point.
    await looks.getByRole('button', { name: 'Ocean' }).click();
    await expect(looks.getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
    expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean']);
    expect(reads).toBe(0);
    if (fault === 'new boot') other.state.bootId += '-again';
    if (fault === 'different look') Object.assign(other.state, { currentId: 'ember', currentIndex: 0 });
    // The verified partner is saved after the group's memory decision.
    await expect.poll(() => record(0)?.set.resume?.look, { timeout: 15000 }).toBe('ocean');
    expect(reads).toBeGreaterThan(0);
    expect(fixture.placePlaying.get(place.id)).toEqual(trusted);
    expect(record(1)).toEqual(right);
    for (const card of cards) expect(brightness(card)).toEqual([]);
    expect(fixture.linkSaves).toEqual([]);
  });
}

test('the wall view offers the same, for the pieces as they were', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = new LibraryFixture('owner');
  const place = fixture.seedPlace('Austin wall');
  const cards = [{ name: 'Tree', drawing: treeProject() }, { name: 'Mandala', drawing: mandalaProject() }].map(({ name, drawing }, position) => {
    const cardId = `lw-0123456789b${position}`;
    const project = fixture.seed(name, { revisions: [drawing] });
    const artwork = fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, cardId, position, publishedRevision: 1, installedRevision: 1, cardHostname: `${cardId}.local`, cardAddress: `192.168.1.${30 + position}` });
    fixture.placePlaying.set(place.id, { all: { look: 'Ocean', brightness: 0.4 }, own: { [artwork.id]: { look: 'Aurora', brightness: 0.3 } } });
    return createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: LOOKS, currentIndex: 0, currentId: 'ember', sharedClock: true } as any, { cardId }).card;
  });
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, [`lw-0123456789b${index}.local`, `192.168.1.${30 + index}`]);
  await page.goto(`/#screen=layout&home=artworks&wall=${place.id}`, { waitUntil: 'domcontentloaded' });
  const back = page.getByTestId('wall-put-back');
  await expect(back).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('wall-last-choice')).toHaveText('The cards report Ember. Last choices were Ocean on Tree and Aurora on Mandala.');
  for (const card of cards) expect(controls(card)).toEqual([]);
  await shot(page, 'built-resume-group-wall');
  await back.click();
  await expect.poll(() => cards.map(card => card.state.currentId)).toEqual(['ocean', 'aurora']);
  await expect.poll(() => cards.map(card => brightness(card).at(-1))).toEqual([0.4, 0.3]);
  await expect(back).toHaveCount(0);
  await expect(page.getByTestId('wall-last-choice')).toHaveCount(0);
});
