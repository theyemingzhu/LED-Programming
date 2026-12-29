// The "this is your card" summary: one popover on the footer chip that names the
// card, its firmware and the project it plays. Practice card, Fast timing: this
// is wording, routing and open/close rules, not timing.
import { test, expect } from '@playwright/test';
import { cardProjectFingerprint } from '../src/lib/cardProjectResolver.js';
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
  await expect(page.getByTestId('card-summary-name')).toHaveText('Oxygen');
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
  await expect(chip(page)).toHaveAttribute('data-needs-you', 'true', { timeout: 40000 });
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
  await expect(chip(page)).toHaveAttribute('data-needs-you', 'true');
  await page.waitForTimeout(1000);
  await expect(summary(page)).toHaveCount(0);
  await chip(page).click();
  await expect(summary(page)).toBeVisible();
});

test('optional updates wait behind the chip during playback', async ({ page }) => {
  const card = await matchingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(page.getByTestId('play-patterns')).toBeVisible();
  await expect(summary(page)).toBeHidden();
  await chip(page).click();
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
  await expect(chip(page)).toHaveAttribute('data-needs-you', 'true', { timeout: 40000 });
  await page.waitForTimeout(800);
  await expect(summary(page)).toHaveCount(0);
  await chip(page).click();
  await expect(page.getByTestId('card-summary-update')).toHaveText('Update card');
});

test('with an older build and a differing project, the project gets the primary and Update card steps down', async ({ page }) => {
  const card = await differingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(chip(page)).toHaveAttribute('data-needs-you', 'true', { timeout: 40000 });
  await page.waitForTimeout(800);
  await expect(summary(page), 'an update never opens over the page').toHaveCount(0);
  await chip(page).click();
  await expect(page.getByTestId('card-summary-project-primary')).toHaveClass(/primary/);
  await expect(page.getByTestId('card-summary-update')).not.toHaveClass(/primary/);
  await expect(summary(page).locator('button.primary')).toHaveCount(1);
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 760 });
    await expect.poll(() => summary(page).evaluate(el => {
      const canvas = document.querySelector('.card-page-canvas')?.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return Boolean(canvas && box.left >= canvas.left && box.right <= canvas.right && el.scrollWidth <= el.clientWidth);
    }), 'the menu must leave the project and connection controls uncovered').toBe(true);
  }
});

