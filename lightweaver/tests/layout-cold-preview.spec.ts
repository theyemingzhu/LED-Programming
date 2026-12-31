import { test, expect, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { cardState } from './harness/cardStates';
import { createCardSimulator } from './harness/cardSimulator';
import { isPrivateHost, isLoopbackHost, physicalCardAllowed } from './harness/networkGuard';

async function layoutPiece(page: Page) {
  if (physicalCardAllowed) throw Error('Use the isolated engineering test configuration.');
  const id = 'lw-010203040516', host = 'lightweaver.local';
  const spec = { ...cardState('playing'), cardNameSupported: true, cardName: 'Spirit', projectName: 'Mandala Test',
    pin: 16, pixels: 12, patternBank: 3, lookZoneSets: true, ownerNoTouch: true, exactWrites: true, studioStreamPriority: true };
  const card = createCardSimulator(spec, { cardId: id,
    initialOutputs: [{ id: 'out16', pin: 16, pixels: 12, segments: [{ id: 'run-s16', count: 12, direction: 'forward' }] }] });
  await page.route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await card.install(page, [host]);
  const project = createDefaultProject();
  project.id = spec.projectId;
  project.name = spec.projectName;
  const pixels = Array.from({ length: 12 }, (_, i) => ({ x: 25 + i * 12, y: 40 + i }));
  Object.assign(project.layout, {
    starterPending: false, symmetryOfferDismissed: true,
    strips: [{ ...project.layout.strips[0], id: 's16', name: 'Circle', pixelCount: 12, pixels, pathData: 'M 25 40 L 157 51' }],
    wiring: { version: 1, locked: true, verified: true, outputs: [{ id: 'out16', name: 'GPIO 16', pin: 16, runIds: ['run-s16'] }],
      runs: [{ id: 'run-s16', type: 'strip', source: { stripId: 's16', from: 0, to: 11 }, verified: true,
        directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null }] },
    groupings: { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'By GPIO', seeded: true,
      stripLooks: {}, layers: [{ id: 'p16', name: 'GPIO 16', mirrorOf: null, look: { swatchId: 'fire' }, children: [{ stripId: 's16' }] }] }] },
  });
  const identity = { version: 1, id, address: host, firmwareVersion: spec.firmwareVersion, buildId: spec.buildId, exactWritesRequired: true };
  return { card, project, id, identity };
}

for (const slowStill of [false, true]) test(slowStill
  ? 'a returning Ripple piece opens Arrange with Timeline idle on a late first still, including after reload'
  : 'a restored paused 12-light Layout survives its first slow picture on open and reload without taking control', async ({ page }) => {
  const { card, project, id, identity } = await layoutPiece(page);
  if (slowStill) {
    const [comp] = project.layout.groupings.groupings;
    comp.whole = { look: { swatchId: 'ripple' } };
    delete comp.layers[0].look;
    project.devices.standaloneController.playlist = ['Aurora', 'Fire'].map(label => ({
      id: label.toLowerCase(), type: 'pattern', label, patternId: label.toLowerCase(),
      dwellSeconds: 30, enabled: true, fade: { ms: 1500, kind: 'crossfade' },
    }));
  }
  await page.addInitScript(({ project, identity, slowStill }) => {
    if (window !== top) return;
    if (!localStorage.getItem('lw_autosave_v3')) {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
      localStorage.setItem('lw_card_host', identity.address);
      if (slowStill) {
        localStorage.setItem('lw_layout_owner_mode', '1');
        localStorage.setItem('lw_layout_mode:' + project.id, 'arrange');
        localStorage.setItem('lw_timeline_open', '1');
      }
      localStorage.setItem('lw_chip_card_host', identity.address);
      localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    }
    // Delay the genuine first 12-pixel reply for each cold renderer. Do
    // not delay iframe startup, change the pixels or mock a receipt.
    (window as any).__coldPictures = 0;
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        const port = this.port1;
        port.addEventListener('message', event => {
          if (event.data?.id !== 1 || !(event.data?.pixels instanceof Uint8Array) || event.data.pixels.length !== 36) return;
          if (slowStill && !location.hash.includes('screen=layout')) return;
          const reply = port.onmessage;
          event.stopImmediatePropagation();
          setTimeout(() => {
            reply?.call(port, event);
            (window as any).__coldPictures++;
          }, slowStill ? 1800 : 800);
        });
      }
    };
  }, { project, slowStill, identity });
  for (const reload of [false, true]) {
    if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
    else if (slowStill) {
      await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('pattern-tile-ripple')).toBeVisible();
      await page.getByTestId('room-switch').getByRole('button', { name: 'Layout' }).click();
    } else await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', id, { timeout: 15_000 });
    await expect(page.getByTestId('layout-stage')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__coldPictures)).toBeGreaterThan(0);
    await expect(page.getByTestId('layout-preview-error')).toHaveCount(0);
    if (slowStill) {
      await expect(page.getByTestId('layers-panel')).toBeVisible();
      // Coming from Patterns the piece stays lit and playing; opened by itself it starts as it was left.
      await expect(page.getByTestId('layout-preview-play')).toHaveAttribute('aria-pressed', String(!reload));
      await expect(page.getByTestId('layout-light')).toHaveAttribute('aria-pressed', String(!reload));
      await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
      await expect(page.getByTestId('timeline')).toHaveAttribute('data-engaged', 'false');
      await expect(page.getByTestId('timeline-moment-aurora')).toBeVisible();
      await expect(page.getByTestId('timeline-moment-fire')).toBeVisible();
    } else await expect(page.locator('iframe[data-pattern-isolation]').first()).toBeAttached();
    expect(card.requests.filter(r => r.method === 'POST' && /^\/api\/(controller|control|stream|config|wiring|projects)\b/.test(r.path))).toEqual([]);
  }
});

