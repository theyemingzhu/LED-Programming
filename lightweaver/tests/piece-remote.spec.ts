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
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=piece(&|$)/);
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

    await page.screenshot({ path: test.info().outputPath(`wp1-${name}-top.png`) });
    expect(await page.getByTestId('piece-remote').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);

    // The stage stays while the looks scroll.
    await page.getByTestId('piece-remote').evaluate(el => { el.scrollTop = 600; });
    expect(await page.getByTestId('piece-remote').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    const stage = (await page.getByTestId('piece-stage').boundingBox())!;
    expect(stage.y).toBeGreaterThanOrEqual(0);
    expect(stage.y + stage.height).toBeLessThanOrEqual(size.height);
    await page.screenshot({ path: test.info().outputPath(`wp1-${name}-scrolled.png`) });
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

test('a piece that is not on this Wi-Fi shows a calm empty state, no placeholders and no dock', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await remote(page, { online: false });
  await expect(page.getByRole('heading', { name: 'Look at Lotus. Is it lit?' })).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: 'Lit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lotus is fine.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'I have new Wi-Fi' })).toBeVisible();
  await expect(page.getByTestId('piece-remote').locator('[class*="placeholder"], [data-testid*="placeholder"]')).toHaveCount(0);
  await expect(page.getByTestId('piece-brightness')).toHaveCount(0);
  await expect(page.getByTestId('piece-playpause')).toHaveCount(0);
  await expect(page.getByTestId('piece-remote')).not.toContainText(/keeper|grant|publish|GPIO|firmware/i);
  await page.screenshot({ path: test.info().outputPath('loop2-notfound-393x852.png') });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.screenshot({ path: test.info().outputPath('loop2-notfound-375x667.png') });
});

test('an iPhone browser shows the looks, never probes the card, and has the piece\'s own page for brightness', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  });
  const page = await context.newPage();
  await page.addInitScript(() => { (window as any).__lwProbingBlocked = true; });
  const { card } = await remote(page);
  // Making and choosing work here; one press sends (owner-iphone.spec.ts).
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('owner-tab-make')).toBeVisible();
  await expect(page.getByTestId('owner-away-send')).toHaveText('Play on Lotus');
  const link = page.getByRole('link', { name: 'Brightness and off' });
  await expect(link).toHaveAttribute('href', /^http:\/\/(lw-0123456789a1\.local|192\.168\.1\.20)\/$/);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByTestId('piece-brightness')).toHaveCount(0);
  expect(card.requests.filter((request: any) => request.path === '/api/status')).toHaveLength(0);
  await page.screenshot({ path: test.info().outputPath('loop2-blocked-393x852.png') });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.screenshot({ path: test.info().outputPath('loop2-blocked-375x667.png') });
  await context.close();
});

test('a maker address a customer types still resolves to an allowed screen', async ({ page }) => {
  await remote(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  // The maker's Patterns is not theirs: it lands on the piece's Card Home, one tab from its Looks.
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card(&|$)/);
  await expect(page.getByTestId('piece-remote')).toHaveCount(0);
  await page.locator('aside.rail').getByRole('button', { name: 'Looks' }).click();
  await expect(page.getByTestId('piece-remote')).toBeVisible();
});

test('desktop: the remote sits beside the same shell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await remote(page);
  await expect(page.getByTestId(`piece-look-${LOOKS[0]}`)).toHaveAttribute('aria-pressed', 'true', { timeout: 30000 });
  await page.screenshot({ path: test.info().outputPath('wp1-1280x800.png') });
});

test('Off and On again from the dock leave brightness alone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { card } = await remote(page);
  const power = page.getByTestId('piece-power');
  await expect(power).toHaveAttribute('aria-label', 'Turn lights off', { timeout: 30000 });
  await power.click();
  await expect(power).toHaveAttribute('aria-label', 'Turn lights on');
  await expect(page.getByTestId('piece-status')).toContainText('Lights off');
  await power.click();
  await expect(power).toHaveAttribute('aria-label', 'Turn lights off');
  expect(controls(card).map((request: any) => request.body)).toEqual([{ blackout: true }, { blackout: false }]);
});
