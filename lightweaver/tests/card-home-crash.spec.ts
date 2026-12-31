// Card Home's Health row reads the card's last crash (firmware 1.2.7,
// /api/status lastCrash) and offers its details for support, only when one
// is recorded. Plan: todo/plans/crash-recorder.md (Studio line).
import { test, expect } from '@playwright/test';
import { createCardActionTrail, formatCardActionTrail } from '../src/lib/cardActionTrail.js';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

test.describe.configure({ timeout: 90000 });

const watchdogCrash = {
  sequence: 2, resetReason: 6, reason: 'taskWatchdog', phase: 'idle', task: 'loopTask',
  uptimeMs: 27252000, freeHeap: 91234, minFreeHeap: 40960, pc: '0x420a1b2c',
  backtrace: ['0x420a1b2c', '0x4037f001'],
};

async function openCardHome(page, lastCrash) {
  const card = createCardSimulator(cardState('playing'));
  card.state.bootId = 'boot-89abcdef-02a0b1c2d3e4';
  (card.state as { lastCrash?: unknown }).lastCrash = lastCrash;
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.evaluate(() => { window.location.hash = '#screen=card'; });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-checks-recovery')).toBeVisible({ timeout: 20000 });
  return card;
}

test('Health keeps the last crash readable on desktop beside the details button', async ({ page }, info) => {
  await page.setViewportSize({ width: 1386, height: 1280 });
  await openCardHome(page, watchdogCrash);
  await expect(page.getByTestId('card-crash-copy')).toBeVisible();
  const line = page.getByTestId('card-crash-line');
  await expect(line).toContainText('task watchdog');
  await expect(line).toBeVisible({ timeout: 3_000 });
  await line.scrollIntoViewIfNeeded();
  await expect(line).toBeInViewport();
  await page.screenshot({ path: info.outputPath('crash-health.png') });
});

