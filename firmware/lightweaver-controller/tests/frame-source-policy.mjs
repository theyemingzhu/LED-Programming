import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const src = resolve(here, '../src');
const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-frame-source-policy-'));
try {
  writeFileSync(resolve(temp, 'Arduino.h'), '#pragma once\n#include <stdint.h>\nuint32_t millis();\n');
  const binary = resolve(temp, 'policy');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', temp, '-I', src,
    resolve(src, 'LightweaverFrameSource.cpp'), resolve(here, 'frame-source-policy.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally { rmSync(temp, { recursive: true, force: true }); }

const read = name => readFileSync(resolve(src, name), 'utf8');
const stream = read('LightweaverHttpFrameStream.cpp');
const web = read('LightweaverWeb.cpp');
const main = read('main.cpp');
const storage = read('LightweaverStorage.cpp');
const code = text => text.replace(/\/\/.*$/gm, '');

// 1. A refused request never stops the stream that is driving.
const lease = code(stream.slice(stream.indexOf('void handleLease()'), stream.indexOf('bool parsePixel')));
assert.match(lease, /streamError\(403, "owner capability rejected for stream lease"\)/);
assert.doesNotMatch(lease.slice(lease.indexOf('authority !='), lease.indexOf('streamError(403')), /stopLightweaverHttpFrameStream/,
  'a rejected lease request must not stop the active stream');
const validate = code(stream.slice(stream.indexOf('bool validateLease'), stream.indexOf('void handleLease()')));
assert.match(validate, /stream lease expired/);
assert.equal((validate.match(/stopLightweaverHttpFrameStream/g) || []).length, 1,
  'only a genuinely expired lease stops the stream in validateLease');
assert.match(validate, /error = "stream lease binding changed"; return false;/);
const raw = code(stream.slice(stream.indexOf('void handleStreamRaw'), stream.indexOf('class BoundedHttpFrameStreamHandler')));
assert.doesNotMatch(raw, /stopLightweaverHttpFrameStream|runtimeCancelStream/,
  'an oversize, short or aborted body must not stop the active lease');
// A lapsing lease hands the canvas back only if an HTTP source holds it.
const stop = code(stream.slice(stream.indexOf('void stopLightweaverHttpFrameStream() {\n  const bool hadLease'), stream.indexOf('void handleLightweaverHttpFrameStream()')));
assert.match(stop, /active == FRAME_HTTP \|\| active == FRAME_HTTP_PHYSICAL\) runtimeCancelStream\(\)/);
// The keep-alive refreshes an HTTP owner only; a websocket Studio source that took over is not snatched back.
assert.match(stream, /active == FRAME_HTTP \|\| active == FRAME_HTTP_PHYSICAL\) frameSourceMarkExternal\(active\)/);

// 4. The driving window is stored with the lease, validated by the policy, and cleared with it.
assert.match(stream, /streamLabelValid\(text\)/);
assert.match(stream, /g_streamWindowId = optionalLabel\(doc\["windowId"\]\);/);
assert.match(stream, /g_streamScreen = optionalLabel\(doc\["screen"\]\);/);
assert.match(stop, /g_streamWindowId = String\(\);[\s\S]*g_streamScreen = String\(\);/);

// 3. Status names every source and the Studio stream.
assert.match(web, /srcLabel = frameSourceLabel\(src\)/);
for (const key of ['studioStream', 'streamWindow', 'streamScreen'])
  assert.match(web, new RegExp(`\\\\"${key}\\\\":`), `status reports ${key}`);

// 5. The control handler decides through the policy; the bridge marks Studio's commands.
assert.match(web, /decideStreamCancel\(cancelRequest\)/);
assert.match(web, /corsOriginAllowed\(server\.header\("Origin"\)\)/);
assert.match(web, /ev\.origin==='https:\/\/light\.mandalacodes\.com'\?\(m\.payload\|\|\{\}\):Object\.assign\(\{\},m\.payload\|\|\{\},\{lwFromStudio:true\}\)/,
  'the bridge marks Studio commands but never the visitor client relay');
assert.match(web, /if \(streamKept\) out\["streamKept"\] = true;/);
assert.match(web, /if\(payload\.streamKept\)applyStream/);
assert.match(web, /if\(r\.streamKept\)applyStream/);

// Capability, on both identity payloads.
for (const [name, text] of [['status', storage], ['firmware-info', main]])
  assert.match(text, /doc\["capabilities"\]\["studioStreamPriority"\] = LW_STUDIO_STREAM_PRIORITY_VERSION;/, `${name} advertises studioStreamPriority`);

console.log('frame source policy tests passed');
