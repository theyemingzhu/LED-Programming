// A recording and a shape position table must survive the whole upload: begin,
// every chunk, commit, read back. This compiles the shipped
// LightweaverMedia.cpp against small host stand-ins and posts real requests to
// its own handler.
//
// Why: from firmware 1.3.0 to 1.5.0 commit worked out the kind of file from the
// temporary name the bytes sit under (/sequences/.upload-staging.tmp), which is
// neither kind, so every card refused every recording with 422. The source-text
// tests pinned that exact line and stayed green.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const root = resolve(import.meta.dirname, '..');
const host = resolve(import.meta.dirname, 'media-upload-host');
const json = resolve(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src');
assert.ok(existsSync(join(json, 'ArduinoJson.h')), 'run pio build first to install the pinned ArduinoJson dependency');

function recording() {
  const pixels = 41, frames = 48;
  const bytes = Buffer.alloc(64 + pixels * 3 * frames, 0);
  bytes.write('LWSEQ1', 0, 'latin1');
  bytes.writeUInt16LE(1, 8); bytes.writeUInt16LE(1, 10);
  bytes.writeUInt32LE(pixels, 12); bytes.writeUInt32LE(frames, 16);
  bytes.writeUInt16LE(24, 20); bytes.writeUInt16LE(3, 22);
  bytes.write('LWOP', 24, 'latin1'); bytes[28] = 1; bytes[29] = 1;
  bytes.writeUInt16LE(18, 32); bytes.writeUInt16LE(pixels, 34);
  for (let at = 64; at < bytes.length; at++) bytes[at] = (at * 7) & 255;
  return bytes;
}
function positions() {
  const bytes = Buffer.alloc(32 + 41 * 4, 0);
  bytes.write('LWPOS\x01', 0, 'latin1');
  bytes.writeUInt16LE(41, 6);
  for (let at = 32; at < bytes.length; at++) bytes[at] = (at * 5) & 255;
  return bytes;
}
const asset = (bytes, folder, suffix) => {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { sha256, bytes: bytes.length, file: `/${folder}/${sha256}.${suffix}` };
};

const identity = { cardId: 'lw-host', bootId: 'boot-1', ownerSessionId: 'session-1',
  operationGeneration: 1, expectedHead: 'head-1', capability: 'host-token' };

async function upload(binary, store, bytes, declared) {
  const card = spawn(binary, [store], { stdio: ['pipe', 'pipe', 'pipe'] });
  let files = '';
  card.stderr.on('data', data => { files += data; });
  const closed = new Promise(done => card.on('close', done));
  const replies = createInterface({ input: card.stdout })[Symbol.asyncIterator]();
  const post = async (path, body) => {
    card.stdin.write(`${path} ${JSON.stringify({ ...identity, ...body })}\n`);
    const { value, done } = await replies.next();
    assert.ok(!done, `the card stopped answering at ${path}: ${files}`);
    return { status: Number(value.slice(0, 3)), body: JSON.parse(value.slice(4)) };
  };
  const batch = await post('/api/media/begin', { assets: [declared] });
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  const { batchId, chunkBytes } = batch.body;
  const begun = await post('/api/media/begin', { batchId, ...declared });
  assert.equal(begun.status, 200, JSON.stringify(begun.body));
  const { uploadId } = begun.body;
  for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
    const data = bytes.subarray(offset, offset + chunkBytes).toString('base64');
    const chunk = await post('/api/media/chunk', { batchId, uploadId, offset, data });
    assert.equal(chunk.status, 200, JSON.stringify(chunk.body));
  }
  const commit = await post('/api/media/commit', { batchId, uploadId });
  const read = commit.status === 200
    ? await post('/api/media/read', { batchId, uploadId, file: declared.file }) : null;
  // The same file again: the card already holds it and says so.
  const again = commit.status === 200 ? await post('/api/media/begin', { batchId, ...declared }) : null;
  card.stdin.end();
  await closed;
  return { commit, read, again, files: files.trim().split(' ').slice(1) };
}

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-media-upload-'));
try {
  const binary = resolve(temp, 'media-upload');
  const common = ['-std=c++17', '-Wall', '-Wextra', '-Wno-parentheses', '-I', host,
    '-I', resolve(import.meta.dirname, 'host-stubs'), '-I', resolve(root, 'src'), '-I', json,
    '-DARDUINOJSON_ENABLE_ARDUINO_STRING=1', '-DLW_MAX_PIXELS=65535'];
  const build = (source, name, ...flags) => {
    execFileSync('c++', [...common, ...flags, '-c', source, '-o', resolve(temp, name)], { stdio: 'inherit' });
    return resolve(temp, name);
  };
  const objects = [
    build(resolve(root, 'src/LightweaverMedia.cpp'), 'media.o', '-DARDUINO_ARCH_ESP32'),
    build(resolve(root, 'src/LightweaverOwnerCapability.cpp'), 'owner.o'),
    build(resolve(root, 'src/LightweaverShapePatterns.cpp'), 'shapes.o'),
    build(resolve(host, 'upload.cpp'), 'upload.o', '-DARDUINO_ARCH_ESP32'),
  ];
  execFileSync('c++', [...objects, '-o', binary], { stdio: 'inherit' });

  const good = [['recording', recording(), 'sequences', 'lwseq'], ['position table', positions(), 'positions', 'lwpos']];
  for (const store of ['flash', 'sd']) {
    for (const [label, bytes, folder, suffix] of good) {
      const declared = asset(bytes, folder, suffix);
      const result = await upload(binary, store, bytes, declared);
      const where = `${label} on ${store}`;
      assert.equal(result.commit.status, 200, `${where}: commit answered ${JSON.stringify(result.commit)}`);
      assert.equal(result.commit.body.sha256, declared.sha256, where);
      assert.equal(result.read.status, 200, `${where}: ${JSON.stringify(result.read)}`);
      assert.equal(result.read.body.sha256, declared.sha256, where);
      assert.equal(result.again.body.alreadyPresent, true, where);
      assert.deepEqual(result.files, [declared.file], `${where}: only the finished file is left`);
    }
  }
  // Still refused at commit: bytes that are not the declared kind of file.
  for (const [label, bytes, folder, suffix] of [
    ['noise named as a recording', Buffer.alloc(5000, 7), 'sequences', 'lwseq'],
    ['a recording named as a position table', recording(), 'positions', 'lwpos'],
    ['noise named as a position table', Buffer.alloc(196, 7), 'positions', 'lwpos'],
  ]) {
    const declared = asset(bytes, folder, suffix);
    const result = await upload(binary, 'flash', bytes, declared);
    assert.equal(result.commit.status, 422, `${label}: ${JSON.stringify(result.commit)}`);
    assert.ok(!result.files.includes(declared.file), `${label} must not become playable`);
  }
  // The daily check brings a position table in by itself, through the same checks.
  const install = (bytes, sha256, before = '') => {
    const run = spawnSync(binary, [], { encoding: 'utf8', input: before + `table ${sha256} ${bytes.toString('hex')}\n`.repeat(2) });
    return { answers: run.stdout.trim().split('\n').map((line) => Number(line.slice(0, 3))), files: run.stderr.trim().split(' ').slice(1) };
  };
  const table = positions();
  const own = asset(table, 'positions', 'lwpos');
  assert.deepEqual(install(table, own.sha256), { answers: [200, 200], files: ['/lw-check/file0', own.file] });
  assert.deepEqual(install(table, own.sha256, `damage ${own.file}\n`), { answers: [200, 200], files: ['/lw-check/file0', own.file] },
    'a damaged table is replaced by the whole one');
  assert.deepEqual(install(table, 'a'.repeat(64)), { answers: [422, 422], files: ['/lw-check/file0', '/lw-check/table.tmp'] },
    'a wrong hash never reaches /positions; the copy stays in the staging place, which is cleared as a whole');
  const noise = Buffer.alloc(196, 7);
  assert.deepEqual(install(noise, asset(noise, 'positions', 'lwpos').sha256), { answers: [422, 422], files: ['/lw-check/file0'] });
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log('media upload and commit passed');
