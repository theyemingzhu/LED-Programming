// The handoff card: a print-ready page for one artwork, with a QR that carries
// the artwork's private player link. Made in the browser; no web service.
import { expect, test } from '@playwright/test';
import jsQR from 'jsqr';

import { LibraryFixture } from './harness/libraryFixture';

test.describe.configure({ timeout: 120000 });
test.use({ deviceScaleFactor: 2 });

async function openEditor(page: any, name: string) {
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  const list = page.getByTestId('artworks-list');
  await list.getByRole('button', { name: 'Edit', exact: true }).click();
  await list.getByRole('button', { name: `Edit ${name}` }).click();
  return list;
}


async function decodeQr(page: any) {
  // Draw the SVG to a canvas and decode it, as a phone camera would.
  return page.evaluate(async () => {
    const svg = document.querySelector('[data-testid="handoff-qr"]') as SVGSVGElement;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
    const side = 600;
    const canvas = document.createElement('canvas');
    canvas.width = side; canvas.height = side;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'white'; context.fillRect(0, 0, side, side);
    context.drawImage(image, 0, 0, side, side);
    return { data: Array.from(context.getImageData(0, 0, side, side).data), side };
  });
}

async function fitsA6(page: any) {
  await page.emulateMedia({ media: 'print' });
  const box = await page.locator('.handoff-page').boundingBox();
  expect(Math.round(box!.height)).toBeLessThanOrEqual(560); // 148 mm at 96 dpi is about 559 px
  await page.emulateMedia({ media: 'screen' });
}

async function shot(page: any, name: string) {
  const dir = process.env.LW_HANDOFF_SHOT_DIR;
  if (dir) await page.locator('.handoff-page').screenshot({ path: `${dir}/${name}` });
}

test('an owner prints a handoff card whose QR decodes to the private link', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, cardId: 'lw-b0fe81f61b44' });
  fixture.seedAccountCard({ cardId: 'lw-b0fe81f61b44', name: 'Lotus card', address: '192.168.18.70' });
  await fixture.install(page);
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const list = await openEditor(page, 'Lotus');

  await list.getByRole('button', { name: 'Handoff card' }).click();
  const card = page.getByTestId('handoff-card');
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Lotus' })).toBeVisible();
  await expect(card).toContainText('Austin');
  // A delivered piece meets a new Wi-Fi, so joining it comes before the code.
  const steps = card.locator('.handoff-steps li');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toHaveText('Plug it in. It lights up by itself.');
  await expect(steps.nth(1)).toContainText('join the network Lightweaver-1B44 or Lightweaver-Steel.');
  await expect(steps.nth(1)).toContainText('(2.4 GHz)');
  await expect(steps.nth(2)).toContainText('scan the code');
  await expect(card).toContainText('New Wi-Fi later? Do step 2 again.');
  await expect(card).toContainText('In the box: the piece, its power supply, this card and the brass plate.');
  await expect(card).toContainText('led.mandalacodes.com');
  expect(await card.innerText()).not.toContain('—');

  const token = fixture.links.get(lotus.id)!.token;
  const qr = card.getByTestId('handoff-qr');
  await expect(qr).toBeVisible();
  const decoded = await decodeQr(page);
  const result = jsQR(new Uint8ClampedArray(decoded.data), decoded.side, decoded.side);
  expect(result?.data).toBeTruthy();
  const link = new URL(result!.data);
  expect(link.origin).toBe('https://led.mandalacodes.com');
  const fragment = new URLSearchParams(link.hash.slice(1));
  expect(fragment.get('link')).toBe(token);
  expect(fragment.get('host')).toBe('192.168.18.70');
  expect(fragment.get('cardId')).toBe('lw-b0fe81f61b44');

  // The code was made here: nothing carrying the link went to any address.
  expect(requests.filter(url => url.includes(token) || /qr|chart\.googleapis/i.test(new URL(url).hostname))).toEqual([]);

  // Print layout: one A6 card, nothing else on the page.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('handoff-card').locator('.handoff-bar')).toBeHidden();
  const box = await page.locator('.handoff-page').boundingBox();
  expect(Math.round(box!.width)).toBeGreaterThan(390); // 105 mm at 96 dpi is about 397 px
  expect(Math.round(box!.width)).toBeLessThan(400);
  await fitsA6(page);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
  expect(pdf).toMatch(/\/MediaBox \[0 0 29[78][.\d]* 4(19|20)[.\d]*\]/);
  await expect(card.getByTestId('handoff-plate')).toHaveCount(0);
  await expect(card.getByTestId('handoff-reprint-note')).toHaveCount(0);
  await expect(card).toContainText('Signed in? led.mandalacodes.com, Your pieces');
  if (process.env.LW_HANDOFF_SHOT) {
    await page.emulateMedia({ media: 'screen' });
    await page.locator('.handoff-page').screenshot({ path: process.env.LW_HANDOFF_SHOT });
  }
});

test('a plate is printed when the artwork has one, and a reprint needs no new link', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  const lotus = fixture.seedArtwork({
    name: 'Lotus', placeId: austin.id, projectId: project.id, cardId: 'lw-b0fe81f61b44',
    cardAddress: '192.168.18.70', registryCode: 'AR-ABCDEFGH',
  });
  fixture.seedAccountCard({ cardId: 'lw-b0fe81f61b44', name: 'Lotus card', address: '192.168.18.70' });
  await fixture.install(page);
  const list = await openEditor(page, 'Lotus');

  await list.getByRole('button', { name: 'Handoff card' }).click();
  const card = page.getByTestId('handoff-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('handoff-plate')).toHaveText('Plate AR-ABCDEFGH');
  await expect(card).toContainText('This card opens the lights. To load new versions, make a new private link.');
  await expect(card).toContainText('Signed in? led.mandalacodes.com, Your pieces');
  expect(await card.innerText()).not.toContain('—');
  // No link was made for the reprint.
  expect(fixture.links.has(lotus.id)).toBe(false);

  const result = jsQR(new Uint8ClampedArray((await decodeQr(page)).data), 600, 600);
  const link = new URL(result!.data);
  expect(link.origin).toBe('https://led.mandalacodes.com');
  const fragment = new URLSearchParams(link.hash.slice(1));
  expect(fragment.get('link')).toBeNull();
  expect(fragment.get('host')).toBe('192.168.18.70');
  expect(fragment.get('cardId')).toBe('lw-b0fe81f61b44');
  await fitsA6(page);
  await shot(page, 'handoff-card-reprint.png');

  // The new-link path still makes a token card with the plate.
  await card.getByRole('button', { name: 'Close' }).click();
  await list.getByRole('button', { name: 'Make link' }).click();
  await list.getByRole('button', { name: 'Handoff card' }).click();
  await expect(card.getByTestId('handoff-reprint-note')).toHaveCount(0);
  await expect(card.getByTestId('handoff-plate')).toHaveText('Plate AR-ABCDEFGH');
  const token = fixture.links.get(lotus.id)!.token;
  const made = jsQR(new Uint8ClampedArray((await decodeQr(page)).data), 600, 600);
  expect(new URLSearchParams(new URL(made!.data).hash.slice(1)).get('link')).toBe(token);
  await fitsA6(page);
  await shot(page, 'handoff-card-plate.png');
});

test('a customer never gets the handoff card action', async ({ page }) => {
  const fixture = new LibraryFixture('customer');
  const project = fixture.seed('Lotus piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Handoff card' })).toHaveCount(0);
});
