// What a group of linked pieces was last told to play, kept with the list of
// linked pieces: { all: { look, brightness } | null, own: { [artworkId]: same } }.
// A look is kept by its name, because each card has its own id for it. Pieces that
// are not in `own` follow the group. Contract: docs/place-set.md.
import { keepBrightness } from './pieceResume.js';
import { lookIdFor } from './placeSession.js';
import { sharedLook } from './placeSet.js';
import { activeLivePattern } from './placeLivePatterns.js';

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

// A refused press can contradict a cached Off label without changing the power toggle.
export const reportedOff = piece => piece?.blackout === true && !piece.blackoutUnconfirmed;
const reportedStream = piece => piece.stream && !piece.streamUnconfirmed;

// A card can report the installed selection even while a stream covers it.
// Only the display changes here. The selection is still needed for recall.
export function pieceLookLine(piece) {
  if (reportedOff(piece)) return 'off';
  const look = !piece.lookConflict && piece.looks.find(item => item.id === piece.currentLookId)?.name;
  if (reportedStream(piece)) return look ? `${piece.stream} · card look ${look}` : piece.stream;
  const live = !piece.lookConflict && activeLivePattern(piece);
  if (live) return `${live.name} · Live only`;
  return look || (piece.lookConflict ? 'Look not confirmed' : 'its own look');
}

export function groupLookReport(heard) {
  const uncertain = heard.filter(piece => piece.stream || piece.lookConflict);
  const playing = uncertain.length || heard.some(piece => piece.blackout) ? null : sharedLook(heard);
  const line = !uncertain.length ? ''
    : uncertain.length === 1 ? `${uncertain[0].name} · ${pieceLookLine(uncertain[0])}`
    : uncertain.every(reportedStream) ? `${uncertain.length} pieces report live streams.` : 'Some looks are not confirmed.';
  return { playing, line };
}

export function groupControlLine(summary) {
  const counts = `${summary.discovered} discovered · ${summary.available} available`;
  if (summary.pending) return counts;
  if (summary.statusOnly) return `${counts} · Status only`;
  return `${counts} · ${summary.historical ? 'Last command · ' : ''}${summary.accepted} accepted · ${summary.verified} verified`;
}

// The library remembers names, not card-specific IDs. Don't claim a change
// from brightness alone, a missing piece or an ambiguous match.
export function rememberedLooks(playing, group) {
  if (!playing || group.length < 2 || new Set(group.map(piece => piece.cardId)).size !== group.length) return '';
  const choices = [];
  let changed = false;
  for (const piece of group) {
    if (!piece.cardId || !piece.reachable || piece.blackout || piece.lookConflict || piece.stream) return '';
    const wanted = key(wantedFor(playing, piece)?.look);
    const matches = piece.looks.filter(look => key(look.name) === wanted);
    if (!wanted || matches.length !== 1 || !matches[0].id || !piece.currentLookId
      || piece.looks.filter(look => look.id === piece.currentLookId).length !== 1) return '';
    choices.push(matches[0].name);
    if (matches[0].id !== piece.currentLookId) changed = true;
  }
  if (!changed) return '';
  const now = sharedLook(group);
  const prefix = now ? `The cards report ${now}. ` : '';
  if (choices.every(name => key(name) === key(choices[0]))) return `${prefix}Last group choice was ${choices[0]}.`;
  return choices.length === 2 ? `${prefix}Last choices were ${choices[0]} on ${group[0].name} and ${choices[1]} on ${group[1].name}.`
    : `${prefix}The group remembers a mix of looks.`;
}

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
