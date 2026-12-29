import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = name => readFileSync(resolve(root, 'src', name), 'utf8');
const temp = mkdtempSync(join(tmpdir(), 'lw-resume-'));
try {
  const binary = join(temp, 'resume');
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror',
    resolve(import.meta.dirname, 'resume.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const main = read('main.cpp');
const web = read('LightweaverWeb.cpp');
const card = read('LightweaverResume.cpp');
const body = (source, start) => {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `${start} is there`);
  return source.slice(from, source.indexOf('\n}\n', from));
};

const setup = body(main, 'void setup() {');
assert.match(setup, /timelineBootMayAutostart\(loadResult\.bootedCandidate\) && !resume\.hold;/,
  'a held look keeps the playlist waiting');
assert.ok(setup.indexOf('if (resume.lookIndex >= 0)') < setup.indexOf('timelineStartupLookIndex()'),
  'a running playlist starts with its own first Moment');
assert.ok(setup.indexOf('startLook(currentLookIndex)') < setup.indexOf('lightweaverResumeApplyBrightness(resume)')
  && setup.indexOf('lightweaverResumeApplyBrightness(resume)') < setup.indexOf('fadeTo(1.0f'),
'the kept brightness is in place before the look fades in');
assert.ok(setup.lastIndexOf('lightweaverResume') < setup.indexOf('if (crashLoop) runtimeRecoverLights('),
  'the warm white of a crash loop comes last and wins');
assert.match(body(card, 'LightweaverResumeStart lightweaverResumeBegin('),
  /boot\.blocked = wiringTest \|\| recovering \|\| !listening\(\) \|\| runtimeSafeModeActive\(\) \|\|[\s\S]*lightweaverCrashLoopDetected\(\)/);

// Only a person's own actions are noted. The playlist, the setters that other
// parts of the card use, sound and streams have no call.
const notes = [...main.matchAll(/lightweaverResumeNote\w+\(/g)].map(found => found[0]);
assert.deepEqual(notes, ['lightweaverResumeNoteControl('], 'main.cpp notes the buttons and the dial only');
assert.match(body(main, 'void handleControlEvent(ControlEventType event) {'), /lightweaverResumeNoteControl\(event\);/);
const control = body(web, 'void handleControlPost() {');
assert.ok(control.indexOf('playlistPauseForManualChange()') < control.indexOf('lightweaverResumeNoteLook()'),
  'the playlist has stopped before the look is noted');
assert.match(control, /selectionRequested \? -1\.0f : lightweaverResumeZoneBrightness\(\)/);
assert.doesNotMatch(body(web, 'void handleClientPlaylistPost() {'), /lightweaverResume/,
  'saving a schedule is not choosing a look');
for (const name of ['LightweaverArtnet.cpp', 'LightweaverWledRealtime.cpp', 'LightweaverHttpFrameStream.cpp', 'LightweaverMic.cpp']) {
  assert.doesNotMatch(read(name), /lightweaverResume/, `${name} never changes what is kept`);
}

// The card page adds this mark to everything it relays for Studio.
assert.match(body(web, 'void handleResumeControl(JsonDocument& doc) {'), /key != "lwFromStudio"/);

// Storage: one key, not written on probation, written before a planned restart.
assert.match(body(card, 'void lightweaverResumeTick('), /lightweaverFirmwareBootProbationActive\(\)\) return;/);
assert.match(body(main, 'void runtimeMarkRestartPending() {'), /lightweaverResumeBeforeRestart\(\);/);
assert.match(body(main, 'bool runtimeClearProject('), /lightweaverResumeForget\(\);/);
assert.match(card, /kNamespace = "lightweaver"/, 'a factory reset erases it with the rest');
// Nothing here may reach past the project's limit or the power limit.
assert.doesNotMatch(card, /brightnessLimit|MaxMilliamps|maxMilliamps/);

for (const name of ['main.cpp', 'LightweaverStorage.cpp']) {
  assert.match(read(name), /lightweaverResumeReport\(doc\);/, `${name} reports it`);
}
console.log('resume contract tests passed');
