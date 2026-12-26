import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

// Two workshop windows in the File menu: Find a dead light and Power sheet.
// Both read the project and change nothing in it; the first shows its questions
// on the card as live frames, which are never saved.

const RING = (r: number) => `<circle cx="200" cy="200" r="${r}"/>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="1200mm" height="1200mm">
  <g id="halo" data-name="Halo">${RING(180)}</g><g id="tide" data-name="Tide">${RING(125)}</g><g id="heart" data-name="Heart">${RING(70)}</g>
</svg>`;
const layout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout);

async function openPiece(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('input[accept^=".svg"]').first().setInputFiles({ name: 'piece.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
  await expect.poll(async () => (await layout(page))?.strips?.length).toBe(3);
}
async function fromFileMenu(page: Page, name: string) {
  await page.getByTestId('menu-button').click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name }).click();
}

test('the power sheet opens from File, marks every feed on the piece and prints as paper alone', async ({ page }) => {
  await openPiece(page);
  const before = JSON.stringify(await layout(page));
  await fromFileMenu(page, 'Power sheet…');
  await expect(page.getByTestId('power-page')).toBeVisible();
  expect(page.url()).toContain('bench=power');
  const rows = await page.getByTestId('power-row').count();
  expect(rows).toBeGreaterThan(1);
  await expect(page.getByTestId('power-mark')).toHaveCount(rows);
  await expect(page.getByTestId('power-do')).toContainText('Bring plus and minus to');
  await expect(page.getByTestId('power-assumptions')).toContainText('12 volt supply');

  // Turned over, the marks move and the numbers stay readable.
  const at = () => page.getByTestId('power-mark').first().locator('text').getAttribute('x');
  const front = await at();
  await page.getByTestId('power-behind').click();
  expect(await at()).not.toBe(front);

  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('power-page')).toBeVisible();
  await expect(page.getByTestId('power-print')).toBeHidden();
  await expect(page.locator('.la').first()).toBeHidden();
  // The paper is white to its edge, and a small piece is one page on both paper sizes.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(255, 255, 255)');
  for (const format of ['Letter', 'A4']) {
    const pdf = (await page.pdf({ format, printBackground: true })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page\b/g), format).toHaveLength(1);
  }
  await page.emulateMedia({ media: 'screen' });

  // Keys meant for the canvas behind stay in the window.
  await page.getByTestId('power-behind').press('Delete');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('power-sheet')).toHaveCount(0);
  expect(JSON.stringify(await layout(page))).toBe(before);
});

test('without a card the guide still finds the light by asking, and Back undoes an answer', async ({ page }) => {
  await openPiece(page);
  await fromFileMenu(page, 'Find a dead light…');
  const guide = page.getByTestId('fault-guide');
  await guide.getByTestId('fault-one').click();
  await expect(guide.getByTestId('fault-lights')).toContainText('Connect the card');
  await guide.locator('[data-testid^="fault-strip-"]').nth(1).click();
  const question = await guide.getByRole('heading', { level: 3 }).textContent();
  const words = await guide.getByTestId('fault-step-look').textContent();
  await guide.getByTestId('fault-yes').click();
  await guide.getByTestId('fault-back').click();
  expect(await guide.getByRole('heading', { level: 3 }).textContent()).toBe(question);
  expect(await guide.getByTestId('fault-step-look').textContent()).toBe(words);
  // Always "no": the first light of the strip.
  while (await guide.getByTestId('fault-no').count()) await guide.getByTestId('fault-no').click();
  await expect(guide.getByTestId('fault-answer')).toContainText('Light 1 on');
  await expect(guide.getByTestId('fault-ring')).toBeVisible();

  await guide.getByTestId('fault-again').click();
  await guide.getByTestId('fault-fades').click();
  await guide.getByRole('button', { name: 'Open the power sheet' }).click();
  await expect(page.getByTestId('power-page')).toBeVisible();
});

test('with a card the question is on the real lights, dim, and leaving gives the card its own look back', async ({ page }) => {
  const { card } = createPracticeCard({
    ...cardState('playing'), currentId: 'installed-evening', currentIndex: 0,
    patterns: [{ id: 'installed-evening', label: 'Evening' }],
  }, { previewPlayback: { syncZones: false, zones: [{ id: 'outer', patternId: 'aurora' }], installedLook: { id: 'installed-evening', brightness: 1 } } });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response;
  await page.evaluate(() => { window.location.hash = '#screen=layout&bench=repair'; });
  const guide = page.getByTestId('fault-guide');
  await guide.getByTestId('fault-after').click();
  await expect(guide.getByTestId('fault-lights')).toHaveText('On the lights', { timeout: 15_000 });
  const strips = guide.locator('[data-testid^="fault-strip-"]');
  if (await strips.count()) await strips.first().click();
  await expect(guide.getByTestId('fault-step-look')).toBeVisible();
  // Before the question the lights followed Layout at the look's own brightness.
  const asked = card.frames.length;

  // The real light that is dead, and a person who answers from the frames the card got.
  const kinds = () => (card.frames.at(-1) || []).map((hex: string) => {
    const [r, , b] = [0, 2, 4].map(at => parseInt(String(hex).slice(at, at + 2), 16));
    return r ? 'white' : b ? 'blue' : 'dim';
  });
  const drawn = () => guide.locator('.rpr-led[data-mark="white"]').count();
  const dead = 6;
  while (await guide.getByTestId('fault-no').count()) {
    const white = await drawn();
    await expect.poll(() => kinds().filter((kind: string) => kind === 'white').length).toBe(white);
    await guide.getByTestId(kinds()[dead] === 'white' ? 'fault-no' : 'fault-yes').click();
  }
  await expect(guide.getByTestId('fault-answer')).toContainText(`light ${dead + 1} on`);
  for (const hex of card.frames.slice(asked).flat()) for (const at of [0, 2, 4]) expect(parseInt(String(hex).slice(at, at + 2), 16)).toBeLessThanOrEqual(96);

  // Closing gives the lights back to Layout, which they follow while it is open.
  // Leaving Layout gives the card its own look back.
  await guide.getByTestId('fault-close').click();
  await expect(guide).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = '#screen=card'; });
  await expect.poll(async () => (await status()).streaming).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});
