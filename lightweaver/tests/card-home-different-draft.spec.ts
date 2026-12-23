// An installed card with a different draft open: Card Home must report the
// lights the card actually has and offer one way to review a change.
import { test, expect } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION } from './harness/cardStates';

for (const vp of [{ id: 'desktop', width: 1440, height: 900 }, { id: 'phone', width: 390, height: 844 }]) {
  test(`installed card, different draft: true light count and one save offer · ${vp.id}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const card = createCardSimulator(cardState('installed-different'));
    await card.install(page);
    await page.route('http://192.168.4.1/**', route => route.abort('connectionrefused'));
    await page.addInitScript(({ id, firmwareVersion, buildId }) => {
      if (window !== window.top) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
      localStorage.setItem('lw_card_host', 'lightweaver.local');
      localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
      localStorage.setItem('lw_autosave_v3', JSON.stringify({ version: 3, id: 'lwproj-matrix-piece', name: 'Matrix piece',
        layout: { starterPending: false, strips: [{ id: 'strip-a', pixelCount: 60, pin: 21 }] },
        portRoles: [{ port: 'out1', role: 'strip', pin: 21, pixelCount: 60 }] }));
    }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
    await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('card-link-status')).toContainText(/Connected|Lightweaver/, { timeout: 20000 });
    await expect(page.getByTestId('card-draft-difference')).toContainText('Matrix piece');
    await expect(page.getByTestId('setup-identity-row')).toContainText('Someone else’s piece');
    await expect(page.getByTestId('setup-identity-row')).toContainText('41 on GPIO 18');
    const review = page.getByRole('button', { name: 'Review before saving to card', exact: true });
    await expect(review).toHaveCount(1);
    await expect(review).toBeVisible();
    await expect(page.getByTestId('installed-project-open')).toBeEnabled();
    await expect(page.getByText('Not counted yet', { exact: true })).toHaveCount(0);
    expect(card.requests.filter(request => request.method === 'POST')).toEqual([]);
  });
}
