// The bench runner behind `npm run station:bench`. Everything the outside world
// provides (card HTTP, station check, clock, files, signals) is injected, so
// bench.test.mjs drives the whole run against a fake card.
//
// Order of a run, and what is guaranteed:
//   1. station check: card reachable, named in approval.json. Else stop, plain reason, nothing written.
//   2. read brightness limit and power cap; take a full backup (bench-rig's own readback).
//   3. proofs, one at a time. A proof whose needs are not met is SKIPPED with the reason, never failed.
//   4. cleanup, always (also on Ctrl-C / SIGTERM): stop any stream, put the project back if a proof
//      wrote one, read the card again and compare with the backup, confirm the limits are unchanged.
import { assertBodySafe, compareBackups, reconstructConfigBody, takeBackup, waitForCardToSettle } from '../bench-rig-lib.mjs';
import { BENCH_CARD_ID } from './station-lib.mjs';

export const DEFAULT_BENCH_IP = '192.168.18.70'; // CLAUDE.md: the physical test card's address
export const MAX_STREAM_CHANNEL = 0x20; // dimmest-first rule: no streamed channel above 32/255

// ---------------------------------------------------------------- options --

export function parseBenchArgs(argv, env = {}) {
  const options = { host: '', holdsTestCard: false, only: [], list: false, dryRun: false, outDir: '', help: false, timeoutMs: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`${arg} needs a value.`);
      i += 1;
      return next;
    };
    if (arg === '--host') options.host = value();
    else if (arg === '--i-hold-the-test-card') options.holdsTestCard = true;
    else if (arg === '--only') options.only = value().split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--list') options.list = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--out-dir') options.outDir = value();
    else if (arg === '--timeout') options.timeoutMs = Number(value());
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option ${arg}. Try --help.`);
  }
  if (!options.timeoutMs) options.timeoutMs = Number(env.LW_BENCH_TIMEOUT_MS) || 15000;
  return options;
}

// --host, then LW_BENCH_HOST, then the station's own record (bench.json, then a
// host/ip on the approved card), then the card's stored IP. lightweaver.local is
// last: it can take ~5 s to resolve.
export function resolveHost({ flag = '', env = {}, benchJson = null, approvalJson = null } = {}) {
  if (flag) return flag;
  if (env.LW_BENCH_HOST) return env.LW_BENCH_HOST;
  if (benchJson?.host) return String(benchJson.host);
  const card = Array.isArray(approvalJson?.cards) ? approvalJson.cards.find(c => c?.host || c?.ip) : null;
  if (card) return String(card.host || card.ip);
  return DEFAULT_BENCH_IP;
}

// ----------------------------------------------------------- limits guard --

const BRIGHTNESS_KEY = /^(brightness|lookBrightness|brightnessLimit|brightnessScale|manualBrightness)$/;
const CAP_KEY = /^maxMilliamps$/;

export function readLimits(status, info) {
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    brightnessLimit: num(status?.led?.brightnessLimit) ?? num(status?.brightnessLimit) ?? num(info?.led?.brightnessLimit),
    maxMilliamps: num(status?.led?.maxMilliamps) ?? num(status?.maxMilliamps) ?? num(info?.maxMilliamps),
  };
}

function scan(value, visit, path = '') {
  if (Array.isArray(value)) value.forEach((v, i) => scan(v, visit, `${path}[${i}]`));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'number') visit(k, v, path ? `${path}.${k}` : k);
      else scan(v, visit, path ? `${path}.${k}` : k);
    }
  }
}

// Refuses a write that would raise brightness or the power cap above what the
// card held when the run began, or that streams a pixel brighter than
// MAX_STREAM_CHANNEL. An unknown baseline refuses any such number.
export function createGuard(baseline) {
  return {
    baseline,
    check(path, body) {
      if (path === '/api/stream/frame' && Array.isArray(body?.pixels)) {
        for (const px of body.pixels) {
          const rgb = /^[0-9a-fA-F]{6}$/.test(String(px)) ? [0, 2, 4].map(o => parseInt(String(px).slice(o, o + 2), 16)) : [255, 255, 255];
          if (Math.max(...rgb) > MAX_STREAM_CHANNEL) throw new Error(`Refused: a streamed pixel (${px}) is brighter than the bench limit of ${MAX_STREAM_CHANNEL}/255.`);
        }
      }
      scan(body, (key, value, where) => {
        if (BRIGHTNESS_KEY.test(key)) {
          if (baseline.brightnessLimit === null) throw new Error(`Refused: ${path} sets ${where} (${value}) but the card's brightness limit was not readable.`);
          if (value > baseline.brightnessLimit) throw new Error(`Refused: ${path} sets ${where} ${value}, above the card's brightness limit ${baseline.brightnessLimit}.`);
        } else if (CAP_KEY.test(key)) {
          if (baseline.maxMilliamps === null) throw new Error(`Refused: ${path} sets ${where} (${value}) but the card's power cap was not readable.`);
          if (value > baseline.maxMilliamps) throw new Error(`Refused: ${path} sets ${where} ${value}, above the card's power cap ${baseline.maxMilliamps}.`);
        }
      });
      return true;
    },
  };
}

