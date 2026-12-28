import { test, expect } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { cardState } from './harness/cardStates';
import { createCardSimulator } from './harness/cardSimulator';
import { isPrivateHost, isLoopbackHost, physicalCardAllowed } from './harness/networkGuard';

test('a restored paused 12-light Layout survives its first slow picture on open and reload without taking control', async ({ page }) => {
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
  await page.addInitScript(({ project, identity }) => {
    if (window !== top) return;
    if (!localStorage.getItem('lw_autosave_v3')) {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
      localStorage.setItem('lw_card_host', identity.address);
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
          const reply = port.onmessage;
          event.stopImmediatePropagation();
          setTimeout(() => {
            reply?.call(port, event);
            (window as any).__coldPictures++;
          }, 800);
        });
      }
    };
  }, { project, identity: { version: 1, id, address: host, firmwareVersion: spec.firmwareVersion, buildId: spec.buildId, exactWritesRequired: true } });
  for (const reload of [false, true]) {
    if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
    else await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', id, { timeout: 15_000 });
    await expect(page.getByTestId('layout-stage')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__coldPictures)).toBeGreaterThan(0);
    await expect(page.getByTestId('layout-preview-error')).toHaveCount(0);
    await expect(page.locator('iframe[data-pattern-isolation]').first()).toBeAttached();
    expect(card.requests.filter(r => r.method === 'POST' && /^\/api\/(controller|control|stream|config|wiring|projects)\b/.test(r.path))).toEqual([]);
  }
});
