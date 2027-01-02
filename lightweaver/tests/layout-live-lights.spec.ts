import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { ControllerGuard } from './harness/controllerGuard';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';
import { toggleSpecs } from './harness/canvasView';
import { openCardFromBar } from './harness/cardTab';
import { useOwnerLayout } from './harness/ownerLayout';
import { installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { testBaseURL } from './testPort.mjs';

// Live in Layout: the practice card receives live frames while the
// switch is on, and gets its own look back when it goes off. Nothing is saved.

async function openLayoutWithCard(page: Page, practice: { timing?: 'real' | 'fast'; overrides?: Record<string, unknown> } = {}, cardOverrides: Record<string, unknown> = {}, off = false, priorPair = false) {
  const { card, timing } = createPracticeCard({
    ...cardState('playing'),
    ...cardOverrides,
    currentId: 'ocean',
    currentIndex: 0,
    patterns: [{ id: 'ocean', label: 'Ocean' }, { id: 'aurora', label: 'Aurora' }, { id: 'fire', label: 'Fire' }],
  }, { previewPlayback: {
    syncZones: false,
    zones: [{ id: 'outer', patternId: 'aurora' }, { id: 'inner', patternId: 'fire' }],
    installedLook: { id: 'ocean', brightness: 1 },
  }, ...practice });
  if (off) card.outOfBandBlackout(true);
  await card.install(page);
  if (!cardOverrides.exactWrites) await seedKnownCard(page);
  else {
    // Compare a pairing made against the current firmware with an older
    // remembered address returning to the same board after an update.
    await page.addInitScript(identity => {
      if (window.top !== window || localStorage.getItem('lw_card_identity_v1')) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
      localStorage.setItem('lw_card_host', identity.address);
      localStorage.setItem('lw_chip_card_host', identity.address);
    }, { version: 1, id: card.state.cardId, address: 'lightweaver.local',
      firmwareVersion: priorPair ? '1.2.4' : card.state.firmwareVersion,
      buildId: priorPair ? 'a'.repeat(40) : card.state.buildId,
      ...(!priorPair && { exactWritesRequired: true }) });
  }
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response;
  return { card, status, timing };
}

async function leadLayout(page: Page) {
  const control = page.getByTestId('controller-menu');
  await expect(control).toHaveAttribute('data-state', 'free', { timeout: 9000 });
  await control.click();
  await page.getByTestId('controller-claim').click();
  await expect(control).toHaveAttribute('data-state', 'owned');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('controller-panel')).toHaveCount(0);
}

async function openControlledLayout(page: Page, practice: Parameters<typeof openLayoutWithCard>[1] = {}, overrides = {}) {
  const current = await openLayoutWithCard(page, practice, overrides);
  await leadLayout(page);
  return current;
}

// The header identifies the picture after an explicit choice of control or an eligible edit.
const follows = (page: Page, timeout = 15_000) => expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout });

for (const panel of ['arrange', 'wiring'] as const) {
  test(`an external blackout prevents automatic ${panel} frames and remains in charge across a browser reload`, async ({ page }, info) => {
    test.setTimeout(150_000);
    if (panel === 'wiring') {
      // The device switch can retain the selected pattern and mark only the
      // whole output off. The pattern name and per-section flags stay put.
      await page.addInitScript(() => {
        const fetchCard = window.fetch.bind(window);
        window.fetch = async (input, options) => {
          const response = await fetchCard(input, options);
          const url = input instanceof Request ? input.url : String(input);
          if (!response.ok || !/\/api\/(zones|status)(?:\?|$)/.test(url)) return response;
          const data = await response.clone().json();
          if (data.currentPatternId === 'blackout') data.currentPatternId = 'ocean';
          if (data.blackout && Array.isArray(data.zones)) data.zones.forEach((zone: any) => { zone.blackout = false; });
          return new Response(JSON.stringify(data), { status: response.status, headers: response.headers });
        };
      });
    }
    const { card, status } = await openLayoutWithCard(page, {}, {}, true);
    await page.getByTestId('mode-' + panel).or(page.getByTestId('mode-' + panel + '-tab')).first().click();
    await page.waitForTimeout(3500);
    const assertOff = async () => {
      expect(await status()).toMatchObject({ streaming: false });
      expect(card.state.currentId).toBe('blackout');
      await expect(page.locator('[data-testid="piece-status"][data-follow="follows"]')).toHaveCount(0);
      await expect(page.getByTestId('card-project-chip').locator('.ct-live')).toHaveCount(0);
    };
    await page.screenshot({ path: info.outputPath('outside-off-' + panel + '.png') });
    expect(card.frames.length, 'no automatic frame while the controller says off').toBe(0);
    await assertOff();
    card.outOfBandBlackout(false);
    // A remote unmute is not authority for this viewer to start sending.
    await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing', { timeout: 38_000 });
    expect(card.frames).toHaveLength(0);
    await leadLayout(page);
    await follows(page, 38_000);
    await expect.poll(() => card.frames.length).toBeGreaterThan(0);
    // No UI press or project change. The normal status check must see an
    // external stop, release the stream, then keep it off through a reload.
    card.outOfBandBlackout(true);
    await expect.poll(async () => (await status())?.streaming, { timeout: 36_000 }).toBe(false);
    await assertOff();
    await page.waitForTimeout(1200);
    const stopped = card.frames.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForCardProject(page);
    await expect(page.getByTestId('card-tabs').locator(`[data-card="${card.state.cardId}"]`))
      .toHaveAttribute('data-dot', /^(on|problem)$/, { timeout: 20_000 });
    await page.waitForTimeout(3000);
    await assertOff();
    expect(card.frames).toHaveLength(stopped);
    const posts = card.requests.filter(r => r.method === 'POST');
    expect(posts.some(r => r.path === '/api/config')).toBe(false);
    expect(posts.filter(r => r.path === '/api/control' && !(r.body as any)?.cancelStream)).toEqual([]);
  });
}

