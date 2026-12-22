// Interruption 6: a card that answers, but slowly — 5 s for every reply — for
// the whole of first setup (the [J01] walk: pair a factory-blank card, find
// its strip, count it, install the real project through the light test, play
// a pattern). Every step must finish, the card must end holding the
// discovered project, nothing may say a step failed, and after each of the
// owner's actions Studio must show it is working within 3 s.
// Real-timing practice card. Plan: todo/plans/practice-card-interruptions.md.
import { test, expect } from '@playwright/test';
import { settleEndCheck, stopRunAt } from './ux/drivers';
import type { Locator, Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { FALSE_FAILURE_WORDING } from './harness/falseFailureWatch';
import {
  realPracticeCard, linkState, startWordsLog, startQuietWatch, stopQuietWatch, startNotTakenWatch, notTakenSeen,
  reportWords, QUIET_LIMIT_MS,
} from './harness/interruptions';
import type { InterruptionCard } from './harness/interruptions';

const SLOW_REPLY_MS = 5_000;
const STEP_MS = 120_000;

test.describe.configure({ timeout: 900_000 });

let practice: InterruptionCard | null = null;
test.afterEach(async ({ page }, info) => {
  if (practice && info.status !== info.expectedStatus) {
    const { requests, frames } = practice.card;
    const origin = requests[0]?.at || 0;
    console.log('First setup requests', frames.length, 'frame chunks', JSON.stringify(requests.filter(
      r => r.method === 'POST' || r.path === '/api/firmware-info',
    ).slice(-40).map(
      r => [r.at ? r.at - origin : 0, r.method, r.path],
    )));
  }
  await reportWords(page, practice, info);
  practice = null;
});

type Gap = { step: string; gapMs: number; gapText: string };

/** One owner action, then wait for what it leads to; keep the longest silent stretch in between. */
async function step(page: Page, gaps: Gap[], name: string, act: () => Promise<unknown>, until: () => Promise<unknown>) {
  await test.step(name, async () => {
    // Never finish sampling on a blank line in the multi-line page text.
    await startQuietWatch(page, '(?!)');
    await act();
    await until();
    const quiet = await stopQuietWatch(page);
    gaps.push({ step: name, gapMs: quiet.gapMs, gapText: quiet.gapText });
  });
}

const visible = (l: Locator) => () => expect(l).toBeVisible({ timeout: STEP_MS });

test('pairing a factory-blank card that answers in 5 s: it pairs, and Studio never shows a raw error', async ({ page }) => {
  practice = realPracticeCard(cardState('factory-blank'));
  practice.card.setReplyDelay(SLOW_REPLY_MS);
  await practice.card.install(page);
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await startWordsLog(page);
  const pair = page.getByRole('button', { name: 'Connect this card', exact: true });
  await expect(pair).toBeVisible({ timeout: STEP_MS });
  await startQuietWatch(page, '(?!)');
  await pair.click();
  await expect.configure({ soft: true }).poll(() => linkState(page), {
    timeout: 60_000, message: 'Connect this card connects a slow card on the first press',
  }).toMatch(/^connected-/);
  const quiet = await stopQuietWatch(page);
  const screen = await page.locator('body').innerText();
  expect.soft(screen, 'no raw browser error text').not.toMatch(/signal is aborted|AbortError|Failed to fetch|TypeError/i);
  expect.soft(quiet.gapMs, `longest wait with nothing on screen began at: ${quiet.gapText}`).toBeLessThan(QUIET_LIMIT_MS);
  const verified = await page.evaluate(async () => {
    const { getActiveCardTransportAuthority } = await import('/src/lib/cardTransport.js');
    const authority = getActiveCardTransportAuthority();
    if (!authority) return null;
    const status = await authority.request('/api/status');
    return { host: authority.host, cardId: authority.cardId, bootId: authority.bootId, status };
  });
  expect(verified).toMatchObject({
    cardId: practice.card.state.cardId,
    status: { cardId: practice.card.state.cardId },
  });
  expect(verified?.bootId).toBe(practice.card.state.bootId);
  expect(verified?.status.bootId).toBe(verified?.bootId);
  expect(practice.card.requests.filter(request => !['GET', 'OPTIONS'].includes(request.method))).toEqual([]);
});

test('first setup after pairing, card answering in 5 s: every step finishes, the card holds the project, never silent for 3 s', async ({ page }) => {
  practice = realPracticeCard(cardState('factory-blank'));
  const { card } = practice;
  await card.install(page);
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await startWordsLog(page);
  const gaps: Gap[] = [];
  const t0 = Date.now();

  const pair = page.getByRole('button', { name: 'Connect this card', exact: true });
  await expect(pair).toBeVisible({ timeout: STEP_MS });
  // Paired at the card's normal speed (pairing at 5 s is the test above), then slow from here on.
  await pair.click();
  await expect.poll(() => linkState(page), { timeout: 30_000 }).toMatch(/^connected-/);
  // Only after pairing can "Not connected" be a false disconnect.
  await startNotTakenWatch(page, [
    ...FALSE_FAILURE_WORDING, 'failed', 'could not', 'Studio is not lighting the strip',
    'Finish Wi-Fi, then return here', 'Recover lights is the check to run first',
    'Finish the earlier setup phases', 'No active light test',
  ]);
  card.setReplyDelay(SLOW_REPLY_MS);
  const journey = page.getByTestId('setup-journey');
  await expect(journey).toHaveAttribute('data-journey-task', 'discover-lights', { timeout: STEP_MS });

  await step(page, gaps, 'open find-my-strips', () => page.getByTestId('setup-lights-action').click(),
    visible(page.getByTestId('strip-discovery')));
  await step(page, gaps, 'probe GPIO 18', () => page.getByTestId('discovery-probe-18').click(),
    () => expect.poll(async () => card.state.beaconPinned === 18 || await page.getByTestId('discovery-probe-error').isVisible(), { timeout: STEP_MS }).toBe(true));
  expect(card.state.beaconPinned, 'the first press lit GPIO 18 without a retry prompt').toBe(18);
  await expect(page.getByTestId('discovery-start')).toBeEnabled({ timeout: STEP_MS });
  await expect(page.getByText(/Did the strip on GPIO 18 light up/)).toBeVisible();
  const before = card.frames.length;
  await step(page, gaps, 'start (bench install)', () => page.getByTestId('discovery-start').click(), async () => {
    await visible(page.getByTestId('discovery-color-proof'))();
    await expect(page.getByTestId('discovery-stream-live')).toBeVisible({ timeout: 35_000 });
    expect(card.frames.length, 'the strip actually received the colour test').toBeGreaterThan(before);
  });
  await step(page, gaps, 'colour row', () => page.getByTestId('discovery-colour-row-rgb').click(),
    visible(page.getByTestId('discovery-run')));
  await stopRunAt(page, 41);
  await settleEndCheck(page, 41);
  await step(page, gaps, 'end check', () => page.getByTestId('discovery-end-yes').click(),
    visible(page.getByTestId('discovery-done')));
  // This project began blank. Saving from the strip count replaces the
  // temporary discovery setup, then starts the light test automatically.
  // No visit to Layout, second Save or separate Start should be required.
  await expect(page.getByTestId('discovery-save-to-card')).toBeEnabled();
  const realProjectId = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.id || '');
  expect(realProjectId).toBeTruthy();
  await step(page, gaps, 'save and start light test', () => page.getByTestId('discovery-save-to-card').click(),
    visible(page.getByTestId('wiring-test-confirm')));
  expect(card.state.wiringTestActive).toBe(true);
  await step(page, gaps, 'confirm light test', () => page.getByTestId('wiring-test-confirm').click(),
    () => expect(page).toHaveURL(/#screen=pattern$/, { timeout: STEP_MS }));
  const beforePlay = card.requests.length;
  await step(page, gaps, 'play aurora', () => page.getByTestId('pattern-tile-aurora').click(),
    () => expect.poll(() => card.state.currentId, { timeout: 35_000 }).toBe('aurora'));
  expect(card.requests.slice(beforePlay).filter(r => r.method === 'POST' && r.path === '/api/control'
    && JSON.stringify(r.body).includes('aurora')), 'one tap sent one playback command').toHaveLength(1);

  console.log(`  first setup took ${Math.round((Date.now() - t0) / 1000)} s; gaps: ${JSON.stringify(gaps.map(g => `${g.step} ${g.gapMs}ms`))}`);
  expect.soft(card.state.projectId, 'the card holds the discovered project').toBe(realProjectId);
  expect.soft(card.state.pixels).toBe(41);
  expect.soft(card.state.wiringTestActive).toBe(false);
  expect(card.requests.filter(r => r.method === 'POST' && r.path.startsWith('/api/wiring/') && !r.path.endsWith('/discover'))
    .map(r => r.path)).toEqual(['/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/confirm']);
  expect.soft(await notTakenSeen(page), 'failure wording during a slow but healthy setup').toEqual([]);
  for (const gap of gaps) {
    expect.soft(gap.gapMs, `"${gap.step}": longest wait with nothing on screen began at: ${gap.gapText}`).toBeLessThan(QUIET_LIMIT_MS);
  }
});
