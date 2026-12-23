import { test, expect } from '@playwright/test';

// A GIF as the picture of an overlay (lib/overlayMedia.js): the file is read
// once into a small strip of frames kept in the project, and the preview plays
// the strip, so the lights change over time with no file or decoder involved.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const overlaysSaved = async (page: any) => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays || [];
const ledFills = (page: any) => page.locator('[data-testid^="strip-led-"] circle')
  .evaluateAll((nodes: Element[]) => nodes.map(node => node.getAttribute('fill')));

// A 2 by 1 GIF of `frames` solid frames (palette index per frame), each shown `delayCs` hundredths of a second.
function makeGif(indexes: number[], delayCs: number): Buffer {
  const out: number[] = [];
  const word = (n: number) => out.push(n & 255, (n >> 8) & 255);
  out.push(...Buffer.from('GIF89a'));
  word(2); word(1);
  out.push(0x80 | 0x01, 0, 0); // global table of 4 colours
  out.push(255, 0, 0, 0, 0, 255, 0, 255, 0, 255, 255, 255);
  out.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0); // loop forever
  for (const index of indexes) {
    out.push(0x21, 0xf9, 4, 0, delayCs & 255, delayCs >> 8, 0, 0);
    out.push(0x2c); word(0); word(0); word(2); word(1); out.push(0);
    // LZW, minimum code size 2: clear (4), two pixels, end (5), three bits each.
    const codes = [4, index, index, 5];
    let bits = 0, nbits = 0;
    const bytes: number[] = [];
    for (const code of codes) {
      bits |= code << nbits; nbits += 3;
      while (nbits >= 8) { bytes.push(bits & 255); bits >>= 8; nbits -= 8; }
    }
    if (nbits) bytes.push(bits & 255);
    out.push(2, bytes.length, ...bytes, 0);
  }
  out.push(0x3b);
  return Buffer.from(out);
}

async function openOptions(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.getByTestId('dock-tab-overlays').click();
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.getByTestId('overlay-row-o1').dblclick();
  await expect(page.getByTestId('overlay-options-dialog')).toBeVisible();
}

test('a GIF becomes the overlay picture, is kept as a frame strip, and the lights change over time', async ({ page }) => {
  await openOptions(page);
  const dialog = page.getByTestId('overlay-options-dialog');
  await dialog.getByTestId('overlay-opt-clip-file').setInputFiles({ name: 'blink.gif', mimeType: 'image/gif', buffer: makeGif([0, 1], 30) });
  await expect(dialog.getByTestId('overlay-opt-clip-info')).toContainText('blink.gif, 0.6 s');
  await expect(dialog.getByTestId('overlay-opt-clip-error')).toHaveCount(0);

  // Kept as a small strip, not the file: two frames on a grid of 24 by 12.
  await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.mode).toBe('media');
  const picture = (await overlaysSaved(page))[0].picture;
  expect(picture.media.delays).toEqual([300, 300]);
  expect([picture.media.width, picture.media.height]).toEqual([24, 12]);
  expect(Buffer.from(picture.media.data, 'base64').length).toBe(2 * 24 * 12 * 3);
  expect((await overlaysSaved(page))[0].name).toBe('blink');

  // The preview plays: the LEDs show red and then blue.
  const seen = new Set<string>();
  await expect.poll(async () => { (await ledFills(page)).forEach(fill => seen.add(String(fill))); return seen.size; }, { timeout: 8000 }).toBeGreaterThan(1);

  // A pattern picture comes back with Use a pattern, and the strip is dropped.
  await dialog.getByTestId('overlay-opt-clip-remove').click();
  await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.mode).toBe('rings');
  expect((await overlaysSaved(page))[0].picture.media).toBeUndefined();
});

test('a file that is not a GIF or a video is refused with a sentence and changes nothing', async ({ page }) => {
  await openOptions(page);
  const dialog = page.getByTestId('overlay-options-dialog');
  await dialog.getByTestId('overlay-opt-clip-file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(dialog.getByTestId('overlay-opt-clip-error')).toHaveText('Choose a GIF, or a video (MP4, WebM or MOV) this browser can play.');
  expect((await overlaysSaved(page))[0].picture.mode).toBe('rings');
});

const gifFile = (name: string, indexes = [0, 1], delayCs = 30) => ({ name, mimeType: 'image/gif', buffer: makeGif(indexes, delayCs) });

test('Add video in the Overlays panel plays it at once and keeps it for next time', async ({ page }) => {
  await openOptions(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('overlay-clip-file').setInputFiles([gifFile('blink.gif'), gifFile('steady.gif', [0])]);
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.name)).toEqual(['steady', 'blink', expect.stringMatching(/rings/i)]);
  await expect(page.getByTestId('overlay-clips').getByRole('button')).toHaveCount(3); // Add, and the two

  // A video dropped on what plays takes its place: the colour tones stay.
  await page.getByTestId('overlay-colour').click();
  await page.getByTestId('overlay-all-sliders').click();
  await page.getByTestId('overlay-tone-warmth').fill('40');
  await page.keyboard.press('Escape');
  const tile = (await page.getByTestId('overlay-clips').getByRole('button', { name: 'blink' }).boundingBox())!;
  const card = (await page.locator('[data-testid^="overlay-slot-o"]').first().boundingBox())!;
  await page.mouse.move(tile.x + 20, tile.y + 20);
  await page.mouse.down();
  await page.mouse.move(tile.x + 34, tile.y + 6, { steps: 3 });
  await page.mouse.move(card.x + 60, card.y + card.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => { const all = await overlaysSaved(page); return [all.length, all[0].name, all[0].effects?.warmth]; }).toEqual([3, 'blink', 0.4]);

  // A fresh project still has both.
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-arrange').click();
  await page.getByTestId('dock-tab-overlays').click();
  await expect(page.getByTestId('overlay-clips').getByRole('button', { name: 'steady' })).toBeVisible();

  // Right-click removes one that no project here uses.
  await page.getByTestId('overlay-clips').getByRole('button', { name: 'steady' }).click({ button: 'right' });
  await page.getByTestId('layer-menu-delete').click();
  await expect(page.getByTestId('overlay-clips').getByRole('button', { name: 'steady' })).toHaveCount(0);
});

test('a long clip plays its first 20 seconds and says so; a wrong file says why', async ({ page }) => {
  await openOptions(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('overlay-clip-file').setInputFiles(gifFile('long.gif', [0, 1, 0, 1, 0, 1], 500)); // 30 s
  await expect(page.getByTestId('overlay-clip-message')).toContainText('30 seconds long. Its first 20 seconds play');
  await expect.poll(async () => (await overlaysSaved(page))[0].picture.media?.delays.reduce((a: number, b: number) => a + b, 0)).toBe(20000);
  await page.getByTestId('overlay-clip-file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByTestId('overlay-clip-message')).toHaveText('Choose a GIF, or a video (MP4, WebM or MOV) this browser can play.');
  expect((await overlaysSaved(page)).length).toBe(2);
});

test('a video dropped on the artwork becomes an overlay', async ({ page }) => {
  await openOptions(page);
  await page.keyboard.press('Escape');
  const bytes = [...makeGif([1], 30)];
  await page.evaluate(data => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(data)], 'dropped.gif', { type: 'image/gif' }));
    const target = [...document.querySelectorAll('svg')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, bytes);
  await expect.poll(async () => (await overlaysSaved(page))[0]?.name).toBe('dropped');
});
