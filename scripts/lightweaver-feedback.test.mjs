import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Feedback, { chooseCheck, historyFor, measurement, readRuns, summarizeRuns } from './lightweaver-feedback.mjs';

function record(key, ms, result = 'passed', mode = 'single') {
  return { key, ms, result, mode, version: 1 };
}

test('a clean runner exit cannot turn a skipped, retried or duplicate action into a first-try pass', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lw-selection-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const action = { title: 'quick two-card check', location: { file: 'cards-bar.spec.ts' } };
  for (const kind of ['skipped', 'retried', 'duplicate']) {
    const file = join(dir, kind + '.jsonl');
    const report = new Feedback({ file, mode: 'single' });
    const outcome = { duration: 25, status: kind === 'skipped' ? 'skipped' : 'passed', retry: kind === 'retried' ? 1 : 0 };
    report.onTestEnd(action, outcome);
    if (kind === 'duplicate') report.onTestEnd(action, outcome);
    assert.deepEqual(report.onEnd({ status: 'passed' }), { status: 'failed' }, kind);
    assert.match(summarizeRuns(readRuns(file)), /open/, kind);
  }
});

test('the repair count requires two clean repeats and removes a reopened case immediately', () => {
  const rows = [record('switch', 61, 'failed'), record('switch', 33),
    record('usb', 64, 'failed'), record('usb', 36), record('usb', 34),
    record('pair', 2), record('save', 1, 'skipped')];
  assert.match(summarizeRuns(rows), /1 of 3 affected checks passed twice.*1 waiting for a repeat.*1 open/);
  rows.push(record('usb', 30, 'failed'), record('switch', 2, 'passed', 'parallel'));
  const report = summarizeRuns(rows);
  assert.match(report, /0 of 3 affected checks passed twice.*1 waiting for a repeat.*2 open/);
  assert.match(report, /1 reopened/);
  assert.doesNotMatch(report, /target met/);
});

test('an unresolved failure wins over changed files and one successful recovery is not a clean streak', () => {
  const runs = [record('usb', 13, 'failed'), record('save', 20), record('usb', 34)];
  assert.equal(chooseCheck(runs, ['lightweaver/src/lib/placeSession.js']), 'usb');
  assert.match(summarizeRuns(runs), /recovered/i);
  runs.push(record('usb', 23));
  assert.equal(chooseCheck(runs, ['lightweaver/src/lib/placeSession.js']), 'handoff');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/firstCardUsb.js']), 'usb');
  assert.equal(chooseCheck([], ['lightweaver/src/components/card/CardTabs.jsx']), 'switch');
  assert.equal(chooseCheck([], []), 'pair');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/firstCardUsb.js', 'lightweaver/src/lib/placeSession.js']), 'parallel');
  assert.equal(chooseCheck([record('usb', 1, 'failed', 'parallel'), record('usb', 8), record('usb', 9)]), 'parallel');
});

test('first Wi-Fi lookup, Guest project identity and a cold picture select the matching regression', () => {
  assert.equal(chooseCheck([], ['lightweaver/src/lib/serialPortSelection.js']), 'parallel');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/cardFind.js']), 'lookup');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/cardPickup.js']), 'guest');
  assert.equal(chooseCheck([], ['lightweaver/src/v3/CardPickup.jsx']), 'restore');
  assert.equal(chooseCheck([], ['lightweaver/src/v3/useFoundCard.js']), 'restore');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/keepOnPiece.js']), 'revision');
  assert.equal(chooseCheck([], ['lightweaver/src/state/CloudLibraryContext.jsx']), 'library');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/emptyCardProject.js']), 'library');
  assert.equal(chooseCheck([], ['lightweaver/src/hooks/useKeepOnPiece.js']), 'viewer');
  assert.equal(chooseCheck([], ['lightweaver/tests/top-bar.spec.ts']), 'viewer');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/previewRecovery.js']), 'preview');
  assert.equal(chooseCheck([], ['lightweaver/src/lib/cardPickup.js', 'lightweaver/src/lib/cardFind.js']), 'parallel');
});

