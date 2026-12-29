import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import {
  bareRouteFor,
  canonicalStudioHash,
  cardRouteFromHash,
  createStudioRouteStore,
  pieceSetupFromHash,
  pieceSetupHash,
  DEFAULT_CARD_SECTION,
  FIRST_RUN_CARD_SECTION,
  isBridgeCallbackHash,
  isLayoutSpecsRoute,
  normalizeStudioView,
  roomForView,
  STUDIO_ROOMS,
  STUDIO_ROUTE_EVENT,
  studioPageTitle,
  studioTabFromHash,
  studioViewFromHash,
} from './studioRoute.js';

const SCREEN_KEYS = ['card', 'layout', 'pattern', 'pattern-lab', 'show', 'discovery'];
const options = { screenKeys: SCREEN_KEYS, fallbackView: 'layout' };

test('a direct web Patterns entry starts its own download without loading Layout', async () => {
  // Run the shell's pre-render choice with a recording loader, without
  // evaluating any JSX or mounting a screen that could contact a card.
  const source = readFileSync(new URL('../v3/app.jsx', import.meta.url), 'utf8');
  const prepare = source.match(/async function prepareInitialScreen\(\) \{[\s\S]*?\n\}/)[0].replaceAll('import(', 'load(');
  async function downloads(hash, overrides = {}) {
    const requests = [];
    const lazyScreen = {};
    const screens = { pattern: lazyScreen };
    await runInNewContext(`(${prepare})()`, {
      __LIGHTWEAVER_BUILD_TARGET__: 'public-https', originalStudioEntryHash: hash,
      accessVisit: false, firstVisit: false, openedByWelcomeLink: false, bootstrapFirstRunSetupRoute() {},
      studioViewFromHash, SCREEN_KEYS, SCREEN_BY_ID: screens, ...overrides,
      async load(path) { requests.push(path); return {}; },
    });
    assert.equal(screens.pattern, lazyScreen, 'the lazy screen still owns fallback and recovery');
    return requests;
  }
  assert.deepEqual(await downloads('#screen=pattern'), ['./lw-pattern.jsx']);
  assert.deepEqual(await downloads('#screen=pattern', { __LIGHTWEAVER_BUILD_TARGET__: 'card-local' }), ['./lw-layout.jsx']);
  assert.deepEqual(await downloads('#screen=pattern', { accessVisit: true }), ['../components/projects/StudioAccessLanding.jsx']);
  assert.deepEqual(await downloads('#screen=card&section=install'), []);
  assert.deepEqual(await downloads('#screen=layout'), ['./lw-layout.jsx']);
});

function reconcile(hash) {
  // Exactly what the shell does: the screen is read out of the hash, and the
  // hash is then canonicalized against that same screen. Nothing else is
  // consulted, so there is no stored state that can be stale.
  return canonicalStudioHash(hash, studioViewFromHash(hash, options));
}

function fakeWindow(initialHash = '') {
  const target = new EventTarget();
  const win = {
    location: { pathname: '/', search: '', hash: initialHash },
    history: {
      replaceState(_state, _title, url) {
        const index = String(url).indexOf('#');
        win.location.hash = index === -1 ? '' : String(url).slice(index);
      },
    },
    addEventListener: (type, listener) => target.addEventListener(type, listener),
    removeEventListener: (type, listener) => target.removeEventListener(type, listener),
    dispatchEvent: event => target.dispatchEvent(event),
    // A direct `window.location.hash = …` assignment, which is how twenty-odd
    // screens navigate. The browser delivers hashchange a task later.
    assignHash(next) {
      win.location.hash = next;
      queueMicrotask(() => target.dispatchEvent(new Event('hashchange')));
    },
  };
  return win;
}

test('a screen that navigates by writing the hash keeps the destination it asked for', () => {
  // The regression. A card handoff finishes and writes #screen=pattern while
  // the card workspace is still on screen. Reconciliation must agree with the
  // URL, not overwrite it — whatever was showing a moment ago.
  assert.equal(reconcile('#screen=pattern'), '#screen=pattern');
  assert.equal(studioViewFromHash('#screen=pattern', options), 'pattern');
  assert.equal(reconcile('#screen=layout&mode=wire'), '#screen=card&section=setup&task=install-project');
  assert.equal(reconcile('#screen=discovery'), '#screen=discovery');
});

