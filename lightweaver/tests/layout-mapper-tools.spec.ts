import { test, expect } from '@playwright/test';
// The LED map export that used to live only in the Mapper: Layout's Specs
// panel downloads it for WLED, coordinate mappers, FastLED and spreadsheets.
test('Layout Specs downloads the LED map in all four formats', async ({ page }) => {
  await page.goto('/#screen=layout');
  await page.getByRole('button', { name: 'Create Line' }).click();
  await page.getByTestId('layout-specs-trigger').click();
  const panel = page.getByTestId('led-map-export');
  await panel.locator('summary').click();
  await expect(page.getByTestId('led-map-order')).toContainText('LEDs');
  const files: Record<string, string> = {};
  for (const key of ['wled', 'coords', 'fastled', 'csv']) {
    const download = page.waitForEvent('download');
    await page.getByTestId(`led-map-${key}`).click();
    const file = await download;
    files[key] = file.suggestedFilename();
    const text = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
    if (key === 'wled') {
      const map = JSON.parse(text);
      expect(map.map.length).toBe(map.width * map.height);
      expect(map.map.filter((value: number) => value !== -1).length).toBeGreaterThan(0);
    }
    if (key === 'coords') expect(JSON.parse(text).map.length).toBeGreaterThan(0);
    if (key === 'fastled') expect(text).toContain('const Point ledCoords[');
    if (key === 'csv') expect(text.startsWith('index,x,y')).toBe(true);
  }
  expect(files.wled).toBe('ledmap.json');
});

const mapperSave = {
  format: 'lightweaver.mapper-project', schemaVersion: 3, version: 3,
  svgSource: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="ring"><path d="M10 50 L90 50"/></g></svg>',
  strips: [{ id: 'saved-path', name: 'Saved path', pathData: 'M10 50 L90 50', pixelCount: 6, color: '#06d6a0' }],
  patterns: [{ id: 'green', name: 'Green', code: 'return {r:0,g:255,b:0};' }], activePatternId: 'green',
};

test('Layout Import opens a Mapper save file as artwork and strips', async ({ page }) => {
  await page.goto('/#screen=layout');
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import SVG' }).first().click();
  await (await picker).setFiles({ name: 'piece.mapper.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mapperSave)) });
  await expect.poll(() => page.evaluate(() => {
    const layout = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout || {};
    const strip = (layout.strips || []).find((s: any) => s.name === 'Saved path');
    return strip ? [strip.pixels.length, (layout.svgText || '').includes('M10 50')] : null;
  })).toEqual([6, true]);
});

test('Preview offers Facing and Coverage', async ({ page }) => {
  await page.goto('/#screen=layout');
  await page.getByRole('button', { name: 'Create Line' }).click();
  const coverage = page.getByTestId('layout-preview-coverage');
  if (!(await coverage.isVisible())) await page.locator('.la-preview-trigger').click();
  await coverage.click();
  await expect(coverage).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('layout-preview-facing').click();
  await expect(page.getByTestId('layout-preview-facing')).toHaveAttribute('aria-pressed', 'true');
});
