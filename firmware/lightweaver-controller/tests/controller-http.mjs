import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const json = process.env.LW_HOST_ARDUINOJSON_SRC || resolve(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src');
const dir = mkdtempSync(join(tmpdir(), 'lightweaver-controller-http-'));
try {
  const binary = join(dir, 'controller-http');
  execFileSync('c++', ['-std=c++17', '-DARDUINO_ARCH_ESP32', '-DARDUINOJSON_ENABLE_ARDUINO_STRING=1',
    '-DLW_MAX_PIXELS=65535', '-I', resolve(root, 'tests/media-upload-host'), '-I', resolve(root, 'tests/host-stubs'),
    '-I', resolve(root, 'src'), '-I', json, resolve(root, 'src/LightweaverController.cpp'),
    resolve(root, 'src/LightweaverOwnerCapability.cpp'), resolve(root, 'tests/controller-http.cpp'), '-o', binary],
    { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('controller HTTP ownership and status tests passed');
