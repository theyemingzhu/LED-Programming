// Draws the installed-app and browser-tab icons into public/app-icons/. Run after
// changing the artwork: NODE_PATH=$(npm root -g) node scripts/generate-app-icons.cjs public/app-icons
// Artwork: scripts/app-icon-source/app.png (installed app) and tab.png (fewer,
// larger diamonds, for 32 px and below). The 1024 px originals stay out of
// public/ because the service worker downloads everything in public/app-icons/.
const { readFileSync } = require('fs');
const { join } = require('path');
const { chromium } = require('playwright');
const out = process.argv[2];
const art = name => `data:image/png;base64,${readFileSync(join(__dirname, 'app-icon-source', `${name}.png`)).toString('base64')}`;
const svg = (s, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 1024 1024">${body}</svg>`;
// macOS icon grid: 824 of 1024 content, corner radius ~ 185.
const tile = s => svg(s, `<defs><clipPath id="c"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
<filter id="sh" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/></filter></defs>
<rect x="100" y="100" width="824" height="824" rx="185" fill="#0a0806" filter="url(#sh)"/>
<image href="${art('app')}" x="100" y="100" width="824" height="824" clip-path="url(#c)"/>
<rect x="101" y="101" width="822" height="822" rx="184" fill="none" stroke="#ffffff" stroke-opacity="0.09" stroke-width="2"/>`);
// Full bleed: the system cuts the corners. The hexagon sits inside the maskable safe circle (80%).
const bleed = s => svg(s, `<image href="${art('app')}" width="1024" height="1024"/>`);
// Tab icons crop in so the hexagon fills the few pixels there are.
const tab = s => svg(s, `<defs><clipPath id="c"><rect width="1024" height="1024" rx="220"/></clipPath></defs>
<g clip-path="url(#c)"><image href="${art('tab')}" x="-82" y="-82" width="1188" height="1188"/></g>`);
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const shots = [['icon-192.png', tile, 192], ['icon-512.png', tile, 512], ['icon-maskable-512.png', bleed, 512], ['apple-touch-icon.png', bleed, 180],
    ['favicon-32.png', tab, 32], ['favicon-16.png', tab, 16]];
  for (const [name, fn, s] of shots) {
    await p.setViewportSize({ width: s, height: s });
    await p.setContent(`<html><body style="margin:0;background:transparent">${fn(s)}</body></html>`);
    await p.locator('svg').screenshot({ path: `${out}/${name}`, omitBackground: true });
  }
  await b.close();
})();