test('reconciling a route is idempotent, so repeating it can never move the owner', () => {
  // The old effect could run any number of times for reasons unrelated to
  // navigation. Under this contract every extra run is a no-op.
  for (const hash of [
    '#screen=pattern',
    '#screen=card&section=setup',
    '#screen=layout&mode=draw',
    '#screen=layout&mode=wire',
    '#screen=flash&mode=install',
    '#screen=card&section=nonsense',
    '#screen=pattern&section=install&mode=wire',
    '',
    '#v3',
  ]) {
    const once = reconcile(hash);
    assert.equal(reconcile(once), once, `not idempotent for ${hash || '(empty)'}`);
  }
});

test('the card workspace keeps its section, and defaults only when the hash names none', () => {
  assert.equal(reconcile('#screen=card&section=setup'), '#screen=card&section=setup');
  assert.equal(reconcile('#screen=card&section=install'), '#screen=card&section=install');
  assert.equal(reconcile('#screen=card&section=install&intent=update-card'), '#screen=card&section=install&intent=update-card');
  assert.equal(reconcile('#screen=card&section=overview&intent=update-card'), '#screen=card&section=overview');
  assert.equal(reconcile('#screen=card'), `#screen=card&section=${DEFAULT_CARD_SECTION}`);
  assert.equal(reconcile('#screen=card&section=nonsense'), `#screen=card&section=${DEFAULT_CARD_SECTION}`);
  // A section is meaningless off the card workspace and must not follow the
  // owner onto another screen.
  assert.equal(reconcile('#screen=pattern&section=install'), '#screen=pattern');
});

test('Setup preserves a validated journey task and discards task parameters everywhere else', () => {
  assert.deepEqual(cardRouteFromHash('#screen=card&section=setup&task=update-firmware'), {
    section: 'install', supportTool: '',
  });
  assert.equal(reconcile('#screen=card&section=setup&task=update-firmware'), '#screen=card&section=install&intent=update-card');
  assert.deepEqual(cardRouteFromHash('#screen=card&section=setup&task=made-up'), {
    section: 'setup', supportTool: '', task: '',
  });
  assert.equal(reconcile('#screen=card&section=setup&task=reconnect-card'), '#screen=card&section=setup&task=reconnect-card');
  assert.equal(reconcile('#screen=card&section=overview&task=reconnect-card'), '#screen=card&section=overview');
  assert.equal(reconcile('#screen=pattern&task=reconnect-card'), '#screen=pattern');
});

test('layout keeps draw as its only mode; old mode=wire opens Card install', () => {
  assert.equal(studioViewFromHash('#screen=layout&mode=wire', options), 'card');
  assert.equal(reconcile('#screen=layout&mode=wire'), '#screen=card&section=setup&task=install-project');
  assert.equal(studioViewFromHash('#screen=layout', options), 'layout');
  assert.equal(studioViewFromHash('#screen=layout&mode=draw', options), 'layout');
  assert.equal(reconcile('#screen=layout'), '#screen=layout');
  assert.equal(reconcile('#screen=layout&mode=draw'), '#screen=layout&mode=draw');
  // `install` is not a Layout mode.
  assert.equal(reconcile('#screen=layout&mode=install'), '#screen=layout');
  assert.equal(reconcile('#screen=pattern&mode=wire'), '#screen=pattern');
});

test('the Layout Specs deep link is valid only on the drawing workspace', () => {
  assert.equal(reconcile('#screen=layout&mode=draw&panel=specs'), '#screen=layout&mode=draw&panel=specs');
  assert.equal(isLayoutSpecsRoute('#screen=layout&mode=draw&panel=specs'), true);
  assert.equal(isLayoutSpecsRoute('#screen=layout&mode=draw&panel=other'), false);
  assert.equal(reconcile('#screen=layout&mode=draw&panel=other'), '#screen=layout&mode=draw');
  assert.equal(reconcile('#screen=card&section=overview&panel=specs'), '#screen=card&section=overview');
  assert.equal(reconcile('#screen=layout&mode=wire&panel=specs'), '#screen=card&section=setup&task=install-project');
});