test('specific opening, reply and Undo changes beat broad matches only for the same file', () => {
  const opening = 'lightweaver/src/components/layout/hooks/useIsolatedLayoutFrame.js';
  const history = 'lightweaver/src/components/layout/hooks/useLayoutCanvasInteraction.js';
  for (const [key, paths] of [
    ['opening', [opening, 'lightweaver/src/lib/layoutOpeningRestore.test.js']],
    ['replies', ['lightweaver/src/lib/cardFrameStream.js', 'lightweaver/src/lib/previewRequestTiming.js', 'lightweaver/src/lib/editorFrameDeadline.test.js']],
    ['history', [history, 'lightweaver/src/lib/layoutUndoExact.test.js', 'lightweaver/src/components/card/ControllerMenu.jsx']],
  ]) {
    for (const path of paths) assert.equal(chooseCheck([], [path]), key, path);
    assert.equal(chooseCheck([], paths), key);
  }
  assert.equal(chooseCheck([], [opening, history]), 'parallel');
  assert.equal(chooseCheck([], [opening, 'lightweaver/src/lib/projectLifecycle.js']), 'parallel');
  assert.equal(chooseCheck([], [history, 'lightweaver/src/lib/editorControl.js']), 'parallel');
});

test('remembered cable and current boot suggestions stay separate from existing USB and action checks', () => {
  const cable = 'lightweaver/src/lib/studioCardBootstrap.js';
  const boot = 'lightweaver/src/lib/cardCrashReport.js';
  for (const [path, key] of [
    [cable, 'cable'], ['lightweaver/src/lib/studioCardBootstrap.test.js', 'cable'],
    [boot, 'boot'], ['lightweaver/src/lib/cardCrashReport.test.js', 'boot'], ['lightweaver/tests/card-home-crash.spec.ts', 'boot'],
    ['lightweaver/tests/first-card-usb.spec.ts', 'usb'], ['lightweaver/src/lib/cardPicker.js', 'usb'],
    ['lightweaver/src/lib/usbCardHello.js', 'parallel'], ['lightweaver/src/components/card/CardActionTrail.jsx', 'pair'],
  ]) assert.equal(chooseCheck([], [path]), key, path);
  assert.equal(chooseCheck([], [cable, boot]), 'parallel');
  assert.equal(chooseCheck([record('cable', 3, 'failed')], [boot]), 'cable');
  assert.equal(chooseCheck([record('boot', 4, 'failed')], [cable]), 'boot');
});

test('save receipts choose the overlapping preview check without displacing transport or panel checks', () => {
  const receipt = 'lightweaver/src/lib/cardActionTrail.js';
  const transport = 'lightweaver/src/lib/cardFrameStream.js';
  for (const file of [receipt, 'lightweaver/src/lib/cardActionTrail.test.js']) {
    assert.equal(chooseCheck([], [file]), 'intervals', file);
  }
  assert.equal(chooseCheck([], [transport]), 'replies');
  assert.equal(chooseCheck([], ['lightweaver/src/components/card/CardActionTrail.jsx']), 'pair');
  assert.equal(chooseCheck([], [receipt, transport]), 'parallel');
});

test('the docked pattern preview has its own check separate from cold startup', () => {
  for (const path of ['lightweaver/src/v3/pane-dock.css', 'lightweaver/src/v3/PaneDock.jsx',
    'lightweaver/tests/patterns-panes.spec.ts']) assert.equal(chooseCheck([], [path]), 'panes', path);
  assert.equal(chooseCheck([], ['lightweaver/src/v3/pane-dock.css', 'lightweaver/src/lib/previewRecovery.js']), 'parallel');
});

