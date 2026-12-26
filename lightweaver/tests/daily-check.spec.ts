// "Checks once a day" in Studio: turned on beside the piece, followed from far
// away, and one plain line for the person who lives with it.
// Contract: docs/card-daily-check.md, "What Studio shows".
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './studioTest';

import { openCardHome } from './harness/cardHomeSetup';
import { cardState } from './harness/cardStates';
import { LibraryFixture, portable } from './harness/libraryFixture';
import { useOwnerLayout } from './harness/ownerLayout';
import { createPracticeCard } from './harness/practiceTiming';

const CARD = 'lw-b0fe81f61b44';
const RELEASE = JSON.parse(readFileSync(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8')).buildNumber as number;
const SHOTS = process.env.LW_DAILY_SHOTS;
if (SHOTS) test.use({ deviceScaleFactor: 2, viewport: { width: 1280, height: 860 } });
test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

async function shot(page: Page, name: string, target?: any) {
  if (!SHOTS) return;
  for (const theme of ['dark', 'daylight']) {
    await page.evaluate(value => { if (value === 'dark') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = value; }, theme);
    await page.waitForTimeout(250);
    await (target || page).screenshot({ path: `${SHOTS}/${name}-${theme === 'dark' ? 'dark' : 'light'}.png` });
  }
}

const HOUR = 3600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const checks = (changes: Record<string, unknown> = {}) => ({
  on: true, turnedOnAt: ago(200), askedAt: ago(5), nextAt: ago(-19), build: RELEASE, version: '1.9.1', canSelfInstall: false, waiting: null, inTheWay: [],
  looks: 'holds', software: null, softwareStatus: 'none', last: null, trouble: null, needsBuild: false, ...changes,
});

function austin(role: 'owner' | 'worker' = 'owner') {
  const fixture = new LibraryFixture(role);
  const place = fixture.seedPlace('Austin');
  const pieces = ['Left', 'Middle', 'Right'].map((name, position) => {
    const project = fixture.seed(name, { revisions: [portable(name), portable(name)] });
    return fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, cardId: position ? `lw-00000000000${position}` : CARD, position, publishedRevision: 2, installedRevision: 1, seenAt: ago(30) });
  });
  return { fixture, place, pieces };
}

const listed = (page: Page, name: string) => page.getByTestId('artwork-row').filter({ has: page.locator('strong', { hasText: name }) });

test('the switch gives the connected card its way to ask, keeps nothing, and ends it again', async ({ page }) => {
  const { fixture, pieces: [left] } = austin();
  const { card } = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true } as any, { timing: 'fast', cardId: CARD });
  const state = card.state as any;
  state.dailyCheckSupported = true;
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);

  const box = page.getByTestId('daily-check');
  const toggle = box.getByRole('switch', { name: 'Checks once a day' });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 60_000 });
  await expect(toggle).toBeEnabled({ timeout: 60_000 });
  await expect(box).toContainText('You need not be near it');
  await shot(page, 'card-home-off');
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(box).toContainText('It asks for the first time a few minutes after it is on.');
  expect(state.dailyCheckToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await shot(page, 'card-home-on');
  // The browser forgets it at once.
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.documentElement.outerHTML);
  expect(kept).not.toContain(state.dailyCheckToken);
  // One main button on the page, as before.
  expect(await box.locator('.btn.primary').count()).toBe(0);

  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(() => state.dailyCheckToken).toBe(null);
  expect(fixture.dailyChecks.has(left.id)).toBe(false);
});

test('a card that does not take it leaves the switch off, and an older card says what it needs', async ({ page }) => {
  const { fixture, pieces: [left] } = austin('worker');
  const { card } = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true } as any, { timing: 'fast', cardId: CARD });
  const state = card.state as any;
  state.dailyCheckSupported = true;
  await fixture.install(page);
  await card.install(page);
  await page.route('**/api/daily-check', async (route, request) => {
    if (request.method() !== 'POST' || request.url().includes('/api/library/')) return route.fallback();
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'storage' }), headers: { 'access-control-allow-origin': '*' } });
  });
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 60_000 });
  const toggle = page.getByTestId('daily-check-switch');
  await expect(toggle).toBeEnabled({ timeout: 60_000 });
  await toggle.click();
  await expect(page.getByTestId('daily-check-message')).toContainText('The card did not take this');
  await expect(toggle).not.toBeChecked();
  expect(fixture.dailyChecks.has(left.id)).toBe(false);

  state.dailyCheckSupported = false;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 60_000 });
  await expect(page.getByTestId('daily-check')).toContainText('needs a card update', { timeout: 60_000 });
  await expect(toggle).toBeDisabled();
  await shot(page, 'card-home-old-card', page.getByTestId('daily-check'));
});

