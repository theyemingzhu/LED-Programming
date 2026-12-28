// F17-A — on an https Studio origin, a pattern tap must reach the card
// directly, with no pop-up. Before this, `scheduleBrowseLivePreview` and
// `scheduleLivePreview` in src/v3/lw-pattern.jsx decided the transport with a
// bare `window.location.protocol === 'https:'` check: any https origin
// forced the legacy bridge pop-up (`acquireCardBridgeFromGesture`), even
// though Chrome's Local Network Access rules mean the https origin can reach
// the card directly (measured against a real card, firmware 1548 — see the
// investigation this ticket was scoped from). The fix probes for a direct
// transport authority (`connectCardTransport`, the same entry point Connect
// uses) before ever falling back to the pop-up.
//
// This reuses the https lane from card-state-matrix.spec.ts's Tier 2 block
// (`installHttpsStudio` serves the real app at a real production origin by
// fulfilling it from the local Vite server — no certificate involved, so
// `window.location.protocol` is genuinely 'https:') and the card simulator's
// own dual http/https routing (`card.install` routes both schemes for every
// CARD_HOSTS entry), which is what lets a plain http card fetch succeed from
// an https page under Playwright the same way it did in the browser that was
// actually measured.
import { test, expect } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { CARD_HOSTS, createCardSimulator } from './harness/cardSimulator';
import { cardState, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION, MATRIX_HOST, MATRIX_PATTERNS } from './harness/cardStates';
import { installHttpsStudio, installPracticeCardPopup, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { testBaseURL } from './testPort.mjs';
import { blockMainFrameServiceWorkers } from './harness/mainFrameServiceWorkerBlock';
import { startFalseFailureWatch, falseFailures } from './harness/falseFailureWatch';
import { defaultTimingName } from './harness/practiceTiming';

// Studio previews patterns in a hidden opaque sandbox frame. Init scripts run
// in every frame, so anything touching storage or service workers must stay in
// the top frame, or the browser throws there and the crash check fails.
test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ page }) => { await blockMainFrameServiceWorkers(page); });

/** A browser that already remembers this exact card — mirrors
 * card-state-matrix.spec.ts's `seedKnownCard`, duplicated here rather than
 * imported since that file exports no seeding helper. */
async function seedKnownCard(page: Page) {
  await page.addInitScript(({ id, firmwareVersion, buildId, host }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', host);
    localStorage.setItem('lw_chip_card_host', host);
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID, host: MATRIX_HOST });
}

// Refuse direct HTTP at the chosen addresses. The independently routed card
// popup can still reach the very same simulator via its normal bridge.
async function refuseDirectRoutes(page: Page, hosts: readonly string[]) {
  for (const host of hosts) {
    for (const scheme of ['http', 'https']) {
      await page.route(`${scheme}://${host}/**`, route => route.abort('connectionrefused'));
    }
  }
}

/**
 * Delay the first `times` direct-transport probes to `host` by `delayMs`
 * before letting the simulator answer normally. Match the explicit JSON Accept header so background status polling is unaffected.
 *
 * Exists because Playwright's mocked network answers a probe in well under a
 * millisecond — too fast for a scripted click to reliably land before it
 * resolves, the opposite of the real card this ticket was scoped from, where
 * an actual network round-trip left a genuine window for a hard-reload tap to
 * land while the link was still bootstrapping. This puts that window back.
 *
 * Registered AFTER `card.install(page)` so it intercepts first (Playwright
 * matches routes in reverse registration order).
 */
async function delayDirectTransportProbe(page: Page, host: string, delayMs: number, times = 1) {
  let remaining = times;
  const maybeDelay = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const isProbe = request.method() === 'GET'
      && url.pathname === '/api/status'
      && (request.headers()['accept'] || '') === 'application/json';
    if (isProbe && remaining > 0) {
      remaining -= 1;
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return route.fallback();
  };
  await page.route(`http://${host}/**`, maybeDelay);
  await page.route(`https://${host}/**`, maybeDelay);
}

/** Count open calls while preserving real browser popup behavior. */
async function countWindowOpen(page: Page) {
  await page.addInitScript(() => {
    const inner = window.open?.bind(window);
    (window as unknown as { __lwOpenCount: number }).__lwOpenCount = 0;
    window.open = ((...args: Parameters<typeof window.open>) => {
      (window as unknown as { __lwOpenCount: number }).__lwOpenCount += 1;
      return inner ? inner(...args) : null;
    }) as typeof window.open;
  });
}

