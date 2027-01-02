import { test, expect } from '@playwright/test';
import { useOwnerLayout } from './harness/ownerLayout';

test('Arrange keeps everyday controls in one vertical flow when opened by keyboard', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await useOwnerLayout(page);
  await page.goto('/#screen=layout');
  await page.getByTestId('layout-primitive-picker').getByRole('button', {name: 'Create line'}).click();
  await page.getByTestId('mode-arrange').click();
  const adjust = page.getByTestId('motion-fold');
  await expect(adjust).toBeVisible();
  if (await adjust.getAttribute('aria-expanded') === 'true') await adjust.press('Enter');
  const advanced = page.getByTestId('strip-advanced-fold');
  if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.press('Enter');
  await adjust.press('Space');
  await expect(adjust).toHaveAttribute('aria-expanded', 'true');
  await expect(adjust).toBeFocused();
  await page.screenshot({path:info.outputPath('expanded.jpg')});
  const panels = page.locator('[data-dock-panel="motion"], [data-dock-panel="advanced"]');
  const clipped = () => panels.evaluateAll(frames => frames.flatMap(frame =>
    [...frame.querySelectorAll<HTMLElement>('*')].filter(node =>
      node.clientHeight && node.scrollHeight > node.clientHeight + 2 &&
      /auto|scroll/.test(getComputedStyle(node).overflowY)
    ).map(node => [frame.getAttribute('data-dock-panel'), node.className, node.clientHeight, node.scrollHeight])
  ));
  await expect.poll(clipped).toEqual([]);
  await advanced.scrollIntoViewIfNeeded();
  await expect(advanced).toBeInViewport();
  await advanced.press('Enter');
  await expect(advanced).toHaveAttribute('aria-expanded', 'false');
  await expect(adjust).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('dock-panel-swatches')).toBeVisible();
});

test('Wiring and Build keep controls reachable on a short desktop', async ({ page }, info) => {
  await page.setViewportSize({width: 1152, height: 650});
  await page.emulateMedia({reducedMotion:'reduce'});
  await useOwnerLayout(page);
  await page.goto('/#screen=layout');
  await page.getByTestId('layout-primitive-picker').getByRole('button', {name:'Create line'}).click();
  await page.getByTestId('mode-wiring').click();
  const advanced = page.getByTestId('strip-advanced-fold');
  await expect(advanced).toBeVisible();
  if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click();
  const body = page.locator('#sadv-content');
  await expect(body).toBeVisible();
  expect(await body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(2);
  await page.getByTestId('wire-totals').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('wire-check')).toBeInViewport();
  await page.screenshot({path: info.outputPath('wiring.jpg')});
  await page.getByTestId('mode-build').click();
  const fold = page.getByTestId('build-fold-side');
  await expect(page.getByTestId('build-side-view')).toBeVisible();
  await fold.press('Space');
  await expect(fold).toHaveAttribute('aria-expanded','false');
  await expect(page.getByTestId('build-side-view')).toBeHidden();
  await expect(page.getByTestId('build-fold-stack')).toHaveAttribute('aria-expanded','true');
  await fold.press('Enter');
  await expect(page.getByTestId('build-side-view')).toBeVisible();
  await expect(fold).toBeFocused();
  await page.screenshot({path: info.outputPath('build.jpg')});
});

for (const [screen, title] of [['pattern', 'Tune'], ['show', 'Feel']]) {
  test(`${title} reopens without resetting its control or introducing a second scrollbar`, async ({page}, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#screen=' + screen);
    const header = page.locator('.inspector-disclosure').filter({hasText: title}).first();
    await expect(header).toBeVisible();
    const section = header.locator('xpath=../..');
    const body = section.locator(':scope > .inspector-content');
    await expect(body).toBeVisible();
    const controls = body.locator('input,button,[role=slider]');
    const read = () => controls.evaluateAll(items => items.map(item =>
      item instanceof HTMLInputElement ? item.value : item.getAttribute('aria-pressed')
    ));
    await expect(controls.first()).toBeAttached();
    const initial = await read();
    await header.press('Enter');
    await expect(body).toBeHidden();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await header.press('Space');
    await expect(body).toBeVisible();
    await expect(header).toBeFocused();
    await expect(header).toBeInViewport();
    await expect(body).toBeInViewport({ratio: 0.9});
    expect(await read()).toEqual(initial);
    expect(await body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(2);
    await page.screenshot({path:info.outputPath(screen + '.jpg')});
  });
}
