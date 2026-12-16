// Draws the installed-app icons into public/app-icons/. Run once after changing
// the mark: NODE_PATH=$(npm root -g) node scripts/generate-app-icons.cjs public/app-icons
const { chromium } = require('playwright');
const out = process.argv[2];
// macOS icon grid: 824 of 1024 content, corner radius ~ 185.
const mark = 'M104 360 214 120h62L166 360zm162 0 86-188h56l-86 188z';
const anySvg = s => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 1024 1024">
<defs><radialGradient id="g" cx="50%" cy="30%" r="80%"><stop offset="0" stop-color="#2a2419"/><stop offset="1" stop-color="#16130e"/></radialGradient>
<filter id="sh" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/></filter></defs>
<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#g)" filter="url(#sh)"/>
<rect x="100.5" y="100.5" width="823" height="823" rx="184.5" fill="none" stroke="#ffffff" stroke-opacity="0.07"/>
<g transform="translate(512 512) scale(1.25) translate(-256 -240)"><path d="${mark}" fill="#f0b35a"/></g></svg>`;
const maskSvg = s => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 1024 1024">
<rect width="1024" height="1024" fill="#1a1814"/>
<g transform="translate(512 512) scale(1.25) translate(-256 -240)"><path d="${mark}" fill="#f0b35a"/></g></svg>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const shots = [['icon-192.png', anySvg, 192], ['icon-512.png', anySvg, 512], ['icon-maskable-512.png', maskSvg, 512], ['apple-touch-icon.png', maskSvg, 180]];
  for (const [name, fn, s] of shots) {
    await p.setViewportSize({ width: s, height: s });
    await p.setContent(`<html><body style="margin:0;background:transparent">${fn(s)}</body></html>`);
    await p.locator('svg').screenshot({ path: `${out}/${name}`, omitBackground: true });
  }
  require('fs').writeFileSync(`${out}/app-icon.svg`, anySvg(512).replace(/ width="512" height="512"/, ''));
  await b.close();
})();
