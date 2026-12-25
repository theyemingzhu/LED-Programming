// The song strip's sums: the time it shows, the part that is playing and the
// Moments a planned show becomes. Pure.

import { SONG_PART_NAMES } from './stageSong.js';
import { makeCompPlaylistItem } from './cardPlaylist.js';

export function formatSongTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The place in plan.parts of the part playing at `timeS`, or -1 with no parts. */
export function partIndexAt(plan, timeS) {
  const parts = plan?.parts || [];
  if (!parts.length) return -1;
  const at = parts.findIndex(part => (Number(timeS) || 0) < part.endS);
  return at < 0 ? parts.length - 1 : at;
}

export const partText = (part, lookName) => [SONG_PART_NAMES[part.kind] || part.kind, lookName].filter(Boolean).join(' · ');

/**
 * The show as Timeline Moments, one a part, each playing its look (a comp of
 * `grouping`) for as long as the part lasts. `taken` are ids already in use.
 */
export function songMoments({ grouping, plan, looks = {}, taken = [] }) {
  const used = new Set(taken);
  const out = [];
  let startS = 0;
  (plan?.parts || []).forEach((part, i) => {
    const item = makeCompPlaylistItem(grouping, looks[i]);
    if (!item) return;
    let id = item.id;
    for (let n = 2; used.has(id); n += 1) id = `${item.id}-${n}`;
    used.add(id);
    // Rounded from the running time, so whole seconds do not drift from the song.
    const seconds = Math.max(1, Math.round(part.endS) - Math.round(startS));
    startS = part.endS;
    out.push({ ...item, id, dwellSeconds: seconds });
  });
  return out;
}
