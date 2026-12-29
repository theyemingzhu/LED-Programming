import { expect, test } from './studioTest';

// Patterns: choose on the left (Library with "Yours", and Ideas), change on the
// right (Adjust, whose rows open). What is kept there shows in Library and in
// Layout, because all of it is one list of swatches.
test.describe('Ideas, Yours and the rows of Adjust', () => {
test.use({ viewport: { width: 1440, height: 900 } });

async function openPatterns(page: any) {
  await page.route(/lightweaver\.local|192\.168\./, (route: any) => route.abort());
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const piece = await page.evaluate(async () => {
    const { createDefaultProject } = await import(/* @vite-ignore */ '/src/lib/projectModel.js');
    const project: any = createDefaultProject();
    const strip = project.layout.strips[0];
    const line = (id: string, name: string, y: number) => ({
      ...strip, id, name, pathData: `M 20 ${y} L 300 ${y}`, x: 0, y: 0, reversed: false, pixelCount: 30,
      pixels: Array.from({ length: 30 }, (_, index) => ({ index, x: 20 + index * 9.6, y })),
    });
    const looks = { l1: { swatchId: 'ocean' }, l2: { swatchId: 'ocean' } };
    const layer = (id: string, name: string, stripId: string) => ({ id, name, mirrorOf: null, look: (looks as any)[id], children: [{ stripId }] });
    project.id = 'ideas-piece';
    project.name = 'Ideas piece';
    project.layout.starterPending = false;
    project.layout.strips = [line('top', 'Top line', 60), line('low', 'Low line', 140)];
    project.layout.groupings = {
      version: 3, activeId: 'g', swatches: {},
      groupings: [{
        id: 'g', name: 'Piece', seeded: true, stripLooks: {}, overlayRows: [], columnId: 'c',
        layers: [layer('l1', 'Top', 'top'), layer('l2', 'Low', 'low')],
        columns: [{ id: 'c', name: 'Evening', looks, stripLooks: {}, cells: {} }],
      }],
    };
    return JSON.stringify(project);
  });
  // Written before Studio starts: the page that is leaving saves its own project last.
  await page.addInitScript((saved: string) => {
    if (window.top !== window || sessionStorage.getItem('ideas-piece')) return;
    sessionStorage.setItem('ideas-piece', '1');
    localStorage.clear();
    localStorage.setItem('lw_autosave_v3', saved);
  }, piece);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.cg-label-name', { hasText: /^Top$/ }).click();
  await expect(page.getByTestId('adjust-place')).toHaveText('Top');
}
const name = (page: any) => page.getByTestId('comp-tuning-scope');

test('an idea plays on the selected layer, and the kept one shows in Library and Layout', async ({ page }) => {
  await openPatterns(page);
  await page.getByTestId('room-tab-ideas').click();
  await expect(page).toHaveURL(/#screen=pattern&tab=ideas$/);
  await expect(page).toHaveTitle('Ideas · Lightweaver');
  await expect(page.getByTestId('ideas-title')).toHaveText('More like Ocean');
  const ideas = page.getByTestId('idea');
  await expect(ideas).toHaveCount(6);
  const names = await ideas.allInnerTexts();

  await ideas.nth(0).click();
  await expect(name(page)).toHaveText(names[0]);
  // The six stay as they are while one is tried.
  expect(await ideas.allInnerTexts()).toEqual(names);
  await ideas.nth(1).click();
  await expect(name(page)).toHaveText(names[1]);

  await page.getByTestId('ideas-name').fill('Still water');
  await page.getByTestId('ideas-keep').click();
  await expect(page.getByTestId('ideas-keep')).toHaveText('Kept in Yours');

  await page.getByTestId('room-tab-choose').click();
  // The idea that was passed by left nothing.
  await expect(page.getByTestId('patterns-yours').getByRole('button')).toHaveText(['Still water']);
  // The other layer still plays what it played.
  await page.locator('.cg-label-name', { hasText: /^Low$/ }).click();
  await expect(name(page)).toHaveText('Ocean');
  await page.getByTestId('patterns-yours').getByRole('button', { name: 'Still water' }).click();
  await expect(name(page)).toHaveText('Still water');

  await page.evaluate(() => { window.location.hash = '#screen=layout'; });
  await page.getByTestId('mode-arrange').click();
  await page.locator('.lyr-scroll [data-testid^="layer-row-"]').first().click();
  await expect(page.getByTestId('motion-target')).toHaveText('Still water');
});

test('the rows of Adjust open: colors, layers on top and sound, and what plays is kept under a name', async ({ page }) => {
  await openPatterns(page);
  // Ocean has a fixed design, so adding to it makes a new version, here only.
  await page.getByTestId('top-open').click();
  await expect(page.getByTestId('adjust-new-version')).toBeVisible();
  await page.getByTestId('adjust-layer-add').click();
  await page.getByTestId('adjust-add-sparkle').click();
  await expect(name(page)).toHaveText('Ocean reworked');
  await expect(page.getByTestId('adjust-top-now')).toContainText('Sparkle');
  await page.getByTestId('adjust-character-bold').click();
  await expect(page.getByTestId('adjust-character-bold')).toHaveAttribute('aria-pressed', 'true');

  // One row is open at a time.
  await page.getByTestId('colors-open').click();
  await expect(page.getByTestId('top-tray')).toHaveCount(0);
  const stops = page.locator('.adj-stop');
  const before = await stops.count();
  await page.getByTestId('adjust-color-add').click();
  await expect(stops).toHaveCount(before + 1);
  await page.getByTestId('adjust-color-remove').click();
  await expect(stops).toHaveCount(before);

  await page.getByTestId('sound-open').click();
  await expect(page.getByTestId('sound-strength')).toBeDisabled();
  await page.getByTestId('sound-card-pulse').click();
  await page.getByTestId('sound-strength').fill('50');
  await expect(page.getByTestId('sound-tray')).toContainText('50%');
  await expect(page.getByTestId('sound-pulse')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('adjust-rename').click();
  await page.getByTestId('adjust-keep-name').fill('Tree song');
  await page.getByTestId('adjust-keep-save').click();
  await expect(name(page)).toHaveText('Tree song');
  await expect(page.getByTestId('patterns-yours').getByRole('button')).toHaveText(['Tree song']);
  await page.locator('.cg-label-name', { hasText: /^Low$/ }).click();
  await expect(name(page)).toHaveText('Ocean');
});

test('the full Lab, the look designer and the live show open from the panel and lead back', async ({ page }) => {
  await openPatterns(page);
  await page.getByTestId('top-open').click();
  await page.getByTestId('adjust-open-lab').click();
  await expect(page).toHaveURL(/#screen=pattern-lab/);
  await expect(page.getByTestId('room-tab-lab')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('room-tab-ideas').click();
  await page.getByTestId('ideas-open-full').click();
  await expect(page).toHaveURL(/#screen=look-design/);
  await page.getByTestId('room-tab-choose').click();
  await page.getByTestId('sound-open').click();
  await page.getByTestId('adjust-open-show').click();
  await expect(page).toHaveURL(/#screen=show/);
});
});
