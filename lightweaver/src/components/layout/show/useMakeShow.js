import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { readArtwork } from '../../../lib/artworkReading.js';
import { applyShow, planShow } from '../../../lib/showComposer.js';
import { normalizeGroupings } from '../../../lib/groupings.js';
import { columnsOf } from '../../../lib/compColumns.js';
import { isImplicitDefaultPatternPlaylist, normalizeCardPlaylist } from '../../../lib/cardPlaylist.js';
import { controllerWithPlaylist, controllerWithPlaylistControls } from '../../../lib/playlistWrite.js';
import { normalizeSavedLooks } from '../../../lib/sectionLookModel.js';
import { useCardTableLimits } from '../../../lib/useCardTableLimits.js';

export const MAKE_SHOW_EVENT = 'lw:make-show';
export const TIMELINE_PLAY_EVENT = 'lw:timeline-play';
export const openMakeShow = () => window.dispatchEvent(new Event(MAKE_SHOW_EVENT));

/**
 * Making a show from the artwork: what is on screen (`stage`: null, 'offer',
 * 'choose' or 'trying') and the writes. A show is written as ordinary
 * arrangement, comps and Moments; the project as it was is held until Keep, so
 * Put back returns both the arrangements and the Timeline.
 */
export function useMakeShow({ onShown }) {
  const {
    strips, allStrips, layers, layoutGroupings, updateLayoutGroupings, standaloneController, setStandaloneController, compiledWiring, flushProjectAutosave, projectId,
  } = useProject();
  const { limits } = useCardTableLimits();
  const [stage, setStage] = useState(null);
  const [trying, setTrying] = useState(null); // { name, comps, moments, plan, minutes, choice }
  const [played, setPlayed] = useState(0);
  const before = useRef(null); // { groupings, playlist, controls } as they were
  const wanted = stage === 'offer' || stage === 'choose';
  const reading = useMemo(() => (wanted ? readArtwork(strips, layers) : null), [wanted, strips, layers]);
  const implicit = isImplicitDefaultPatternPlaylist(standaloneController?.playlist);
  const existing = trying || implicit ? 0 : (standaloneController?.playlist || []).length;

  // Another project, or a piece with its lights taken away: nothing here applies any more.
  const none = !strips?.length;
  useEffect(() => { setStage(null); setTrying(null); before.current = null; }, [projectId]);
  useEffect(() => { if (none) { setStage(null); setTrying(null); before.current = null; } }, [none]);
  useEffect(() => {
    const open = () => { if (strips?.length) setStage('choose'); };
    window.addEventListener(MAKE_SHOW_EVENT, open);
    return () => window.removeEventListener(MAKE_SHOW_EVENT, open);
  }, [strips?.length]);
  // Once the show is in the project and on the Timeline, play it from the start.
  useEffect(() => {
    if (!played) return;
    window.dispatchEvent(new Event(TIMELINE_PLAY_EVENT));
    flushProjectAutosave?.();
  }, [played]); // eslint-disable-line react-hooks/exhaustive-deps

  const write = useCallback(({ plan, minutes, choice }) => {
    const base = before.current || {
      groupings: layoutGroupings, playlist: standaloneController?.playlist, controls: standaloneController?.controls,
    };
    const order = (compiledWiring?.runs || []).map(run => run.source?.stripId).filter(Boolean);
    const made = applyShow({ state: normalizeGroupings(base.groupings, strips), plan, minutes, wiringOrder: [...new Set(order)], maxRuns: limits.rangesPerZone, maxLayers: limits.zones });
    const result = setStandaloneController(prev => controllerWithPlaylistControls(controllerWithPlaylist(prev, normalizeCardPlaylist(made.playlist, {
      savedLooks: normalizeSavedLooks(prev?.looks), sequenceAssets: prev?.sequenceAssets || [], allowEmpty: true,
      groupingIds: made.state.groupings.map(grouping => grouping.id), groupings: made.state,
    })), made.timing));
    if (result?.ok === false) return;
    before.current = base;
    updateLayoutGroupings(made.state);
    const grouping = made.state.groupings.find(item => item.id === made.groupingId);
    setTrying({ name: grouping.name, comps: columnsOf(grouping).length, moments: made.playlist.length, plan, minutes, choice });
    setStage('trying');
    onShown?.();
    setPlayed(count => count + 1);
  }, [layoutGroupings, standaloneController, compiledWiring, strips, limits, setStandaloneController, updateLayoutGroupings, onShown]);

  const another = () => {
    const seed = trying.choice.seed + 1;
    write({ ...trying, plan: planShow({ parts: trying.plan.parts, moodId: trying.choice.moodId, seed }), choice: { ...trying.choice, seed } });
  };
  const finish = () => { before.current = null; setTrying(null); setStage(null); };
  const putBack = () => {
    const was = before.current;
    if (was) {
      setStandaloneController(prev => ({ ...(prev || {}), playlist: was.playlist, controls: was.controls }));
      updateLayoutGroupings(was.groupings);
    }
    finish();
  };
  return {
    stage, reading, trying, existing, strips, art: allStrips,
    offer: () => setStage('offer'), dismiss: () => setStage(null), choose: () => setStage('choose'),
    closeChooser: useCallback(() => setStage(trying ? 'trying' : null), [trying]),
    use: write, another, putBack, keep: finish,
  };
}
