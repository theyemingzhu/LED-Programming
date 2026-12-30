// Scene expression rehearsal ("Try on lights") drives the lights through the
// one lights director. On the Real-timing practice card (a restart is silent
// for ~14 s): frames arrive within 3 s, a restart shows the reconnecting line
// and the frames come back by themselves, leaving the editor sends one stop and
// leaves the card's look and playlist alone, and a project change drops the
// claim without writing anything.
import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';
import { openStudioPlace } from './harness/rooms';
import { physicalCardAllowed } from './harness/networkGuard';

test.describe.configure({ timeout: 120_000 });

const REAL = { timing: 'real' as const, overrides: { spontaneousSilence: null, replyJitter: 0 } };

async function openRehearsal(page: Page, { holdFirstReply = false } = {}) {
  if (physicalCardAllowed) throw new Error('Scene rehearsal requires the isolated practice card.');
  const base = cardState('playing');
  const { card, timing } = createPracticeCard({ ...base, ownerNoTouch: true }, {
    previewPlayback: { syncZones: false, zones: [{ id: 'outer', patternId: base.currentId }] },
    ...REAL,
  });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=pattern-lab', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response as Record<string, unknown>;
  await openSceneEditor(page);
  // Naming the scene commits it to the project, which rehearsal requires.
  await page.getByLabel('Scene title').fill('Rehearsal scene');
  // A valid connection does not itself own the output. This rehearsal
  // intentionally edits the connected piece before writing its scene.
  const control = page.getByTestId('controller-menu');
  await expect(control).toHaveAttribute('data-state', 'free');
  const changeControl = async (claim: boolean) => {
    // An explicit release parks this window in draft view. A status
    // refresh may already have switched it to free. Never take over.
    await expect(control).toHaveAttribute('data-card-id', card.state.cardId);
    await expect(control).toHaveAttribute('data-state', claim ? /^(free|view)$/ : 'owned');
    await control.click();
    await page.getByTestId(claim ? 'controller-claim' : 'controller-release').click();
    await expect(control).toHaveAttribute('data-state', claim ? 'owned' : /^(free|view)$/);
    if (!claim) await expect(page.getByTestId('controller-claim')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('controller-panel')).toHaveCount(0);
  };
  // Rehearsal needs this exact card connected as its owner.
  const claim = async (head?: string) => {
    await changeControl(true);
    await page.evaluate(async expected => {
      // The app's own module instance (Vite versions its static imports).
      const transportUrl = performance.getEntriesByType('resource')
        .map(entry => entry.name)
        .find(url => new URL(url).pathname === '/src/lib/cardTransport.js');
      if (!transportUrl) throw new Error('The app card transport module was not loaded.');
      const { connectCardTransport, getActiveCardTransportAuthority } = await import(transportUrl);
      const authority = getActiveCardTransportAuthority('lightweaver.local')
        || await connectCardTransport({ host: 'lightweaver.local' });
      if (typeof authority?.issueOwnerCapability !== 'function') throw new Error(`Connection failed: ${authority?.reason}`);
      await authority.issueOwnerCapability({
        commissioningProof: 'owner-confirmed-physical-control',
        expectedProjectHead: expected ?? String(authority.readiness?.projectHead || ''),
      });
      if (expected && (!authority.ownerCapability || authority.ownerCapabilityExpectedHead !== expected)) {
        throw new Error('Missing owner permission for the installed rehearsal project.');
      }
    }, head);
  };
  await claim();
  // Rehearsal only starts for a project the card holds exactly: put the open
  // project on the card's store and let the card report its hash.
  const hash = await page.evaluate(async () => {
    const transportUrl = performance.getEntriesByType('resource')
      .map(entry => entry.name)
      .find(url => new URL(url).pathname === '/src/lib/cardTransport.js');
    const { getActiveCardTransportAuthority } = await import(transportUrl!);
    const { createProjectEnvelope } = await import('/src/lib/projectRepository.js');
    const { createCardProjectRepository } = await import('/src/lib/cardProjectRepository.js');
    const authority = getActiveCardTransportAuthority('lightweaver.local');
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const envelope = createProjectEnvelope(project, { modifiedAt: 1, source: { kind: 'card', cardId: authority.cardId || '' } });
    await createCardProjectRepository({ authority }).save(envelope, String(authority.readiness?.projectHead || '') || null);
    return envelope.contentHash as string;
  });
  const observeInstallation = (fingerprint: string) => expect.poll(() => page.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map(entry => entry.name)
      .find(name => new URL(name).pathname === '/src/lib/cardLink.js');
    if (!url) throw new Error('The app card link module was not loaded.');
    const { getCardLinkState } = await import(url);
    const status = getCardLinkState().readiness;
    return [status?.cardId, status?.bootId, status?.projectId, status?.projectHead, status?.projectFingerprint];
  }), { timeout: 14_000 }).toEqual([card.state.cardId, card.state.bootId, card.state.projectId, hash, fingerprint]);
  // The upload moves only the saved head. That refresh invalidates the old
  // menu even when this tab still owns the card. Open Release on the new head.
  await observeInstallation(card.state.projectFingerprint);
  await changeControl(false);
  // Now the fixture changes the running installation outside Studio. Require
  // that second transition before obtaining the new grant and trying a frame.
  card.state.projectFingerprint = hash;
  await observeInstallation(hash);
  await claim(hash);
  const releaseFrame = holdFirstReply ? card.holdNextReply('/api/stream/frame') : () => {};
  await page.getByTestId('scene-physical-preview').click();
  return { card, timing, status, releaseFrame };
}

