// The URL hash is the single source of truth for which Studio screen is
// showing, and for which section of the card workspace is open.
//
// It used to share that job with a React `view` state, reconciled by an
// effect. Two writers, one meaning: in-app navigation moved the state and let
// the effect move the URL, while twenty-odd screens navigate by assigning
// window.location.hash directly. A hash assignment moves the URL immediately
// but delivers `hashchange` a task later, so between those two moments the
// state was stale — and an effect that reconciled from stale state stamped the
// old screen back over the destination. That is how the card's "continue to
// Patterns" handoff died: the owner picked a project, the URL became
// #screen=pattern, and the shell rewrote it to #screen=card before the
// listener ever ran.
//
// Deriving `view` from the hash removes the second writer instead of trying to
// referee it. Everything here is a pure function of a hash string, so
// reconciliation is idempotent: applying it to an already-canonical route is a
// no-op, and there is no stored state left to be stale.

import { wallPlaceFromHash } from './homeRoute.js';

export const DEFAULT_CARD_SECTION = 'overview';
export const FIRST_RUN_CARD_SECTION = 'setup';
const CARD_SECTION_KEYS = new Set(['setup', 'overview', 'install', 'settings', 'workshop', 'support', 'preferences', 'boards']);
const SUPPORT_TOOL_KEYS = new Set(['technician', 'guide', 'json', 'recovery', 'deployment', 'connection-log']);
const SETUP_TASK_KEYS = new Set([
  'connect-card', 'pair-card', 'reconnect-card', 'recover-operation',
  'update-firmware', 'configure-wifi', 'install-project', 'discover-lights',
  'place-lights', 'test-and-save', 'confirm-visible-lights',
  'load-matching-project', 'open-patterns',
]);

// Screens that were their own rail destination before the card workspace
// absorbed them. Every link, bookmark and printed handoff card carrying one
// still resolves, and a legacy hash is left in the URL as written rather than
// rewritten to its canonical form — `installRouteRef` and the install lock
// both compare against the exact string the owner arrived on.
export const LEGACY_CARD_SCREENS = new Set(['flash', 'settings', 'installer', 'production', 'setup']);

export const STUDIO_ROUTE_EVENT = 'lw-studio-route';

// Three pages (Card, Layout, Patterns; Play left on 2026-12-19: the Timeline is
// Layout's and live sound is Patterns' Sound tab). Approved as four rooms 2026-12-02. A room is a pure function of the view:
// the screen ids stay the canonical routes, so the twenty-odd direct
// `window.location.hash = '#screen=pattern'` writers and every bookmark keep
// working, and there is still exactly one store of where the owner is.
// `home` is where a rail click on the room lands. There is no "last tab"
// memory per room: that would be a second store of the current screen.
export const STUDIO_ROOMS = Object.freeze([
  Object.freeze({ id: 'card', label: 'Card', views: Object.freeze(['card']), home: 'card' }),
  Object.freeze({ id: 'layout', label: 'Layout', views: Object.freeze(['layout']), home: 'layout' }),
  Object.freeze({ id: 'looks', label: 'Patterns', views: Object.freeze(['pattern', 'look-design', 'pattern-lab', 'show']), home: 'pattern' }),
]);

export function roomForView(view) {
  return STUDIO_ROOMS.find(room => room.views.includes(view)) || null;
}

// One extra route key, `tab`, for a room whose tabs split one screen:
// Looks › Stacks lives on the Patterns screen. Absent tab means the screen's
// first tab (Choose), so existing links are unchanged.
// An owner's piece has more beside its looks (components/pieces/PieceRemote.jsx),
// so the phone's Back button steps out of them one at a time.
const ROUTE_TABS = Object.freeze({ pattern: ['stacks', 'design', 'lab', 'sound'], piece: ['add', 'make', 'playlists', 'day', 'breathe'] });
const isRouteTab = (view, tab) => Boolean(tab) && (ROUTE_TABS[view] || []).includes(tab);

// The Show › Scenes tab was retired on 16 Dec 2026: its scenes become
// recordings in the Timeline, so an old #screen=show&tab=scenes opens it.
function isRetiredScenesRoute(params) {
  return String(params.get('screen') || '').toLowerCase() === 'show' && params.get('tab') === 'scenes';
}

export function studioTabFromHash(hash, view) {
  const tab = routeParams(hash).get('tab');
  return isRouteTab(view, tab) ? tab : '';
}

