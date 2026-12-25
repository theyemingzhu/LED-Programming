import { useEffect, useRef, useState } from 'react';
import './song.css';
import { NEW_MOMENT_FADE } from '../../lib/cardPlaylist.js';
import { columnsOf } from '../../lib/compColumns.js';
import { formatSongTime, partIndexAt, partText, songMoments } from '../../lib/stageSongShow.js';
import { useTimelineStore } from '../layout/timeline/useTimelineStore.js';
import { closeSong, pauseSong, playSong, selectPart, useSong } from './songStore.js';
import { playPad } from './StagePads.jsx';

// The planned song, one row above the pads: its parts in proportion, each with
// its look, and a player. As the song moves into a part, that part's comp plays.
export function StageSong({ grouping, update, musicOn, onNeedMusic }) {
  const song = useSong();
  const { plan, looks, playing, time, selected } = song;
  const timeline = useTimelineStore();
  const [kept, setKept] = useState(0);
  const current = partIndexAt(plan, time);
  const columnId = current < 0 ? null : looks[current];

  // Switch comps only as the song reaches a new part, so a pad tapped by hand holds until then.
  const shownPart = useRef(-1);
  const live = useRef({});
  live.current = { grouping, update };
  useEffect(() => {
    if (!playing) { shownPart.current = -1; return; }
    if (shownPart.current === current) return;
    shownPart.current = current;
    playPad(live.current.update, live.current.grouping, columnId);
  }, [playing, current, columnId]);
  // Music off means nothing is listening, so the song waits.
  useEffect(() => { if (!musicOn) pauseSong(); }, [musicOn]);
  useEffect(() => { setKept(0); }, [plan, looks]);

  if (!plan) return null;
  const names = new Map(columnsOf(grouping).map(column => [column.id, column.name]));
  const toggle = () => {
    if (playing) { pauseSong(); return; }
    if (!musicOn) onNeedMusic();
    playSong();
  };
  const keep = () => {
    let added = 0;
    timeline.edit(list => {
      // The untouched default patterns are not an authored Timeline: the song starts one.
      const base = timeline.implicit ? [] : list;
      const made = songMoments({ grouping, plan, looks, taken: base.map(entry => entry.id) })
        .map(item => ({ ...item, fade: { ...NEW_MOMENT_FADE } }));
      added = made.length;
      return added ? [...base, ...made] : list;
    });
    setKept(added);
  };
  return (
    <div className="stg-song" data-testid="stage-song">
      <div className="stg-song-row">
        <span className="stg-song-name" title={song.name}>{song.name}</span>
        <div className="stg-song-bar" role="group" aria-label="Parts of the song">
          {plan.parts.map((part, i) => (
            <button key={part.startS} type="button" className="stg-song-part" data-testid={`stage-song-part-${i + 1}`}
                    data-now={i === current || undefined} aria-pressed={selected === i} style={{ flexGrow: part.endS - part.startS }}
                    title={`${partText(part, names.get(looks[i]))}, from ${formatSongTime(part.startS)}. Tap to give it another look.`}
                    onClick={() => selectPart(i)}>
              {partText(part, names.get(looks[i]))}
            </button>
          ))}
          <i className="stg-song-head" aria-hidden="true" style={{ left: `${Math.min(100, (time / plan.durationS) * 100)}%` }}/>
        </div>
        <span className="stg-song-time" data-testid="stage-song-time">{formatSongTime(time)} / {formatSongTime(plan.durationS)}</span>
        <button type="button" className="stg-btn" data-testid="stage-song-play" title={playing ? 'Pause the song' : 'Play the song aloud and switch looks with it'} onClick={toggle}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="stg-btn" data-testid="stage-song-keep" disabled={kept > 0}
                title="Add these parts to the end of the Timeline, each as a Moment with its look" onClick={keep}>
          {kept ? 'Kept' : 'Keep as Timeline'}
        </button>
        <button type="button" className="stg-btn stg-square" data-testid="stage-song-close" aria-label="Close the song" title="Close the song" onClick={closeSong}>
          <svg className="stg-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        </button>
      </div>
      {selected !== null && <p className="stg-song-hint" role="status">Tap a look below to give it to this part.</p>}
      {kept > 0 && <p className="stg-song-hint" role="status">Added {kept} {kept === 1 ? 'Moment' : 'Moments'} to the Timeline. The song itself is not kept.</p>}
    </div>
  );
}
