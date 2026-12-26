// The daily check, without the card: when it asks, what it takes, and what a
// pulled plug, a lying website or a person in the room do to it.
// daily-check.cpp runs whole nights; the assertions below pin what no host run
// can see: that the network never leaves its own task, that the connection is
// always checked, and that both ways in share one verification.
// tests/daily-check-card.mjs runs the card's own file around it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = name => readFileSync(resolve(root, name), 'utf8');
const code = source => source.replace(/^\s*\/\/[^\n]*$/gm, '').replace(/\s\/\/ [^\n]*$/gm, '');
const temp = mkdtempSync(join(tmpdir(), 'lw-daily-check-'));
try {
  const binary = join(temp, 'daily-check');
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-O1', '-Wall', '-Wextra', '-Werror',
    '-I', resolve(root, 'src'), resolve(import.meta.dirname, 'daily-check.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

// --- The roots in the image are the ones in certs/, in the order the lookup needs
execFileSync(process.execPath, [resolve(root, 'scripts/generate-root-bundle.mjs'), '--check'], { stdio: 'inherit' });
const bytes = Uint8Array.from(read('src/LightweaverRootBundle.h').match(/LW_ROOT_BUNDLE\[\] = \{([^}]*)\}/)[1]
  .split(',').filter(part => part.trim()).map(Number));
const at16 = at => (bytes[at] << 8) | bytes[at + 1];
let at = 2, previous = null;
const count = at16(0);
for (let index = 0; index < count; index++) {
  const name = Buffer.from(bytes.subarray(at + 4, at + 4 + at16(at)));
  assert.ok(!previous || Buffer.compare(previous, name) < 0, 'subjects are sorted: the card searches by halves');
  previous = name;
  at += 4 + at16(at) + at16(at + 2);
}
assert.equal(at, bytes.length, 'nothing is left over');
const roots = read('certs/public-roots.pem').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)
  .map(pem => new X509Certificate(pem));
assert.equal(roots.length, count);
// Who signs the website today, and who can tomorrow (Cloudflare's list).
for (const wanted of [/GTS Root R4/, /GTS Root R1/, /GlobalSign Root CA/, /ISRG Root X1/, /ISRG Root X2/, /SSL\.com/, /AAA Certificate Services/, /DigiCert Global Root G2/]) {
  assert.ok(roots.some(cert => wanted.test(cert.subject)), `${wanted} is among the roots`);
}
assert.ok(roots.every(cert => cert.ca), 'only certificate authorities');