test('Arrange: a viewer opening the drawing stays quiet until an explicit handoff, then the piece follows without a Live button', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing');
  await page.waitForTimeout(1100);
  expect(card.frames).toEqual([]);
  await leadLayout(page);
  await follows(page);
  await expect(page.getByTestId('piece-status')).toContainText('The piece follows your screen');
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });
  await expect(page.getByRole('button', { name: 'Live', exact: true })).toHaveCount(0);
  // Nothing was stored by following.
  expect(card.requests.filter(entry => entry.path === '/api/config' && entry.method === 'POST')).toHaveLength(0);
});

test('Wiring: the piece shows the white, blue and red marker by itself, and leaving Wiring brings the artwork back', async ({ page }) => {
  const { card, status } = await openControlledLayout(page);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
  await page.getByTestId('mode-arrange').click();
  await follows(page);
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(false);
  expect(await status()).toMatchObject({ streaming: true });
});

test('Stop lights means stop: the piece stays stopped until the design changes', async ({ page }) => {
  const { card, status } = await openControlledLayout(page);
  await page.getByTestId('mode-arrange').click();
  await follows(page);
  await page.evaluate(async () => { await (await import('/src/lib/lightsHold.js')).suspendLights('stop'); });
  await expect.poll(async () => (await status()).streaming).toBe(false);
  const frames = card.frames.length;
  await page.waitForTimeout(3500);
  expect(card.frames.length).toBe(frames);
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-fire').click();
  await follows(page);
  await expect.poll(() => card.frames.length).toBeGreaterThan(frames);
});

test('A card that holds another piece is never lit by itself or described as holding this one', async ({ page }, info) => {
  test.setTimeout(90000);
  const { card } = await openControlledLayout(page);
  await page.getByTestId('mode-arrange').click();
  await follows(page);
  await page.evaluate(() => { window.location.hash = '#screen=card&section=preferences'; });
  // Even the same title, fingerprint and revision cannot substitute for the
  // ID reported by the board. The outgoing document remains open in Studio.
  const localId = card.state.projectId;
  card.state.projectId = 'another-piece';
  await page.waitForTimeout(7000);
  const frames = card.frames.length;
  const before = card.requests.length;
  await page.evaluate(() => { window.location.hash = '#screen=layout'; });
  await page.getByTestId('mode-arrange').click();
  await page.waitForTimeout(3000);
  const header = page.getByTestId('layout-check-and-install');
  expect.soft(card.frames.length).toBe(frames);
  await expect.soft(page.getByTestId('piece-status')).toHaveCount(0, { timeout: 4000 });
  await expect.soft(header).toContainText('Save to card', { timeout: 4000 });
  await expect.soft(header).not.toHaveAttribute('data-save-state', 'on-card', { timeout: 1500 });
  const menu = page.getByTestId('timeline-card');
  await expect.soft(menu).toHaveText('Card', { timeout: 1800 });
  await menu.click();
  await expect(page.getByTestId('timeline-card-menu')).toBeVisible();
  await page.screenshot({ path: info.outputPath('other-project-layout.png') });
  await expect.soft(page.getByTestId('timeline-card-play-on')).toBeVisible({ timeout: 1800 });
  for (const command of ['carry', 'stay', 'next', 'previous']) {
    await expect.soft(page.getByTestId('timeline-card-' + command)).toHaveCount(0, { timeout: 500 });
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const patterns = page.getByTestId('pattern-install-on-card');
  await expect(patterns).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath('other-project-patterns.png') });
  await expect.soft(page.getByText('Card holds another project', { exact: true })).toBeVisible({ timeout: 2000 });
  await expect.soft(page.getByTestId('physical-preview-status')).toContainText('Ocean', { timeout: 2500 });
  await expect.soft(patterns).not.toHaveAttribute('data-save-state', 'on-card', { timeout: 1500 });
  await expect.soft(patterns).not.toContainText(/On the card|On the piece|Installed on card/, { timeout: 1500 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(localId);
  expect(card.frames.length).toBe(frames);
  expect(hardwareRequests(card, before)).toEqual([]);
});

test('Wiring: Test on a pin lights that pin on the card and the test off keeps the piece following', async ({ page }) => {
  const { card, status } = await openControlledLayout(page);
  await page.getByTestId('mode-wiring').click();
  // Select a GPIO, then Test lights scopes to that pin.
  await page.locator('[data-wire-pin-head]').first().click();
  const test = page.getByTestId('wire-check');
  await expect(test).toBeVisible();
  await follows(page);
  await test.click();
  await expect(test).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });
  await expect(page.locator('.lyr-wire-row.is-testing').first()).toBeVisible();

  await test.click();
  await expect(test).toHaveAttribute('aria-pressed', 'false');
  await follows(page);
  expect(await status()).toMatchObject({ streaming: true });
});

