// Pattern bank 2: the card's engine (src/LightweaverPatternBank.h, table
// generated from Studio) against the Studio source for the same pattern
// (lightweaver/src/lib/cardPatternBank2.js, run by patterns.js compile and
// evalPixel, which is what every Studio preview runs).
//
//   node pattern-bank-parity.mjs            run the test
//   node pattern-bank-parity.mjs --bench    also print host timing (not ESP32)
//
// Pass, per pattern: max abs channel difference <= 8 AND >= 99.9% of lights
// with every channel within 2 (the shape pack's rule).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const root = resolve(here, '..');
const studio = resolve(root, '../../lightweaver');
const load = path => import(pathToFileURL(resolve(studio, path)).href);
const { compile, evalPixel } = await load('src/lib/patterns.js');
const { BANK2_PATTERNS, PATTERN_BANK_VERSION, bank2PatternCode, bank2PreviewSettleSeconds } = await load('src/lib/cardPatternBank2.js');
const { SIGNATURE_BANK_VERSION } = await load('src/lib/signaturePatterns.js');
const { patternBankTableSource } = await load('scripts/generate-pattern-bank-table.mjs');

// The generated table is the one this Studio source gives.
assert.equal(readFileSync(resolve(root, 'src/LightweaverPatternBankTable.h'), 'utf8'), patternBankTableSource(),
  'LightweaverPatternBankTable.h is stale: run node lightweaver/scripts/generate-pattern-bank-table.mjs');

// Both places that report capabilities report this bank.
for (const file of ['src/main.cpp', 'src/LightweaverStorage.cpp']) {
  assert.match(readFileSync(resolve(root, file), 'utf8'), /doc\["capabilities"\]\["patternBank"\] = LW_PATTERN_BANK_CAPABILITY;/, file);
}
assert.match(readFileSync(resolve(root, 'src/LightweaverZoneSymmetry.h'), 'utf8'),
  new RegExp(`LW_PATTERN_BANK_CAPABILITY = ${SIGNATURE_BANK_VERSION};`));
assert.ok(SIGNATURE_BANK_VERSION > PATTERN_BANK_VERSION);

const MAX_DIFF = 8;
const WITHIN = 2;
const MIN_WITHIN_FRACTION = 0.999;
// Milliseconds of the card's clock: start, odd moments, an hour, a day, three
// weeks, and the last millisecond before the 32-bit clock wraps.
// A pattern with a layer that fades also runs through its fade (4, 15 and 29
// minutes) and past the end; the card is given the time since the look
// started that Studio's preview uses (it runs the fade again, see
// bank2PreviewSettleSeconds).
const TIMES = [0, 7300, 61017, 3600000, 86400123, 1814400777, 4294967295];
const FADE_TIMES = [240000, 900333, 1740000, 1800000, 2000000];
const COUNTS = [1, 30, 97, 300];

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-pattern-bank-'));
const binary = resolve(temp, 'pattern-bank-parity');
const run = (args, input) => execFileSync(binary, args, { input, maxBuffer: 1 << 28, encoding: 'utf8' });

