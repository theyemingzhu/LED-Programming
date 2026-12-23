import { test, expect } from '@playwright/test';

// Paint live: draw light on the Layout canvas, record it as a take, and the
// take becomes an Add light overlay on the open arrangement (lib/paintTake.js).

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function openArrange(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

test('Paint live records a drag as a take and adds it as an Add light overlay', async ({ page }) => {
  await openArrange(page);
  await page.getByTestId('layout-tool-paint').click();

  // The mode: Paint live is a tool, and its options take over the Control bar.
  await expect(page.getByTestId('paint-live-touch')).toBeVisible();
  await expect(page.getByTestId('layout-tool-paint')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('control-bar-slot').getByTestId('paint-live-dock')).toBeVisible();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.locator('.la.mode-draw')).toHaveClass(/la--paint-live/);
  await expect(page.getByTestId('paint-fold-4')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('paint-fold-6').click();
  await page.getByTestId('paint-colour-amber').click();

  const surface = page.getByTestId('paint-live-surface');
  const box = (await surface.boundingBox())!;
  const view = page.viewportSize()!;
  const cx = view.width / 2;
  const cy = view.height / 2;

  await page.getByTestId('paint-live-rec').click();
  await expect(page.getByTestId('paint-live-rec')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(cx - 120, cy);
  await page.mouse.down();
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(cx - 120 + step * 20, cy + Math.sin(step / 2) * 40);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  expect(box.width).toBeGreaterThan(0);
  await page.getByTestId('paint-live-rec').click();

  // A new overlay row "Take 1", Add light, and the take is in the autosave.
  await expect(page.getByTestId('paint-live-rec')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('paint-live-done').click();
  await expect(page.getByTestId('paint-live-touch')).toHaveCount(0);
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '1');
  await expect(page.getByTestId('overlay-name-o1')).toHaveText('Take 1');
  await expect(page.getByTestId('overlay-row-o1')).toHaveAttribute('data-blend', 'add');
  await expect.poll(async () => {
    const groupings = (await saved(page))?.layout?.groupings;
    const take = groupings?.takes?.take1;
    const overlay = groupings?.groupings?.[0]?.overlays?.[0];
    return take && overlay && [take.name, take.fold, take.colour.join(','), take.events[0].kind, overlay.picture.mode, overlay.picture.takeId, overlay.picture.fold, overlay.blend];
  }).toEqual(['Take 1', 6, '255,176,64', 'stroke', 'take', 'take1', 6, 'add']);

  // The take is in Yours, ready to drag onto the artwork, and its fold and rhythm can be changed.
  await page.getByTestId('dock-tab-overlays').click();
  await expect(page.getByTestId('pattern-takes')).toBeVisible();
  await expect(page.getByTestId('placed-swatch-take-take1')).toBeVisible();
  await expect(page.getByTestId('take-fold-6')).toHaveAttribute('aria-pressed', 'true');

  // A second take: a tap and a press and hold, kept beside the first.
  await page.getByTestId('layout-tool-paint').click();
  await page.getByTestId('paint-live-rec').click();
  // The drawer of pictures is open now, so the canvas is a little shorter.
  const now = (await page.getByTestId('layout-stage').boundingBox())!;
  const [mx, my] = [now.x + now.width / 2, now.y + now.height / 2];
  await page.mouse.click(mx + 60, my + 40);
  await page.mouse.move(mx - 80, my - 40);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.getByTestId('paint-live-rec').click();
  await page.getByTestId('paint-live-done').click();
  await expect(page.getByTestId('overlay-name-o2')).toHaveText('Take 2');
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.takes?.take2?.events.map((event: any) => event.kind)).toEqual(['tap', 'hold']);
});
