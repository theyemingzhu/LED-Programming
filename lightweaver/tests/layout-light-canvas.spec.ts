import { test, expect } from '@playwright/test';

// A large piece paints its lights on bitmaps instead of thousands of SVG shapes
// (components/layout/canvas/ledCanvas.js). An owner must not be able to tell: the
// same moment drawn both ways is held against each other here.

const RINGS = 6;
const LEDS = 90;

async function openRings(browser: any, { svg }: { svg: boolean }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  // WebKit keeps the SVG drawing, so saying "Apple" gives the drawing to compare with.
  if (svg) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' }));
  await page.addInitScript(([rings, leds]: number[]) => {
    if (location.protocol === 'about:') return;
    const strips = Array.from({ length: rings }, (_, i) => {
      const R = 60 + i * 38; const c = 300;
      const pixels = Array.from({ length: leds }, (_, k) => {
        const a = k / leds * Math.PI * 2;
        return { x: c + R * Math.cos(a), y: c + R * Math.sin(a) };
      });
      return { id: `strip-${i + 1}`, name: `Ring ${i + 1}`, pathData: `M ${c + R} ${c} A ${R} ${R} 0 1 1 ${c - R} ${c} A ${R} ${R} 0 1 1 ${c + R} ${c} Z`,
        svgLength: 2 * Math.PI * R, pixelCount: leds, closed: true, pixels, color: '#e0a050', x: 0, y: 0, emit: 'dir', angle: 0, reversed: false,
        speed: 1, brightness: 1, hueShift: 0, patternId: null };
    });
    const layer = (id: string, looks: string, from: number) => ({ id, name: id, mirrorOf: null, look: { swatchId: looks },
      children: strips.filter((_, i) => i % 2 === from).map(strip => ({ stripId: strip.id })) });
    const text = JSON.stringify({ version: 3, id: 'rings', name: 'Rings', layout: { starterPending: false, viewBox: '0 0 600 600', strips,
      groupings: { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Rings', seeded: true, stripLooks: {}, layers: [layer('l1', 'plasma', 0), layer('l2', 'ocean', 1)] }] } } });
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
    localStorage.setItem('lw_layout_owner_mode', '1');
  }, [RINGS, LEDS]);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  return { page, context };
}

const stage = (page: any) => page.getByTestId('layout-stage').screenshot({ animations: 'disabled' });

// The average and the worst difference over 8 by 8 pixel tiles, 0..255 per channel.
async function difference(page: any, a: Buffer, b: Buffer) {
  return page.evaluate(async ([left, right]: string[]) => {
    const read = async (data: string) => {
      const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    };
    const [one, two] = [await read(left), await read(right)];
    const tiles = new Map<number, number>(); let sum = 0; let brightest = 0;
    for (let i = 0; i < one.data.length; i += 1) {
      if (i % 4 === 3) continue;
      const d = Math.abs(one.data[i] - two.data[i]); sum += d; brightest = Math.max(brightest, one.data[i]);
      const x = (i >> 2) % one.width; const y = Math.floor((i >> 2) / one.width);
      const tile = (y >> 3) * 4096 + (x >> 3); tiles.set(tile, (tiles.get(tile) || 0) + d / 192);
    }
    return { same: one.width === two.width && one.height === two.height, brightest, mean: sum / (one.width * one.height * 3), worst: Math.max(...tiles.values()) };
  }, [a.toString('base64'), b.toString('base64')]);
}

test('a large piece painted on bitmaps looks like its SVG drawing, dark, lit, marked and far out', async ({ browser }) => {
  test.setTimeout(120_000); // two whole Studios, photographed side by side
  const canvas = await openRings(browser, { svg: false });
  const svg = await openRings(browser, { svg: true });
  const both = async (step: (page: any) => Promise<unknown>) => { await step(canvas.page); await step(svg.page); };
  const compare = async (name: string, limits: { mean: number; worst: number }) => {
    let last: any = null;
    await expect.poll(async () => {
      last = await difference(canvas.page, await stage(canvas.page), await stage(svg.page));
      return last.same && last.mean <= limits.mean && last.worst <= limits.worst;
    }, { message: `${name}`, timeout: 20_000 }).toBe(true).catch(error => { throw new Error(`${name}: ${JSON.stringify(last)} ${error.message}`); });
    if (process.env.LW_SHOW_DIFFERENCE) console.log(name, JSON.stringify(last));
    return last;
  };

  // Wiring marks every light white with its two ends named.
  await expect(canvas.page.locator('[data-led-lights="chips"]')).toHaveCount(1);
  await expect(svg.page.locator('[data-led-lights]')).toHaveCount(0);
  await expect(canvas.page.locator('[data-marker="blue"]')).toHaveCount(await svg.page.locator('[data-marker="blue"]').count());
  await compare('marked', { mean: 0.5, worst: 14 });

  await both(page => page.getByTestId('mode-arrange').click());
  await expect(canvas.page.locator('[data-led-lights]')).toHaveCount(0);
  await compare('dark', { mean: 0.5, worst: 14 });

  await both(page => page.getByTestId('layout-light').click());
  await expect(canvas.page.locator('[data-led-lights]')).toHaveCount(3);
  const lit = await compare('lit', { mean: 1, worst: 14 });
  expect(lit.brightest).toBeGreaterThan(150);

  await both(async page => {
    const box = (await page.getByTestId('layout-stage').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 24; i += 1) { await page.mouse.wheel(0, 240); await page.waitForTimeout(20); };
  });
  await expect(canvas.page.locator('[data-detail="line"]')).toHaveCount(RINGS);
  await compare('far out', { mean: 1, worst: 14 });

  await canvas.context.close();
  await svg.context.close();
});