test('Wiring: Check wiring lights every strip blue to red on the card, follows a split and a flip, and the test off keeps the piece following', async ({ page }) => {
  const { card, status } = await openControlledLayout(page);
  await page.getByTestId('mode-wiring').click();
  const check = page.getByTestId('wire-check');
  await follows(page);
  // The card's colour calibration tints what Studio sends, so read the marker by channel.
  const BLUE = 'blue';
  const RED = 'red';
  const kind = (hex: string) => {
    const [r, g, b] = [0, 2, 4].map(at => parseInt(String(hex).slice(at, at + 2), 16));
    if (!r && !g && !b) return 'dark';
    if (!r && !g) return 'blue';
    if (!g && !b) return 'red';
    return 'white';
  };
  const last = () => (card.frames.at(-1) || []).map(kind);
  const count = (name: string) => last().filter(value => value === name).length;
  const rows = page.locator('[data-wire-row]');
  // The card's project arrives verified and locked; editing needs it unlocked (in Specs).
  await toggleSpecs(page);
  await page.getByTestId('unlock-wiring').click();
  await toggleSpecs(page);
  await expect(page.getByTestId('wiring-panel')).toBeVisible();

  await check.click();
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => count(BLUE)).toBe(await rows.count());
  expect(count('dark')).toBe(0);
  expect(await status()).toMatchObject({ streaming: true });

  // Cut a strip in two: the new end lights at once. Picking a row narrows the test to that strip,
  // and clearing the selection (Escape) widens it to the whole piece again.
  await rows.first().click();
  await page.getByTestId('wire-split').click();
  await expect(rows).toHaveCount(2);
  await page.locator('body').press('Escape');
  await expect(page.getByTestId('wire-test-scope')).toHaveText('whole piece');
  await expect.poll(() => count(BLUE)).toBe(2);
  expect(count(RED)).toBe(2);
  expect(count('dark')).toBe(0);

  // Flip the first strip: its blue moves to its other end on the lights at once.
  const before = last();
  const firstBlue = before.indexOf(BLUE);
  const firstRed = before.indexOf(RED);
  expect(firstBlue).toBeLessThan(firstRed);
  // The flip sits on the row, beside the minus.
  const flip = rows.first().locator('[data-testid^="wire-flip-"]');
  await expect(flip).toBeEnabled();
  await flip.click();
  await expect(flip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => last()[firstBlue]).toBe(RED);
  expect(last()[firstRed]).toBe(BLUE);
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  if (process.env.LW_CHECK_EVIDENCE) await page.screenshot({ path: `${process.env.LW_CHECK_EVIDENCE}/wiring-check-flipped.png` });

  await check.click();
  await expect(check).toHaveAttribute('aria-pressed', 'false');
  // A pin test straight after the check needs no new start: the stream is still up.
  await page.locator('[data-wire-pin-head]').first().click();
  const pinTest = page.getByTestId('wire-check');
  const framesBefore = card.frames.length;
  const clicked = Date.now();
  await pinTest.click();
  await expect(pinTest).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => card.frames.length).toBeGreaterThan(framesBefore + 2);
  expect(Date.now() - clicked).toBeLessThan(1500);
  expect(await status()).toMatchObject({ streaming: true });
  await pinTest.click();
  await expect(pinTest).toHaveAttribute('aria-pressed', 'false');
  await follows(page);
  expect(await status()).toMatchObject({ streaming: true });
});

function hardwareRequests(card: Awaited<ReturnType<typeof openLayoutWithCard>>['card'], position: number) {
  return card.requests.slice(position).filter(request => request.method === 'POST'
    && ['/api/control', '/api/config', '/api/recover-lights', '/api/light-test', '/api/wiring/rollback'].includes(request.path));
}

test('A saved color check URL never starts a test, rewrites the order or turns off lights on leaving', async ({ page }, info) => {
  const { card } = await openLayoutWithCard(page);
  const url = '/#screen=card&section=settings&tool=color-order';
  const before = card.requests.length;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const panel = page.getByRole('region', { name: 'LED color order' });
  await expect(panel).toBeVisible();
  await page.waitForTimeout(1800);
  await page.screenshot({ path: info.outputPath('colors-open-only.png') });
  expect.soft(hardwareRequests(card, before)).toEqual([]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(panel).toBeVisible();
  await page.waitForTimeout(2500);
  await expect.soft(panel.getByRole('button', { name: 'Start color check', exact: true })).toBeVisible({ timeout: 2000 });
  expect.soft(hardwareRequests(card, before)).toEqual([]);
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
  await expect(panel).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(hardwareRequests(card, before)).toEqual([]);
});

test('A deliberate color check in Settings uses red then green frames and a separate order decision', async ({ page }, info) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.goto('/#screen=card&section=settings&tool=color-order', { waitUntil: 'domcontentloaded' });
  const panel = page.getByRole('region', { name: 'LED color order' });
  await expect(panel).toBeVisible();
  const before = card.requests.length;
  const picture = () => [...new Set(card.frames.at(-1) || [])];
  await panel.getByRole('button', { name: 'Start color check', exact: true }).click({ timeout: 7000 });
  await expect(panel).toContainText('Step 1 of 2');
  await expect.poll(picture).toEqual(['400000']);
  expect(card.frames.at(-1)).toHaveLength(card.state.pixels);
  await page.screenshot({ path: info.outputPath('settings-test-red.png') });
  await panel.getByRole('button', { name: 'Green', exact: true }).click();
  await expect(panel).toContainText('Step 2 of 2');
  await expect.poll(picture).toEqual(['004000']);
  // On narrower windows the remaining buttons move under the pointer.
  // A hover tooltip must not become part of the button's spoken name.
  const red = panel.locator('.lwb-quiz-answer.is-r');
  await red.hover();
  await expect(red).toHaveAccessibleName('Red');
  await panel.getByRole('button', { name: 'Red', exact: true }).click();
  const apply = panel.getByRole('button', { name: 'Apply RGB to this card', exact: true });
  await expect(apply).toBeEnabled();
  expect(hardwareRequests(card, before)).toEqual([]);
  await page.screenshot({ path: info.outputPath('settings-apply.png') });
  await apply.click();
  await expect.poll(() => orderWrites(card).map(r => r.body)).toEqual([{ colorOrder: 'RGB' }]);
  await expect(panel.getByTestId('strip-color-order')).toHaveText('RGB');
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
  await expect(panel).toHaveCount(0);
  await page.waitForTimeout(1000);
  // This older WebSocket card ends its own temporary stream using a bare
  // cancelStream. No blackout, brightness, recovery, or second order write.
  expect(hardwareRequests(card, before).map(r => r.body)).toEqual([{ colorOrder: 'RGB' }, { cancelStream: true }]);
  expect(await status()).toMatchObject({ led: { colorOrder: 'RGB' }, streaming: false, currentLookId: 'ocean' });
  expect(card.state.currentId).toBe('ocean');
});

function orderWrites(card: Awaited<ReturnType<typeof openLayoutWithCard>>['card']) {
  return card.requests.filter(request => request.method === 'POST' && request.path === '/api/control'
    && (request.body as { colorOrder?: string })?.colorOrder);
}

