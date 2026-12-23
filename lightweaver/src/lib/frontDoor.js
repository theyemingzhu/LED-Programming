// The first-visit door on the bare address (led.mandalacodes.com with no hash).
// A stranger who is not signed in sees one card saying what this is, before the
// maker's Studio setup. A browser that has ever used the Studio never sees it.
//
// "Has used the Studio" is read from what the Studio keeps in this browser:
// saved projects, the project it was last working on, a remembered card, the
// setup record, a card address, and the artwork last opened. Any one is enough.
// Pure functions of a storage object, so they can be tested without a page.

export const FRONT_DOOR_SEEN_KEY = 'lightweaver.doorSeen.v1';

export const STUDIO_USE_KEYS = Object.freeze([
  'lw_project_library_v1',
  'lw_project_library_v1_backup',
  'lw_autosave_v3',
  'lw_autosave_v3_backup',
  'lw_project_active_record_v1',
  'lw_project_lifecycle_v1',
  'lw_card_identity_v1',
  'lw_chip_card_host',
  'lw_chip_card_host_history',
  'lw_setup_skip_v1',
  'lw_card_commissioning_registry_v2',
  'lightweaver.currentArtwork.v1',
]);

function read(storage, key) {
  try { return storage?.getItem?.(key) ?? null; } catch { return null; }
}

export function hasUsedStudio(storage) {
  return STUDIO_USE_KEYS.some(key => read(storage, key) !== null);
}

export function frontDoorSeen(storage) {
  return read(storage, FRONT_DOOR_SEEN_KEY) !== null;
}

export function markFrontDoorSeen(storage) {
  try { storage?.setItem?.(FRONT_DOOR_SEEN_KEY, '1'); } catch { /* the door just shows again next visit */ }
}

// The bare address: no hash, or a lone "#".
export function isBareEntry(hash) {
  return String(hash || '').replace(/^#/, '') === '';
}

// Only the development harness may start an isolated screen without going
// through the welcome flow. A released build always shows the real entry.
export function isAutomatedBrowser(win) {
  if (import.meta.env?.PROD) return false;
  if (win?.__lwFrontDoor === 'on') return false;
  return win?.navigator?.webdriver === true;
}

export function wantsFrontDoor({ entryHash, storage, win }) {
  return isBareEntry(entryHash)
    && !frontDoorSeen(storage)
    && !hasUsedStudio(storage)
    && !isAutomatedBrowser(win);
}

function namedScreen(hash) {
  const body = String(hash || '').replace(/^#/, '');
  if (!body.includes('=')) return null;
  return new URLSearchParams(body).get('screen')?.toLowerCase() ?? null;
}

// The privacy and help screen: #screen=about. Reachable by anyone.
export function namesAbout(hash) {
  return namedScreen(hash) === 'about';
}

export const ABOUT_HASH = '#screen=about';

// The welcome page by name: #screen=welcome. The bare address only shows it on
// a first visit, so this is how anyone who already uses the Studio sees it.
export function namesWelcome(hash) {
  return namedScreen(hash) === 'welcome';
}