function routeParams(hash) {
  const body = String(hash || '').replace(/^#/, '');
  // `#v3` and other bare fragments are not routes; parsing them would invent a
  // `screen` key out of the fragment name.
  return new URLSearchParams(body.includes('=') ? body : '');
}

// What the browser tab says: the page first, because a tab shows only its start.
const PAGE_NAMES = Object.freeze({
  layout: 'Layout', pattern: 'Patterns', 'look-design': 'Look designer', 'pattern-lab': 'Full Lab', show: 'Live show',
  pieces: 'Your pieces', piece: 'Your piece',
});
// The tabs of Patterns' left panel.
const PATTERN_TAB_NAMES = Object.freeze({ design: 'Design', lab: 'Lab', sound: 'Sound' });
const CARD_PAGE_NAMES = Object.freeze({
  install: 'Install or update', settings: 'Hardware settings', workshop: 'Workshop',
  support: 'Support', preferences: 'Preferences', boards: 'Board Manager',
});
const HOME_PAGE_NAMES = Object.freeze({ account: 'Account', artworks: 'Artworks and places', cards: 'Cards', people: 'People' });
export function studioPageTitle({ view, section = '', home = '', tab = '' } = {}) {
  const page = home ? (HOME_PAGE_NAMES[home] || 'Projects')
    : view === 'card' ? (CARD_PAGE_NAMES[section] || 'Card') : (view === 'pattern' && PATTERN_TAB_NAMES[tab]) || PAGE_NAMES[view];
  return page ? `${page} · Lightweaver` : 'Lightweaver';
}

export function isCardSection(section) {
  return CARD_SECTION_KEYS.has(section);
}

// Where a bare URL (no hash at all) lands, decided from the journey instead
// of a flag. A returning owner whose saved project is already complete for
// the card Studio remembers should never be forced back through the setup
// ladder just because they reopened Studio — "Existing installation verified
// → Open patterns; do not rerun setup merely because Studio reopened." Card
// Home is still the landing screen either way (the owner sees the connection
// before anything else), but a finished project lands on the overview, not
// the ladder.
//
// Pure and synchronous so it can run at bootstrap, before the card is ever
// probed: `savedProject` is the raw autosave payload's `layout` plus the
// persisted installation record (`{ layout, installation }` — see
// setupJourney.js's `layoutProgress` for the identical placement check, and
// projectLifecycle.js's `markInstalled`/`lifecycleRecordFromState` for the
// installation record shape). `rememberedCard` is the persisted card identity
// (`readPersistedCardIdentity` in cardIdentity.js). Deliberately NOT the
// `SETUP_SKIP_STORAGE_KEY` completion flag — that key records that Setup once
// finished, not that the project it finished for is still the one open and
// still bound to this exact card.
export function bareRouteFor({ savedProject, rememberedCard } = {}) {
  const cardId = String(rememberedCard?.id || '').trim();
  const layout = savedProject?.layout;
  const placementDone = layout?.starterPending === false
    && Array.isArray(layout.strips)
    && layout.strips.length > 0;
  const installedForThisCard = Boolean(cardId)
    && String(savedProject?.installation?.cardId || '').trim() === cardId;
  const complete = Boolean(cardId) && placementDone && installedForThisCard;
  return `#screen=card&section=${complete ? DEFAULT_CARD_SECTION : FIRST_RUN_CARD_SECTION}`;
}

export function isBridgeCallbackHash(hash) {
  return String(hash || '').startsWith('#bridge-result?');
}

export function isLayoutSpecsRoute(hash) {
  const params = routeParams(hash);
  return params.get('screen') === 'layout'
    && params.get('mode') === 'draw'
    && params.get('panel') === 'specs';
}

export function cardRouteFromHash(hash = '') {
  const params = routeParams(hash);
  const screen = String(params.get('screen') || '').toLowerCase();
  if (screen === 'flash') {
    return params.get('mode') === 'install'
      ? { section: 'install', supportTool: '' }
      : { section: 'support', supportTool: 'technician' };
  }
  if (screen === 'installer') return { section: 'support', supportTool: 'guide' };
  if (screen === 'production') return { section: 'workshop', supportTool: '' };
  if (screen === 'settings') return { section: 'preferences', supportTool: '' };
  // #screen=setup was its own rail destination before the merge.
  if (screen === 'setup') return { section: 'setup', supportTool: '' };
  const section = params.get('section');
  const safeSection = CARD_SECTION_KEYS.has(section) ? section : DEFAULT_CARD_SECTION;
  if (safeSection === 'support') {
    const tool = params.get('tool');
    return { section: safeSection, supportTool: SUPPORT_TOOL_KEYS.has(tool) ? tool : '' };
  }
  if (safeSection === 'setup') {
    const task = String(params.get('task') || '');
    if (task === 'update-firmware') return { section: 'install', supportTool: '' };
    return { section: safeSection, supportTool: '', task: SETUP_TASK_KEYS.has(task) ? task : '' };
  }
  return { section: safeSection, supportTool: '' };
}

export function normalizeStudioView(value, { screenKeys = [], fallbackView = 'layout', strict = false } = {}) {
  const requested = String(value || '').trim().toLowerCase();
  // A strict route (a customer's home) lets the URL name only the listed
  // screens. The aliases below would otherwise slip a maker screen through.
  if (strict) return screenKeys.includes(requested) ? requested : fallbackView;
  if (requested === 'patterns' || requested === 'looks') return 'pattern';
  // The Playlist screen was retired on 16 Dec 2026: the Timeline under Layout
  // is the one place for time. Old links and the Play entry open it.
  if (requested === 'play' || requested === 'playlist') return 'layout';
  if (LEGACY_CARD_SCREENS.has(requested)) return 'card';
  // The Mapper screen was retired on 15 Dec 2026: its LED map export, light
  // direction, coverage view and save files all live in Layout now.
  const screen = requested === 'mapper' ? 'layout' : requested;
  return screenKeys.includes(screen) ? screen : fallbackView;
}

export function studioViewFromHash(hash, options = {}) {
  // A bridge callback lands mid-handoff on a hash that names no screen. It
  // resolves to Layout, where the connection center opens over the piece.
  if (isBridgeCallbackHash(hash)) return 'layout';
  const params = routeParams(hash);
  const screen = params.get('screen');
  // Retired Test & Install tab: old bookmarks open Card install, not Layout.
  if (String(screen || '').toLowerCase() === 'layout' && params.get('mode') === 'wire') {
    return 'card';
  }
  // Retired Show › Scenes tab: scenes play in the Timeline as recordings now.
  if (isRetiredScenesRoute(params)) return normalizeStudioView('layout', options);
  return normalizeStudioView(screen || options.fallbackView, options);
}

// The route the given hash SHOULD be, once the screen it names is settled.
// Pure and idempotent — `canonicalStudioHash(canonicalStudioHash(h, v), v)`
// equals `canonicalStudioHash(h, v)`.
export function canonicalStudioHash(hash, view) {
  const params = routeParams(hash);
  const screen = String(params.get('screen') || '').toLowerCase();
  const incomingWireInstall = screen === 'layout' && params.get('mode') === 'wire';
  const retiredScenes = isRetiredScenesRoute(params);
  // Leave a legacy card entrance exactly as the owner arrived on it.
  if (view === 'card' && LEGACY_CARD_SCREENS.has(screen)) return String(hash || '');
  params.set('screen', view);
  if (view === 'card') {
    if (incomingWireInstall) {
      params.set('section', 'setup');
      params.set('task', 'install-project');
    } else if (params.get('section') === 'setup' && params.get('task') === 'update-firmware') {
      params.set('section', 'install');
      params.set('intent', 'update-card');
    } else if (!isCardSection(params.get('section'))) {
      params.set('section', DEFAULT_CARD_SECTION);
    }
    params.delete('mode');
    if (params.get('section') !== 'setup' || !SETUP_TASK_KEYS.has(params.get('task'))) params.delete('task');
  } else {
    params.delete('section');
    params.delete('task');
  }
  // `mode` is the Layout screen's Wire-drawing deep link (#screen=layout&mode=draw).
  // Old `mode=wire` is handled above as a Card install entrance.
  if (view !== 'layout' || params.get('mode') === 'install') params.delete('mode');
  if (view !== 'layout' || params.get('mode') !== 'draw' || params.get('panel') !== 'specs') params.delete('panel');
  // `time=open` is the Layout screen's Timeline, opened tall (#screen=layout&time=open).
  // The retired Playlist and Play routes arrive here, so they open it too.
  const legacyTimeline = view === 'layout' && (screen === 'playlist' || screen === 'play' || retiredScenes);
  if (legacyTimeline) params.set('time', 'open');
  else if (view !== 'layout' || params.get('time') !== 'open') params.delete('time');
  // `film=open` is the Layout screen's film window (File, Make a film).
  if (view !== 'layout' || params.get('film') !== 'open') params.delete('film');
  // `camera=open` is the window that maps the lights from a film (File, Map lights with a camera).
  if (view !== 'layout' || params.get('camera') !== 'open') params.delete('camera');
  // `stage=open` is the Layout screen's Stage, the full-screen performance view.
  if (view !== 'layout' || params.get('stage') !== 'open') params.delete('stage');
  // `bench=repair` and `bench=power` are the Layout screen's workshop windows (File menu).
  if (view !== 'layout' || !['repair', 'power'].includes(params.get('bench'))) params.delete('bench');
  // `breathe=open` is the window that guides a breath with the piece (File, Breathe with the piece).
  if (view !== 'layout' || params.get('breathe') !== 'open') params.delete('breathe');
  // `wall=<place id>` is a place seen as one wall, over Artworks and places. The
  // screens of someone who lives with a piece have no Home, so it never stays there.
  if (['pieces', 'piece'].includes(view) || !wallPlaceFromHash(hash)) params.delete('wall');
  // The Card Home update door is a view selection for one visit to Install.
  // Once the owner leaves that section, an ordinary install must resume its
  // saved commissioning stage rather than inherit the earlier update click.
  if (view !== 'card' || params.get('section') !== 'install') params.delete('intent');
  // The card and piece a setup was opened with stay with the install screen,
  // which returned above. (`piece` also names a piece on Your pieces.)
  params.delete('card');
  if (view === 'card' || screen === 'flash') params.delete('piece');
  // `tab` survives only where it names a real tab of that screen.
  if (!isRouteTab(view, params.get('tab'))) params.delete('tab');
  // `guide` opens one of the owner's guides over their piece.
  if (view !== 'piece' || !OWNER_GUIDES.includes(params.get('guide'))) params.delete('guide');
  return `#${params.toString()}`;
}

// Setting up a saved piece on a card over USB (docs/blank-card-path.md). The
// address may say which card (`card=<card id>`) and which piece (`piece=<project
// id>`), so another screen can hand over a choice that was already made.
// `piece=another` is "Choose another piece": the card is known, nothing is picked.
// Neither is ever a lock, and only the install screen reads them.
const SETUP_CARD_ID = /^lw-[a-f\d]{12}$/;
const SETUP_PIECE_ID = /^[A-Za-z0-9_-]{1,80}$/;
export function pieceSetupFromHash(hash) {
  const params = routeParams(hash);
  const install = params.get('screen') === 'flash' && params.get('mode') === 'install';
  const piece = install ? params.get('piece') || '' : '';
  const card = install ? params.get('card') || '' : '';
  const another = piece === 'another';
  return {
    another,
    projectId: !another && SETUP_PIECE_ID.test(piece) ? piece : '',
    cardId: SETUP_CARD_ID.test(card) ? card : '',
  };
}
export function pieceSetupHash({ projectId = '', cardId = '', another = false } = {}) {
  const params = new URLSearchParams({ screen: 'flash', mode: 'install' });
  if (SETUP_CARD_ID.test(cardId)) params.set('card', cardId);
  if (another) params.set('piece', 'another');
  else if (SETUP_PIECE_ID.test(projectId)) params.set('piece', projectId);
  return `#${params}`;
}

// A guide over the piece (#screen=piece&guide=playlists): the picture steps, or
// the way into the path for a dark piece. The address is the only record of it,
// so Back closes it and a link can open it. Words: lib/ownerGuide.js.
const OWNER_GUIDES = ['add', 'make', 'playlists', 'original', 'dark', 'part'];
export function ownerGuideFromHash(hash) {
  const guide = routeParams(hash).get('guide');
  return OWNER_GUIDES.includes(guide) ? guide : '';
}
export function ownerGuideHash(guide, tab = '', item = '') {
  return `${ownerHash(tab, item)}&guide=${guide}`;
}

// The owner's screens name one thing inside a tab: the playlist or the look that is open.
export const ownerItemFromHash = hash => routeParams(hash).get('item') || '';
export function ownerHash(tab = '', item = '') {
  const params = new URLSearchParams({ screen: 'piece' });
  if (tab) params.set('tab', tab);
  if (tab && item) params.set('item', item);
  return `#${params}`;
}

// A subscribable view of window.location.hash.
//
// history.replaceState fires no `hashchange`, so in-app navigation has to send
// its own notification — synchronously, so that a caller which navigates and
// then reads the route back sees where it just went.
export function createStudioRouteStore(win = globalThis) {
  const read = () => String(win.location?.hash || '');
  const subscribe = listener => {
    win.addEventListener('hashchange', listener);
    win.addEventListener(STUDIO_ROUTE_EVENT, listener);
    return () => {
      win.removeEventListener('hashchange', listener);
      win.removeEventListener(STUDIO_ROUTE_EVENT, listener);
    };
  };
  const replace = hash => {
    const next = String(hash || '').startsWith('#') ? String(hash) : `#${hash || ''}`;
    if (read() === next) return false;
    try {
      win.history.replaceState(null, '', `${win.location.pathname}${win.location.search}${next}`);
    } catch {
      // Without history access the hash assignment is the only route we have;
      // it fires its own hashchange.
      win.location.hash = next;
      return true;
    }
    win.dispatchEvent(new Event(STUDIO_ROUTE_EVENT));
    return true;
  };
  // Screen changes and dedicated Card tool pages can be visited with Back.
  const push = (hash, state = null) => {
    const next = String(hash || '').startsWith('#') ? String(hash) : `#${hash || ''}`;
    if (read() === next) return false;
    try {
      win.history.pushState(state, '', `${win.location.pathname}${win.location.search}${next}`);
    } catch {
      win.location.hash = next;
      return true;
    }
    win.dispatchEvent(new Event(STUDIO_ROUTE_EVENT));
    return true;
  };
  return { read, subscribe, replace, push };
}
