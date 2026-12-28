// A save to a card as slow as the real one ends in success, and says it is
// working the whole time. Measured on Adrian's card (firmware 1.2.4): every
// accepted /api/config restarts the card, which is silent for about 14 s and
// returns under a new boot id with the saved project. Its status still carries
// an old firmware rollback (`firmwareUpdate.phase: 'rolled-back'`).
//
// Before this spec Studio waited about 5 s, then said "Update rolled back" /
// "Not saved to the card: it did not answer" about a save that had landed.
// Plan: todo/plans/false-failures.md.
import { test, expect, type Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';
import {
  seedKnownCard, waitForCardProject, startFalseFailureWatch, falseFailures,
  startWorkingWatch, stopWorkingWatch,
} from './harness/falseFailureWatch';

const REAL_RESTART_MS = 14000;
const PATTERN_SAVE = '[data-testid="pattern-install-on-card"]';
const watchPatternSave = (page: Page) => startWorkingWatch(page,
  `${PATTERN_SAVE}[aria-busy="true"]`, 'Restarting (the )?card|Checking card|Sending', { saveSelector: PATTERN_SAVE });
const realCardState = () => ({
  ...cardState('playing'),
  // The real card repeats an old update's outcome on every status read.
  firmwareUpdateOverride: { phase: 'rolled-back', rollbackReason: 'health-check-failed' },
});

test.describe.configure({ timeout: 120000 });

// On failure, say exactly what the owner would have read.
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const seen = await falseFailures(page).catch(() => []);
  const text = await page.locator('body').innerText().catch(() => '');
  console.log(`[false-failures] ${info.title}\n  wording seen: ${JSON.stringify(seen)}\n  screen: ${text.replace(/\s+/g, ' ').slice(0, 600)}`);
});

test('Patterns: Save to card through a 14 s restart shows progress, then Saved', async ({ page }) => {
  const card = createCardSimulator(realCardState(), { restartAfterSaveMs: REAL_RESTART_MS });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const button = page.getByTestId('pattern-install-on-card');
  await expect(button).toBeEnabled({ timeout: 20000 });
  // Change the look so the save carries something new.
  await page.locator('[data-pattern-id="aurora"]').first().click();
  await page.waitForTimeout(1500);

  await startFalseFailureWatch(page);
  await watchPatternSave(page);
  const startedAt = Date.now();
  await button.click();
  await expect(button).toContainText('Keeping it on the piece', { timeout: 8000 });
  await expect(button).toHaveAttribute('data-save-state', 'on-card', { timeout: 50000 });
  const tookMs = Date.now() - startedAt;
  const working = await stopWorkingWatch(page);

  expect(await falseFailures(page)).toEqual([]);
  // Every wait over 0.5 s shows it is working.
  expect(working.idleGapMs, working.gapText).toBeLessThan(600);
  // It finishes when the card's new boot reports the project — not at the 45 s limit.
  expect(tookMs).toBeGreaterThan(REAL_RESTART_MS - 1000);
  expect(tookMs).toBeLessThan(REAL_RESTART_MS + 12000);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
  // Settled afterwards too.
  await page.waitForTimeout(3000);
  expect(await falseFailures(page)).toEqual([]);
});

test('Patterns: a pre-save read that times out is retried, and the save succeeds', async ({ page }) => {
  const card = createCardSimulator(realCardState());
  // The name the practice card builds on (same rule as options.restartAfterSaveMs).
  card.setRestartSilence(3000);
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const button = page.getByTestId('pattern-install-on-card');
  await expect(button).toBeEnabled({ timeout: 20000 });
  await page.waitForTimeout(1500);

  await startFalseFailureWatch(page);
  await watchPatternSave(page);
  // The card goes quiet for 5 s right as the owner presses Save (a Wi-Fi
  // reconnect on the card side), so the first pre-save read times out.
  card.silenceFor(5000);
  await button.click();
  await expect(button).toHaveAttribute('data-save-state', 'saving', { timeout: 1000 });
  await expect(button).toHaveAttribute('data-save-state', 'on-card', { timeout: 50000 });
  const working = await stopWorkingWatch(page);
  expect(await falseFailures(page)).toEqual([]);
  expect(working.idleGapMs, working.gapText).toBeLessThan(600);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
});

