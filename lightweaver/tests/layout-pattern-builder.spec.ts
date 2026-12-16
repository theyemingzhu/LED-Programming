import { test, expect } from '@playwright/test';

// Pattern Builder: New pattern makes a built pattern on the selected layer and
// opens Pattern options; starters, colours and layers change the one swatch the
// layer plays. A coded pattern's "Build from this" moves its users onto a new
// built pattern.

async function openLayout(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.locator('.lyr-row', { hasText: 'GPIO 16' }).first().click();
  await expect(page.getByTestId('pattern-new')).toBeVisible();
}

const builtRecipes = (page: any) => page.evaluate(() => {
  const saved = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
  const text = JSON.stringify(saved);
  return (text.match(/"built:[0-9a-z]{10}"/g) || []).length;
});

test('New pattern puts a built pattern on the layer and every edit keeps the same swatch', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  await expect(page.getByTestId('pattern-name')).toHaveText('My pattern');
  await expect(builder.locator('.pb-row')).toHaveCount(3);

  // A starter replaces the whole pattern.
  await builder.getByTestId('builder-starter-starfield').click();
  await expect(builder.locator('.pb-row')).toHaveCount(2);
  await expect(builder.getByTestId('builder-kind-1')).toHaveValue('sparkle');

  // Add a layer, change its kind, travel and size.
  await builder.getByTestId('builder-layer-add').click();
  await builder.getByTestId('builder-add-wave').click();
  await expect(builder.locator('.pb-row')).toHaveCount(3);
  await expect(builder.getByTestId('builder-layer-add')).toHaveCount(0);
  await builder.getByTestId('builder-travels-both').click();
  await expect(builder.getByTestId('builder-travels-both')).toHaveAttribute('aria-pressed', 'true');
  await builder.getByTestId('builder-size').fill('80');
  await expect(builder.getByTestId('builder-softness')).toBeVisible();

  // Colours: add a stop and pick a colour set.
  const stops = builder.locator('[data-testid^="builder-stop-"][aria-label^="Colour"]');
  const count = await stops.count();
  await builder.getByTestId('builder-stop-add').click();
  await expect(stops).toHaveCount(count + 1);
  await builder.getByTestId('builder-gradient-tide').click();
  await expect(stops).toHaveCount(5);

  // Remove a layer.
  await builder.getByTestId('builder-layer-remove-2').click();
  await expect(builder.locator('.pb-row')).toHaveCount(2);

  await builder.getByTestId('swatch-done').click();
  await expect(builder).toHaveCount(0);
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(1);
  await expect(page.getByTestId('pattern-name')).toHaveText('My pattern');
  await expect.poll(() => builtRecipes(page), { timeout: 8000 }).toBeGreaterThan(0);

  // Double-click opens it again on the same swatch.
  await page.locator('[data-testid^="swatch-s"]').dblclick();
  await expect(page.getByTestId('pattern-builder')).toBeVisible();
  await expect(page.getByTestId('pattern-builder').locator('.pb-row')).toHaveCount(2);
});

test('Build from this turns a coded pattern on the layer into a built one', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-swatch-aurora').click();
  await page.getByTestId('pattern-swatch-aurora').dblclick();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
  await page.getByTestId('swatch-build').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  await expect(builder.getByTestId('swatch-name')).toHaveValue(/built$/);
  await expect(page.getByTestId('pattern-name')).toHaveText(/built$/);
  await builder.getByTestId('builder-surprise').click();
  await page.keyboard.press('Escape');
  await expect(builder).toHaveCount(0);
  await expect(page.getByTestId('pattern-name')).toHaveText(/built$/);
});

test('New pattern while Explore is open leaves only the Builder, and its title bar folds it', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-explore').click();
  await expect(page.getByTestId('explore')).toBeVisible();
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  await expect(page.getByTestId('explore')).toHaveCount(0);

  // Double-click the title bar: only the bar stays. Again: the body is back.
  const body = page.getByTestId('pattern-builder-body');
  await expect(body).toBeVisible();
  await builder.locator('.fp-title').dblclick();
  await expect(body).toHaveCount(0);
  await expect(builder).toBeVisible();
  await builder.locator('.fp-title').dblclick();
  await expect(body).toBeVisible();

  // Opening Explore puts the Builder away.
  await page.getByTestId('pattern-explore').click();
  await expect(page.getByTestId('explore')).toBeVisible();
  await expect(builder).toHaveCount(0);
});

test('Builder: Explore from this opens the wall on its relatives, and Edit in Builder comes back on the same swatch', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  await builder.getByTestId('builder-explore').click();
  const explore = page.getByTestId('explore');
  await expect(explore).toBeVisible();
  await expect(builder).toHaveCount(0);
  await expect(explore).toHaveAttribute('data-parent', 'My pattern');
  await expect(page.getByTestId('explore-tile')).toHaveCount(15);
  const hash = await page.evaluate(() => window.location.hash);

  const tile = page.getByTestId('explore-tile').nth(2);
  const name = (await tile.getByTestId('explore-name').innerText()).trim();
  await tile.getByTestId('explore-open-builder').click();
  await expect(page.getByTestId('explore')).toHaveCount(0);
  await expect(page.getByTestId('pattern-builder')).toBeVisible();
  await expect(page.getByTestId('pattern-builder').getByTestId('swatch-name')).toHaveValue(name);
  expect(await page.evaluate(() => window.location.hash), 'no new screen: still the Layout hash').toBe(hash);
  // Never stacked: exactly one of the two is on screen.
  await expect(page.getByTestId('explore')).toHaveCount(0);
});

test('a coded swatch can explore from itself, and says what the conversion leaves behind', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-swatch-aurora').click();
  await page.getByTestId('pattern-swatch-aurora').dblclick();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
  await expect(page.getByTestId('swatch-loss-note')).toContainText('The movement is new');
  await page.getByTestId('swatch-explore').click();
  await expect(page.getByTestId('explore')).toBeVisible();
  await expect(page.getByTestId('swatch-options-dialog')).toHaveCount(0);
  await expect(page.getByTestId('explore')).toHaveAttribute('data-parent', /Aurora/i);
  await expect(page.getByTestId('explore-tile')).toHaveCount(15);
});

test('Builder: Open in Pattern Lab lands on Pattern Lab with the built pattern', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  await builder.getByTestId('builder-open-lab').click();
  await expect(page).toHaveURL(/screen=pattern-lab/);
  await expect(page.getByTestId('pattern-lab-draft-name')).toHaveValue('My pattern');
});

test('cancelling the colour picker after + takes the copied colour away again', async ({ page }) => {
  await openLayout(page);
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  const stops = builder.locator('[data-testid^="builder-stop-"][aria-label^="Colour"]');
  const count = await stops.count();

  await builder.getByTestId('builder-stop-add').click();
  await expect(stops).toHaveCount(count + 1);
  await builder.getByTestId('builder-colour-input').dispatchEvent('cancel');
  await expect(stops).toHaveCount(count);

  // A colour that was picked stays.
  await builder.getByTestId('builder-stop-add').click();
  await expect(stops).toHaveCount(count + 1);
  await builder.getByTestId('builder-colour-input').evaluate((input: HTMLInputElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, '#123456');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await builder.getByTestId('builder-colour-input').dispatchEvent('cancel');
  await expect(stops).toHaveCount(count + 1);
});
