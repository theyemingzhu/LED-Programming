// The Day tab of an owner's piece (docs/day-light.md): soft, bright, ember, kept
// on the card, and the time handed back after a power cut.
import { type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { test, expect } from './studioTest';
import { DEFAULT_DAY, deviceTime } from '../src/lib/dayLight.js';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { cardPage, cardPageHasDay } from './harness/cardPage.mjs';

test.describe.configure({ timeout: 90000 });
test.use({ timezoneId: 'America/Chicago', locale: 'en-US', geolocation: { latitude: 30.27, longitude: -97.74 }, ...(process.env.LW_SHOT_DIR ? { deviceScaleFactor: 2 } : {}) });

const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const PROJECT = JSON.parse(readFileSync(new URL('./fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const LOOKS = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));
// 11 in the evening in Austin, on 25 December.
const LATE = new Date('2026-12-26T05:00:00Z');

async function piece(page: Page, dayLight: any, at = LATE) {
  await page.clock.setFixedTime(at);
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus', { revisions: [PROJECT] });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const spec = { ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, patternBank: 3, patterns: LOOKS, currentIndex: 0, currentId: LOOKS[0].id, dayLight } as any;
  const { card } = createPracticeCard(spec, { cardId: CARD_ID });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  return card as any;
}
const writes = (card: any) => card.requests.filter((request: any) => request.path.endsWith('/day') && request.method === 'POST');
const clockAt = (date: Date) => { const time = deviceTime(date.getTime(), (ms: number) => (ms >= Date.parse('2027-03-14T08:00:00Z') ? -300 : -360)); return { epoch: time.epoch, offsets: time.offsets }; };
const shot = async (page: Page, name: string) => {
  if (!process.env.LW_SHOT_DIR) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/${name}.png` });
};

for (const [device, size] of [['phone', { width: 393, height: 852 }], ['desktop', { width: 1280, height: 860 }]] as const) {
  test(`${device}: an owner turns the day on, sets it, and sees another hour on the piece`, async ({ page, context }) => {
    await page.setViewportSize(size);
    await context.grantPermissions(['geolocation']);
    const card = await piece(page, { day: null, clock: null });
    // Nothing is sent to a piece that does not follow the day.
    expect(writes(card)).toHaveLength(0);
    await page.getByTestId('owner-tab-day').click();
    await expect(page.getByTestId('day-on')).not.toBeChecked();
    await page.getByTestId('day-on').check();
    await expect.poll(() => card.state.dayLight.day?.on).toBe(true);
    // The time goes with it: this phone's, and the next clock changes.
    expect(card.state.dayLight.clock.epoch).toBe(LATE.getTime() / 1000);
    expect(card.state.dayLight.clock.offsets.slice(0, 2)).toEqual([[0, -360], [Date.parse('2027-03-14T08:00:00Z') / 1000, -300]]);
    await expect(page.getByTestId('piece-status')).toContainText('A low ember until 7:00');
    await shot(page, `${device}-day-on`);

    await page.getByTestId('day-time-night').fill('23:15');
    await page.getByTestId('day-level-morning').selectOption('off');
    await expect.poll(() => card.state.dayLight.day).toMatchObject({ night: { at: 23 * 60 + 15, level: 'ember' }, morning: { at: 420, level: 'off' } });
    // Too close to the evening: it stops an hour away, and says so.
    await page.getByTestId('day-time-night').fill('18:10');
    await expect(page.getByTestId('day-time-night')).toHaveValue('19:00');
    await expect(page.getByTestId('day-note')).toContainText('at least an hour');
    await page.getByTestId('day-time-night').fill('22:30');

    // Sunset where the piece is, kept as a rough area only.
    await page.getByTestId('day-sun').click();
    await expect(page.getByTestId('day-sun-time')).toHaveText(/^5:3\d\sPM$/);
    await expect.poll(() => card.state.dayLight.day).toMatchObject({ evening: { sun: true }, place: { lat: 30, lon: -98 }, night: { at: 1350 } });

    // Slide to an hour: the picture first, then the piece itself for a while.
    const box = (await page.getByTestId('day-scrub').boundingBox())!;
    await page.mouse.click(box.x + box.width * (14.5 / 24), box.y + box.height / 2);
    await expect(page.getByTestId('day-hour')).toContainText('Your piece is showing 6:');
    await expect.poll(() => card.state.dayLight.previews?.length).toBe(1);
    expect(Math.abs(card.state.dayLight.previews[0] - 18.5 * 60)).toBeLessThan(25);
    await shot(page, `${device}-day-hour`);
    const room = await page.getByTestId('piece-remote').evaluate(el => ({ s: el.scrollWidth, c: el.clientWidth }));
    expect(room.s).toBeLessThanOrEqual(room.c);
    // No project was written: the card did not restart.
    expect(card.requests.filter((request: any) => request.path === '/api/config' && request.method === 'POST')).toHaveLength(0);
  });
}

test('the owner can set a lost clock without a passive page taking control', async ({ page }) => {
  const card = await piece(page, { day: DEFAULT_DAY, clock: null });
  await expect(page.getByTestId('piece-status')).toContainText('Lost the time');
  const setTime = page.getByTestId('piece-set-time');
  await expect(setTime).toHaveAccessibleName('Set time from this device');
  expect(writes(card)).toHaveLength(0);
  await setTime.click();
  await expect.poll(() => card.state.dayLight.clock?.epoch).toBe(LATE.getTime() / 1000);
  await expect(page.getByTestId('piece-status')).toContainText('A low ember until 7:00');
  await expect(setTime).toHaveCount(0);
  expect(writes(card)).toHaveLength(1);
  expect(Object.keys(writes(card)[0].body).sort()).toEqual(['expectedCardId', 'time']);
});

test('a piece that knows the time is left alone, and a changed light can be handed back to the day', async ({ page }) => {
  const card = await piece(page, { day: DEFAULT_DAY, clock: clockAt(LATE), held: true });
  await expect(page.getByTestId('piece-status')).toContainText('As you set it until 7:00');
  await expect(page.getByTestId('piece-set-time')).toHaveCount(0);
  expect(writes(card)).toHaveLength(0);
  await page.getByTestId('owner-tab-day').click();
  await page.getByTestId('day-follow-again').click();
  await expect(page.getByTestId('day-held')).toHaveCount(0);
  expect(card.state.dayLight.held).toBe(false);
});

test('a piece whose card cannot follow the day has no Day tab', async ({ page }) => {
  await piece(page, undefined);
  await expect(page.getByTestId('owner-tab-playlists')).toBeVisible();
  await expect(page.getByTestId('owner-tab-day')).toHaveCount(0);
  await expect(page.getByTestId('piece-set-time')).toHaveCount(0);
});

test("the card's own page hands over the time and has the switch", async ({ page }) => {
  // Starts by itself when the card update that brings the row is merged (firmware-queue/).
  test.skip(!cardPageHasDay, 'the day row is not in this firmware source yet');
  await page.setViewportSize({ width: 393, height: 852 });
  await page.clock.setFixedTime(LATE);
  const { card } = createPracticeCard({ ...cardState('installed-match'), patterns: LOOKS, currentIndex: 0, currentId: LOOKS[0].id, dayLight: { day: DEFAULT_DAY, clock: null } } as any, { cardId: CARD_ID });
  await card.install(page, [HOST]);
  await page.route(`http://${HOST}/`, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: cardPage() }));
  await page.goto(`http://${HOST}/`);
  const held = (card as any).state.dayLight;
  await expect.poll(() => held.clock?.epoch).toBe(LATE.getTime() / 1000);
  expect(held.clock.offsets.slice(0, 2)).toEqual([[0, -360], [Date.parse('2027-03-14T08:00:00Z') / 1000, -300]]);
  await expect(page.locator('#day-now')).toContainText('A low ember until 7:00');
  await page.locator('#day-row').scrollIntoViewIfNeeded();
  await shot(page, 'card-page-day');
  await page.getByRole('switch', { name: 'Follow the day' }).click();
  await expect.poll(() => held.day.on).toBe(false);
  await expect(page.getByRole('switch', { name: 'Follow the day' })).not.toBeChecked();
  await page.getByRole('switch', { name: 'Follow the day' }).click();
  await expect.poll(() => held.day.on).toBe(true);
});