// ------------------------------------------------------------ proof needs --

export function unmetNeeds(proof, capabilities) {
  const missing = (proof.needs || []).filter(n => !capabilities[n]);
  if (!missing.length) return null;
  const why = {
    hands: 'needs a person at the card',
    usb: 'the bench card is not on this Mac\'s USB',
    'studio-browser': 'no signed-in Studio test browser (npm run station:signin)',
    card: 'the card is not reachable',
  };
  const reason = missing.map(n => why[n] || `needs ${n}`).join('; ');
  return proof.handsInstructions && missing.includes('hands') ? `${reason}. ${proof.handsInstructions}` : reason;
}

// ------------------------------------------------------------------- run --

// deps: { http (createCardHttp shape), stationCheck(host) -> {'bench-lan','bench-approved','bench-usb','test-profile'},
//         proofs[], sleep, now, writeReports(report,text)->paths, writeBackup(backup)->file, proc (EventEmitter + exit), log }
export async function runBench(options, deps) {
  const log = deps.log || (() => {});
  const t0 = deps.now();
  const report = {
    startedAt: new Date(t0).toISOString(), host: options.host, cardId: null, stopped: null,
    preflight: {}, backupFile: null, limits: null, proofs: [], restore: null, summary: null,
  };
  const finish = () => {
    const counts = { pass: 0, fail: 0, skip: 0 };
    for (const p of report.proofs) counts[p.status] += 1;
    const restoreOk = report.restore ? report.restore.ok : true;
    report.summary = { ...counts, restoreOk, ok: !report.stopped && counts.fail === 0 && restoreOk, finishedAt: new Date(deps.now()).toISOString() };
    report.exitCode = report.stopped ? 2 : report.summary.ok ? 0 : 1;
    return report;
  };
  const stop = reason => { report.stopped = reason; return finish(); };

  // 1. station check
  let station;
  try { station = await deps.stationCheck(options.host); } catch (e) { return stop(`station:check could not run (${e.message}).`); }
  report.preflight = station;
  if (!station?.['bench-lan']?.ok) return stop(`The bench card is not reachable at ${options.host}: ${station?.['bench-lan']?.detail || 'no answer'}. Nothing was changed.`);
  if (!station?.['bench-approved']?.ok) return stop(`The bench card is not approved for writes: ${station?.['bench-approved']?.detail || 'no approval'}. Nothing was changed.`);

  // 2. identity, limits, backup (reads only)
  let status;
  try { status = await deps.http.get('/api/status'); } catch (e) { return stop(`GET /api/status failed (${e.message}). Nothing was changed.`); }
  report.cardId = status.cardId || null;
  if (station['bench-lan'].cardId && station['bench-lan'].cardId !== report.cardId) {
    return stop('The card changed between station check and status. Nothing was changed.');
  }
  const approved = station['bench-approved'].cards || [];
  if (!report.cardId || !approved.includes(report.cardId)) {
    return stop(`The card at ${options.host} is ${report.cardId || 'unnamed'}, which is not named in approval.json (${approved.join(', ') || 'none'}). Nothing was changed.`);
  }
  if (report.cardId === BENCH_CARD_ID && !options.holdsTestCard) {
    return stop(`${report.cardId} is the shared physical test card. Say in the session that you hold it, then pass --i-hold-the-test-card. Nothing was changed.`);
  }
  const rigHttp = { get: (_host, path) => deps.http.get(path) };
  const settleDeps = { http: rigHttp, now: deps.now, sleep: deps.sleep };
  const backup = await takeBackup(rigHttp, options.host);
  backup.takenAt = t0; backup.cardId = report.cardId;
  const readable = Object.values(backup.endpoints).filter(e => e.ok).length;
  if (!backup.endpoints['/api/status']?.ok || readable < 2) return stop('The backup could not be taken (status or most endpoints unreadable). Nothing was changed.');
  const info = backup.endpoints['/api/firmware-info']?.body;
  if (backup.endpoints['/api/status'].body?.cardId !== report.cardId || (info?.cardId && info.cardId !== report.cardId)) {
    return stop('The card changed while backing up. Nothing was changed.');
  }
  const limits = readLimits(status, info);
  report.limits = { before: limits, after: null };
  const guard = createGuard(limits);
  report.backupFile = deps.writeBackup(backup);
  log(`backup: ${readable} of ${Object.keys(backup.endpoints).length} endpoints, ${report.backupFile}`);

  // guarded http: every write passes the limits guard and is recorded
  const state = { projectWritten: false, touched: false, aborted: false };
  const cleanups = [];
  const guarded = {
    host: deps.http.host,
    get: path => deps.http.get(path),
    getBytes: path => deps.http.getBytes(path),
    post(path, body = {}) {
      guard.check(path, body);
      state.touched = true;
      if (path === '/api/config') state.projectWritten = true;
      return deps.http.post(path, body);
    },
  };
  const crashBefore = Number(status.crash?.count ?? status.crash?.total ?? 0) || 0;
  const ctx = {
    http: guarded, host: options.host, status0: status, backup, limits, crashBefore,
    sleep: deps.sleep, now: deps.now, log,
    get aborted() { return state.aborted; },
    onCleanup: fn => cleanups.push(fn),
  };

  // 4. cleanup (declared first so signals can use it); runs once, whoever calls it
  let cleanupPromise = null;
  const cleanup = () => {
    cleanupPromise ||= (async () => {
      state.aborted = true;
      for (const fn of cleanups.splice(0).reverse()) { try { await fn(); } catch (e) { log(`cleanup step failed: ${e.message}`); } }
      try {
        if (state.projectWritten) {
          const { body, reason } = reconstructConfigBody(backup);
          if (!body) throw new Error(`a proof wrote the project but the backup cannot be rebuilt (${reason})`);
          assertBodySafe(body, backup);
          // Posted raw: assertBodySafe above already proved it no brighter than the backup.
          const response = await deps.http.post('/api/config', body);
          if (response?.requiresConfirmation || response?.state === 'staged') throw new Error('the card staged a wiring change on restore');
          await waitForCardToSettle(settleDeps, options.host);
        } else if (state.touched) {
          await waitForCardToSettle(settleDeps, options.host, { timeoutMs: 25000 });
        }
        const final = await takeBackup(rigHttp, options.host);
        const diff = compareBackups(backup, final);
        const after = readLimits(final.endpoints['/api/status']?.body, final.endpoints['/api/firmware-info']?.body);
        report.limits.after = after;
        const limitDiff = ['brightnessLimit', 'maxMilliamps'].filter(k => after[k] !== limits[k]).map(k => `${k} ${limits[k]} -> ${after[k]}`);
        const problems = [...diff.map(d => `differs: ${d}`), ...limitDiff.map(d => `limit changed: ${d}`)];
        report.restore = {
          ok: problems.length === 0,
          rewroteProject: state.projectWritten,
          detail: problems.length ? problems.join('; ') : 'every readable endpoint matches the backup; brightness limit and power cap unchanged',
        };
      } catch (e) {
        report.restore = { ok: false, rewroteProject: state.projectWritten, detail: String(e.message || e) };
      }
    })();
    return cleanupPromise;
  };

  let signalName = null;
  const handlers = {};
  if (deps.proc) {
    for (const name of ['SIGINT', 'SIGTERM']) {
      handlers[name] = async () => {
        signalName = signalName || name;
        log(`${name}: stopping and restoring the card`);
        await cleanup();
        report.interrupted = name;
        finish();
        if (deps.onInterrupt) await deps.onInterrupt(report);
        deps.proc.exit(name === 'SIGINT' ? 130 : 143);
      };
      deps.proc.on(name, handlers[name]);
    }
  }

  // 3. proofs
  const capabilities = {
    card: true, hands: false,
    usb: !!station['bench-usb']?.ok, 'studio-browser': !!station['test-profile']?.ok,
  };
  try {
    const wanted = options.only?.length ? deps.proofs.filter(p => options.only.includes(p.id)) : deps.proofs;
    for (const proof of wanted) {
      if (state.aborted) break;
      const entry = { id: proof.id, title: proof.title, needs: proof.needs || [], status: 'pass', detail: '', ms: 0 };
      const why = unmetNeeds(proof, capabilities);
      if (why) { entry.status = 'skip'; entry.detail = why; report.proofs.push(entry); log(`skip  ${proof.id}`); continue; }
      const t = deps.now();
      try {
        const out = await proof.run(ctx);
        if (out?.skip) { entry.status = 'skip'; entry.detail = String(out.skip); }
        else { entry.status = out?.pass ? 'pass' : 'fail'; entry.detail = String(out?.detail ?? ''); }
        entry.ms = Number.isFinite(out?.ms) ? out.ms : deps.now() - t;
      } catch (e) {
        entry.status = 'fail'; entry.detail = `threw: ${String(e.message || e)}`; entry.ms = deps.now() - t;
      }
      report.proofs.push(entry);
      log(`${entry.status}  ${proof.id}`);
    }
  } finally {
    await cleanup();
    if (deps.proc) for (const [name, fn] of Object.entries(handlers)) deps.proc.off(name, fn);
  }
  return finish();
}

