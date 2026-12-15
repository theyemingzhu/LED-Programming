import { test, expect } from '@playwright/test';
import { openFence, brightness, mean, saved } from './harness/soundFence';

// "Sound across layers" in the Comps menu: the layers that play their own look
// each answer one part of the sound, and "Sound off for all layers" undoes it.

async function threeLayers(page: any) {
  await openFence(page);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const layer = (id: string, name: string, ids: number[], swatchId: string) => ({ id, name, mirrorOf: null, look: { swatchId }, children: ids.map(n => ({ stripId: `strip-${n}` })) });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Fence', seeded: true, stripLooks: {}, layers: [
      layer('l1', 'Left', [1, 2, 3], 'warm-white'), layer('l2', 'Middle', [4, 5, 6], 'warm-white'), layer('l3', 'Right', [7, 8], 'warm-white'),
    ] }] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layer-row-l3')).toBeVisible();
}

const openMenu = async (page: any) => { await page.getByTestId('grouping-menu').click(); await expect(page.getByTestId('grouping-menu-list')).toBeVisible(); };
const shot = process.env.LW_SPREAD_SHOT || '';
test.use({ deviceScaleFactor: shot ? 2 : 1 });

test('Sound across layers gives each player layer a mark, a different band each, and Sound off removes them', async ({ page }) => {
  await threeLayers(page);
  await expect(page.getByTestId('sound-mark')).toHaveCount(0);
  await openMenu(page);
  await expect(page.getByTestId('sound-spread')).toHaveText('Sound across layers');
  await expect(page.getByTestId('sound-spread-off')).toHaveAttribute('aria-disabled', 'true');
  if (shot) { await page.setViewportSize({ width: 1440, height: 900 }); await page.screenshot({ path: shot.replace('.png', '-menu.png') }); }
  await page.getByTestId('sound-spread').click();
  for (const id of ['l1', 'l2', 'l3']) await expect(page.getByTestId(`layer-effect-${id}`).getByTestId('sound-mark')).toHaveCount(1);
  const bandsNow = async () => {
    const record = (await saved(page)).layout.groupings;
    return ['l1', 'l2', 'l3'].map(id => {
      const swatchId = record.groupings[0].layers.find((layer: any) => layer.id === id).look.swatchId;
      const react = record.swatches[swatchId]?.react;
      if (!react) return 'none';
      return typeof react === 'string' ? react : ['bass', 'mid', 'high'].filter(band => react[band].to === 'glow').join();
    });
  };
  await expect.poll(bandsNow).toEqual(['pulse', 'mid', 'high']);
  if (shot) await page.screenshot({ path: shot });

  // Undo is one step (Layout has history); redo goes back.
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('sound-mark')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(bandsNow).toEqual(['pulse', 'mid', 'high']);

  // Running it again changes nothing.
  const before = JSON.stringify((await saved(page)).layout.groupings);
  await openMenu(page);
  await page.getByTestId('sound-spread').click();
  await page.waitForTimeout(400);
  expect(JSON.stringify((await saved(page)).layout.groupings)).toBe(before);

  await openMenu(page);
  await page.getByTestId('sound-spread-off').click();
  await expect.poll(bandsNow).toEqual(['none', 'none', 'none']);
  await expect(page.getByTestId('sound-mark')).toHaveCount(0);
});

test('with the Beat test sound every layer reacts, the bass layer on the beat and the high layer between beats', async ({ page }) => {
  await threeLayers(page);
  await page.getByTitle('Turn the light preview on or off').click();
  await openMenu(page);
  await page.getByTestId('sound-spread').click();
  for (const id of ['l1', 'l2', 'l3']) await expect(page.getByTestId(`layer-effect-${id}`).getByTestId('sound-mark')).toHaveCount(1);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('sound-test').click();
  await expect(page.getByTestId('sound-test')).toHaveAttribute('data-test-kind', 'beat');
  await page.waitForTimeout(2000);
  const seen: Record<string, number[]> = { a: [], b: [], c: [] };
  const t0 = Date.now();
  while (Date.now() - t0 < 3500) {
    seen.a.push(mean(await brightness(page, 'strip-1')));
    seen.b.push(mean(await brightness(page, 'strip-5')));
    seen.c.push(mean(await brightness(page, 'strip-8')));
    await page.waitForTimeout(50);
  }
  const swing = (values: number[]) => Math.max(...values) / Math.max(1, Math.min(...values));
  test.info().annotations.push({ type: 'swing', description: `bass ${swing(seen.a).toFixed(2)} mid ${swing(seen.b).toFixed(2)} high ${swing(seen.c).toFixed(2)}` });
  expect(swing(seen.a)).toBeGreaterThan(1.25);
  expect(swing(seen.c)).toBeGreaterThan(1.1);
  // The beat holds the mids steady (mid is a constant 0.2), so the mid layer moves least.
  expect(swing(seen.b)).toBeLessThan(swing(seen.a));
  // The bass layer's brightest moment is not the high layer's: they follow different parts.
  const at = (values: number[]) => values.indexOf(Math.max(...values));
  expect(at(seen.a)).not.toBe(at(seen.c));
});
