import { test, expect } from './studioTest';

test('phone: the piece stays in view while the pattern grid scrolls, and Tune leads to Speed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const speed = page.getByTestId('look-speed-slider');
  await expect(speed).toBeVisible();
  await page.locator('.pm-cards').evaluate((node) => { node.scrollIntoView({ block: 'end' }); });
  await page.mouse.wheel(0, 800);
  await expect(page.getByTestId('pattern-project-preview')).toBeInViewport();
  await page.locator('.pm-cards').evaluate((node) => { node.closest('main')?.scrollTo(0, 0); node.ownerDocument.scrollingElement?.scrollTo(0, 0); });
  await page.getByRole('button', { name: 'Tune', exact: true }).or(page.getByRole('link', { name: 'Tune', exact: true })).first().click();
  await expect(speed).toBeInViewport();
});

test('desktop: Color pane stays while the grid scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.locator('.pm-cards').evaluate((node) => { node.scrollIntoView({ block: 'end' }); });
  await page.mouse.wheel(0, 1200);
  await expect(page.getByTestId('look-speed-slider')).toBeInViewport();
  await expect(page.getByTestId('look-brightness-slider')).toBeInViewport();
  await expect(page.getByTestId('look-hue-slider')).toBeInViewport();
});
