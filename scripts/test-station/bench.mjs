#!/usr/bin/env node
// One bench command: every real-card proof, pass/fail per item.
//
//   npm run station:bench -- --i-hold-the-test-card
//   npm run station:bench -- --host 192.168.18.70 --i-hold-the-test-card
//   npm run station:bench -- --list
//   npm run station:bench -- --only card-status,wall-check --i-hold-the-test-card
//
// Options:
//   --host <addr>            card address (default: LW_BENCH_HOST, then bench.json / approval.json
//                            in ~/.lightweaver-test-station, then 192.168.18.70; the stored IP is
//                            preferred because lightweaver.local can take ~5 s to resolve)
//   --i-hold-the-test-card   required for lw-b0fe81f61b44 (one session at a time)
//   --only <id,id>           run only these proofs
//   --list                   print the proofs and what each needs, touch nothing
//   --dry-run                print the plan, touch nothing
//   --timeout <ms>           per-request wait (default 15000)
//   --out-dir <dir>          reports (default ~/.lightweaver-test-station/bench-reports)
//
// Runs station:check first and stops with a plain reason when the card is not
// reachable or not approved. Backs the card up before any write and restores
// and verifies it at the end, also on failure and on Ctrl-C. Never raises
// brightness or the power cap. Exit 0 green, 1 a proof or the restore failed,
// 2 stopped before touching the card.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createCardHttp } from './bench-http.mjs';
import { parseBenchArgs, renderText, resolveHost, runBench } from './bench-lib.mjs';
import { PROOFS } from './bench-proofs/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const STATION_DIR = process.env.LW_STATION_DIR || join(homedir(), '.lightweaver-test-station');

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function stationCheck(host, timeoutMs) {
  const run = spawnSync(process.execPath, [join(here, 'station-check.mjs'), '--json', '--bench-only'], {
    encoding: 'utf8', timeout: 90000,
    env: { ...process.env, LW_BENCH_HOST: host, LW_BENCH_TIMEOUT_MS: String(timeoutMs), LW_STATION_DIR: STATION_DIR },
  });
  if (run.status !== 0) throw new Error((run.stderr || run.error?.message || 'station-check failed').trim().split('\n').pop());
  return JSON.parse(run.stdout);
}

async function main(argv) {
  const options = parseBenchArgs(argv, process.env);
  if (options.help) {
    process.stdout.write(`${readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 28).map(l => l.replace(/^\/\/ ?/, '')).join('\n')}\n`);
    return 0;
  }
  if (options.list) {
    for (const p of PROOFS) process.stdout.write(`${p.id.padEnd(22)} needs ${(p.needs || []).join(', ') || 'nothing'}  ${p.title}\n`);
    return 0;
  }
  options.host = resolveHost({ flag: options.host, env: process.env, benchJson: readJson(join(STATION_DIR, 'bench.json')), approvalJson: readJson(join(STATION_DIR, 'approval.json')) });
  if (options.dryRun) {
    process.stdout.write(`Plan: station:check, back up ${options.host}, run ${PROOFS.map(p => p.id).join(', ')}, restore and verify.\nDry run: nothing was touched.\n`);
    return 0;
  }

  const outDir = resolve(options.outDir || join(STATION_DIR, 'bench-reports'));
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const writeReports = report => {
    const base = join(outDir, stamp);
    writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(`${base}.txt`, renderText(report));
    return base;
  };

  const report = await runBench(options, {
    http: createCardHttp(options.host, { timeoutMs: options.timeoutMs }),
    stationCheck: host => stationCheck(host, options.timeoutMs),
    proofs: PROOFS,
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    now: () => Date.now(),
    writeBackup: backup => {
      const file = join(outDir, `backup-${backup.cardId}-${stamp}.json`);
      writeFileSync(file, `${JSON.stringify(backup, null, 2)}\n`);
      return file;
    },
    proc: process,
    // On Ctrl-C the report is written before the process exits.
    onInterrupt: r => { writeReports(r); process.stdout.write(renderText(r)); },
    log: line => process.stderr.write(`  ${line}\n`),
  });
  const base = writeReports(report);
  process.stdout.write(`\n${renderText(report)}\nReports: ${base}.json, ${base}.txt\n`);
  return report.exitCode;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => {
    process.stderr.write(`\n${error?.message || error}\n\n`);
    process.exit(1);
  });
}
