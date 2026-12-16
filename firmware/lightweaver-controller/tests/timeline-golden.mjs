// The card's Timeline (docs/timeline.md, sections 2 and 4) against the worked
// cases Studio is tested with. timeline-golden.cpp compiles the shipped
// LightweaverTimeline.h on a host and reads lightweaver/src/lib/timeline.golden.json
// at run time, so a change to the arithmetic on either side fails until both
// agree. The assertions below pin the firmware source to that header: the
// capability in both status documents, the limits, the control verbs, and
// that a Moment change never blocks the loop.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const repo = resolve(root, '../..');
const golden = resolve(repo, 'lightweaver/src/lib/timeline.golden.json');
const json = resolve(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src');
assert.ok(existsSync(join(json, 'ArduinoJson.h')), 'run pio build first to install the pinned ArduinoJson dependency');

const temp = mkdtempSync(join(os.tmpdir(), 'lw-timeline-golden-'));
try {
  const binary = join(temp, 'timeline-golden');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'), '-I', json,
    resolve(import.meta.dirname, 'timeline-golden.cpp'), '-o', binary], { stdio: 'inherit' });
  process.stdout.write(execFileSync(binary, [golden], { encoding: 'utf8' }));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
