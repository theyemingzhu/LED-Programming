import { expect, test } from '@playwright/test';
import { cardState, MATRIX_PATTERNS } from './harness/cardStates';
import { bootConnected, configWrites, holds } from './harness/interruptions';
import { physicalCardAllowed } from './harness/networkGuard';
import { createPracticeCard } from './harness/practiceTiming';

test('replaying a kept Ocean over a Fire look previews once without another quiet save or restart', async ({ page }) => {
  test.setTimeout(90_000);
  if (physicalCardAllowed) throw Error('Use the isolated engineering test configuration.');
  const spec = { ...cardState('playing'), patterns: [...MATRIX_PATTERNS, { id: 'ocean', label: 'Ocean' }],
    ownerNoTouch: true, exactWrites: true, patternBank: 3, lookZoneSets: true };
  const practice = createPracticeCard(spec, { timing: 'fast' });
  await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 1200; });
  const card = await bootConnected(page, practice, { hash: '#screen=pattern' });
  const menu = page.getByTestId('controller-menu');
  const install = page.getByTestId('pattern-install-on-card');
  const ocean = page.getByTestId('pattern-tile-ocean');
  const saved = () => page.evaluate(() => {
    const controller = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.devices?.standaloneController;
    return [controller?.activeLookId, controller?.defaultLook?.patternId];
  });
  const configCount = () => configWrites(card).length;
  const controls = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/control');
  const stored = () => expect(install).toHaveAttribute('data-save-state', 'on-card', { timeout: 25_000 });

  // Earn a real installation receipt before replaying. The older named
  // Fire look must stay available in the library.
  await stored();
  await ocean.click();
  await expect.poll(() => card.state.currentId).toBe('ocean');
  await expect.poll(configCount, { timeout: 20_000 }).toBe(1);
  await stored();
  await expect.poll(saved).toEqual(['card-fire', 'ocean']);
  await expect.poll(() => card.state.projectStore?.projectId, { timeout: 20_000 }).toBe(spec.projectId);
  await card.drainReplies();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await stored();
  await expect(menu).toHaveAttribute('data-state', 'free');
  await expect(ocean).toHaveAttribute('aria-pressed', 'true');
  const before = holds(card), boot = card.state.bootId;
  const baseline = card.requests.length, earlier = controls().length;
  await ocean.click();
  await expect.poll(() => controls().length).toBe(earlier + 1);
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows');
  await page.waitForTimeout(2600);
  expect(controls()).toHaveLength(earlier + 1);
  expect(card.requests.slice(baseline).filter(r => r.method === 'POST'
    && /^\/api\/(config|projects|wiring|update|wifi|reboot)\b/.test(r.path))).toEqual([]);
  expect(holds(card)).toEqual(before);
  expect(card.state.bootId).toBe(boot);
  expect(await saved()).toEqual(['card-fire', 'ocean']);

  await menu.click();
  await page.getByTestId('controller-release').click();
  await expect(menu).toHaveAttribute('data-state', 'view');
  const panel = page.getByTestId('controller-panel');
  if (await panel.isVisible()) await panel.getByRole('button', { name: 'Close' }).click();
  await ocean.click();
  await page.waitForTimeout(1600);
  await expect(menu).toHaveAttribute('data-state', 'view');
  expect(controls()).toHaveLength(earlier + 1);
  expect(configCount()).toBe(1);

  await menu.click();
  await page.getByTestId('controller-claim').click();
  await expect(menu).toHaveAttribute('data-state', 'owned');
  if (await panel.isVisible()) await panel.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('pattern-tile-plasma').click();
  await expect.poll(() => card.state.currentId).toBe('plasma');
  await expect.poll(configCount, { timeout: 20_000 }).toBe(2);
  await stored();
  await page.waitForTimeout(1600);
  expect(configCount()).toBe(2);
});
