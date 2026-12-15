// The remote of a piece: a keeper chooses a look, brightness and play/pause on
// their own piece from a phone. Cards are practice cards, as in place-together.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 150000 });

const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const LOOKS = ['ember', 'drift', 'ocean', 'aurora', 'tide', 'moss', 'dusk', 'bloom', 'sunrise', 'glow', 'haze', 'spark', 'wave', 'dawn'];

async function remote(page: Page, { online = true } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Austin piece');
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true,
    patterns: LOOKS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })), currentIndex: 0, currentId: LOOKS[0],
  } as any;
  const { card } = createPracticeCard(spec, { cardId: CARD_ID });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  if (!online) await card.goOffline();
  // Open the piece the way the list does, then land on its remote.
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-row').first().getByRole('button', { name: 'Open Lotus' }).click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card/);
  await page.evaluate(() => { window.location.hash = '#screen=piece'; });
  await expect(page.getByTestId('piece-remote')).toBeVisible();
  return { fixture, card };
}

const controls = (card: any) => card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST');

for (const [name, size, limit] of [['393x852', { width: 393, height: 852 }, 420], ['375x667', { width: 375, height: 667 }, 400]] as const) {
  test(`phone ${name}: looks are in reach, the stage stays, one tap changes the piece`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const { card } = await remote(page);
    const first = page.getByTestId(`piece-look-${LOOKS[0]}`);
    await expect(first).toBeVisible({ timeout: 30000 });
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('piece-status')).toHaveText('On this Wi-Fi');
    expect((await first.boundingBox())!.y).toBeLessThan(limit);

    // Sizes and no sideways scroll.
    for (const id of LOOKS.slice(0, 8)) expect((await page.getByTestId(`piece-look-${id}`).boundingBox())!.height).toBeGreaterThanOrEqual(56);
    for (const id of ['piece-brightness', 'piece-playpause', 'piece-settings']) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(36);
    const room = await page.getByTestId('piece-remote').evaluate(el => ({ s: el.scrollWidth, c: el.clientWidth }));
    expect(room.s).toBeLessThanOrEqual(room.c);

    await page.screenshot({ path: `/mnt/project-files/phone-patterns/after/wp1-${name}-top.png` });
    expect(await page.getByTestId('piece-remote').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);

    // The stage stays while the looks scroll.
    await page.getByTestId('piece-remote').evaluate(el => { el.scrollTop = 600; });
    expect(await page.getByTestId('piece-remote').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    const stage = (await page.getByTestId('piece-stage').boundingBox())!;
    expect(stage.y).toBeGreaterThanOrEqual(0);
    expect(stage.y + stage.height).toBeLessThanOrEqual(size.height);
    await page.screenshot({ path: `/mnt/project-files/phone-patterns/after/wp1-${name}-scrolled.png` });
    await page.getByTestId('piece-remote').evaluate(el => { el.scrollTop = 0; });

    // One tap: exactly one write, the tile is pressed, the card changed.
    const before = controls(card).length;
    await page.getByTestId('piece-look-drift').click();
    await expect(page.getByTestId('piece-look-drift')).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    const sent = controls(card).slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ patternId: 'drift', syncZones: true });
    expect(card.state.currentId).toBe('drift');
    await context.close();
  });
}

test('brightness is sent on release and play pauses the show', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { card } = await remote(page);
  await expect(page.getByTestId('piece-look-ember')).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  const before = controls(card).length;
  await page.getByTestId('piece-brightness').fill('40');
  await expect.poll(() => controls(card).length).toBe(before + 1);
  expect(controls(card).at(-1).body.brightness).toBeCloseTo(0.4, 2);
  await page.getByTestId('piece-playpause').click();
  await expect.poll(() => controls(card).length).toBe(before + 2);
  expect(Object.keys(controls(card).at(-1).body)).toEqual(['playlist']);
});

test('the gear leads to Card Home and back leads to Your pieces', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await remote(page);
  await page.getByTestId('piece-settings').click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card&section=overview/);
  await page.evaluate(() => { window.location.hash = '#screen=piece'; });
  await page.getByRole('link', { name: 'Back to your pieces' }).click();
  await expect(page.getByTestId('your-pieces')).toBeVisible();
});

test('a piece that is not on this Wi-Fi says so, keeps the grid visible but off, and offers Try again', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await remote(page, { online: false });
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('piece-status')).toContainText(/not found|No pieces|could not reach/i);
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();
  await expect(page.getByTestId('piece-look-placeholder').first()).toBeDisabled();
  await expect(page.getByTestId('piece-brightness')).toBeDisabled();
  await expect(page.getByTestId('piece-remote')).not.toContainText(/keeper|grant|publish|GPIO|firmware/i);
});

test('a maker address a customer types still resolves to an allowed screen', async ({ page }) => {
  await remote(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=(piece|pieces)(&|$)/);
  await expect(page.getByTestId('piece-remote')).toBeVisible();
});

test('desktop: the remote sits beside the same shell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await remote(page);
  await expect(page.getByTestId(`piece-look-${LOOKS[0]}`)).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  await page.screenshot({ path: '/mnt/project-files/phone-patterns/after/wp1-1280x800.png' });
});