async function openCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __lwOpenCount?: number }).__lwOpenCount || 0);
}

// The next two mirror card-state-matrix.spec.ts's `linkState` /
// `settlesConnected` — duplicated rather than imported since that file
// exports neither, only uses them internally.
const CONNECT_BUDGET_MS = 15000;
const CONNECTED = /^connected-(direct|bridge)$/;

async function linkState(page: Page): Promise<string> {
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

/** Wait for the remembered card to establish its direct link. */
async function ensureConnectedDirect(page: Page) {
  const settled = await settlesConnected(page, CONNECT_BUDGET_MS);
  if (!settled) throw new Error('background link never reached connected-direct — check the card simulator routes');
  const state = await linkState(page);
  if (state !== 'connected-direct') throw new Error(`expected connected-direct, background link settled on "${state}"`);
}

const spec = cardState('installed-match');
// Tap something the card is definitely NOT already playing, so a pass cannot
// be an accident of the starting state — same discipline as [T1C].
const target = MATRIX_PATTERNS.find(pattern => pattern.id !== spec.currentId) || MATRIX_PATTERNS[0];

for (const phase of ['drop', 'accepted', 'change', 'cancel'] as const) {
  test('first tap while the installed project is opening over HTTPS, ' + phase, async ({ page }) => {
    const host = '192.168.18.70', cardId = 'lw-112233aabbcc';
    const card = createCardSimulator({ ...spec, exactWrites: true, ownerNoTouch: true }, { cardId });
    await card.install(page, [host]);
    await installHttpsStudio(page, testBaseURL);
    await countWindowOpen(page);
    await page.addInitScript(({ id, host, phase }) => {
      if (window !== window.top) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, address: host, exactWritesRequired: true }));
      localStorage.setItem('lw_chip_card_host', host);
      const original = window.fetch.bind(window);
      const log = (window as any).__opening = { waiting: false, posts: 0, resume: () => {} };
      window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.hostname === host && url.pathname === '/api/projects/list' && !log.waiting) {
          log.waiting = true;
          await new Promise<void>(resolve => { log.resume = resolve; });
        }
        if (url.hostname === host && url.pathname === '/api/exact/v1/control' && init?.method === 'POST' && ++log.posts === 1) {
          if (phase === 'accepted') await original(input, init);
          if (phase === 'accepted' || phase === 'drop') throw new TypeError('Failed to fetch');
        }
        return original(input, init);
      };
    }, { id: cardId, host, phase });
    await page.goto(STUDIO_ORIGIN + '/#screen=pattern', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => (window as any).__opening.waiting);
    await page.getByTestId('pattern-tile-plasma').click();
    if (phase === 'change') await page.getByTestId('pattern-tile-fire').click();
    if (phase === 'cancel') await page.getByTestId('restart-preview').getByRole('button', { name: /Cancel/ }).click();
    await page.waitForTimeout(450);
    expect(await page.evaluate(() => (window as any).__opening.posts)).toBe(0);
    const queued = page.getByTestId('restart-preview');
    if (phase === 'cancel') await expect(queued).toHaveCount(0);
    else {
      await expect(queued).toBeVisible();
      await expect(queued).toContainText(phase === 'change' ? 'Fire' : 'Plasma');
    }
    await page.evaluate(() => (window as any).__opening.resume());
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id),
      { timeout: 15000 }).toBe('lwproj-matrix-piece');
    const pattern = phase === 'change' ? 'fire' : 'plasma';
    const deliveredPatterns = () => card.requests
      .filter(r => r.method === 'POST' && r.path === '/api/control')
      .map(r => (r.body as any)?.patternId);
    if (phase !== 'cancel') {
      const status = page.getByTestId('physical-preview-status');
      try {
        await expect(status).toHaveText('Preview sent to card', { timeout: 12000 });
        await expect(status).toBeVisible();
      } catch (error) {
        // Keep delivery evidence in the job log even if a retry later passes.
        console.info('Preview simulator', { phase, delivered: deliveredPatterns(), current: card.state.currentId });
        throw error;
      }
      expect(card.state.currentId).toBe(pattern);
    } else await page.waitForTimeout(800);
    expect(deliveredPatterns()).toEqual(phase === 'cancel' ? [] : [pattern]);
    await expect(queued).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await openCount(page)).toBe(0);
    await page.goto('about:blank', { waitUntil: 'commit' });
    await card.drainReplies();
    await page.unrouteAll({ behavior: 'wait' });
  });
}

