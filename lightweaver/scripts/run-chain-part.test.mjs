import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chainCommands, chainPart } from './run-chain-part.mjs';

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;

test('every command of a chain lands in exactly one part', () => {
  const chain = 'a && b && c && d && e && f && g';
  const parts = [1, 2, 3].map(part => chainPart(chain, part, 3));
  assert.deepEqual(parts, [['a', 'd', 'g'], ['b', 'e'], ['c', 'f']]);
  assert.deepEqual(parts.flat().sort(), chainCommands(chain).sort());
});

test('a single part is the whole chain, and a part out of range is refused', () => {
  assert.deepEqual(chainPart('a && b', 1, 1), ['a', 'b']);
  assert.throws(() => chainPart('a && b', 0, 3), RangeError);
  assert.throws(() => chainPart('a && b', 4, 3), RangeError);
});

test('splitting the browser smoke chain loses nothing and leaves no part empty', () => {
  const chain = scripts['ci:browser-smoke'];
  for (const count of [3, 5]) {
    const parts = Array.from({ length: count }, (_, i) => chainPart(chain, i + 1, count));
    assert.deepEqual(parts.flat().sort(), chainCommands(chain).sort());
    for (const part of parts) assert.ok(part.length > 0);
  }
  assert.equal(scripts['ci:browser-smoke:part'], 'node scripts/run-chain-part.mjs ci:browser-smoke');
});

test('all thirteen browser jobs share the work and the long suites run separately', () => {
  for (const workflow of ['branch-tests.yml', 'test.yml']) {
    const source = readFileSync(new URL('../../.github/workflows/' + workflow, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const critical = source.slice(source.indexOf('  browser:\n'), source.indexOf('  browser_journeys:\n'));
    const journeys = source.slice(source.indexOf('  browser_journeys:\n'), source.indexOf('  browser_windowless:\n'));
    assert.match(critical, /part: \[1, 2, 3\]/);
    assert.match(critical, /ci:browser-smoke:part -- \$\{\{ matrix.part \}\}\/3/);
    assert.match(critical, /if: matrix.part == 3[\s\S]*?npm run ci:pr-lane-node-specs/);
    assert.match(journeys, /shard: \[1, 2, 3, 4, 5, 6, 7, 8, 9, 10\]/);
    assert.match(journeys, /for pass in --grep-invert --grep; do/);
    assert.match(journeys, /ci:browser-smoke-journeys -- --fully-parallel --shard \$\{\{ matrix.shard \}\}\/10 "\$pass"/);
  }
  const parts = [1, 2, 3].map(part => chainPart(scripts['ci:browser-smoke'], part, 3).join(' '));
  const slowSpecs = ['layout-live-lights', 'layout-layers-panel', 'fresh-install-usb-wifi'];
  for (const part of parts) assert.equal(slowSpecs.filter(name => part.includes(name + '.spec.ts')).length, 1);
});

test('every critical browser command keeps its own first failure, even after a passing retry', async () => {
  const { smokeResultCommand } = await import('./run-chain-part.mjs');
  const count = new Set();
  for (const part of [1, 2, 3]) {
    const commands = chainPart(scripts['ci:browser-smoke'], part, 3);
    for (const [index, command] of commands.entries()) {
      const folder = `test-results/smoke-${part}-${index + 1}`;
      const forward = command === 'npm run test:client:browser' ? ' --' : '';
      assert.ok(forward || command.startsWith('playwright test '), command);
      assert.equal(smokeResultCommand(command, part, index), command + forward + ' --output=' + folder);
      assert.ok(!count.has(folder));
      count.add(folder);
    }
  }
  assert.equal(count.size, chainCommands(scripts['ci:browser-smoke']).length);
  for (const file of ['branch-tests.yml', 'test.yml']) {
    const yaml = readFileSync(new URL('../../.github/workflows/' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const job = yaml.split('\n  browser:')[1].split('\n  browser_journeys:')[0];
    assert.ok(job.includes("if: success() && hashFiles('lightweaver/test-results/**/trace.zip') != ''"), file);
    assert.match(job, /name: browser-retry-.*matrix\.part.*github\.run_attempt/);
    assert.match(job, /path: \|\s+lightweaver\/test-results\/\*\*\/trace\.zip\s+lightweaver\/test-results\/\*\*\/error-context\.md/);
    assert.match(job, /if: failure\(\)[\s\S]*name: browser-failure-[\s\S]*path: lightweaver\/test-results\//);
  }
});
