import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nodeToolEnvironment, resolveNodeToolCommand } from './node-tool-command.mjs';
import { chooseCheck, historyFile, quickCases, readRuns, summarizeRuns } from './lightweaver-feedback.mjs';

const lightweaverRoot = fileURLToPath(new URL('../lightweaver/', import.meta.url));

function quickStep(extras) {
  const [name = 'pair'] = extras;
  const together = name === 'parallel';
  if (extras.length > 1 || (!together && !quickCases.has(name))) {
    throw new Error('Choose ' + [...quickCases.keys()].join(', ') + ' or parallel.');
  }
  const selected = together ? [...quickCases.values()] : [quickCases.get(name)];
  const files = [...new Set(selected.map(([file]) => 'tests/' + file + '.spec.ts'))];
  return {
    command: 'node',
    args: [
      'node_modules/@playwright/test/cli.js', 'test', '--config=tests/quick-playwright.config.ts',
      '--project=chromium', '--reporter=list,../scripts/lightweaver-feedback.mjs', '--retries=0',
      // Capturing three traces at once can exhaust the timing budget for
      // startup. Keep screenshots, then trace an isolated reproduction.
      together ? '--trace=off' : '--trace=retain-on-failure',
      '--output=test-results/quick-' + name,
      ...(together ? ['--workers=3', '--fully-parallel', '--max-failures=0'] : ['--workers=1', '--max-failures=1']),
      // Match the same literal words the result reporter uses, including parentheses.
      ...files, '--grep', selected.map(([, title]) => title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
    ],
    env: { LW_ALLOW_PHYSICAL_CARD: '0', LW_PRACTICE_TIMING: 'fast', LW_QUICK_ACTION: name, LW_QUICK_MODE: together ? 'parallel' : 'single' },
  };
}

export function resolveDevelopmentSteps(mode, extraArguments = []) {
  const extras = extraArguments.map(value => String(value));
  if (mode === 'quick') return [quickStep(extras)];
  if (mode === 'preview') {
    return [{
      command: 'npm',
      args: ['run', 'dev', '--', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
    }];
  }
  if (mode === 'focused') {
    return [{
      command: 'npm',
      args: [
        'exec', '--', 'playwright', 'test', '--project=chromium', '--workers=1',
        ...extras,
      ],
    }];
  }
  if (mode === 'checkpoint') {
    return [
      { command: 'npm', args: ['run', 'test:unit'] },
      { command: 'node', args: ['scripts/ensure-rollup-native.mjs'] },
      { command: 'npm', args: ['run', 'build'] },
    ];
  }
  if (mode === 'release') {
    return [{ command: 'npm', args: ['run', 'launch:check'] }];
  }
  throw new Error(
    'Quick checks use quick. Choose preview, focused, checkpoint, or release. Example: '
      + 'node scripts/lightweaver-dev.mjs focused tests/card-control-drawer.spec.ts',
  );
}

export function runDevelopmentMode(mode, extraArguments = []) {
  if (mode === 'quick' && extraArguments.length === 1 && ['next', 'report'].includes(extraArguments[0])) {
    const history = readRuns();
    const diff = spawnSync('git', ['diff', '--name-only', 'HEAD', '--'], {
      encoding: 'utf8', cwd: lightweaverRoot, windowsHide: true,
    });
    const surface = process.env.LW_TEST_ROOT ? 'built' : 'preview';
    const next = chooseCheck(history.filter(row => row.surface === surface), diff.status === 0 ? diff.stdout.split(/\r?\n/) : []);
    if (extraArguments[0] === 'report') {
      console.log(summarizeRuns(history));
      console.log('History file', historyFile);
      console.log('Suggested check', next);
      return 0;
    }
    console.log('Selected check', next);
    extraArguments = [next];
  }
  for (const step of resolveDevelopmentSteps(mode, extraArguments)) {
    const invocation = resolveNodeToolCommand(step.command, step.args);
    const result = spawnSync(invocation.command, invocation.args, {
      cwd: lightweaverRoot,
      stdio: 'inherit',
      env: { ...nodeToolEnvironment(), ...step.env },
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.signal) return 1;
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

function main() {
  const [mode = '', ...extraArguments] = process.argv.slice(2);
  try {
    process.exitCode = runDevelopmentMode(mode, extraArguments);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