test('Card keeps the specific project difference without a contradictory all-clear', async ({ page }) => {
  // Specify the two counts independently of the timing of the first autosave.
  const card = createCardSimulator({ ...cardState('installed-match'), ...onRelease, pixels: 41 }, { cardId: CARD_ID });
  const draft = createDefaultProject();
  draft.id = card.state.projectId;
  draft.name = card.state.projectName;
  draft.layout.starterPending = false;
  expect(draft.layout.strips.map(strip => strip.pixelCount)).toEqual([27, 17]);
  await card.install(page);
  await page.addInitScript(project => {
    if (window === window.top) localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, draft);
  await openAt(page, card, '#screen=card');
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-draft-difference')).toContainText(/pixel count|light count|number of lights/i, { timeout: 40000 });
  await expect(page.getByTestId('card-draft-difference')).toContainText('44 in Studio · 41 on the card');
  expect(card.state.pixels).toBe(41);
  expect(await page.evaluate(() => {
    const copy = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    return copy.layout.strips.map((strip: { pixelCount: number }) => strip.pixelCount);
  })).toEqual([27, 17]);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await expect(page.getByTestId('card-health-line')).toHaveCount(0);
  await expect(page.getByText('Project matches', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('card-detected-state')).toHaveCount(0);
  await expect(page.getByTestId('setup-identity-connection')).toHaveAccessibleName(/Connected/);
  await expect(page.getByTestId('card-link-status')).toHaveAccessibleName(/Connected/);
});

test('a different project and an older build keep both actions together in the summary', async ({ page }) => {
  const card = await differingCard(page, olderRelease);
  await openAt(page, card, '#screen=card');
  await expect(chip(page)).toHaveAttribute('data-needs-you', 'true', { timeout: 40000 });
  await chip(page).click();
  await expect(summary(page)).toBeVisible();
  await expect(page.getByTestId('card-summary-project')).toContainText('Gallery Lotus');
  await expect(page.getByTestId('card-summary-update')).toHaveText('Update card');
  await expect(page.getByTestId('card-health-line')).toHaveCount(0);
});

test('Card offers new or existing projects on desktop and phone and protects unsaved edits', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  const start = page.getByRole('button', { name: 'Start a new project', exact: true });
  const load = page.getByRole('button', { name: 'Load an existing project', exact: true });
  await expect(page.getByTestId('setup-project-name-edit')).toBeVisible({ timeout: 40000 });
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await load.scrollIntoViewIfNeeded();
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
  await page.getByRole('button', { name: 'Load another project', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Projects' });
  await library.getByRole('button', { name: 'Open Gallery Tree', exact: true }).click();
  await expect(library).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(saved.id);
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
});

test('the switcher beside the project name opens another project without writing to the card', async ({ page }) => {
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
  await openAt(page, card, '#screen=layout');
  await expect(chip(page)).toBeVisible({ timeout: 40000 });
  await page.locator('.home-switcher-btn').click();
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  await expect(menu).toBeVisible();
  // It opens inside the window.
  const box = await menu.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport && box.y + box.height <= viewport.height).toBeTruthy();
  await menu.getByRole('menuitem', { name: /Gallery Tree/ }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(saved.id);
  // The lights followed Layout until the other project opened. Letting go of them stores nothing.
  const letsGo = (body: unknown) => JSON.stringify(body) === JSON.stringify({ cancelStream: true });
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability'
    && !(req.path === '/api/control' && letsGo(req.body)))).toEqual([]);
});

test('Card leads with playback and keeps the current draft available in Edit layout', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  const chooser = page.getByRole('region', { name: 'Project playback' });
  const resume = chooser.getByRole('button', { name: 'Edit layout', exact: true });
  const settings = chooser.getByRole('button', { name: 'Card settings', exact: true });
  const facts = page.getByTestId('card-facts');
  await expect(resume).toBeVisible({ timeout: 40000 });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(resume).toBeInViewport({ ratio: 1 });
    await expect(facts).not.toBeInViewport({ timeout: 2500 });
    await expect(page.getByTestId('setup-identity-row')).not.toBeInViewport();
    await expect(settings).toBeInViewport({ ratio: 1 });
    await expect(chooser.getByRole('button').first()).toHaveAccessibleName('Play patterns');
  }
  await page.setViewportSize({ width: 1440, height: 844 });
  await settings.click();
  await expect(facts).toBeInViewport();
  await expect(page.getByTestId('topbar-brand')).toBeInViewport();
  if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/settings.png' });
  await page.getByRole('button', { name: 'Back to playback', exact: true }).click();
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

for (const route of ['#screen=card', '#screen=card&section=setup&next=patterns']) {
  test('Tree match opens a playable saved playlist from ' + route, async ({ page }) => {
    // Keep the installed list in sync with the project. The generic card
    // does not have Ocean and will keep playing Fire if asked for it.
    const patterns = [{ id: 'fire', label: 'Fire' }, { id: 'ocean', label: 'Ocean' }];
    const card = createCardSimulator({ ...cardState('installed-match'), ...onRelease, projectName: 'Tree',
      patterns, currentIndex: 1, currentId: 'ocean' }, { cardId: CARD_ID });
    await card.install(page);
    const draft = await readyInstallProject(page, project => { project.id = card.state.projectId; project.name = 'Tree'; });
    draft.devices.standaloneController.playlist = patterns.map(({ id: patternId }) => ({
      id: 'pl-' + patternId, type: 'pattern', patternId, label: patternId, enabled: true,
    }));
    card.state.projectFingerprint = cardProjectFingerprint(draft);
    expect(card.state.projectFingerprint).toBeTruthy();
    await page.addInitScript(project => {
      localStorage.setItem('lw_project_library_v1', JSON.stringify({
        version: 1, records: [{ id: 'project-mxu2dvat-rtuubb', name: project.name, createdAt: 1, updatedAt: 1, projectVersion: project.version, project }],
      }));
    }, draft);
    await openAt(page, card, route);
    if (route === '#screen=card') await page.getByRole('button', { name: 'Card settings', exact: true }).click();
    const load = page.getByTestId('setup-load-matched');
    await expect(load).toHaveText(route === '#screen=card' ? 'Open copy from this browser' : 'Open Tree');
    await expect(page.getByTestId('setup-todo')).toHaveCount(0);
    for (const width of [1920, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await load.scrollIntoViewIfNeeded();
      await expect(load).toBeInViewport({ ratio: 1 });
      expect(await load.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/tree-' + width + '.png' });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await load.click();
    await expect(page).toHaveURL(/screen=patterns?/);
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.lw_autosave_v3).devices.standaloneController.playlist.map((entry: any) => entry.patternId)
    )).toEqual(['fire', 'ocean']);
    const canvas = page.getByTestId('pattern-piece-preview').locator('canvas');
    await expect(canvas).toBeVisible();
    const frame = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    const first = await frame();
    await expect.poll(async () => (await frame()) !== first).toBe(true);
    if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results/tree-playing.png' });
    expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
    for (const { id } of patterns) {
      const tile = page.locator('.pm-cards .pmcard[data-pattern-id="' + id + '"]');
      await tile.click();
      await expect(tile).toHaveClass(/\bon\b/);
      const selected = await frame();
      await expect.poll(async () => (await frame()) !== selected).toBe(true);
    }
    await expect.poll(() => card.requests.filter(req => req.method === 'POST' && req.path === '/api/control')
      .map(req => (req.body as { patternId: string }).patternId)).toEqual(['fire', 'ocean']);
    await expect.poll(() => card.state.currentId).toBe('ocean');
    await expect(page.getByTestId('pattern-tile-ocean')).toHaveAttribute('aria-pressed', 'true');
  });
}

test('Play patterns leads on a connected Tree and changes only the installed playback', async ({ page }) => {
  const spec = { ...cardState('installed-match'), ...onRelease, projectName: 'Tree', pixels: 553 };
  const card = createCardSimulator(spec, { cardId: CARD_ID });
  await card.install(page);
  await readyInstallProject(page, project => { project.id = spec.projectId; project.name = 'Tree'; });
  await openAt(page, card, '#screen=card');
  await expect(page.getByTestId('setup-identity-connection')).toContainText('Connected');
  const play = page.getByRole('button', { name: 'Play patterns', exact: true });
  await expect(play).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole('heading', { name: 'Tree is connected' })).toBeVisible();
  await expect(page.getByText(/553 lights/).first()).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(play).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('card-facts')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Card settings', exact: true })).toBeInViewport();
    if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: 'test-results-play/home-' + width + '.png' });
  }
  await play.click();
  const controls = page.getByRole('dialog', { name: / controls$/ });
  await expect(controls.getByTestId('card-control-pattern')).toBeEnabled();
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
  const before = card.playingId();
  await controls.getByRole('button', { name: 'Next pattern' }).click();
  await expect.poll(() => card.playingId()).not.toBe(before);
  await controls.getByRole('button', { name: 'Close card controls' }).click();
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-facts')).toBeVisible();
  await page.getByRole('button', { name: 'Back to playback' }).click();
  await expect(play).toBeVisible();
});

test('Playback gives a single retry when the card pattern list cannot be read', async ({ page }) => {
  const card = await matchingCard(page, onRelease);
  await openAt(page, card, '#screen=card');
  const open = page.getByTestId('play-patterns');
  await expect(open).toBeEnabled();
  const fail = (route: import('@playwright/test').Route) => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' });
  await page.route('**/api/patterns*', fail);
  await open.click();
  const drawer = page.getByRole('dialog', { name: / controls$/ });
  await expect(drawer.getByRole('alert')).toContainText('Could not load the patterns', { timeout: 6000 });
  await page.unroute('**/api/patterns*', fail);
  await drawer.getByRole('button', { name: 'Try again' }).click();
  await expect(drawer.getByTestId('card-control-pattern')).toBeEnabled();
  await expect(drawer.getByRole('alert')).toHaveCount(0);
  expect(card.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
});
