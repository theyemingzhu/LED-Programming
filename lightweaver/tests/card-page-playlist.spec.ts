// The playlist on the card's own page: play, order, times and crossfade with no
// internet. The page is read out of the firmware source (harness/cardPage.mjs).
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { cardPage, cardPageHasPlaylist } from './harness/cardPage.mjs';
import { BANK2_PATTERNS } from '../src/lib/cardPatternBank2.js';

const HOST = 'lw-0123456789a1.local';
const LOOKS = [['fire', 'Fire'], ['aurora', 'Aurora'], ['hearth', 'Hearth'], ['deep-sea', 'Deep sea'], ['fairy-lights', 'Fairy lights'], ['mine-1', 'Sunset waves'], ['twinkle', 'Twinkle'], ['golden-hour', 'Golden hour']]
  .map(([id, label]) => ({ id, label }));

async function openCard(page: Page, extra: Record<string, unknown> = {}) {
  const palettes: Record<string, string[]> = { 'mine-1': ['#2a0830', '#c23b6b', '#f39c12', '#ffe0a3'] };
  for (const { id } of LOOKS) {
    const bank = (BANK2_PATTERNS as any[]).find(item => item.id === id);
    if (bank?.palette) palettes[id] = bank.palette;
  }
  const { card } = createPracticeCard({ ...cardState('installed-match'), patterns: LOOKS, currentIndex: 0, currentId: 'fire', ...extra } as any, { cardId: 'lw-0123456789a1' });
  Object.assign(card.state, { palettes });
  await card.install(page, [HOST]);
  await page.route(`http://${HOST}/`, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: cardPage() }));
  await page.goto(`http://${HOST}/`);
  await expect(page.locator('#grid .tile')).toHaveCount(LOOKS.length);
  return card;
}
const shot = async (page: Page, name: string) => { if (process.env.LW_SHOT_DIR) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/${name}.png` }); } };
const names = (page: Page) => page.locator('.pl-row .pl-name').evaluateAll(rows => rows.map(row => row.firstChild!.textContent));
const saves = (card: any) => card.requests.filter((request: any) => request.path === '/api/client-playlist' && request.method === 'POST');

// Starts by itself when the card update that brings the page is merged (firmware-queue/).
test.skip(!cardPageHasPlaylist, 'the card page playlist is not in this firmware source yet');

test.use({ viewport: { width: 393, height: 852 }, ...(process.env.LW_SHOT_DIR ? { deviceScaleFactor: 2 } : {}) });

test('a playlist is made, put in order, timed, crossfaded and played on the card itself', async ({ page }) => {
  const card = await openCard(page);
  await shot(page, 'card-1-looks');
  await page.getByRole('tab', { name: 'Playlist' }).click();
  await shot(page, 'card-2-empty');
  await page.getByRole('button', { name: 'Make a playlist' }).click();
  expect(await names(page)).toEqual(['Fire', 'Aurora', 'Hearth', 'Deep sea', 'Fairy lights']);
  await page.getByLabel('How long Fire plays').selectOption('60');
  await page.getByRole('button', { name: 'Remove Aurora' }).click();
  await page.getByRole('button', { name: 'Add a look' }).click();
  await page.getByRole('button', { name: 'Add Sunset waves' }).click();
  await shot(page, 'card-3-adding');
  await page.getByRole('button', { name: 'Done adding' }).click();

  // Drag the first look below the second.
  const grip = page.locator('.pl-grip').first();
  await grip.scrollIntoViewIfNeeded();
  const from = (await grip.boundingBox())!;
  const to = (await page.locator('.pl-grip').nth(1).boundingBox())!;
  await page.mouse.move(from.x + 18, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 18, to.y + 40, { steps: 6 });
  await page.mouse.up();
  expect(await names(page)).toEqual(['Hearth', 'Fire', 'Deep sea', 'Fairy lights', 'Sunset waves']);
  await page.locator('.pl-grip').nth(1).press('ArrowUp');
  expect(await names(page)).toEqual(['Fire', 'Hearth', 'Deep sea', 'Fairy lights', 'Sunset waves']);

  await page.getByLabel('Crossfade between looks').fill('6');
  expect(saves(card)).toHaveLength(0);
  await page.getByRole('button', { name: 'Save and play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  expect(card.state.playlistFadeMs).toBe(6000);
  expect(card.state.playlistEntries.map((entry: any) => [entry.patternId, entry.dwellSeconds])).toEqual([['fire', 60], ['hearth', 300], ['deep-sea', 300], ['fairy-lights', 300], ['mine-1', 300]]);
  expect(card.state.playlistPlaying).toBe(true);
  await expect(page.locator('.active-strip .kicker')).toHaveText('Playlist playing');
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, 'card-4-playing');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await shot(page, 'card-5-fade');

  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.locator('#active-name')).toHaveText('Hearth');
  await expect(page.locator('.pl-row[data-now]')).toContainText('Hearth');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  // Playing what is already on the card writes nothing.
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  expect(saves(card)).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a playlist changed on the website shows here, and is not written over without a word', async ({ page }) => {
  const card = await openCard(page);
  const website = async (seconds: number) => {
    const held = await page.evaluate(async () => (await fetch('/api/client-playlist')).json());
    await page.evaluate(async ([h, s]: any) => fetch('/api/client-playlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedCardId: h.cardId, expectedRevision: h.revision, enabled: true, fadeMs: 2000, entries: [{ patternId: 'aurora', dwellSeconds: s }, { patternId: 'fire', dwellSeconds: s }] }) }), [held, seconds]);
  };
  await website(120);
  await page.getByRole('tab', { name: 'Playlist' }).click();
  await expect.poll(() => names(page)).toEqual(['Aurora', 'Fire']);
  await page.getByRole('button', { name: 'Remove Fire' }).click();
  await website(600);
  // The open page says so by itself, and the first press after an even newer change still writes nothing.
  await expect(page.getByRole('status').filter({ hasText: 'changed somewhere else' })).toBeVisible({ timeout: 10000 });
  await website(900);
  await page.getByRole('button', { name: 'Save and play' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'changed somewhere else' })).toBeVisible();
  expect(card.state.playlistEntries).toHaveLength(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('How long Aurora plays')).toHaveValue('900');
  // With nothing unsaved, a change made elsewhere simply shows.
  await website(300);
  await expect(page.getByLabel('How long Aurora plays')).toHaveValue('300', { timeout: 10000 });
});
