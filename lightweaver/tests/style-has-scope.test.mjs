// A rule like `.box:has(.open) > *` names no class for what it changes. The browser then has
// to look at EVERY element of the page again each time anything is added or removed near a
// :has() box: on the Layout screen that was 20 ms for every chip, tooltip or swatch that
// appeared. Name the elements such a rule changes, or mark the box with a class or attribute.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

// Cut at `isCut` characters that sit outside brackets.
function cut(text, isCut) {
  const parts = [];
  let depth = 0;
  let part = '';
  for (const char of text) {
    if (char === '(' || char === '[') depth += 1;
    if (char === ')' || char === ']') depth -= 1;
    if (depth === 0 && isCut(char)) { if (part) parts.push(part); part = ''; } else part += char;
  }
  if (part) parts.push(part);
  return parts;
}

// Everything in a selector that says what an element is, leaving out what it must not be.
const names = compound => compound.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '').replace(/:has\((?:[^()]|\([^()]*\))*\)/g, '');

export function namelessAfterHas(selector) {
  return cut(selector, char => char === ',').filter(single => {
    const compounds = cut(single.trim(), char => /[\s>+~]/.test(char));
    const from = compounds.findIndex(compound => compound.includes(':has('));
    return from >= 0 && compounds.slice(from + 1).some(compound => !/[.#[]|^[a-z]|\([a-z]/i.test(names(compound))
      // Nearly every element has a data-testid, so asking for one looks at them all just the same.
      || compound.includes('[data-testid'));
  });
}

test('no :has() rule changes elements it does not name', () => {
  const found = [];
  for (const file of fs.readdirSync(SRC, { recursive: true }).map(String).filter(name => name.endsWith('.css'))) {
    postcss.parse(fs.readFileSync(path.join(SRC, file), 'utf8')).walkRules(rule => {
      for (const selector of namelessAfterHas(rule.selector)) found.push(`${file}:${rule.source.start.line} ${selector.trim()}`);
    });
  }
  assert.deepEqual(found, []);
});

test('the check sees the rules it is for', () => {
  assert.equal(namelessAfterHas('.a:has(.b) > *').length, 1);
  assert.equal(namelessAfterHas('.a:has(> .b[c]) > :not(.b), .d').length, 1);
  assert.equal(namelessAfterHas('.a:has(.b) [data-testid="c"]').length, 1);
  assert.equal(namelessAfterHas('.a:has(.b) .c, .a:has(.b) > :is(.c, h2), .a:has(.b) > span, .a:has(.b), .d > *').length, 0);
});
