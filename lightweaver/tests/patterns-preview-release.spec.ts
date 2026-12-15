import { test, expect, type Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION } from './harness/cardStates';
import { blockMainFrameServiceWorkers } from './harness/mainFrameServiceWorkerBlock';
import { openStudioPlace } from './harness/rooms';

// Trying a pattern on the lights from Patterns is a try-out, not a change.
// Leaving the screen hands the card back to the look it was playing before
// the first try. Nothing is saved.

test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ page }) => { await blockMainFrameServiceWorkers(page); });

async function seedKnownCard(page: Page) {
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
}

test('leaving Patterns gives the card back the look it was playing before the try-out', async ({ page }) => {
  const card = createCardSimulator(cardState('installed-match'));
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });

  const status = async () => (await card.handleBridge('status', {})).response as { currentLookId?: string; streaming?: boolean };
  const PREVIEW = 'fire';
  const tile = page.locator(`.pm-cards .pmcard[data-pattern-id="${PREVIEW}"]`);
  await expect(tile).toHaveCount(1, { timeout: 15000 });
  // Give the idle screen time to read the card's own look.
  await page.waitForTimeout(1500);
  const own = (await status()).currentLookId;
  expect(own).not.toBe(PREVIEW);

  await tile.click();
  await card.waitForPlaying(PREVIEW, 5000);

  // Leave: Layout is another room, so Patterns stops being shown.
  await openStudioPlace(page, 'Layout');
  await expect.poll(async () => (await status()).currentLookId, { timeout: 5000 }).toBe(own);
  expect((await status()).streaming).toBeFalsy();
  expect(card.unhandled).toEqual([]);
});
