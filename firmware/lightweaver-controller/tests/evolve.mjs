// Evolve (capability evolve): the maths runs on a host (evolve.cpp); the wiring
// into parse, readback, the active-zone bookkeeping and the render clock is
// pinned by source.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const root = resolve(here, '..');
const read = (name) => readFileSync(resolve(root, name), 'utf8');

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-evolve-'));
try {
  const binary = resolve(temp, 'evolve');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'), resolve(here, 'evolve.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const storage = read('src/LightweaverStorage.cpp');
assert.match(storage, /if \(zoneJson\["evolve"\] \| false\) look\.zoneEvolve \|= uint16_t\(1u << look\.zoneCount\);/, 'a look zone reads evolve');
assert.match(storage, /if \(zoneJson\["evolve"\] \| false\) config\.zoneEvolve \|= uint16_t\(1u << config\.zoneCount\);/, 'a project zone reads evolve');
assert.match(storage, /look\.zoneEvolve = 0;/);
assert.match(storage, /config\.zoneEvolve = 0;/);
assert.match(storage, /doc\["capabilities"\]\["evolve"\] = lightweaver::LW_EVOLVE_VERSION;/);

const main = read('src/main.cpp');
assert.match(main, /doc\["capabilities"\]\["evolve"\] = lightweaver::LW_EVOLVE_VERSION;/);
assert.match(main, /activeZoneEvolve = activeZoneSet == 0 \?/, 'a zone set has no evolve of its own');
assert.match(main, /clockSpeed \*= lightweaver::evolvePace\(slowNow\);[\s\S]*?advanceZoneAnimationClock\(zoneIndex, now, clockSpeed\)/,
  'the pace bends the speed before the clock advances, so motion stays continuous');
assert.match(main, /slowNow = onWall \? zoneAnimationClocks\[zoneIndex\]\.virtualMs : now;/,
  'real time, except when several pieces show one picture and share a clock');
assert.match(main, /if \(activeZoneSet == 0 && \(runtimeConfig\.zoneEvolve & \(1u << i\)\)\) obj\["evolve"\] = true;/, 'zones read back evolve');
assert.match(read('src/LightweaverWeb.cpp'), /if \(cfg\.looks\[i\]\.zoneEvolve & \(1u << zoneIndex\)\) z\["evolve"\] = true;/, 'looks read back evolve');

console.log('evolve contract: ok');
