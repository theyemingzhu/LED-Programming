import { test, expect } from './studioTest';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { normalizeSavedLooks } from '../src/lib/sectionLookModel.js';
import { labRecipeFromBuilt, recipeFromColours } from '../src/lib/patternConvert.js';
import { builtPatternId } from '../src/lib/builtPattern.js';
import { openControls } from './helpers/pattern-lab';

// One pattern format: a look whose pattern is a built recipe opens in Pattern
// Lab as that recipe (no refusal) and previews.

function builtFixture() {
  const project = createDefaultProject();
  project.id = 'built-in-lab-fixture';
  project.name = 'Built in Lab';
  project.layout.starterPending = false;
  const built = recipeFromColours(['#2a0a3c', '#c2185b', '#ffb74d']);
  const recipe = labRecipeFromBuilt(built, { name: 'Plum tide' });
  const [look] = normalizeSavedLooks([{
    id: 'plum-tide', label: 'Plum tide', projectOnly: true, patternLabRecipe: recipe, updatedAt: 1,
  }]);
  const controller = project.devices.standaloneController;
  project.devices.standaloneController = { ...controller, looks: [look], activeLookId: look.id };
  return { project, look, built };
}

test('a look on a built pattern opens in Pattern Lab and previews', async ({ page }) => {
  const { project, built } = builtFixture();
  await page.addInitScript(value => {
    if (localStorage.getItem('built-lab-initialized')) return;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(value));
    localStorage.setItem('built-lab-initialized', 'yes');
  }, project);
  await page.route(/^https?:\/\/(?:lightweaver\.local|192\.168\.|10\.)/, route => route.abort());
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  // The comp grid groups existing looks with its boards. The section editor has a tab.
  const boards = page.getByTestId('comps-view-all');
  const looks = page.getByRole('tab', { name: /Saved looks/ });
  await expect(boards.or(looks).first()).toBeVisible();
  if (await boards.isVisible()) {
    await expect(boards).toHaveAccessibleName('Show all comps and earlier looks');
    await boards.click();
    await expect(page.getByTestId('earlier-looks')).toBeVisible();
  } else {
    await looks.click();
  }
  await page.getByTestId('project-stack-card').getByRole('button', { name: 'Edit Plum tide', exact: true }).click();
  await expect(page.getByTestId('stack-save-bar')).toBeVisible();
  await expect(page.getByTestId('comps-all')).toHaveCount(0);
  await page.getByTestId('pattern-piece-preview').getByRole('button', { name: 'Preview in Lab' }).click();
  await expect(page).toHaveURL(/screen=pattern-lab/);
  await openControls(page);
  await expect(page.getByTestId('pattern-lab-draft-name')).toHaveValue('Plum tide');
  await expect(page.getByTestId('pattern-lab-mapped-preview')).toBeVisible();
  // The draft kept its built base, so the autosaved Lab session names it.
  await expect.poll(async () => page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.includes('lab'))
    .map(([, value]) => value).join('\n'))).toContain(builtPatternId(built));
  await expect(page.getByTestId('pattern-lab-preparing')).toHaveCount(0);
  await expect(page.getByTestId('pattern-lab-preview-notice')).toHaveCount(0);
  const canvas = page.getByTestId('pattern-lab-mapped-preview').locator('canvas').first();
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((surface: HTMLCanvasElement) => {
    const data = surface.getContext('2d')!.getImageData(0, 0, surface.width, surface.height).data;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 60) return true;
    return false;
  })).toBe(true);
  await page.screenshot({ path: test.info().outputPath('saved-look-in-lab.jpg') });
});
