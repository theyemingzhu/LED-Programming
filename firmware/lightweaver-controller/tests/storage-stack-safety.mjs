import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const source = await readFile(join(here, '../src/LightweaverStorage.cpp'), 'utf8');

assert.equal(
  /RuntimeConfig\s+parsed\s*;/.test(source),
  false,
  'saveRuntimeConfigJson must not allocate a full RuntimeConfig on the loopTask stack',
);

const resetMatch = source.match(/void\s+resetConfig\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/);
assert.ok(resetMatch, 'resetConfig implementation should be present');
assert.equal(
  /RuntimeConfig\s*\(/.test(resetMatch[1]),
  false,
  'resetConfig must reset fields in place instead of assigning a temporary RuntimeConfig',
);

// The parse temporary is the biggest short-lived object the card makes. It
// comes from PSRAM (lwNewLarge), never the stack and never a plain internal new,
// and it is handed to the live config by move so its tables are not copied.
assert.equal(/new \(std::nothrow\) RuntimeConfig/.test(source), false,
  'project parse temporaries must come from lwNewLarge (PSRAM), not internal new');
assert.equal(/config = \*parsed;/.test(source), false,
  'the parse temporary must be moved into the live config, not deep-copied');
