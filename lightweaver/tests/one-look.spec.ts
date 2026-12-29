import { expect, test } from './studioTest';
import { useOwnerLayout } from './harness/ownerLayout';
import { bootSetUp } from './ux/journeySeed';

// What the whole site agrees on (2026-12-23): the browser tab names the page,
// moving between tabs moves nothing, every fader has a name, and no page writes
// an em dash or capitals for decoration.
const ROOM = [
  ['look-design', 'design'],
  ['pattern-lab', 'lab'],
  ['show', 'live-sound'],
] as const;

test('the pages under Patterns share one look and their tabs never move', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await useOwnerLayout(page);
  await bootSetUp(page);
  const places: string[] = [];
  const titles: string[] = [];
  for (const [screen, tab] of ROOM) {
    // Studio may still be settling its own first page when the walk begins.
    await expect(async () => {
      await page.evaluate(hash => { window.location.hash = hash; }, `#screen=${screen}`);
      await expect(page.getByTestId(`room-tab-${tab}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.locator('.screen:visible').first()).toBeVisible();
    await expect.poll(() => page.locator('.lw-loader').count()).toBe(0);
    // Library and Ideas, the way back, stand in one place; the third tab is the screen's own name.
    const tabs = await page.locator('.room-tab:not(.on)').evaluateAll(items => items.map(item => {
      const box = item.getBoundingClientRect();
      return `${Math.round(box.x)},${Math.round(box.y)}`;
    }).join(' '));
    places.push(tabs);
    titles.push(await page.title());
    const unnamed = await page.locator('input[type=range]:visible').evaluateAll(items => items
      .filter(item => !item.getAttribute('aria-label') && !item.getAttribute('aria-labelledby') && !(item as HTMLInputElement).labels?.length)
      .map(item => item.outerHTML.slice(0, 120)));
    expect(unnamed, `faders without a name on ${screen}`).toEqual([]);
    const shouting = await page.locator('.app').evaluate(root => [...root.querySelectorAll('*')]
      .filter(item => item.childElementCount === 0 && item.textContent?.trim() && getComputedStyle(item).textTransform === 'uppercase')
      .map(item => item.textContent));
    expect(shouting, `capitals for decoration on ${screen}`).toEqual([]);
    expect(await page.locator('.app').innerText()).not.toMatch(/\w ?— ?\w/);
  }
  expect(new Set(places).size, places.join('\n')).toBe(1);
  expect(new Set(titles).size, titles.join('\n')).toBe(ROOM.length);
  for (const title of titles) expect(title).toContain('Lightweaver');
});

test('on a phone the bottom tabs stay in the same place on every page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useOwnerLayout(page);
  await bootSetUp(page);
  const places: string[] = [];
  for (const hash of ['#screen=card&section=overview', '#screen=layout', '#screen=pattern']) {
    await page.evaluate(next => { window.location.hash = next; }, hash);
    const label = hash.includes('card') ? 'Card' : hash.includes('layout') ? 'Layout' : 'Patterns';
    await expect(page.locator('.rail-item.active')).toHaveAttribute('aria-label', label);
    places.push(await page.locator('.rail-item:visible').evaluateAll(items => items.map(item => Math.round(item.getBoundingClientRect().x)).join(' ')));
  }
  expect(new Set(places).size, places.join('\n')).toBe(1);
});
