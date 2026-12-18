import { test, expect } from '@playwright/test';
import { deflateSync } from 'node:zlib';

// Colours from a photo: the swatch footer button reads a picture locally, shows five colours,
// then makes a swatch or puts it on the selected layer.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

// A 20 x 10 PNG in five vertical bands, built here so no fixture file is needed.
function bandsPng() {
  const bands = [[250, 200, 60], [240, 120, 40], [200, 40, 80], [110, 40, 140], [40, 90, 200]];
  const w = 20; const h = 10;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = y * (w * 3 + 1) + 1 + x * 3;
    bands[Math.floor(x / 4)].forEach((v, i) => { raw[at + i] = v; });
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function openFence(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(1);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const template = project.layout.strips[0];
    const strips: any[] = []; const runs: any[] = [];
    for (let i = 0; i < 8; i += 1) {
      const x = 90 + i * 65 + (i >= 4 ? 40 : 0);
      const pixels = Array.from({ length: 20 }, (_, led) => ({ x, y: 50 + led * 15, index: 0 }));
      strips.push({ ...template, id: `strip-${i + 1}`, name: `Bar ${i + 1}`, pathData: `M ${x} 50 L ${x} 335`, svgLength: 285, pixelCount: 20, pixels });
      runs.push({ id: `run-strip-${i + 1}`, type: 'strip', verified: false, source: { stripId: `strip-${i + 1}`, from: 0, to: 19 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
    }
    project.layout.strips = strips;
    project.layout.wiring = { ...project.layout.wiring, runs, outputs: [
      { id: 'out1', name: 'Output 1', pin: 16, runIds: runs.slice(0, 4).map(run => run.id) },
      { id: 'out2', name: 'Output 2', pin: 17, runIds: runs.slice(4).map(run => run.id) },
    ] };
    const layer = (id: string, name: string, ids: number[], swatchId: string) => ({ id, name, mirrorOf: null, look: { swatchId }, children: ids.map(n => ({ stripId: `strip-${n}` })) });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Fence', seeded: true, stripLooks: {}, layers: [
      layer('l1', 'Left bars', [1, 2, 3, 4], 'plasma'), layer('l2', 'Right bars', [5, 6, 7, 8], 'rainbow'),
    ] }] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('layer-row-l1')).toBeVisible();
}



test('colours from a photo make a swatch and can play on the selected layer', async ({ page }) => {
  await openFence(page);
  const before = Object.keys((await saved(page))?.layout?.groupings?.swatches ?? {}).length;
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('pattern-photo').click();
  await (await chooser).setFiles({ name: 'sunset.png', mimeType: 'image/png', buffer: bandsPng() });
  await expect(page.getByTestId('photo-palette-colours').locator('span')).toHaveCount(5);
  await page.getByTestId('photo-palette-make').click();
  await expect(page.getByTestId('photo-palette-done')).toHaveText('Added to your swatches.');
  await expect.poll(async () => Object.keys((await saved(page))?.layout?.groupings?.swatches ?? {}).length).toBe(before + 1);
  await page.getByTestId('photo-palette-close').click();
  await expect(page.getByTestId('photo-palette')).toHaveCount(0);

  await page.getByTestId('layer-row-l1').click();
  const again = page.waitForEvent('filechooser');
  await page.getByTestId('pattern-photo').click();
  await (await again).setFiles({ name: 'sunset.png', mimeType: 'image/png', buffer: bandsPng() });
  await page.getByTestId('photo-palette-use').click();
  await expect.poll(async () => {
    const layers = (await saved(page))?.layout?.groupings?.groupings?.[0]?.layers ?? [];
    return layers.find((layer: any) => layer.id === 'l1')?.look?.swatchId;
  }).not.toBe('plasma');
});
