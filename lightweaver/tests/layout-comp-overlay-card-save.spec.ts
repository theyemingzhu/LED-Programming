// A comp with an overlay, saved to the card.
//
// Zones cannot carry an overlay, so Save to card records the comp (patterns
// and overlay mixed) as a 20 second recording, sends it with the verified
// media upload, and plays that entry from the recording. The owner's playlist
// keeps the comp entry. src/lib/compOverlayCardSave.test.js proves reuse,
// re-recording, the size check and an older card; this proves the save.
//
// Same harness as layout-comp-card-save.spec.ts: a blank practice card (Fast),
// installed once, then the comp is added in Layout and saved from the footer.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createPracticeCard, defaultTimingName } from './harness/practiceTiming.js';
import { cardState } from './harness/cardStates';
import { answerFirstInstallCheck } from './ux/drivers';

const REAL = defaultTimingName() === 'real';
const RESTART_AFTER_SAVE_MS = REAL ? 14200 : 600;
const SETTLE_MS = REAL ? 150000 : 45000;
const LEDS_PER_STRIP = 12;

test.describe.configure({ timeout: REAL ? 420000 : 180000 });

type StripDef = { name: string; d: string };

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function linkConnected(page: Page) {
  return page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return /^connected-/.test(String(getSharedCardLink().getState()?.state || ''));
  });
}

async function cardReports(page: Page, capabilities: Record<string, number>) {
  await page.addInitScript((extra: Record<string, number>) => {
    const cardFetch = window.fetch.bind(window);
    window.fetch = async (input: any, init?: any) => {
      const response = await cardFetch(input, init);
      const url = String(typeof input === 'string' ? input : input?.url || '');
      if (!/\/api\/(status|firmware-info)(\?|$)/.test(url) || !response.ok) return response;
      try {
        const body = await response.clone().json();
        return new Response(JSON.stringify({ ...body, capabilities: { ...(body.capabilities || {}), ...extra } }), { status: response.status, headers: response.headers });
      } catch {
        return response;
      }
    };
  }, capabilities);
}

async function seedPiece(page: Page, defs: StripDef[]) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.locator('.la-strip-row')).toHaveCount(1);
  const count = page.locator('.la-strip-detail .la-row-count input').first();
  await count.fill(String(LEDS_PER_STRIP));
  await count.blur();
  for (let index = 1; index < defs.length; index += 1) {
    await page.locator('.la-strip-item.is-editing .la-strip-menu > summary').click();
    await page.locator('.la-strip-item.is-editing .la-strip-menu-popover').getByRole('button', { name: 'Duplicate strip' }).click();
    await expect(page.locator('.la-strip-row')).toHaveCount(index + 1);
  }
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(defs.length);
  await expect.poll(async () => (await saved(page))?.layout?.wiring?.runs?.length).toBe(defs.length);
  await page.evaluate((stripDefs: StripDef[]) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.strips = project.layout.strips.map((strip: any, index: number) => {
      const def = stripDefs[index];
      const { pixels, ...rest } = strip;
      return { ...rest, name: def.name, pathData: def.d, x: 0, y: 0, reversed: false, sourceLayerId: null, sourcePathId: null };
    });
    project.layout.symmetryOfferDismissed = true;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, defs);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.la-strip-row')).toHaveCount(defs.length);
  const ids: string[] = await page.evaluate(() => (JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.strips || [])
    .map((strip: any) => strip.id));
  return Object.fromEntries(defs.map((def, index) => [def.name, ids[index]]));
}

const PIECE: StripDef[] = [
  { name: 'Left inner', d: 'M 100 200 L 200 200' },
  { name: 'Left tip', d: 'M 200 200 L 260 150' },
  { name: 'Right inner', d: 'M 500 200 L 400 200' },
  { name: 'Right tip', d: 'M 400 200 L 340 150' },
];

// Two layers, and a red sweep over the left wing on top.
function wingsWithOverlay(ids: Record<string, string>) {
  return {
    version: 3,
    activeId: 'g1',
    swatches: {},
    groupings: [{
      id: 'g1', name: 'Wings', seeded: true, stripLooks: {},
      layers: [
        { id: 'l1', name: 'Left', mirrorOf: null, look: { swatchId: 'ocean' }, children: [{ stripId: ids['Left inner'] }, { stripId: ids['Left tip'] }] },
        { id: 'l2', name: 'Right', mirrorOf: null, look: { swatchId: 'fire' }, children: [{ stripId: ids['Right inner'] }, { stripId: ids['Right tip'] }] },
      ],
      overlays: [{
        id: 'o1', name: 'Ember sweep', amount: 1, blend: 'cover', hidden: false,
        picture: { kind: 'placed', mode: 'sweep', speed: 0.5, width: 0.6, softness: 0.3, repeat: 1, colours: [[255, 60, 0], [255, 0, 0]],
          frame: { x: 180, y: 180, halfWidth: 100, halfHeight: 60 } },
      }],
    }],
  };
}