test('from far away: when each piece asked, what goes tonight, and who is in the way', async ({ page }) => {
  const { fixture, pieces: [left, middle, right] } = austin();
  const goes = { kind: 'project', staged: true, switchAt: null, pieces: 3, revision: 2, ownLooks: false };
  const late = ago(24 * 5);
  fixture.dailyChecks.set(left.id, checks({ askedAt: late, looks: 'ready', waiting: { ...goes, staged: false } }));
  fixture.dailyChecks.set(middle.id, checks({ looks: 'ready', waiting: goes, inTheWay: [{ id: left.id, name: 'Left', why: 'silent', askedAt: late }] }));
  fixture.dailyChecks.set(right.id, checks({ looks: 'problem', problem: 'recordings' }));
  await fixture.install(page);
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  await expect(listed(page, 'Left').getByTestId('artwork-daily')).toContainText('Not heard since');
  await expect(listed(page, 'Middle').getByTestId('artwork-daily')).toHaveText(/^Left has not asked since \w+, so the others are waiting\.$/);
  await expect(listed(page, 'Right').getByTestId('artwork-daily')).toContainText('has recordings');
  await shot(page, 'list');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Middle' }).click();
  await expect(page.getByTestId('daily-check')).toContainText('Left has not asked since');
  await page.getByTestId('daily-check').scrollIntoViewIfNeeded();
  await shot(page, 'editor');
  await page.goto(`/#screen=layout&home=artworks&of=${middle.id}`);
  const box = page.getByTestId('daily-check');
  await expect(box.getByTestId('daily-check-line').first()).toContainText('Last asked');
  await box.scrollIntoViewIfNeeded();
  await shot(page, 'piece-page');
  // Turning it off works from anywhere.
  await box.getByRole('switch').click();
  await expect(box.getByRole('switch')).not.toBeChecked();
  await expect(box.getByRole('switch')).toBeDisabled();
  await expect(box).toContainText('Connect this piece’s card to turn this on.');
  expect(await page.getByTestId('piece-page').innerText()).not.toMatch(/—|token|install/i);
});

test('card software is sent only by an owner who confirms, to one piece, and can be stopped', async ({ page }) => {
  const { fixture, pieces: [left, middle] } = austin();
  fixture.dailyChecks.set(left.id, checks({ build: RELEASE - 100, canSelfInstall: true }));
  fixture.dailyChecks.set(middle.id, checks({ build: RELEASE - 100 }));
  await fixture.install(page);
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  const button = listed(page, 'Left').getByTestId('artwork-send-software');
  await expect(button).toHaveText(`Send card software ${RELEASE}`, { timeout: 60_000 });
  await expect(page.getByTestId('artwork-send-software')).toHaveCount(1);
  await shot(page, 'list-software');
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', dialog => { asked.push(dialog.message()); void (answer ? dialog.accept() : dialog.dismiss()); });
  await button.click();
  expect(fixture.dailyChecks.get(left.id)!.software).toBe(null);
  answer = true;
  await button.click();
  await expect(button).toHaveCount(0);
  expect(asked[1]).toContain(`Send card software ${RELEASE} to Left?`);
  expect(fixture.dailyChecks.get(left.id)!.software).toBe(RELEASE);
  await page.goto(`/#screen=layout&home=artworks&of=${left.id}`);
  await page.getByTestId('daily-check').scrollIntoViewIfNeeded();
  await shot(page, 'piece-page-software', page.getByTestId('daily-check'));
  await page.getByTestId('daily-check-software-stop').click();
  await expect(page.getByTestId('daily-check-software')).toBeVisible();
  expect(fixture.dailyChecks.get(left.id)!.software).toBe(null);
});

test('Studio prepares what was sent by itself, and only once', async ({ page }) => {
  const { fixture, pieces: [left] } = austin();
  fixture.dailyChecks.set(left.id, checks({ looks: 'unprepared', needsBuild: true, prepare: '0.aaaaaaaaaaaaaaaa' }));
  fixture.dailyEvidence.set(left.id, {
    on: true, needsBuild: true, cardId: CARD, revision: 2, ownerSetVersion: 0, evidenceKey: 'aaaaaaaaaaaaaaaa',
    evidence: { capabilities: {}, limits: {}, outputs: [], ledType: 'WS2815', maxMilliamps: 2000, piece: { id: 'lwproj-left' } },
  });
  await fixture.install(page);
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => fixture.dailyBuilds.length, { timeout: 20_000 }).toBe(1);
  expect(Object.keys(fixture.dailyBuilds[0])).toEqual(expect.arrayContaining(['revision', 'ownerSetVersion', 'evidenceKey']));
  expect(fixture.dailyBuilds[0].revision).toBe(2);
  expect(fixture.dailyBuilds[0].config.piece.id).toBe('lwproj-left');
  await expect(listed(page, 'Left').getByTestId('artwork-daily')).toContainText('Version 2 arrives');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(listed(page, 'Left')).toBeVisible();
  expect(fixture.dailyBuilds).toHaveLength(1);
});

test('the person who lives with a piece reads one plain line, and nothing to press', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  const project = fixture.seed('Shared piece');
  const place = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, publishedRevision: 1, installedRevision: 1 });
  const tree = fixture.seedArtwork({ name: 'Tree', placeId: place.id, projectId: project.id, position: 1, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { placeId: place.id });
  fixture.dailyChecks.set(lotus.id, { on: true, line: 'tonight', needsBuild: false });
  fixture.dailyChecks.set(tree.id, { on: true, line: 'up-to-date', needsBuild: false });
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-piece-daily')).toHaveText(['New looks arrive tonight', 'Up to date']);
  await shot(page, 'your-pieces');
  await page.getByTestId('your-pieces-row').first().getByRole('button').first().click();
  await page.getByRole('link', { name: 'Settings and updates' }).click();
  await expect(page.getByTestId('customer-piece-daily')).toHaveText('New looks arrive tonight');
  await expect(page.getByTestId('daily-check')).toHaveCount(0);
  await shot(page, 'customer-piece');
});