test('Wiring: Check colors refuses to guess a missing live order from the design', async ({ page }, info) => {
  const { card } = await openControlledLayout(page);
  Object.assign(card.state, { liveColorOrder: '???' });
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await page.getByTestId('wire-colors-check').click();
  const panel = page.getByTestId('wire-colors');
  await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
  await expect.soft(panel.getByRole('alert')).toBeVisible({ timeout: 7000 });
  await page.screenshot({ path: info.outputPath('colors-no-baseline.png') });
  expect.soft(orderWrites(card)).toEqual([]);
  await expect.soft(page.getByTestId('wire-colors-yes')).toHaveCount(0);
  await expect(page.getByTestId('wire-colors-no')).toHaveCount(0);
});

for (const when of ['between answers', 'after acknowledgement'] as const) {
  test('Wiring: Check colors rejects a changed report ' + when, async ({ page }, info) => {
    // This particular device can acknowledge a write without reporting its
    // order in that reply. It keeps the prior value on the next status read.
    if (when === 'after acknowledgement') {
      await page.addInitScript(() => {
        const request = window.fetch.bind(window);
        let applied = false;
        window.fetch = async (input, options) => {
          const response = await request(input, options);
          const url = input instanceof Request ? input.url : String(input);
          if (!response.ok) return response;
          if (/\/api\/(exact\/v1\/)?control(?:\?|$)/.test(url) && String(options?.body).includes('colorOrder')) applied = true;
          if (!applied || !/\/api\/status(?:\?|$)/.test(url)) return response;
          const data = await response.clone().json();
          if (data.led) data.led.colorOrder = 'GRB';
          return new Response(JSON.stringify(data), { status: response.status, headers: response.headers });
        };
      });
    }
    const { card } = await openControlledLayout(page);
    await page.getByTestId('mode-wiring').click();
    await follows(page);
    await page.getByTestId('wire-colors-check').click();
    await page.getByTestId('wire-colors-no').click();
    await page.getByTestId('wire-colors-G').click();
    if (when === 'between answers') Object.assign(card.state, { liveColorOrder: 'BRG' });
    await page.getByTestId('wire-colors-R').click();
    const panel = page.getByTestId('wire-colors');
    await expect.soft(panel.getByRole('alert')).toBeVisible({ timeout: 7000 });
    await page.screenshot({ path: info.outputPath(when === 'between answers' ? 'colors-changed.png' : 'colors-uncertain.png') });
    await expect.soft(panel).not.toContainText('Fixed');
    expect(orderWrites(card).map(r => r.body)).toEqual(when === 'between answers' ? [] : [{ colorOrder: 'RGB' }]);
  });
}

test('Wiring: Check colors lights each strip red, green and blue, and two answers fix a swapped order', async ({ page }, info) => {
  const { card, status } = await openControlledLayout(page);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  const colors = page.getByTestId('wire-colors-check');
  expect(await status()).toMatchObject({ led: { colorOrder: 'GRB' } });
  const row = page.getByTestId('wiring-panel').locator('[data-wire-row]').first();
  await expect(row).toBeVisible();
  const baseline = (await row.boundingBox())!;
  await colors.click();
  await expect(colors).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wire-colors')).toContainText('red, then green, then blue');
  expect(Math.abs((await row.boundingBox())!.y - baseline.y)).toBeLessThan(1);
  expect((await page.getByTestId('wire-colors').boundingBox())!.y).toBeGreaterThanOrEqual(baseline.y + baseline.height - 1);
  const kinds = () => {
    const frame = (card.frames.at(-1) || []).map(String);
    return ['400000', '004000', '000040'].map(hex => frame.filter(value => value.toLowerCase() === hex).length);
  };
  await expect.poll(async () => Math.min(...kinds())).toBeGreaterThan(0);
  expect(new Set((card.frames.at(-1) || []).map(String)).size).toBe(3);

  expect.soft(orderWrites(card)).toEqual([]);
  // The piece shows green where red was sent, and red where green was sent.
  await page.getByTestId('wire-colors-no').click();
  await page.getByTestId('wire-colors-G').click();
  expect.soft(orderWrites(card)).toEqual([]);
  await page.getByTestId('wire-colors-R').click();
  await expect(page.getByTestId('wire-colors')).toContainText('Fixed');
  await page.screenshot({ path: info.outputPath('colors-verified.png') });
  expect.soft(orderWrites(card).map(r => r.body)).toEqual([{ colorOrder: 'RGB' }]);
  expect(await status()).toMatchObject({ led: { colorOrder: 'RGB' } });
  // The lights stay on the check while the order changes: nothing goes dark.
  expect(await status()).toMatchObject({ streaming: true });
  await page.getByTestId('wire-colors-yes').click();
  await expect(page.getByTestId('wire-colors')).toHaveCount(0);
  await follows(page);
  expect(Math.abs((await row.boundingBox())!.y - baseline.y)).toBeLessThan(1);
  expect(orderWrites(card)).toHaveLength(1);
  expect(await status()).toMatchObject({ streaming: true });
});

test('Wiring: when the card still holds earlier wiring, Test lights still lights the shared wire, keeps the extra one dark and says what differs', async ({ page }) => {
  const { card } = await openControlledLayout(page);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await toggleSpecs(page);
  await page.getByTestId('unlock-wiring').click();
  await toggleSpecs(page);
  await expect(page.getByTestId('wiring-panel')).toBeVisible();
  // Matching wiring shows no warning.
  await expect(page.getByTestId('wiring-card-differs')).toHaveCount(0);
  const rows = page.getByTestId('wiring-panel').locator('[data-wire-row]');
  await expect(rows.first()).toBeVisible();
  const before = await rows.first().boundingBox();

  // The card is found holding a second data wire this project does not have.
  // The explanation must stay visible without moving the strip being edited.
  const held = (await card.handleBridge('status', {})).response.outputs[0];
  card.state.explicitOutputs = [
    { id: 'out2', pin: held.pin === 17 ? 18 : 17, pixels: 12, segments: [{ id: 'run-extra', count: 12, direction: 'forward' }] },
    { ...held },
  ];
  // Studio reads the card's wiring on its 5 second status poll; let one pass
  // so the press below is judged against what the card holds now.
  await page.waitForTimeout(7000);
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  const kinds = card.frames.at(-1)!.map(markerKind);
  expect(kinds).toHaveLength(12 + Number(held.pixels));
  expect(kinds.slice(0, 12).every(kind => kind === 'dark')).toBe(true);
  expect(kinds[12]).toBe('blue');
  expect(kinds.at(-1)).toBe('red');

  const line = page.getByTestId('wiring-card-differs');
  await expect(line).toContainText('is on the card but not in this project');
  await expect(page.getByTestId('wiring-card-save')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('wiring-notice.jpg') });
  expect(Math.abs((await rows.first().boundingBox())!.y - before!.y)).toBeLessThan(1);
  const last = (await rows.last().boundingBox())!;
  expect((await line.boundingBox())!.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
  await expect(page.getByTestId('wiring-card-save')).toBeInViewport({ ratio: 0.95 });
});

