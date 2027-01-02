import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const json = process.env.LW_HOST_ARDUINOJSON_SRC || resolve(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src');
const dir = mkdtempSync(join(tmpdir(), 'lightweaver-controller-http-'));
try {
  const binary = join(dir, 'controller-http');
  // Run the actual staging, append, quota and cleanup code against the same
  // in-memory files used by media upload tests. No flash or digest adapter.
  const repo = readFileSync(join(root, 'src/LightweaverProjectRepository.cpp'), 'utf8');
  const section = (from, to) => {
    const start = repo.indexOf(from);
    const end = repo.indexOf(to, start + 1);
    assert.ok(start >= 0 && end > start, from);
    return repo.slice(start, end);
  };
  writeFileSync(join(dir, 'project-staging.inc'), [
    section('constexpr const char* LW_PROJECT_DIR', 'LightweaverProjectRepository g_projectRepository'),
    section('bool LightweaverProjectRepository::validProjectId(', 'bool LightweaverProjectRepository::begin('),
    section('size_t LightweaverProjectRepository::usedBytes(', 'bool LightweaverProjectRepository::hashFile('),
    'void reportProjectResult(bool ok, const String& uri) {',
    section('if (ok && (uri == "/api/projects/begin"', 'response["ok"] = ok;'),
    '}',
  ].join('\n'));
  execFileSync('c++', ['-std=c++17', '-DARDUINO_ARCH_ESP32', '-DARDUINOJSON_ENABLE_ARDUINO_STRING=1', '-I', dir,
    '-DLW_MAX_PIXELS=65535', '-I', resolve(root, 'tests/media-upload-host'), '-I', resolve(root, 'tests/host-stubs'),
    '-I', resolve(root, 'src'), '-I', json, resolve(root, 'src/LightweaverController.cpp'),
    resolve(root, 'src/LightweaverOwnerCapability.cpp'), resolve(root, 'tests/controller-http.cpp'), '-o', binary],
    { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('controller HTTP ownership and status tests passed');
