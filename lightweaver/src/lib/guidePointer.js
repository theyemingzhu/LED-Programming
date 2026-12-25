// The pointer of the owner's guide: a soft ring around one real control and a
// few words beside it. This file is the logic only: which step comes next and
// where the current step is remembered. The drawing is
// components/pieces/GuidePointer.jsx.
//
// The step lives in sessionStorage so it survives the move from Your pieces to
// the piece's screen, and goes away with the tab. Only the ids below are ever
// believed; anything else stored there reads as no pointer.

export const GUIDE_POINTER_KEY = 'lightweaver.guidePointer.v1';

// The picture guides (GUIDE_WALKS in lib/ownerGuide.js), each as the pointer
// steps it walks through, in order. A step shows how far along it is.
export const GUIDE_PATHS = {
  add: ['add-open', 'add-pick', 'add-put'],
  make: ['make-colors', 'make-move', 'make-try', 'make-keep', 'make-put'],
  playlists: ['playlist-start', 'playlist-order', 'playlist-time', 'playlist-blend', 'playlist-play'],
  original: ['original-edit', 'original-back'],
};
const path = (id, step) => {
  const at = GUIDE_PATHS[id].indexOf(step.id);
  return [step.id, { ...step, next: GUIDE_PATHS[id][at + 1] || '', at: at + 1, of: GUIDE_PATHS[id].length }];
};
const PUT = { target: 'owner-put-button', text: 'Tap to put it on your piece.', use: 'click' };

// target: the control's data-testid. use: the event that means the person used it.
// inside: any control matching this counts as the same one (every row has a handle).
// next: the step that follows, or '' when the sequence ends.
export const GUIDE_POINTER_STEPS = {
  look: { target: 'piece-look-grid', text: 'Tap a look.', use: 'click', next: 'brightness' },
  brightness: { target: 'piece-brightness', text: 'Slide to dim or brighten.', use: 'change', next: '' },
  together: { target: 'your-pieces-together', text: 'Tap All together.', use: 'click', next: 'together-look' },
  'together-look': { target: 'place-look-all', text: 'Pick a look for every piece.', use: 'change', next: '' },
  check: { target: 'card-check-version-button', text: 'Tap to see if anything was sent.', use: 'click', next: '' },
  ...Object.fromEntries([
    path('add', { id: 'add-open', target: 'owner-add-open', text: 'Tap Add looks.', use: 'click' }),
    path('add', { id: 'add-pick', target: 'owner-collection', text: 'Tap a picture. Press Add to keep it.', use: 'click', inside: '[data-testid^="owner-add-"]:not([data-testid="owner-add-open"])', only: true }),
    path('add', { id: 'add-put', ...PUT }),
    path('make', { id: 'make-colors', target: 'make-colors', text: 'Tap the colors you like.', use: 'click' }),
    path('make', { id: 'make-move', target: 'make-movements', text: 'Tap a movement.', use: 'click' }),
    path('make', { id: 'make-try', target: 'make-try', text: 'Tap to see it on your piece.', use: 'click' }),
    path('make', { id: 'make-keep', target: 'make-keep', text: 'Tap to keep it.', use: 'click' }),
    path('make', { id: 'make-put', ...PUT }),
    path('playlists', { id: 'playlist-start', target: 'playlist-new', text: 'Tap to start a playlist.', use: 'click' }),
    path('playlists', { id: 'playlist-order', target: 'playlist-grip-0', text: 'Drag a look up or down.', use: 'pointerup', inside: '.owner-grip' }),
    path('playlists', { id: 'playlist-time', target: 'playlist-time-0', text: 'Choose how long it stays.', use: 'change', inside: '.owner-time' }),
    path('playlists', { id: 'playlist-blend', target: 'playlist-fade', text: 'Slide for a longer blend.', use: 'change' }),
    path('playlists', { id: 'playlist-play', target: 'playlist-play', text: 'Tap Play.', use: 'click' }),
    path('original', { id: 'original-edit', target: 'owner-edit', text: 'Tap Edit.', use: 'click' }),
    path('original', { id: 'original-back', target: 'owner-arrived-ask', text: 'Tap to put it back.', use: 'click' }),
  ]),
};

// The ids a sequence is started with.
export const GUIDE_SEQUENCES = ['look', 'together', 'check', ...Object.values(GUIDE_PATHS).map(steps => steps[0])];

export const isGuideStep = id => Object.prototype.hasOwnProperty.call(GUIDE_POINTER_STEPS, id);

// The step after `id`, or '' at the end of a sequence or for an unknown id.
export const stepAfter = id => (isGuideStep(id) ? GUIDE_POINTER_STEPS[id].next : '');

// One store of the current step. `getStorage` may throw or return null: then
// the pointer simply never shows.
export function createGuidePointerStore(getStorage = () => globalThis.sessionStorage) {
  const listeners = new Set();
  let memory = '';
  const storage = () => { try { return getStorage() || null; } catch { return null; } };
  const read = () => {
    let value = memory;
    const store = storage();
    if (store) { try { value = store.getItem(GUIDE_POINTER_KEY) || ''; } catch { value = memory; } }
    return isGuideStep(value) ? value : '';
  };
  const write = id => {
    memory = id;
    const store = storage();
    if (store) { try { if (id) store.setItem(GUIDE_POINTER_KEY, id); else store.removeItem(GUIDE_POINTER_KEY); } catch { /* memory holds it */ } }
    for (const listener of [...listeners]) listener();
  };
  return {
    read,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    // Begin a sequence. Ignores an id that is not a step.
    start(id) { if (isGuideStep(id)) write(id); },
    // The control of `from` was used: go to the next step, but only if `from` is still the current one.
    advance(from) { if (read() === from) write(stepAfter(from)); },
    // On to the next step without using the control.
    skip() { write(stepAfter(read())); },
    // Stop. With `only`, stop only if the current step is one of those.
    end(only) {
      const now = read();
      if (!now) return;
      if (only && !only.includes(now)) return;
      write('');
    },
  };
}

export const guidePointer = createGuidePointerStore();

// ---- where the bubble goes ----

// The part of `rect` ({ top, left, width, height }) inside the viewport, or null when none of it is.
// `inset` keeps room at the edges for the ring's own breathing space.
export function visiblePart(rect, view, inset = 0) {
  const top = Math.max(rect.top, inset);
  const left = Math.max(rect.left, inset);
  const bottom = Math.min(rect.top + rect.height, view.height - inset);
  const right = Math.min(rect.left + rect.width, view.width - inset);
  if (bottom <= top || right <= left) return null;
  return { top, left, width: right - left, height: bottom - top };
}

// Below or above the control, whichever has room (below when both do and the
// control is in the upper half), centred on it and kept inside the viewport.
// When neither side has room the bubble sits at the top of the viewport.
export function placeBubble({ target, bubble, view, gap = 12, margin = 8 }) {
  const roomBelow = view.height - (target.top + target.height) - margin;
  const roomAbove = target.top - margin;
  const need = bubble.height + gap;
  const lowerHalf = target.top + target.height / 2 > view.height / 2;
  let side = 'inside';
  if (roomBelow >= need && (!lowerHalf || roomAbove < need)) side = 'below';
  else if (roomAbove >= need) side = 'above';
  else if (roomBelow >= need) side = 'below';
  const top = side === 'below' ? target.top + target.height + gap
    : side === 'above' ? target.top - gap - bubble.height : margin;
  const centred = target.left + target.width / 2 - bubble.width / 2;
  const left = Math.min(Math.max(centred, margin), Math.max(margin, view.width - bubble.width - margin));
  return { top, left, side };
}
