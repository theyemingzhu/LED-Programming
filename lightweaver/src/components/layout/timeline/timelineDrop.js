import { useCallback, useEffect, useRef, useState } from 'react';
import { addMomentChange, normalizePlaylistTuning } from '../../../lib/cardPlaylist.js';
import { isBuiltPatternId } from '../../../lib/builtPattern.js';
import { findLayer, swatchOf } from '../../../lib/groupings.js';
import { changeTenthsFromX, formatClock, insertIndexAtX, momentRects } from '../../../lib/timelineLayout.js';

// Everything the Timeline does with a thing carried to it: the swatches and
// comps that Layers lifts (lw:timeline-swatch-drop, lw:timeline-comp-drop), the
// "where would this land" question asked on every move (lw:drag-over), the
// reveal of a Moment (lw:timeline-reveal) and the swatch focus mark
// (lw:swatch-focus). The pure parts are exported for tests.

export const BUILT_IN_COMP_SENTENCE = 'This pattern plays inside a comp. Put it on a layer, then drag the comp here.';
export const LAYER_ROW_TIP = 'Drop on a layer row';
const NOTICE_MS = 6000;

/** 'outer' for the first and last quarter of a block, else 'middle'. `x` is inside the block, `width` its width. */
export const blockZone = (x, width) => {
  if (!(width > 0)) return 'outer';
  const part = x / width;
  return part > 0.25 && part < 0.75 ? 'middle' : 'outer';
};

/** The sentence for a recording Moment, which Studio cannot draw; '' for any other (a saved look is drawn). */
export function previewNoteFor(moment) {
  if (moment?.type === 'sequence') return 'Studio cannot draw this recording here. The card plays it.';
  return '';
}

/**
 * What a swatch dropped as a Moment becomes: { source, ... } for the store's
 * addMoment, or { refused } with the sentence to show. A built swatch, or one
 * with a Feel or a Sound, only plays inside a comp.
 */
export function swatchAsMoment(swatch) {
  if (!swatch?.patternId) return { refused: BUILT_IN_COMP_SENTENCE };
  if (isBuiltPatternId(swatch.patternId) || swatch.feel || swatch.react) return { refused: BUILT_IN_COMP_SENTENCE };
  const tuning = normalizePlaylistTuning({ speed: swatch.speed, hueShift: swatch.hueShift, brightness: swatch.brightness });
  const label = String(swatch.name || '').trim();
  return { source: { kind: 'pattern', id: swatch.patternId, ...(tuning ? { tuning } : {}), ...(label ? { label } : {}) } };
}

/** Ids of the Moments that play `swatchId`: by a layer change, a layer's own look, or the pattern itself. */
export function momentsUsingSwatch(moments, swatchId) {
  if (!swatchId) return [];
  return (moments || []).filter(moment => (
    (moment.changes || []).some(change => change.swatchId === swatchId)
    || (moment.layers || []).some(layer => layer.swatchId === swatchId)
    || (moment.type === 'pattern' && moment.entry?.patternId === swatchId)
  )).map(moment => moment.id);
}

const layerName = (arrangements, groupingId, layerId) => {
  const grouping = arrangements?.groupings?.find(item => item.id === groupingId);
  return (grouping && findLayer(grouping, layerId)?.name) || layerId;
};

/**
 * Where a carried swatch or comp would land, from what the pointer is over.
 * Returns null (not a place), or { action, reply, ... } with action
 * 'insert' (index), 'change' (moment, layerId, at), 'select' (moment).
 */