test('legacy card entrances still resolve and are left in the URL as written', () => {
  assert.equal(studioViewFromHash('#screen=flash&mode=install', options), 'card');
  assert.equal(studioViewFromHash('#screen=setup', options), 'card');
  assert.equal(studioViewFromHash('#screen=installer', options), 'card');
  assert.equal(reconcile('#screen=flash&mode=install'), '#screen=flash&mode=install');
  assert.equal(reconcile('#screen=setup'), '#screen=setup');
  assert.deepEqual(cardRouteFromHash('#screen=flash&mode=install'), { section: 'install', supportTool: '' });
  assert.deepEqual(cardRouteFromHash('#screen=setup'), { section: 'setup', supportTool: '' });
  assert.deepEqual(cardRouteFromHash('#screen=installer'), { section: 'support', supportTool: 'guide' });
  assert.deepEqual(cardRouteFromHash('#screen=pattern'), { section: DEFAULT_CARD_SECTION, supportTool: '' });
});

test('Card support destinations are refreshable and unknown tools open the directory', () => {
  for (const tool of ['technician', 'guide', 'json', 'recovery', 'deployment', 'connection-log']) {
    const hash = `#screen=card&section=support&tool=${tool}`;
    assert.equal(reconcile(hash), hash);
    assert.deepEqual(cardRouteFromHash(hash), { section: 'support', supportTool: tool });
  }
  assert.deepEqual(cardRouteFromHash('#screen=card&section=support&tool=unknown'), {
    section: 'support', supportTool: '',
  });
  assert.equal(reconcile('#screen=card&section=settings&tool=color-order'), '#screen=card&section=settings&tool=color-order');
});

test('a fragment that is not a route does not invent a screen', () => {
  assert.equal(studioViewFromHash('#v3', options), 'layout');
  assert.equal(studioViewFromHash('', options), 'layout');
  assert.equal(studioViewFromHash('#screen=nonsense', options), 'layout');
  assert.equal(studioViewFromHash('#screen=nonsense', { ...options, fallbackView: 'card' }), 'card');
  assert.equal(studioViewFromHash('', { ...options, fallbackView: 'card' }), 'card');
  assert.equal(normalizeStudioView('patterns', options), 'pattern');
});

test('a bridge callback resolves to Layout without naming a screen', () => {
  assert.ok(isBridgeCallbackHash('#bridge-result?operation=install'));
  assert.equal(studioViewFromHash('#bridge-result?operation=install', options), 'layout');
});

test('in-app navigation notifies subscribers synchronously, because replaceState does not', () => {
  // Without this the derived screen would freeze: history.replaceState fires
  // no hashchange, so a rail click would move the URL and nothing else.
  const win = fakeWindow('#screen=layout');
  const store = createStudioRouteStore(win);
  const seen = [];
  const unsubscribe = store.subscribe(() => seen.push(store.read()));

  assert.equal(store.replace('#screen=pattern'), true);
  assert.deepEqual(seen, ['#screen=pattern']);
  assert.equal(store.read(), '#screen=pattern');

  // Navigating to where you already are is not a navigation. It must not
  // notify, and — the leak that made the previous fix unsafe — it must not
  // leave anything armed behind it either.
  assert.equal(store.replace('#screen=pattern'), false);
  assert.deepEqual(seen, ['#screen=pattern']);
  assert.equal(store.replace('#screen=layout'), true);
  assert.deepEqual(seen, ['#screen=pattern', '#screen=layout']);

  unsubscribe();
  store.replace('#screen=show');
  assert.deepEqual(seen, ['#screen=pattern', '#screen=layout']);
});

// F8 — where a bare URL lands, decided from the journey rather than a flag.
test('a fresh browser with nothing remembered lands on the setup ladder', () => {
  assert.equal(bareRouteFor({}), `#screen=card&section=${FIRST_RUN_CARD_SECTION}`);
  assert.equal(bareRouteFor(), `#screen=card&section=${FIRST_RUN_CARD_SECTION}`);
});

