import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import {
  MAX_TIMELINE_FADE_MS, NEW_MOMENT_FADE, isImplicitDefaultPatternPlaylist, makeComboPlaylistItem, makeCompPlaylistItem, makePatternPlaylistItem, makeSequencePlaylistItem,
  normalizeCardPlaylist, normalizePlaylistTiming, normalizePlaylistTuning,
} from '../../../lib/cardPlaylist.js';
import { normalizeGroupings, selectGrouping } from '../../../lib/groupings.js';
import { activeColumnId, firstColumnId, selectColumn } from '../../../lib/compColumns.js';
import { compChoices } from '../../../lib/compGrid.js';
import { stampArrangement } from '../../../lib/playlistArrangements.js';
import { normalizeSavedLooks } from '../../../lib/sectionLookModel.js';
import { controllerWithPlaylist, controllerWithPlaylistControls } from '../../../lib/playlistWrite.js';
import { timelineMoments } from '../../../lib/timeline.js';
import { varyMoment } from '../../../lib/timelineGenerator.js';
import { CARD_PATTERN_BANK } from '../../../lib/cardPatternBank.js';
import { lookColours } from './timelineColours.js';
import { mergeSceneRecordings } from '../../../lib/sceneRecordingConversion.js';
import { isPerforming, performDraft, usePerform } from './performStore.js';

// The Timeline's one store is the project's playlist (lib/cardPlaylist.js),
// read and written the way the Playlist screen does (lib/playlistWrite.js).
// `edit(fn)` hands fn the current entries and writes what it returns.

const freshId = (list, base) => {
  const used = new Set(list.map(entry => entry?.id));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
};

