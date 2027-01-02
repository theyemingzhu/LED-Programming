// Pattern bank 4, the signature collection: the card's engine
// (src/LightweaverSignatureBank.h, table generated from Studio) against the
// Studio source for the same pattern (lightweaver/src/lib/signatureEngine.js,
// run by patterns.js compile and evalPixel, as every Studio preview does).
//
//   node signature-bank-parity.mjs            run the test
//   node signature-bank-parity.mjs --bench    also print host timing (not ESP32)
//
// Pass, per pattern: max abs channel difference <= 8 AND >= 99.9% of lights
// with every channel within 2 (the rule of pattern-bank-parity.mjs).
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
const { SIGNATURE_PATTERNS, signaturePatternCode } = await load('src/lib/signaturePatterns.js');
const { signatureBankTableSource } = await load('scripts/generate-signature-bank-table.mjs');

assert.equal(readFileSync(resolve(root, 'src/LightweaverSignatureBankTable.h'), 'utf8'), signatureBankTableSource(),
  'LightweaverSignatureBankTable.h is stale: run node lightweaver/scripts/generate-signature-bank-table.mjs');

// Milliseconds of the card's clock: start, odd moments, an hour, a day, three
// weeks, and the last millisecond before the 32-bit clock wraps.
const TIMES = [0, 7300, 61017, 3600000, 86400123, 1814400777, 4294967295];

// Pieces: a round one, a wide one, a tall one, one straight strip across, one
// up, and a card with no position table. x and y are as the table stores them.
const stored = value => Math.min(65534, Math.round(value * 65535)) / 65535;
function piece(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const range = Math.max(Math.max(...xs) - left, Math.max(...ys) - top, 0.001);
  const lights = points.map(([x, y], index) => ({ x: stored((x - left) / range), y: stored((y - top) / range), along: index / (points.length - 1), index }));
  return { placed: true, spanX: Math.max(...lights.map(l => l.x)), spanY: Math.max(...lights.map(l => l.y)), lights };
}
const grid = (across, down, w, h) => Array.from({ length: across * down }, (_, i) => [(i % across) / (across - 1) * w, Math.floor(i / across) / (down - 1) * h]);
const PIECES = [
  piece([0.2, 0.45, 0.7, 1].flatMap(r => Array.from({ length: Math.round(90 * r) }, (_, i) => [r * Math.cos(i / (90 * r) * 2 * Math.PI), r * Math.sin(i / (90 * r) * 2 * Math.PI)]))),
  piece(grid(26, 7, 3, 1)),
  piece(grid(7, 26, 1, 2.2)),
  piece(grid(60, 2, 1, 0)),
  piece(grid(2, 60, 0, 1)),
  { placed: false, spanX: 1, spanY: 1, lights: Array.from({ length: 97 }, (_, index) => ({ x: -1, y: -1, along: index / 96, index })) },
];

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-signature-bank-'));
const binary = resolve(temp, 'signature-bank-parity');
const run = (args, input) => execFileSync(binary, args, { input, maxBuffer: 1 << 28, encoding: 'utf8' });

function compare(pattern, cases, stops) {
  const { fn, error } = compile(signaturePatternCode(pattern.id, stops));
  assert.equal(error, null, pattern.id);
  const colours = stops ? ` ${stops.map(stop => stop.slice(1)).join('-')}` : '';
  const input = cases.map(({ ms, shape }) => [
    `${pattern.id} ${ms} ${shape.spanX} ${shape.spanY} ${shape.placed ? 1 : 0} ${shape.lights.length}${colours}`,
    ...shape.lights.map(l => `${l.x} ${l.y} ${l.along} ${l.index}`)].join('\n')).join('\n');
  const out = run(['--cases'], `${input}\n`).trim().split(/\r?\n/);
  assert.equal(out.length, cases.length);
  const row = { id: pattern.id, samples: 0, within: 0, max: 0, worst: '' };
  cases.forEach(({ ms, shape }, n) => {
    const params = shape.placed ? { pieceWidth: shape.spanX, pieceHeight: shape.spanY } : {};
    shape.lights.forEach((light, i) => {
      const js = evalPixel(fn, light.index, light.x, light.y, ms / 1000, 0, shape.lights.length, [], 0, 0, params, 's', light.along);
      let diff = 0;
      [js.r, js.g, js.b].forEach((value, ch) => {
        diff = Math.max(diff, Math.abs(parseInt(out[n].slice(i * 6 + ch * 2, i * 6 + ch * 2 + 2), 16) - value));
      });
      row.samples++;
      if (diff <= 2) row.within++;
      if (diff > row.max) { row.max = diff; row.worst = `ms=${ms} piece=${PIECES.indexOf(shape)} light=${i}`; }
    });
  });
  return row;
}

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
    resolve(here, 'signature-bank-parity.cpp'),
    '-o', binary,
  ], { stdio: 'inherit' });

  assert.deepEqual(run(['--ids']).trim().split(/\r?\n/), SIGNATURE_PATTERNS.map(pattern => pattern.id), 'card ids match Studio ids, in order');
  process.stdout.write(run(['--render']));

  const everything = TIMES.flatMap(ms => PIECES.map(shape => ({ ms, shape })));
  const passes = row => row.within / row.samples >= 0.999 && row.max <= 8;
  console.log(`\n${'pattern'.padEnd(20)}${'lights'.padStart(8)}${'% within 2'.padStart(12)}${'max'.padStart(6)}  result`);
  const failed = [];
  for (const pattern of SIGNATURE_PATTERNS) {
    const row = compare(pattern, everything);
    if (!passes(row)) failed.push(row.id);
    console.log(`${row.id.padEnd(20)}${String(row.samples).padStart(8)}${(row.within / row.samples * 100).toFixed(3).padStart(12)}${row.max.toFixed(0).padStart(6)}  ${passes(row) ? 'pass' : `FAIL (${row.worst})`}`);
  }
  assert.deepEqual(failed, [], 'outside tolerance');

  // Other colours (a zone's `palette`): two, five and six stops.
  const PALETTES = [['#1c0703', '#ffd8a0'], ['#07130a', '#173d1e', '#3f6b2a', '#8a6a2c', '#d9b35c'],
    ['#2a0d0c', '#8a3a3a', '#d27a68', '#f0b48a', '#ffe3c8', '#04181a']];
  SIGNATURE_PATTERNS.forEach((pattern, n) => {
    const row = compare(pattern, [{ ms: 61017, shape: PIECES[0] }, { ms: 3600000, shape: PIECES[1] }], PALETTES[n % PALETTES.length]);
    assert.ok(passes(row), `${pattern.id} recoloured differs (${row.worst}, ${row.max})`);
  });
  if (process.argv.includes('--bench')) process.stdout.write(run(['--bench']));
  console.log('signature bank parity tests passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