test('a remembered card with a complete saved project lands on the overview, not the ladder', () => {
  const rememberedCard = { id: 'lw-known-card' };
  const savedProject = {
    layout: { starterPending: false, strips: [{ id: 'strip-a', pixels: 60, pin: 21 }] },
    installation: { cardId: 'lw-known-card', projectRevision: 3, projectFingerprint: 'abc123' },
  };
  assert.equal(bareRouteFor({ savedProject, rememberedCard }), `#screen=card&section=${DEFAULT_CARD_SECTION}`);
});

test('a remembered card with an incomplete saved project still lands on the ladder', () => {
  const rememberedCard = { id: 'lw-known-card' };
  // Placement never finished.
  assert.equal(
    bareRouteFor({
      rememberedCard,
      savedProject: { layout: { starterPending: true, strips: [] }, installation: { cardId: 'lw-known-card' } },
    }),
    `#screen=card&section=${FIRST_RUN_CARD_SECTION}`,
  );
  // No strips placed even though the pending flag cleared.
  assert.equal(
    bareRouteFor({
      rememberedCard,
      savedProject: { layout: { starterPending: false, strips: [] }, installation: { cardId: 'lw-known-card' } },
    }),
    `#screen=card&section=${FIRST_RUN_CARD_SECTION}`,
  );
  // No installation record for this card at all.
  assert.equal(
    bareRouteFor({
      rememberedCard,
      savedProject: { layout: { starterPending: false, strips: [{ id: 'a', pixels: 60, pin: 21 }] } },
    }),
    `#screen=card&section=${FIRST_RUN_CARD_SECTION}`,
  );
  // Installation record names a DIFFERENT card than the one remembered.
  assert.equal(
    bareRouteFor({
      rememberedCard,
      savedProject: {
        layout: { starterPending: false, strips: [{ id: 'a', pixels: 60, pin: 21 }] },
        installation: { cardId: 'lw-some-other-card' },
      },
    }),
    `#screen=card&section=${FIRST_RUN_CARD_SECTION}`,
  );
});

test('a complete saved project with no remembered card still lands on the ladder', () => {
  const savedProject = {
    layout: { starterPending: false, strips: [{ id: 'strip-a', pixels: 60, pin: 21 }] },
    installation: { cardId: 'lw-known-card' },
  };
  assert.equal(bareRouteFor({ savedProject }), `#screen=card&section=${FIRST_RUN_CARD_SECTION}`);
});

test('a direct hash assignment reaches subscribers, one task later, with the URL already moved', async () => {
  const win = fakeWindow('#screen=card&section=overview');
  const store = createStudioRouteStore(win);
  const seen = [];
  store.subscribe(() => seen.push(store.read()));

  win.assignHash('#screen=pattern');
  // The window in which the old shell overwrote the destination: the URL has
  // moved, the listener has not run yet. Reconciling here must still agree
  // with the URL.
  assert.equal(store.read(), '#screen=pattern');
  assert.equal(reconcile(store.read()), '#screen=pattern');
  assert.deepEqual(seen, []);

  await new Promise(resolve => queueMicrotask(resolve));
  assert.deepEqual(seen, ['#screen=pattern']);
});

test('three rooms are derived from the view, and every view belongs to exactly one room', () => {
  assert.deepEqual(STUDIO_ROOMS.map(room => room.id), ['card', 'layout', 'looks']);
  assert.equal(roomForView('pattern').id, 'looks');
  assert.equal(roomForView('pattern-lab').id, 'looks');
  assert.equal(roomForView('playlist'), null);
  assert.equal(roomForView('show').id, 'looks');
  assert.equal(roomForView('card').id, 'card');
  assert.equal(roomForView('layout').id, 'layout');
  assert.equal(roomForView('discovery'), null);
  for (const view of SCREEN_KEYS.filter(view => view !== 'discovery')) {
    assert.equal(STUDIO_ROOMS.filter(room => room.views.includes(view)).length, 1, view);
  }
  assert.equal(roomForView('pattern').home, 'pattern');
  assert.equal(roomForView('show').home, 'pattern');
});

test('room names work as screen aliases, and old screen links keep their own screen', () => {
  assert.equal(normalizeStudioView('looks', options), 'pattern');
  assert.equal(normalizeStudioView('play', options), 'layout');
  assert.equal(normalizeStudioView('playlist', options), 'layout');
  assert.equal(studioViewFromHash('#screen=pattern-lab&patternId=aurora', options), 'pattern-lab');
  assert.equal(studioViewFromHash('#screen=show&tool=microphone', options), 'show');
});

