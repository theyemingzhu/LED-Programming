import { useEffect, useMemo, useReducer, useRef } from 'react';
import { clearStageLight } from '../../lib/stageLight.js';
import './stage.css';
import { useProject } from '../../state/ProjectContext.jsx';
import { activeGrouping } from '../../lib/groupings.js';
import { physicalStrips, shownTwins } from '../../lib/stripTwins.js';
import { STAGE_SOURCES, initialStageSources, reduceStageSources, stageSourceSentence } from '../../lib/stageSources.js';
import { useGroupings } from '../layout/hooks/useGroupings.js';
import { openPaintLive } from '../layout/canvas/PaintLiveBar.jsx';
import { useKeepPaintTake } from '../layout/canvas/useKeepPaintTake.js';
import { exitPaintLive, getPaintLive, startPaintRecording, usePaintLive } from '../layout/canvas/paintLiveStore.js';
import { StageTopBar } from './StageTopBar.jsx';
import { StageTools } from './StageTools.jsx';
import { StagePads } from './StagePads.jsx';
import { StageSong } from './StageSong.jsx';
import { closeSong, pickSongLook } from './songStore.js';
import { stagePanels } from './StageSourcePanels.js';

// Stage: Layout seen as an instrument, for playing a lit piece live. The canvas
// stays where it is (LayoutScreen only dresses it differently, .la--stage) and
// these parts sit round it. Painting is Paint live itself (paintLiveStore), so
// the lights follow as they already do. `onEnter` readies Layout and returns
// the function that puts it back.
export function Stage({ state, liveFrameRef, onEnter, onDone }) {
  const { projectId, projectName } = useProject();
  const paint = usePaintLive();
  const strips = useMemo(() => physicalStrips(state.strips || []), [state.strips]);
  const shown = useMemo(() => strips.filter(strip => !state.hidden?.[strip.id]), [strips, state.hidden]);
  const art = useMemo(() => [...shown, ...shownTwins(state.strips, state.hidden)], [shown, state.strips, state.hidden]);
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const [sources, dispatch] = useReducer(reduceStageSources, undefined, initialStageSources);
  const keepTake = useKeepPaintTake(shown);
  const musicMeter = useRef(null);
  const meters = useMemo(() => ({ music: musicMeter }), []);

  const live = useRef({});
  live.current = { onEnter, onDone, keepTake };

  useEffect(() => {
    const painting = getPaintLive().active;
    const restore = live.current.onEnter();
    return () => {
      // Leaving by any door keeps a take that is still recording.
      if (getPaintLive().recording) live.current.keepTake();
      if (!painting) exitPaintLive();
      // Nothing of Stage keeps sounding or lighting the piece once it is closed.
      closeSong();
      clearStageLight();
      restore?.();
    };
  }, []);
  // Stage is Paint live: enter it, and come back to it if something ended it.
  useEffect(() => { if (!paint.active) openPaintLive(grouping); }, [paint.active]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = () => {
    if (getPaintLive().recording) live.current.keepTake();
    live.current.onDone();
  };

  // Escape leaves (not while recording). Layout's own keys sleep meanwhile, so
  // Delete or a tool letter cannot change a piece nobody can see the panels of.
  useEffect(() => {
    const onKey = event => {
      if (event.target.closest?.('input, select, textarea, [contenteditable="true"]')) return;
      event.stopPropagation();
      if (event.key === 'Escape' && !getPaintLive().recording) live.current.onDone();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const mounted = STAGE_SOURCES.filter(source => source.id !== 'hands' && (sources.on[source.id] && (stagePanels[source.id] || sources.panel === source.id)));
  const say = paint.say || stageSourceSentence(sources);

  return (
    <>
      <StageTopBar projectName={projectName} sources={sources} onSource={id => dispatch({ type: 'toggle', id })}
                   recording={paint.recording} canRecord={shown.length > 0}
                   onRecord={() => (paint.recording ? keepTake() : startPaintRecording(shown))} onDone={done} meters={meters}/>
      <StageTools paint={paint}/>
      <div className="stg stg-hint">
        {say && <span className="stg-say" role="status" data-testid="stage-say">{say}</span>}
        <span>{shown.length ? 'Drag to paint light · tap for a ripple · hold to light it all' : 'Add a strip in Layout to play it here.'}</span>
      </div>
      <aside className="stg stg-panel" data-testid="stage-panel" data-source={sources.panel || undefined} hidden={!sources.panel}>
        {mounted.map(source => {
          const Panel = stagePanels[source.id];
          return (
            <div key={source.id} className="stg-panel-body" hidden={sources.panel !== source.id}>
              {Panel
                ? <Panel active={sources.on[source.id]} strips={shown} projectId={projectId} meters={meters}/>
                : <><h2 className="stg-panel-title">{source.name}</h2><div className="stg-panel-card">This part is being built.</div></>}
            </div>
          );
        })}
      </aside>
      <footer className="stg stg-deck">
        <div data-testid="stage-song-slot">
          <StageSong grouping={grouping} update={update} musicOn={sources.on.music} onNeedMusic={() => dispatch({ type: 'toggle', id: 'music' })}/>
        </div>
        <StagePads groupings={groupings} update={update} strips={shown} art={art} viewBox={state.viewBox} liveFrameRef={liveFrameRef}
                   onPick={columnId => pickSongLook(columnId, grouping, update)}/>
      </footer>
    </>
  );
}
