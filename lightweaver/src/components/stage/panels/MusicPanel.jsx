// Stage's Music panel. Props: { active, strips, projectId, meters }.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import './stage-panels.css';
import './music.css';
import { INPUT_FILE_ACCEPT, LIGHT_INPUTS, lightInput } from '../../../lib/lightInputs.js';
import { soundSource } from '../../../lib/soundSourceControl.js';
import { REACTIONS } from '../../../lib/soundReaction.js';
import { STAGE_REACT_DEFAULT, setStageReact } from '../../../lib/stageReact.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { columnsOf } from '../../../lib/compColumns.js';
import { useGroupings } from '../../layout/hooks/useGroupings.js';
import { feedInput, musicLevels } from '../musicDriver.js';
import { getSong, pauseSong, planShow, useSong } from '../songStore.js';

const PLACES = [
  { id: 'drums', name: 'Drums', to: 'from the centre' },
  { id: 'bass', name: 'Bass', to: 'inner rings' },
  { id: 'melody', name: 'Melody', to: 'one petal a note' },
  { id: 'highs', name: 'Highs', to: 'sparks on the rim' },
];

// The last choice of this visit, like Layout's own "Listens to".
let lastInput = 'mic';
let lastMove = STAGE_REACT_DEFAULT;
const MOVES = REACTIONS.filter(reaction => reaction.id !== 'off');


export default function MusicPanel({ active, strips, projectId, meters }) {
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  const song = useSong();
  const [chosen, setChosen] = useState(() => (lightInput(soundSource.getState().mode) ? soundSource.getState().mode : lastInput));
  const [move, setMove] = useState(lastMove);
  const inputFileRef = useRef(null);
  const songFileRef = useRef(null);
  const meterRefs = useRef({});
  const needsFile = Boolean(INPUT_FILE_ACCEPT[chosen]);

  const [groupings] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  useEffect(() => { if (active) setStageReact(move); }, [active, move]);

  useEffect(() => {
    if (!active) return undefined;
    // A file input needs its file again; until then Music hears the microphone.
    const start = INPUT_FILE_ACCEPT[lastInput] ? 'mic' : lastInput;
    if (!getSong().playing && !lightInput(soundSource.getState().mode)) {
      setChosen(start);
      void soundSource.startInput(start);
    }
    const unsubscribe = soundSource.subscribeBands(bands => feedInput(bands, soundSource.getBeat().kick));
    let frame = 0;
    const draw = () => {
      const levels = musicLevels();
      for (const { id } of PLACES) meterRefs.current[id]?.style.setProperty('--v', levels[id].toFixed(2));
      const chip = meters?.music?.current;
      chip?.style.setProperty('--a', levels.bass.toFixed(2));
      chip?.style.setProperty('--b', levels.melody.toFixed(2));
      chip?.style.setProperty('--c', levels.highs.toFixed(2));
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      setStageReact(null);
      pauseSong();
      soundSource.stop();
    };
  }, [active, meters]);

  const choose = id => {
    lastInput = id;
    setChosen(id);
    soundSource.stop();
    if (!INPUT_FILE_ACCEPT[id]) void soundSource.startInput(id);
  };
  const onInputFile = event => {
    const file = event.target.files?.[0];
    if (file) void soundSource.startInput(chosen, { file });
  };
  const onSongFile = event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void planShow(file, columnsOf(grouping).map(column => column.id));
  };

  return (
    <>
      <h2 className="stg-panel-title">Music</h2>
      <div className="stg-panel-card">
        <label className="stg-cap" htmlFor="stg-music-input">Listens to</label>
        <select id="stg-music-input" className="stg-field" data-testid="stage-music-input" value={chosen}
                title={lightInput(chosen)?.hint} onChange={event => choose(event.target.value)}>
          {LIGHT_INPUTS.map(input => <option key={input.id} value={input.id}>{input.menu}</option>)}
        </select>
        {needsFile && (
          <button type="button" className="stg-btn stg-big" title="Choose the file to play and follow" onClick={() => inputFileRef.current?.click()}>
            {source.mode === chosen && source.label ? source.label : 'Choose a file…'}
          </button>
        )}
        <input ref={inputFileRef} type="file" hidden accept={INPUT_FILE_ACCEPT[chosen]} onClick={event => { event.target.value = ''; }} onChange={onInputFile}/>
        {source.error && <p className="stg-note stg-music-error" role="alert" data-testid="stage-music-error">{source.error}</p>}
      </div>
      <div className="stg-panel-card">
        <span className="stg-cap">Each sound has its place</span>
        {PLACES.map(place => (
          <div className="stg-row" key={place.id} data-testid={`stage-music-${place.id}`}>
            <b>{place.name}</b>
            <span className="stg-row-to">{place.to}</span>
            <span className="stg-meter" aria-hidden="true" ref={node => { meterRefs.current[place.id] = node; }}/>
          </div>
        ))}
      </div>
      <div className="stg-panel-card">
        <label className="stg-cap" htmlFor="stg-music-move">How the light moves</label>
        <select id="stg-music-move" className="stg-field" data-testid="stage-music-move" value={move}
                title="How every look answers the music while Stage is open. Nothing is saved."
                onChange={event => { lastMove = event.target.value; setMove(lastMove); }}>
          {MOVES.map(reaction => <option key={reaction.id} value={reaction.id}>{reaction.id === 'full' ? 'By instrument' : reaction.name}</option>)}
        </select>
        <span className="stg-cap">Never flashes more than 3 times a second.</span>
      </div>
      <div className="stg-panel-card">
        <span className="stg-cap">A whole song</span>
        <button type="button" className="stg-btn stg-big" data-testid="stage-plan-song" disabled={song.busy || !strips.length}
                title="Choose a song. It stays on this device." onClick={() => songFileRef.current?.click()}>
          {song.busy ? 'Listening through…' : 'Plan a show from a song…'}
        </button>
        <input ref={songFileRef} type="file" hidden accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac" data-testid="stage-song-file" onChange={onSongFile}/>
        {song.error && <p className="stg-note stg-music-error" role="alert">{song.error}</p>}
        <span className="stg-cap">Finds the quiet parts, the build and the peak, and gives each a look.</span>
      </div>
    </>
  );
}
