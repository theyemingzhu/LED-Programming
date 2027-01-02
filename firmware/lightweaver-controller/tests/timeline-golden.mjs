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

// ---- The firmware source, pinned to the header ----------------------------------
const main = readFileSync(resolve(root, 'src/main.cpp'), 'utf8');
const storage = readFileSync(resolve(root, 'src/LightweaverStorage.cpp'), 'utf8');
const web = readFileSync(resolve(root, 'src/LightweaverWeb.cpp'), 'utf8');

function functionBody(source, signature, label) {
  // The definition, not a forward declaration: the first match whose
  // parameter list is followed by a body.
  let at = source.indexOf(signature);
  while (at >= 0) {
    const brace = source.indexOf('{', at);
    const semi = source.indexOf(';', at);
    if (brace >= 0 && (semi < 0 || brace < semi || signature.endsWith('{'))) break;
    at = source.indexOf(signature, at + 1);
  }
  assert.ok(at >= 0, `${label}: ${signature} exists`);
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`${label}: ${signature} has no end`);
}
const capabilities = (body) => [...body.matchAll(/doc\["capabilities"\]\["(\w+)"\]/g)].map((m) => m[1]);

// The capability is in both status documents, and the two lists stay in step:
// the only differences allowed are the ones that predate the Timeline.
const info = capabilities(functionBody(main, 'String runtimeFirmwareInfo(', 'main.cpp'));
const status = capabilities(functionBody(storage, 'String runtimeStatusJson(', 'LightweaverStorage.cpp'));
assert.ok(info.includes('timeline') && status.includes('timeline'), 'timeline capability in firmware-info and status');
assert.match(main, /doc\["capabilities"\]\["timeline"\] = LW_TIMELINE_VERSION;/);
assert.match(storage, /doc\["capabilities"\]\["timeline"\] = LW_TIMELINE_VERSION;/);
for (const cap of ['physicalFrameOrder', 'streamLeaseFrame']) {
  assert.ok(info.includes(cap) && status.includes(cap), cap + ' must be in both status documents');
}
assert.deepEqual(info.filter((k) => !status.includes(k)).sort(), ['nativeRenderArm', 'outputColor'],
  'a capability added to /api/firmware-info is also added to /api/status');
assert.deepEqual(status.filter((k) => !info.includes(k)).sort(), ['clientPattern', 'clientPlaylist', 'lookTuning'],
  'a capability added to /api/status is also added to /api/firmware-info');
const limits = functionBody(storage, 'void runtimeWriteTableLimits(', 'LightweaverStorage.cpp');
assert.match(limits, /limits\["timelineCues"\] = LW_MAX_TIMELINE_CUES;/);
assert.match(limits, /limits\["timelinePoints"\] = LW_MAX_TIMELINE_POINTS;/);
assert.match(limits, /limits\["timelineSpeedPoints"\] = LW_MAX_TIMELINE_SPEED_POINTS;/);
const contract = JSON.parse(readFileSync(resolve(repo, 'packages/lightweaver-contract/card-hardware.json'), 'utf8'));
assert.equal(contract.limits.maxTimelineSpeedPoints, 64, 'the contract names the speed-point room');
assert.match(readFileSync(resolve(root, 'src/LightweaverHardwareContract.h'), 'utf8'),
  /LW_CARD_HARDWARE_MAX_TIMELINE_SPEED_POINTS = 64;/, 'the generated header carries it');

// A Moment change never blocks: no fade loop, no delay, no direct show in the
// playback section.
const playback = main.slice(main.indexOf('// ---- Timeline playback: the Moments'),
  main.indexOf('// ---- Frame-source state surfaced'));
