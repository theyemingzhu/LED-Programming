import assert from 'node:assert/strict';
import fs from 'node:fs';

import { CARD_HARDWARE_CAPABILITIES } from '../src/lib/cardRuntimeContract.js';
import { CARD_LARGE_TABLE_LIMITS } from '../src/lib/cardHardwareContract.js';

const types = fs.readFileSync('../firmware/lightweaver-controller/src/LightweaverTypes.h', 'utf8');
const hardware = fs.readFileSync('../firmware/lightweaver-controller/src/LightweaverHardwareContract.h', 'utf8');
const main = fs.readFileSync('../firmware/lightweaver-controller/src/main.cpp', 'utf8');
const storage = fs.readFileSync('../firmware/lightweaver-controller/src/LightweaverStorage.cpp', 'utf8');
const platformio = fs.readFileSync('../firmware/lightweaver-controller/platformio.ini', 'utf8');

const integer = (source, pattern, label) => {
  const match = source.match(pattern);
  assert.ok(match, `missing firmware declaration for ${label}`);
  return Number(match[1]);
};

assert.equal(CARD_HARDWARE_CAPABILITIES.maxPixels, integer(types, /#define\s+LW_MAX_PIXELS\s+(\d+)/, 'LW_MAX_PIXELS'));
assert.equal(CARD_HARDWARE_CAPABILITIES.maxOutputs, integer(hardware, /LW_CARD_HARDWARE_MAX_OUTPUTS\s*=\s*(\d+)/, 'LW_CARD_HARDWARE_MAX_OUTPUTS'));
assert.equal(integer(hardware, /LW_CARD_HARDWARE_DEFAULT_OUTPUT_LIMIT\s*=\s*(\d+)/, 'LW_CARD_HARDWARE_DEFAULT_OUTPUT_LIMIT'), 4);
assert.match(platformio, /^default_envs = esp32-s3-n16r8$/m);
assert.match(platformio, /\[env:esp32-s3-n16r8-output-bench\][^\[]*-DLW_EXPERIMENTAL_MULTI_OUTPUT=1/);
for (const source of [main, storage]) {
  assert.match(source, /doc\["limits"\]\["outputs"\] = LW_MAX_OUTPUTS/);
  assert.match(source, /writeOutputTopologyCapabilities\(doc\["capabilities"\]\["outputTopology"\].to<JsonObject>\(\)\)/);
}
// Studio's default limits are the legacy ones (a card with no table evidence);
// the firmware's tables are the large-table ceiling a 1.5.0 card reports.
assert.equal(CARD_LARGE_TABLE_LIMITS.zones, integer(types, /LW_MAX_ZONES\s*=\s*(\d+)/, 'LW_MAX_ZONES'));
assert.equal(CARD_LARGE_TABLE_LIMITS.rangesPerZone, integer(types, /LW_MAX_RANGES_PER_ZONE\s*=\s*(\d+)/, 'LW_MAX_RANGES_PER_ZONE'));

// The header's #define is only the fallback; the card is actually built with
// the -D flag, and the firmware static_assert ties that to the contract. Pin
// the flag too, so a platformio.ini edit can't quietly build a different card
// than the contract everyone else reads.
assert.equal(
  CARD_HARDWARE_CAPABILITIES.maxPixels,
  integer(platformio, /-DLW_MAX_PIXELS=(\d+)/, 'the -DLW_MAX_PIXELS build flag'),
);
// 65535 is the uint16_t totalPixels / OutputConfig.start ceiling. Past it the
// bound stops being a validation number and becomes a silent wrap.
assert.ok(CARD_HARDWARE_CAPABILITIES.maxPixels <= 65535,
  'maxPixels must stay within the uint16_t pixel-index ceiling');

// addLedsForPin's switch IS the pin menu: FastLED takes DATA_PIN as a
// compile-time template parameter, so a contract pin with no case compiles to
// "unsupported pin" on the card while Studio happily offers it.
const pinFunction = main.match(/bool addLedsForPin[\s\S]*?switch \(pin\) \{([\s\S]*?)\n  \}/)?.[1] || '';
const firmwarePins = [...pinFunction.matchAll(/case\s+(\d+)\s*:/g)].map(match => Number(match[1]));
assert.deepEqual(CARD_HARDWARE_CAPABILITIES.supportedOutputPins, firmwarePins);

// GPIOs that must never reach the pin menu on an ESP32-S3 N16R8, and why.
// A strip on any of these does not fail loudly — it breaks booting, flashing,
// the microSD bus, or the serial log an owner reads during recovery.
const RESERVED_GPIOS = new Map([
  ...[0, 3, 45, 46].map(pin => [pin, 'strapping pin']),
  ...[10, 11, 12, 13].map(pin => [pin, 'microSD SPI bus (LW_SD_CS/MOSI/SCK/MISO)']),
  ...[19, 20].map(pin => [pin, 'native USB D-/D+']),
  ...[43, 44].map(pin => [pin, 'UART0 boot log']),
  ...Array.from({ length: 12 }, (_, i) => [26 + i, 'SPI flash + octal PSRAM bus']),
]);
for (const pin of CARD_HARDWARE_CAPABILITIES.supportedOutputPins) {
  assert.ok(!RESERVED_GPIOS.has(pin), `GPIO ${pin} is reserved: ${RESERVED_GPIOS.get(pin)}`);
}
assert.ok(
  CARD_HARDWARE_CAPABILITIES.supportedOutputPins.length >= CARD_HARDWARE_CAPABILITIES.maxOutputs,
  'the pin menu must cover every concurrent output the card can drive',
);

const outputs = CARD_HARDWARE_CAPABILITIES.supportedOutputPins.slice(4, 13)
  .map((pin, index) => ({ id: `o${index}`, pin, pixels: index === 0 ? 600 : 1 }));
assert.doesNotThrow(() => CARD_HARDWARE_CAPABILITIES.assertSupported({ outputs: outputs.slice(0, 8) }));
assert.throws(() => CARD_HARDWARE_CAPABILITIES.assertSupported({ outputs }), /at most 8 outputs/);