test('an unlit Layout opening a same-ID saved Plasma copy recovers from a lost renderer startup', async ({ page, baseURL }) => {
  if (!baseURL || !isLoopbackHost(new URL(baseURL).hostname)) throw Error('Local practice cards only');
  await page.context().route(url => !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await page.context().routeWebSocket(url => !isLoopbackHost(url.hostname), socket => socket.close());
  const { card, project, id, identity } = await layoutPiece(page);
  const saved = structuredClone(project);
  saved.name = 'Saved Plasma';
  saved.origin = { kind: 'card-partial', cardId: id, at: 1 };
  saved.cardBinding = { cardId: id, projectRevision: card.state.projectRevision, at: 1 };
  saved.pattern.activePatternId = 'plasma';
  saved.devices.standaloneController.defaultLook.patternId = 'plasma';
  saved.devices.standaloneController.playlist = [
    { id: 'plasma', patternId: 'plasma', type: 'pattern', label: 'Plasma 3.1', enabled: true, dwellSeconds: 30 },
  ];
  const [comp] = saved.layout.groupings.groupings;
  comp.whole = { look: { swatchId: 'plasma' } };
  delete comp.layers[0].look;
  project.pattern.masterBrightness = 0.25;
  await page.addInitScript(({ project, saved, identity }) => {
    if (window !== top || localStorage.getItem('lw_autosave_v3')) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', identity.address);
    localStorage.setItem('lw_chip_card_host', identity.address);
    localStorage.setItem('lw_layout_owner_mode', '1');
    localStorage.setItem('lw_layout_mode:' + project.id, 'arrange');
    localStorage.setItem('lw_timeline_open', '1');
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_project_library_v1', JSON.stringify({ version: 1, records: [
      { id: 'copy', name: saved.name, project: saved, projectVersion: saved.version, createdAt: 1, updatedAt: 1 },
    ] }));
  }, { project, saved, identity });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', id, { timeout: 15_000 });
  // With Light off the dots keep their GPIO tint. Their cores still carry
  // the actual frame's LED intensities in the test server's readable layer.
  const levels = () => page.locator('[data-testid^="strip-led-"]').evaluateAll(leds =>
    leds.map(led => Number(led.querySelector('circle:nth-child(2)')?.getAttribute('opacity') || 0)));
  await expect.poll(async () => (await levels()).some(Boolean)).toBe(true);
  const first = await levels();
  expect(first).toHaveLength(12);
  await page.getByTestId('topbar-project-switcher').click();
  const open = page.getByRole('menuitem', { name: /Saved Plasma/ });
  await expect(open).toBeVisible();
  await page.evaluate(() => {
    // Lose the real sandbox handshake after the prior picture has painted.
    // Let the attached renderer reach its normal 3000 ms startup deadline.
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        this.port1.addEventListener('message', event => {
          if (event.data?.ready !== true || !document.querySelector('iframe[data-pattern-isolation]')) return;
          (window as any).__heldLayoutReady = performance.now();
          event.stopImmediatePropagation();
        });
      }
    };
  });
  await open.click();
  await page.getByRole('dialog', { name: 'Replace current project?' }).getByRole('button', { name: 'Replace project' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3')!).name)).toBe(saved.name);
  await expect.poll(() => page.evaluate(() => performance.now() - (window as any).__heldLayoutReady),
    { timeout: 9_000 }).toBeGreaterThan(3000);
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(0);
  await expect(page.getByTestId('layout-preview-error')).toHaveCount(0);
  await expect(page.getByTestId('layout-light')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('layout-preview-play')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-engaged', 'false');
  await expect(page.getByTestId('timeline-moment-plasma')).toBeVisible();
  const recovered = await levels();
  expect(recovered).not.toEqual(first);
  expect(recovered.some(Boolean)).toBe(true);

  // Reload normally to compare the recovered still with the sandbox's own output.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(levels).toEqual(recovered);
  expect(card.requests.some(r => r.path === '/api/status')).toBe(true);
  expect(card.frames).toHaveLength(0);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});
