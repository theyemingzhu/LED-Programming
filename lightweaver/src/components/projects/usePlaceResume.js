import { useEffect, useRef, useState } from 'react';

import { playingAsMood, playsSomethingElse, rememberedLooks } from '../../lib/placePlaying.js';
import { rememberPlacePress, savePlaceResume } from '../../lib/placeResume.js';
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
  const presses = useRef(new Map());
  latest.current = { pieces, memory, artworks, linkedIds, target, options, members, presses: presses.current };
  const waiting = useRef(null);
  const timer = useRef(0);
  const saving = useRef(Promise.resolve());

  const save = async () => {
    const job = waiting.current;
    waiting.current = null;
    return savePlaceResume(job, latest);
  };
  // One save after another, so two never start from the same record.
  const saveSoon = () => { clearTimeout(timer.current); timer.current = 0; saving.current = saving.current.then(save).catch(() => {}); };
  const saveRef = useRef(saveSoon);
  saveRef.current = saveSoon;

  const note = (who, action) => {
    setTouched(true);
    if (!rememberPlacePress(waiting, latest, who, action)) return;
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