test('first reading and release update each select a separate check without displacing related checks', () => {
  const samples = 'lightweaver/src/lib/cardStatusSamples.js';
  const update = 'lightweaver/tests/harness/studioUpdate.ts';
  const reload = 'lightweaver/src/lib/studioFreshness.js';
  for (const [path, key] of [
    [samples, 'misses'], ['lightweaver/src/lib/cardStatusSamples.test.js', 'misses'],
    ['lightweaver/src/components/card/ControllerRows.jsx', 'misses'],
    [update, 'refresh'], ['lightweaver/tests/one-studio.spec.ts', 'refresh'],
    [reload, 'reload'], ['lightweaver/src/lib/studioFreshness.test.js', 'reload'],
    ['lightweaver/src/lib/cardFind.js', 'lookup'], ['lightweaver/src/lib/keepOnPiece.js', 'revision'],
    ['lightweaver/src/components/card/ControllerMenu.jsx', 'history'],
  ]) assert.equal(chooseCheck([], [path]), key, path);
  assert.equal(chooseCheck([], [samples, update]), 'parallel');
  assert.equal(chooseCheck([], [reload, update]), 'parallel');
  assert.equal(chooseCheck([record('reload', 1, 'failed')], [update]), 'reload');
  assert.equal(chooseCheck([record('misses', 1, 'failed')], [update]), 'misses');
  assert.equal(chooseCheck([record('refresh', 1, 'failed')], [samples]), 'refresh');
});

test('restoring a group and saving a mood pick their own checks ahead of generic place checks', () => {
  const memory = 'lightweaver/src/components/projects/usePlaceResume.js';
  const mood = 'lightweaver/src/lib/placeLivePatterns.js';
  for (const file of [memory, 'lightweaver/src/lib/placeResume.test.js', 'lightweaver/src/lib/placeResume.js']) {
    assert.equal(chooseCheck([], [file]), 'memory');
  }
  assert.equal(chooseCheck([], [mood]), 'mood');
  assert.equal(chooseCheck([], ['lightweaver/src/components/projects/usePlaceSession.js']), 'handoff');
  assert.equal(chooseCheck([], [memory, mood]), 'parallel');
  assert.equal(chooseCheck([record('memory', 1, 'failed')], [mood]), 'memory');
});

test('Undo history stays distinct in the report and unresolved attempts still take priority', () => {
  const rows = [record('history', 1, 'failed'), record('history', 2)];
  const changed = ['lightweaver/src/lib/previewRequestTiming.js'];
  assert.equal(chooseCheck(rows, changed), 'history');
  assert.match(summarizeRuns(rows), /history · single · prior · recovered/);
  rows.push(record('history', 3));
  assert.equal(chooseCheck(rows, changed), 'replies');
  assert.match(summarizeRuns(rows), /1 of 1 affected checks passed twice/);
});

test('timing needs an equivalent path and six successes, never a fast failure, retry or skip', () => {
  const runs = [1020,1000,980,100,100].map(ms=>record('pair', ms));
  runs.push(record('pair',1,'failed'), record('save',1),record('pair',1,'passed','parallel'),record('pair',1,'skipped'));
  assert.equal(measurement(runs, 'pair', 'single'), null);
  runs.push(record('pair',100));
  assert.deepEqual(measurement(runs,'pair','single'), { before:1000, after:100, reduction:90, target:true });
  runs.push(record('pair',500,'failed'));
  assert.match(summarizeRuns(runs), /open/i);
  assert.doesNotMatch(summarizeRuns(runs), /target met/i);
  const slow = [1000,1000,1000,101,101,101].map(ms=>record('usb',ms));
  assert.equal(measurement(slow,'usb','single').target,false);
});

test('repair time starts at the first miss and closes only with two consecutive clean attempts in the same check', () => {
  const runs = [];
  const put = (ms, result = 'passed', extras = {}) => runs.push({
    ...record('pair', 10, result), at: new Date(ms).toISOString(), ...extras,
  });
  put(0, 'failed');
  put(1000, 'failed');
  put(1500, 'passed', { retry: true });
  put(3000);
  put(4000, 'passed', { mode: 'parallel' });
  put(5000, 'passed', { key: 'usb' });
  assert.doesNotMatch(summarizeRuns(runs), /two clean runs in/i);
  put(8000);
  assert.match(summarizeRuns(runs), /two clean runs in 8 s/i);
  assert.match(summarizeRuns(runs), /3 of 5 not clean/);
  put(10000, 'failed');
  assert.match(summarizeRuns(runs), /open/);
  assert.doesNotMatch(summarizeRuns(runs), /two clean runs in/i);
});

