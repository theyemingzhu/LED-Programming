import { expect, test, type Page } from '@playwright/test';
import { projectAction } from './harness/projectActions';
import { DESKTOP_TAP } from './harness/tapSize';
import { openStudioPlace } from './harness/rooms';
import { useOwnerLayout } from './harness/ownerLayout';

const WORKER_ARTWORK = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 180">
    <g id="worker-route" data-name="Worker route">
      <path d="M 30 90 C 150 15 270 165 390 90 S 510 15 570 90" fill="none" stroke="#f0a14a"/>
    </g>
  </svg>`;

async function openFreshStudio(page: Page) {
  await page.route('http://lightweaver.local/**', route => route.abort());
  await page.route('http://192.168.4.1/**', route => route.abort());
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/');
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
  { width: 320, height: 700 },
]) {
  const phone = viewport.width < 600;
  test.describe(`first-use actions at ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: phone, isMobile: phone });

    test('the three exact actions open their destinations in one press', async ({ page }) => {
      if (phone) await useOwnerLayout(page);
      await openFreshStudio(page);

      const start = page.getByRole('group', { name: 'Start', exact: true });
      const actions = start.getByRole('button');
      const labels = ['Set up this card', 'Start a layout', 'Open saved work'];
      await expect(page.getByRole('heading', { name: 'Start Lightweaver' })).toBeVisible();
      await expect(actions).toHaveText(labels);
      const firstStep = page.getByTestId('first-run-card-door');
      await expect(firstStep).toHaveClass(/\bprimary\b/);
      await expect(firstStep).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.card-workspace-body .btn.primary:visible')).toHaveCount(1);
      await expect(start.locator('.primary')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Set up this card', exact: true })).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Board Manager', exact: true })).toBeVisible();
      for (const label of labels) {
        const action = start.getByRole('button', { name: label, exact: true });
        await expect(action).toBeInViewport({ ratio: 1 });
        const box = await action.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(phone ? 44 : DESKTOP_TAP);
        expect(box?.width).toBeGreaterThanOrEqual(phone ? 44 : DESKTOP_TAP);
        expect(await action.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      }

      const status = page.getByRole('region', { name: 'Card status' });
      await expect(status.getByTestId('setup-identity-lights')).toHaveCount(0);
      await expect(status.getByTestId('setup-identity-row')).not.toContainText(/Your draft|Project not installed|This card is empty/i);
      await expect(page.getByText('Find my strips counts them', { exact: true })).toHaveCount(1);
      await expect(page.getByRole('region', { name: 'This card' }).getByTestId('fact-lights'))
        .toContainText('Find my strips counts them');
      await expect(page.getByTestId('setup-phase-lights')).toHaveCount(0);
      await start.getByRole('button', { name: 'Set up this card', exact: true }).press('Enter');
      const connect = page.getByRole('dialog', { name: 'Connect Lightweaver' });
      await expect(connect.getByRole('heading', { name: 'Set up this card' })).toBeVisible();
      await expect(connect).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(connect).toBeHidden();

      const press = (label: string) => {
        const action = start.getByRole('button', { name: label, exact: true });
        return phone ? action.tap() : action.click();
      };

      await press('Set up this card');
      await expect(connect.getByRole('heading', { name: 'Set up this card' })).toBeVisible();
      await expect(connect.getByTestId('installer-setup-progress').locator('[aria-current="step"]')).toHaveText('1Connect');
      await expect(connect.getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
      await page.keyboard.press('Escape');

      await press('Start a layout');
      await expect(page).toHaveURL(/#screen=layout/);
      const layoutStart = page.getByTestId('layout-primitive-picker');
      if (phone) {
        // On phones the single labelled action stays in the workspace after
        // the shape picker goes away.
        const importButton = page.getByRole('button', { name: 'Import SVG', exact: true });
        await expect(importButton).toHaveCount(1);
        await expect(importButton).toHaveText('Import SVG', { useInnerText: true });
        await expect(importButton).toBeInViewport({ ratio: 1 });
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), importButton.tap()]);
        await chooser.setFiles([]);
        await expect(layoutStart.getByRole('spinbutton', { name: 'Starting strip LEDs' })).toBeInViewport({ ratio: 1 });
      } else {
        await expect(layoutStart.getByRole('button', { name: 'Import SVG' })).toBeVisible();
        await expect(layoutStart).toContainText('Use the actual LED count for accurate spacing.');
      }

      await page.getByRole('button', { name: 'Card', exact: true }).click();
      await press('Open saved work');
      const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
      await expect(projects).toBeVisible();
      if (phone) {
        const more = projects.getByRole('combobox', { name: 'More project pages' });
        await expect(more).toBeInViewport();
        await more.selectOption({ label: 'On this device' });
      } else {
        await projects.getByRole('button', { name: 'On this device', exact: true }).click();
      }
      await expect(projects.getByRole('heading', { name: 'On this device', exact: true })).toBeVisible();
      await projects.getByRole('button', { name: 'Online library', exact: true }).click();
      await expect(projects.getByRole('heading', { name: 'Online library', exact: true })).toBeVisible();
    });
  });
}

