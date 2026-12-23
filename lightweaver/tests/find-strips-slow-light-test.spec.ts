// D9 (practice card interruptions, todo/plans/practice-card-interruptions.md):
// a card that takes 5 s to answer holds the saved project and is testing it,
// but the light test said "The card did not reconnect to this wiring
// transaction in time." and then "Studio could not confirm the result…".
// That is Studio saying it failed when it worked. Each status poll during the
// reconnect gave up after 1.2 s, so a 5 s card could never count as back.
//
// Practice card Real-timing (restart ~14 s after a save) plus a 5 s reply
// delay, as the interruption specs use. Never the physical card.
import { test, expect } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { realPracticeCard, linkState, startWordsLog, reportWords } from './harness/interruptions';
import type { InterruptionCard } from './harness/interruptions';
import { startFalseFailureWatch, falseFailures } from './harness/falseFailureWatch';
import { findStrip } from './ux/drivers';

const SLOW_REPLY_MS = 5_000;
const WRONG = ['did not reconnect', 'could not confirm', 'did not answer', 'card stopped responding', 'try saving again', 'failed'];

test.describe.configure({ timeout: 420_000 });
let practice: InterruptionCard | null = null;
test.afterEach(async ({ page }, info) => { await reportWords(page, practice, info); practice = null; });

test('a slow card that is testing the saved wiring reaches the light test, and Studio says what the card holds', async ({ page }) => {
  practice = realPracticeCard(cardState('factory-blank'));
  const { card } = practice;
  await card.install(page);
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await expect.poll(() => linkState(page), { timeout: 30_000 }).toMatch(/^connected-/);
  await page.getByTestId('setup-lights-action').click();
  // Use the sweep here. interruption-slow-first-setup covers tapping a pin
  // directly with the delay already active before the first strip check.
  await findStrip(page, { pin: 18, count: 41, via: 'sweep' });
  await expect(page.getByTestId('discovery-done')).toBeVisible({ timeout: 30_000 });
  const projectId = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.id || '');

  await startWordsLog(page);
  await startFalseFailureWatch(page, WRONG);
  await page.getByTestId('discovery-save-to-card').click();
  // The card restarts into the candidate for the light test and comes back
  // slow: every reply from then on takes 5 s (D9's stage).
  await expect.poll(() => card.requests.some(r => r.method === 'POST' && r.path === '/api/wiring/activate'), { timeout: 120_000 }).toBe(true);
  card.setReplyDelay(SLOW_REPLY_MS);

  const confirm = page.getByTestId('wiring-test-confirm');
  await expect(confirm, 'the light test opens on the card that is testing the wiring').toBeVisible({ timeout: 240_000 });
  expect(await falseFailures(page), 'no failure wording about a save that landed').toEqual([]);
  expect(card.state.wiringTestActive).toBe(true);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/wiring/confirm')).toHaveLength(0);
  await confirm.click();
  await expect(page.getByText('Confirming the wiring with the card…')).toBeVisible();
  const checking = page.getByText(/Wiring confirmed\. Revision \d+ is now the card’s working setup\. Checking card status/);
  await expect(checking).toBeVisible({ timeout: 120_000 });
  // Sample within the final read. Waiting for these controls to disappear
  // could pass just because navigation to Patterns eventually removed them.
  const pending = await checking.evaluate(el => ({
    busy: el.getAttribute('aria-busy'),
    save: Boolean(document.querySelector('[data-testid="layout-send-to-card"]')),
    premature: Boolean(document.querySelector('[data-testid="setup-open-patterns"]'))
      || document.querySelector('[data-testid="setup-progress"]')?.textContent === 'Setup complete',
    prompt: /Keep the new setup if they look right|Confirm or restore it|Check the wall|Nothing is permanent yet/.test(document.body.innerText),
    connection: document.querySelector('[data-testid="setup-identity-connection"]')?.textContent,
  }));
  expect(pending).toMatchObject({ busy: 'true', save: false, prompt: false, premature: false });
  expect(pending.connection).toContain('Checking card');
  await expect(page).toHaveURL(/#screen=pattern$/, { timeout: 60_000 });
  expect({ projectId: card.state.projectId, pixels: card.state.pixels, testing: card.state.wiringTestActive })
    .toEqual({ projectId, pixels: 41, testing: false });
  expect(card.requests.filter(r => r.method === 'POST' && r.path.startsWith('/api/wiring/') && !r.path.endsWith('/discover'))
    .map(r => r.path)).toEqual(['/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/confirm']);
  expect(await falseFailures(page)).toEqual([]);
});
