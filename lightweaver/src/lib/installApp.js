// Studio as an installed app: its own window and Dock icon, like SketchUp for
// Web. Chrome and Edge offer "Install" once the page has a manifest and an
// offline worker (public/manifest.webmanifest, scripts/generate-service-worker.mjs).
// This module holds the three things the page itself does about it:
//
//   1. Keep the browser's install offer so Studio can show its own button
//      instead of relying on the small icon in the address bar.
//   2. Know whether Studio is running in its own window, so the installed app
//      may take a few keys the browser keeps for itself in a tab.
//   3. Receive project files opened from Finder ("Open with Lightweaver").
//
// State changes are announced on window as 'lw:install-app'.

const INSTALLED_MODES = ['window-controls-overlay', 'standalone', 'minimal-ui', 'fullscreen'];
const DISMISS_KEY = 'lw_install_offer_hidden_until';
const DISMISS_DAYS = 30;
const EVENT = 'lw:install-app';

let deferredPrompt = null;
let installedNow = false;
let pendingFiles = [];
let pendingHandles = [];
let fileHandler = null;
let started = false;

function announce(win) {
  try { win?.dispatchEvent?.(new Event(EVENT)); } catch { /* no window */ }
}

// True when Studio runs in its own app window rather than a browser tab.
export function isInstalledApp(win = globalThis.window) {
  if (!win) return false;
  if (win.navigator?.standalone === true) return true; // Safari "Add to Dock" and iOS home screen
  try {
    return INSTALLED_MODES.some(mode => win.matchMedia?.(`(display-mode: ${mode})`)?.matches);
  } catch {
    return false;
  }
}

function isSafari(win) {
  const ua = win?.navigator?.userAgent || '';
  return /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|CriOS\/|FxiOS\//.test(ua);
}

function isApplePhone(win) {
  const nav = win?.navigator;
  return /iPhone|iPad|iPod/.test(nav?.userAgent || '') || (nav?.platform === 'MacIntel' && nav?.maxTouchPoints > 1);
}

function offerHidden(win) {
  try {
    const until = Number(win?.localStorage?.getItem(DISMISS_KEY));
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

// What Studio can say about installing, right now:
//   'installed'  running in its own window
//   'available'  the browser has offered to install; promptInstall() shows its dialog
//   'safari'     Safari: installed from the File menu (Add to Dock) or Share (Add to Home Screen)
//   'unavailable' nothing to offer (Firefox, already installed in another profile, not https)
export function installAppState(win = globalThis.window) {
  if (installedNow || isInstalledApp(win)) return { status: 'installed', offerHidden: true, applePhone: false };
  const hidden = offerHidden(win);
  if (deferredPrompt) return { status: 'available', offerHidden: hidden, applePhone: false };
  if (isSafari(win)) return { status: 'safari', offerHidden: true, applePhone: isApplePhone(win) };
  // Chrome and Edge stay quiet when Studio is already installed, or before the
  // page has been used for a moment; Firefox never offers.
  const chromium = /Chrome\/|Chromium\/|Edg\//.test(win?.navigator?.userAgent || '');
  return { status: 'unavailable', offerHidden: true, applePhone: false, chromium };
}

// Shows the browser's own install dialog. Resolves 'accepted', 'dismissed' or
// 'unavailable'. A dismissal also hides the top bar offer for a month;
// Preferences keeps the button.
export async function promptInstall(win = globalThis.window) {
  const prompt = deferredPrompt;
  if (!prompt) return 'unavailable';
  deferredPrompt = null;
  let outcome = 'dismissed';
  try {
    await prompt.prompt();
    outcome = (await prompt.userChoice)?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    outcome = 'dismissed';
  }
  if (outcome === 'dismissed') hideInstallOffer(win);
  announce(win);
  return outcome;
}

export function hideInstallOffer(win = globalThis.window) {
  try { win?.localStorage?.setItem(DISMISS_KEY, String(Date.now() + DISMISS_DAYS * 86400000)); } catch { /* private mode */ }
  announce(win);
}

export function subscribeInstallApp(listener, win = globalThis.window) {
  if (!win?.addEventListener) return () => {};
  const media = INSTALLED_MODES.map(mode => { try { return win.matchMedia?.(`(display-mode: ${mode})`); } catch { return null; } }).filter(Boolean);
  win.addEventListener(EVENT, listener);
  media.forEach(query => query.addEventListener?.('change', listener));
  return () => {
    win.removeEventListener(EVENT, listener);
    media.forEach(query => query.removeEventListener?.('change', listener));
  };
}

// Project files opened from Finder or Explorer arrive here. Files that come
// before Studio is ready to open them wait; the newest one is opened.
// The handler gets (files, handles): handles[i] is the file handle of files[i].
export function onLaunchFiles(handler) {
  fileHandler = handler;
  if (handler && pendingFiles.length) {
    const files = pendingFiles;
    const handles = pendingHandles;
    pendingFiles = [];
    pendingHandles = [];
    void handler(files, handles);
  }
  return () => { if (fileHandler === handler) fileHandler = null; };
}

async function receiveLaunch(params) {
  const handles = Array.isArray(params?.files) ? params.files : [];
  const files = [];
  const kept = [];
  for (const handle of handles) {
    try {
      if (handle?.kind === 'file' && typeof handle.getFile === 'function') {
        files.push(await handle.getFile());
        kept.push(handle);
      }
    } catch { /* a file that vanished between Finder and here */ }
  }
  if (!files.length) return;
  if (fileHandler) await fileHandler(files, kept);
  else { pendingFiles = files; pendingHandles = kept; }
}

// Call once, as early as possible: the install offer is announced only once
// per page load and a launch with files is delivered at start.
export function startInstallApp(win = globalThis.window) {
  if (started || !win?.addEventListener) return;
  started = true;
  win.addEventListener('beforeinstallprompt', event => {
    // Keep the offer for Studio's own button. The address bar icon remains.
    event.preventDefault();
    deferredPrompt = event;
    announce(win);
  });
  win.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedNow = true;
    announce(win);
  });
  if (win.launchQueue?.setConsumer) win.launchQueue.setConsumer(params => { void receiveLaunch(params); });
}

// For tests only.
export function resetInstallAppForTests() {
  deferredPrompt = null;
  installedNow = false;
  pendingFiles = [];
  pendingHandles = [];
  fileHandler = null;
  started = false;
}
