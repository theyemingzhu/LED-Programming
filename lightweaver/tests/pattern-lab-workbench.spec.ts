import { test, expect } from '@playwright/test';

// The laptop layout of Pattern Lab. Each check is a fault the screen really
// had: bars stacked above the lights, a box lying over them, and two action
// bars lying over the side panel's own content.

const box = async (page: any, selector: string) => (await page.locator(selector).first().boundingBox())!;
const overlaps = (a: any, b: any) =>
  a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?:lightweaver\.local|192\.168\.|10\.)/, route => route.abort());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=pattern-lab', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('pattern-lab-views')).toBeVisible();
});

test('one toolbar row holds the steps and the card verdict, and the lights get the rest', async ({ page }) => {
  const toolbar = await box(page, '[data-testid="pattern-lab-toolbar"]');
  const verdict = await box(page, '[data-testid="pattern-lab-verdict"]');
  expect(toolbar.height).toBeLessThanOrEqual(46);
  expect(verdict.y).toBeGreaterThanOrEqual(toolbar.y);
  expect(verdict.y + verdict.height).toBeLessThanOrEqual(toolbar.y + toolbar.height + 1);

  // Everything between the toolbar and the lights is one slim name bar.
  const stage = await box(page, '.plab-stage');
  expect(stage.y - (toolbar.y + toolbar.height)).toBeLessThanOrEqual(36);
  expect(stage.height).toBeGreaterThanOrEqual(640);
});

test('Live preview sits in the view row, never over the lights', async ({ page }) => {
  const live = page.locator('.plab-live-preview');
  await expect(live).toBeVisible();
  expect(overlaps(await box(page, '.plab-live-preview'), await box(page, '.plab-stage'))).toBe(false);
  await expect(page.locator('.plab-view-controls .plab-live-preview')).toHaveCount(1);
});

test('the action row is below the panel content, not on top of it', async ({ page }) => {
  const footer = await box(page, '[data-testid="pattern-lab-primary-actions"]');
  const scroller = await box(page, '.plab-sheet-scroll');
  expect(overlaps(footer, scroller)).toBe(false);
  expect(footer.height).toBeLessThanOrEqual(48);
  await expect(page.getByTestId('pattern-lab-use-in-project-promoted').getByRole('button')).toBeVisible();
  await expect(page.getByRole('button', { name: /Save draft|Update draft/ }).first()).toBeVisible();
});

test('a color journey folds like a step and opens again from its title row', async ({ page }) => {
  const ribbon = page.getByTestId('color-journey-ribbon');
  await expect(ribbon).toBeVisible();
  await page.getByRole('navigation', { name: 'Pattern Lab workflow' }).getByRole('button', { name: 'Evolve' }).click();
  await expect(ribbon).toBeHidden();
  await page.getByRole('heading', { name: 'Shape the color journey' }).click();
  await expect(ribbon).toBeVisible();
});

// The phone layout. Faults it had: steps shown as four unnamed icons, a
// heading row that only said "Pattern inspector", lights squeezed to a strip,
// and Add to Looks missing until the sheet was pulled all the way up.
test('on a phone the steps are named, the lights get the room, and Add to Looks is always in reach', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('pattern-lab-sheet-handle')).toBeVisible();
  await expect(page.getByTestId('pattern-lab-screen')).toHaveAttribute('data-sheet-detent', 'peek');

  const toolbar = await box(page, '[data-testid="pattern-lab-toolbar"]');
  expect(toolbar.height).toBeLessThanOrEqual(46);
  for (const name of ['Choose', 'Edit', 'Evolve', 'Add to Looks']) {
    await expect(page.locator('.plab-workflow-label', { hasText: name })).toBeVisible();
  }

  const stage = await box(page, '.plab-stage');
  expect(stage.height).toBeGreaterThanOrEqual(220);

  // The sheet starts with its grabber, and Close shares that row.
  const handle = await box(page, '[data-testid="pattern-lab-sheet-handle"]');
  const close = await box(page, '.plab-drawer-close');
  expect(close.y).toBeGreaterThanOrEqual(handle.y - 1);
  expect(close.y + close.height).toBeLessThanOrEqual(handle.y + handle.height + 1);

  const add = page.locator('#plab-add-to-patterns');
  await expect(add).toBeVisible();
  const sheet = await box(page, '#plab-controls-drawer');
  const addBox = (await add.boundingBox())!;
  expect(addBox.y + addBox.height).toBeLessThanOrEqual(sheet.y + sheet.height + 1);
  expect(await page.locator('#plab-controls-drawer').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
