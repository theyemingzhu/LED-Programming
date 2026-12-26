#!/usr/bin/env node
// Proves on the test card that a new version which starts badly is replaced by
// the old one, with nobody touching the card. Guide: docs/firmware-return.md.
//
//   node scripts/test-station/bad-start.mjs --port /dev/cu.usbmodem1101 --i-hold-the-test-card
//   ... --only crash,good          # some of the cases
//
// Puts each version in the slot the card is not using and chooses it exactly as
// the card's own updater does. The running version is never overwritten. The
// other slot and the boot choice are saved first and put back at the end.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  activeChoice, chipIsCard, chooseOtherSlot, OTADATA_BYTES, OTADATA_OFFSET, readEntry, SLOT_BYTES, SLOT_OFFSETS,
} from './bad-start-lib.mjs';
import { BENCH_CARD_ID, parseApproval } from './station-lib.mjs';

const arg = (name, fallback = '') => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
};
const port = arg('port');
const host = arg('host', process.env.LW_BENCH_HOST || '192.168.18.70');
const cardId = arg('card', process.env.LW_BENCH_CARD_ID || BENCH_CARD_ID);
const station = process.env.LW_STATION_DIR || join(homedir(), '.lightweaver-test-station');
const firmware = resolve(import.meta.dirname, '../../firmware/lightweaver-controller');

// `returns`: the old version has to be back. `state`: what the boot choice says
// about the new one afterwards.
const CASES = [
  { id: 'before', env: 'bad-start-before', returns: false, state: 'approved', says: 'crashes at once, without the fix (has to stay broken)', waitS: 45 },
  { id: 'crash', env: 'bad-start-crash', returns: true, state: 'stopped', says: 'crashes at once', waitS: 90 },
  { id: 'hang', env: 'bad-start-hang', returns: true, state: 'stopped', says: 'hangs at once', waitS: 120 },
  { id: 'check', env: 'bad-start-check', returns: true, state: 'sent-back', says: 'fails its own check', waitS: 90 },
  { id: 'later', env: 'bad-start-later', returns: true, state: 'sent-back', says: 'crashes 20 seconds after every start', waitS: 240 },
  { id: 'good', env: 'esp32-s3-n16r8', returns: false, state: 'approved', says: 'a good version (has to stay)', waitS: 90 },
];
const only = arg('only').split(',').filter(Boolean);
const cases = CASES.filter(item => !only.length || only.includes(item.id));

if (!port || !process.argv.includes('--i-hold-the-test-card') || !cases.length) {
  console.error('Needs --port <usb port> and --i-hold-the-test-card. Cases: ' + CASES.map(item => item.id).join(', '));
  process.exit(2);
}
const approval = parseApproval(readFileSync(join(station, 'approval.json'), 'utf8'));
if (!JSON.stringify(approval).includes(cardId)) {
  console.error(`${cardId} is not named in approval.json.`);
  process.exit(2);
}

const packages = join(homedir(), '.platformio');
const python = existsSync(join(packages, 'penv/bin/python')) ? join(packages, 'penv/bin/python') : 'python3';
const esptool = (...args) => execFileSync(python, [join(packages, 'packages/tool-esptoolpy/esptool.py'),
  '--chip', 'esp32s3', '--port', port, '--baud', '921600', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const pio = process.env.PIO || (existsSync(join(packages, 'penv/bin/pio')) ? join(packages, 'penv/bin/pio') : 'pio');
const hex = value => `0x${value.toString(16)}`;

const folder = join(station, 'bad-start', new Date().toISOString().replace(/[:.]/g, '-'));
mkdirSync(folder, { recursive: true });
const file = name => join(folder, name);

async function read(path) {
  const response = await fetch(`http://${host}${path}`, { signal: AbortSignal.timeout(5000) });
  return response.json();
}
async function identity() {
  const info = await read('/api/firmware-info');
  const status = await read('/api/status');
  const crash = await read('/api/crash-log');
  if ((info.cardId || status.cardId) !== cardId) throw new Error(`another card answers at ${host}`);
  return {
    build: `${info.buildId}/${info.buildNumber}`, bootCount: crash.bootCount ?? null,
    project: [status.projectId, status.projectRevision, status.projectFingerprint].join(' / '),
    brightness: status.brightness,
  };
}
// Waits for the wanted build. A card that is still restarting does not answer.
async function waitFor(wanted, seconds) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    try {
      const now = await identity();
      if (wanted(now)) return now;
    } catch { /* restarting */ }
    await delay(2000);
  }
  return null;
}
function readBootChoice(name) {
  esptool('read_flash', hex(OTADATA_OFFSET), hex(OTADATA_BYTES), file(name));
  return readFileSync(file(name));
}
function writeBootChoice(bytes, name, ...more) {
  writeFileSync(file(name), bytes);
  esptool('write_flash', '--flash_mode', 'keep', '--flash_freq', 'keep', '--flash_size', 'keep', hex(OTADATA_OFFSET), file(name), ...more);
}

