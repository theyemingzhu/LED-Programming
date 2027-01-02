import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Exercise the actual components without a card, network, or session.
function render(entry, component, props) {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
  return renderToStaticMarkup(createElement(mod.exports[component], props));
}

test('Project navigation separates storage from installations and preserves phone destinations', () => {
  const nav = render('../home/HomeNav.jsx', 'HomeNav', { page: 'cards', guest: true });
  assert.match(nav, /<optgroup label="Storage">.*On this device.*Files on this computer.*<\/optgroup>/);
  assert.match(nav, /<optgroup label="Installations">.*Artworks and places.*value="cards" selected="">Cards/);
  assert.doesNotMatch(nav, /Archived/);
  assert.equal(nav.match(/class="home-nav-heading"><svg[^>]*aria-hidden="true"/g)?.length, 3);
  assert.match(nav, /value="preferences"/);
});

test('Control and Projects share the same decorative mark for named and renamed devices', () => {
  for (const [title, symbol] of [['Oxygen', 'O'], ['Neon 2', 'Ne'], ['Lamp', 'L'], [null, '·'], [undefined, '·']]) {
    const mark = render('../card/DeviceChip.jsx', 'DeviceChip', { title });
    assert.match(mark, /aria-hidden="true"/);
    assert.ok(mark.includes('>' + symbol + '</text>'));
  }
});

test('The working copy, saved list and card task have independent headings and emphasis', () => {
  const home = readFileSync(new URL('../home/HomeScreen.jsx', import.meta.url), 'utf8');
  assert.ok(home.includes('Open in Studio</h3>'));
  assert.ok(home.includes('Saved projects</h3>'));
  assert.match(home, /className="btn primary" aria-haspopup="dialog"[^>]*.*>Save project<\/button>/);
  assert.ok(home.includes('className="btn btn-ghost" onClick={() => void saveCopy()}'));
  assert.doesNotMatch(home, /Choose Save project, then|Recovery can reopen your work/);
  assert.ok(home.includes('<RecoveryTime lastSaved={lastSaved}'));
  assert.ok(home.includes('<CopyIcon />'));
  assert.ok(home.includes('Clear filters'));
  assert.ok(home.includes('data-testid="project-copy-error"'));
  assert.ok(home.includes("showCard={page !== 'cards'}"));
  assert.ok(home.includes("page === 'device' || page === 'recent') && recovery"));
});

test('An unreachable session has one retry in the service panel, not the project sidebar', () => {
  const sidebar = readFileSync(new URL('../home/HomeStatus.jsx', import.meta.url), 'utf8');
  assert.ok(sidebar.includes('Sign-in unverified'));
  assert.ok(!sidebar.includes('retrySession'));
  const panel = readFileSync(new URL('./AccountAccessPanel.jsx', import.meta.url), 'utf8');
  assert.equal(panel.match(/Check sign-in again/g)?.length, 1);
});