// Responsiveness. These run on the Real-timing practice card, with its random
// silences and reply jitter off so a time limit below measures Studio, not a
// quiet card. (With jitter on, Real-timing sometimes loses the first read of
// the card's project to Studio's blank one, on the unchanged tree too.)
const REAL = { timing: 'real' as const, overrides: { spontaneousSilence: null, replyJitter: 0 } };
const markerKind = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map(at => parseInt(String(hex).slice(at, at + 2), 16));
  if (!r && !g && !b) return 'dark';
  if (!r && !g) return 'blue';
  if (!g && !b) return 'red';
  return 'white';
};
const isTestFrame = (frame: string[] | undefined) => {
  const kinds = (frame || []).map(markerKind);
  return kinds.includes('blue') && kinds.includes('red') && !kinds.includes('dark');
};
const releases = (card: { requests: { path: string; body: unknown }[] }) => card.requests
  .filter(entry => entry.path === '/api/control' && (entry.body as { cancelStream?: boolean } | null)?.cancelStream === true).length;

test('Opening Wiring after taking control from installed playback lights the strip within a few seconds, and Test lights says so at once', async ({ page }) => {
  const { card, status } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await expect.poll(() => card.frames.length, { timeout: 5000 }).toBeGreaterThan(0);
  await follows(page);
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights', { timeout: 1500 });
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 1500 }).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
});

test('Test lights: with Arrange live already streaming, switching to Wiring and testing never lets the card go back to its own look', async ({ page }) => {
  const { card, status } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-arrange').click();
  await follows(page);
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await follows(page);
  await expect.poll(async () => (await status()).streaming).toBe(true);
  expect(isTestFrame(card.frames.at(-1))).toBe(false);

  // Poll the card's own report through the whole switch.
  const seen: boolean[] = [];
  let watching = true;
  const watcher = (async () => {
    while (watching) { seen.push((await status()).streaming === true); await new Promise(resolve => setTimeout(resolve, 15)); }
  })();
  const releasesBefore = releases(card);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await page.getByTestId('wire-check').click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 5000 }).toBe(true);
  await page.waitForTimeout(600);
  watching = false;
  await watcher;
  expect(seen.length).toBeGreaterThan(5);
  expect(seen.every(Boolean), 'the card reported streaming: false at some point in the switch').toBe(true);
  expect(releases(card)).toBe(releasesBefore);
});

test('Test lights: a pattern command sent from this window while the test is on does not stop the stream', async ({ page }) => {
  const { card, status } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await page.getByTestId('wire-check').click();
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);
  const releasesBefore = releases(card);
  const controlsBefore = card.requests.filter(entry => entry.path === '/api/control').length;
  const answer = await page.evaluate(async () => {
    const live = await import('/src/lib/cardLiveControl.js');
    const reply = await live.pushLivePreviewToCard({ patternId: 'fire', brightness: 0.8 }, { latestOnly: false, autoDiscover: false });
    return { ok: reply?.ok === true };
  });
  expect(answer.ok).toBe(true);
  const controls = card.requests.filter(entry => entry.path === '/api/control');
  expect(controls.length).toBeGreaterThan(controlsBefore);
  expect(controls.some(entry => (entry.body as { patternId?: string }).patternId === 'fire' && !('cancelStream' in (entry.body as object)))).toBe(true);
  const framesAfter = card.frames.length;
  await page.waitForTimeout(500);
  expect(releases(card)).toBe(releasesBefore);
  expect(await status()).toMatchObject({ streaming: true });
  expect(card.frames.length).toBeGreaterThan(framesAfter);
  expect(isTestFrame(card.frames.at(-1))).toBe(true);
});

test('Test lights keeps its frames and explains why the installed pattern cannot take over', async ({ page }, info) => {
  const { card } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  const check = page.getByTestId('wire-check');
  await check.click();
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);
  const start = card.requests.length;
  const released = releases(card);
  await openCardFromBar(page);
  const drawer = page.locator('#card-control-drawer');
  const next = drawer.getByRole('button', { name: 'Next pattern' });
  await expect(next).toBeVisible({ timeout: 8_000 });
  if (await next.isEnabled()) await next.click();
  const frames = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 5_000 }).toBeGreaterThan(frames + 5);
  await expect.soft(drawer).toContainText(/test lights|light test|wiring/i, { timeout: 2_500 });
  await page.screenshot({ path: info.outputPath('wire-and-installed.png') });
  expect(releases(card)).toBe(released);
  expect(isTestFrame(card.frames.at(-1))).toBe(true);
  await page.getByRole('button', { name: 'Close card controls' }).click();
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  expect(card.requests.slice(start).filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)).toHaveLength(0);
});

