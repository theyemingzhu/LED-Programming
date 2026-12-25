// Health row on a factory card: "Continue setup" used to reopen the section Card Home
// was already showing, so nothing moved. Practice card, Fast timing.
import { test, expect } from './studioTest';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';
import { REMEMBER_CARD } from './harness/cardHomeSetup';
test('continue setup focuses the waiting step', async ({ page }) => {
  const card = createCardSimulator({ ...cardState('factory-blank') } as any, { cardId: 'lw-b0fe81f64f7c' });
  await card.install(page);
  await page.addInitScript(REMEMBER_CARD, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  await page.goto('/#screen=layout'); await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.goto('/#screen=card'); await page.reload();
  await page.getByRole('button', { name: /Connect this card|Set up this card/ }).first().click({ timeout: 4000 }).catch(() => {});
  const btn = page.getByRole('button', { name: 'Continue setup' });
  await expect(btn).toBeVisible({ timeout: 20000 });
  await btn.click();
  // Card Home already shows the ladder; the button takes the owner to the step that is waiting.
  await expect.poll(() => page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return Boolean(el && el.tagName === 'BUTTON' && el.textContent !== 'Continue setup' && el.closest('[data-testid="setup-active-task"], [data-testid^="setup-phase-"]'));
  })).toBe(true);
});
