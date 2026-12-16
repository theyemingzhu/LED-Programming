import { test, expect, type Route } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';

// The Show › Scenes tab was retired on 16 Dec 2026. A project's saved scenes
// become recordings, one Moment each, from a card at the top of the Timeline.

const scene = (id: string, name: string) => ({
  format: 'lightweaver-expression-scene', version: 1, id, name,
  defaults: {
    pattern: { rendererId: 'aurora', speed: 1 },
    color: { kind: 'card-controls', hueShift: 0, customHue: 32, customSaturation: 230, customBreathe: false,
      breatheLowerPct: 85, breatheUpperPct: 100, breatheCycleSeconds: 9, customDrift: false },
    intensity: { brightness: 0.8 },
  },
  steps: [{ id: 'opening', label: 'Opening', holdMs: 2000, transitionFromPrevious: { mode: 'cut', durationMs: 0 }, assignments: [] }],
  loop: { mode: 'repeat' },
});

function projectWithScenes() {
  const project: any = createDefaultProject();
  project.id = `scenes-to-recordings-${Date.now()}`;
  project.name = 'Scenes to recordings';
  project.layout.starterPending = false;
  project.expressionScenes = { version: 1, activeSceneId: 'dawn', playbackSceneId: null,
    scenes: [scene('dawn', 'Dawn'), scene('dusk', 'Dusk')] };
  return project;
}

test.beforeEach(async ({ page }) => {
  const block = (route: Route) => route.abort();
  await page.route('http://lightweaver.local/**', block);
  await page.route('http://192.168.4.1/**', block);
  await page.addInitScript(seed => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('lw_autosave_v3', JSON.stringify(seed));
  }, projectWithScenes());
});

test('the old Scenes address opens the Timeline, and Record all turns each scene into a Moment', async ({ page }) => {
  await page.goto('/#screen=show&tab=scenes', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#screen=layout&time=open');
  await expect(page.getByTestId('room-tab-scenes')).toHaveCount(0);

  const card = page.getByTestId('timeline-scenes');
  await expect(card).toContainText('2 scenes to bring into the Timeline');
  await card.getByTestId('timeline-scenes-record').click();
  await expect(page.getByTestId('timeline-scenes-result')).toHaveText(/2 scenes recorded, 2 Moments added at the end\./, { timeout: 60_000 });

  const moments = page.getByTestId('timeline').getByText(/^(Dawn|Dusk)$/);
  await expect(moments).toHaveCount(2);
  await card.getByTestId('timeline-scenes-done').click();
  await expect(page.getByTestId('timeline-scenes')).toHaveCount(0);

  // The project keeps both: the scene source, and the recordings it made.
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const controller = saved.devices?.standaloneController || {};
    return {
      scenes: (saved.expressionScenes?.scenes || []).length,
      recordings: (controller.sequenceAssets || []).map((asset: any) => asset.source?.payload?.id).sort(),
      moments: (controller.playlist || []).filter((entry: any) => entry.type === 'sequence').length,
    };
  }), { timeout: 15_000 }).toEqual({ scenes: 2, recordings: ['dawn', 'dusk'], moments: 2 });

  // A reload finds nothing left to record.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('timeline-scenes')).toHaveCount(0);
});
