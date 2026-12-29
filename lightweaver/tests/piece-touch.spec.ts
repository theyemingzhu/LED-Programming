import { expect, test, type Page } from '@playwright/test';

// One lit piece on Layout and Patterns, and a click on a part that opens its
// pattern, speed and brightness beside it (PieceTouch.jsx, PartPopover.jsx).
test.use({ viewport: { width: 1440, height: 900 } });

const petal = (n: number) => { const a = n * Math.PI / 4, x = 200 + 120 * Math.cos(a), y = 200 + 120 * Math.sin(a); return `<circle cx="${x}" cy="${y}" r="32"/>`; };
const ART = `<svg xmlns="http://www.w3.org/2000/svg" width="1200mm" height="1200mm" viewBox="0 0 400 400"><g id="Ring"><circle cx="200" cy="200" r="190"/></g><g id="Petals">${Array.from({ length: 8 }, (_, n) => petal(n)).join('')}</g><g id="Inner">${Array.from({ length: 6 }, (_, n) => `<circle cx="${200 + 45 * Math.cos(n * Math.PI / 3)}" cy="${200 + 45 * Math.sin(n * Math.PI / 3)}" r="14"/>`).join('')}</g></svg>`;

async function importPiece(page: Page) {
  await page.addInitScript(() => localStorage.setItem('lw_layout_owner_mode', '1'));
  await page.goto('/#screen=layout');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Import SVG').first().click()]);
  await chooser.setFiles({ name: 'petals.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(ART) });
  await expect(page.locator('[data-strip-hit]')).toHaveCount(15);
  await expect(page.getByTestId('show-arrived')).toBeVisible();
}
const noShow = (page: Page) => page.getByTestId('show-none').click();
const open = (page: Page, screen: string) => page.evaluate(name => { window.location.hash = `#screen=${name}`; }, screen);

test('the six shows play on the piece', async ({ page }) => {
  await importPiece(page);
  await page.getByTestId('show-all').click();
  await expect.poll(() => page.locator('[data-testid="make-show"] .shw-moods canvas').evaluateAll(list => list.map(canvas => {
    const { width, height } = canvas as HTMLCanvasElement;
    const data = (canvas as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height).data;
    return data.some((value, index) => index % 4 !== 3 && value > 40);
  })), { timeout: 15_000 }).toEqual([true, true, true, true, true, true]);
});

test('touch a petal on Patterns, change all eight, and Layout keeps it lit and selected', async ({ page }) => {
  await importPiece(page);
  await noShow(page);
  await open(page, 'pattern');
  await expect(page.getByTestId('patterns-adjust')).toBeVisible();
  await expect(page.getByTestId('hardware-configuration-warning')).toHaveCount(0);

  const box = (await page.getByTestId('pattern-piece-preview').boundingBox())!;
  const scale = Math.min(box.width, box.height);
  // The middle of the petal at the top, where there is no light: still the petal.
  const viewBox = (await page.getByTestId('pattern-piece-preview').getAttribute('data-preview-view-box'))!.split(' ').map(Number);
  const s = Math.min(box.width / viewBox[2], box.height / viewBox[3]);
  const at = (x: number, y: number) => [box.x + (box.width - viewBox[2] * s) / 2 + (x - viewBox[0]) * s, box.y + (box.height - viewBox[3] * s) / 2 + (y - viewBox[1]) * s] as const;
  expect(scale).toBeGreaterThan(200);
  await page.mouse.click(...at(200, 80));
  const part = page.getByTestId('part-popover');
  await expect(part).toBeVisible();
  await expect(page.getByTestId('piece-selection')).toHaveAttribute('data-strips', /^[^,]+$/);
  await part.getByTestId('part-all').click();
  await expect(page.getByTestId('piece-selection')).toHaveAttribute('data-strips', /^([^,]+,){7}[^,]+$/);
  await part.getByTestId('part-swatch-ember').click();
  await expect(part.getByTestId('part-pattern')).toHaveText('Ember');
  await part.getByTestId('part-brightness').fill('0.5');
  await expect(page.getByTestId('adjust-brightness')).toHaveValue('0.5');
  await page.keyboard.press('Escape');
  await expect(part).toHaveCount(0);

  await open(page, 'layout');
  await expect(page.locator('main.body.is-lit')).toBeVisible();
  await expect(page.getByTestId('selected-sleeves').locator('[data-testid^="selected-sleeve-"]')).toHaveCount(8);
  await expect(page.getByTestId('control-bar-look')).toHaveText('Ember');

  // The same panel opens on Layout, for the one strip that is clicked.
  const spot = await page.locator('[data-strip-hit]').nth(3).evaluate(node => {
    const path = node as SVGPathElement, point = path.getPointAtLength(path.getTotalLength() / 3), matrix = path.getScreenCTM()!;
    return [point.x * matrix.a + matrix.e, point.y * matrix.d + matrix.f] as const;
  });
  const keep = page.getByTestId('symmetry-offer-keep');
  if (await keep.isVisible().catch(() => false)) await keep.click();
  await page.mouse.click(...spot);
  await expect(part).toBeVisible();
  await expect(page.getByTestId('selected-sleeves').locator('[data-testid^="selected-sleeve-"]')).toHaveCount(1);
});

test('empty ground on Patterns goes back to the whole piece', async ({ page }) => {
  await importPiece(page);
  await noShow(page);
  await open(page, 'pattern');
  const stage = page.getByTestId('piece-touch');
  await expect(stage).toBeVisible();
  const box = (await stage.boundingBox())!;
  await page.mouse.click(box.x + 6, box.y + 6);
  await expect(page.getByTestId('part-popover')).toHaveCount(0);
  await expect(page.getByTestId('piece-selection')).toHaveCount(0);
});
