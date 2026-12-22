// The "this is your card" summary: one popover on the footer chip that names the
// card, its firmware and the project it plays. Practice card, Fast timing: this
// is wording, routing and open/close rules, not timing.
import { test, expect } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { readFile } from 'node:fs/promises';
import { createCardSimulator, readyInstallProject } from './harness/cardSimulator';
import { LAYOUT_BACKUP_CARD_STATE, cardState } from './harness/cardStates';

test.describe.configure({ timeout: 120000 });

const release = JSON.parse(await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'));
const CARD_ID = 'lw-b0fe81f64f7c';

const onRelease = { buildId: release.buildId, buildNumber: release.buildNumber, firmwareVersion: release.firmwareVersion };
const olderRelease = { buildId: 'a'.repeat(40), buildNumber: release.buildNumber - 4, firmwareVersion: release.firmwareVersion };

const REMEMBER_CARD = ({ id, firmwareVersion, buildId }: Record<string, string>) => {
  if (window !== window.top) return;
  localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
  localStorage.setItem('lw_card_host', 'lightweaver.local');
  localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
};

// A card holding the same project Studio has open (it matches).
async function matchingCard(page: any, firmware: Record<string, unknown>) {
  const spec = { ...cardState('installed-match'), ...firmware } as any;
  const card = createCardSimulator(spec, { cardId: CARD_ID });
  await card.install(page);
  await readyInstallProject(page, project => { project.id = spec.projectId; project.name = spec.projectName; });
  return card;
}

// A card holding Gallery Lotus (offline copy on the card) while Studio has another project open.
async function differingCard(page: any, firmware: Record<string, unknown>) {
  const spec = { ...LAYOUT_BACKUP_CARD_STATE, ...firmware } as any;
  const card = createCardSimulator(spec, { cardId: CARD_ID });
  await card.install(page);
  await readyInstallProject(page, project => { project.id = 'lwproj-test-strip'; project.name = 'Test Strip'; });
  return card;
}

async function openAt(page: any, card: any, hash: string) {
  await page.addInitScript(REMEMBER_CARD, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
}

const chip = (page: any) => page.getByTestId('card-project-chip');
const summary = (page: any) => page.getByTestId('card-summary');

test('the chip opens and closes the summary on Layout, and Escape and an outside click close it', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=layout');
  await expect(chip(page)).toBeVisible({ timeout: 40000 });
  await expect(summary(page)).toHaveCount(0);

  await chip(page).click();
  await expect(summary(page)).toBeVisible();
  await expect(chip(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(summary(page)).toHaveAttribute('role', 'dialog');
  await expect(page.getByTestId('card-summary-name')).toHaveText('Card 4f7c');
  await expect(page.getByTestId('card-summary-id')).toHaveText(CARD_ID);
  await expect(page.getByTestId('card-summary-firmware')).toContainText(`Firmware ${release.firmwareVersion}, build ${release.buildNumber}`);
  await expect(page.getByTestId('card-summary-firmware-verdict')).toHaveText('Up to date');
  await expect(page.getByTestId('card-summary-project')).toContainText('is on this card');
  // Nothing to do: no buttons except the quiet Manage cards link.
  await expect(page.getByTestId('card-summary-update')).toHaveCount(0);
  await expect(page.getByTestId('card-summary-project-primary')).toHaveCount(0);

  await chip(page).click();
  await expect(summary(page)).toHaveCount(0);

  await chip(page).click();
  await expect(summary(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(summary(page)).toHaveCount(0);
  await expect(chip(page)).toBeFocused();

  await chip(page).click();
  await expect(summary(page)).toBeVisible();
  await page.mouse.click(300, 300);
  await expect(summary(page)).toHaveCount(0);
});

test('the summary uses the label from the card picker when there is one', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await page.addInitScript(id => { localStorage.setItem(`lw_card_picker_label_v1:${id}`, 'Hall lotus'); }, CARD_ID);
  await openAt(page, card, '#screen=layout');
  await chip(page).click();
  await expect(page.getByTestId('card-summary-name')).toHaveText('Hall lotus');
  await expect(page.getByTestId('card-summary-id')).toHaveText(CARD_ID);
});

test('a differing project alone does not open it on Card Home; the dot does, and a click shows the project action', async ({ page }) => {
  const card = await differingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  // Card Home already carries the project line and its buttons.
  await expect(page.getByTestId('card-summary-dot')).toBeVisible({ timeout: 40000 });
  await page.waitForTimeout(800);
  await expect(summary(page)).toHaveCount(0);

  await chip(page).click();
  await expect(page.getByTestId('card-summary-project')).toContainText('Gallery Lotus');
  // The offline copy is read a moment after connect; until then the link offers sign-in.
  await expect(page.getByTestId('card-summary-project-primary')).toHaveText(/^(Open the offline copy|Sign in)$/);
  await expect(page.getByTestId('card-summary-project-primary')).toHaveClass(/primary/);
  await expect(page.getByTestId('card-summary-update')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(summary(page)).toHaveCount(0);
});

test('it never opens by itself on Patterns; the chip shows a dot instead', async ({ page }) => {
  const card = await differingCard(page, onRelease);
  await openAt(page, card, '#screen=pattern');
  await expect(chip(page)).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-summary-dot')).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(summary(page)).toHaveCount(0);
  await chip(page).click();
  await expect(summary(page)).toBeVisible();
});

test('an older build shows Update ready as the one primary, and the separate update box stays away', async ({ page }) => {
  const card = await matchingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(summary(page)).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-summary-firmware')).toContainText(`build ${olderRelease.buildNumber}`);
  await expect(page.getByTestId('card-summary-firmware-verdict')).toHaveText(`Update ready: build ${release.buildNumber}`);
  await expect(page.getByTestId('card-summary-update')).toHaveText('Update card');
  await expect(page.getByTestId('card-summary-update')).toHaveClass(/primary/);
  await expect(page.getByText('Card update ready')).toHaveCount(0);
  await expect(page.getByTestId('card-update-prompt')).toHaveCount(0);
});

test('on a phone an older build never opens it by itself; the dot shows and a tap opens it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await matchingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(page.getByTestId('card-summary-dot')).toBeVisible({ timeout: 40000 });
  await page.waitForTimeout(800);
  await expect(summary(page)).toHaveCount(0);
  await chip(page).click();
  await expect(page.getByTestId('card-summary-update')).toHaveText('Update card');
});

test('with an older build and a differing project, the project gets the primary and Update card steps down', async ({ page }) => {
  const card = await differingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(summary(page)).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-summary-project-primary')).toHaveClass(/primary/);
  await expect(page.getByTestId('card-summary-update')).not.toHaveClass(/primary/);
  await expect(summary(page).locator('button.primary')).toHaveCount(1);
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 760 });
    await expect.poll(() => summary(page).evaluate(el => {
      const canvas = document.querySelector('.card-page-canvas')?.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return Boolean(canvas && box.left >= canvas.left && box.right <= canvas.right && el.scrollWidth <= el.clientWidth);
    }), 'the automatic summary must leave the project and connection controls uncovered').toBe(true);
  }
});

test('Card keeps the specific project difference without a contradictory all-clear', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  await expect(page.getByTestId('card-draft-difference')).toContainText(/pixel count|light count|number of lights/i, { timeout: 40000 });
  await expect(page.getByTestId('card-health-line')).toHaveCount(0);
  await expect(page.getByText('Project matches', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('card-detected-state')).toHaveCount(0);
  await expect(page.getByTestId('setup-identity-connection')).toHaveAccessibleName(/Connected/);
  await expect(page.getByTestId('card-link-status')).toHaveAccessibleName(/Connected/);
});

test('a different project and an older build keep both actions together in the summary', async ({ page }) => {
  const card = await differingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(summary(page)).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-summary-project')).toContainText('Gallery Lotus');
  await expect(page.getByTestId('card-summary-update')).toHaveText('Update card');
  await expect(page.getByTestId('card-health-line')).toHaveCount(0);
});

test('Card offers new or existing projects on desktop and phone and protects unsaved edits', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  const start = page.getByRole('button', { name: 'Start a new project', exact: true });
  const load = page.getByRole('button', { name: 'Load an existing project', exact: true });
  await expect(page.getByTestId('setup-project-name-edit')).toBeVisible({ timeout: 40000 });
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(load).toBeInViewport({ ratio: 1 });
    if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/card-' + width + '.png' });
  }
  await load.click();
  const library = page.getByRole('dialog', { name: 'Projects' });
  await expect(library).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 844 });
  await page.getByTestId('setup-project-name-edit').click();
  const name = page.getByTestId('setup-project-name-input');
  await name.fill('Tree in progress');
  await name.press('Enter');
  await start.click();
  const confirm = page.getByRole('dialog', { name: 'Replace current project?' });
  await expect(confirm).toContainText('Tree in progress');
  await confirm.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByTestId('setup-project-name-edit')).toContainText('Tree in progress');
  await start.click();
  await confirm.getByRole('button', { name: 'Replace project' }).click();
  await expect(page).toHaveURL(/screen=layout/);
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
});

