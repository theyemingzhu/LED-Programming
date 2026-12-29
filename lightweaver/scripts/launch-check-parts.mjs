// The canonical serial gate remains npm run launch:check. Expand just its
// independent browser groups. Keep the build, staging, verification and
// firmware chain together, in order. A lane name never supplies a command.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chainCommands, chainPart } from './run-chain-part.mjs';

export function launchParts(scripts) {
  const required = name => {
    const commands = chainCommands(scripts[name]);
    if (!commands.length) throw new Error('Missing launch commands for ' + name);
    return commands;
  };
  const gate = required('launch:check').flatMap(command =>
    command === 'npm run launch:source' ? required('launch:source') : command);
  const parts = { source: [] };
  const split = (prefix, command, count) => {
    // File-level Playwright sharding preserves each file's order and
    // one worker per machine. Never split the card-state matrix file.
    if (!/^playwright test tests\/.* --project=chromium --workers=1$/.test(command) ||
      /--shard|--fully-parallel|--pass-with-no-tests/.test(command)) throw new Error('Review the ' + prefix + ' browser command');
    for (let n = 1; n <= count; n++) parts[prefix + n] = [command + ' --shard=' + n + '/' + count];
  };
  for (const command of gate) {
    if (command === 'npm run test:release-ui') {
      const [main, ...remaining] = required('test:release-ui');
      split('ui', main, 8);
      parts.matrix = remaining;
    } else if (command === 'npm run test:projects:browser') {
      const [projects, ...extra] = required('test:projects:browser');
      if (extra.length) throw new Error('Review the additional project checks');
      split('projects', projects, 2);
    } else if (command === 'npm run ci:browser-regression') {
      for (let n = 1; n <= 3; n++) parts['regression' + n] = chainPart(scripts['ci:browser-regression'], n, 3);
    } else parts.source.push(command);
  }
  if (Object.keys(parts).length !== 15 || Object.values(parts).some(commands => !commands.length)) {
    throw new Error('Incomplete exhaustive launch plan');
  }
  return parts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const parts = launchParts(scripts);
  const lane = process.argv[2];
  if (!Object.hasOwn(parts, lane) || process.argv.length !== 3) throw new Error('Unknown exhaustive launch lane');
  for (const command of parts[lane]) {
    console.log('\n> ' + command);
    const result = spawnSync(command, { shell: true, stdio: 'inherit' });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