// ----------------------------------------------------------------- report --

export function renderText(report) {
  const lines = ['Lightweaver bench run', ''];
  lines.push(`started  ${report.startedAt}`, `host     ${report.host}`, `card     ${report.cardId || 'not identified'}`);
  if (report.backupFile) lines.push(`backup   ${report.backupFile}`);
  lines.push('');
  if (report.stopped) {
    lines.push(`STOPPED  ${report.stopped}`);
    return `${lines.join('\n')}\n`;
  }
  for (const p of report.proofs) {
    lines.push(`${p.status.toUpperCase().padEnd(5)} ${p.id}  ${p.title}${p.status === 'skip' ? '' : `  (${p.ms} ms)`}`);
    if (p.detail) lines.push(`      ${p.detail}`);
  }
  lines.push('');
  if (report.restore) lines.push(`${report.restore.ok ? 'PASS ' : 'FAIL '} restore  ${report.restore.detail}`);
  if (report.interrupted) lines.push(`Interrupted by ${report.interrupted}; the card was restored before exit.`);
  const s = report.summary;
  lines.push('', `${s.pass} passed, ${s.fail} failed, ${s.skip} skipped. Restore ${s.restoreOk ? 'verified' : 'NOT verified'}. ${s.ok ? 'GREEN' : 'RED'}`);
  return `${lines.join('\n')}\n`;
}