test('practice build and preview timings stay separate and recent errors prevent a speed claim', () => {
  const runs = [100, 100, 100, 8, 9, 10].map(ms => record('usb', ms));
  runs[4].surface = 'built';
  assert.doesNotMatch(summarizeRuns(runs), /target met/);
  runs.push(record('usb', 1, 'failed'), record('usb', 9), record('usb', 10));
  assert.doesNotMatch(summarizeRuns(runs), /target met/);
  runs.push(record('usb', 10));
  assert.match(summarizeRuns(runs), /target met/);
});

test('a green unrelated case cannot clear a requested failed reinstall', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lw-unrelated-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'runs.jsonl');
  const report = new Feedback({ file, mode: 'single', action: 'reinstall' });
  report.onTestEnd({ title: 'quick two-card check', location: { file: 'cards-bar.spec.ts' } }, { duration: 1, status: 'passed' });
  assert.deepEqual(report.onEnd({ status: 'passed' }), { status: 'failed' });
  assert.deepEqual(readRuns(file), []);
});

test('USB, addresses, startup, names and window handoff select their focused checks', () => {
  for (const [path, key] of [
    ['lib/cardCommissioningReturn.test.js', 'reinstall'],
    ['lib/cardDiscoveryHints.js', 'addresses'],
    ['lib/cardTabRecovery.js', 'startup'],
    ['lib/cardTabWording.test.js', 'copies'],
    ['v3/PatternPreview.jsx', 'mixed'],
    ['tests/pattern-preview-recovery.spec.ts', 'mixed'],
    ['lib/cardLiveControl.js', 'restart'],
    ['lib/cardElements.js', 'elements'],
    ['lib/cardDisplayName.js', 'elements'],
    ['lib/editorControl.js', 'press'],
    ['lib/installedLook.js', 'shared'],
    ['lib/cardTabProject.js', 'shared'],
    ['v3/CompCardPreview.jsx', 'shared'],
  ]) {
    assert.equal(chooseCheck([], ['lightweaver/src/' + path]), key);
    assert.equal(chooseCheck([record(key, 3, 'failed')]), key);
  }
});

test('a test list never writes a history record or changes a listing to a failure', t => {
  const dir=mkdtempSync(join(tmpdir(),'lw-list-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const report = new Feedback({ mode: 'parallel', list: true, file: join(dir, 'runs.jsonl') });
  report.onTestEnd({ title: 'quick two-card check', location: { file: 'cards-bar.spec.ts' } }, { duration: 0, status: 'skipped' });
  assert.equal(report.seen.size, 0);
  assert.equal(report.onEnd({ status: 'passed' }), undefined);
});

test('reporter keeps measurements local, excludes private data, and notices repeats across separate runs', t => {
  const dir=mkdtempSync(join(tmpdir(),'lw-checks-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'runs.jsonl');
  for(let i=0;i<2;i++){
    const report=new Feedback({file, mode:'single'});
    report.onTestEnd({title:'first USB network permission: Allow before a slow post-restart read',location:{file:'tests/first-card-usb.spec.ts'}},
      {duration:1600,status:'failed',retry:0,errors:[{message:'secretName:userData 192.168.1.8 device refused after timeout'}]});
    report.onEnd({status:'failed'});
  }
  const runs=readRuns(file);
  assert.equal(runs.length,2);
  assert.equal(historyFor(runs,'usb','single').length,2);
  assert.doesNotMatch(readFileSync(file,'utf8'),/secretName|192\.168|userData|device refused/);
  assert.match(summarizeRuns(runs),/repeat/i);
  assert.equal(chooseCheck(runs),'usb');
});
