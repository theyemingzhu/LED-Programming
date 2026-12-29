import { openSavedLooks } from './helpers/saved-looks';
import { test, expect, type Route } from '@playwright/test';
import { openStudioPlace, railItem } from './harness/rooms';

// Patterns has a Library and an Ideas tab, and full screens behind them. The Lab
// stays loaded behind Patterns, so going back and forth never throws away work in progress.
test.beforeEach(async ({ page }) => {
  const block = (route: Route) => route.abort();
  await page.route('http://lightweaver.local/**', block);
  await page.route('http://192.168.4.1/**', block);
});

test('Lab keeps its work when the owner switches to Choose and back', async ({ page }) => {
  await page.goto('/#screen=pattern-lab', { waitUntil: 'domcontentloaded' });
  const name = page.getByRole('textbox', { name: 'Design name' });
  await expect(name).toBeVisible();
  await name.fill('Gallery dusk');
  await name.press('Enter');

  await page.getByTestId('room-tab-choose').click();
  await expect(page).toHaveURL(/#screen=pattern$/);
  await expect(page.getByTestId('pattern-project-preview')).toBeVisible();
  // Lab is still mounted, just hidden and out of the tab order.
  await expect(page.locator('[data-room-pane="pattern-lab"]')).toBeHidden();
  await expect(page.locator('[data-room-pane="pattern-lab"]')).toHaveAttribute('inert', '');

  await openStudioPlace(page, 'Lab');
  await expect(page).toHaveURL(/#screen=pattern-lab$/);
  await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue('Gallery dusk');
  // Nothing was lost, so nothing had to be recovered.
  await expect(page.getByText('Recovered your unsaved Lab work.')).toHaveCount(0);
  await expect(railItem(page, 'Patterns')).toHaveAttribute('aria-current', 'page');
});

test('a second Sculpt in Lab loads the new pattern and offers Undo for the work it replaced', async ({ page }) => {
  await page.goto('/#screen=pattern-lab', { waitUntil: 'domcontentloaded' });
  const name = page.getByRole('textbox', { name: 'Design name' });
  await expect(name).toBeVisible();
  await name.fill('Kept for later');
  await name.press('Enter');

  await page.getByTestId('room-tab-choose').click();
  await expect(page.getByTestId('open-pattern-lab')).toBeVisible();
  await page.getByTestId('open-pattern-lab').click();
  await expect(page).toHaveURL(/#screen=pattern-lab/);

  await expect(page.getByTestId('pattern-lab-undo-bar')).toContainText('Kept for later');
  await expect(page.getByRole('textbox', { name: 'Design name' })).not.toHaveValue('Kept for later');
  await page.getByTestId('pattern-lab-undo').click();
  await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue('Kept for later');
});

test('Saved looks is part of the address, so a reload lands on Saved looks', async ({ page }) => {
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await openSavedLooks(page);
  await expect(page).toHaveURL(/#screen=pattern&tab=stacks$/);
  // Library stays the lit tab: Saved looks is a filter inside it.
  await expect(page.getByTestId('room-tab-choose')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: /Saved looks/ })).toHaveAttribute('aria-selected', 'true');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: /Saved looks/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Saved looks' })).toBeVisible();
});

test('the retired Playlist and Scenes addresses open the Timeline under Layout', async ({ page }) => {
  for (const hash of ['#screen=playlist', '#screen=play', '#screen=playlist&tab=stacks', '#screen=show&tab=scenes']) {
    await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window.location.hash), hash).toBe('#screen=layout&time=open');
    await expect(railItem(page, 'Layout'), hash).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('timeline'), hash).toHaveAttribute('data-open', 'true');
  }
});

test('old screen links open the matching room and tab', async ({ page }) => {
  for (const [hash, tab, room] of [
    ['#screen=pattern', 'choose', 'Patterns'],
    ['#screen=patterns', 'choose', 'Patterns'],
    ['#screen=pattern-lab', 'lab', 'Patterns'],
    ['#screen=show', 'live-sound', 'Patterns'],
  ] as const) {
    await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
    await expect(railItem(page, room), hash).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId(`room-tab-${tab}`), hash).toHaveAttribute('aria-selected', 'true');
  }
});