test('a delayed HTTPS control request reaches the card exactly once while the link stays healthy', async ({ page }) => {
  const host = '192.168.18.70', cardId = 'lw-112233aabbcc';
  const card = createCardSimulator({ ...spec, exactWrites: true, ownerNoTouch: true }, { cardId });
  await card.install(page, [host]);
  await installHttpsStudio(page, testBaseURL);
  await page.addInitScript(({ id, host }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, address: host, exactWritesRequired: true }));
    localStorage.setItem('lw_chip_card_host', host);
  }, { id: cardId, host });
  let posted = 0;
  await page.route('http://' + host + '/api/exact/v1/control*', async route => {
    // The request is already in transit. A status read in the meantime
    // still sees the previous pattern and cannot prove the POST was lost.
    if (route.request().method() === 'POST' && ++posted === 1) {
      await new Promise(resolve => setTimeout(resolve, 4100));
    }
    return route.fallback();
  });
  await page.goto(STUDIO_ORIGIN + '/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await ensureConnectedDirect(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id),
    { timeout: 15000 }).toBe('lwproj-matrix-piece');
  await page.getByTestId('pattern-tile-plasma').click();
  await expect(page.getByText('Preview sent to card').first()).toBeVisible({ timeout: 12000 });
  await page.unrouteAll({ behavior: 'wait' });
  expect(posted).toBe(1);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toHaveLength(1);
  expect(card.state.currentId).toBe('plasma');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await card.drainReplies();
});

