#!/usr/bin/env node
// Makes the card test page: one file that opens in Chrome or Edge, with the test
// versions of the card software inside. Guide: docs/firmware-return.md.
//
//   node scripts/test-station/card-test-page/build.mjs --parts <folder> --out <file.html>
//
// The folder holds before, crash, hang, check, later and good as <name>.bin or
// <name>.bin.gz: the firmware.bin of each environment in platformio.ini.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { CASES } from './run.mjs';

const arg = name => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? '' : process.argv[at + 1]; };
const [folder, out] = [arg('parts'), arg('out')];
if (!folder || !out) { console.error('Needs --parts <folder> and --out <file.html>.'); process.exit(2); }
const studio = resolve(import.meta.dirname, '../../../lightweaver');
const { build } = createRequire(join(studio, 'package.json'))('esbuild');

const { outputFiles: [script] } = await build({
  entryPoints: [join(import.meta.dirname, 'page.mjs')], bundle: true, write: false, format: 'esm', minify: true,
  target: 'chrome110', nodePaths: [join(studio, 'node_modules')], logLevel: 'warning',
  define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env': '{}' },
});
const parts = CASES.map(({ id }) => {
  const packed = join(folder, `${id}.bin.gz`);
  const plain = existsSync(packed) ? gunzipSync(readFileSync(packed)) : readFileSync(join(folder, `${id}.bin`));
  if (plain[0] !== 0xe9 || plain.length > 0x640000) throw new Error(`${id} is not card software.`);
  const sum = createHash('sha256').update(plain).digest('hex');
  return `<script type="text/plain" id="part-${id}" data-sha256="${sum}">${gzipSync(plain, { level: 9 }).toString('base64')}</script>`;
});
const fill = { BUILD: arg('build') || 'dev', PARTS: parts.join('\n'), SCRIPT: script.text.replaceAll('</script', '<\\/script') };
writeFileSync(out, readFileSync(join(import.meta.dirname, 'page.html'), 'utf8').replace(/%(BUILD|PARTS|SCRIPT)%/g, (_, name) => fill[name]));
console.log(`${out}: ${(readFileSync(out).length / 1e6).toFixed(1)} MB`);
