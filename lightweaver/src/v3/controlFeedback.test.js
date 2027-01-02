import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const styles = readFileSync(new URL('./v3-styles.css', import.meta.url), 'utf8');
const feedback = styles.split('/* Studio control feedback')[1]?.split('/* End control feedback */')[0] || '';

test('Controls press without changing hit boxes or repainting the live state', () => {
  assert.match(feedback, /:active:not\(:disabled, \[aria-disabled="true"\]\)/);
  assert.match(feedback, /:focus-visible\s*\{[^}]*var\(--focus-ring\)/);
  assert.match(feedback, /\.ct-device:focus-within/);
  assert.match(feedback, /@media \(hover: hover\)/);
  assert.doesNotMatch(feedback, /\b(?:transform|scale|translate|width|height|padding|margin|transition:\s*all)\s*:/);
  assert.doesNotMatch(feedback, /var\(--live\)/);
});

test('Only a verified save gets the confirmation, with no motion required', () => {
  assert.match(feedback, /\.set-status\.is-ok\s*\{[^}]*var\(--ok\)/);
  assert.match(feedback, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.set .set-status\.is-ok\s*\{[^}]*animation:.*var\(--dur-out\)/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{[^}]*--dur-in: 0ms;[^}]*--dur-out: 0ms;/);
  assert.match(feedback, /var\(--dur-in\)/);
  assert.doesNotMatch(feedback, /\d+m?s\b|infinite/);
});

test('The timeline label fades without resizing the star or intercepting pattern picks', () => {
  const star = styles.slice(styles.indexOf('.pmcard-wrap > .pmcard-pl {'), styles.indexOf('App shell — single continuous grid'));
  const page = readFileSync(new URL('./patterns-page.css', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /\.pmcard-pl-lab\s*\{[^}]*display:\s*none/);
  assert.doesNotMatch(star, /\.pm-studio[^{}]*\.pmcard-pl-lab/);
  assert.match(star, /max-width: calc\(var\(--pl-tile-min-w\) - var\(--space-1\)\)/);
  assert.ok(star.includes('.pmcard-pl-pill'));
  assert.doesNotMatch(star, /transition[^;]*\b(?:width|max-width|all)\b/);
  assert.match(star, /\.pmcard-pl-lab\s*\{[^}]*position: absolute;[^}]*pointer-events: none;/);
  assert.match(star, /\.pmcard-wrap:hover[^{}]*\.pmcard-pl:focus-visible[^{}]*\.pmcard-pl-lab\s*\{[^}]*opacity: 1/);
  assert.match(star, /prefers-reduced-motion: reduce[^}]*\.pmcard-pl-lab[^}]*transition: none/);
});