async function openSceneEditor(page: Page) {
  await page.getByTestId('pattern-lab-build-scene').click();
  await expect(page.getByTestId('scene-expression-editor')).toBeVisible();
  await expect(page.getByTestId('scene-physical-preview')).toBeEnabled({ timeout: 20_000 });
}

const isStop = (r: { path: string; body?: unknown }) =>
  (r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''))) || r.path === '/api/stream/stop';
const isLookWrite = (r: { path: string; body?: unknown }) =>
  r.path === '/api/config' || r.path === '/api/playlist' || (r.path === '/api/control' && !isStop(r));

test('scene rehearsal frames reach the card within 3 s', async ({ page }) => {
  const { card, status } = await openRehearsal(page);
  const started = Date.now();
  await expect.poll(() => card.frames.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(Date.now() - started).toBeLessThan(3500);
  await expect(page.getByTestId('scene-physical-preview')).toHaveText('Stop preview');
  expect(await status()).toMatchObject({ streaming: true });
});

test('scene rehearsal waits for the first frame reply before claiming live playback', async ({ page }) => {
  const { card, releaseFrame } = await openRehearsal(page, { holdFirstReply: true });
  const bar = page.locator('.sexp-preview-bar');
  try {
    // The simulator has the pixels. Studio hasn't received any reply yet.
    await expect.poll(() => card.frames.length, { timeout: 3000, intervals: [50] }).toBeGreaterThan(0);
    await expect(page.getByTestId('scene-physical-preview')).toHaveText('Stop preview');
    expect(await bar.innerText()).toContain('Waiting for the card');
    await expect(page.getByTestId('scene-physical-preview')).toHaveAttribute('data-state', 'waiting');
  } finally {
    releaseFrame();
  }
  await expect(bar).toContainText('Preview live', { timeout: 3000 });
});

test('Stop preview works while the first frame reply is still pending', async ({ page }) => {
  const { card, releaseFrame, status } = await openRehearsal(page, { holdFirstReply: true });
  const button = page.getByTestId('scene-physical-preview');
  const stops = card.requests.filter(isStop).length;
  try {
    await expect.poll(() => card.frames.length, { timeout: 3000, intervals: [50] }).toBeGreaterThan(0);
    await expect(button).toHaveAttribute('data-state', 'waiting');
    await button.click();
    await expect(button).toHaveAttribute('data-state', 'stopping');
  } finally {
    releaseFrame();
  }
  await expect(button).toHaveAttribute('data-state', 'idle');
  expect(card.requests.filter(isStop)).toHaveLength(stops + 1);
  expect(await status()).toMatchObject({ streaming: false });
  await expect(page.locator('.sexp-preview-bar')).not.toContainText('Preview live');
});

test('a card restart says reconnecting, then the frames return without a click', async ({ page }) => {
  const { card, timing, status } = await openRehearsal(page);
  await expect.poll(() => card.frames.length, { timeout: 10_000 }).toBeGreaterThan(3);
  const before = card.frames.length;
  timing.restart();
  await expect(page.locator('.sexp-preview-bar')).toContainText('Reconnecting to the card', { timeout: 20_000 });
  await expect(page.getByTestId('scene-physical-preview')).toHaveText('Stop preview');
  await expect(page.getByTestId('scene-physical-preview')).toHaveAttribute('data-state', 'reconnecting');
  // Check the watchdog at the first live label. A delayed bridge read can
  // land up to 9.7 s later, when both sides may be reconnecting again.
  const button = page.getByTestId('scene-physical-preview');
  const bar = page.locator('.sexp-preview-bar');
  const deadline = Date.now() + 70_000;
  await expect(button).toHaveAttribute('data-state', 'live', { timeout: 70_000 });
  expect(card.frames.length).toBeGreaterThan(before);
  expect(card.previewIsLive(), 'first live label must have an active frame source').toBe(true);
  const resumed = card.frames.length;
  await expect(bar).toContainText('Preview live', { timeout: 2000 });
  // Keep the same recovery deadline. Require further frames and compare
  // the independent status reply with the UI at receipt, not at dispatch.
  await expect.poll(async () => {
    const readback = await status();
    return {
      framesReturned: card.frames.length > Math.max(before + 3, resumed),
      streaming: readback?.streaming,
      confirmed: await button.getAttribute('data-state'),
      label: (await bar.textContent())?.includes('Preview live'),
      watchdog: card.previewIsLive(),
    };
  }, { timeout: Math.max(1, deadline - Date.now()), intervals: [250] }).toEqual({
    framesReturned: true, streaming: true, confirmed: 'live', label: true, watchdog: true,
  });
});

test('leaving the scene editor sends one stop and the card keeps its look and playlist', async ({ page }) => {
  const { card, status } = await openRehearsal(page);
  await expect.poll(() => card.frames.length, { timeout: 5000 }).toBeGreaterThan(0);
  const lookBefore = (await status()).currentLookId;
  const stopsBefore = card.requests.filter(isStop).length;
  const writesBefore = card.requests.filter(isLookWrite).length;
  await openStudioPlace(page, 'Patterns');
  await expect.poll(async () => (await status()).streaming, { timeout: 8000 }).toBe(false);
  expect(card.requests.filter(isStop).length - stopsBefore).toBe(1);
  expect(card.requests.filter(isLookWrite).length - writesBefore, 'nothing written to look, zones or playlist').toBe(0);
  expect((await status()).currentLookId).toBe(lookBefore);
});

test('changing the project under a rehearsal drops the claim and writes nothing to the card', async ({ page }) => {
  const { card, status } = await openRehearsal(page);
  await expect.poll(() => card.frames.length, { timeout: 5000 }).toBeGreaterThan(0);
  const writesBefore = card.requests.filter(isLookWrite).length;
  // New project is blocked while a rehearsal holds the card, so change the
  // project source itself: the rehearsal's context key no longer matches.
  await page.getByLabel('Scene title').fill('Changed while rehearsing');
  await expect.poll(async () => (await status()).streaming, { timeout: 10_000 }).toBe(false);
  const after = card.frames.length;
  await page.waitForTimeout(1500);
  expect(card.frames.length, 'no frame after the project changed').toBe(after);
  expect(card.requests.filter(isLookWrite).length - writesBefore, 'no look, zone, playlist or config write').toBe(0);
  const driver = await page.evaluate(async () => {
    const { lightsDirector } = await import('/src/lib/lightsDirector.js');
    return lightsDirector.getState().driver;
  });
  expect(driver).toBe(null);
});