test('Load an existing project opens a saved browser project without writing to the card', async ({ page }) => {
  const saved = createDefaultProject();
  saved.id = 'lwproj-gallery-tree';
  saved.name = 'Gallery Tree';
  saved.layout.starterPending = false;
  await page.addInitScript(project => {
    localStorage.setItem('lw_project_library_v1', JSON.stringify({
      version: 1, records: [{
        id: 'saved-tree', name: project.name, createdAt: 1, updatedAt: 1,
        projectVersion: project.version, project,
      }],
    }));
  }, saved);
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  await page.getByRole('button', { name: 'Load an existing project', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Projects' });
  await library.getByRole('button', { name: 'Open Gallery Tree', exact: true }).click();
  await expect(library).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(saved.id);
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
});

test('Card leads with the current draft and keeps hardware choices out of the first view', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  const chooser = page.getByRole('region', { name: 'Choose a project' });
  const resume = chooser.getByRole('button', { name: 'Continue Matrix piece', exact: true });
  const settings = chooser.getByRole('button', { name: 'Card setup and settings', exact: true });
  const facts = page.getByTestId('card-facts');
  await expect(facts).toBeVisible({ timeout: 40000 });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(resume).toBeInViewport({ ratio: 1 });
    await expect(facts).not.toBeInViewport({ timeout: 2500 });
    await expect(page.getByTestId('setup-identity-row')).not.toBeInViewport();
    await expect(settings).toBeInViewport({ ratio: 1 });
    await expect(chooser.getByRole('button').first()).toHaveAccessibleName('Continue Matrix piece');
  }
  await page.setViewportSize({ width: 1440, height: 844 });
  await settings.click();
  await expect(facts).toBeInViewport();
  await expect(page.getByTestId('topbar-projects')).toBeInViewport();
  if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/settings.png' });
  await page.getByRole('button', { name: 'Back to projects', exact: true }).click();
  await expect(resume).toBeInViewport({ ratio: 1 });
  await expect(facts).not.toBeInViewport();
  await resume.click();
  await expect(page).toHaveURL(/screen=layout/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').name)).toBe('Matrix piece');
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
});

test('Card with no draft starts with a new project and still offers saved work', async ({ page }) => {
  const card = createCardSimulator({ ...cardState('factory-blank'), ...onRelease }, { cardId: CARD_ID });
  await card.install(page);
  await openAt(page, card, '#screen=card&section=overview');
  const chooser = page.getByRole('region', { name: 'Choose a project' });
  await expect(page.getByTestId('setup-identity-connection')).toContainText('Connected', { timeout: 20000 });
  await expect(chooser.getByRole('button').first()).toHaveAccessibleName('Start a new project');
  await expect(chooser.getByRole('button', { name: 'Load an existing project' })).toBeInViewport();
  await expect(chooser.getByRole('button', { name: /^Continue / })).toHaveCount(0);
  if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/blank.png' });
});
