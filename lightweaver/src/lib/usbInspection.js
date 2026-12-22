import { singleGrantedEspPort } from './serialPortSelection.js';

// Only the explicit Inspect button may start this handoff. Bind it to
// one already granted adapter, then confirm that same object after the
// signed release arrives. It cannot prompt, survive a reload or be reused.
const INSTALL_ROUTE = '#screen=flash&mode=install';
let requested = null;
// A cancelled handoff carries no port or permission. Its only effect is
// requiring the chooser on this visit, even if the installer mounts late.
const chooseAgain = Object.freeze({ fromFind: true, cancelled: true });

export function requestGrantedInspection({ selectedPort } = {}) {
  requested?.cancel?.();
  const fromFind = selectedPort !== undefined;
  requested = fromFind ? chooseAgain : null;
  if (document.hidden || lanProbesHeld()) return;
  const controller = new AbortController();
  const { signal } = controller;
  const first = singleGrantedEspPort(navigator.serial, { signal });
  const cancel = () => {
    clearTimeout(timer);
    controller.abort();
    if (requested?.signal === signal) requested = fromFind && window.location.hash === INSTALL_ROUTE ? chooseAgain : null;
  };
  const timer = setTimeout(cancel, 15000);
  document.addEventListener('visibilitychange', cancel, { signal });
  window.addEventListener('pagehide', cancel, { signal });
  document.addEventListener('pointerdown', cancel, { signal, capture: true });
  document.addEventListener('keydown', cancel, { signal, capture: true });
  window.addEventListener('hashchange', () => {
    if (window.location.hash !== INSTALL_ROUTE) cancel();
  }, { signal });
  // undefined means Inspect was the first action. A Find attempt carries
  // the actual Web Serial object or null if there was no usable selection.
  requested = { signal, cancel, fromFind, async port() {
    const port = await first;
    if (!port || signal.aborted || (fromFind && port !== selectedPort)) return null;
    const current = await singleGrantedEspPort(navigator.serial, { signal });
    return port === current && !signal.aborted && !document.hidden && window.location.hash === INSTALL_ROUTE
      && !lanProbesHeld() && !port.readable && !port.writable ? port : null;
  } };
}

export function takeGrantedInspection() {
  const selection = requested;
  requested = null;
  return selection;
}

let activeInspection = null;
let nextInspectionId = 1;
let lastUsbHardware = null;

export function recordUsbHardwareEvidence({ cardId, chipName, flashBytes } = {}) {
  if (!/^lw-[a-f\d]{12}$/.test(cardId || '') || typeof chipName !== 'string' || !chipName
    || !Number.isSafeInteger(flashBytes) || flashBytes <= 0) return;
  lastUsbHardware = Object.freeze({ cardId, chipName, flashBytes });
}

export function usbHardwareEvidenceForCard(cardId) {
  return lastUsbHardware?.cardId === cardId ? lastUsbHardware : null;
}
// After USB is released so the card can rejoin Wi-Fi, Studio must not poke
// /api/status until the owner asks. The card's radio is still coming up, and
// a background LAN poll is what this hold exists to stop.
let holdLanProbes = false;
const POST_USB_RESTART_CARD_KEY = 'lw_post_usb_restart_card_v1';
let postUsbRestartCardId = '';

function cleanCardId(value) {
  return String(value || '').trim().slice(0, 64);
}

export function registerActiveUsbInspection({ cardId, release } = {}) {
  const id = cleanCardId(cardId);
  if (!id) throw new TypeError('An exact USB-inspected card id is required.');
  if (typeof release !== 'function') throw new TypeError('A USB inspection release function is required.');
  const token = Object.freeze({ inspectionId: nextInspectionId++, cardId: id });
  activeInspection = { token, release, releasePromise: null };
  holdLanProbes = false;
  return token;
}

export function getActiveUsbInspection() {
  return activeInspection?.token || null;
}

export function cardRestartedAfterUsbInspection(cardId) {
  const id = cleanCardId(cardId);
  if (!id) return false;
  try {
    return (sessionStorage.getItem(POST_USB_RESTART_CARD_KEY) || postUsbRestartCardId) === id;
  } catch {
    return postUsbRestartCardId === id;
  }
}

export function requireFreshRuntimeAfterUsbInspection(cardId) {
  postUsbRestartCardId = cleanCardId(cardId);
  if (!postUsbRestartCardId) return;
  try { sessionStorage.setItem(POST_USB_RESTART_CARD_KEY, postUsbRestartCardId); } catch { /* session storage may be unavailable */ }
}

export function lanProbesHeld() {
  return Boolean(activeInspection) || holdLanProbes;
}

export function allowLanProbes() {
  holdLanProbes = false;
}

export function holdBackgroundLanProbes() {
  holdLanProbes = true;
}

export function clearActiveUsbInspection(token) {
  if (!activeInspection || (token && activeInspection.token !== token)) return false;
  activeInspection = null;
  return true;
}

export async function releaseActiveUsbInspection() {
  const inspection = activeInspection;
  if (!inspection) return Object.freeze({ released: true, cardId: '' });
  if (inspection.releasePromise) return inspection.releasePromise;
  // Hold LAN before the USB disconnect starts. Clearing the token first
  // left a gap where a background status poll could fire while the card's
  // radio was still coming up — the race "Restart card for Wi-Fi" must not
  // lose to.
  holdLanProbes = true;
  inspection.releasePromise = (async () => {
    const released = await inspection.release();
    if (released === false) {
      holdLanProbes = Boolean(activeInspection);
      return Object.freeze({ released: false, cardId: inspection.token.cardId });
    }
    if (activeInspection === inspection) activeInspection = null;
    holdLanProbes = true;
    return Object.freeze({ released: true, cardId: inspection.token.cardId });
  })();
  try { return await inspection.releasePromise; }
  finally { inspection.releasePromise = null; }
}
