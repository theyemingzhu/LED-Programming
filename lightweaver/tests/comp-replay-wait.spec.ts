import { expect, test } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { normalizeGroupings, playWholeLook } from '../src/lib/groupings.js';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState, MATRIX_CARD_ID, MATRIX_HOST } from './harness/cardStates';
import { isLoopbackHost, isPrivateHost, physicalCardAllowed } from './harness/networkGuard';

test('a resumed 12-light Plasma comp keeps its grant through one 800ms renderer delay', async ({ page }) => {
  test.setTimeout(60_000);
  if (physicalCardAllowed) throw Error('Use the isolated engineering test configuration.');
  const spec = { ...cardState('playing'), pin: 16, pixels: 12, patternBank: 3, lookZoneSets: true,
    exactWrites: true, ownerNoTouch: true, studioStreamPriority: true };
  const card = createCardSimulator(spec, { cardId: MATRIX_CARD_ID, previewPlayback: { syncZones: false, zones: [] },
    initialOutputs: [{ id: 'out16', pin: 16, pixels: 12, segments: [{ id: 'run-s16', count: 12, direction: 'forward' }] }],
  });
  await page.route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await card.install(page, [MATRIX_HOST]);

  // Reopen an unsent By GPIO draft. Only the already selected tile may start it.
  const project = createDefaultProject();
  project.id = spec.projectId;
  project.name = spec.projectName;
  const pixels = Array.from({ length: 12 }, (_, i) => ({ x: 25 + i * 12, y: 40 + i }));
  Object.assign(project.layout, { starterPending: false, symmetryOfferDismissed: true,
    strips: [{ ...project.layout.strips[0], id: 's16', name: 'Circle', pixelCount: 12, pixels, pathData: 'M 25 40 L 157 51' }],
    wiring: { version: 1, verified: true, locked: true, outputs: [{ id: 'out16', pin: 16, name: 'GPIO 16', runIds: ['run-s16'] }],
      runs: [{ id: 'run-s16', type: 'strip', source: { stripId: 's16', from: 0, to: 11 }, verified: true,
        directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null }] },
  });
  Object.assign(project.devices.standaloneController.led, {
    type: 'WS2812B', colorOrder: 'GRB', colorOrderConfirmed: true, confirmedColorOrder: 'GRB',
  });
  project.layout.groupings = playWholeLook(normalizeGroupings({ activeId: 'g1', groupings: [
    { id: 'g1', name: 'By GPIO', layers: [{ id: 'p16', name: 'GPIO 16', children: [{ stripId: 's16' }] }] },
  ] }, project.layout.strips), 'g1', { swatchId: 'plasma' });
  await page.addInitScript(({ project, identity }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', identity.address);
    localStorage.setItem('lw_chip_card_host', identity.address);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_layout_lights_down_v1', 'off');
    (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 900;
    // Delay only one genuine 12-pixel worker response, never a card ACK.
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        const port = this.port1;
        port.addEventListener('message', event => {
          if (!(window as any).__waitOnce || !(event.data?.pixels instanceof Uint8Array) || event.data.pixels.length !== 36) return;
          (window as any).__waitOnce = false;
          const reply = port.onmessage;
          event.stopImmediatePropagation();
          setTimeout(() => reply?.call(port, event), 800);
        });
      }
    };
  }, { project, identity: { version: 1, id: MATRIX_CARD_ID, address: MATRIX_HOST, exactWritesRequired: true,
    firmwareVersion: spec.firmwareVersion, buildId: spec.buildId } });

  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const status = page.getByTestId('piece-status');
  const menu = page.getByTestId('controller-menu');
  await expect(menu).toHaveAttribute('data-card-id', MATRIX_CARD_ID, { timeout: 20_000 });
  await expect(menu).toHaveAttribute('data-state', 'free');
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'plasma');
  await expect(status).toHaveAttribute('data-follow', 'viewing');
  expect(card.frames).toHaveLength(0);
  await page.getByTestId('pattern-tile-plasma').click();
  await expect.poll(() => card.frames.length, { timeout: 9_000 }).toBeGreaterThan(3);
  await expect(status).toHaveAttribute('data-follow', 'follows');
  const generation = () => page.evaluate(id => JSON.parse(localStorage.getItem('lw_card_controller_v1:' + id) || '{}').generation, MATRIX_CARD_ID);
  const grant = await generation();
  expect(grant).toBeGreaterThan(0);
  const baseline = card.requests.length;
  await page.evaluate(() => { (window as any).__waitOnce = true; });
  await expect.poll(() => card.requests.slice(baseline).some(r => r.path === '/api/stream/stop')).toBe(true);
  const paused = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 8_000 }).toBeGreaterThan(paused + 3);
  const after = () => card.frames.at(-1);
  await expect.poll(after).not.toEqual(after());
  await expect(status).toHaveAttribute('data-follow', 'follows');
  await expect(menu).toHaveAttribute('data-state', 'owned');
  expect(await generation()).toBe(grant);
  expect(card.requests.filter(r => r.method === 'POST' && /^\/api\/(config|projects|wiring|control|update|wifi|reboot)\b/.test(r.path))).toEqual([]);
});
