import { playheadTarget } from './timelineKeys.js';
import { EmptyHint } from '../layers/EmptyHint.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { heightForDrag, readTimelineSize, useGlideHeight, writeTimelineSize } from './timelineSize.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useCardStatus } from '../../../hooks/useCardStatus.js';
import { sameLiveProject } from '../../../lib/projectLifecycle.js';
import { cardSwitchPending } from '../../../lib/cardSwitch.js';
import { publishNotice } from '../../../lib/noticeLayer.js';
import { cardConnectionOptionsFor } from '../../../lib/cardConnection.js';
import { getCardLinkState } from '../../../lib/cardLink.js';
import { claimEditor } from '../../../lib/editorControl.js';
import { resumeEditor } from '../../../lib/installedLook.js';
import { postPlaylistControlToCard } from '../../../lib/cardLiveControl.js';
import {
  NEW_MOMENT_FADE, addMomentChange, duplicateMoment, removeMomentChange, renameMoment, setMomentBrightnessPoints, setMomentFade, setMomentLength, setMomentSpeedPoints,
  splitMoment, updateMomentChange,
} from '../../../lib/cardPlaylist.js';
import { compRecordingReason } from '../../../lib/compOverlayRecording.js';
import { resolveGrouping } from '../../../lib/groupings.js';
import { columnView } from '../../../lib/compColumns.js';
import { timelineStateAt } from '../../../lib/timeline.js';
import { timelinePreviewPlan } from '../../../lib/timelinePreview.js';
import { displayTime, nextMomentTime, previousMomentTime } from '../../../lib/timelineClock.js';
import {
  GUTTER_PX, clampZoom, fitPxPerSecond, formatClock, momentRects, timeToX, withLengthDraft, zoomAround,
} from '../../../lib/timelineLayout.js';
import { TimelineHeader, nextEnd } from './TimelineHeader.jsx';
import { FLAG_PX, TimelineRuler } from './TimelineRuler.jsx';
import { MomentsRow } from './MomentsRow.jsx';
import { LayerRows, NoLayersRow } from './LayerRows.jsx';
import { BrightnessRow } from './BrightnessRow.jsx';
import { SpeedRow } from './SpeedRow.jsx';
import { MomentList } from './MomentList.jsx';
import { SectionCueMenu } from './SectionCueButton.jsx';
import { TimelineMoreMenu } from './TimelineMore.jsx';
import { TOUCH_QUERY, useMediaMatch } from '../../../lib/useMediaMatch.js';
import { AddMenu, ChangeMenu, JoinPopover, MenuHead, MenuItem, MomentMenu, PopMenu, TunePopover, VaryConfirm } from './TimelineMenus.jsx';
import { TIMELINE_PLAY_EVENT, openMakeShow } from '../show/useMakeShow.js';
import { MakeTimeline } from './MakeTimeline.jsx';
import { ScenesToRecordings } from './ScenesToRecordings.jsx';
import { generatorInputs } from './generatorInputs.js';
import { hueOfColours } from '../../../lib/timelineGenerator.js';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { useTimelineStore } from './useTimelineStore.js';
import { useTimelineClock } from './useTimelineClock.js';
import { useTimelineFrame } from './useTimelineFrame.js';
import { TIMELINE_RELEASE_EVENT, publishTimelineFrame } from './timelineEngagement.js';
import { pieceShape } from '../../../lib/pieceShape.js';
import { momentName, momentColourStops } from './timelineColours.js';
import { layerChips } from './layerChips.js';
import { trackPointer } from './trackPointer.js';
import { previewNoteFor, useTimelineDrops } from './timelineDrop.js';
import { cardWaitSentences } from './cardWaits.js';
import {
  armTake, cancelTake, registerPerformHost, stopTake, tickTake, tidyLastTake, undoTake, usePerform,
} from './performStore.js';
import { atRealPace, easeFrame, GLANCE_MS, glanceRate } from '../../../lib/timelineGlance.js';
import { shownTwins } from '../../../lib/stripTwins.js';
import { nextTakeFadeMs, takeCountLabel, takeCounts } from '../../../lib/performTake.js';
import { isCompsGridOpen, setCompsGridOpen, useCompsGridOpen } from '../comps/compsGridStore.js';

const OPEN_KEY = 'lw_timeline_open';
const TALL_HEIGHT = 340;
const SIZE_KEY_STEP = 16;
const NARROW_PX = 600;
// Finger-sized buttons need this much for the whole bar.
const TOUCH_BAR_PX = 1040;

// Only one of the Comps sheet and the Timeline's layer rows is open at a time; the sheet wins at start.
const readOpen = () => { try { return window.localStorage.getItem(OPEN_KEY) === '1' && !isCompsGridOpen(); } catch { return false; } };
const remember = (key, value) => { try { window.localStorage.setItem(key, String(value)); } catch { /* Kept for this visit only. */ } };
const typing = element => Boolean(element?.closest?.('input, textarea, select, [contenteditable="true"]'));

const noLayersSentence = (moment, arrangements) => {
  if (moment.type === 'pattern') return 'Layers cannot change inside a pattern, because it plays on its own.';
  if (moment.type === 'sequence') return 'Layers cannot change inside a recording, because it plays as it was recorded.';
  if (moment.type === 'combo') return 'Layers cannot change inside a saved look, because it plays as it was saved.';
  const grouping = columnView(arrangements, moment.groupingId, moment.columnId || null);
  const reason = grouping ? compRecordingReason(resolveGrouping(arrangements, grouping)) : '';
  return reason ? `Layers cannot change inside this comp, because it plays as a recording on the card (it has ${reason}).` : '';
};

