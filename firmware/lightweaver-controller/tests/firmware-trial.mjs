import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = name => readFileSync(resolve(root, name), 'utf8');
const temp = mkdtempSync(join(tmpdir(), 'lw-firmware-trial-'));
try {
  const binary = join(temp, 'firmware-trial');
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror',
    resolve(import.meta.dirname, 'firmware-trial.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const main = read('src/main.cpp');
const update = read('src/LightweaverFirmwareUpdate.cpp');
assert.match(main, /lightweaverCrashRecorderBoot\(\);[\s\S]{0,200}beginLightweaverFirmwareTrial\(/,
  'the trial reads the last start-up only after the crash recorder has stored it');
assert.ok(update.indexOf('armLightweaverFirmwareTrial(') < update.indexOf('esp_ota_set_boot_partition('),
  'the trial is on record before the new version is chosen');
assert.match(main, /#if LW_BENCH_BAD_START && defined\(LW_BUILD_NUMBER\) && LW_BUILD_NUMBER > 0\s*#error/,
  'a numbered build can never be one that starts badly on purpose');
const release = read('platformio.ini').split('[env:esp32-s3-n16r8]')[1].split('[env:')[0];
assert.doesNotMatch(release, /BAD_START/);
console.log('firmware trial tests passed');
