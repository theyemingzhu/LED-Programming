import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

// A comp that reacts to sound reacts outside Layout too: its tile and playlist
// row carry the sound mark, Patterns offers Listen for it, and the live preview
// of the open comp follows the shared microphone. Chromium's pretend microphone
// (a beeping fake device) stands in for the room, as in sound-listen-mic.spec.ts.
// The comp tiles and playlist thumbnails are drawn once from palettes, not from
// live frames, so only the open comp's canvas preview can show the reaction.

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function seedTwoComps(page: Page) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBeGreaterThan(0);
  const seeded = await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const ids = project.layout.strips.map((strip: any) => strip.id);
    const comp = (id: string, name: string, swatchId: string) => ({
      id, name, seeded: true, stripLooks: {},
      layers: [{ id: `${id}-l`, name: 'All', mirrorOf: null, look: { swatchId }, children: ids.map((stripId: string) => ({ stripId })) }],
    });
    project.layout.groupings = {
      version: 3, activeId: 'g1',
      swatches: { s1: { patternId: 'gradient', name: 'Gradient pulse', react: 'pulse' } },
      groupings: [comp('g1', 'Pulsing', 's1'), comp('g2', 'Still', 'gradient')],
    };
    return JSON.stringify(project);
  });
  // Put in place as the next page starts, once: the open page saves its own
  // project as it closes, and would write over a seed stored now.
  await page.addInitScript(text => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  }, seeded);
  await page.goto('about:blank');
}

// The whole preview canvas as one number: the mean of every pixel's r + g + b.
const canvasBrightness = (page: Page) => page.getByTestId('pattern-piece-preview').locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
  const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) total += data[i] + data[i + 1] + data[i + 2];
  return total / (data.length / 4);
});
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
async function sample(page: Page, ms: number) {
  const values: number[] = [];
  const start = Date.now();
  while (Date.now() - start < ms) { values.push(await canvasBrightness(page)); await page.waitForTimeout(50); }
  return values;
}

test('a reacting comp shows the sound mark on its tile and Timeline Moment, and a plain one does not', async ({ page }) => {
  await seedTwoComps(page);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /Saved looks/ }).click();
  const chips = page.getByTestId('comp-chip');
  await expect(chips).toHaveCount(2);
  // On the tile's name. The open comp also lists its layers below, each with its own mark.
  await expect(chips.filter({ hasText: 'Pulsing' }).getByRole('button', { name: /Preview the comp/ }).getByTestId('sound-mark')).toHaveCount(1);
  await expect(chips.filter({ hasText: 'Still' }).getByTestId('sound-mark')).toHaveCount(0);

  await chips.filter({ hasText: 'Pulsing' }).getByTestId('comp-add-to-playlist').click();
  await chips.filter({ hasText: 'Still' }).getByTestId('comp-add-to-playlist').click();
  await expect.poll(async () => ((await saved(page))?.devices?.standaloneController?.playlist || []).filter((entry: any) => entry.type === 'comp').length).toBe(2);

  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  // Both play the one arrangement these comps load as, so its name is on both: the comp tells them apart.
  const rowOf = (name: string) => page.locator(`.tl-moment[data-moment-id="comp-g1-${name === 'Pulsing' ? 'c1' : 'c2'}"]`);
  await expect(rowOf('Pulsing')).toHaveCount(1);
  await expect(rowOf('Pulsing').getByTestId('sound-mark')).toHaveCount(1);
  await expect(rowOf('Still')).toHaveCount(1);
  await expect(rowOf('Still').getByTestId('sound-mark')).toHaveCount(0);
});

test('Listen shows for a reacting comp, the open comp preview follows the microphone, and Still does not', async ({ page }) => {
  await page.addInitScript(() => {
    const streams: MediaStream[] = [];
    (window as any).__micStreams = streams;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { const stream = await original(constraints); streams.push(stream); return stream; };
  });
  const trackStates = () => page.evaluate(() => ((window as any).__micStreams as MediaStream[]).flatMap(stream => stream.getTracks().map(track => track.readyState)));
  await seedTwoComps(page);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /Saved looks/ }).click();
  const chips = page.getByTestId('comp-chip');

  // The plain comp: no Listen, and its preview holds still.
  await chips.filter({ hasText: 'Still' }).getByRole('button', { name: /Preview the comp Still/ }).click();
  await expect(page.getByLabel(/Comp Still animated LED preview/)).toBeVisible();
  await expect(page.getByTestId('pattern-listen')).toHaveCount(0);
  await page.waitForTimeout(800);
  const still = spread(await sample(page, 2000));

  // The reacting comp: Listen appears.
  await chips.filter({ hasText: 'Pulsing' }).getByRole('button', { name: /Preview the comp Pulsing/ }).click();
  await expect(page.getByLabel(/Comp Pulsing animated LED preview/)).toBeVisible();
  const listen = page.getByTestId('pattern-listen');
  await expect(listen).toBeVisible();
  await page.waitForTimeout(800);
  const quiet = spread(await sample(page, 2000));

  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(trackStates).toEqual(['live']);
  await page.waitForTimeout(2500);
  const hearing = spread(await sample(page, 3500));
  test.info().annotations.push({ type: 'preview swing', description: `still ${still.toFixed(2)} pulsing quiet ${quiet.toFixed(2)} pulsing listening ${hearing.toFixed(2)}` });
  expect(still).toBeLessThan(1);
  expect(quiet).toBeLessThan(1);
  expect(hearing, 'the open comp preview follows the pretend microphone').toBeGreaterThan(1);

  // A second press lets go of the one microphone, and the preview rests.
  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(trackStates).toEqual(['ended']);
  await page.waitForTimeout(3000);
  expect(spread(await sample(page, 2000))).toBeLessThan(1);

  // Moving to a comp that does not react lets go of the microphone too.
  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'true');
  await chips.filter({ hasText: 'Still' }).getByRole('button', { name: /Preview the comp Still/ }).click();
  await expect(page.getByTestId('pattern-listen')).toHaveCount(0);
  await expect.poll(trackStates).toEqual(['ended', 'ended']);
});
