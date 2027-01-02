import { test, expect, type Page } from '@playwright/test';
import { useOwnerLayout } from './harness/ownerLayout';

async function openLine(page: Page, pane: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await useOwnerLayout(page);
  await page.goto('/#screen=layout');
  await page.getByTestId('layout-primitive-picker').getByRole('button', {name:'Create line'}).click();
  await page.getByTestId('mode-' + pane).click();
}

test('Arrange names the scope and keeps both creation paths', async ({ page }) => {
  await openLine(page,'arrange');
  await expect(page.getByTestId('comps-empty-new')).toContainText(/New arrangement/i);
  await expect(page.getByTestId('grouping-add')).toBeVisible();
  await expect(page.getByTestId('adjust-only')).toContainText(/strip/i);
  await expect(page.getByTestId('adjust-every')).toContainText(/Aurora/);
  const target = page.getByTestId('arrange-selection');
  await expect(target).toContainText('Line');
  await page.getByTestId('strip-advanced-fold').scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  const tabs = page.getByTestId('arrangement-tabs').getByRole('tab');
  const count = await tabs.count();
  await page.getByTestId('comps-empty-new').click();
  await expect(tabs).toHaveCount(count + 1);
});

test('Wiring keeps exact angles and both ways to divide a strip', async ({ page }) => {
  await openLine(page,'wiring');
  await expect(page.getByTestId('strip-advanced-titlebar')).toContainText(/Strip settings/i);
  await expect(page.getByTestId('sadv-led-count')).toBeVisible();
  await expect(page.getByTestId('sadv-divide')).toBeEnabled();
  await expect(page.getByTestId('sadv-divide-here')).toBeEnabled();
  const angle = page.getByTestId('sadv-facing-angle');
  await angle.fill('73');
  await angle.press('Enter');
  await expect(angle).toHaveValue('73');
  await expect(page.getByTestId('sadv-direction')).toBeVisible();
});

test('Build leads from an empty wood stack to a specific layer', async ({ page }) => {
  await useOwnerLayout(page);
  await page.goto('/#screen=layout');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400mm"><g id="halo" data-name="Halo"><circle cx="200" cy="200" r="150"/></g></svg>';
  await page.locator('input[accept^=".svg"]').first().setInputFiles({
    name: 'halo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg)
  });
  await page.getByTestId('mode-build').click();
  await expect(page.getByTestId('build-choose-wood')).toBeVisible();
  await page.getByTestId('build-choose-wood').click();
  await expect(page.getByTestId('build-fold-selection')).toContainText(/Halo/);
  await expect(page.getByTestId('build-kind-wood')).toBeEnabled();
  await expect(page.getByTestId('build-kind-wood')).toBeFocused();
  await expect(page.getByTestId('build-kind-light')).toHaveAttribute('aria-checked','true');
});

test('Tune offers a working gallery speed without permanent hints', async ({ page }) => {
  await page.goto('/#screen=pattern');
  const tune = page.locator('.pm-tune-pane');
  const slow = tune.getByTestId('look-gallery-pace');
  await expect(slow).toHaveText(/Slow to gallery pace/i);
  const help = tune.getByText('How fast it moves', {exact:true});
  await expect(help).toBeHidden();
  const speed = tune.locator('summary').filter({hasText: /^Speed$/});
  await speed.press('Enter');
  await expect(help).toBeVisible();
  await speed.press('Space');
  await expect(help).toBeHidden();
  await slow.click();
  await expect(slow).toHaveCount(0);
});
