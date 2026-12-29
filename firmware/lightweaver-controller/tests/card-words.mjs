// The card's own Wi-Fi is named after its word, the same word Studio shows.
// Compiles the generated table on the host and compares every pair of last bytes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const studio = resolve(root, '../../lightweaver');
const load = path => import(pathToFileURL(join(studio, path)).href);
const { bornCardWord } = await load('src/lib/cardWords.js');
const { cardWordsTableSource } = await load('scripts/generate-card-words-table.mjs');
const read = name => readFileSync(join(root, 'src', name), 'utf8');

assert.equal(read('LightweaverCardWords.h'), cardWordsTableSource(),
  'LightweaverCardWords.h is stale: run node lightweaver/scripts/generate-card-words-table.mjs');

const dir = mkdtempSync(join(tmpdir(), 'lw-card-words-'));
try {
  writeFileSync(join(dir, 'words.cpp'), `#include <cstdio>
#include "${join(root, 'src/LightweaverCardWords.h')}"
int main() { for (unsigned tail = 0; tail < 65536; tail++) std::printf("%s%s\\n", lightweaver::kSetupNetworkPrefix, lightweaver::cardWord(static_cast<std::uint16_t>(tail))); }
`);
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', join(dir, 'words.cpp'), '-o', join(dir, 'words')]);
  const names = execFileSync(join(dir, 'words'), { encoding: 'utf8', maxBuffer: 4 << 20 }).trim().split('\n');
  assert.equal(names.length, 65536);
  names.forEach((name, tail) => {
    assert.equal(name, `Lightweaver-${bornCardWord(`lw-b0fe81f6${tail.toString(16).padStart(4, '0')}`)}`);
    assert.ok(name.length <= 32, 'a Wi-Fi name has room for 32 bytes');
  });
} finally { rmSync(dir, { recursive: true, force: true }); }

const main = read('main.cpp');
const storage = read('LightweaverStorage.cpp');
const web = read('LightweaverWeb.cpp');
// One source for the name: what the radio broadcasts is what the card reports.
assert.match(main, /String runtimeSetupNetwork\(\) \{\s*return String\(lightweaver::kSetupNetworkPrefix\) \+\s*lightweaver::cardWord\(static_cast<uint16_t>\(ESP\.getEfuseMac\(\) & 0xffff\)\);\s*\}/);
assert.match(web, /String apSsid\(\) \{ return runtimeSetupNetwork\(\); \}/);
for (const [name, text] of [['status', storage], ['firmware-info', main]]) {
  assert.match(text, /doc\["setupNetwork"\] = runtimeSetupNetwork\(\);/, `${name} reports the name of the card's own Wi-Fi`);
}
assert.match(web, /response\["setupNetwork"\] = runtimeSetupNetwork\(\);/, 'the USB hello reports it too');
// Search tools tell cards apart by this label, so it keeps the unique number.
assert.match(web, /MDNS\.setInstanceName\(mdnsInstanceName\(\)\.c_str\(\)\);/);
assert.match(web, /String mdnsInstanceName\(\) \{[^}]*"%04X"/);
console.log('card words: 65,536 numbers give the same word on the card and in Studio');
