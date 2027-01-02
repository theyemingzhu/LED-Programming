// The phone player origin may reach exactly this list of card routes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-client-route-'));
try {
  const bin = resolve(temp, 'policy');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'),
    resolve(root, 'tests/client-route-policy.cpp'), '-o', bin], { stdio: 'inherit' });
  const GET = ['/api/status', '/api/patterns', '/api/zones', '/api/firmware-info', '/api/client-playlist', '/api/client-pattern', '/api/day'];
  // The queued client-project-load change also opens POST /api/config for this
  // origin (capability clientProjectLoad). When it is in the tree, it is allowed.
  const withConfig = /"\/api\/config"/.test(readFileSync(resolve(root, 'src/LightweaverClientPolicy.h'), 'utf8'));
  const POST = ['/api/day', '/api/sound/levels', '/api/control', '/api/client-playlist', '/api/client-pattern', ...(withConfig ? ['/api/config'] : []),
    // Play with light (capability clientFrameStream): the owner permission and the frame stream.
    '/api/owner/capability', '/api/stream/lease', '/api/stream/frame', '/api/stream/stop'];
  const probes = [...(withConfig ? [] : ['/api/config']), '/api/frame', '/api/sound', '/api/sound/levels/', '/api/sound/levelz', '/api/exact/v1/sound/levels',
    '/api/reboot', '/api/clear-project', '/api/card-name', '/api/stream/start', '/api/media/begin', '/api/rename'];
  POST.push('/api/controller');
  probes.push('/api/controller/', '/api/controller/take', '/api/exact/v1/controller', '/api/factory-reset', '/api/wiring/activate');
  const all = [...new Set([...GET, ...POST, ...probes])];
  const lines = [];
  for (const method of ['GET', 'POST', 'OPTIONS', 'PUT']) for (const uri of all) lines.push([method, uri]);
  const out = execFileSync(bin, { input: lines.map((l) => l.join(' ')).join('\n') + '\n' }).toString().trim().split('\n').map(Number);
  lines.forEach(([method, uri], i) => {
    const want = method === 'GET' ? GET.includes(uri) : method === 'POST' ? POST.includes(uri)
      : method === 'OPTIONS' ? GET.includes(uri) || POST.includes(uri) : false;
    assert.equal(out[i], want ? 1 : 0, `${method} ${uri}`);
  });
} finally { rmSync(temp, { recursive: true, force: true }); }

// The CORS list in sendCors names the same new route and nothing else new.
const web = readFileSync(resolve(root, 'src/LightweaverWeb.cpp'), 'utf8');
const cors = web.slice(web.indexOf('const bool clientRoute ='), web.indexOf('if (corsOriginAllowed(origin) ||'));
assert.deepEqual([...cors.matchAll(/"(\/api\/[^"]+)"/g)].map((m) => m[1]).filter((uri) => uri !== '/api/config').sort(),
  ['/api/client-pattern', '/api/client-playlist', '/api/control', '/api/day', '/api/firmware-info', '/api/patterns', '/api/sound/levels', '/api/status', '/api/zones']);
for (const file of ['src/main.cpp', 'src/LightweaverStorage.cpp'])
  assert.match(readFileSync(resolve(root, file), 'utf8'), /doc\["capabilities"\]\["clientSoundLevels"\] = 1;/, file);
console.log('client route policy passed');