test('the retired Playlist and Play routes open the Timeline under Layout', () => {
  for (const hash of ['#screen=playlist', '#screen=play', '#screen=playlist&tab=stacks']) {
    assert.equal(studioViewFromHash(hash, options), 'layout', hash);
    assert.equal(canonicalStudioHash(hash, 'layout'), '#screen=layout&time=open', hash);
  }
  const once = canonicalStudioHash('#screen=playlist', 'layout');
  assert.equal(canonicalStudioHash(once, 'layout'), once);
  // An ordinary Layout route does not open the Timeline by itself.
  assert.equal(canonicalStudioHash('#screen=layout', 'layout'), '#screen=layout');
  // A customer's strict route still refuses a maker screen under the old name.
  assert.equal(normalizeStudioView('playlist', { screenKeys: ['your-pieces'], fallbackView: 'your-pieces', strict: true }), 'your-pieces');
});

test('the tab key survives only where it names a real tab of that screen', () => {
  assert.equal(canonicalStudioHash('#screen=pattern&tab=stacks', 'pattern'), '#screen=pattern&tab=stacks');
  assert.equal(canonicalStudioHash('#screen=pattern&tab=scenes', 'pattern'), '#screen=pattern');
  assert.equal(canonicalStudioHash('#screen=card&section=overview&tab=stacks', 'card'), '#screen=card&section=overview');
  assert.equal(canonicalStudioHash('#screen=show&tool=microphone', 'show'), '#screen=show&tool=microphone');
  const once = canonicalStudioHash('#screen=pattern&tab=stacks&editStack=s1', 'pattern');
  assert.equal(canonicalStudioHash(once, 'pattern'), once);
  assert.equal(studioTabFromHash('#screen=pattern&tab=stacks', 'pattern'), 'stacks');
  assert.equal(studioTabFromHash('#screen=pattern&tab=scenes', 'pattern'), '');
  assert.equal(studioTabFromHash('#screen=show', 'show'), '');
});

test('the retired Show Scenes tab opens the Timeline under Layout', () => {
  const options = { screenKeys: ['card', 'layout', 'pattern', 'show'], fallbackView: 'card' };
  assert.equal(studioViewFromHash('#screen=show&tab=scenes', options), 'layout');
  assert.equal(studioViewFromHash('#screen=show', options), 'show');
  assert.equal(canonicalStudioHash('#screen=show&tab=scenes', 'layout'), '#screen=layout&time=open');
  assert.equal(studioTabFromHash('#screen=show&tab=scenes', 'show'), '');
});

test('the retired Mapper address opens Layout', () => {
  const options = { screenKeys: ['card', 'layout', 'pattern'], fallbackView: 'card' };
  assert.equal(normalizeStudioView('mapper', options), 'layout');
  assert.equal(studioViewFromHash('#screen=mapper', options), 'layout');
  // A customer who cannot reach Layout still lands on the card.
  assert.equal(normalizeStudioView('mapper', { screenKeys: ['card'], fallbackView: 'card' }), 'card');
});

test('the browser tab names the page, page first', () => {
  assert.equal(studioPageTitle({ view: 'layout' }), 'Layout · Lightweaver');
  assert.equal(studioPageTitle({ view: 'show' }), 'Live show · Lightweaver');
  assert.equal(studioPageTitle({ view: 'pattern', tab: 'ideas' }), 'Ideas · Lightweaver');
  assert.equal(studioPageTitle({ view: 'pattern', tab: 'stacks' }), 'Patterns · Lightweaver');
  assert.equal(studioPageTitle({ view: 'card', section: 'setup' }), 'Card · Lightweaver');
  assert.equal(studioPageTitle({ view: 'card', section: 'boards' }), 'Board Manager · Lightweaver');
  assert.equal(studioPageTitle({ view: 'layout', home: 'recent' }), 'Projects · Lightweaver');
  assert.equal(studioPageTitle({ view: 'pieces' }), 'Your pieces · Lightweaver');
  assert.equal(studioPageTitle({ view: 'nothing-known' }), 'Lightweaver');
});

