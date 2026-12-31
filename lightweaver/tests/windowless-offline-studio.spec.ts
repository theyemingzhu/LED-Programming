import { expect, test, type Page } from '@playwright/test';
import { isLoopbackHost } from './harness/networkGuard';

// This fixture serves a production Studio build from trusted loopback.
// The application must register and activate its own worker on first visit.
// Count actual documents so an unexpected startup reload cannot pass as a
// successful initial registration. Hash-only screen changes do not count.
async function installStudio(page: Page) {
  await page.route(url => !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  let documents = 0;
  page.on('domcontentloaded', () => { if (page.url() !== 'about:blank') documents++; });
  const first = await page.goto('/');
  expect(first?.ok()).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const worker = navigator.serviceWorker.controller;
    return worker?.state === 'activated' ? new URL(worker.scriptURL).pathname : null;
  }), { timeout: 15_000, message: 'Studio activates its own offline worker' }).toBe('/sw.js');
  expect(documents, 'First visit must finish without automatic reload').toBe(1);
  const online = await page.reload();
  expect(online?.fromServiceWorker(), 'Installed worker must control the online reload').toBe(true);
  expect(documents).toBe(2);
  return () => expect(documents, 'One new offline document, without a recovery reload').toBe(3);
}

test('simulated installed browser cold-reloads the complete Studio with the network offline', async ({ page, context }) => {
  const checkOfflineStart = await installStudio(page);

  await context.setOffline(true);
  const offline = await page.reload({ waitUntil: 'domcontentloaded' });
  expect(offline?.fromServiceWorker()).toBe(true);
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page.locator('body')).toContainText(/Lightweaver|Project|Patterns/i);
  checkOfflineStart();
});

// A returning worker must get their saved project after an offline browser
// start. Supply the original only once. A reload must read Studio's copy.
test('offline entry with a project already saved keeps controls usable and does not restart setup', async ({ page, context }) => {
  await page.addInitScript(() => {
    if (window.top !== window || location.protocol !== 'http:' || sessionStorage.getItem('offline-fixture')) return;
    sessionStorage.setItem('offline-fixture', 'seeded');
    // `strip.pixels` must be the per-pixel geometry array (src/lib/stripPixels.js,
    // src/lib/previewVisuals.js), not the numeric count — journey-continuity.spec.ts's
    // 'other-project-open' fixture gets away with `pixels: 60` because it only
    // ever exercises Setup's adoption check, never the Patterns preview memo
    // this deep link renders. A bare pixel count there throws
    // `(a.pixels || []).map is not a function` inside that memo.
    const pixels = Array.from({ length: 60 }, (_, index) => ({ x: index, y: 0 }));
    localStorage.setItem('lw_autosave_v3', JSON.stringify({
      version: 3,
      id: 'lwproj-offline-entry',
      name: 'Offline entry project',
      portRoles: [{ pin: 21, role: 'strip', pixelCount: 60, controlKind: '' }],
      layout: { starterPending: false, strips: [{ id: 'strip-a', pixels, pixelCount: 60, pin: 21 }] },
    }));
  });

  const checkOfflineStart = await installStudio(page);

  // Going directly to the fragment on this page can reuse its live JS.
  // Leave the document first, then open the bookmarked route offline.
  await page.goto('about:blank');
  await context.setOffline(true);
  const offlineEntry = await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  expect(offlineEntry?.fromServiceWorker(), 'Offline entry must load a new document from the installed worker').toBe(true);

  await expect(page.locator('#root')).not.toBeEmpty();
  // No crash to the recovery boundary (app.jsx's screen error boundary).
  await expect(page.getByTestId('screen-error-fallback')).toHaveCount(0);
  // No setup restart: the ladder (lw-setup.jsx's `[data-testid="setup-journey"]`,
  // only rendered for `section=setup`) never appears on this deep link.
  await expect(page.getByTestId('setup-journey')).toHaveCount(0);
  // Controls stay usable: the pattern catalog renders and is interactive
  // (tapping merely explains that it could not reach a card while offline —
  // see lw-pattern.jsx's `pattern-gate-notice` — rather than being hidden or
  // disabled outright).
  const firstTile = page.locator('.pm-cards .pmcard').first();
  await expect(firstTile).toBeVisible();
  await expect(firstTile).toBeEnabled();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Offline entry project');
  checkOfflineStart();
});
