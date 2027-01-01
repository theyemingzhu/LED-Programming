// The card follows the day (docs/day-light.md): the sums on the card are the sums
// Studio draws the day with, and the card source uses them where it should.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { DAY_PARTS, dayFits, dayLightAt, emberPixel, eveningAt, offsetAt } from '../../../lightweaver/src/lib/dayLight.js';

const root = resolve(import.meta.dirname, '..');
const read = name => readFileSync(resolve(root, 'src', name), 'utf8');
const LEVELS = ['off', 'ember', 'soft', 'bright'];

// A repeatable run of numbers, so a failure can be run again.
let seed = 20261225;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const whole = (low, high) => low + Math.floor(random() * (high - low + 1));

const lines = []; const checks = [];
const ask = (line, check) => { lines.push(line); checks.push(check); };
for (let i = 0; i < 6000; i += 1) {
  const at = i % 3 ? [whole(300, 600), whole(900, 1200), whole(1290, 1439)] : [whole(0, 1439), whole(0, 1439), whole(0, 1439)];
  const level = at.map(() => whole(0, 3));
  const [lat, lon, offset] = [whole(-90, 90), whole(-180, 180), whole(-48, 56) * 15];
  const epoch = whole(1767225600, 1767225600 + 20 * 366 * 86400);
  const sun = random() < 0.7;
  const minutes = whole(0, 14399) / 10;
  const day = { on: true, place: { lat, lon } };
  DAY_PARTS.forEach((part, k) => { day[part] = { at: at[k], level: LEVELS[level[k]] }; });
  day.evening.sun = sun;
  const fits = dayFits(day);
  ask(`light ${at[0]} ${level[0]} ${at[1]} ${level[1]} ${at[2]} ${level[2]} ${sun ? 1 : 0} ${lat} ${lon} ${epoch} ${offset} ${minutes}`, out => {
    assert.equal(out[0], fits ? 1 : 0, `fits: ${at}`);
    if (!fits) return;
    const evening = eveningAt(day, epoch, offset);
    const now = dayLightAt(day, minutes, evening);
    assert.deepEqual([out[1], out[2], out[5]], [evening, DAY_PARTS.indexOf(now.part), now.nextAt], JSON.stringify({ day, epoch, offset, minutes }));
    assert.ok(Math.abs(out[3] - now.level) < 1e-6 && Math.abs(out[4] - now.ember) < 1e-6);
  });
}
for (let i = 0; i < 4000; i += 1) {
  const color = [whole(0, 255), whole(0, 255), whole(0, 255)];
  const weight = i % 5 ? whole(0, 256) : 256;
  ask(`ember ${color.join(' ')} ${weight}`, out => {
    assert.deepEqual(out, emberPixel(color, weight / 256), `${color} at ${weight}`);
    assert.ok(out.reduce((a, b) => a + b) <= color.reduce((a, b) => a + b), 'ember never asks for more power');
  });
}
const twoDigits = value => String(value).padStart(2, '0');
for (let i = 0; i < 2000; i += 1) {
  const epoch = i ? whole(1767225600, 4102444799) : Date.UTC(2028, 1, 29, 23, 59, 59) / 1000;
  ask(`chip ${epoch}`, (out, raw) => {
    const at = new Date(epoch * 1000);
    assert.equal(raw, [epoch, ...[at.getUTCSeconds(), at.getUTCMinutes(), at.getUTCHours(), at.getUTCDay() + 1, at.getUTCDate(), at.getUTCMonth() + 1, at.getUTCFullYear() % 100].map(twoDigits)].join(' '));
  });
}
const offsets = [[0, -360], [1773561600, -300], [1793606400, -360]];
for (const epoch of [1770000000, 1773561599, 1773561600, 1793606399, 1793606400, 1900000000]) {
  ask(`offset ${epoch} 3 ${offsets.flat().join(' ')}`, out => assert.deepEqual(out, [1, offsetAt(offsets, epoch)]));
}
ask('offset 1770000000 2 5 60 5 0', out => assert.equal(out[0], 0, 'out of order is refused'));

const temp = mkdtempSync(join(os.tmpdir(), 'lightweaver-day-'));
try {
  const binary = join(temp, 'day');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'), resolve(root, 'tests/day-light.cpp'), '-o', binary], { stdio: 'inherit' });
  const answers = execFileSync(binary, { input: `${lines.join('\n')}\n`, maxBuffer: 1 << 26 }).toString().trim().split(/\r?\n/);
  assert.equal(answers.length, checks.length);
  answers.forEach((raw, i) => checks[i](raw.split(' ').map(Number), raw));
  // The real LightweaverDay.cpp through nights, restarts, power cuts and a clock part.
  const life = join(temp, 'life');
  execFileSync('c++', ['-std=c++17', '-I', resolve(root, 'tests/day-host'), '-I', resolve(root, 'tests/host-stubs'), '-I', resolve(root, 'src'), resolve(root, 'tests/day-behavior.cpp'), '-o', life], { stdio: 'inherit' });
  execFileSync(life, { stdio: 'inherit' });
} finally { rmSync(temp, { recursive: true, force: true }); }

const main = read('main.cpp'); const web = read('LightweaverWeb.cpp'); const day = read('LightweaverDay.cpp');
// Only the card's own looks follow the day; streamed light is shown as it is sent.
assert.match(read('LightweaverOutputPolicy.h'), /if \(source == OUTPUT_LOCAL\) \{[\s\S]*?input\.dayLevel\);\s*\}/);
assert.match(main, /emberWeight = sourceClass == OUTPUT_LOCAL \? lightweaverDayEmberWeight\(\) : 0;/);
assert.match(main, /input\.dayLevel = recoveryBypass \? 1\.0f : lightweaverDayLevel\(\);/);
// Started on the normal-play branch only: the blank-card beacon and safe discovery drive every pin.
assert.match(main, /lightweaverMicBegin\(runtimeConfig\);[\s\S]{0,260}lightweaverDayBegin\(runtimeConfig\);\s*lightweaverDayTick\(millis\(\)\);/);
assert.equal(main.split('lightweaverDayBegin(').length - 1, 1);
// A hand on the piece wins until the next part of the day: a control, a button, the dial, Recover lights.
assert.match(web, /if \(controlChangesLook \|\| hasControlField\(doc, "lookTuning"\)\) lightweaverDayHold\(\);/);
assert.equal(main.split('lightweaverDayHold();').length - 1, 2);
// Its own key, written only when something changed, never by a project save.
assert.match(day, /if \(given == dayGiven && !memcmp\(&next, &store, sizeof next\)\) return true;/);
// The card asks nobody for the time.
for (const source of [main, web, day]) assert.doesNotMatch(source, /configTime|configTzTime|sntp_|NTPClient/);
// The clock part never takes a pin that is used, and an absent one hands them back.
assert.match(day, /if \(pinTaken\(config, LW_CLOCK_SDA_PIN\) \|\| pinTaken\(config, LW_CLOCK_SCL_PIN\)\) return;/);
assert.match(day, /if \(!chipFound\) \{\s*Wire\.end\(\);/);
for (const file of ['main.cpp', 'LightweaverStorage.cpp']) assert.match(read(file), /lightweaverDayReport\(doc\);/, file);
assert.match(web, /doc\["expectedCardId"\]\.as<String>\(\) != runtimeCardId\(\)\) \{\s*server\.send\(409, "application\/json", "\{\\"ok\\":false,\\"error\\":\\"another card\\"\}"\);/);
console.log(`day-light: ${checks.length} cases match Studio`);
