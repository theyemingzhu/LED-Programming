import { expect, test, type Page } from '@playwright/test';
import { useOwnerLayout } from './harness/ownerLayout';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { projectSkeletonFromCardStatus } from '../src/lib/discoveryCommit.js';

const art = (name: string) => ({
  name: name + '.svg', mimeType: 'image/svg+xml',
  buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400">
    <g id="${name}" data-name="${name}"><path d="M 300 30 C 480 30 490 360 300 370 C 110 360 120 30 300 30 Z" stroke="white" fill="none"/></g>
  </svg>`),
});

// The optional tool strip and the starter panel can both disappear.
// The artwork action in the workspace must keep its words either way.
const artworkButton = (page: Page) => page.locator('.lw-control-slot, .la-workspace-toolbar')
  .getByRole('button', { name: 'Import SVG', exact: true });

async function checkButton(page: Page, state: string) {
  const button = artworkButton(page);
  await expect(button).toHaveText('Import SVG', { useInnerText: true });
  await expect(button).toHaveAccessibleDescription(state);
  await expect(button).toBeInViewport({ ratio: 1 });
  await expect(button.locator('span')).toBeVisible();
  if (page.viewportSize()!.width === 1440) {
    const status = page.getByTestId('control-bar-slot').getByRole('status');
    await expect(status).toHaveText(state);
    await expect(status).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Restore SVG', exact: true })).toHaveCount(0);
  expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
}

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
  await useOwnerLayout(page);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 360, height: 740 }]) {
  const phone = viewport.width <= 600;
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: phone, isMobile: phone });

    test('Import SVG stays labelled after loading a drawing', async ({ page }, info) => {
      await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('layout-primitive-picker')).toBeVisible();
      const load = artworkButton(page);
      await checkButton(page, 'No SVG loaded');
      if (phone) await expect(page.getByRole('button', { name: 'Import SVG', exact: true })).toHaveCount(1);
      await page.screenshot({ path: info.outputPath('starter.png') });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), phone ? load.tap() : load.press('Enter')]);
      expect(await chooser.element().getAttribute('accept')).toContain('.json');
      await chooser.setFiles(art('Lantern'));
      await expect(page.locator('[data-strip-hit]').first()).toBeAttached();
      await expect(page.locator('[data-vector-path-id]').first()).toBeAttached();
      await checkButton(page, 'SVG loaded');
      await page.screenshot({ path: info.outputPath('loaded.png') });
      if (!phone) await page.getByTestId('layout-tool-strip-close').click();
      const [replace] = await Promise.all([page.waitForEvent('filechooser'), phone ? load.tap() : load.click()]);
      const message = page.waitForEvent('dialog').then(async dialog => {
        await dialog.dismiss();
        return dialog.message();
      });
      await replace.setFiles(art('Replacement'));
      expect(await message).toContain('clears the existing layout and its strip connections');
      await expect(page.getByTestId('project-name-edit')).toHaveText('Lantern');
      await checkButton(page, 'SVG loaded');
      // No project or artwork save press. The ordinary layout recovery must
      // include the source, its vector paths and the lights after a reload.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('[data-vector-path-id]').first()).toBeAttached();
      await expect(page.locator('[data-strip-hit]').first()).toBeAttached();
      await checkButton(page, 'SVG loaded');
      const recovered = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3')!).layout);
      expect(recovered.svgText).toBe(art('Lantern').buffer.toString());
      expect(recovered.layers.length).toBeGreaterThan(0);
      expect(recovered.layerOrder.length).toBeGreaterThan(0);
    });

    test('a card layout without drawing data offers Import SVG', async ({ page }, info) => {
      const { strips, wiring, patchBoard, origin, portRoles } = projectSkeletonFromCardStatus({
        outputs: [{ id: 'out1', pin: 16, pixels: 8 }, { id: 'out2', pin: 17, pixels: 6 }],
        knownGoodProject: true, outputReady: true, cardId: 'lw-000000000123',
      });
      const base = createDefaultProject();
      const project = {
        ...base, name: 'Two paths', origin, portRoles,
        layout: { ...base.layout, starterPending: false, strips, wiring, patchBoard },
      };
      await page.addInitScript(saved => localStorage.setItem('lw_autosave_v3', JSON.stringify(saved)), project);
      await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('layers-panel')).toBeVisible();
      await checkButton(page, 'No SVG loaded');
      await page.screenshot({ path: info.outputPath('partial.png') });
      const load = artworkButton(page);
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), phone ? load.tap() : load.click()]);
      await chooser.setFiles(art('Lantern'));
      await checkButton(page, 'SVG loaded');
      await expect(page.locator('[data-strip-hit]')).toHaveCount(2);
    });
  });
}

test.describe('one row of touch controls', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the import label, history and preview controls fit without scrolling', async ({ page }, info) => {
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Create line', exact: true }).tap();
    await expect(page.getByTestId('wiring-panel')).toBeVisible();
    for (const width of [320, 340, 360, 375, 380, 390, 412, 600, 601, 641, 740, 741, 768, 820, 920, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      await checkButton(page, 'No SVG loaded');
      const clipped = await page.locator('.la-workspace-toolbar button').evaluateAll(buttons => buttons.flatMap(button => {
        const box = button.getBoundingClientRect();
        return box.width && (box.left < -1 || box.right > innerWidth + 1) ? [button.textContent || button.getAttribute('aria-label')] : [];
      }));
      if (clipped.length || [320, 390, 601, 641, 741, 768, 920, 1024].includes(width)) await page.screenshot({ path: info.outputPath(width + '.png') });
      expect.soft(clipped, String(width)).toEqual([]);
      if (width < 901) expect.soft((await page.locator('.la-workspace-toolbar').boundingBox())!.height, String(width)).toBeLessThanOrEqual(56);
    }
  });
});