try {
  execFileSync('c++', [
    '-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror',
    // LightweaverPatterns.cpp has a speed setting only the controller's compiler knows.
    '-Wno-unknown-pragmas',
    '-I', resolve(here, 'host-stubs'),
    '-I', resolve(root, 'src'),
    resolve(root, 'src/LightweaverPatterns.cpp'),
    resolve(root, 'src/LightweaverColorJourney.cpp'),
    resolve(root, 'src/LightweaverShapePatterns.cpp'),
    resolve(here, 'pattern-bank-parity.cpp'),
    '-o', binary,
  ], { stdio: 'inherit' });

  assert.deepEqual(run(['--ids']).trim().split(/\r?\n/), BANK2_PATTERNS.map(pattern => pattern.id), 'card ids match Studio ids, in order');
  process.stdout.write(run(['--render']));

  const rows = [];
  for (const pattern of BANK2_PATTERNS) {
    const { fn, error } = compile(bank2PatternCode(pattern.id));
    assert.equal(error, null, pattern.id);
    const cases = [];
    const settle = bank2PreviewSettleSeconds(pattern);
    const elapsed = ms => (settle > 0 ? Math.round(((ms / 1000) % settle) * 1000) : ms);
    for (const ms of [...TIMES, ...(settle > 0 ? FADE_TIMES : [])]) for (const count of COUNTS) cases.push({ ms, count });
    const out = run(['--cases'], `${cases.map(c => `${pattern.id} ${c.ms} ${elapsed(c.ms)} ${c.count}`).join('\n')}\n`).trim().split(/\r?\n/);
    assert.equal(out.length, cases.length);
    let samples = 0; let within = 0; let max = 0; let worst = '';
    cases.forEach((c, n) => {
      for (let i = 0; i < c.count; i++) {
        const js = evalPixel(fn, i, 0, 0, c.ms / 1000, 0, c.count, [], 0, 0, {}, 's', c.count > 1 ? i / (c.count - 1) : 0.5);
        let diff = 0;
        [js.r, js.g, js.b].forEach((value, ch) => {
          diff = Math.max(diff, Math.abs(parseInt(out[n].slice(i * 6 + ch * 2, i * 6 + ch * 2 + 2), 16) - value));
        });
        samples++;
        if (diff <= WITHIN) within++;
        if (diff > max) { max = diff; worst = `ms=${c.ms} count=${c.count} light=${i}`; }
      }
    });
    rows.push({ id: pattern.id, samples, max, fraction: within / samples, worst });
  }
  // Other colours (a zone's `palette`): the same stops on both sides, for every
  // kind of layer and for two, five and six stops.
  const PALETTES = [['#1c0703', '#ffd8a0'], ['#07130a', '#173d1e', '#3f6b2a', '#8a6a2c', '#d9b35c'],
    ['#2a0d0c', '#8a3a3a', '#d27a68', '#f0b48a', '#ffe3c8', '#04181a']];
  for (const [n, pattern] of BANK2_PATTERNS.entries()) {
    const stops = PALETTES[n % PALETTES.length];
    const { fn, error } = compile(bank2PatternCode(pattern.id, stops));
    assert.equal(error, null, pattern.id);
    const count = 97; const ms = 61017;
    const settle = bank2PreviewSettleSeconds(pattern);
    const elapsed = settle > 0 ? Math.round(((ms / 1000) % settle) * 1000) : ms;
    const out = run(['--cases'], `${pattern.id} ${ms} ${elapsed} ${count} ${stops.map(stop => stop.slice(1)).join('-')}\n`).trim();
    let max = 0;
    for (let i = 0; i < count; i++) {
      const js = evalPixel(fn, i, 0, 0, ms / 1000, 0, count, [], 0, 0, {}, 's', i / (count - 1));
      [js.r, js.g, js.b].forEach((value, ch) => { max = Math.max(max, Math.abs(parseInt(out.slice(i * 6 + ch * 2, i * 6 + ch * 2 + 2), 16) - value)); });
    }
    assert.ok(max <= WITHIN, `${pattern.id} recoloured differs by ${max}`);
  }
  console.log(`${BANK2_PATTERNS.length} recoloured bank patterns match Studio`);
  for (const file of ['src/main.cpp', 'src/LightweaverStorage.cpp']) {
    assert.match(readFileSync(resolve(root, file), 'utf8'), /doc\["capabilities"\]\["lookPalette"\] = LW_LOOK_PALETTE_VERSION;/, file);
  }

  console.log(`\n${'pattern'.padEnd(20)}${'lights'.padStart(8)}${'max diff'.padStart(10)}${'% within 2'.padStart(12)}  result`);
  let failed = 0;
  for (const row of rows) {
    const pass = row.max <= MAX_DIFF && row.fraction >= MIN_WITHIN_FRACTION;
    if (!pass) failed++;
    console.log(`${row.id.padEnd(20)}${String(row.samples).padStart(8)}${String(row.max).padStart(10)}${(row.fraction * 100).toFixed(3).padStart(12)}  ${pass ? 'pass' : `FAIL (${row.worst})`}`);
  }
  console.log(`\n${rows.length - failed} of ${rows.length} bank patterns match Studio (max diff <= ${MAX_DIFF}, >= ${MIN_WITHIN_FRACTION * 100}% within ${WITHIN})`);
  assert.equal(failed, 0, `${failed} pattern(s) outside tolerance`);
  if (process.argv.includes('--bench')) process.stdout.write(run(['--bench']));
  console.log('pattern bank parity tests passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
