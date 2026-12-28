import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The Control portal and the notice stack are fixed in the same viewport.
// Check their actual stylesheet levels without opening a card connection.
function layer(file, selector) {
  const css = readFileSync(new URL(file, import.meta.url), 'utf8');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g);
  for (const [, name, body] of rules) {
    if (name.trim() === selector) return Number(body.match(/z-index:\s*(\d+)/)?.[1]);
  }
}

test('Control stays above floating notices and below project confirmation on desktop and phone', () => {
  const studio = '../v3/v3-styles.css';
  const notices = '../styles/lw-notice.css';
  const usual = layer(notices, '.lw-notice-layer');
  const whileOpen = layer(notices, 'body:has(> .ct-control-panel) .lw-notice-layer') ?? usual;
  const confirmation = layer(studio, '.project-replacement-backdrop');
  const desktop = layer(studio, '.card-summary');
  const phone = layer('../components/card/card-tabs.css', '.card-summary:is(.ct-menu, .ct-list)');
  for (const panel of [desktop, phone]) {
    assert.ok(whileOpen < panel, `notice layer ${whileOpen} intercepts Control at ${panel}`);
    assert.ok(panel < confirmation);
    assert.ok(usual > panel, 'ordinary notice priority is restored when Control closes');
  }
});