test('A narrow palette fits the six initial swatches and Add in two balanced rows', () => {
  const styles = readFileSync(new URL('../../styles/v3-settings-console.css', import.meta.url), 'utf8');
  assert.ok(/@container [^{]+\{\s*\.set \.set-pal \{[^}]*grid-template-columns: repeat\(4,/.test(styles));
});

test('Nearby actions belong to local status, with a separate saved collection', () => {
  const cards = readFileSync(new URL('../home/HomeCardsPage.jsx', import.meta.url), 'utf8');
  const [nearby, saved] = cards.split('data-testid="home-known-cards"');
  assert.ok(nearby.includes('Nearby cards'));
  assert.match(nearby, /className="home-card-row">[\s\S]*className="home-card-actions">[\s\S]*<\/div>\s*<\/div>\s*<\/div>/);
  assert.ok(nearby.includes("signedIn ? 'Find cards on this Wi-Fi' : 'Sign in to find nearby cards'"));
  assert.ok(saved.includes('Saved cards') && !saved.includes('Sign in'));
  const welcome = readFileSync(new URL('../pieces/FrontDoor.jsx', import.meta.url), 'utf8');
  assert.ok(welcome.includes("signedIn ? 'Control my piece' : 'Sign in to control my piece'"));
});

test('Untouched drafts have one state and download-only browsers skip the remembered list', () => {
  const home = readFileSync(new URL('../home/HomeScreen.jsx', import.meta.url), 'utf8');
  assert.ok(home.includes("untouchedDraft ? 'Unsaved'"));
  assert.ok(home.includes("page === 'files' && !fileSupport") && !home.includes('No files are remembered'));
  assert.ok(home.includes('This browser downloads copies.'));
});

test('Both dial settings and all three startup modes retain their firmware values', async () => {
  const { DIAL_VALUE, RUNTIME_VALUE } = await import('../../v3/settingsDisplay.js');
  assert.deepEqual(DIAL_VALUE, { Brighten: 'clockwise-brighter', Dim: 'clockwise-dimmer' });
  assert.deepEqual(RUNTIME_VALUE, { Timeline: 'sequence', Single: 'procedural', Sequence: 'preset' });
});

test('Routing totals omit empty pins and remain independent of project size', async () => {
  const { routingTotals } = await import('../../v3/settingsDisplay.js');
  assert.deepEqual(routingTotals([{ pixels: 3 }, { pixels: 0 }, { pixels: 6 }]), { count: 2, pixels: 9 });
  assert.deepEqual(routingTotals([]), { count: 0, pixels: 0 });
  const settings = readFileSync(new URL('../../v3/lw-settings.jsx', import.meta.url), 'utf8');
  assert.ok(settings.includes('<b>{config.led.pixels}</b>'));
  assert.ok(settings.includes('className="set-routing-count"'));
});

test('Open project and destination share a label and value layout without transport jargon', () => {
  const settings = readFileSync(new URL('../../v3/lw-settings.jsx', import.meta.url), 'utf8');
  assert.ok(!settings.includes('local card write'));
  assert.match(settings, /<dt>Open copy<\/dt><dd>\{projectCopySource\}<\/dd>\s*<dt>Destination<\/dt>/);
});

test('Cards separates local connection from account search and project destinations from file copies', () => {
  const cards = readFileSync(new URL('../home/HomeCardsPage.jsx', import.meta.url), 'utf8');
  assert.ok(cards.includes('without signing in'));
  const home = readFileSync(new URL('../home/HomeScreen.jsx', import.meta.url), 'utf8');
  assert.ok(home.includes('aria-haspopup="dialog"'));
  assert.ok(home.includes('This browser or online'));
});

test('The card address field describes how to recover from a failed name lookup', () => {
  const settings = readFileSync(new URL('../../v3/lw-settings.jsx', import.meta.url), 'utf8');
  assert.ok(settings.includes('aria-describedby="card-address-help"'));
  assert.match(settings, /id="card-address-help"[^>]*>[^<]*IP address/);
});

test('Project cues pair quiet decorative marks with readable text and never invent a recovery time', () => {
  const screen = '../home/ProjectCues.jsx';
  const lastSaved = Date.UTC(2026, 5, 1, 12, 30);
  const recovery = render(screen, 'RecoveryTime', { lastSaved });
  assert.match(recovery, /Automatic recovery/);
  assert.match(recovery, /This browser/);
  assert.ok(recovery.includes(new Date(lastSaved).toISOString()));
  const pending = render(screen, 'RecoveryTime', { lastSaved: null });
  assert.doesNotMatch(pending, /<time/);
  assert.match(pending, /No recovery copy yet/);
  const empty = render(screen, 'EmptyCollection', { children: 'No files remembered yet.' });
  assert.match(empty, /No files remembered yet/);
  for (const cue of [empty, recovery, render(screen, 'CopyIcon', {})]) {
    assert.match(cue, /<svg[^>]*aria-hidden="true"/);
  }
});
