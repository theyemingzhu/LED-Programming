import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkFirmwareStamp } from './check-firmware-stamp.mjs';
import { encodeFirmwareVersionStamp, parseFirmwareVersionStamp } from '../packages/installer-core/src/firmware-stamp.js';

const BUILD_ID = '64b1f5da6725d472d54e59cfa8352c8b0bf864d9';

// A synthetic app image: header, a 256-byte app description, then the stamp.
function image({ stamp = true, at = 288, stampFields = { firmwareVersion: '1.2.30', buildId: BUILD_ID, buildNumber: 2100 } } = {}) {
  const bytes = new Uint8Array(0x2000).fill(0x5a);
  bytes[0] = 0xe9;
  bytes.set([0x32, 0x54, 0xcd, 0xab], 32); // esp_app_desc_t magic
  if (stamp) bytes.set(encodeFirmwareVersionStamp(stampFields), at);
  return bytes;
}

test('finds the stamp right after the app description and returns exact fields', () => {
  assert.deepEqual({ ...checkFirmwareStamp(image(), { firmwareVersion: '1.2.30', buildId: BUILD_ID, buildNumber: 2100 }) },
    { firmwareVersion: '1.2.30', buildId: BUILD_ID, buildNumber: 2100 });
});

test('accepts a bench build stamp (dev, number 0)', () => {
  const dev = image({ stampFields: { firmwareVersion: '1.2.30', buildId: 'dev', buildNumber: 0 } });
  assert.equal(parseFirmwareVersionStamp(dev).buildId, 'dev');
});

test('fails when the stamp is removed on purpose', () => {
  assert.throws(() => checkFirmwareStamp(image({ stamp: false })), /No readable Lightweaver version stamp/);
});

test('fails when the stamp drifted beyond the first 4 KB', () => {
  assert.throws(() => checkFirmwareStamp(image({ at: 0x1800 })), /No readable/);
});

test('fails when the stamp disagrees with the release being built', () => {
  assert.throws(() => checkFirmwareStamp(image(), { firmwareVersion: '1.2.31' }), /does not match/);
  assert.throws(() => checkFirmwareStamp(image(), { buildNumber: 2101 }), /does not match/);
  assert.throws(() => checkFirmwareStamp(image(), { buildId: 'dev' }), /does not match/);
});

test('rejects a torn or inconsistent stamp', () => {
  const torn = image();
  torn[288 + 120] = 0; // end magic broken
  assert.equal(parseFirmwareVersionStamp(torn), null);
  const mismatch = image({ stampFields: { firmwareVersion: '1.2.30', buildId: BUILD_ID, buildNumber: 0 } });
  assert.equal(parseFirmwareVersionStamp(mismatch), null);
});

test('checks a factory image at the app offset through the command line', () => {
  const factory = new Uint8Array(0x10000 + 0x2000).fill(0xff);
  factory.set(image(), 0x10000);
  const dir = mkdtempSync(join(tmpdir(), 'lw-stamp-'));
  const path = join(dir, 'factory.bin');
  writeFileSync(path, factory);
  const script = new URL('./check-firmware-stamp.mjs', import.meta.url).pathname;
  const ok = spawnSync('node', [script, '--image', path, '--offset', '0x10000', '--firmware-version', '1.2.30',
    '--build-id', BUILD_ID, '--build-number', '2100'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const bad = spawnSync('node', [script, '--image', path, '--offset', '0'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
});