test('Arrange live: a pattern click on Patterns right after leaving Layout shows at once, and then the piece follows Patterns', async ({ page }) => {
  const { card, status } = await openControlledLayout(page);
  await page.getByTestId('mode-arrange').click();
  await follows(page);
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await follows(page);
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });

  // The owner moves to Patterns and clicks a pattern in the same breath, before
  // Layout's stream has finished letting go. Layout is not in front, so it no
  // longer counts as holding the lights and the click asks the card to drop the stream.
  const controlsBefore = card.requests.filter(entry => entry.path === '/api/control').length;
  const held = await page.evaluate(async () => {
    window.location.hash = '#screen=pattern';
    await new Promise(resolve => setTimeout(resolve, 50));
    const hold = await import('/src/lib/lightsHold.js');
    const heldAtClick = hold.lightsHeld();
    const live = await import('/src/lib/cardLiveControl.js');
    await live.pushLivePreviewToCard({ patternId: 'fire', brightness: 0.8 }, { latestOnly: false, autoDiscover: false });
    return heldAtClick;
  });
  expect(held, 'Layout does not hold the lights once Patterns is in front').toBe(false);
  const controls = card.requests.filter(entry => entry.path === '/api/control').slice(controlsBefore);
  expect(controls.some(entry => (entry.body as { patternId?: string }).patternId === 'fire'
    && (entry.body as { cancelStream?: boolean }).cancelStream === true)).toBe(true);
  // From here the piece follows Patterns, the page in front.
  await follows(page);
});

test('Test lights: with a playlist playing, the test takes the lights and the playlist is still playing when Layout is left', async ({ page }) => {
  const { card, status } = await openControlledLayout(page, REAL);
  Object.assign(card.state, {
    playlistEntries: [{ patternId: 'aurora', dwellSeconds: 600 }, { patternId: 'fire', dwellSeconds: 600 }],
    playlistEnabled: true, playlistPlaying: true, playlistEntryIndex: 0, playlistRemainingSeconds: 600,
  });
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await expect.poll(async () => (await status()).playlist?.playing).toBe(true);
  const test = page.getByTestId('wire-check');
  await test.click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
  expect((await status()).playlist.playing).toBe(true);

  await test.click();
  await expect(test).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => { window.location.hash = '#screen=card&section=preferences'; });
  await expect.poll(async () => (await status()).streaming, { timeout: 5000 }).toBe(false);
  expect((await status()).playlist).toMatchObject({ configured: true, playing: true, entryIndex: 0 });
  expect(card.state.playlistPlaying).toBe(true);
});

test('Leaving Layout gives the card its own look back within a few seconds', async ({ page }) => {
  const { card, status } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  const test = page.getByTestId('wire-check');
  await test.click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights');
  await test.click();
  await page.evaluate(() => { window.location.hash = '#screen=card&section=preferences'; });
  await expect.poll(async () => (await status()).streaming, { timeout: 5000 }).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'ocean' });
  await expect(page.getByTestId('wire-check-lights-state')).toHaveCount(0);
});

test('Test lights: an interruption on the same boot says reconnecting and keeps the active test', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { card, status, timing } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  const check = page.getByTestId('wire-check');
  await check.click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights');

  const restartedAt = Date.now();
  timing.restart();
  // Frames stop reaching the card; the button does not let go and the line says why.
  // The line must say so while the card is still gone, well before the lean session gives up at 5 seconds.
  const line = page.getByTestId('wire-check-lights-state');
  await expect(line).toHaveText('Reconnecting to the card. The lights will follow again by themselves.', { timeout: 25_000 });
  expect(Date.now() - restartedAt, 'the line stopped saying "On the lights" within 4 seconds of the card going quiet').toBeLessThan(4000);
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: info.outputPath('during-test-interruption.png') });
  await expect.soft(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'reconnecting', { timeout: 2900 });

  // The card comes back (about 14 s after the restart) and frames reach it again with no click.
  const before = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 60_000 }).toBeGreaterThan(before + 3);
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 10_000 }).toBe(true);
  await expect(line).toHaveText('On the lights', { timeout: 20_000 });
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'light-test');
  await page.screenshot({ path: info.outputPath('after-test-interruption.png') });
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await status()).streaming, { timeout: 10_000 }).toBe(true);
});

test('The piece follows the tab in front: Arrange moves to the Wiring marker and back and the card never reports streaming false', async ({ page }) => {
  const { card, status } = await openControlledLayout(page, REAL);
  await page.getByTestId('mode-arrange').click();
  await follows(page);
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await follows(page);
  await expect.poll(async () => (await status()).streaming).toBe(true);
  expect(isTestFrame(card.frames.at(-1))).toBe(false);

  const seen: boolean[] = [];
  let watching = true;
  const watcher = (async () => {
    while (watching) { seen.push((await status()).streaming === true); await new Promise(resolve => setTimeout(resolve, 15)); }
  })();
  await page.getByTestId('mode-wiring').click();
  // The marker takes the lights by itself: no click on Live or Test lights.
  await follows(page, 5000);
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  await page.waitForTimeout(3000);
  expect(isTestFrame(card.frames.at(-1))).toBe(true);
  await page.getByTestId('mode-arrange').click();
  await follows(page, 5000);
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(false);
  await page.waitForTimeout(600);
  watching = false;
  await watcher;
  expect(seen.length).toBeGreaterThan(20);
  expect(seen.every(Boolean), 'the card reported streaming: false at some point in the tab switches').toBe(true);
});

test('Test lights with no card connected says why in text, not only in a tooltip', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wiring-panel')).toBeVisible();
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('Connect the card to see this on the strips.');
  await expect(page.getByTestId('wire-check-lights-state')).toBeVisible();
});

