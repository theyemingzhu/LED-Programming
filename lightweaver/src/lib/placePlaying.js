// What a group of linked pieces was last told to play, kept with the list of
// linked pieces: { all: { look, brightness } | null, own: { [artworkId]: same } }.
// A look is kept by its name, because each card has its own id for it. Pieces that
// are not in `own` follow the group. Contract: docs/place-set.md.
import { keepBrightness } from './pieceResume.js';
import { lookIdFor } from './placeSession.js';
import { sharedLook } from './placeSet.js';

const SAME = 0.02;
const near = (a, b) => Math.abs(a - b) <= SAME;
const key = value => String(value ?? '').trim().toLowerCase();

const now = piece => {
  const look = piece.looks.find(item => item.id === piece.currentLookId)?.name;
  return look && piece.brightness !== null ? { look: look.slice(0, 80), brightness: keepBrightness(piece.brightness) } : null;
};
const same = (a, b) => Boolean(a && b) && key(a.look) === key(b.look) && near(a.brightness, b.brightness);

/**
 * The record after a press. `who` is 'all' or one piece's id; `pieces` are the
 * linked pieces as they play now. A piece that was not found keeps its own look,
 * unless everyone was given a new one.
 */
export function playingAfter(before, { who, pieces }) {
  const found = pieces.filter(piece => piece.reachable);
  if (who !== 'all') {
    const plays = now(found.find(piece => piece.artworkId === who) || { looks: [], brightness: null });
    if (!plays) return before || null;
    const own = { ...before?.own };
    if (same(plays, before?.all)) delete own[who]; else own[who] = plays;
    return { all: before?.all || null, own };
  }
  const shared = sharedLook(found);
  const lead = found.map(now).find(Boolean);
  if (!lead) return before || null;
  // A mood can give each piece its own look: then there is no look of the group.
  const all = shared ? lead : null;
  const own = {};
  for (const piece of pieces) {
    const plays = piece.reachable ? now(piece) : null;
    if (plays && !same(plays, all)) own[piece.artworkId] = plays;
    else if (!piece.reachable && before?.own?.[piece.artworkId] && (!all || key(before.all?.look) === key(all.look))) own[piece.artworkId] = before.own[piece.artworkId];
  }
  return { all, own };
}

const wantedFor = (playing, piece) => playing?.own?.[piece.artworkId] || playing?.all || null;

/** Does any piece that was found play something else than what is remembered? */
export function playsSomethingElse(playing, pieces) {
  return pieces.some(piece => {
    const wanted = piece.reachable ? wantedFor(playing, piece) : null;
    if (!wanted) return false;
    if (piece.blackout) return true;
    const id = lookIdFor(piece, wanted.look);
    // A look it does not have any more cannot be put back, so it is no reason to ask.
    if (id && id !== piece.currentLookId) return true;
    return piece.brightness !== null && !near(piece.brightness, Math.min(wanted.brightness, piece.ceiling ?? 1));
  });
}

/** The remembered looks in the form the place already knows how to send (recallScene). */
export function playingAsMood(playing, pieces) {
  const items = pieces.map(piece => ({ piece, wanted: wantedFor(playing, piece) })).filter(item => item.wanted);
  return {
    name: 'What was playing',
    payload: { version: 1, playing: null, pieces: items.map(({ piece, wanted }) => ({ artworkId: piece.artworkId, lookId: null, lookName: wanted.look, brightness: wanted.brightness })) },
  };
}