// A blank practice card, the piece installed once, then the comp put in the playlist in Layout.
async function installedWithComp(page: Page) {
  const { card } = createPracticeCard({ ...cardState('factory-blank'), lookZoneSets: true, ownerNoTouch: true }, {
    restartAfterSaveMs: RESTART_AFTER_SAVE_MS,
    seed: 11,
  });
  card.state.explicitOutputs = [];
  Object.assign(card.state, { recordedMedia: 'sd' });
  await card.install(page);
  await cardReports(page, { symmetrySides: 1, layerArrangements: 1, lookZoneSets: 1 });
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  const ids = await seedPiece(page, PIECE);
  await page.evaluate(({ arrangement }: { arrangement: any }) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.groupings = arrangement;
    // The practice card reports a WS2812B strip; a project for another type is
    // a wiring change the footer save refuses.
    project.devices.standaloneController.led = { ...(project.devices.standaloneController.led || {}), type: 'WS2812B' };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, { arrangement: wingsWithOverlay(ids) });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays?.length).toBe(1);
  await expect.poll(() => linkConnected(page), { timeout: SETTLE_MS, message: 'the practice card must be connected before the save' }).toBe(true);

  // First install, with no comp in the playlist yet.
  await page.getByTestId('layout-check-and-install').click();
  const blankSave = page.getByTestId('blank-card-save');
  await expect(blankSave).toBeVisible({ timeout: SETTLE_MS });
  await blankSave.click();
  await answerFirstInstallCheck(page, { timeout: SETTLE_MS });
  await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: SETTLE_MS });

  // Layout: the comp goes in the playlist.
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '1');
  await page.getByTestId('grouping-comp').click();
  await expect.poll(async () => ((await saved(page))?.devices?.standaloneController?.playlist || [])
    .filter((entry: any) => entry.type === 'comp').map((entry: any) => entry.groupingId)).toEqual(['g1']);
  return card;
}

const configPosts = (card: { requests: { method: string; path: string; body: unknown }[] }) =>
  card.requests.filter(entry => entry.method === 'POST' && entry.path === '/api/config');

async function expectRecordingSaved(page: Page, card: Awaited<ReturnType<typeof installedWithComp>>, postedBefore: number) {
  await expect(page.getByTestId('comp-save-notice'))
    .toHaveText(/Wings is saved as a 20 second recording because it has an overlay\./, { timeout: SETTLE_MS });

  // The card was sent the recording, verified, before the config that plays it.
  const posts = configPosts(card);
  expect(posts.length, 'one more write').toBe(postedBefore + 1);
  const config = posts[posts.length - 1].body as Record<string, any>;
  const look = config.looks.find((item: any) => item.mode === 'sequence');
  expect(look, 'the comp entry plays a recording on the card').toBeTruthy();
  expect(look.file).toMatch(/^\/sequences\/[a-f0-9]{64}\.lwseq$/);
  expect(card.mediaFiles.get(look.file)?.bytes, 'the card holds that recording').toBe(look.bytes);
  expect(look.bytes, '48 lights, 24 frames a second for 20 seconds').toBe(64 + 48 * 3 * 24 * 20);
  expect(config.looks.some((item: any) => item.id === 'comp-g1' && item.mode === 'combo'), 'not also as zones').toBe(false);
  const paths = card.requests.map(entry => entry.path);
  expect(paths).toContain('/api/media/commit');
  expect(paths).toContain('/api/media/read');
  expect(paths.lastIndexOf('/api/media/read'), 'read back before the config').toBeLessThan(card.requests.lastIndexOf(posts[posts.length - 1]));

  // Studio keeps the comp, and one recording of it.
  const controller = (await saved(page))?.devices?.standaloneController;
  expect(controller.playlist.filter((entry: any) => entry.type === 'comp').map((entry: any) => entry.groupingId)).toEqual(['g1']);
  expect(controller.playlist.some((entry: any) => entry.type === 'sequence'), 'the playlist the owner sees is unchanged').toBe(false);
  const recordings = (controller.sequenceAssets || []).filter((asset: any) => asset.source?.kind === 'comp-overlay');
  expect(recordings).toHaveLength(1);
  expect(recordings[0].manifest.lwseqSha256).toBe(look.sha256);
  expect(card.unhandled, 'the journey asked the practice card nothing it does not model').toEqual([]);
}

test('Layout\'s Save to card sends a comp with an overlay as a 20 second recording, and the playlist keeps the comp', async ({ page }, info) => {
  const card = await installedWithComp(page);
  const posted = configPosts(card).length;
  await page.getByTestId('layout-check-and-install').click();
  await expectRecordingSaved(page, card, posted);
  // The first install leaves a layout-only copy. This changes the version
  // used to issue media permission without changing the playback design.
  const commit = card.requests.findIndex(r => r.path === '/api/projects/commit' && r.method === 'POST');
  expect(commit).toBeGreaterThan(0);
  const head = (card.requests[commit].body as any).contentHash;
  expect(head).toBeTruthy();
  const media = card.requests.filter(r => r.path === '/api/media/begin');
  expect(media.length).toBeGreaterThan(0);
  expect(card.requests.indexOf(media[0])).toBeGreaterThan(commit);
  expect(media.every(r => (r.body as any).expectedHead === head)).toBe(true);
  await page.screenshot({ path: info.outputPath('overlay-save.png') });
});

