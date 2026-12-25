// Makes tests/fixtures/camera-64.webm, the film tests/camera-map.spec.ts drops into Studio: 64
// lights on a bent line, filmed by a shaking hand from an angle, six of them hidden. Run it again
// (it needs ffmpeg) when the light code in src/lib/cameraMap/cameraCode.js changes.
//   node tests/harness/makeCameraFilm.mjs
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { cameraPlan } from '../../src/lib/cameraMap/cameraCode.js';
import { alongPath, createFilm } from './cameraFilm.mjs';

const lights = alongPath([{ x: 0, y: 0 }, { x: 420, y: 60 }, { x: 420, y: 330 }, { x: 40, y: 330 }], 1000 / 60).slice(0, 64);
const hidden = new Uint8Array(64);
hidden.fill(2, 40, 46);
const film = createFilm(lights, cameraPlan(64), { width: 640, height: 360, fps: 10, shake: 3, tilt: [8, -14], lamps: 1, noise: 0, hidden });
const out = fileURLToPath(new URL('../fixtures/camera-64.webm', import.meta.url));
const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '640x360', '-r', '10', '-i', '-', '-pix_fmt', 'yuv420p', '-c:v', 'libvpx', '-b:v', '45k', '-g', '50', out], { stdio: ['pipe', 'inherit', 'inherit'] });
for (let k = 0; k < film.count; k += 1) if (!ffmpeg.stdin.write(Buffer.from(film.picture(k)))) await once(ffmpeg.stdin, 'drain');
ffmpeg.stdin.end();
await once(ffmpeg, 'close');
