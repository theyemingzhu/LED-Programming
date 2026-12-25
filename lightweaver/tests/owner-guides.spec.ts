// The owner's picture guides: each card is a real step, and Show me goes to the
// control itself, where the pointer carries on. Words: src/lib/ownerGuide.js.
import { type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { test, expect } from './studioTest';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 120000 });

const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const PROJECT = JSON.parse(readFileSync(new URL('./fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const MAKER = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));

async function owner(page: Page, { two = false, phone = true } = {}) {
  await page.setViewportSize(phone ? { width: 393, height: 852 } : { width: 1280, height: 860 });
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus', { revisions: [PROJECT] });
  const place = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, publishedRevision: 1, installedRevision: 1 });
  if (two) fixture.seedArtwork({ name: 'Tree', placeId: place.id, projectId: project.id, cardId: 'lw-0123456789a2', position: 1, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { placeId: place.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const { card } = createPracticeCard({
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, layerFlow: true, largeTables: true, configFileStore: true, patternBank: 3,
    patterns: MAKER, currentIndex: 0, currentId: MAKER[0].id,
  } as any, { cardId: CARD_ID, restartAfterSaveMs: 600 });
  // The card holds the maker's version already, wired as it is.
  const held = prepareCardDeployment({
    projectId: PROJECT.id, projectName: PROJECT.name, projectRevision: 1, strips: PROJECT.layout.strips, patchBoard: PROJECT.layout.patchBoard,
    wiring: PROJECT.layout.wiring, standaloneController: PROJECT.devices.standaloneController,
  }).config;
  Object.assign(card.state, {
    projectId: PROJECT.id, explicitOutputs: held.led.outputs, pin: held.led.outputs[0].pin, pixels: held.led.pixels,
    ledType: held.led.type, maxMilliamps: held.led.maxMilliamps, maxMilliampsSource: 'config',
  });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  return { card, stored: () => fixture.ownerSets.get(lotus.id)?.set as any };
}
const guide = (page: Page) => page.getByTestId('owner-guide');
const pick = async (page: Page, tile: string) => {
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId(`owner-guide-tile-${tile}`).click();
};
const pointer = (page: Page, step: string) => expect(page.getByTestId('guide-pointer')).toHaveAttribute('data-step', step, { timeout: 30000 });
// The ring is drawn, and round the control it names.
const ringed = async (page: Page, testId: string) => {
  await expect(page.getByTestId('guide-pointer')).toHaveAttribute('data-ready', 'yes');
  await expect.poll(async () => {
    const ring = (await page.getByTestId('guide-pointer-ring').boundingBox())!;
    const control = (await page.getByTestId(testId).first().boundingBox())!;
    return Math.abs(ring.x + ring.width / 2 - control.x - control.width / 2) < 3 && ring.height > 10;
  }).toBe(true);
  // The page glides to the control: wait until it is at rest before pressing it.
  let last = -1;
  await expect.poll(async () => {
    const y = (await page.getByTestId(testId).first().boundingBox())!.y;
    const still = y === last;
    last = y;
    return still;
  }, { intervals: [150] }).toBe(true);
};

for (const phone of [true, false]) {
  test(`${phone ? 'phone' : 'desktop'}: the playlist guide leads from the list to a playing playlist, one real control at a time`, async ({ page }) => {
    const { card, stored } = await owner(page, { phone });
    await pick(page, 'playlists');
    await expect(guide(page)).toHaveAttribute('data-guide-view', 'playlists', { timeout: 30000 });
    // Read ahead, then ask for a step whose playlist does not exist yet: it starts at the beginning.
    await page.getByTestId('owner-guide-next').click();
    await page.keyboard.press('ArrowRight');
    await expect(guide(page).getByRole('heading', { name: 'Choose how long.' })).toBeVisible();
    await expect(guide(page).getByRole('img')).toHaveCount(1);
    expect(await guide(page).evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    await page.getByTestId('owner-guide-show').click();
    await expect(guide(page)).toHaveCount(0);
    await pointer(page, 'playlist-start');
    await ringed(page, 'playlist-new');
    await expect(page.getByTestId('guide-pointer-bubble')).toContainText('1 of 5');
    await page.getByTestId('playlist-new').click();
    await pointer(page, 'playlist-order');
    await ringed(page, 'playlist-grip-0');
    const grip = (await page.getByTestId('playlist-grip-0').boundingBox())!;
    await page.mouse.move(grip.x + 10, grip.y + 10);
    await page.mouse.down();
    await page.mouse.move(grip.x + 10, grip.y + 90, { steps: 6 });
    await page.mouse.up();
    await pointer(page, 'playlist-time');
    await ringed(page, 'playlist-time-0');
    await page.getByTestId('playlist-time-0').selectOption('60');
    await pointer(page, 'playlist-blend');
    await ringed(page, 'playlist-fade');
    await page.getByTestId('guide-pointer-next').click();
    await pointer(page, 'playlist-play');
    await ringed(page, 'playlist-play');
    await page.getByTestId('playlist-play').click();
    await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
    await expect.poll(() => stored()?.playing).toBeTruthy();
    expect(stored().playlists[0].entries[0].seconds).toBe(60);
    await expect.poll(() => card.requests.some((request: any) => request.path === '/api/client-playlist' && request.method === 'POST')).toBe(true);
  });
}

test('add new looks and make your own both end with the look on the piece, then it goes back as it arrived', async ({ page }) => {
  const { card } = await owner(page);
  const held = () => card.state.patterns.map((look: any) => look.id);
  await pick(page, 'add');
  await page.getByTestId('owner-guide-show').click();
  await pointer(page, 'add-open');
  await ringed(page, 'owner-add-open');
  await page.getByTestId('owner-add-open').click();
  await pointer(page, 'add-pick');
  // Looking at one is not adding it.
  await page.getByRole('button', { name: 'See Candles' }).click();
  await pointer(page, 'add-pick');
  const add = page.getByTestId('owner-add-hearth');
  await add.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await add.click();
  await pointer(page, 'add-put');
  await ringed(page, 'owner-put-button');
  await page.getByTestId('owner-put-button').click();
  await expect.poll(held, { timeout: 40000 }).toContain('hearth');
  await expect(page.getByTestId('owner-put')).toHaveCount(0, { timeout: 40000 });

  await page.getByTestId('owner-tab-make').click();
  await page.getByTestId('piece-show-how').click();
  await expect(guide(page)).toHaveAttribute('data-guide-view', 'make');
  await page.getByTestId('owner-guide-show').click();
  await pointer(page, 'make-colors');
  await page.getByTestId('make-colors-peacock').click();
  await pointer(page, 'make-move');
  await page.getByTestId('make-movement-mist').click();
  await pointer(page, 'make-try');
  await ringed(page, 'make-try');
  await page.getByTestId('guide-pointer-next').click();
  await pointer(page, 'make-keep');
  await page.getByTestId('make-keep').click();
  await pointer(page, 'make-put');
  await ringed(page, 'owner-put-button');
  await page.getByTestId('guide-pointer-bubble').getByRole('button', { name: 'Got it' }).click();

  await page.getByTestId('owner-tab-looks').click();
  await page.getByTestId('piece-guide').click();
  await page.getByTestId('owner-guide-tile-original').click();
  await page.getByTestId('owner-guide-show').click();
  await pointer(page, 'original-edit');
  await page.getByTestId('owner-edit').click();
  await pointer(page, 'original-back');
  await ringed(page, 'owner-arrived-ask');
  await page.getByTestId('owner-arrived-ask').click();
  await page.getByTestId('owner-arrived-yes').click();
  await expect.poll(held, { timeout: 60000 }).toEqual(MAKER.map((look: any) => look.id));
});

test('a piece nobody changed says there is nothing to put back, and Back closes a guide', async ({ page }) => {
  await owner(page);
  await pick(page, 'original');
  await expect(guide(page)).toContainText('There is nothing to put back.', { timeout: 30000 });
  await page.getByTestId('owner-guide-primary').click();
  await expect(guide(page)).toHaveCount(0);
  await page.getByTestId('owner-tab-playlists').click();
  await page.getByTestId('piece-show-how').click();
  await expect(guide(page)).toBeVisible();
  await page.goBack();
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByTestId('owner-tab-playlists')).toHaveAttribute('aria-current', 'page');
});

test('with two pieces a problem asks which one first, and lands on that piece\u2019s own path', async ({ page }) => {
  await owner(page, { two: true });
  await pick(page, 'part');
  await expect(guide(page)).toHaveAttribute('data-guide-view', 'which');
  await expect(guide(page).getByRole('heading', { name: 'Which piece?' })).toBeVisible();
  await page.getByTestId('owner-guide-which-back').click();
  await page.getByTestId('owner-guide-tile-part').click();
  await page.getByTestId('owner-guide-which').getByRole('button', { name: 'Lotus' }).click();
  await expect(page.getByTestId('dark-help')).toHaveAttribute('data-step', 'tell', { timeout: 30000 });
  await expect(page.getByTestId('piece-remote')).toHaveAttribute('aria-label', 'Lotus');
  await expect(page.getByTestId('dark-with')).toContainText('Only part of it is lit.');
  await page.getByTestId('dark-part-not-now').click();
  await expect(page.getByTestId('dark-help')).toHaveCount(0);
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();
  await page.getByTestId('piece-guide').click();
  await page.getByTestId('owner-guide-tile-dark').click();
  await expect(page.getByTestId('dark-help')).toHaveAttribute('data-step', 'restart');
});