test('a newer revision in the last card check after overlay verification stops the manual save', async ({ page }, info) => {
  const card = await installedWithComp(page);
  await expect.poll(() => card.state.projectStore?.head, { timeout: SETTLE_MS }).toBeTruthy();
  const before = card.requests.length;
  const head = card.state.projectStore!.head;
  // Model a second editor on the first identity read after media was
  // closed and verified. The shared connection still knows the old version.
  const revision = card.state.projectRevision;
  let changed = false;
  await page.route(url => url.hostname === 'lightweaver.local' && url.pathname === '/api/firmware-info', async route => {
    if (!changed && route.request().method() === 'GET') {
      const paths = card.requests.slice(before).map(r => r.path);
      const end = paths.lastIndexOf('/api/media/abort');
      if (end >= 0 && paths.lastIndexOf('/api/status') > end) {
        changed = true;
        card.state.projectRevision = revision + 1;
      }
    }
    await route.fallback();
  });
  await page.getByTestId('layout-check-and-install').click();
  await expect.poll(() => changed, { timeout: SETTLE_MS }).toBe(true);
  try {
    await expect(page.getByRole('alert').filter({ hasText: /could not confirm the same version on the card/i }))
      .toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: info.outputPath('overlay-late-revision.png') });
  } finally {
    const mutations = card.requests.slice(before).filter(r => r.method === 'POST'
      && ['/api/config', '/api/wiring/candidate', '/api/reboot', '/api/projects/commit', '/api/projects/delete'].includes(r.path));
    expect(mutations.map(r => r.path)).toEqual([]);
    expect(card.state.projectStore!.head).toBe(head);
    expect(card.state.projectRevision).toBe(revision + 1);
  }
  await expect(page.getByTestId('comp-save-notice')).toHaveCount(0);
});

for (const [phase, title] of [
  ['immediate', 'an external change after uploading the overlay still blocks configuration'],
  ['commit', 'a new project reported before the overlay commit reply stops the save with the same conflict'],
  ['read', 'a new project reported during overlay readback stops the save with the same conflict'],
  ['release', 'a new project reported during overlay release stops the save with the same conflict'],
] as const) test(title, async ({ page }, info) => {
  const card = await installedWithComp(page);
  await expect.poll(() => card.state.projectStore?.head, { timeout: SETTLE_MS }).toBeTruthy();
  const posted = configPosts(card).length;
  const head = '9'.repeat(64);
  const before = card.requests.length;
  const files = card.mediaFiles.size;
  const heldPath = phase === 'release' ? '/api/media/abort' : phase === 'read' ? '/api/media/read' : '/api/media/commit';
  const release = card.holdNextReply(heldPath);
  try {
    await page.getByTestId('layout-check-and-install').click();
    // Requests are logged before the simulated write latency. Change the
    // project after the file actually landed, with its receipt still held.
    await expect.poll(() => card.mediaFiles.size, { timeout: SETTLE_MS }).toBe(files + 1);
    expect(card.requests.slice(before).filter(r => r.path === '/api/media/commit')).toHaveLength(1);
    if (phase === 'read' || phase === 'release') {
      await expect.poll(() => card.requests.slice(before).some(r => r.path === heldPath)).toBe(true);
    }
    expect(card.state.projectStore!.head).not.toBe(head);
    card.state.projectStore!.head = head;
    if (phase !== 'immediate') {
      // An ordinary background status can arrive before any of these replies.
      // Wait for its actual evidence while the simulator holds the reply.
      await expect.poll(() => page.evaluate(async () => {
        const { getSharedCardLink } = await import('/src/lib/cardLink.js');
        return getSharedCardLink().getState()?.readiness?.projectHead;
      }), { timeout: 14_000 }).toBe(head);
    }
  } finally {
    release();
  }
  try {
    await expect(page.getByRole('alert').filter({ hasText: /card or installed project changed after media upload/i })).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: info.outputPath('overlay-conflict.png') });
  } finally {
    // A missing alert must not hide a write, even if a retry then passes.
    const mutations = card.requests.slice(before).filter(r => r.method === 'POST'
      && ['/api/config', '/api/wiring/candidate', '/api/reboot', '/api/projects/commit', '/api/projects/delete'].includes(r.path));
    expect(mutations.map(r => r.path)).toEqual([]);
    expect(card.requests.slice(before).filter(r => r.path === '/api/media/commit')).toHaveLength(1);
    if (phase === 'commit') expect(card.requests.slice(before).filter(r => r.path === '/api/media/read')).toHaveLength(0);
    if (phase === 'release') {
      expect(card.requests.slice(before).filter(r => r.path === '/api/media/read')).toHaveLength(1);
      expect(card.requests.slice(before).filter(r => r.path === '/api/media/abort')).toHaveLength(1);
    }
    expect(configPosts(card)).toHaveLength(posted);
    expect(card.state.projectStore!.head).toBe(head);
  }
  await expect(page.getByTestId('comp-save-notice')).toHaveCount(0);
});
