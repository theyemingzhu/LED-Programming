// Sound that moves across the piece: the card's arithmetic against Studio's
// (lib/soundMotion.js), through the shared golden numbers and live.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';
import { motionPlaces } from '../../../lightweaver/src/lib/soundMotion.js';
import { createFlashGuard } from '../../../lightweaver/src/lib/flashGuard.js';

const here = import.meta.dirname;
const root = resolve(here, '..');
const studio = resolve(root, '../../lightweaver/src/lib');
const golden = JSON.parse(readFileSync(resolve(studio, 'soundMotion.golden.json'), 'utf8'));

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-sound-motion-'));
try {
  const binary = resolve(temp, 'sound-motion');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'),
    resolve(root, 'src/LightweaverShapePatterns.cpp'), resolve(here, 'sound-motion.cpp'), '-o', binary],
  { stdio: 'inherit' });
  const run = lines => execFileSync(binary, { input: `${lines.join('\n')}\n` }).toString().trim().split('\n')
    .map(line => line.split(' ').map(Number));
  let checked = 0;

  // --- the golden song, light by light --------------------------------------
  const lines = [];
  const wants = [];
  golden.frames.forEach((frame, i) => {
    lines.push(`T ${i * golden.step} ${frame.levels.join(' ')} 1`);
    wants.push(null);
    frame.out?.forEach((spots, style) => spots.forEach((want, at) => {
      const spot = golden.spots[at];
      lines.push(`A ${style + 1} ${spot.u} ${spot.v} ${spot.a} ${spot.index}`);
      wants.push({ want, name: `frame ${i}, movement ${style + 1}, light ${at}` });
    }));
  });
  run(lines).forEach((got, i) => {
    if (!wants[i]) return;
    const { want, name } = wants[i];
    [0.004, 1, 0.004, 0.004].forEach((slack, part) => {
      assert.ok(Math.abs(got[part] - want[part]) <= slack, `${name}: ${got} against ${want}`);
    });
    checked++;
  });

  // --- where the lights sit -------------------------------------------------
  const pieces = [
    Array.from({ length: 40 }, (_, i) => ({ x: 0.5 + 0.5 * Math.cos(i * 0.7) * (i / 40), y: 0.4 + 0.4 * Math.sin(i * 0.7) * (i / 40) })),
    Array.from({ length: 12 }, (_, i) => ({ x: i / 11, y: 0.02 * (i % 2) })), // a flat line
  ];
  for (const piece of pieces) {
    const got = run([`P ${piece.length} ${piece.map(({ x, y }) => `${x} ${y}`).join(' ')}`])[0];
    motionPlaces([{ pixels: piece }])[0].forEach((want, i) => {
      const turn = Math.abs(got[i * 3 + 2] - want.a);
      assert.ok(Math.abs(got[i * 3] - want.u) < 1e-3 && Math.abs(got[i * 3 + 1] - want.v) < 1e-3
        && (Math.min(turn, 1 - turn) < 1e-3 || want.u < 1e-3), `light ${i}: ${got.slice(i * 3, i * 3 + 3)} against ${JSON.stringify(want)}`);
      checked++;
    });
  }
  assert.deepEqual(run(['P 2 -1 -1 -1 -1'])[0], [1, 0, 0, 1, 1, 1], 'no light has a place: one line');
  motionPlaces([{ pixels: Array(5).fill({}) }])[0].forEach((want, i) => {
    assert.deepEqual(run([`L ${i} 5`])[0], [want.u, want.v, want.a]);
    checked++;
  });

  // --- the flash guard ------------------------------------------------------
  let seed = 7;
  const goals = Array.from({ length: 600 }, () => { seed = (seed * 16807) % 2147483647; return Number((seed / 2147483647).toFixed(4)); });
  const guard = createFlashGuard();
  run(goals.map((goal, i) => `G ${i * 20} ${goal}`)).forEach(([got], i) => {
    assert.ok(Math.abs(got - guard.step(goals[i], i * 20)) < 1e-4, `guard at ${i * 20} ms`);
  });
  checked += goals.length;
  console.log(`sound-motion host cases: ${checked} passed`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const code = readFileSync(resolve(root, 'src/LightweaverSoundMotion.h'), 'utf8').replace(/\/\/[^\n]*/g, '');
assert.doesNotMatch(code, /speed|patternClock/i, 'sound never touches a pattern clock');
