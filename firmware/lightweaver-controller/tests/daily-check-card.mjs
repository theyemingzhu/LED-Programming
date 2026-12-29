// Runs the card's own file, LightweaverDailyCheck.cpp, unmodified: the network
// task, the question and the answer as real JSON, staging, the switch and the
// way back, once as it ships and once with LW_SELF_INSTALL=1. The website is a
// function in daily-check-host/card.cpp; the card's headers are stand-ins there.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const host = resolve(import.meta.dirname, 'daily-check-host');
const json = resolve(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src');
if (!existsSync(json)) throw new Error('ArduinoJson is missing: run `pio pkg install -d firmware/lightweaver-controller` first');
const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-daily-check-card-'));
try {
  const records = resolve(temp, 'owner-records');
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-Wall', '-Wextra', '-I', resolve(root, 'src'), '-isystem', json,
    resolve(import.meta.dirname, 'owner-records.cpp'), '-o', records], { stdio: 'inherit' });
  execFileSync(records, [], { stdio: 'inherit' });
  for (const selfInstall of [0, 1]) {
    const binary = resolve(temp, `card-${selfInstall}`);
    execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-O1', '-g', '-fsanitize=address,undefined',
      '-Wall', '-Wextra', '-Wno-parentheses', '-Wno-comment', '-Wno-maybe-uninitialized',
      '-I', host, '-I', resolve(import.meta.dirname, 'media-upload-host'), '-I', resolve(import.meta.dirname, 'host-stubs'),
      '-I', resolve(root, 'src'), '-isystem', json, '-DARDUINOJSON_ENABLE_ARDUINO_STRING=1', '-DLW_MAX_PIXELS=65535',
      '-DARDUINO_ARCH_ESP32', `-DLW_SELF_INSTALL=${selfInstall}`, resolve(host, 'card.cpp'), '-o', binary], { stdio: 'inherit' });
    execFileSync(binary, [], { stdio: 'inherit', timeout: 120000 });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
