#!/usr/bin/env node
// Release-time guard: a compiled Lightweaver image must carry a readable version
// stamp near its start. This is what keeps USB version identification from
// quietly rotting again (it was unreadable from 1.1.4 to 1.1.28 unnoticed).
//
//   node scripts/check-firmware-stamp.mjs --image <file> [--offset 0x10000]
//        [--firmware-version X.Y.Z] [--build-id <40 hex>] [--build-number N]
//
// A factory image is checked at offset 0x10000 (where app0 starts); a bare app
// image at offset 0. With expectation flags the stamp must match them exactly.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STAMP_WINDOW_BYTES, parseFirmwareVersionStamp } from '../packages/installer-core/src/firmware-stamp.js';

export function checkFirmwareStamp(image, { offset = 0, firmwareVersion, buildId, buildNumber } = {}) {
  const stamp = parseFirmwareVersionStamp(image.subarray(offset, offset + STAMP_WINDOW_BYTES));
  if (!stamp) {
    throw new Error(`No readable Lightweaver version stamp in the first ${STAMP_WINDOW_BYTES} bytes at offset ${offset}.`);
  }
  if (firmwareVersion !== undefined && stamp.firmwareVersion !== firmwareVersion) {
    throw new Error(`Stamp version ${stamp.firmwareVersion} does not match ${firmwareVersion}.`);
  }
  if (buildId !== undefined && stamp.buildId !== buildId) {
    throw new Error(`Stamp build id ${stamp.buildId} does not match ${buildId}.`);
  }
  if (buildNumber !== undefined && stamp.buildNumber !== Number(buildNumber)) {
    throw new Error(`Stamp build number ${stamp.buildNumber} does not match ${buildNumber}.`);
  }
  return stamp;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Map();
  const argv = process.argv.slice(2);
  for (let index = 0; index < argv.length; index += 2) args.set(argv[index].replace(/^--/, ''), argv[index + 1]);
  const imagePath = args.get('image');
  if (!imagePath) {
    console.error('Missing --image');
    process.exit(2);
  }
  try {
    const stamp = checkFirmwareStamp(readFileSync(resolve(imagePath)), {
      offset: args.has('offset') ? Number(args.get('offset')) : 0,
      firmwareVersion: args.get('firmware-version'),
      buildId: args.get('build-id'),
      buildNumber: args.get('build-number'),
    });
    console.log(`Version stamp ok: ${stamp.firmwareVersion} build ${stamp.buildNumber} (${stamp.buildId.slice(0, 12)})`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