for (const phase of [
  'after delivery', 'before delivery', 'another lost read', 'cancel', 'refused read',
  'one lost zone read', 'refused zone read', 'all zone reads lost', 'delivered without zone reads',
]) {
  test('a reset HTTPS preview connection checks the exact command, ' + phase, async ({ page }, info) => {
    const quietMs = defaultTimingName() === 'real' ? 120_000 : 6500;
    if (phase === 'delivered without zone reads') test.setTimeout(100_000 + 4 * quietMs);
    const host = '192.168.18.70', cardId = 'lw-112233aabbcc';
    const card = createCardSimulator({ ...spec, exactWrites: true, ownerNoTouch: true }, { cardId });
    await card.install(page, [host]);
    await installHttpsStudio(page, testBaseURL);
    await countWindowOpen(page);
    await page.addInitScript(({ id, host, phase, quietMs }) => {
      if (window !== window.top) return;
      if (phase === 'delivered without zone reads' && quietMs < 120_000) {
        (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = quietMs;
      }
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, address: host, exactWritesRequired: true }));
      localStorage.setItem('lw_chip_card_host', host);
      const original = window.fetch.bind(window);
      const audit = (window as any).__delivery = [] as string[];
      let interrupted = false, checking = 0, zoneReads = 0;
      window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.hostname === host) {
          audit.push(url.pathname);
          if (url.pathname === '/api/exact/v1/control' && init?.method === 'POST' && !interrupted && !(window as any).__zoneReadRestored) {
            interrupted = true;
            if (['after delivery', 'one lost zone read', 'delivered without zone reads'].includes(phase)) await original(input, init);
            throw new TypeError('Failed to fetch');
          }
          if (interrupted && url.pathname === '/api/status' && !checking++) {
            if (phase === 'another lost read') throw new TypeError('Failed to fetch');
            if (phase === 'refused read') return new Response('{}', { status: 403 });
            if (phase === 'cancel') await new Promise<void>(resolve => { (window as any).__resumeCheck = resolve; });
          }
          if (interrupted && url.pathname === '/api/zones' && !(window as any).__zoneReadRestored) {
            if (phase === 'one lost zone read' && !zoneReads++) throw new TypeError('Failed to fetch');
            if (phase === 'all zone reads lost' || phase === 'delivered without zone reads') throw new TypeError('Failed to fetch');
            if (phase === 'refused zone read') return new Response('{}', { status: 403 });
          }
        }
        return original(input, init);
      };
    }, { id: cardId, host, phase, quietMs });
    await page.goto(STUDIO_ORIGIN + '/#screen=pattern', { waitUntil: 'domcontentloaded' });
    // The compiled Studio has no development module for inspecting the
    // link. In that run require the ready control and the direct HTTPS
    // request history below, including the exact write on the target host.
    if (defaultTimingName() !== 'real') await ensureConnectedDirect(page);
    await expect(page.getByTestId('pattern-install-on-card')).toBeEnabled({ timeout: CONNECT_BUDGET_MS });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id),
      { timeout: 15000 }).toBe('lwproj-matrix-piece');
    if (phase === 'one lost zone read') await startFalseFailureWatch(page, ['could not verify playback', 'try again']);
    await page.getByTestId('pattern-tile-' + target.id).click();
    const unverified = phase === 'delivered without zone reads';
    const writes = () => card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/wiring/candidate',
      '/api/wiring/activate', '/api/projects/commit'].includes(r.path));
    const unavailable = unverified || ['refused read', 'all zone reads lost', 'refused zone read'].includes(phase);
    const cancelled = phase === 'cancel' || unavailable;
    if (phase === 'cancel') {
      await page.waitForFunction(() => !!(window as any).__resumeCheck);
      // Keep the read pending through a layout change and enough time to
      // read the message. This used to retire the first read and send again.
      await page.setViewportSize({ width: 982, height: 650 });
      await page.waitForTimeout(900);
      const pending = await page.evaluate(() => (window as any).__delivery as string[]);
      expect(pending.slice(pending.indexOf('/api/exact/v1/control') + 1).filter(path => path === '/api/status')).toHaveLength(1);
      await expect(page.getByTestId('restart-preview')).toBeVisible();
      await page.screenshot({ path: info.outputPath('pending-preview.png') });
      await expect.soft(page.getByText(/Save to card to send yours/)).toHaveCount(0, { timeout: 700 });
      await expect.soft(page.getByTestId('pattern-install-on-card')).toBeDisabled({ timeout: 700 });
      await expect.soft(page.getByTestId('pattern-install-on-card')).not.toHaveText(/^Save to card$/i, { timeout: 700 });
      await page.getByTestId('restart-preview').getByRole('button', { name: 'Stop checking' }).click();
      await page.evaluate(() => (window as any).__resumeCheck());
    }
    if (unavailable) await expect(page.getByText(/Studio could not verify playback/).first()).toBeVisible({ timeout: 12_000 });
    if (unverified) {
      // The status poll knows the pattern name. The exact section settings
      // and revision still have no proof, so the editor must not claim both
      // playback and failure or start an unattended save in the meantime.
      await startFalseFailureWatch(page, ['playing on the card', 'the piece follows your screen', 'preview sent to card']);
      await page.waitForTimeout(quietMs + 2500);
      await page.screenshot({ path: info.outputPath('unconfirmed-preview.png') });
      await expect.soft(page.getByText(/Save to card to send yours/)).toHaveCount(0, { timeout: 700 });
      await expect.soft(page.getByTestId('pattern-install-on-card')).toBeDisabled({ timeout: 700 });
      await expect.soft(page.getByTestId('pattern-install-on-card')).not.toHaveText(/^Save to card$/i, { timeout: 700 });
      expect.soft(await falseFailures(page)).toEqual([]);
      expect.soft(writes()).toEqual([]);
      expect(card.state.currentId).toBe(target.id);
    } else if (cancelled) {
      await expect(page.getByTestId('restart-preview')).toHaveCount(0);
      await page.waitForTimeout(1100);
      expect(card.state.currentId).not.toBe(target.id);
    } else {
      await expect(page.getByText('Preview sent to card').first()).toBeVisible({ timeout: 12000 });
      expect(card.state.currentId).toBe(target.id);
      await expect(page.getByRole('alert')).toHaveCount(0);
    }
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toHaveLength(cancelled && !unverified ? 0 : 1);
    const audit: string[] = await page.evaluate(() => (window as any).__delivery);
    const controls = audit.flatMap((path, i) => path === '/api/exact/v1/control' ? [i] : []);
    expect(controls).toHaveLength(phase === 'after delivery' || phase === 'one lost zone read' || cancelled ? 1 : 2);
    expect(audit.slice(0, controls[0])).toContain('/api/status');
    const proof = audit.slice(controls[0] + 1, controls[1]);
    expect(proof).toContain('/api/status');
    if (phase === 'another lost read') expect(proof.filter(p => p === '/api/status').length).toBeGreaterThanOrEqual(2);
    if (phase === 'refused read') expect(proof.filter(p => p === '/api/status')).toHaveLength(1);
    const zoneChecks = proof.filter(p => p === '/api/zones').length;
    if (phase === 'one lost zone read') {
      expect(zoneChecks).toBe(2);
      expect(await falseFailures(page)).toEqual([]);
    }
    if (phase === 'refused zone read') expect(zoneChecks).toBe(1);
    if (phase === 'all zone reads lost') expect(zoneChecks).toBe(2);
    if (!cancelled) expect(proof).toContain('/api/zones');
    if (unverified) {
      await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
      await expect(page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first()).toBeVisible();
      await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
      await expect(page.getByTestId('pattern-tile-fire')).toBeVisible();
      await page.waitForTimeout(quietMs + 1500);
      expect(writes(), 'returning to Patterns did not approve the draft').toEqual([]);
      await expect.soft(page.getByTestId('pattern-install-on-card')).toBeDisabled({ timeout: 700 });
      expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/control'
        && (r.body as { patternId?: string })?.patternId === target.id), 'one Plasma request for one press').toHaveLength(1);
      // A fresh page can read the card again. Opening a saved draft does
      // not count as an edit or as consent to overwrite the installed look.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('pattern-tile-fire')).toBeVisible();
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id),
        { timeout: 15_000 }).toBe('lwproj-matrix-piece');
      await page.waitForTimeout(quietMs + 2500);
      expect(writes(), 'reopening the browser did not approve the draft').toEqual([]);
      expect(await page.evaluate(() => (window as any).__delivery)).not.toContain('/api/exact/v1/control');
      await page.screenshot({ path: info.outputPath('unconfirmed-reload.png') });
      await expect.soft(page.getByText(/Save to card to send yours/)).toHaveCount(0, { timeout: 700 });
      await page.evaluate(() => { (window as any).__zoneReadRestored = true; });
      await page.getByTestId('pattern-tile-fire').click();
      await expect(page.getByTestId('physical-preview-status')).toHaveText('Preview sent to card');
      expect(card.state.currentId).toBe('fire');
      await expect.poll(() => writes().filter(r => r.path === '/api/config').length, { timeout: quietMs + 12_000 }).toBe(1);
      await expect.poll(() => writes().filter(r => r.path === '/api/projects/commit').length, { timeout: 10_000 }).toBe(1);
    }
    expect(await openCount(page)).toBe(0);
    await page.goto('about:blank', { waitUntil: 'commit' });
    await card.drainReplies();
    await page.unrouteAll({ behavior: 'wait' });
  });
}

