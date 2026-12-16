import test from 'node:test';
import assert from 'node:assert/strict';
import {
  installAppState, isInstalledApp, onLaunchFiles, promptInstall, resetInstallAppForTests, startInstallApp,
} from './installApp.js';

function fakeWindow({ mode = 'browser', ua = 'Mozilla/5.0 Chrome/140.0 Safari/537.36', standalone } = {}) {
  const listeners = {};
  const store = new Map();
  return {
    navigator: { userAgent: ua, standalone, platform: 'MacIntel', maxTouchPoints: 0 },
    matchMedia: query => ({ matches: query === `(display-mode: ${mode})`, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    dispatchEvent: event => { (listeners[event.type] || []).forEach(fn => fn(event)); return true; },
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    fire: (type, event) => (listeners[type] || []).forEach(fn => fn(event)),
  };
}

test('a browser tab is not the installed app; its own window is', () => {
  assert.equal(isInstalledApp(fakeWindow()), false);
  assert.equal(isInstalledApp(fakeWindow({ mode: 'standalone' })), true);
  assert.equal(isInstalledApp(fakeWindow({ mode: 'window-controls-overlay' })), true);
  assert.equal(isInstalledApp(fakeWindow({ standalone: true })), true);
});

test('the browser offer is kept, shown once on request, and a dismissal hides the top bar offer', async () => {
  resetInstallAppForTests();
  const win = fakeWindow();
  startInstallApp(win);
  assert.equal(installAppState(win).status, 'unavailable');
  assert.equal(installAppState(win).chromium, true);
  let prevented = false;
  win.fire('beforeinstallprompt', { preventDefault: () => { prevented = true; }, prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
  assert.equal(prevented, true);
  assert.deepEqual(installAppState(win), { status: 'available', offerHidden: false, applePhone: false });
  assert.equal(await promptInstall(win), 'dismissed');
  assert.equal(installAppState(win).status, 'unavailable', 'a used offer cannot be shown again');
  win.fire('beforeinstallprompt', { preventDefault() {}, prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'accepted' }) });
  assert.equal(installAppState(win).offerHidden, true, 'the top bar offer stays hidden after a dismissal');
  assert.equal(await promptInstall(win), 'accepted');
  win.fire('appinstalled', {});
  assert.equal(installAppState(win).status, 'installed');
});

test('Safari is told where its own install lives', () => {
  resetInstallAppForTests();
  const win = fakeWindow({ ua: 'Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/18.0 Safari/605.1.15' });
  assert.equal(installAppState(win).status, 'safari');
});

test('a project file opened from Finder waits for Studio, then opens', async () => {
  resetInstallAppForTests();
  const win = fakeWindow();
  let consumer = null;
  win.launchQueue = { setConsumer: fn => { consumer = fn; } };
  startInstallApp(win);
  const file = { name: 'piece.lw.json' };
  consumer({ files: [{ kind: 'file', getFile: async () => file }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  const opened = [];
  const stop = onLaunchFiles(files => { opened.push(...files); });
  assert.deepEqual(opened, [file]);
  consumer({ files: [{ kind: 'directory' }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(opened.length, 1, 'a folder is not a project file');
  stop();
});

test('a Finder launch passes the file handles along with the files', async () => {
  resetInstallAppForTests();
  const win = fakeWindow();
  let consumer = null;
  win.launchQueue = { setConsumer: fn => { consumer = fn; } };
  startInstallApp(win);
  const file = { name: 'a.lw.json' };
  const handle = { kind: 'file', getFile: async () => file };
  const seen = [];
  const stop = onLaunchFiles((files, handles) => { seen.push({ files, handles }); });
  consumer({ files: [handle, { kind: 'directory' }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(seen, [{ files: [file], handles: [handle] }]);
  stop();
  // A launch that waits keeps its handles too.
  consumer({ files: [handle] });
  await new Promise(resolve => setTimeout(resolve, 0));
  const late = [];
  const stop2 = onLaunchFiles((files, handles) => { late.push({ files, handles }); });
  assert.deepEqual(late, [{ files: [file], handles: [handle] }]);
  stop2();
});