assert.ok(playback.length > 1000, 'the Timeline playback section exists');
assert.doesNotMatch(playback, /\bfadeTo\s*\(|\bdelay\s*\(|\bshowLeds\s*\(/, 'Timeline playback never waits or draws itself');
assert.doesNotMatch(main, /LW_PLAYLIST_CROSSFADE_FLOOR|playlistAdvanceToIndex/, 'the blocking playlist cross-fade is gone');

// The loop moves the timeline after the buttons, mixes layers after a render,
// and mixes the held picture only into frames of the card's own look.
const loop = functionBody(main, 'void loop() {', 'main.cpp');
assert.ok(loop.indexOf('handleControlEvent(') < loop.indexOf('runtimeServicePlaylist();'), 'service after the buttons');
assert.match(loop, /renderCurrentLook\(\)\) \{\s*timelineApplyLayerMixes\(millis\(\)\);\s*timelineRenderPass = true;\s*showLeds\(\);\s*timelineRenderPass = false;/);
assert.match(functionBody(main, 'void pushPhysicalLeds(', 'main.cpp'),
  /copyLogicalToPhysicalLeds\(sourceClass\);\s*if \(timelineRenderPass && sourceClass == OUTPUT_LOCAL\) timelineMixPhysicalFrame\(\);/);
const swap = functionBody(main, 'static void timelineSwapToMoment(', 'main.cpp');
assert.match(functionBody(main, 'static void timelineShowMoment(', 'main.cpp'), /timelineSelectPatternById\(patternId\)/);
assert.ok(swap.indexOf('timelineStartHeldMix(') >= 0 && swap.indexOf('timelineStartHeldMix(') < swap.indexOf('timelineShowMoment('),
  'the held picture is kept before a new arrangement blanks the canvas');
// A change during a change starts from what the lights show: the layers go
// through the tested lwTimelineSwapLayers, the look brightness carries the mix
// and a dark fade's scale, and a skip passes the level the lights were at.
assert.match(swap, /lwTimelineSwapLayers\(/);
assert.match(swap, /timelineLookBrightnessFrom = timelineMixedLookBrightness\(timelineCurrentLookBrightness\(\)\) \* shownScale;/);
const applyMixes = functionBody(main, 'void timelineApplyLayerMixes(', 'main.cpp');
assert.match(applyMixes, /lwTimelineApplyLayerMixes\([^;]*TimelineZoneRanges\(\),\s*TimelineZoneLine\(\)\);/,
  'a wipe or dissolve runs along the zone\'s own line');
assert.ok(applyMixes.indexOf('lwTimelineApplyLayerMixes(') < applyMixes.indexOf('timelineCopySweptMirrors('),
  'mirror copies of a wiping zone are copied again after the mix');
assert.match(functionBody(main, 'static void timelineCopySweptMirrors(', 'main.cpp'), /renderMirrorZone\(/);
// A picture is only ever kept from the canvas as the lights show it: a look
// drawn outside a frame (startLook) marks the canvas, and every keep settles
// it first (skipTwiceOnOneArrangement runs the same steps at the card's pace).
assert.match(functionBody(main, 'bool renderCurrentLook(', 'main.cpp'), /timelineLayerMixes\.canvasDrawn = true;/,
  'a look drawn on the canvas marks it unmixed');
assert.match(applyMixes, /lwTimelineLayersShown\(timelineLayerMixes, now\);/, 'a frame with no layer mix still counts as shown');
const settle = functionBody(main, 'static void timelineSettleCanvas(', 'main.cpp');
assert.match(settle, /lwTimelineSettleLayers\([^;]*TimelineZoneRanges\(\),\s*TimelineZoneLine\(\)\)/);
assert.match(settle, /timelineCopySweptMirrors\(sweeps\)/);
assert.ok(swap.indexOf('timelineSettleCanvas();') >= 0 && swap.indexOf('timelineSettleCanvas();') < swap.indexOf('lwTimelineSwapLayers('),
  'the canvas is settled before a Moment change keeps the layers');
const zoneMix = functionBody(main, 'static void timelineStartZoneMix(', 'main.cpp');
assert.ok(zoneMix.indexOf('timelineSettleCanvas();') >= 0 && zoneMix.indexOf('timelineSettleCanvas();') < zoneMix.indexOf('lwTimelineKeepLayer('),
  'the canvas is settled before a layer change keeps its picture');

// Wipe and Dissolve: the Moment's fade spreads the layer mixes and the held
// picture; a change at 0 spreads as the Moment's fade, a later one as its own.
assert.match(swap, /timelineStartHeldMix\(timelinePlayer\.fadeStartedAtMs, state\.fadeMs, state\.fadeKind, state\.fadeDir\);/);
assert.match(swap, /state\.fadeKind, state\.fadeDir\);\s*\}$/);
const dueCues = functionBody(main, 'static void timelineApplyDueCues(', 'main.cpp');
assert.match(dueCues, /kind = state\.fadeKind;[\s\S]*kind = cue\.kind;/);
const heldMix = functionBody(main, 'void timelineMixPhysicalFrame(', 'main.cpp');
assert.match(heldMix, /if \(timelineHeldKind == LW_FADE_BLEND\) \{\s*lwTimelineMixBytes\(/, 'a blend keeps its one-amount fast path');
assert.match(heldMix, /timelineSweepPhysicalFrame\(amount\);/);
assert.match(functionBody(main, 'static void timelineSweepPhysicalFrame(', 'main.cpp'),
  /lwTimelineSweepMixRun\([\s\S]*segment\.reversed/, 'the held wipe follows the wiring order, reversed segments included');

// The speed line: pattern time moves once a loop pass, after the player, and
// every zone clock reads it.
const service = functionBody(main, 'void runtimeServicePlaylist() {', 'main.cpp');
assert.match(service, /timelineAdvancePatternClock\(millis\(\), false\);\s*return;/, 'pattern time follows millis() when no Moment plays');
assert.ok(service.lastIndexOf('timelineAdvancePatternClock(now, true);') > service.indexOf('timelineApplyDueCues('),
  'pattern time moves after the swap, so a dark fade still pending keeps the outgoing pace');
assert.match(functionBody(main, 'static void timelineAdvancePatternClock(', 'main.cpp'),
  /lwTimelinePatternStep\(timelinePatternTime, timelinePlayer, timelineMoments,\s*timelineSpeedPoints, now, wallDelta, timelineDarkSwapPending\);/);
assert.match(main, /return lwZoneClockAdvance\(zoneAnimationClocks\[zoneIndex\], timelinePatternClockNow\(now\), speed\);/);
// Recordings keep their own wall clock: the speed line does not reach them.
assert.match(functionBody(main, 'bool renderSequenceFrame(', 'main.cpp'), /lwSequenceClockAdvance\(\s*sequenceClock, millis\(\)/);
const moveTo = functionBody(main, 'static bool timelineMoveTo(', 'main.cpp');
assert.match(moveTo, /lwTimelineNext\([^;]*, shown\);/);
assert.match(moveTo, /lwTimelinePrevious\([^;]*, shown\);/);
assert.match(moveTo, /lwTimelineGoto\([^;]*, shown\);/);
assert.match(functionBody(main, 'uint16_t computeBrightness16(', 'main.cpp'), /input\.timelineLevel = timelineOutputLevel\(\);/);

// The card button: next Moment while one plays, next look otherwise.
assert.match(functionBody(main, 'void handleControlEvent(', 'main.cpp'),
  /if \(!timelineHandleNextButton\(\)\) selectLook\(currentLookIndex \+ 1\);/);

// Power-on play, never after a crash loop, in safe mode or on a bench setup.
const mayStart = functionBody(main, 'bool timelineBootMayAutostart(', 'main.cpp');
for (const guard of ['!runtimeSafeMode', '!runtimeConfig.provisionalProject', '!bootedCandidate',
  '!runtimeRecoveryAfterRestartPending()', 'lightweaverCrashLoopDetected()']) {
  assert.ok(mayStart.includes(guard), `autostart checks ${guard}`);
}
assert.match(functionBody(main, 'void setup() {', 'main.cpp'), /if \(timelineBootAutostart && !wiringProbationActive && errorCode == ERROR_NONE\) timelineAutostart\(\);/);

// Status keeps every field it had and adds the Timeline's.
const statusJson = functionBody(main, 'String runtimePlaylistStatusJson(', 'main.cpp');
for (const field of ['configured', 'playing', 'entryIndex', 'entryCount', 'patternId', 'remainingSeconds',
  'elapsedMs', 'held', 'momentId', 'rate']) {
  assert.match(statusJson, new RegExp(`doc\\["${field}"\\] =`), `playlist status reports ${field}`);
}

// Control: playlistGoto is answered before the playlist verbs, allowed from
// the phone player and its bridge, and a bad place gets a sentence.
const control = functionBody(web, 'void handleControlPost(', 'LightweaverWeb.cpp');
assert.ok(control.indexOf('hasControlField(doc, "playlistGoto")') >= 0 &&
  control.indexOf('hasControlField(doc, "playlistGoto")') < control.indexOf('hasControlField(doc, "playlist")'));
assert.match(web, /key != "playlistGoto"/);
assert.match(web, /'playlist','playlistGoto','zone'/);
assert.match(functionBody(web, 'static void handlePlaylistGotoControl(', 'LightweaverWeb.cpp'),
  /server\.send\(400, "application\/json", body\);/);
assert.match(web, /playlistGoto must be a Moment's place in the playing order/);
assert.match(functionBody(web, 'void handleClientPlaylistPost(', 'LightweaverWeb.cpp'), /runtimeTimelineRebuild\(\);/);
console.log('timeline source checks passed');
