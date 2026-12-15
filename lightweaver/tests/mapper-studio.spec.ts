import { test, expect } from '@playwright/test';
// The Mapper screen was retired on 15 Dec 2026. Its useful parts live in
// Layout (LED map export, Faces, Facing and Coverage, opening Mapper saves:
// tests/layout-mapper-tools.spec.ts). An old link still lands somewhere useful.
test('the old Mapper address opens Layout without contacting a card', async ({ page }) => {
  const writes: string[] = [];
  await page.route('http://lightweaver.local/**', async route => { if (route.request().method() !== 'GET') writes.push(route.request().url()); await route.abort(); });
  await page.goto('/#screen=mapper');
  await expect(page).toHaveURL(/screen=layout/);
  await expect(page.getByRole('button', { name: 'Import SVG' }).first()).toBeVisible();
  await expect(page.locator('iframe[title="LED Mapper"]')).toHaveCount(0);
  expect(writes).toEqual([]);
});