// The card's name goes quiet just as Save is pressed, while its setup address
// still answers. Neither the save's own checks nor the background check may move
// Studio to that address, or the save stops at a changed address and sends nothing.
test('Patterns: a card that also answers at its other address during a save is still the same card', async ({ page }) => {
  const card = createCardSimulator(realCardState());
  card.setRestartSilence(3000);
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const button = page.getByTestId('pattern-install-on-card');
  await expect(button).toBeEnabled({ timeout: 20000 });
  await page.waitForTimeout(1500);

  let nameAnswers = () => {};
  const quietName = new Promise<void>(resolve => { nameAnswers = resolve; });
  await page.route('http://lightweaver.local/**', async route => { await quietName; await route.fallback(); });
  const savedAt: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && url.pathname.endsWith('/config')) savedAt.push(url.hostname);
  });
  await startFalseFailureWatch(page);
  await button.click();
  await expect(button).toHaveAttribute('data-save-state', 'saving', { timeout: 1000 });
  // The next background check, now rather than up to 5 s from now.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(4000);
  nameAnswers();
  await expect(button).toHaveAttribute('data-save-state', 'on-card', { timeout: 50000 });
  expect(await falseFailures(page)).toEqual([]);
  expect(savedAt).toEqual(['lightweaver.local']);
});

test('Patterns: a save stops when a different card answers at the address', async ({ page }) => {
  const card = createCardSimulator(realCardState());
  const other = createCardSimulator(realCardState(), { cardId: 'lw-0123456789a9' });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const button = page.getByTestId('pattern-install-on-card');
  await expect(button).toBeEnabled({ timeout: 20000 });
  await page.waitForTimeout(1500);

  await other.install(page);
  other.silenceFor(2000);
  await button.click();
  await expect(button).toHaveAttribute('data-save-state', 'saving', { timeout: 1000 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(button).not.toHaveAttribute('data-save-state', 'saving', { timeout: 50000 });
  await page.waitForTimeout(3000);
  const saves = [...card.requests, ...other.requests].filter(r => r.method === 'POST' && r.path === '/api/config');
  expect(saves).toEqual([]);
  expect(other.requests.length).toBeGreaterThan(0);
});

test('Patterns: working watch measures a gap during Save but excludes time after success', async ({ page }) => {
  await page.clock.install({ time: 1000 });
  await page.clock.pauseAt(60000);
  await page.setContent('<button data-testid="pattern-install-on-card" data-save-state="on-card">Saved to card</button>');
  const show = async (state: string, ms: number) => {
    await page.locator(PATTERN_SAVE).evaluate((button, value) => {
      button.setAttribute('data-save-state', value);
      button.setAttribute('aria-busy', String(value === 'saving'));
      button.textContent = value === 'on-card' ? 'Saved to card' : value;
    }, state);
    await page.clock.runFor(ms);
  };
  for (const interrupted of [false, true]) {
    await watchPatternSave(page);
    await page.clock.runFor(200); // A prior save must not end this watch.
    await page.dispatchEvent(PATTERN_SAVE, 'click');
    await show('saving', 300);
    if (interrupted) await show('differs', 900);
    await show('saving', 300);
    await show('on-card', 1200); // The test runner can observe success late.
    const working = await stopWorkingWatch(page);
    if (interrupted) {
      expect(working.idleGapMs).toBeGreaterThanOrEqual(600);
      expect(working.gapText).toContain('differs');
    } else expect.soft(working.idleGapMs, working.gapText).toBeLessThan(600);
  }
});