// --- The network
const card = code(read('src/LightweaverDailyCheck.cpp'));
const between = (source, start, end) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing ${start}`);
  return source.slice(from, source.indexOf(end, from + start.length));
};
assert.match(read('src/LightweaverDailyCheckPolicy.h'), /kDailyCheckHost = "led\.mandalacodes\.com"/);
const talk = between(card, 'const char* talk(', '\n}\n');
assert.ok(talk.indexOf('setCACertBundle(LW_ROOT_BUNDLE)') > 0 &&
  talk.indexOf('setCACertBundle(LW_ROOT_BUNDLE)') < talk.indexOf('client.connect(kDailyCheckHost, 443)'),
  'the roots are set before the one connection, to the one host');
assert.equal((card.match(/\.connect\(/g) || []).length, 1);
for (const name of ['LightweaverDailyCheck.cpp', 'LightweaverWeb.cpp', 'main.cpp', 'LightweaverFirmwareUpdate.cpp']) {
  assert.doesNotMatch(read(`src/${name}`), /setInsecure|HTTPClient/, `${name}: never an unchecked connection`);
}
const task = between(card, 'void netTask(', '\n}\n');
assert.match(task, /delete client;[\s\S]*g_job\.state\.store\(NetFinished, std::memory_order_release\);\s*vTaskDelete\(nullptr\);/,
  'the task lets go of everything before it says it is finished');
for (const [name, body] of [['talk', talk], ['netTask', task]]) {
  assert.doesNotMatch(body, /LittleFS|CardStaging|Preferences|runtime[A-Z]|esp_ota|lightweaverSave/,
    `${name} never touches flash, the project or the lights`);
}
assert.match(card, /xTaskCreatePinnedToCore\(netTask, "lw-check", kTaskStackBytes, nullptr, 1, nullptr, 0\)/,
  'its own task, on the core the lights do not use');
// One flash block for each turn, and time for the lights in between.
assert.match(card, /millis\(\) - wroteAt_ < 40/);

// --- The token
assert.doesNotMatch(card, /Serial\.|log_[a-z]\(/, 'nothing is printed, so the token cannot be');
assert.doesNotMatch(between(card, 'void lightweaverDailyCheckReport(', '\n}\n'), /token/i);
const web = read('src/LightweaverWeb.cpp');
const route = between(web, 'void handleDailyCheckPost()', '\n}\n');
assert.match(route, /!corsOriginAllowed\(origin\)[\s\S]*?server\.send\(403/);
assert.ok(route.indexOf('403') < route.indexOf('lightweaverDailyCheckSetToken('));
assert.doesNotMatch(route, /response\["token"\]/);
assert.match(web, /server\.on\("\/api\/daily-check", HTTP_OPTIONS, handleOptions\);\s*server\.on\("\/api\/daily-check", HTTP_POST, handleDailyCheckPost\);/);
assert.doesNotMatch(web, /server\.on\("\/api\/daily-check", HTTP_GET/);
assert.match(web, /m\.type==='daily-check'[\s\S]{0,700}\/api\/exact\/v1\/daily-check[\s\S]{0,300}X-Lightweaver-Boot-Id/);
const clientBridge = web.match(/if\(!\[('status'[^\]]*)\]\.includes\(m\.type\)\)throw/)[1];
assert.doesNotMatch(clientBridge, /daily-check/, 'the phone player cannot change the link');
// A factory reset empties the namespace; a cleared project names its keys, and not these.
assert.match(card, /kNamespace = "lightweaver"/);
const storage = read('src/LightweaverStorage.cpp');
assert.doesNotMatch(storage, /dcToken|dcState/);

// --- What leaves the card
// Every network fact in the two answers sits under a name that is taken out.
const removed = new Set(read('src/LightweaverDailyCheckJson.h').match(/for \(const char\* key : \{("wifi"[\s\S]*?)\}\)/)[1].match(/\w+/g));
const answers = between(storage, 'String runtimeStatusJson(const RuntimeConfig& config, ErrorCode', '\n}\n') +
  between(read('src/main.cpp'), 'String runtimeFirmwareInfo() {', '\n}\n');
let facts = 0;
for (const line of answers.split('\n')) {
  if (!/^\s*doc\[/.test(line) || !/ssid|password|activeIp|stationIp|activeHostname|WiFi\.|bssid|gateway/i.test(line)) continue;
  facts++;
  const names = [...line.split('=')[0].matchAll(/\["(\w+)"\]/g)].map(match => match[1]);
  assert.ok(names.some(name => removed.has(name)), `goes out with the daily check: ${line.trim()}`);
}
assert.ok(facts >= 10, 'the scan found the network facts');

// --- Both answers, both capabilities, one save path, one verification
for (const [name, state] of [['src/main.cpp', 'false'], ['src/LightweaverStorage.cpp', 'true']]) {
  assert.match(read(name), new RegExp(`lightweaverDailyCheckReport\\(doc\\.as<JsonObject>\\(\\), ${state}\\);`));
}
const saveSteps = body => (body.match(/lightweaverCrashNoteSave\(\w+\)|saveRuntimeConfigJson(?=(?:KeepingOwnerRecords)?\()|if \(!ok\)|runtime(?:ApplySavedConfig|MarkRestartPending|ArmConfigRestartFallback)\(\)/g) || []).join(' ');
const ownSave = saveSteps(between(web, 'bool lightweaverSaveProjectBeforeRestart(', '\n}\n'));
assert.ok(ownSave.includes('saveRuntimeConfigJson'));
assert.equal(ownSave, saveSteps(between(web, 'void handleConfigPost()', '\n}\n')), 'a project saved at night takes every step a normal save takes');
const prepare = between(card, 'DailyCheckOutcome prepareSwitch(', 'bool commitSwitch(');
assert.ok(prepare.indexOf('lightweaverProjectChangesWiring(') < prepare.indexOf('if (changes)') &&
  prepare.indexOf('if (changes)') < prepare.indexOf('lightweaverInstallPositionTable('),
  'other wiring is refused before anything is changed');
assert.doesNotMatch(card, /stageRuntimeConfigJson/, 'never a light check with nobody there');
assert.match(web, /handleLightweaverFirmwareUpdate\(\);\s*handleLightweaverDailyCheck\(\);/);

const updater = read('src/LightweaverFirmwareUpdate.cpp');
const own = updater.slice(updater.indexOf('#if LW_SELF_INSTALL'));
assert.match(own, /if \(!parseAndVerifyTicket\([^;]*\)\) return false;/);
assert.match(own, /return slotHoldsRelease\(/);
assert.match(own, /return startReleaseNext\([\s\S]*?true, error\);/, 'nobody is there, so it has to come back onto the Wi-Fi');
assert.match(updater, /lightweaverDailyCheckPersonTakesOver\(\);\s*FirmwareUpdateBinding binding = updateBinding/);
// Off until the ways back are proven on a card (docs/firmware-return.md).
const flags = read('platformio.ini').split('[env:esp32-s3-n16r8]')[1].split('[env:')[0];
assert.match(flags, /-DLW_SELF_INSTALL=0/);
assert.match(flags, /docs\/firmware-return\.md[\s\S]*-DLW_SELF_INSTALL=0/);
console.log('daily check tests passed');