test('Recent check separates this boot from an older crash without taking control', async ({ page }, info) => {
  const card = await openCardHome(page, watchdogCrash);
  const menu = page.getByTestId('controller-menu');
  const details = page.getByTestId('check-current-boot');
  const openCheck = async () => {
    await expect(menu).toHaveAttribute('data-card-id', card.state.cardId);
    await menu.click();
    await page.getByTestId('controller-panel').getByRole('button', { name: 'Recent check' }).click({ timeout: 3_000 });
    await expect(page.getByTestId('check-current')).toContainText(card.state.cardId);
    await expect(details).toBeVisible({ timeout: 3_000 });
    await expect(details).not.toContainText('02a0b1c2d3e4');
    await expect(details).not.toContainText(/watchdog/i);
  };
  await openCheck();
  await expect(details).toContainText('89ABCDEF');
  await expect(details).toContainText('Software reset (code 3)');
  await expect(details).toContainText('Uptime at last reply');
  await expect(details).toContainText('1 min');
  await page.screenshot({ path: info.outputPath('current-boot.png') });
  await page.getByRole('dialog', { name: 'Recent check' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('card-checks-recovery')).toBeVisible();
  // A new verified boot of the same card supersedes only the live information.
  card.state.bootId = 'boot-12345678-02a0b1c2d3e4';
  (card.state as { resetReason?: number }).resetReason = 1;
  await page.goto('about:blank', { waitUntil: 'commit' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await openCheck();
  await expect(details).toContainText('12345678');
  await expect(details).toContainText('Power on (code 1)');
  await expect(details).not.toContainText(/89ABCDEF|Software reset/);
  await page.screenshot({ path: info.outputPath('same-card-new-boot.png') });
  expect(card.requests.filter(request => request.method === 'POST')).toEqual([]);
  expect(card.frames).toHaveLength(0);
  expect(card.httpLeaseLog).toHaveLength(0);
});

test('Recent check marks an earlier save without confusing a normal save restart with a later installation', async ({ page }) => {
  const card = await openCardHome(page, null);
  const { cardId, bootId, projectId, projectRevision: revision } = card.state;
  const current = { cardId, bootId, projectId, revision, screen: 'pattern', transport: 'direct' };
  const check = page.getByRole('dialog', { name: 'Recent check' });
  // The card and the visible pattern stay the same. Only the saved receipt
  // changes. A normal save starts on a different boot and an older revision.
  for (const [reason, change] of [
    ['normal restart', {}],
    ['new revision', { revision: revision - 1 }],
    ['another project', { projectId: 'lwproj-temporary-copy' }],
    ['later boot', { bootId: 'boot-12345678-02a0b1c2d3e4' }],
    ['another card', { cardId: 'lw-112233445566' }],
  ] as const) {
    const stored = { ...current, ...change };
    const before = { ...stored, bootId: 'boot-11111111-' + stored.cardId.slice(3), revision: stored.revision - 1 };
    let now = Date.now() - 180_000;
    const trail = createCardActionTrail({ now: () => now, storage: null, studioBuild: 3557 });
    const press = trail.begin('pattern', { ...before, patternId: 'fire' });
    now += 400;
    trail.finish(press, 'ok', { code: 'frame-accepted' });
    trail.timer(press, 'timer-set');
    now += 120_000;
    trail.timer(press, 'timer-due');
    const save = trail.begin('save', { ...before, code: 'quiet-save' });
    now += 8_000;
    const layout = trail.finish(save, 'ok', { ...stored, code: 'stored' });
    now += 2_800;
    layout.finish({ ok: true, verifiedHead: 'a'.repeat(64) });
    const snapshot = trail.read();
    await page.evaluate(value => sessionStorage.setItem('lw_card_action_trail_v1', value), JSON.stringify(snapshot));
    await page.reload({ waitUntil: 'domcontentloaded' });
    const menu = page.getByTestId('controller-menu');
    await expect(menu).toHaveAttribute('data-card-id', cardId);
    await menu.click();
    await page.getByTestId('controller-panel').getByRole('button', { name: 'Recent check' }).click();
    await expect(check.getByTestId('check-current-boot')).toContainText('89ABCDEF');
    await expect(check.getByTestId('check-current')).toContainText('revision ' + revision);
    await expect(check.getByTestId('card-action-summary')).toContainText('Playback saved. Offline layout verified.');
    await expect(check.getByTestId('save-timing')).toContainText('Selection to verification · 131.2 s');
    await expect(check.getByTestId('card-action-text')).toHaveValue(formatCardActionTrail(snapshot));
    const earlier = check.getByText(/Earlier save/i);
    if (reason === 'normal restart') await expect(earlier).toHaveCount(0);
    else {
      await expect(earlier, reason).toBeVisible({ timeout: 3_000 });
      await expect(check.getByRole('heading', { name: 'Action history' })).toBeVisible();
    }
    await check.getByRole('button', { name: 'Close' }).click();
  }
  expect(card.requests.filter(request => request.method === 'POST')).toEqual([]);
  expect(card.frames).toHaveLength(0);
  expect(card.httpLeaseLog).toHaveLength(0);
});

test('a card that crashed says so in Health and copies the details', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openCardHome(page, watchdogCrash);
  const line = page.getByTestId('card-crash-line');
  await expect(line).toContainText('Last crash: The card stopped responding (task watchdog) after 7.57 hours running. The card has recorded 2 unexpected resets in total.');
  await page.getByTestId('card-crash-copy').click();
  await expect(page.getByTestId('card-crash-copied')).toHaveText(/Copied/);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Backtrace: 0x420a1b2c 0x4037f001');
  expect(copied).toMatch(/Firmware: .+ \(build /);
});

test('a card that never crashed, or predates the recorder, shows no crash line', async ({ page }) => {
  await openCardHome(page, null);
  await expect(page.getByTestId('card-checks-recovery')).toBeVisible();
  await expect(page.getByTestId('card-crash-line')).toHaveCount(0);
});
