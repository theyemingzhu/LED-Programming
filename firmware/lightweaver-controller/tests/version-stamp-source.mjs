import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = resolve(import.meta.dirname, '../src');
const cpp = readFileSync(resolve(src, 'LightweaverVersionStamp.cpp'), 'utf8');
const header = readFileSync(resolve(src, 'LightweaverVersionStamp.h'), 'utf8');
const main = readFileSync(resolve(src, 'main.cpp'), 'utf8');
const workflow = readFileSync(resolve(import.meta.dirname, '../../../.github/workflows/build-firmware.yml'), 'utf8');

assert.match(cpp, /__attribute__\(\(used, section\("\.rodata_custom_desc"\)\)\)/, 'stamp must be kept and placed after the app description');
assert.match(cpp, /LW_FIRMWARE_VERSION,\s*\n\s*LW_BUILD_ID,/, 'stamp carries the injected version and build id');
assert.match(cpp, /\{'L', 'W', 'S', 'T', 'A', 'M', 'P', '1'\}/);
assert.match(cpp, /\{'L', 'W', 'E', 'N', 'D', '0', '0', '1'\}/);
assert.match(header, /char version\[24\];[\s\S]*char buildId\[48\];[\s\S]*uint32_t buildNumber;[\s\S]*uint8_t reserved\[36\];/);
assert.match(header, /static_assert\(sizeof\(LwVersionStamp\) == 128/);
assert.match(main, /void setup\(\) \{[\s\S]{0,400}lwVersionStamp\.magic/, 'setup must read the stamp, or the linker drops its unreferenced section');
assert.doesNotMatch(cpp, /constexpr/, 'toolchain rejects multi-statement constexpr; the stamp is plain data');
assert.match(workflow, /node scripts\/check-firmware-stamp\.mjs[\s\S]*--offset 0x10000/, 'release must fail when the image has no readable stamp');
console.log('version-stamp-source tests passed');