test('a worker can import artwork, count and split it, choose a pattern, save, and reopen after reload', async ({ page }, info) => {
  await openFreshStudio(page);
  await page.getByRole('button', { name: 'Start a layout' }).click();

  await page.setInputFiles('input[accept^=".svg"]', {
    name: 'worker-artwork.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(WORKER_ARTWORK),
  });
  await page.getByTestId('layout-tab-details').click();
  await expect(page.locator('.la-strip-row')).toHaveCount(1);

  const total = page.getByTestId('layout-total-led-count');
  await total.fill('60');
  await total.press('Enter');
  await expect(total).toHaveValue('60');

  await page.locator('.la-strip-row .layer-name').click();
  await page.locator('[data-testid^="divide-toggle-"]').click();
  await page.locator('[data-testid^="divide-sections-"]').fill('2');
  await page.getByRole('button', { name: /^Divide .+ into 2 sections$/ }).click();
  const sections = page.getByLabel(/^Worker route [12] · 30 LEDs$/);
  await expect(sections).toHaveCount(2);

  await page.getByTestId('project-name-edit').click();
  await page.getByLabel('Project name').fill('Worker sample');
  await page.getByLabel('Project name').press('Enter');

  // Carry an explicit layer selection from the section inspector to the
  // shared comp sheet, then set the look at whole-piece scope.
  const openSheet = async () => {
    await page.getByTestId('mode-arrange').click();
    await page.locator('.lyr-scroll [data-testid^="layer-row-"]').first().click();
    await openStudioPlace(page, 'Patterns');
  };
  await openSheet();
  // New designs use the same named comp on Layout and Patterns.
  await page.getByRole('button', { name: 'New comp', exact: true }).click({ timeout: 7000 });
  const edit = page.getByTestId('comps-grid').getByRole('textbox');
  await expect(edit).toBeFocused();
  await edit.fill('Ocean sample');
  await edit.press('Enter');
  await page.getByTestId('comp-cell-c2-whole').click();
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('Ocean');
  await page.getByTestId('pattern-tile-ocean').click({ timeout: 7000 });
  const comp = page.getByTestId('comp-head-c2');
  const whole = page.getByTestId('comp-cell-c2-whole');
  await expect(comp).toContainText('Ocean sample');
  await expect(whole).toHaveAttribute('data-swatch-id', 'ocean');
  await page.screenshot({ path: info.outputPath('worker-ocean.png') });

  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save in browser' }).click();
  await expect(page.getByTestId('workspace-notice')).toContainText('saved in browser library');
  await expect.poll(() => page.evaluate(() => {
    const records = JSON.parse(localStorage.getItem('lw_project_library_v1') || '{}').records || [];
    return {
      count: records.length,
      name: records[0]?.project?.name,
      svg: records[0]?.project?.layout?.svgText,
      strips: records[0]?.project?.layout?.strips?.map((strip: any) => strip.pixelCount),
      families: records[0]?.project?.layout?.sectionFamilies?.length,
      comp: records[0]?.project?.layout?.groupings?.groupings?.[0]?.columns?.[1]?.name,
      pattern: records[0]?.project?.layout?.groupings?.groupings?.[0]?.columns?.[1]?.whole?.look?.swatchId,
    };
  })).toEqual({ count: 1, name: 'Worker sample', svg: WORKER_ARTWORK, strips: [30, 30], families: 1, comp: 'Ocean sample', pattern: 'ocean' });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-lifecycle-label')).toHaveText('Saved in browser');
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Open Worker sample' }).click();
  await expect(projects).not.toBeVisible();
  await expect(page.getByTestId('project-name-edit')).toContainText('Worker sample');
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  if (!await sections.first().isVisible()) await page.getByTestId('layout-tab-details').click();
  await expect(sections).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.svgText)).toBe(WORKER_ARTWORK);
  await openSheet();
  await expect(comp).toContainText('Ocean sample');
  await expect(whole).toHaveAttribute('data-swatch-id', 'ocean');
  await page.screenshot({ path: info.outputPath('worker-reopened.png') });
});
