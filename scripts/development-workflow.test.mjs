import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const repoRoot = new URL('../', import.meta.url);
const developmentCli = await import('./lightweaver-dev.mjs').catch(() => ({}));
const { resolveDevelopmentSteps } = developmentCli;
const workflow = await readFile(new URL('docs/development-workflow.md', repoRoot), 'utf8').catch(() => '');

test('repository CLI exposes stable preview and focused browser commands', () => {
  assert.equal(typeof resolveDevelopmentSteps, 'function', 'development CLI resolver must exist');
  assert.deepEqual(resolveDevelopmentSteps('preview'), [{
    command: 'npm',
    args: ['run', 'dev', '--', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
  }]);
  assert.deepEqual(resolveDevelopmentSteps('focused', ['tests/card.spec.ts', '--grep', 'rollback']), [{
    command: 'npm',
    args: ['exec', '--', 'playwright', 'test', '--project=chromium', '--workers=1', 'tests/card.spec.ts', '--grep', 'rollback'],
  }]);
});

test('repository CLI keeps checkpoint bounded and release exhaustive', () => {
  assert.deepEqual(resolveDevelopmentSteps('checkpoint'), [
    { command: 'npm', args: ['run', 'test:unit'] },
    { command: 'node', args: ['scripts/ensure-rollup-native.mjs'] },
    { command: 'npm', args: ['run', 'build'] },
  ]);
  assert.deepEqual(resolveDevelopmentSteps('release'), [
    { command: 'npm', args: ['run', 'launch:check'] },
  ]);
  assert.throws(() => resolveDevelopmentSteps('unknown'), /preview, focused, checkpoint, or release/);
});

// The agent policy moved out of AGENTS.md (now a pointer to CLAUDE.md) in the
// 2026-11-03 instruction-file audit; docs/development-workflow.md is its home.
test('agent policy makes the fast loop the default and release work explicit', () => {
  assert.match(workflow, /### Glitch loop[\s\S]*?Use this by default/);
  assert.match(workflow, /glitch loop does not bump `VERSION`/i);
  assert.match(workflow, /glitch loop does not[\s\S]{0,120}flash a card/i);
  assert.match(workflow, /“Ship” keeps its release meaning/);
  assert.match(workflow, /visual-feedback list/i);
});

test('workflow explains exact gates, escalation, and destructive firmware boundary', () => {
  for (const required of [
    'Glitch loop',
    'Checkpoint loop',
    'Release loop',
    '3–10 minutes',
    '10–20 minutes',
    'factory image erases',
    'Never flash a configured card',
    'Tests / gate',
    'Studio build',
    'firmware build',
  ]) {
    assert.match(workflow, new RegExp(required, 'i'), `missing workflow requirement: ${required}`);
  }
});

test('local release covers every browser spec selected by the hosted critical smoke lane', async () => {
  const { scripts } = JSON.parse(await readFile(new URL('lightweaver/package.json', repoRoot), 'utf8'));
  const visited = new Set();
  function specsFor(scriptName) {
    if (visited.has(scriptName)) return [];
    visited.add(scriptName);
    const command = scripts[scriptName];
    assert.equal(typeof command, 'string', `missing npm script: ${scriptName}`);
    const direct = [...command.matchAll(/tests\/[\w/-]+\.spec\.ts/g)].map(match => match[0]);
    const nested = [...command.matchAll(/npm run ([\w:-]+)/g)].flatMap(match => specsFor(match[1]));
    return [...direct, ...nested];
  }
  const releaseSpecs = new Set(specsFor('launch:check'));
  visited.clear();
  const smokeSpecs = new Set([...specsFor('ci:browser-smoke'), ...specsFor('ci:browser-smoke-journeys')]);
  // A card can say Connected while the first tap is lost, or while its
  // restore entry still names the starter. Keep these checks on both paths.
  assert.ok(smokeSpecs.has('tests/first-card-usb.spec.ts'), 'missing first USB / Wi-Fi handoff in critical smoke');
  const missing = [...smokeSpecs].filter(spec => !releaseSpecs.has(spec));
  assert.deepEqual(missing, [], `critical smoke specs missing from local release: ${missing.join(', ')}`);
});