export function resolveDrop({ kind, x, y, element, moments, pxPerSecond, arrangements, trackLeft, layersBlocked }) {
  if (kind !== 'swatch' && kind !== 'comp') return null;
  const target = element?.closest?.('[data-timeline-drop]');
  if (!target) return null;
  const type = target.dataset.timelineDrop;
  const list = moments || [];
  const insert = index => ({ action: 'insert', index, reply: 'New Moment' });
  if (type === 'layer') {
    if (kind !== 'swatch') return null;
    const moment = list.find(item => item.id === target.dataset.momentId);
    if (!moment) return null;
    const at = changeTenthsFromX(x - target.getBoundingClientRect().left, pxPerSecond, moment.seconds);
    const layerId = target.dataset.layerId;
    return { action: 'change', moment, layerId, at, mark: target, reply: `Change at ${formatClock(at * 100)} on ${layerName(arrangements, moment.groupingId, layerId)}` };
  }
  if (type === 'bar') return insert(list.length);
  if (type !== 'moments') return null;
  if (!list.length) return insert(0);
  if (target.dataset.dropAxis === 'y') {
    const rows = [...target.querySelectorAll('[data-moment-row]')];
    const found = rows.findIndex(row => { const box = row.getBoundingClientRect(); return y < box.top + box.height / 2; });
    return insert(found < 0 ? rows.length : found);
  }
  if (trackLeft === null || trackLeft === undefined) return insert(list.length);
  const local = x - trackLeft;
  if (kind === 'swatch') {
    const rects = momentRects(list, pxPerSecond);
    const index = rects.findIndex(rect => local >= rect.x && local < rect.x + rect.w);
    const moment = list[index];
    if (moment?.type === 'comp' && blockZone(local - rects[index].x, rects[index].w) === 'middle' && !layersBlocked?.(moment)) {
      if (moment.layers.length === 1) {
        const at = changeTenthsFromX(local - rects[index].x, pxPerSecond, moment.seconds);
        const layerId = moment.layers[0].layerId;
        return { action: 'change', moment, layerId, at, reply: `Change at ${formatClock(at * 100)} on ${layerName(arrangements, moment.groupingId, layerId)}`, selectMoment: true };
      }
      return { action: 'select', moment, reply: LAYER_ROW_TIP };
    }
  }
  return insert(insertIndexAtX(list, local, pxPerSecond));
}

/**
 * Wires the Timeline to the drag and reveal events. `p` carries what it
 * reads: moments, pxPerSecond, arrangements, store, select, open, setOpen,
 * setDropIndex, setMenu, momentsTrackRef, rootRef, layersBlocked(moment).
 * Returns { notice, onDoubleClick }.
 */