test('Two windows: a protected Wiring test must finish before the other editor can take control', async ({ context }, info) => {
  test.setTimeout(90000);
  const pageA = await context.newPage();
  const { card } = await openControlledLayout(pageA);
  await pageA.getByTestId('mode-wiring').click();
  await follows(pageA);
  const check = pageA.getByTestId('wire-check');
  await check.click();
  await expect(pageA.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);

  const pageB = await context.newPage();
  await card.install(pageB);
  await seedKnownCard(pageB);
  await pageB.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(pageB);
  await pageB.getByTestId('mode-arrange').click();
  const leader = (page: Page) => page.getByTestId('controller-menu');
  const take = (page: Page) => page.getByTestId('controller-take');
  await expect(leader(pageB)).toHaveAttribute('data-state', 'busy');
  await leader(pageB).click();
  await expect(take(pageB)).toBeDisabled();
  await expect(pageB.getByTestId('controller-message')).toContainText(/test|busy|finish/i);
  await pageB.screenshot({ path: info.outputPath('another-window-testing.png') });
  const before = card.frames.length;
  await pageB.waitForTimeout(1000);
  expect(card.frames.length).toBeGreaterThan(before);
  expect(card.frames.slice(before).every(isTestFrame)).toBe(true);
  await expect(check).toHaveAttribute('aria-pressed', 'true');

  await check.click();
  await follows(pageA);
  await expect(take(pageB)).toBeEnabled();
  await take(pageB).click();
  await expect(leader(pageA)).toHaveAttribute('data-state', 'other');
  await expect(leader(pageB)).toHaveAttribute('data-state', 'owned');
  await pageB.keyboard.press('Escape');
  await follows(pageB);
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(false);
  const sentByA: string[] = [];
  pageA.on('request', request => {
    if (request.method() === 'POST' && /\/api\/(?:exact\/v1\/)?(?:stream|control)/.test(request.url())) sentByA.push(request.url());
  });
  const during = card.frames.length;
  await pageA.waitForTimeout(2100);
  expect(sentByA).toEqual([]);
  expect(card.frames.length).toBeGreaterThan(during);
  await leader(pageA).click();
  await take(pageA).click();
  await expect(leader(pageB)).toHaveAttribute('data-state', 'other');
  await expect(leader(pageA)).toHaveAttribute('data-state', 'owned');
  await follows(pageA);
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);
  await expect(check).toHaveAttribute('aria-pressed', 'false');
});

test.describe('Test lights in the public Layout', () => {
  test.use({ baseURL: STUDIO_ORIGIN });

  const cases = [
    { delay: 0, alternate: '' },
    { delay: 4500, alternate: '' },
    { delay: 900, alternate: 'same card' },
    { delay: 900, alternate: 'other card' },
  ];
  for (const { delay, alternate } of cases) test('a rejected frame on a new boot retires the test before the idle check at ' + delay + ' ms'
    + (alternate ? ', setup address answers first for ' + alternate : ''), async ({ page }, info) => {
    test.setTimeout(65_000);
    await useOwnerLayout(page);
    await installHttpsStudio(page, testBaseURL);
    const { card } = await openLayoutWithCard(page, {}, {
      ownerNoTouch: true, exactWrites: true, studioStreamPriority: true,
    });
    await page.getByTestId('mode-wiring').click();
    await leadLayout(page);
    const button = page.getByTestId('wire-check');
    const line = page.getByTestId('wire-check-lights-state');
    await button.click();
    await expect(line).toHaveText('On the lights');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    // Hit both the first delivered frame and an established stream.
    if (delay) await page.waitForTimeout(delay);
    const oldBoot = card.state.bootId;
    const refused = page.waitForResponse(response =>
      response.url().endsWith('/api/exact/v1/stream/frame') && response.status() === 409);
    card.state.installedStartupPatternId = 'ocean';
    card.reboot();
    card.dropFrameSockets(true);
    const seen = card.requests.length;
    const frames = card.frames.length;
    expect(card.state.bootId).not.toBe(oldBoot);
    await refused;
    await expect.soft(button).toHaveAttribute('aria-pressed', 'false', { timeout: 5000 });
    await page.screenshot({ path: info.outputPath('https-boot-guard.png') });
    await expect(page.getByRole('alert').filter({ hasText: 'Start the test again' })).toBeVisible({ timeout: 1000 });
    await expect(line.filter({ hasText: /Reconnecting/ })).toHaveCount(0);
    const sent = new Set<string>();
    const setupWrites: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.hostname === '192.168.4.1') setupWrites.push(url.pathname);
      if (request.method() === 'POST' && url.pathname.includes('/stream/')) sent.add(url.hostname);
    });
    if (alternate) {
      // Only discovery races the setup address. The verified link is still
      // lightweaver.local. A discovery win must never move the next claim.
      const other = alternate === 'other card'
        ? createPracticeCard(cardState('playing'), { cardId: 'lw-001122334488', timing: 'fast' }).card : null;
      if (other) await other.install(page, ['192.168.4.1']);
      let finish!: () => void;
      const delayed = new Promise<void>(resolve => { finish = resolve; });
      await page.route('http://lightweaver.local/api/status*', async route => {
        await delayed;
        await route.fallback();
      });
      try {
        const first = page.waitForResponse(response =>
          response.url() === 'http://192.168.4.1/api/status' && response.ok(), { timeout: 4000 });
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        const { cardId, bootId } = await (await first).json();
        expect(cardId).toBe((other || card).state.cardId);
        expect(bootId).toBe((other || card).state.bootId);
      } finally {
        finish();
      }
    }
    if (delay) await page.waitForTimeout(1740);
    const after = card.requests.slice(seen);
    expect(after.filter(r => r.method === 'GET' && r.path === '/api/status').length).toBeGreaterThanOrEqual(2);
    expect(after.filter(r => r.path.startsWith('/api/stream/') && r.exact?.bootId === card.state.bootId)).toEqual([]);
    expect(card.frames.length).toBe(frames);
    await expect(button).toHaveAttribute('aria-pressed', 'false', { timeout: 1000 });
    await button.click();
    await expect(line).toHaveText('On the lights', { timeout: 5000 });
    await expect(page.getByRole('alert').filter({ hasText: 'Start the test again' })).toHaveCount(0);
    expect(card.frames.length).toBeGreaterThan(frames);
    expect([...sent]).toEqual(['lightweaver.local']);
    expect(setupWrites).toEqual([]);
    expect(card.requests.filter(r => r.path === '/api/stream/frame').at(-1)?.exact)
      .toEqual({ cardId: card.state.cardId, bootId: card.state.bootId });
  });
});