test('the film and camera windows are part of the Layout address and of no other screen', () => {
  assert.equal(canonicalStudioHash('#screen=layout&film=open', 'layout'), '#screen=layout&film=open');
  assert.equal(canonicalStudioHash('#screen=layout&camera=open', 'layout'), '#screen=layout&camera=open');
  assert.equal(canonicalStudioHash('#screen=pattern&camera=open', 'pattern'), '#screen=pattern');
  assert.equal(canonicalStudioHash('#screen=layout&breathe=open', 'layout'), '#screen=layout&breathe=open');
  assert.equal(canonicalStudioHash('#screen=card&section=overview&breathe=open', 'card'), '#screen=card&section=overview');
  assert.equal(canonicalStudioHash('#screen=layout&film=yes', 'layout'), '#screen=layout');
  assert.equal(canonicalStudioHash('#screen=pattern&film=open', 'pattern'), '#screen=pattern');
});

test('Stage is part of the Layout address and of no other screen', () => {
  assert.equal(canonicalStudioHash('#screen=layout&stage=open', 'layout'), '#screen=layout&stage=open');
  assert.equal(canonicalStudioHash('#screen=pattern&stage=open', 'pattern'), '#screen=pattern');
  assert.equal(canonicalStudioHash('#screen=layout&stage=yes', 'layout'), '#screen=layout');
});

test('the wall of a place stays on Artworks and places, and never on the screens of someone who lives with a piece', () => {
  assert.equal(canonicalStudioHash('#screen=layout&home=artworks&wall=place-1', 'layout'), '#screen=layout&home=artworks&wall=place-1');
  assert.equal(canonicalStudioHash('#screen=layout&wall=place-1', 'layout'), '#screen=layout');
  assert.equal(canonicalStudioHash('#screen=layout&home=artworks&wall=no%20id', 'layout'), '#screen=layout&home=artworks');
  assert.equal(canonicalStudioHash('#screen=pieces&home=artworks&wall=place-1', 'pieces'), '#screen=pieces&home=artworks');
});

test('the two workshop windows are part of the Layout address and of no other screen', () => {
  assert.equal(canonicalStudioHash('#screen=layout&bench=repair', 'layout'), '#screen=layout&bench=repair');
  assert.equal(canonicalStudioHash('#screen=layout&bench=power', 'layout'), '#screen=layout&bench=power');
  assert.equal(canonicalStudioHash('#screen=layout&bench=other', 'layout'), '#screen=layout');
  assert.equal(canonicalStudioHash('#screen=pattern&bench=power', 'pattern'), '#screen=pattern');
});

test('a card and a piece chosen on another screen reach the install screen and go no further', () => {
  const none = { another: false, projectId: '', cardId: '' };
  const hash = pieceSetupHash({ projectId: 'lwproj-tree', cardId: 'lw-0123456789b1' });
  assert.equal(hash, '#screen=flash&mode=install&card=lw-0123456789b1&piece=lwproj-tree');
  assert.equal(canonicalStudioHash(hash, 'card'), hash);
  assert.deepEqual(pieceSetupFromHash(hash), { another: false, projectId: 'lwproj-tree', cardId: 'lw-0123456789b1' });
  assert.deepEqual(pieceSetupFromHash(pieceSetupHash({ cardId: 'lw-0123456789b1', another: true })), { another: true, projectId: '', cardId: 'lw-0123456789b1' });
  assert.equal(pieceSetupHash(), '#screen=flash&mode=install');
  // Anything that is not an id, or that belongs to another screen, is nothing.
  assert.deepEqual(pieceSetupFromHash('#screen=flash&mode=install&card=tree&piece=%3Cb%3E'), none);
  assert.deepEqual(pieceSetupFromHash('#screen=pieces&piece=artwork-3'), none);
  assert.equal(canonicalStudioHash(hash, 'layout'), '#screen=layout');
  assert.equal(canonicalStudioHash('#screen=card&section=overview&card=lw-0123456789b1&piece=x', 'card'), '#screen=card&section=overview');
  assert.equal(canonicalStudioHash('#screen=pieces&piece=artwork-3', 'pieces'), '#screen=pieces&piece=artwork-3');
});
