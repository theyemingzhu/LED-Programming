import { useEffect, useRef, useState } from 'react';

import { playingAfter, playingAsMood, playsSomethingElse, rememberedLooks } from '../../lib/placePlaying.js';
import { resumeOf, saveResume } from '../../lib/pieceResume.js';
import { findPiece } from '../../lib/placeSession.js';
import { ALL_PIECES } from '../../lib/placeSet.js';

const SETTLE_MS = 1000;

/**
 * Remembers what the pieces of a place were told to play, and offers it again. It
 * wraps the session both screens use: each press goes out as before, and is saved
 * about a second after the last one. Nothing is saved without a press, nothing is
 * sent without one, and a save that fails changes nothing on screen.
 *   memory  { playing, savePlaying(playing), readOwnerSet, saveOwnerSet }, or null
 */
export function usePlaceResume(session, { memory, artworks, linkedIds, target, options }) {
  const { pieces, sending, members } = session;
  // Offered until someone presses anything: what they chose then is what counts.
  const [touched, setTouched] = useState(false);
  const latest = useRef({});
  latest.current = { pieces, memory, artworks, linkedIds, target, options, members };
  const waiting = useRef(null); // { whos: Set, group: bool, cleared: bool, unread: Set, looks: { [artworkId]: lookId } }
  const timer = useRef(0);
  const saving = useRef(Promise.resolve());

  const save = async () => {
    const job = waiting.current;
    waiting.current = null;
    const { pieces: shown, memory: api, artworks: all, linkedIds: ids, options: how } = latest.current;
    if (!job || !api || !shown || job.members !== latest.current.members) return;
    const told = piece => (job.whos.has(piece.artworkId) || (job.whos.has(ALL_PIECES) && ids.includes(piece.artworkId)));
    // A card gives a look its own brightness, so after a look the piece is read once
    // more. Every other press says what it leaves.
    const read = await Promise.all(shown.map(async piece => {
      if (!piece.reachable || !job.unread.has(piece.artworkId)) return piece;
      const artwork = all.find(item => item.id === piece.artworkId);
      const fresh = artwork ? await findPiece(artwork, { ...how, found: { [piece.cardId]: [piece.host] } }) : null;
      return fresh?.reachable ? fresh : piece;
    }));
    if (job.members !== latest.current.members) return;
    const group = read.filter(piece => ids.includes(piece.artworkId));
    let playing = api.playing || null;
    if (job.cleared) playing = null;
    else if (job.group) for (const who of job.whos) if (who === ALL_PIECES || ids.includes(who)) playing = playingAfter(playing, { who, pieces: group });
    if (JSON.stringify(playing) !== JSON.stringify(api.playing || null)) await api.savePlaying?.(playing);
    if (job.members !== latest.current.members) return;
    await Promise.all(read.filter(piece => piece.reachable && told(piece)).map(piece => {
      const resume = resumeOf(piece, { lookId: job.looks[piece.artworkId] });
      return resume ? saveResume(api, piece.artworkId, resume) : null;
    }));
  };
  // One save after another, so two never start from the same record.
  const saveSoon = () => { clearTimeout(timer.current); timer.current = 0; saving.current = saving.current.then(save).catch(() => {}); };
  const saveRef = useRef(saveSoon);
  saveRef.current = saveSoon;

  const note = (who, action) => {
    setTouched(true);
    if (action.livePatternId || !latest.current.memory) return;
    const job = waiting.current?.members === members ? waiting.current
      : { members, whos: new Set(), group: false, cleared: false, unread: new Set(), looks: {} };
    job.whos.add(who);
    for (const piece of latest.current.pieces || []) if (piece.looks.some(look => look.id === piece.currentLookId)) job.looks[piece.artworkId] = piece.currentLookId;
    for (const id of who === ALL_PIECES ? latest.current.linkedIds : [who]) {
      if (action.kind === 'look' || action.kind === 'look-id') job.unread.add(id); else if (['brightness', 'mood'].includes(action.kind)) job.unread.delete(id);
    }
    // Off keeps what the group plays. A playlist is not one look: the group forgets.
    if (action.kind === 'playlist' && action.verb === 'play') { if (who === ALL_PIECES) job.cleared = true; } else if (action.kind !== 'power') { job.group = true; job.cleared = false; }
    waiting.current = job;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveRef.current(), SETTLE_MS);
  };
  // The second starts when the cards have answered.
  useEffect(() => {
    if (!waiting.current || !timer.current) return;
    clearTimeout(timer.current);
    if (!sending) timer.current = setTimeout(() => saveRef.current(), SETTLE_MS);
  }, [sending]);
  // Closing the panel does not lose the last press.
  useEffect(() => () => { if (waiting.current) saveRef.current(); }, []);
  // Looking again is a fresh look at the pieces, unless a press is still being saved.
  const find = () => { if (!waiting.current) setTouched(false); return session.find(); };

  // A stopped press is not something the wall played. In a partial run
  // remember just the successful cards, including a slider or ripple.
  session.acceptedRef.current = (who, action, results) => {
    const changed = results.filter(result => result.status === 'changed');
    if (!changed.length) return;
    if (who !== ALL_PIECES || linkedIds.every(id => changed.some(item => item.artworkId === id))) note(who, action);
    else for (const item of changed) note(item.artworkId, action);
  };

  const group = (pieces || []).filter(piece => linkedIds.includes(piece.artworkId));
  const playing = memory?.playing || null;
  const offered = !touched && linkedIds.length >= 2 && Boolean(playing) && playsSomethingElse(playing, group);
  return {
    ...session, find,
    lastChoice: offered ? rememberedLooks(playing, group) : '',
    // Null when there is nothing to put back.
    putBack: offered ? () => { setTouched(true); return session.recall(playingAsMood(playing, group)); } : null,
  };
}