if (!chipIsCard(esptool('read_mac'), cardId)) {
  console.error(`The chip on ${port} is not ${cardId}. Nothing was written.`);
  process.exit(2);
}
const before = await waitFor(() => true, 60);
if (!before) { console.error(`No answer from ${cardId} at ${host}. Nothing was written.`); process.exit(2); }

const images = new Map();
for (const item of cases) {
  execFileSync(pio, ['run', '-d', firmware, '-e', item.env], { stdio: ['ignore', 'ignore', 'inherit'] });
  images.set(item.id, file(`${item.id}.bin`));
  writeFileSync(images.get(item.id), readFileSync(join(firmware, '.pio/build', item.env, 'firmware.bin')));
}

const savedChoice = readBootChoice('boot-choice-before.bin');
const other = 1 - activeChoice(savedChoice).slot;
esptool('read_flash', hex(SLOT_OFFSETS[other]), hex(SLOT_BYTES), file('other-slot-before.bin'));
console.log(`Card ${cardId} runs ${before.build} from slot ${1 - other}. Saved to ${folder}`);

const results = [];
try {
  for (const item of cases) {
    const chosen = chooseOtherSlot(savedChoice);
    const started = await waitFor(now => now.build === before.build, 60);
    const at = Date.now();
    writeBootChoice(chosen.otadata, `boot-choice-${item.id}.bin`, hex(SLOT_OFFSETS[chosen.slot]), images.get(item.id));
    let now = null;
    if (item.returns) {
      // Back means: the old build answers, and at least one start went to the new one.
      now = await waitFor(value => value.build === before.build && value.bootCount >= started.bootCount + 2, item.waitS);
    } else if (item.id === 'good') {
      now = await waitFor(value => value.build !== before.build, item.waitS);
    } else {
      await delay(item.waitS * 1000);
    }
    const seconds = Math.round((Date.now() - at) / 1000);
    const state = readEntry(readBootChoice(`boot-choice-after-${item.id}.bin`), chosen.entry).state;
    const same = !now || (now.project === before.project && now.brightness === before.brightness);
    const pass = state === item.state && same && (item.id === 'before' || Boolean(now));
    results.push({ case: item.id, says: item.says, pass, state, seconds, now });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${item.id}: ${item.says}. The boot choice says ${state} (wanted ${item.state}) after ${seconds} s.`);
    writeBootChoice(savedChoice, `boot-choice-back-${item.id}.bin`);
  }
} finally {
  writeBootChoice(savedChoice, 'boot-choice-restored.bin', hex(SLOT_OFFSETS[other]), file('other-slot-before.bin'));
}
const after = await waitFor(now => now.build === before.build, 90);
const restored = Boolean(after) && after.project === before.project && after.brightness === before.brightness;
console.log(restored ? 'The card is as it was: same version, project and brightness.' : 'THE CARD IS NOT AS IT WAS. Look at it before letting it go.');
writeFileSync(file('report.json'), JSON.stringify({ cardId, before, results, after, restored }, null, 2));
process.exit(restored && results.every(result => result.pass) ? 0 : 1);
