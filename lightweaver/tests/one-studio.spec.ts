// F39 — "if I have a version open and then I do another version open and it
// sometimes causes problems in between everything." Rule shipped here:
//   1. A superseded tab reloads itself the moment it is idle (no card
//      operation, no dialog, no edit in progress) — never mid-write.
// A second rule was built alongside this one — quieting a second Studio tab
// behind a takeover notice — but it collides with the tested two-tabs-is-
// legitimate contract in tests/journey-ownership.spec.ts ("[J08] two tabs:
// exactly one write reaches the card when both attempt the same install"),
// which the per-card write lease (src/lib/cardWriteLease.js, F2) already
// arbitrates. Whether one tab or two is the product rule is Adrian's call,
// so that rule is parked on round2/f39b-tab-lock (branched from the full
// build), not shipped here.
import { expect, test } from '@playwright/test';
import { openCardFromBar } from './harness/cardTab';
import { studioBuild, currentStudioMarker, installReleaseRoutes, bumpMarker } from './harness/studioUpdate';
import type { Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';

const CONNECTED = /^connected-(direct|bridge)$/;

async function linkState(page: Page) {
  return page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return String(getSharedCardLink().getState()?.state || '');
  });
}

async function settlesConnected(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (CONNECTED.test(await linkState(page))) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

// Mirrors tests/card-home-checks.spec.ts's connectRealCard: at most one
// click, on whichever connect affordance the screen offers.
async function openConnectedStudio(page: Page, card: ReturnType<typeof createCardSimulator>, marker: ReturnType<typeof currentStudioMarker>) {
  await installReleaseRoutes(page, marker);
  await card.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  if (!(await settlesConnected(page, 15_000))) {
    const setupConnect = page.getByTestId('setup-connect-card');
    const footerChip = page.getByTestId('card-link-status');
    const target = (await setupConnect.count()) ? setupConnect : footerChip;
    if (await target.count()) {
      await target.first().click();
      await expect.poll(() => linkState(page), { timeout: 15_000, intervals: [250] }).toMatch(CONNECTED);
    }
  }
}

async function markWindow(page: Page) {
  await page.evaluate(() => { (window as any).__f39Present = true; });
}

async function windowMarkerGone(page: Page) {
  return !(await page.evaluate(() => (window as any).__f39Present === true));
}

// The dev server this suite runs against never actually rebuilds — a real
// deploy would make the reloaded page EMBED the bumped build, but here the
// reloaded page still embeds `studioBuild`. Once the reload is proven (the
// window marker is gone), settle the route back to what the page actually
// runs, the way a real deploy settling to a matching release would: this is
// what proves the tab recovers to a clean 'current' state afterward rather
// than looping (the same sessionStorage reload-loop guard that protects a
// real broken deploy would otherwise fire here too).
function settleMarker(marker: ReturnType<typeof currentStudioMarker>) {
  Object.assign(marker, currentStudioMarker());
}

test.describe('F39 — one Studio at a time', () => {
  test('[F39-supersede] a superseded tab reloads itself within 15s when idle', async ({ page }) => {
    const marker = currentStudioMarker();
    const card = createCardSimulator(cardState('installed-match'));
    await openConnectedStudio(page, card, marker);

    await markWindow(page);
    bumpMarker(marker);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    await expect.poll(() => windowMarkerGone(page), { timeout: 15_000, intervals: [300] }).toBe(true);
    settleMarker(marker);
    await expect(page.getByTestId('studio-freshness')).toHaveClass(/is-current/, { timeout: 15_000 });
    await expect(page.getByTestId('studio-freshness')).toContainText(`Studio ${studioBuild}`);
  });

  test('[F39-supersede-waits] a tab mid card-write never reloads until the write finishes', async ({ page }) => {
    const marker = currentStudioMarker();
    const card = createCardSimulator(cardState('blackout'));
    await openConnectedStudio(page, card, marker);

    const releaseReply = card.holdNextReply('/api/control');
    await openCardFromBar(page);
    await expect(page.getByTestId('card-link-status')).toContainText('Sending…');

    await markWindow(page);
    bumpMarker(marker);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    // The held write keeps a hardware operation in flight the whole time —
    // no reload while it is pending, however long the idle-watch retries.
    await page.waitForTimeout(4_000);
    expect(await windowMarkerGone(page)).toBe(false);

    releaseReply();

    await expect.poll(() => windowMarkerGone(page), { timeout: 15_000, intervals: [300] }).toBe(true);
    settleMarker(marker);
    await expect(page.getByTestId('studio-freshness')).toHaveClass(/is-current/, { timeout: 15_000 });
    await expect(page.getByTestId('studio-freshness')).toContainText(`Studio ${studioBuild}`);
  });
});
