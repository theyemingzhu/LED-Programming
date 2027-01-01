import { test, expect, type Page } from '@playwright/test';
import { physicalCardAllowed } from './harness/networkGuard';

// These are layout checks. No hardware, authenticated workspace, or remote origin is needed.
test.beforeEach(async ({ page, baseURL }) => {
  if (physicalCardAllowed || !baseURL) throw new Error('Use the isolated local Studio test server.');
  const local = new URL(baseURL).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== local) return route.abort();
    if (url.pathname === '/api/library/session') return route.fulfill({ status: 204 });
    if (url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test('Card groups everyday readings separately from maintenance on a phone', async ({ page }) => {
  await page.setViewportSize({width: 360, height: 780});
  await page.goto('/#screen=card&section=overview');
  const facts = page.getByTestId('card-facts');
  await expect(facts).toBeVisible();
  for (const name of ['Wiring', 'Output', 'Maintenance']) {
    await expect(facts.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await fits(page);
});

test('Layout groups dimensions and still creates a strip', async ({ page }) => {
  await page.goto('/#screen=layout&mode=draw');
  const picker = page.getByTestId('layout-primitive-picker');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('group', { name: 'Strip dimensions' })).toBeVisible();
  await picker.getByRole('button', { name: 'Create line' }).click();
  await expect(picker).toBeHidden();
  await fits(page);
});

test('Projects keeps browser recovery with the working copy', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=card&home=recent');
  await expect(page.getByTestId('projects-current')).toBeVisible();
  await expect(page.locator('.home-open-now').getByTestId('autosave-status')).toBeVisible();
  await fits(page);
});

test('Find separates looks and tools and can be dismissed with Escape', async ({ page }) => {
  await page.goto('/#screen=card');
  await page.getByTestId('find-open').click();
  for (const name of ['Looks', 'Tools']) {
    await expect(page.getByTestId('find-panel').getByRole('group', { name })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('find-panel')).toBeHidden();
});

test('The look designer has one clear entrance to the variations', async ({ page }) => {
  await page.goto('/#screen=look-design');
  const start = page.getByTestId('look-design-start');
  await expect(start).toBeVisible();
  await expect(start.getByTestId('look-designer-on')).toBeVisible();
  await start.getByRole('button', {name:'Start designing'}).click();
  await expect(page.getByTestId('look-designer-tiles')).toBeVisible();
  await fits(page);
});

test('Patterns confines each assignment palette to a swatch at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=pattern');
  const row = page.locator('.pm-section-entry').first();
  await expect(row).toBeVisible();
  const swatch = row.locator('.pm-section-palette');
  await expect(swatch).toBeVisible();
  await expect(row).toHaveCSS('background-image', 'none');
  expect(await swatch.evaluate(node => node.clientWidth / node.closest('.pm-section-entry')!.clientWidth)).toBeLessThan(0.5);
  await fits(page);
});

test('Discovery presents connection before a pin choice when offline', async ({ page }) => {
  await page.goto('/#screen=discovery');
  await expect(page.getByRole('heading', { name: 'Connect your card first.' })).toBeVisible();
  await fits(page);
});

test('Project cards precede the local working copy in reading order', async ({ page }) => {
  await page.goto('/#screen=card&home=cards');
  const cards = page.getByTestId('home-cards-page');
  await expect(cards).toBeVisible();
  await expect(page.getByTestId('projects-current')).toBeVisible();
  expect(await cards.evaluate(el => Boolean(el.compareDocumentPosition(
    document.querySelector('[data-testid=projects-current]')!
  ) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await fits(page);
});

test('Narrow setup keeps progress readable and the dismiss action compact', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#screen=card&section=overview');
  const steps = page.locator('.sh-guide .sh-progress li');
  await expect(steps).toHaveCount(3);
  const rows = await steps.evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top)));
  expect(new Set(rows).size).toBe(1);
  const dismiss = page.getByTestId('first-run-guide-dismiss');
  await expect(dismiss).toBeVisible();
  expect((await dismiss.boundingBox())!.height).toBeLessThanOrEqual(56);
  await fits(page);
});

test('A narrow Pattern view avoids a one-letter project name', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#screen=pattern');
  const title = page.getByTestId('patterns-artwork-name');
  await expect(page.locator('.pm-section-entry').first()).toBeVisible();
  const bounds = await title.boundingBox();
  if (bounds && bounds.width > 1) expect(bounds.width).toBeGreaterThan(65);
  await expect(page.getByText('Untitled Project', {exact: true}).filter({visible:true}).first()).toBeVisible();
  await fits(page);
});
