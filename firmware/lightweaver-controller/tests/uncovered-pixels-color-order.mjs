import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const src = (name) => readFileSync(resolve(import.meta.dirname, '../src', name), 'utf8');

// The strict save validator must call the exact-name check, and refuse (not
// normalise) so the owner hears about it, matching how led type is handled.
const storage = src('LightweaverStorage.cpp');
const validator = storage.slice(storage.indexOf('bool validateRuntimeConfigJsonStrict'));
assert.match(validator, /isKnownLedColorOrderName\(colorOrderValue\.as<const char\*>\(\)\)/,
  'strict config validation must reject unknown colour orders');
assert.match(validator, /led color order must be RGB, GRB, BRG, BGR, RBG or GBR/);
assert.ok(validator.indexOf('led color order must be') < validator.indexOf('config missing outputs'),
  'colour order is checked before the outputs');

const tempDir = mkdtempSync(join(tmpdir(), 'lightweaver-uncovered-'));
try {
  const binary = join(tempDir, 'test');
  execFileSync('c++', ['-std=c++11', '-Wall', '-Wextra', '-Werror',
    resolve(import.meta.dirname, 'uncovered-pixels-color-order.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
console.log('uncovered-pixels-color-order tests passed');
