// Execute the card's actual lease and frame handlers with an in-memory HTTP
// request, the real owner capability and the existing host RGB decoder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const src = file => readFileSync(join(root, 'src', file), 'utf8').replaceAll('\r\n', '\n');
const source = src('LightweaverHttpFrameStream.cpp');
const json = resolve(process.env.LW_ARDUINOJSON_SRC || join(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src'));
assert.ok(existsSync(join(json, 'ArduinoJson.h')), 'run after the pinned firmware dependency install');
const begin = source.indexOf('WebServer* g_streamServer =');
const end = source.indexOf('void handleStop()');
assert.ok(begin > 0 && end > begin);
const dir = mkdtempSync(join(tmpdir(), 'lw-lease-frame-'));
try {
  writeFileSync(join(dir, 'lease-frame.inc'), source.slice(begin, end));
  writeFileSync(join(dir, 'Arduino.h'), `#pragma once
#include <cstdint>
#include <string>
using String = std::string;
`);
  const exe = join(dir, process.platform === 'win32' ? 'lease-frame.exe' : 'lease-frame');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror',
    '-I' + json, '-I' + dir, '-I' + join(import.meta.dirname, 'host-stubs'),
    '-I' + join(root, 'src'), join(import.meta.dirname, 'stream-lease-frame.cpp'),
    join(root, 'src/LightweaverOwnerCapability.cpp'), '-o', exe], { stdio: 'inherit' });
  execFileSync(exe, [], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
for (const file of ['main.cpp', 'LightweaverStorage.cpp']) {
  const text = src(file);
  assert.match(text, /doc\["capabilities"\]\["physicalFrameOrder"\]\["version"\] = 1;/);
  assert.match(text, /doc\["capabilities"\]\["streamLeaseFrame"\]\["version"\] = 1;/);
  assert.match(text, /doc\["capabilities"\]\["streamLeaseFrame"\]\["maxRgbBase64Pixels"\] = LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS;/);
  assert.match(text, /doc\["capabilities"\]\["streamSolidFrame"\]\["version"\] = 1;/);
  assert.match(text, /doc\["capabilities"\]\["streamSolidFrame"\]\["maxPixels"\] = LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS;/);
}
console.log('stream-lease-frame tests passed');