test('A restart during Test lights retires the previous boot until another deliberate press', async ({ page }, info) => {
  test.setTimeout(65000);
  const { card } = await openControlledLayout(page, {}, { ownerNoTouch: true, exactWrites: true, studioStreamPriority: true });
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  const button = page.getByTestId('wire-check');
  await button.click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
  const before = card.state.bootId;
  card.state.installedStartupPatternId = 'ocean';
  card.reboot();
  card.dropFrameSockets(true);
  const seen = card.requests.length;
  await expect.poll(() => card.requests.slice(seen).filter(r => r.method === 'GET' && r.path === '/api/status').length,
    { timeout: 20000 }).toBeGreaterThanOrEqual(2);
  expect(before).not.toBe(card.state.bootId);
  await expect.soft(button).toHaveAttribute('aria-pressed', 'false', { timeout: 11000 });
  await page.screenshot({ path: info.outputPath('new-boot-before-retap.png') });
  const frames = card.frames.length;
  await page.waitForTimeout(1700);
  expect(card.frames.length).toEqual(frames);
  expect(card.requests.slice(seen).filter(r => r.path === '/api/stream/frame' && r.exact?.bootId === card.state.bootId)).toEqual([]);
  await expect(button).toHaveAttribute('aria-pressed', 'false', { timeout: 1500 });
  await button.click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
  await expect.poll(() => card.frames.length).toBeGreaterThan(frames);
  const last = card.requests.filter(r => r.path === '/api/stream/frame').at(-1)!;
  expect(last.exact).toEqual({ cardId: card.state.cardId, bootId: card.state.bootId });
  await page.screenshot({ path: info.outputPath('new-boot-after-retap.png') });
  // Starting a new test must immediately retire the previous instruction,
  // including the first few seconds before its ordinary dismiss timer.
  expect(await page.getByRole('alert').filter({ hasText: 'Start the test again' }).count()).toBe(0);
});

for (const coordinated of [false, true]) {
  test('An old pairing returning after an update uses the current card and boot for every frame, controller support ' + coordinated, async ({ page }, info) => {
    test.setTimeout(70000);
    const { card } = await openLayoutWithCard(page, {}, {
      ownerNoTouch: true, exactWrites: true, studioStreamPriority: true, firmwareVersion: '1.9.1',
      buildNumber: 3500, buildId: 'e'.repeat(40), ...(coordinated && { controllerGuard: new ControllerGuard() }),
    }, false, true);
    await page.getByTestId('mode-arrange').click();
    await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing');
    expect(card.frames).toHaveLength(0);
    const issued = card.requests.length;
    await leadLayout(page);
    await follows(page, 11000);
    await expect.poll(() => card.frames.length).toBeGreaterThan(3);
    await page.screenshot({ path: info.outputPath('return-' + coordinated + '.png') });
    const posts = card.requests.slice(issued).filter(r => r.method === 'POST' && r.path === '/api/stream/frame');
    // An additional frame may be in flight when the log is read.
    expect.soft(posts.length, 'every accepted frame went by the exact route').toBeGreaterThanOrEqual(card.frames.length);
    expect.soft(card.httpLeaseLog.length).toBeGreaterThan(0);
    expect(posts.every(r => r.exact?.cardId === card.state.cardId && r.exact?.bootId === card.state.bootId)).toBe(true);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}'));
    expect(stored).toMatchObject({ id: card.state.cardId, exactWritesRequired: true });
    if (coordinated) expect(card.state.controllerGuard?.visits.filter(v => v.status >= 400)).toEqual([]);
    const prevFrames = card.frames.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForCardProject(page);
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-state', 'free', { timeout: 10000 });
    await page.waitForTimeout(800);
    expect(card.frames.length).toBeLessThanOrEqual(prevFrames + 1);
    await leadLayout(page);
    await follows(page);
    const marker = card.frames.length;
    await expect.poll(() => card.frames.length).toBeGreaterThan(marker + 2);
    expect(card.requests.filter(r => r.path === '/api/stream/frame').at(-1)?.exact?.bootId).toBe(card.state.bootId);
  });
}

test('Two windows on a card with studioStreamPriority: the lease names the window and screen, and the card naming another window ends this one as "following"', async ({ context }) => {
  test.setTimeout(120_000);
  const FOLLOWING = 'The lights are following another Studio window.';
  const pageA = await context.newPage();
  const { card } = await openControlledLayout(pageA, {}, { ownerNoTouch: true, exactWrites: true, studioStreamPriority: true });
  await pageA.getByTestId('mode-wiring').click();
  await follows(pageA);
  await pageA.getByTestId('wire-check').click();
  await expect(pageA.getByTestId('wire-check-lights-state')).toHaveText('On the lights', { timeout: 15_000 });

  // The lease told the card which window and screen asked, and nothing else new.
  expect(card.httpLeaseLog.length).toBeGreaterThan(0);
  const lease = card.httpLeaseLog[0] as { windowId?: string; screen?: string };
  expect(lease.windowId).toMatch(/^[\x21-\x7e]{1,40}$/);
  expect(lease.screen).toBe('layout');
  const ours = lease.windowId;
  expect((await card.handleBridge('status', {})).response).toMatchObject({ studioStream: true, frameSource: 'studio', streamWindow: ours, streamScreen: 'layout' });

  // A window on another device takes the lease. The card names it; this window
  // stands down as "following another Studio window" without any tab channel.
  card.takeLeaseAs('other-device-window', 'patterns');
  await expect(pageA.getByTestId('wire-check-lights-state')).toContainText(FOLLOWING, { timeout: 15_000 });
  await expect(pageA.getByTestId('wire-check-lights-take-back')).toBeVisible();
});

test('A card without studioStreamPriority is sent no window or screen on the lease', async ({ page }) => {
  test.setTimeout(120_000);
  const { card } = await openControlledLayout(page, {}, { ownerNoTouch: true, exactWrites: true });
  await page.getByTestId('mode-wiring').click();
  await follows(page);
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights', { timeout: 15_000 });
  expect(card.httpLeaseLog.length).toBeGreaterThan(0);
  for (const lease of card.httpLeaseLog) {
    expect(lease).not.toHaveProperty('windowId');
    expect(lease).not.toHaveProperty('screen');
  }
});