export function useTimelineStore() {
  const {
    projectId, strips, standaloneController, setStandaloneController, layoutGroupings, updateLayoutGroupings, flushProjectAutosave,
  } = useProject();
  const stripKey = (strips || []).map(strip => strip.id).join('|');
  const arrangements = useMemo(() => normalizeGroupings(layoutGroupings, strips), [layoutGroupings, stripKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const groupingIds = useMemo(() => arrangements.groupings.map(grouping => grouping.id), [arrangements]);
  const savedLooks = useMemo(() => normalizeSavedLooks(standaloneController?.looks), [standaloneController?.looks]);
  const sequenceAssets = useMemo(() => (standaloneController?.sequenceAssets || []).filter(asset =>
    asset?.mediaRef?.kind === 'indexeddb-sha256' && asset.mediaRef.sha256 === asset?.manifest?.lwseqSha256), [standaloneController?.sequenceAssets]);
  const normalize = useCallback(items => normalizeCardPlaylist(items, {
    savedLooks, sequenceAssets, allowEmpty: true, groupingIds, groupings: arrangements,
  }), [savedLooks, sequenceAssets, groupingIds, arrangements]);
  // Shown as Moments like any others, including the project's untouched default patterns.
  // While a take runs, the playlist it makes so far is shown in place of the saved one (performStore.js).
  const perform = usePerform();
  const draft = perform.phase === 'recording' ? perform.draft : null;
  const playlist = useMemo(() => normalize(draft || standaloneController?.playlist), [normalize, draft, standaloneController?.playlist]);
  const timing = useMemo(
    () => normalizePlaylistTiming(standaloneController?.controls?.playlist, { maxFadeMs: MAX_TIMELINE_FADE_MS }),
    [standaloneController?.controls?.playlist],
  );
  // A saved look has no layers to read colours from, so its Moment carries the colours of the patterns it plays.
  const timeline = useMemo(() => {
    const made = timelineMoments(playlist, timing, { groupings: arrangements });
    const looks = new Map(savedLooks.map(look => [look.id, lookColours(look)]));
    return { ...made, moments: made.moments.map(moment => (looks.get(moment.entry?.lookId)?.length ? { ...moment, colours: looks.get(moment.entry.lookId) } : moment)) };
  }, [playlist, timing, arrangements, savedLooks]);

  const implicit = isImplicitDefaultPatternPlaylist(standaloneController?.playlist);
  const latest = useRef({ playlist, normalize, implicit });
  latest.current = { playlist, normalize, implicit };
  const savePending = useRef(false);
  useEffect(() => {
    if (!savePending.current) return;
    savePending.current = false;
    flushProjectAutosave?.();
  }, [standaloneController, flushProjectAutosave]);

  const write = useCallback(items => {
    if (isPerforming()) return false; // the take owns the Timeline until Stop
    const normalized = latest.current.normalize(items);
    const result = setStandaloneController(prev => controllerWithPlaylist(prev, normalized));
    if (result?.ok === false) return false;
    savePending.current = true;
    return true;
  }, [setStandaloneController]);
  const edit = useCallback(fn => {
    const current = latest.current.playlist;
    const next = fn(current);
    if (!next || next === current) return false;
    return write(next);
  }, [write]);

  // A take lands (or is undone) as one write. `raw` is stored as it is.
  const commitPlaylist = useCallback((items, { raw = false } = {}) => {
    const next = raw ? items : latest.current.normalize(items);
    const result = setStandaloneController(prev => controllerWithPlaylist(prev, next));
    if (result?.ok === false) return false;
    savePending.current = true;
    return true;
  }, [setStandaloneController]);
  const rawPlaylist = standaloneController?.playlist;
  const rawRef = useRef(rawPlaylist);
  rawRef.current = rawPlaylist;
  const readRaw = useCallback(() => rawRef.current, []);

  const setControls = useCallback(patch => {
    const result = setStandaloneController(prev => controllerWithPlaylistControls(prev, patch));
    if (result?.ok !== false) savePending.current = true;
  }, [setStandaloneController]);

  // What a Moment can be made from. Same sources as the Playlist screen's library.
  const library = useMemo(() => ({
    comps: compChoices(arrangements),
    looks: savedLooks.map(look => ({ id: look.id, name: look.label || look.id })),
    patterns: CARD_PATTERN_BANK.map(pattern => ({ id: pattern.id, name: pattern.label || pattern.id })),
    recordings: sequenceAssets.map(asset => ({ id: asset.id, name: asset.label || asset.id })),
  }), [arrangements, savedLooks, sequenceAssets]);

  /**
   * Add a Moment made from { kind: 'comp'|'look'|'pattern'|'recording', id, columnId? (a comp of that arrangement), label?, tuning? }, before `index` (the end when omitted).
   * Returns the new Moment's id, or false when nothing was added.
   */
  const addMoment = useCallback((source, index = null) => {
    if (!source?.id) return false;
    let addedId = '';
    const written = edit(current => {
      // The untouched default patterns are not an authored timeline: the first thing added starts one.
      const list = latest.current.implicit ? [] : current;
      let item = null;
      if (source.kind === 'comp') item = makeCompPlaylistItem(arrangements.groupings.find(grouping => grouping.id === source.id), source.columnId || null);
      else if (source.kind === 'look') item = makeComboPlaylistItem(savedLooks.find(look => look.id === source.id));
      else if (source.kind === 'pattern') item = makePatternPlaylistItem(source.id);
      else if (source.kind === 'recording') item = makeSequencePlaylistItem(sequenceAssets.find(asset => asset.id === source.id));
      if (!item) return current;
      if (source.kind !== 'comp') item = stampArrangement(item, arrangements, layoutGroupings);
      const tuning = normalizePlaylistTuning(source.tuning);
      const label = typeof source.label === 'string' ? source.label.trim() : '';
      item = { ...item, ...(item.fade ? {} : { fade: { ...NEW_MOMENT_FADE } }), ...(label ? { label } : {}), ...(tuning ? { tuning } : {}), id: freshId(list, item.id) };
      addedId = item.id;
      const at = index === null || index === undefined ? list.length : Math.max(0, Math.min(list.length, index));
      return [...list.slice(0, at), item, ...list.slice(at)];
    });
    return written && addedId ? addedId : false;
  }, [edit, arrangements, savedLooks, sequenceAssets, layoutGroupings]);

  const removeMoment = useCallback(id => edit(list => list.filter(entry => entry.id !== id)), [edit]);
  const moveMoment = useCallback((id, toIndex) => edit(list => {
    const from = list.findIndex(entry => entry.id === id);
    if (from < 0 || toIndex < 0 || toIndex >= list.length || from === toIndex) return list;
    const next = list.slice();
    const [entry] = next.splice(from, 1);
    next.splice(toIndex, 0, entry);
    return next;
  }), [edit]);
  const tuneMoment = useCallback((id, patch) => edit(list => list.map(entry => {
    if (entry.id !== id) return entry;
    const { tuning: _old, ...rest } = entry;
    const tuning = patch ? normalizePlaylistTuning({ speed: 1, hueShift: 0, brightness: 1, ...(entry.tuning || {}), ...patch }) : null;
    return tuning ? { ...rest, tuning } : rest;
  })), [edit]);
  /** Replace the timeline with a generated one ({ playlist, timing }). Looks and patterns take the open arrangement, as the plus menu does. */
  const useGenerated = useCallback(({ playlist: made, timing: madeTiming }) => {
    if (!made?.length) return false;
    const stamped = made.map(entry => (entry.type === 'comp' ? entry : stampArrangement(entry, arrangements, layoutGroupings)));
    // One controller update for both: two queued updates would each start from the same previous controller.
    const normalized = latest.current.normalize(stamped);
    const result = setStandaloneController(prev => controllerWithPlaylistControls(controllerWithPlaylist(prev, normalized), { end: madeTiming?.end || 'repeat' }));
    if (result?.ok === false) return false;
    savePending.current = true;
    return true;
  }, [setStandaloneController, arrangements, layoutGroupings]);
  /** Take finished scene recordings into the project and give each a Moment at the end. Returns how many Moments were added. */
  const addSceneRecordings = useCallback((recordedController, ids) => {
    let added = 0;
    const result = setStandaloneController(prev => {
      const merged = mergeSceneRecordings(prev, recordedController, ids);
      added = merged.added;
      const normalized = normalizeCardPlaylist(merged.controller.playlist, {
        savedLooks: normalizeSavedLooks(merged.controller.looks), sequenceAssets: merged.controller.sequenceAssets,
        allowEmpty: true, groupingIds, groupings: arrangements,
      });
      return controllerWithPlaylist(merged.controller, normalized);
    });
    if (result?.ok === false) return 0;
    savePending.current = true;
    return added;
  }, [setStandaloneController, groupingIds, arrangements]);
  /** Give a comp Moment two or three new layer changes (replacing its own). */
  const varyOne = useCallback((id, options) => edit(list => varyMoment(list, id, options)), [edit]);
  /** Open the arrangement a Moment plays on (and, with `columnId`, its comp), so the Layers panel follows. */
  const openArrangement = useCallback((groupingId, columnId = null) => {
    if (!groupingId || !groupingIds.includes(groupingId)) return;
    const grouping = arrangements.groupings.find(item => item.id === groupingId);
    // A Moment that names no comp plays the first one (as the preview and the card do).
    const target = grouping?.columns?.some(column => column.id === columnId) ? columnId : (grouping ? firstColumnId(grouping) : null);
    const wantsColumn = target && grouping?.columns?.length > 0 && activeColumnId(grouping) !== target;
    if (wantsColumn) updateLayoutGroupings(selectColumn(arrangements, groupingId, target), { history: false });
    else if (groupingId !== arrangements.activeId) updateLayoutGroupings(selectGrouping(arrangements, groupingId), { history: false });
  }, [arrangements, groupingIds, updateLayoutGroupings]);

  return {
    projectId, arrangements, playlist, timing, timeline, library, savedLooks,
    edit, addMoment, removeMoment, moveMoment, tuneMoment, openArrangement, useGenerated, varyOne, implicit, addSceneRecordings,
    commitPlaylist, readRaw, setFadeMs: ms => setControls({ fadeMs: Math.max(0, Math.round(Number(ms) || 0)) }),
    setEnd: end => setControls({ end }),
    setPlayOnCard: enabled => setControls({ enabled: Boolean(enabled) }),
  };
}