test('[J17-direct] on an https Studio origin, clicking a pattern reaches the card directly with no pop-up', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', error => crashes.push(String(error.message)));

  const card = createCardSimulator(spec);
  await card.install(page);
  await installHttpsStudio(page, testBaseURL);
  await countWindowOpen(page);
  await seedKnownCard(page);

  await page.goto(`${STUDIO_ORIGIN}/#screen=pattern`, { waitUntil: 'domcontentloaded' });
  expect(page.url().startsWith(STUDIO_ORIGIN), 'the page did not actually land on the https origin').toBe(true);

  await ensureConnectedDirect(page);

  const tile = page.locator(`.pm-cards .pmcard[data-pattern-id="${target.id}"]`);
  await expect(tile, `no pattern tile for "${target.id}"`).toHaveCount(1, { timeout: 15000 });
  await tile.click();

  // C — the CARD is playing what was tapped, same assertion discipline as
  // card-state-matrix.spec.ts's [T1C]: a tile lighting up while the strip
  // stays dark is a fail, and only the simulator's own recorded state proves
  // a command actually reached it.
  await card.waitForPlaying(target.id, 5000);

  expect(await openCount(page), 'a pattern tap on https opened a pop-up instead of going direct').toBe(0);
  expect(crashes, 'the screen crashed').toEqual([]);
  expect(card.unhandled, 'Studio called a card endpoint the simulator does not model').toEqual([]);
});

test('[J17-direct-alternate] another reachable address for the same card previews directly', async ({ page }) => {
  const card = createCardSimulator(spec);
  await card.install(page);
  await refuseDirectRoutes(page, [MATRIX_HOST]);
  await installHttpsStudio(page, testBaseURL);
  await countWindowOpen(page);
  await seedKnownCard(page);

  await page.goto(`${STUDIO_ORIGIN}/#screen=pattern`, { waitUntil: 'domcontentloaded' });
  await ensureConnectedDirect(page);
  const [control] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/control', { timeout: 5000 }),
    page.locator(`.pm-cards .pmcard[data-pattern-id="${target.id}"]`).click(),
  ]);
  expect(CARD_HOSTS.filter(host => host !== MATRIX_HOST)).toContain(new URL(control.url()).hostname);
  await card.waitForPlaying(target.id, 5000);
  expect(await openCount(page)).toBe(0);
});