/**
 * The Timeline under the Layout canvas (docs/timeline.md). Closed it is one
 * row; open it draws the playlist in time. While engaged (playing, scrubbed or
 * a Moment selected) the canvas shows the timeline's picture at the playhead.
 */
export function TimelineBar({ state, onOpenChange = null, shown = null, liveCard, installedOnCard = false }) {
  const store = useTimelineStore();
  const { timeline, arrangements, timing } = store;
  const { strips, compiledWiring } = useProject();
  // Every strip in the card's logical (wiring) order: the line a held picture wipes along.
  const wiringOrder = useMemo(() => {
    const ids = (compiledWiring?.runs || []).map(run => run.source?.stripId).filter(Boolean);
    return ids.length ? [...new Set(ids)] : null;
  }, [compiledWiring]);
  const card = useCardStatus({ enabled: true });
  const moments = timeline.moments;
  const hasMoments = moments.length > 0;
  const end = timing.end || 'repeat';

  const rootRef = useRef(null);
  const bodyRef = useRef(null);
  const momentsTrackRef = useRef(null);
  const [open, setOpen] = useState(readOpen);
  // `fitMax`: as tall as its rows, up to this. `height`: exactly what the owner dragged it to, or null.
  const [{ fitMax, height }, setSize] = useState(readTimelineSize);
  const [width, setWidth] = useState(0);
  const [zoomStep, setZoomStep] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedChangeId, setSelectedChangeId] = useState(null);
  const [joinId, setJoinId] = useState(null); // the Moment whose incoming join is selected
  const [renamingId, setRenamingId] = useState(null);
  const [menu, setMenu] = useState(null); // { kind, id?, x, y }
  const [draft, setDraft] = useState(null);
  const [dropIndex, setDropIndex] = useState(null);
  const [engaged, setEngaged] = useState(false);
  const [loopOne, setLoopOne] = useState(false);
  const [making, setMaking] = useState(false);
  const varySeed = useRef(0);
  const pinchRef = useRef(0); // how far apart two fingers were at the last touch

  // #screen=layout&time=open opens it tall.
  // The Play entry asks again with `lw:timeline-open` when the route already names it.
  useEffect(() => {
    const openTall = () => { setOpen(true); setSize(size => ({ fitMax: Math.max(size.fitMax, TALL_HEIGHT), height: size.height && Math.max(size.height, TALL_HEIGHT) })); };
    const onRoute = () => {
      const route = new URLSearchParams(window.location.hash.slice(1));
      // The retired Playlist, Play and Show › Scenes addresses are read before the route settles on Layout.
      const retiredScenes = route.get('screen') === 'show' && route.get('tab') === 'scenes';
      if (route.get('time') === 'open' || ['playlist', 'play'].includes(route.get('screen')) || retiredScenes) openTall();
    };
    onRoute();
    const names = ['lw:timeline-open', 'hashchange'];
    names.forEach(name => window.addEventListener(name, name === 'lw:timeline-open' ? openTall : onRoute));
    return () => names.forEach(name => window.removeEventListener(name, name === 'lw:timeline-open' ? openTall : onRoute));
  }, []);
  useEffect(() => { remember(OPEN_KEY, open ? '1' : '0'); }, [open]);
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  // On a phone the drawer's tab is what opens and closes it. What was open at the start stays open.
  const drawn = useRef(false);
  useEffect(() => {
    if (shown === null) return;
    if (drawn.current || shown) setOpen(shown);
    drawn.current = true;
  }, [shown]);
  // One grid at a time: opening the Timeline folds the Comps sheet, and the sheet folds the Timeline.
  const sheetOpen = useCompsGridOpen();
  useEffect(() => { if (open) setCompsGridOpen(false); }, [open]);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return undefined;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const narrow = width > 0 && width < NARROW_PX;
  const touch = useMediaMatch(TOUCH_QUERY);
  // A narrow drawer needs More even on devices reporting a mouse.
  const compact = narrow || (touch && width < TOUCH_BAR_PX);

  // --- the selected Moment, the clock, the zoom -----------------------------
  const selected = moments.find(moment => moment.id === selectedId) || null;
  const loop = loopOne && selected ? { startMs: selected.startMs, endMs: selected.startMs + selected.lengthMs } : null;
  // The whole show in 20 seconds (lib/timelineGlance.js): from the start to the end, once.
  const [glance, setGlance] = useState(null); // when it began, or null
  const glancing = glance != null;
  const clock = useTimelineClock({ totalMs: timeline.lengthMs, end: glancing || end === 'hold' ? 'hold' : 'repeat', loop: glancing ? null : loop, rate: glancing ? glanceRate(timeline.lengthMs, moments.length) : 1 });
  const shownMs = displayTime(clock.tMs, timeline.lengthMs, end === 'hold' ? 'hold' : 'repeat');

  const viewWidth = Math.max(120, width - GUTTER_PX - 2);
  const fit = fitPxPerSecond(timeline.lengthMs, viewWidth);
  const pxPerSecond = clampZoom(fit * (1 + (zoomStep / 100) * 31));
  const display = useMemo(() => {
    if (draft?.kind === 'length') return withLengthDraft(moments, draft.id, draft.value);
    if (draft?.kind === 'fade') return moments.map(moment => (moment.id === draft.id ? { ...moment, fadeMs: draft.value, fadeKind: draft.value === 0 && moment.fadeKind === 'cut' ? 'cut' : (moment.fadeKind === 'cut' ? 'blend' : moment.fadeKind) } : moment));
    return moments;
  }, [moments, draft]);
  const rects = momentRects(display, pxPerSecond);
  const totalPx = timeToX(display.reduce((sum, moment) => sum + moment.lengthMs, 0), pxPerSecond);
  const selectedIndex = display.findIndex(moment => moment.id === selectedId);
  const selectedRect = selectedIndex >= 0 ? rects[selectedIndex] : null;

  // --- engaging: the canvas shows the timeline ------------------------------
  const engage = useCallback(() => {
    setEngaged(true);
    state.enableLightPreview?.();
  }, [state]);
  const disengage = useCallback(() => { setEngaged(false); setGlance(null); clock.pause(); }, [clock]);

  // --- perform and record (performStore.js) -----------------------------------
  const perform = usePerform();
  const recording = perform.phase === 'recording';
  const hostLatest = useRef(null);
  hostLatest.current = { store, clock, engage, totalMs: timeline.lengthMs, end };
  useEffect(() => registerPerformHost({
    now: () => hostLatest.current.clock.timeRef.current,
    // Take time starts from where the playhead is shown, not from how long the clock has run.
    normalize: () => { const h = hostLatest.current; h.clock.seek(displayTime(h.clock.timeRef.current, h.totalMs, h.end === 'hold' ? 'hold' : 'repeat')); },
    playing: () => hostLatest.current.clock.playing,
    play: () => hostLatest.current.clock.play(),
    pause: () => hostLatest.current.clock.pause(),
    engage: () => hostLatest.current.engage(),
    base: () => (hostLatest.current.store.implicit ? [] : hostLatest.current.store.playlist),
    raw: () => hostLatest.current.store.readRaw(),
    fade: () => ({ ms: hostLatest.current.store.timing.fadeMs, kind: 'blend' }),
    commit: items => hostLatest.current.store.commitPlaylist(items),
    restore: raw => hostLatest.current.store.commitPlaylist(raw, { raw: true }),
  }), []);
  useEffect(() => {
    if (!recording) return undefined;
    const timer = window.setInterval(tickTake, 250);
    return () => window.clearInterval(timer);
  }, [recording]);
  const onRecord = () => { if (perform.phase === 'idle') armTake(); else if (perform.phase === 'armed') cancelTake(); else stopTake(); };
  const tlState = useMemo(() => (engaged && hasMoments ? timelineStateAt(moments, clock.tMs, { end: end === 'hold' ? 'hold' : 'repeat' }) : null), [engaged, hasMoments, moments, clock.tMs, end]);
  const plan = useMemo(() => {
    const shown = timelinePreviewPlan(moments, tlState, clock.tMs);
    return glance == null ? shown : atRealPace(shown, (performance.now() - glance) / 1000);
  }, [moments, tlState, clock.tMs, glance]);
  const { frame: sharpFrame, error, retry } = useTimelineFrame({ plan, buildInputs: state.buildFrameInputsFor, groupings: arrangements, enabled: engaged && hasMoments, wiringOrder, savedLooks: store.savedLooks });
  const eased = useRef({ frame: null, at: 0 });
  const frame = useMemo(() => {
    const at = performance.now();
    const next = glancing ? easeFrame(eased.current.frame, sharpFrame, at - eased.current.at) : sharpFrame;
    eased.current = { frame: next, at };
    return next;
  }, [sharpFrame, glancing]);
  const playingMoment = tlState ? moments[tlState.index] : null;
  const label = playingMoment ? momentName(playingMoment, arrangements) : '';
  useEffect(() => { publishTimelineFrame({ engaged: engaged && hasMoments, frame, error, retry, label }); }, [engaged, hasMoments, frame, error, retry, label]);
  useEffect(() => () => publishTimelineFrame({ engaged: false, frame: null }), []);
  // The Layers panel follows the Moment under the playhead.
  const playingGrouping = playingMoment ? (playingMoment.type === 'comp' ? playingMoment.groupingId : playingMoment.entry?.groupingId) : null;
  const playingColumn = playingMoment?.type === 'comp' ? playingMoment.columnId || null : null;
  useEffect(() => { if (playingGrouping) store.openArrangement(playingGrouping, playingColumn); }, [playingGrouping, playingColumn]); // eslint-disable-line react-hooks/exhaustive-deps

  // A take keeps the clock running and the canvas on the Timeline while the sheet is open for cell clicks.
  useEffect(() => { if (sheetOpen) { setOpen(false); if (!recording) disengage(); } }, [sheetOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleOpen = () => {
    if (open && !recording) disengage();
    // Show the first Add button at its final position. A height glide can
    // move it off a stationary pointer between press and release.
    if (!open && !hasMoments) skipGlide();
    setOpen(value => !value);
  };
  const select = useCallback((id, atMs) => {
    const moment = moments.find(item => item.id === id);
    setSelectedId(id);
    setSelectedChangeId(null);
    setJoinId(null);
    if (moment) {
      setGlance(null);
      clock.seek(atMs === undefined ? moment.startMs : atMs);
      engage();
    }
  }, [moments, clock, engage]);
  // A selected Moment that no longer exists lets go.
  useEffect(() => { if (selectedId && !moments.some(moment => moment.id === selectedId)) setSelectedId(null); }, [moments, selectedId]);

  // Stopped where it feels wrong: that Moment is selected, at that spot, with the Timeline open to change it.
  const stopGlance = () => {
    const at = Math.min(clock.timeRef.current, Math.max(0, timeline.lengthMs - 1));
    const moment = moments.find(item => at >= item.startMs && at < item.startMs + item.lengthMs);
    setGlance(null);
    clock.pause();
    setOpen(true);
    if (moment) select(moment.id, at);
  };
  const startGlance = () => {
    if (recording || !hasMoments) return;
    if (glancing) { stopGlance(); return; }
    setSelectedId(null); setSelectedChangeId(null); setJoinId(null);
    clock.seek(0);
    setGlance(performance.now());
    engage();
    clock.play();
  };
  // Seen to its end: back at the start, ready to play.
  const glanced = glancing && !clock.playing && clock.tMs >= timeline.lengthMs;
  useEffect(() => { if (glanced) { setGlance(null); clock.seek(0); } }, [glanced]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = () => {
    if (recording) { stopTake(); return; }
    if (!hasMoments) return;
    if (glancing) { stopGlance(); return; }
    if (!clock.playing) {
      if (!selected) setSelectedId(moments[0].id);
      // Only Play can request an idle card. Visiting, seeking, and an
      // automatically moving playhead cannot take anyone's lights.
      const id = card.status?.cardId;
      void claimEditor(id, store.projectId, 'layout').then(generation => {
        if (generation !== null) resumeEditor(id, store.projectId);
      });
    }
    engage();
    clock.toggle();
  };
  const scrub = ms => {
    if (recording) return;
    if (glancing) { setGlance(null); clock.pause(); }
    clock.seek(ms);
    engage();
    const index = moments.findIndex(moment => ms >= moment.startMs && ms < moment.startMs + moment.lengthMs);
    if (index >= 0 && moments[index].id !== selectedId) { setSelectedId(moments[index].id); setSelectedChangeId(null); }
  };

  const toggleLoop = () => { if (!loopOne && !selected && hasMoments) setSelectedId(moments[0].id); setLoopOne(value => !value); };
  const nextFade = () => store.setFadeMs(nextTakeFadeMs(timing.fadeMs));

  // A comp chosen by hand takes the canvas back from the Timeline (timelineEngagement.js).
  const releaseRef = useRef(null);
  releaseRef.current = () => { if (!recording && engaged) disengage(); };
  useEffect(() => {
    const release = () => releaseRef.current?.();
    window.addEventListener(TIMELINE_RELEASE_EVENT, release);
    return () => window.removeEventListener(TIMELINE_RELEASE_EVENT, release);
  }, []);

  // A show just made from the artwork plays from its start, or from the Moment asked for (show/useMakeShow.js).
  const playFromStart = useRef(null);
  playFromStart.current = (at = 0) => { if (recording || !hasMoments) return; const moment = moments[at] || moments[0]; setSelectedId(moment.id); setSelectedChangeId(null); clock.seek(moment.startMs); engage(); clock.play(); };
  useEffect(() => {
    const start = event => playFromStart.current?.(event.detail?.at);
    window.addEventListener(TIMELINE_PLAY_EVENT, start);
    return () => window.removeEventListener(TIMELINE_PLAY_EVENT, start);
  }, []);

  // Escape leaves; Space plays while the Timeline is in use.
  // The listener is attached once and reads the newest state through a ref.
  // Attached afresh on every draw, it could miss a key: another key listener
  // that changes state makes React run waiting effects in the middle of the
  // event, and a listener added during an event is not called for that event.
  const keyHandler = useRef(null);
  keyHandler.current = event => {
    if (recording && (event.key === 'Escape' || event.key === ' ') && !typing(event.target)) { event.preventDefault(); stopTake(); return; }
    if (event.key === 'Escape' && engaged && !menu && !making && !typing(event.target)) { disengage(); return; }
    if (event.key === ' ' && !event.defaultPrevented && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const inUse = engaged || rootRef.current?.contains(document.activeElement);
      if (!inUse || typing(event.target) || event.target.closest?.('button, [role="menuitem"], [role="slider"], a')) return;
      event.preventDefault();
      play();
      return;
    }
    // Home, End and the arrows move the playhead while the Timeline is in use.
    // A control that already uses the key (a Moment, a slider, a menu, a field) keeps it.
    if ((event.key === 'Home' || event.key === 'End' || event.key === 'ArrowLeft' || event.key === 'ArrowRight')
        && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && hasMoments) {
      const inUse = engaged || rootRef.current?.contains(document.activeElement);
      if (!inUse || menu || making || typing(event.target)) return;
      const arrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      if (event.target.closest?.('[role="slider"], [role="menuitem"], [role="menu"], select') || (arrow && event.target.closest?.('[data-moment-id]'))) return;
      const to = playheadTarget(moments, clock.tMs, event.key);
      if (to === null) return;
      event.preventDefault();
      scrub(to);
    }
  };
  useEffect(() => {
    const key = event => keyHandler.current?.(event);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  // --- edits -----------------------------------------------------------------
  const actions = useMemo(() => ({
    setLength: (id, seconds) => store.edit(list => setMomentLength(list, id, seconds)),
    setFade: (id, fade) => store.edit(list => setMomentFade(list, id, fade)),
    rename: (id, label) => store.edit(list => renameMoment(list, id, label)),
    move: store.moveMoment,
    remove: store.removeMoment,
    add: (source, index) => store.addMoment(source, index),
    startRename: setRenamingId,
  }), [store]);
  const momentId = selected?.id;
  const layerActions = useMemo(() => ({
    moveChange: (id, tenths) => store.edit(list => updateMomentChange(list, momentId, id, { at: tenths })),
    setChangeFade: (id, ms) => store.edit(list => updateMomentChange(list, momentId, id, { fadeMs: ms })),
    removeChange: id => { setSelectedChangeId(null); store.edit(list => removeMomentChange(list, momentId, id)); },
    editSwatch: swatchId => window.dispatchEvent(new CustomEvent('lw:edit-swatch', { detail: { swatchId } })),
    setBrightness: points => store.edit(list => setMomentBrightnessPoints(list, momentId, points)),
    setSpeed: points => store.edit(list => setMomentSpeedPoints(list, momentId, points)),
    setChangeMix: (id, mix) => store.edit(list => updateMomentChange(list, momentId, id, { kind: mix.kind === 'blend' ? undefined : mix.kind, dir: mix.kind === 'wipe' && mix.dir && mix.dir !== 'forward' ? mix.dir : undefined })),
    openChangeMenu: (id, x, y) => setMenu({ kind: 'change', id, x, y }),
  }), [store, momentId]);

  const inputs = useMemo(() => (making || menu?.kind === 'moment' || menu?.kind === 'vary' ? generatorInputs({ arrangements, savedLooks: store.savedLooks }) : null), [making, menu?.kind, arrangements, store.savedLooks]);
  const vary = id => {
    const moment = moments.find(item => item.id === id);
    if (!moment || !inputs) return;
    varySeed.current += 1;
    store.varyOne(id, { layers: moment.layers, swatches: inputs.swatches, hue: hueOfColours(momentColourStops(moment, arrangements)), seed: varySeed.current + moment.changes.length });
    select(id);
  };
  const useMade = made => {
    if (!store.useGenerated(made)) return;
    setMaking(false);
    setOpen(true);
    setSelectedId(made.playlist[0].id);
  };

  const chooseJoin = ({ kind, dir }) => {
    const moment = moments.find(item => item.id === joinId);
    if (!moment) return;
    const ms = kind === 'cut' ? 0 : (moment.fadeKind === 'cut' || !moment.fadeMs ? Math.min(NEW_MOMENT_FADE.ms, moment.lengthMs) : moment.fadeMs);
    store.edit(list => setMomentFade(list, moment.id, { kind, ms, ...(kind === 'wipe' ? { dir } : {}) }));
  };
  const chooseFromMenu = (action, value) => {
    const id = menu?.id;
    const moment = moments.find(item => item.id === id);
    if (!moment) return;
    if (action === 'rename') setRenamingId(id);
    else if (action === 'duplicate') store.edit(list => duplicateMoment(list, id));
    else if (action === 'split') store.edit(list => splitMoment(list, id, Math.round((shownMs - moment.startMs) / 1000)));
    else if (action === 'fade') store.edit(list => setMomentFade(list, id, { kind: value, ms: value === 'cut' ? 0 : (moment.fadeKind === 'cut' || !moment.fadeMs ? Math.min(NEW_MOMENT_FADE.ms, moment.lengthMs) : moment.fadeMs), ...(value === 'wipe' ? { dir: moment.fadeDir } : {}) }));
    else if (action === 'fadeDir') store.edit(list => setMomentFade(list, id, { kind: 'wipe', ms: moment.fadeMs || Math.min(NEW_MOMENT_FADE.ms, moment.lengthMs), dir: value }));
    else if (action === 'vary') {
      if (moment.changes.length) setMenu({ kind: 'vary', id, x: menu.x, y: menu.y });
      else vary(id);
    } else if (action === 'tune') setMenu({ kind: 'tune', id, x: menu.x, y: menu.y });
    else if (action === 'remove') store.removeMoment(id);
  };

  // Swatches and comps carried here, the drag hints, reveals and swatch focus (timelineDrop.js).
  const drops = useTimelineDrops({
    moments, pxPerSecond, arrangements, store, select, open, setOpen, setDropIndex, setMenu, momentsTrackRef, rootRef,
    layersBlocked: moment => Boolean(noLayersSentence(moment, arrangements)),
  });

  // --- layout: resize, zoom --------------------------------------------------
  const skipGlide = useGlideHeight(rootRef, open);
  const keepHeight = value => setSize(size => { const next = { ...size, height: value }; writeTimelineSize(next); return next; });
  // The top edge stays under the pointer. The live height goes straight to the element, so a drag redraws
  // nothing but the canvas; the state takes it at the end. Dragged low enough the Timeline shuts, and a
  // drag up from the closed bar opens it.
  const startResize = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const root = rootRef.current;
    const handle = event.currentTarget;
    const start = root.getBoundingClientRect().height;
    const wasOpen = open;
    let opened = wasOpen;
    handle.dataset.active = 'true';
    document.body.classList.add('is-tl-resizing');
    const show = dy => {
      const next = heightForDrag(start - dy, window.innerHeight);
      root.dataset.sized = 'true';
      root.dataset.shut = next ? 'false' : 'true';
      if (next) root.style.setProperty('--tl-h', `${next}px`);
      if (next && !opened) { opened = true; skipGlide(); setOpen(true); }
      return next;
    };
    trackPointer(event, {
      onMove: (_dx, dy) => show(dy),
      onEnd: ({ dy, moved, cancelled }) => {
        delete handle.dataset.active;
        document.body.classList.remove('is-tl-resizing');
        const next = moved && !cancelled ? heightForDrag(start - dy, window.innerHeight) : null;
        delete root.dataset.shut;
        if (next) { root.style.setProperty('--tl-h', `${next}px`); keepHeight(next); return; }
        // Shut, or nothing changed: what React last drew comes back.
        if (height == null) delete root.dataset.sized;
        root.style.setProperty('--tl-h', `${height ?? fitMax}px`);
        if (!moved || (cancelled && wasOpen) || !opened) return;
        skipGlide();
        if (wasOpen && !recording) disengage();
        setOpen(false);
      },
    });
  };
  const onResizeKey = event => {
    if (!open || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const now = rootRef.current.getBoundingClientRect().height;
    const next = heightForDrag(now + (event.key === 'ArrowUp' ? SIZE_KEY_STEP : -SIZE_KEY_STEP), window.innerHeight);
    if (next) keepHeight(next);
  };
  useEffect(() => {
    const node = bodyRef.current;
    if (!open || !node) return undefined;
    const zoomTo = (clientX, factor, whole) => {
      const box = node.getBoundingClientRect();
      const next = zoomAround({ pxPerSecond, scrollLeft: node.scrollLeft, anchorX: clientX - box.left - GUTTER_PX, factor });
      const step = Math.max(0, Math.min(100, ((next.pxPerSecond / fit) - 1) / 31 * 100));
      setZoomStep(whole ? Math.round(step) : step);
      requestAnimationFrame(() => { node.scrollLeft = next.scrollLeft; });
    };
    const wheel = event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(event.clientX, event.deltaY < 0 ? 1.15 : 1 / 1.15, true);
    };
    // Two fingers spread the time out; one finger scrolls it.
    const pinch = event => {
      if (event.touches.length !== 2) { pinchRef.current = 0; return; }
      event.preventDefault();
      const [a, b] = event.touches;
      const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
      if (pinchRef.current && event.type === 'touchmove') zoomTo((a.clientX + b.clientX) / 2, distance / pinchRef.current, false);
      pinchRef.current = distance;
    };
    node.addEventListener('wheel', wheel, { passive: false });
    const touches = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
    touches.forEach(name => node.addEventListener(name, pinch, { passive: false }));
    return () => {
      node.removeEventListener('wheel', wheel);
      touches.forEach(name => node.removeEventListener(name, pinch));
    };
  }, [open, pxPerSecond, fit]);

  // --- the card ---------------------------------------------------------------
  const target = card.connected && sameLiveProject(liveCard) ? liveCard.cardLink : null;
  // Offline the chip still opens the menu, so Play on the card can be set before a card is connected.
  // What is on which card is said by the bottom bar and Save to card, not here.
  const cardLabel = target && installedOnCard ? 'On the card' : 'Card';
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, [liveCard?.projectId, target?.card?.id, target?.validatedBootId]);
  const sendToCard = async verb => {
    if (!target || cardSwitchPending() || target !== getCardLinkState()) return;
    const action = ++request.current;
    const current = () => action === request.current && !cardSwitchPending();
    try {
      await postPlaylistControlToCard(verb, { ...cardConnectionOptionsFor(target, card.host || undefined),
        expectedCardId: target.card.id, expectedProjectId: liveCard.projectId, previewStillCurrent: current, autoDiscover: false });
    } catch (error) {
      // The menu closes on the press. A late refusal must still be visible.
      if (current()) publishNotice({ key: 'timeline-card-refused', testId: 'timeline-card-refused', tone: 'error',
        title: error?.message || 'The card did not answer.', source: 'timeline' });
    }
  };

  // The Layers panel's colour and name for every layer of the show, the selected comp's arrangement first.
  const chips = useMemo(() => {
    const merged = new Map();
    const comps = moments.filter(moment => moment.type === 'comp');
    const ids = [...new Set([selected?.type === 'comp' ? selected.groupingId : null, ...comps.map(moment => moment.groupingId)].filter(Boolean))];
    for (const id of ids) {
      for (const [layerId, chip] of layerChips(arrangements.groupings.find(item => item.id === id), strips, state.gpioColors)) if (!merged.has(layerId)) merged.set(layerId, chip);
    }
    return merged;
  }, [moments, selected, arrangements, strips, state.gpioColors]);

  const cardSentences = useMemo(() => (card.connected
    ? cardWaitSentences({ playlist: store.playlist, timing, arrangements, capabilities: card.status?.capabilities || null }) : []),
  [card.connected, card.status?.capabilities, store.playlist, timing, arrangements]);
  const takeSpan = recording ? perform.span : (perform.last?.span || null);
  const previewNote = engaged ? previewNoteFor(playingMoment) : '';

  const menuMoment = menu?.id ? moments.find(item => item.id === menu.id) : null;
  const layersSentence = selected ? noLayersSentence(selected, arrangements) : '';
  const hasLayerRows = display.some(moment => moment.type === 'comp' && moment.layers.length > 0);

  // The piece as the clips draw it, and the Moment under the playhead (its picture moves).
  const piece = useMemo(() => {
    const shown = strips.filter(strip => !strip.twinOf);
    const art = [...shown, ...shownTwins(strips)];
    return { strips: shown, art, viewBox: state.viewBox, round: pieceShape(art, state.viewBox) === 'round' };
  }, [strips, state.viewBox]);
  const nowMoment = moments.find(item => shownMs >= item.startMs && shownMs < item.startMs + item.lengthMs) || null;
  const nowSeconds = nowMoment ? Math.round((shownMs - nowMoment.startMs) / 125) / 8 : 0;

  const bodyHeightVar = open ? { '--tl-h': `${height ?? fitMax}px` } : undefined;
  return (
    <section ref={rootRef} className={`tl${open ? ' is-open' : ''}${narrow ? ' is-narrow' : ''}${compact ? ' is-compact' : ''}`} style={bodyHeightVar} data-testid="timeline"
             data-sized={open && height != null ? 'true' : undefined} data-open={open ? 'true' : 'false'} data-engaged={engaged ? 'true' : 'false'} data-recording={recording ? 'true' : undefined} aria-label="Timeline"
             data-timeline-drop={open ? undefined : 'bar'}>
      <div className="tl-resize" role="separator" aria-orientation="horizontal" aria-label="Resize the Timeline" tabIndex={0}
           title={open ? 'Drag to resize, or down to close. Double-click to fit its rows.' : 'Drag up to open'} data-testid="timeline-resize"
           onPointerDown={startResize} onKeyDown={onResizeKey} onDoubleClick={() => { if (open) keepHeight(null); }}/>
      <TimelineHeader
        open={open} onToggle={toggleOpen} engaged={engaged && hasMoments} onLeave={disengage}
        playing={clock.playing} onPlay={play} glancing={glancing} onGlance={timeline.lengthMs > GLANCE_MS ? startGlance : null}
        onPrev={() => { const t = previousMomentTime(moments, shownMs); scrub(t); }}
        onNext={() => scrub(nextMomentTime(moments, shownMs))}
        displayMs={shownMs} totalMs={timeline.lengthMs}
        loopOne={loopOne} onLoop={toggleLoop}
        end={end} onEnd={() => store.setEnd(nextEnd(end))}
        onAdd={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ kind: 'add', x: box.left, y: box.bottom }); }}
        zoom={zoomStep} onZoom={setZoomStep}
        moments={moments} arrangements={arrangements} cardLabel={cardLabel} cardWaits={cardSentences.length} hasMoments={hasMoments}
        onCardMenu={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ kind: 'card', x: box.left - 120, y: box.bottom }); }}
        onMake={() => setMaking(value => !value)} makeOpen={making} compact={compact} moreOpen={menu?.kind === 'more'}
        onMore={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ kind: 'more', x: box.right - 200, y: box.bottom }); }}
        onOpen={() => setOpen(true)} nowId={nowMoment?.id || null}
        perform={{
          phase: perform.phase, onRecord, fadeMs: timing.fadeMs, onFade: nextFade,
          countLabel: takeCountLabel(recording && perform.counts ? perform.counts : takeCounts(store.playlist)), full: Boolean(perform.sentence),
          canTidy: Boolean(perform.last?.takeIds?.length), onTidy: tidyLastTake, canUndo: perform.undo.length > 0, onUndo: undoTake,
        }}/>
      {(perform.sentence || drops.notice) && <p className="tl-drop-notice" role="status" data-testid="timeline-notice">{perform.sentence || drops.notice}</p>}
      {open && (
        <div className="tl-body" id="timeline-body" ref={bodyRef} data-testid="timeline-body">
          {/* Said inside the Timeline, so it never sits over the comps above it. */}
          {previewNote && !perform.sentence && !drops.notice && <p className="tl-note tl-preview-note" role="status" data-testid="timeline-preview-note">{previewNote}</p>}
          <ScenesToRecordings onRecorded={store.addSceneRecordings}/>
          {!hasMoments && (
            <div className="tl-empty" data-testid="timeline-empty" data-timeline-drop="moments"
                 onDragOver={event => { if (Array.from(event.dataTransfer.types).includes('application/x-lightweaver-comp')) event.preventDefault(); }}
                 onDrop={event => { const id = event.dataTransfer.getData('application/x-lightweaver-comp'); if (id) { event.preventDefault(); store.addMoment({ kind: 'comp', id }, 0); } }}>
              <EmptyHint testId="timeline-empty-hint"
                         action={arrangements?.activeId ? { label: 'Add the open comp', testId: 'timeline-empty-add', onClick: () => store.addMoment({ kind: 'comp', id: arrangements.activeId }, 0) } : null}>
                Drag a comp or a swatch here to start a timeline.
              </EmptyHint>
            </div>
          )}
          {hasMoments && narrow && <MomentList moments={moments} arrangements={arrangements} selectedId={selectedId} onSelect={select} actions={actions} piece={piece} onMenu={(id, x, y) => setMenu({ kind: 'moment', id, x, y })}/>}
          {hasMoments && !narrow && (
            <div className="tl-grid" style={{ width: GUTTER_PX + totalPx }} onDoubleClick={drops.onDoubleClick}>
              {/* The selected Moment is one lit column through every row. */}
              {selectedRect && <span className="tl-focus" aria-hidden="true" style={{ left: GUTTER_PX + selectedRect.x, width: selectedRect.w }}/>}
              <div className="tl-row tl-ruler-row"><div className="tl-gutter"/><div className="tl-track">
                <TimelineRuler totalMs={timeline.lengthMs} pxPerSecond={pxPerSecond} onScrub={scrub} headMs={shownMs}/>
                {takeSpan && <span className={`tl-take-line${recording ? ' is-recording' : ''}`} data-testid="timeline-take-line" aria-hidden="true"
                                   style={{ left: timeToX(takeSpan.startSec * 1000, pxPerSecond), width: Math.max(0, timeToX((recording ? Math.max(shownMs, takeSpan.startSec * 1000) : takeSpan.endSec * 1000) - takeSpan.startSec * 1000, pxPerSecond)) }}/>}
              </div></div>
              <div className="tl-row tl-moments-row">
                <div className="tl-gutter"><i className="tl-gutter-icon" aria-hidden="true"><LwIcon name="clips"/></i><span className="tl-gutter-name tl-strong">Moments</span></div>
                <div className="tl-track">
                  <MomentsRow moments={moments} display={display} pxPerSecond={pxPerSecond} selectedId={selectedId} arrangements={arrangements}
                              piece={piece} nowId={nowMoment?.id || null} nowSeconds={nowSeconds}
                              trackRef={momentsTrackRef} actions={actions} onSelect={select} dropIndex={dropIndex} onDropHover={setDropIndex}
                              onMenu={(id, x, y) => setMenu({ kind: 'moment', id, x, y })} renamingId={renamingId} onRenameDone={() => setRenamingId(null)}
                              draft={draft} setDraft={setDraft} end={end} joinId={joinId}
                              onJoin={(id, x, y) => { setJoinId(id); setMenu({ kind: 'join', id, x, y }); }}/>
                </div>
              </div>
              {selected && selectedRect && layersSentence && <NoLayersRow sentence={layersSentence} moment={selected}/>}
              {hasLayerRows && (
                <LayerRows moments={display} selectedId={selectedId} interactive={Boolean(selected) && !layersSentence} pxPerSecond={pxPerSecond} arrangements={arrangements} chips={chips}
                           selectedChangeId={selectedChangeId} onSelectChange={setSelectedChangeId} actions={layerActions}/>
              )}
              <BrightnessRow moments={display} moment={selectedRect ? display[selectedIndex] : null} rect={selectedRect} onSelect={select} pxPerSecond={pxPerSecond} actions={layerActions}/>
              <SpeedRow moments={display} moment={selectedRect ? display[selectedIndex] : null} rect={selectedRect} onSelect={select} pxPerSecond={pxPerSecond} actions={layerActions}/>
              {recording && <span className="tl-ahead" data-testid="timeline-ahead" aria-hidden="true" style={{ left: GUTTER_PX + timeToX(shownMs, pxPerSecond) }}/>}
              <span className="tl-playhead" data-testid="timeline-playhead" aria-hidden="true" data-flip={totalPx - timeToX(shownMs, pxPerSecond) < FLAG_PX ? 'true' : undefined}
                    style={{ left: GUTTER_PX + timeToX(shownMs, pxPerSecond) }}><i>{formatClock(shownMs)}</i></span>
            </div>
          )}
        </div>
      )}
      {menu?.kind === 'more' && (
        <TimelineMoreMenu at={menu} onClose={() => setMenu(open => (open?.kind === 'more' ? null : open))}
                          onGlance={timeline.lengthMs > GLANCE_MS ? startGlance : null} loopOne={loopOne} onLoop={toggleLoop} end={end} onEnd={store.setEnd} hasMoments={hasMoments} recording={recording}
                          engaged={engaged && hasMoments} onLeave={disengage} cardWaits={cardSentences.length} cardLabel={cardLabel}
                          onCue={() => setMenu({ ...menu, kind: 'cue' })} onCard={() => setMenu({ ...menu, kind: 'card' })} onMake={() => setMaking(true)}
                          perform={{ fadeMs: timing.fadeMs, onFade: nextFade, canTidy: Boolean(perform.last?.takeIds?.length), onTidy: tidyLastTake, canUndo: perform.undo.length > 0, onUndo: undoTake }}/>
      )}
      {menu?.kind === 'cue' && <SectionCueMenu at={menu} onClose={() => setMenu(null)}/>}
      {menu?.kind === 'add' && <AddMenu at={menu} library={store.library} onAdd={source => { store.addMoment(source, null); }} onClose={() => setMenu(null)}/>}
      {menu?.kind === 'moment' && menuMoment && (
        <MomentMenu at={menu} name={momentName(menuMoment, arrangements)} fadeKind={menuMoment.fadeKind} fadeDir={menuMoment.fadeDir}
                    canVary={menuMoment.type === 'comp' && menuMoment.layers.length > 0}
                    canSplit={shownMs - menuMoment.startMs >= 1000 && menuMoment.startMs + menuMoment.lengthMs - shownMs >= 1000 && shownMs >= menuMoment.startMs && shownMs < menuMoment.startMs + menuMoment.lengthMs}
                    onChoose={chooseFromMenu} onClose={() => setMenu(null)}/>
      )}
      {menu?.kind === 'change' && selected && (() => {
        const change = selected.changes.find(item => item.id === menu.id);
        if (!change) return null;
        return <ChangeMenu at={menu} name={momentName(selected, arrangements)} kind={change.kind || 'blend'} dir={change.dir || 'forward'}
                           onChoose={mix => layerActions.setChangeMix(change.id, mix)} onClose={() => setMenu(null)}/>;
      })()}
      {menu?.kind === 'join' && menuMoment && (
        <JoinPopover at={menu} name={momentName(menuMoment, arrangements)} kind={menuMoment.fadeKind} dir={menuMoment.fadeDir} onChoose={chooseJoin} onClose={() => setMenu(null)}/>
      )}
      {menu?.kind === 'vary' && menuMoment && (
        <VaryConfirm at={menu} name={momentName(menuMoment, arrangements)} count={menuMoment.changes.length} onReplace={() => vary(menu.id)} onClose={() => setMenu(null)}/>
      )}
      {making && inputs && (
        <MakeTimeline inputs={inputs} existing={store.implicit ? 0 : moments.length} onUse={useMade} onClose={() => setMaking(false)}
                      onFromArtwork={strips.length ? () => { setMaking(false); openMakeShow(); } : null}/>
      )}
      {menu?.kind === 'tune' && menuMoment && (
        <TunePopover at={menu} name={momentName(menuMoment, arrangements)} tuning={menuMoment.entry?.tuning} onChange={patch => store.tuneMoment(menu.id, patch)} onClose={() => setMenu(null)}/>
      )}
      {menu?.kind === 'card' && (
        <PopMenu at={menu} label={cardLabel} onClose={() => setMenu(null)} testId="timeline-card-menu">
          <MenuItem testId="timeline-card-play-on" checked={timing.enabled} onClick={() => { store.setPlayOnCard(!timing.enabled); setMenu(null); }}>Play on the card</MenuItem>
          {target && <>
            <MenuHead>Now on the card</MenuHead>
            <MenuItem testId="timeline-card-carry" onClick={() => { void sendToCard('play'); setMenu(null); }}>Carry on</MenuItem>
            <MenuItem testId="timeline-card-stay" onClick={() => { void sendToCard('pause'); setMenu(null); }}>Stay</MenuItem>
            <MenuItem testId="timeline-card-next" onClick={() => { void sendToCard('next'); setMenu(null); }}>Next</MenuItem>
            <MenuItem testId="timeline-card-previous" onClick={() => { void sendToCard('previous'); setMenu(null); }}>Previous</MenuItem>
          </>}
          {cardSentences.length > 0 && <>
            <MenuHead>Waiting for the card</MenuHead>
            {cardSentences.map(sentence => <p key={sentence} className="tl-note" data-testid="timeline-card-wait">{sentence}</p>)}
          </>}
        </PopMenu>
      )}
    </section>
  );
}