export function useTimelineDrops(p) {
  const [notice, setNotice] = useState('');
  const [focus, setFocus] = useState(null);
  const live = useRef(p);
  live.current = p;
  const pending = useRef(null);
  const marked = useRef(null);

  const unmark = () => { marked.current?.classList?.remove('is-drop-over'); marked.current = null; };
  const say = useCallback(text => setNotice(text), []);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // The Timeline opens, then the new Moment is selected and brought into view.
  const reveal = useCallback(id => {
    live.current.setOpen(true);
    if (id) pending.current = id;
    else pending.current = null;
  }, []);
  useEffect(() => {
    const id = pending.current;
    if (!id || !p.open || !p.moments.some(moment => moment.id === id)) return;
    pending.current = null;
    p.select(id);
    requestAnimationFrame(() => {
      const root = p.rootRef.current;
      const node = root?.querySelector(`.tl-moment[data-moment-id="${CSS.escape(id)}"], [data-testid="timeline-row-${CSS.escape(id)}"]`);
      node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
  });

  const resolve = useCallback(detail => {
    const now = live.current;
    return resolveDrop({
      kind: detail.kind, x: detail.x, y: detail.y, element: detail.element, moments: now.moments, pxPerSecond: now.pxPerSecond,
      arrangements: now.arrangements, trackLeft: now.momentsTrackRef.current?.getBoundingClientRect().left ?? null, layersBlocked: now.layersBlocked,
    });
  }, []);

  useEffect(() => {
    const over = event => {
      const detail = event.detail || {};
      unmark();
      const hit = resolve(detail);
      live.current.setDropIndex(hit?.action === 'insert' ? hit.index : null);
      if (hit?.mark) { hit.mark.classList.add('is-drop-over'); marked.current = hit.mark; }
      if (hit) detail.reply = hit.reply;
    };
    const dropSwatch = event => {
      const { swatchId, x, y, element } = event.detail || {};
      const now = live.current;
      unmark();
      now.setDropIndex(null);
      const hit = resolve({ kind: 'swatch', x, y, element });
      if (!hit) return;
      const swatch = swatchOf(now.arrangements, swatchId);
      if (hit.action === 'select') { now.select(hit.moment.id); say(LAYER_ROW_TIP); return; }
      if (hit.action === 'change') {
        if (!swatch) return;
        now.store.edit(items => addMomentChange(items, hit.moment.id, { at: hit.at, layerId: hit.layerId, swatchId, fadeMs: 4000 }));
        if (hit.selectMoment) now.select(hit.moment.id);
        return;
      }
      const made = swatchAsMoment(swatch);
      if (made.refused) { say(made.refused); return; }
      const id = now.store.addMoment(made.source, hit.index);
      if (id) reveal(id); else say(BUILT_IN_COMP_SENTENCE);
    };
    const dropComp = event => {
      const { groupingId, columnId, x, y, element } = event.detail || {};
      const now = live.current;
      unmark();
      now.setDropIndex(null);
      const hit = resolve({ kind: 'comp', x, y, element });
      if (!hit || hit.action !== 'insert' || !groupingId) return;
      const id = now.store.addMoment({ kind: 'comp', id: groupingId, ...(columnId ? { columnId } : {}) }, hit.index);
      if (id) reveal(id);
    };
    const revealEvent = event => {
      const { momentId, groupingId, columnId, swatchId } = event.detail || {};
      const list = live.current.moments;
      const found = (momentId && list.find(item => item.id === momentId))
        || (groupingId && columnId && list.find(item => item.type === 'comp' && item.groupingId === groupingId && item.columnId === columnId))
        || (groupingId && list.find(item => (item.type === 'comp' ? item.groupingId : item.entry?.groupingId) === groupingId))
        || (swatchId && list.find(item => momentsUsingSwatch([item], swatchId).length));
      reveal(found ? found.id : null);
    };
    const focusEvent = event => setFocus(event.detail?.swatchId || null);
    window.addEventListener('lw:drag-over', over);
    window.addEventListener('lw:timeline-swatch-drop', dropSwatch);
    window.addEventListener('lw:timeline-comp-drop', dropComp);
    window.addEventListener('lw:timeline-reveal', revealEvent);
    window.addEventListener('lw:swatch-focus', focusEvent);
    return () => {
      window.removeEventListener('lw:drag-over', over);
      window.removeEventListener('lw:timeline-swatch-drop', dropSwatch);
      window.removeEventListener('lw:timeline-comp-drop', dropComp);
      window.removeEventListener('lw:timeline-reveal', revealEvent);
      window.removeEventListener('lw:swatch-focus', focusEvent);
      unmark();
    };
  }, [resolve, reveal, say]);

  // The swatch in focus marks the Moment blocks and the closed strip's cells that play it.
  useEffect(() => {
    const root = p.rootRef.current;
    if (!root) return;
    const used = new Set(momentsUsingSwatch(p.moments, focus));
    const set = (node, on) => { if (on) node.setAttribute('data-uses-swatch', 'true'); else node.removeAttribute('data-uses-swatch'); };
    root.querySelectorAll('.tl-moment[data-moment-id]').forEach(node => set(node, used.has(node.dataset.momentId)));
    const cells = root.querySelectorAll('.tl-mini-cell');
    p.moments.forEach((moment, index) => { if (cells[index]) set(cells[index], used.has(moment.id)); });
  }, [focus, p.moments, p.open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Double-click a Moment block: open what it plays.
  const onDoubleClick = event => {
    if (event.target.closest?.('.tl-moment-name, .tl-rename, [data-no-drag]')) return;
    const node = event.target.closest?.('.tl-moment[data-moment-id]');
    const now = live.current;
    const moment = node && now.moments.find(item => item.id === node.dataset.momentId);
    if (!moment) return;
    now.select(moment.id);
    if (moment.type === 'comp') now.store.openArrangement(moment.groupingId, moment.columnId || null);
    else if (moment.type === 'pattern') now.setMenu({ kind: 'tune', id: moment.id, x: event.clientX, y: event.clientY });
    else say(previewNoteFor(moment));
  };

  return { notice, onDoubleClick };
}