test('[J17-direct-fallback] when every direct address is refused, one card popup opens', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', error => crashes.push(error.message));
  const card = createCardSimulator(spec);
  await card.install(page);
  await installHttpsStudio(page, testBaseURL);
  const bridge = await installPracticeCardPopup(page, card, { hosts: CARD_HOSTS });
  await countWindowOpen(page);
  await seedKnownCard(page);

  await page.goto(`${STUDIO_ORIGIN}/#screen=pattern`, { waitUntil: 'domcontentloaded' });
  await ensureConnectedDirect(page);
  expect(await openCount(page)).toBe(0);

  // Reload after a network change invalidates the previous page's authority.
  // The paired card is still remembered, but none of its direct routes work.
  await refuseDirectRoutes(page, CARD_HOSTS);
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await openCount(page)).toBe(0);
  await page.locator(`.pm-cards .pmcard[data-pattern-id="${target.id}"]`).click();

  await expect.poll(() => bridge.relays.some(relay => relay.type === 'status')).toBe(true);
  expect(bridge.navigations.map(navigation => navigation.host)).toEqual([MATRIX_HOST]);
  expect(await openCount(page)).toBe(1);
  expect(crashes).toEqual([]);
});

// F20/F21 — the FIRST tap after a hard load, landing before `cardLink` has
// bootstrapped anything at all (readiness === null, transport === ''), used
// to hit one of two races depending on exactly what `resolveCardBridgePreference`
// saw: F21 (`cardLink.expectedCard` still null → `!expectedCardId` forced the
// legacy bridge pop-up with no probe at all) or F20 (the probe itself
// resolved `needsBridge: false`, but `currentPatternPreviewAccess()` still
// read the stale pre-probe `cardLink.readiness` snapshot and refused the tap
// as not-ready — the toast Adrian's own first tap produced live). Both are
// the same underlying fact: the gate consulted `cardLink` state instead of
// the outcome of the probe it had just run.
test('[J21-first-tap] the first tap after a hard load goes direct with no pop-up', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', error => crashes.push(String(error.message)));

  const card = createCardSimulator(spec);
  await card.install(page);
  await delayDirectTransportProbe(page, MATRIX_HOST, 1000);
  await installHttpsStudio(page, testBaseURL);
  await countWindowOpen(page);
  await seedKnownCard(page);

  await page.goto(`${STUDIO_ORIGIN}/#screen=pattern`, { waitUntil: 'domcontentloaded' });
  expect(page.url().startsWith(STUDIO_ORIGIN), 'the page did not actually land on the https origin').toBe(true);

  // Deliberately do NOT wait for the background link to settle
  // (no `ensureConnectedDirect` here, unlike [J17-direct] above) — the whole
  // point of this test is a tap landing before that has happened. Click the
  // first chip the instant it attaches; pattern tiles render off the local
  // pattern bank, not off card state, so they attach well before the
  // (deliberately delayed) direct-transport probe resolves.
  const tile = page.locator(`.pm-cards .pmcard[data-pattern-id="${target.id}"]`);
  await expect(tile, `no pattern tile for "${target.id}"`).toHaveCount(1, { timeout: 15000 });
  await tile.click();

  // A — the CARD is playing what was tapped: the strongest proof a command
  // actually reached it, same discipline as [J17-direct].
  await card.waitForPlaying(target.id, 5000);
  expect(
    card.requests.some(entry => entry.path === '/api/control'),
    'the first tap never produced an /api/control write',
  ).toBe(true);

  // B — no pop-up (F21).
  expect(await openCount(page), 'the first tap after a hard load opened a pop-up instead of going direct').toBe(0);

  // C — no "not ready for pattern commands" refusal (F20). The gate notice
  // publishes under this exact testid (see the `pattern-gate-notice` publish
  // effect in lw-pattern.jsx) and nothing in the screen ever clears
  // `patternCardGate` on its own once set, so its absence here means it was
  // never raised at any point during the tap, not merely that it cleared.
  await expect(
    page.locator('[data-testid="pattern-gate-notice"]'),
    'the first tap raised the "not ready for pattern commands" refusal',
  ).toHaveCount(0);

  expect(crashes, 'the screen crashed').toEqual([]);
  expect(card.unhandled, 'Studio called a card endpoint the simulator does not model').toEqual([]);
});
