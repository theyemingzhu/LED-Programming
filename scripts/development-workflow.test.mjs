import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { quickCases } from './lightweaver-feedback.mjs';

const repoRoot = new URL('../', import.meta.url);
const developmentCli = await import('./lightweaver-dev.mjs').catch(() => ({}));
const { resolveDevelopmentSteps } = developmentCli;
const workflow = await readFile(new URL('docs/development-workflow.md', repoRoot), 'utf8').catch(() => '');

test('quick runs isolate one failure or run the independent practice checks together', async () => {
  const [pair] = resolveDevelopmentSteps('quick');
  assert.equal(pair.command, 'node');
  assert.ok(pair.args.includes('tests/cards-bar.spec.ts'));
  assert.match(pair.args[pair.args.indexOf('--grep') + 1], /quick two-card check/);
  const actions = [...quickCases.keys()];
  const guide = await readFile(new URL('docs/workflows/quick-card-checks.md', repoRoot), 'utf8');
  const documented = [...guide.matchAll(/^\| `(\w+)` \|/gm)].map(match => match[1]);
  assert.deepEqual(documented.sort(), [...actions, 'parallel', 'next', 'report'].sort());
  const [mixed] = resolveDevelopmentSteps('quick', ['mixed']);
  assert.ok(mixed.args.includes('tests/pattern-preview-recovery.spec.ts'));
  assert.equal(mixed.args[mixed.args.indexOf('--grep') + 1], 'a playing Forge and Ocean preview recovers after two attached stalls');
  const [copies] = resolveDevelopmentSteps('quick', ['copies']);
  assert.ok(copies.args.includes('tests/cards-bar.spec.ts'));
  const selectedCopy = new RegExp(copies.args[copies.args.indexOf('--grep') + 1]);
  const bar = await readFile(new URL('lightweaver/tests/cards-bar.spec.ts', repoRoot), 'utf8');
  const matches = bar.split('\n').filter(line => line.startsWith('test(') && selectedCopy.test(line));
  assert.equal(matches.length, 1);
  assert.match(matches[0], /a tab returns to the verified reconstruction when the same drawing has older browser, online and layout copies/);
  const [latest] = resolveDevelopmentSteps('quick', ['latest']);
  assert.ok(latest.args.includes('tests/comp-replay-wait.spec.ts'));
  assert.equal(latest.args[latest.args.indexOf('--grep') + 1], 'switching comps during a quiet wiring check');
  for (const name of [...actions, 'parallel']) {
    const [job] = resolveDevelopmentSteps('quick', [name]);
    assert.equal(job.env.LW_ALLOW_PHYSICAL_CARD, '0');
    assert.equal(job.env.LW_PRACTICE_TIMING, 'fast');
    assert.deepEqual(job.args.filter(arg => arg.startsWith('--retries=')), ['--retries=0']);
    assert.deepEqual(job.args.filter(arg => arg.startsWith('--trace=')), [
      name === 'parallel' ? '--trace=off' : '--trace=retain-on-failure',
    ]);
    assert.equal(job.env.LW_QUICK_ACTION, name);
    assert.ok(job.args.includes(name === 'parallel' ? '--workers=3' : '--workers=1'));
    assert.ok(job.args.includes('--config=tests/quick-playwright.config.ts'));
    assert.ok(job.args.some(arg => arg.startsWith('--output=test-results/quick-')));
    assert.ok(!job.args.includes('--pass-with-no-tests'));
  }
  const [shared] = resolveDevelopmentSteps('quick', ['shared']);
  const filter = new RegExp(shared.args[shared.args.indexOf('--grep') + 1]);
  const title = 'quick return to the shared composition keeps the other card’s edit off this card until a new press';
  assert.ok(shared.args.includes('tests/cards-bar.spec.ts'));
  assert.ok(filter.test(title + ' (saved)'));
  assert.ok(!filter.test(title) && !filter.test(title + ' (control only)') && !filter.test(title + ' saved'));
  const config = await readFile(new URL('lightweaver/tests/quick-playwright.config.ts', repoRoot), 'utf8');
  assert.match(config, /screenshot:\s*'only-on-failure'/);
  assert.match(config, /webServer: \{ \.\.\.base.webServer, cwd: fileURLToPath\(new URL\('\.\.', import.meta.url\)\)/, 'Quick checks must serve Studio from the app root');
  const [parallel] = resolveDevelopmentSteps('quick', ['parallel']);
  const files = [...quickCases.values()].map(([file]) => 'tests/' + file + '.spec.ts');
  assert.deepEqual(parallel.args.filter(arg => arg.endsWith('.spec.ts')), [...new Set(files)]);
  const filters = actions.map(name => {
    const [job] = resolveDevelopmentSteps('quick', [name]);
    return job.args[job.args.indexOf('--grep') + 1];
  });
  assert.equal(new Set(filters).size, actions.length);
  assert.equal(parallel.args[parallel.args.indexOf('--grep') + 1], filters.join('|'));
  assert.throws(() => resolveDevelopmentSteps('quick', ['--headed']));
  assert.throws(() => resolveDevelopmentSteps('quick', ['usb', '--retries=1']));
  assert.throws(() => resolveDevelopmentSteps('quick', ['constructor']));
});

for (const [name, file, title] of [
  ['opening', 'pattern-preview-recovery', 'an initially hidden Layout gets its first picture on activation without Retry'],
  ['replies', 'comp-follow-recovery', 'Recent check distinguishes a lost reply while the same preview is warming up again'],
  ['intervals', 'comp-follow-recovery', 'Recent check retains earlier unconfirmed attempts when the first layout commit restarts the preview'],
  ['history', 'comp-follow-recovery', 'Layout Undo after closing Control following Check colors resumes only the intended edit'],
  ['cable', 'first-card-usb', 'a delayed Wi-Fi return leaves the other remembered card’s authorized USB port closed'],
  ['reload', 'first-card-usb', 'an unattended Studio update does not open an authorized USB cable absent from the card list'],
  ['panes', 'patterns-panes', 'the wood preview stays painted after the dock loses one scrollbar of height'],
  ['boot', 'card-home-crash', 'Recent check separates this boot from an older crash without taking control'],
  ['misses', 'cards-bar', 'Control remembers failed inactive tab lookups before the first reading without granting control'],
  ['mood', 'cards-bar', 'All refuses a live-only mood after Look again when the cards share a saved look'],
]) test('quick ' + name + ' selects only its regression in a shared spec', async () => {
  const [job] = resolveDevelopmentSteps('quick', [name]);
  const spec = 'tests/' + file + '.spec.ts';
  assert.deepEqual(job.args.filter(arg => arg.endsWith('.spec.ts')), [spec]);
  const grep = job.args[job.args.indexOf('--grep') + 1];
  assert.equal(grep, title);
  const source = await readFile(new URL('lightweaver/' + spec, repoRoot), 'utf8');
  assert.equal(source.split(title).length - 1, 1);
});

test('quick memory selects the lost reply once and leaves other delayed faults to the full suite', () => {
  const [job] = resolveDevelopmentSteps('quick', ['memory']);
  assert.deepEqual(job.args.filter(arg => arg.endsWith('.spec.ts')), ['tests/cards-bar.spec.ts']);
  const filter = new RegExp(job.args[job.args.indexOf('--grep') + 1]);
  assert.deepEqual(['lost reply', 'new boot', 'different look'].filter(fault =>
    filter.test('a group keeps its verified memory after a delayed read with a ' + fault)), ['lost reply']);
});

test('quick refresh runs the Patterns readback case once and leaves Layout to the full suite', () => {
  const [job] = resolveDevelopmentSteps('quick', ['refresh']);
  assert.deepEqual(job.args.filter(arg => arg.endsWith('.spec.ts')), ['tests/comp-follow-recovery.spec.ts']);
  const filter = new RegExp(job.args[job.args.indexOf('--grep') + 1]);
  const title = ' defers a Studio update through the quiet save and its editable readback';
  assert.ok(filter.test('Patterns' + title));
  assert.ok(!filter.test('Layout' + title));
});

test('the local release runs each unfiltered desktop spec once', async () => {
  const release = JSON.parse(await readFile(new URL('lightweaver/package.json', repoRoot), 'utf8')).scripts['test:release-ui'];
  const seen = new Set();
  const duplicates = [];
  for (const command of release.split(' && ')) {
    if (!command.includes('--project=chromium') || command.includes('--grep') || command.includes('--config')) continue;
    for (const file of command.split(/\s+/).filter(a => a.endsWith('.spec.ts'))) {
      if (seen.has(file)) duplicates.push(file);
      seen.add(file);
    }
  }
  assert.ok(seen.has('tests/first-card-usb.spec.ts') && seen.has('tests/slow-card-lights-strip-count.spec.ts'));
  assert.ok(seen.has('tests/card-control-stability.spec.ts'), 'Check that changing card names or owners cannot move a control during a click');
  const journeys = JSON.parse(await readFile(new URL('lightweaver/package.json', repoRoot), 'utf8')).scripts['ci:browser-smoke-journeys'];
  assert.ok(journeys.split(/\s+/).includes('tests/card-control-stability.spec.ts'), 'Test the card controls during branch review');
  assert.ok(seen.has('tests/card-layout-backup.spec.ts'), 'The offline layout recovery must run in the release suite');
  assert.ok(seen.has('tests/pattern-preview-recovery.spec.ts'), 'Check a stalled mixed preview in a real browser during release');
  assert.equal(duplicates.length, 0, 'Repeated desktop specs: ' + duplicates.length + ' including ' + duplicates.slice(0, 3).join(', '));
});

test('the checkpoint runs the repair history regressions', async () => {
  const command = JSON.parse(await readFile(new URL('lightweaver/package.json', repoRoot), 'utf8')).scripts['test:unit'];
  assert.ok(command.split(/\s+/).includes('../scripts/lightweaver-feedback.test.mjs'));
  for (const file of [
    'src/components/layout/shared/CardPushControl.test.js',
    'src/components/card/controllerFrameTimes.test.js',
    'src/components/topbar/compPreviewStatus.test.js',
    'src/v3/compReplayWait.test.js',
  ]) {
    assert.ok(command.split(/\s+/).includes(file), 'Include the card control check ' + file);
  }
});

test('every quick spec also runs exactly once in the UI release suite', async () => {
  const release = JSON.parse(await readFile(new URL('lightweaver/package.json', repoRoot), 'utf8')).scripts['test:release-ui'];
  const [job] = resolveDevelopmentSteps('quick', ['parallel']);
  const files = job.args.filter(value => value.endsWith('.spec.ts'));
  assert.ok(files.length);
  assert.deepEqual(files.filter(file => release.split(/\s+/).filter(value => value === file).length !== 1), []);
});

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
