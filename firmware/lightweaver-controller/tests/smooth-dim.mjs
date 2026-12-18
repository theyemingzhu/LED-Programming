import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'lightweaver-smooth-dim-'));
try {
  const bin = join(dir, 'smooth-dim');
  execFileSync('c++', ['-std=c++17', resolve(import.meta.dirname, 'smooth-dim.cpp'), '-o', bin], { stdio: 'inherit' });
  const out = execFileSync(bin, { encoding: 'utf8' });
  assert.match(out, /smooth-dim ok/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const main = readFileSync(resolve(import.meta.dirname, '../src/main.cpp'), 'utf8');
const storage = readFileSync(resolve(import.meta.dirname, '../src/LightweaverStorage.cpp'), 'utf8');
for (const src of [main, storage]) {
  assert.match(src, /doc\["capabilities"\]\["smoothDim"\] = LW_SMOOTH_DIM_VERSION;/);
}
assert.match(main, /smoothDimSplit\(master16\)/);
assert.match(main, /computeBrightness16\(\)/);
console.log('smooth-dim contract ok');
