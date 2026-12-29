import { useEffect, useRef, useState } from 'react';
import {
  fadeFromDrag, formatClock, formatFade, insertIndexAtX, insertLineX, lengthFromDrag, momentRects, reorderTarget, timeToX, xToTime,
} from '../../../lib/timelineLayout.js';
import { momentName, momentTint } from './timelineColours.js';

import { trackPointer } from './trackPointer.js';
import { SoundMark } from '../layers/SoundRow.jsx';
import { compReactsToSound } from '../../../lib/soundSpread.js';
import { JoinIcon } from './JoinIcons.jsx';
import { MomentPicture } from './MomentPicture.jsx';

// Rough width of one character of a Moment's name, and the space the clip keeps
// for its edges and the actions button, used to show words only when they fit.
const CHAR_PX = 7;
const WORD_ROOM_PX = 28;
// The picture of the piece in a clip, and the narrowest clip that has room for it.
const PICTURE_PX = 44;
const PICTURE_MIN_CLIP_PX = 76;

// A comp Moment's fill: one calm colour. What each layer plays is named in the layer rows below.
function Fill({ moment, arrangements }) {
  if (!woven(moment)) return null;
  return <span className="tl-moment-fill" aria-hidden="true" style={{ background: momentTint(moment, arrangements) }}/>;
}

// The Moment as a strip of pictures of the piece, a little further on in each, as wide as the clip.
const FILM_STEP_PX = 42;
const FILM_MOST = 14;
function Film({ moment, arrangements, piece, width }) {
  const count = Math.min(FILM_MOST, Math.floor(width / FILM_STEP_PX));
  if (count < 1) return null;
  return (
    <span className="tl-film" data-testid={`timeline-film-${moment.id}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <MomentPicture key={i} moment={moment} arrangements={arrangements} piece={piece} seconds={STILL_SECONDS + (i + 1) * 2.5}/>)}
    </span>
  );
}
const woven = moment => moment.type === 'comp' && moment.layers.length > 0;

// A short fade or a cut still keeps this much of the clip's start for its mark.
const JOIN_ROOM_PX = 22;
// From this width a blend shows its diagonal beside the mark.
const LONG_FADE_PX = 48;

// The time into its pattern that a still picture shows.
const STILL_SECONDS = 4;
const COMP_DRAG = 'application/x-lightweaver-comp';

// One join: the incoming Moment's fade drawn as its own band, from the boundary to the end of the fade, with a
// round mark for its kind. The band's right edge changes the length; the mark opens the choices.
function Join({ moment, rect, previous, seam, name, arrangements, pxPerSecond, selected, draft, onOpen, onFadeStart }) {
  const cut = moment.fadeKind === 'cut';
  const fadePx = Math.min(timeToX(cut ? 0 : moment.fadeMs, pxPerSecond), rect.w);
  const words = { blend: 'Blend', wipe: 'Wipe', dissolve: 'Dissolve', dark: 'Through dark', cut: 'Cut' }[moment.fadeKind] || 'Blend';
  const open = event => { event.stopPropagation(); const box = event.currentTarget.closest('.tl-join').querySelector('.tl-join-mark').getBoundingClientRect(); onOpen(moment.id, box.left, box.top); };
  const title = `${seam ? 'Loop: ' : ''}${words}${cut ? '' : ` ${formatFade(moment.fadeMs)} s`}`;
  const behind = woven(previous);
  return (
    <div className={`tl-join${selected ? ' is-selected' : ''}`} data-kind={moment.fadeKind} data-dir={moment.fadeKind === 'wipe' ? moment.fadeDir : undefined}
         data-long={fadePx >= LONG_FADE_PX ? 'true' : undefined} data-seam={seam ? 'true' : undefined} data-testid={`timeline-wedge-${moment.id}`} style={{ left: rect.x, width: fadePx }}>
      {fadePx > 1 && (
        <span className="tl-join-band" aria-hidden="true" data-no-drag style={{ background: behind ? undefined : momentTint(previous, arrangements) }}
              onPointerDown={event => event.stopPropagation()} onClick={open}>
          {behind && <Fill moment={previous} arrangements={arrangements}/>}
        </span>
      )}
      {cut && <span className="tl-join-line" aria-hidden="true"/>}
      <button type="button" className="tl-join-mark" data-no-drag tabIndex={-1} data-testid={`timeline-join-${moment.id}`} title={title}
              aria-label={`${seam ? 'Loop join' : 'Join'} into ${name}: ${title}`} aria-haspopup="menu" aria-expanded={selected || undefined}
              onPointerDown={event => event.stopPropagation()} onClick={open}>
        <JoinIcon kind={seam ? 'loop' : moment.fadeKind} dir={moment.fadeDir} size={12}/>
      </button>
      <span className="tl-grip tl-join-grip" data-no-drag role="slider" aria-label={`Fade into ${name}`} aria-valuemin={0} aria-valuemax={60}
            aria-valuenow={Math.round(moment.fadeMs / 100) / 10} tabIndex={-1} data-testid={`timeline-fade-${moment.id}`}
            title={cut ? 'Cut. Drag to blend.' : `${title}. Drag to change.`}
            onPointerDown={event => onFadeStart(event, moment)}/>
      {draft && <span className="tl-tip" role="status">{`Fade ${formatFade(draft.value)} s`}</span>}
    </div>
  );
}


// The row of Moments: one block per enabled Moment, as wide as it is long.
// Drag a block to reorder, its right edge to set its length, the grip at the
// end of its fade to set the fade; double-click the name to rename.
export function MomentsRow({
  moments, display, pxPerSecond, selectedId, arrangements, trackRef, actions, onSelect, onMenu, dropIndex, onDropHover,
  renamingId, onRenameDone, draft, setDraft, end, joinId, onJoin, piece = null, nowId = null, nowSeconds = 0,
}) {
  const [moveHint, setMoveHint] = useState(null);
  const focusId = useRef(null);
  const rects = momentRects(display, pxPerSecond);
  const tabStop = selectedId && display.some(m => m.id === selectedId) ? selectedId : display[0]?.id;

  useEffect(() => { // keep keyboard focus on a block that moved
    if (!focusId.current) return;
    const node = trackRef.current?.querySelector(`[data-moment-id="${CSS.escape(focusId.current)}"]`);
    if (node) { node.focus(); focusId.current = null; }
  });

  const trackLeft = () => trackRef.current.getBoundingClientRect().left;

  const startReorder = (event, moment, index) => {
    if (event.button !== 0 || event.target.closest('[data-no-drag]')) return;
    const origin = event.currentTarget.getBoundingClientRect().left;
    const downX = event.clientX;
    trackPointer(event, {
      threshold: 5,
      onMove: (_dx, _dy, next) => {
        const to = insertIndexAtX(moments, next.clientX - trackLeft(), pxPerSecond);
        setMoveHint({ id: moment.id, to, shift: next.clientX - downX, origin });
      },
      onEnd: ({ moved, event: next, cancelled }) => {
        setMoveHint(null);
        if (cancelled) return;
        if (!moved) {
          onSelect(moment.id, Math.max(0, Math.min(moment.lengthMs - 1, xToTime(next.clientX - trackLeft(), pxPerSecond) - moment.startMs)) + moment.startMs);
          return;
        }
        const to = insertIndexAtX(moments, next.clientX - trackLeft(), pxPerSecond);
        const target = reorderTarget(index, to);
        if (target !== index) { onSelect(moment.id); actions.move(moment.id, target); }
      },
    });
  };

  const startLength = (event, moment) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    const start = moment.seconds;
    setDraft({ kind: 'length', id: moment.id, value: start });
    trackPointer(event, {
      threshold: 0,
      onMove: dx => setDraft({ kind: 'length', id: moment.id, value: lengthFromDrag(start, dx, pxPerSecond) }),
      onEnd: ({ dx, cancelled }) => {
        setDraft(null);
        if (!cancelled) actions.setLength(moment.id, lengthFromDrag(start, dx, pxPerSecond));
      },
    });
  };

  const startFade = (event, moment) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    const start = moment.fadeKind === 'cut' ? 0 : moment.fadeMs;
    const kind = moment.fadeKind === 'cut' ? 'blend' : moment.fadeKind;
    setDraft({ kind: 'fade', id: moment.id, value: start });
    const limit = Math.min(60000, moment.lengthMs);
    trackPointer(event, {
      threshold: 0,
      onMove: dx => setDraft({ kind: 'fade', id: moment.id, value: Math.min(limit, fadeFromDrag(start, dx, pxPerSecond)) }),
      onEnd: ({ dx, cancelled }) => {
        setDraft(null);
        if (!cancelled) actions.setFade(moment.id, { ms: Math.min(limit, fadeFromDrag(start, dx, pxPerSecond)), kind, dir: moment.fadeDir });
      },
    });
  };

  const key = (event, moment, index) => {
    if (event.target.tagName === 'INPUT') return;
    const go = target => { event.preventDefault(); const next = display[target]; if (next) { focusId.current = next.id; onSelect(next.id); } };
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      go(index + (event.key === 'ArrowRight' ? 1 : -1));
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      const neighbour = display[index + 1] || display[index - 1];
      if (neighbour) focusId.current = neighbour.id;
      actions.remove(moment.id);
    } else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(moment.id); }
    else if (event.key === 'F2') { event.preventDefault(); actions.startRename(moment.id); }
    else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      onMenu(moment.id, box.left + 8, box.bottom);
    }
  };

  const dragOver = event => {
    if (!Array.from(event.dataTransfer?.types || []).includes(COMP_DRAG)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    onDropHover(insertIndexAtX(moments, event.clientX - trackLeft(), pxPerSecond));
  };
  const drop = event => {
    const id = event.dataTransfer?.getData(COMP_DRAG);
    onDropHover(null);
    if (!id) return;
    event.preventDefault();
    actions.add({ kind: 'comp', id }, insertIndexAtX(moments, event.clientX - trackLeft(), pxPerSecond));
  };

  const insertAt = moveHint ? moveHint.to : dropIndex;
  return (
    <div className="tl-moments" ref={trackRef} data-testid="timeline-moments" data-timeline-drop="moments"
         role="listbox" aria-label="Moments" aria-orientation="horizontal"
         onDragOver={dragOver} onDragLeave={() => onDropHover(null)} onDrop={drop}>
      {display.map((moment, index) => {
        const rect = rects[index];
        const selected = moment.id === selectedId;
        const name = momentName(moment, arrangements);
        // Words show only when they fit whole (no "Risin..."): room for the name,
        // then for the time beside it. The clip alone, its colours, says the rest.
        const joined = index > 0 || (end === 'repeat' && display.length > 1);
        const fadeW = joined ? Math.min(timeToX(moment.fadeKind === 'cut' ? 0 : moment.fadeMs, pxPerSecond), rect.w / 2) : 0;
        const joinPx = joined ? Math.max(JOIN_ROOM_PX, fadeW) : 0; // the join's mark always has its own place
        const pictured = woven(moment) && Boolean(piece?.strips?.length) && rect.w - joinPx >= PICTURE_MIN_CLIP_PX;
        const now = moment.id === nowId;
        const room = rect.w - joinPx - WORD_ROOM_PX - (pictured ? PICTURE_PX : 0);
        const words = room >= name.length * CHAR_PX ? (room >= (name.length + 6) * CHAR_PX ? 'all' : 'name') : 'none';
        const dragging = moveHint?.id === moment.id;
        const sizing = draft?.kind === 'length' && draft.id === moment.id;
        return (
          <div key={moment.id} className={`tl-moment${selected ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}`}
               role="option" aria-selected={selected} tabIndex={moment.id === tabStop ? 0 : -1}
               data-moment-id={moment.id} data-testid={`timeline-moment-${moment.id}`} data-kind={moment.type} data-woven={woven(moment) ? 'true' : undefined} data-film={pictured ? 'true' : undefined} data-words={words} data-now={now ? 'true' : undefined}
               aria-label={`${name}, ${formatClock(moment.lengthMs)}`}
               style={{ left: rect.x, width: Math.max(8, rect.w), background: woven(moment) ? undefined : momentTint(moment, arrangements), transform: dragging ? `translateX(${moveHint.shift}px)` : undefined, '--join-w': `${joinPx}px` }}
               onPointerDown={event => startReorder(event, moment, index)}
               onContextMenu={event => { event.preventDefault(); onSelect(moment.id); onMenu(moment.id, event.clientX, event.clientY); }}
               onKeyDown={event => key(event, moment, index)}>
            <Fill moment={moment} arrangements={arrangements}/>
            {pictured && <Film moment={moment} arrangements={arrangements} piece={piece} width={rect.w - joinPx - PICTURE_PX - 6}/>}
            <span className="tl-moment-label">
              {pictured && <MomentPicture moment={moment} arrangements={arrangements} piece={piece} seconds={now ? nowSeconds : STILL_SECONDS}/>}
              {renamingId === moment.id ? (
                <input className="tl-rename" data-no-drag autoFocus defaultValue={name} aria-label={`New name for ${name}`} data-testid="timeline-rename"
                       onPointerDown={event => event.stopPropagation()}
                       onFocus={event => event.currentTarget.select()}
                       onKeyDown={event => {
                         event.stopPropagation();
                         if (event.key === 'Enter') { event.currentTarget.dataset.done = 'true'; actions.rename(moment.id, event.currentTarget.value); onRenameDone(); }
                         else if (event.key === 'Escape') { event.currentTarget.dataset.done = 'true'; onRenameDone(); }
                       }}
                       onBlur={event => { if (event.currentTarget.dataset.done) return; actions.rename(moment.id, event.currentTarget.value); onRenameDone(); }}/>
              ) : (
                <span className="tl-moment-name" onDoubleClick={event => { event.stopPropagation(); actions.startRename(moment.id); }}>{name}{moment.type === 'comp' && compReactsToSound(arrangements, moment.groupingId, moment.columnId || null) && <SoundMark inline/>}</span>
              )}
              {renamingId !== moment.id && <span className="tl-moment-len" aria-hidden="true">{formatClock(moment.lengthMs)}</span>}
            </span>
            <button type="button" className="tl-more" data-no-drag tabIndex={-1} aria-label={`${name} actions`} data-testid={`timeline-more-${moment.id}`}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => { event.stopPropagation(); onSelect(moment.id); const box = event.currentTarget.getBoundingClientRect(); onMenu(moment.id, box.left, box.bottom); }}>{'⋯'}</button>
            <span className="tl-grip tl-grip-end" data-no-drag aria-hidden="true" data-testid={`timeline-edge-${moment.id}`}
                  title="Drag to change the length" onPointerDown={event => startLength(event, moment)}/>
            {sizing && <span className="tl-tip" role="status">{formatClock(draft.value * 1000)}</span>}
          </div>
        );
      })}
      {display.map((moment, index) => {
        const seam = index === 0;
        if (seam && !(end === 'repeat' && display.length > 1)) return null;
        return <Join key={`join-${moment.id}`} moment={moment} rect={rects[index]} previous={seam ? display[display.length - 1] : display[index - 1]} seam={seam}
                     name={momentName(moment, arrangements)} arrangements={arrangements} pxPerSecond={pxPerSecond} selected={joinId === moment.id}
                     draft={draft?.kind === 'fade' && draft.id === moment.id ? draft : null} onOpen={onJoin} onFadeStart={startFade}/>;
      })}
      {insertAt !== null && insertAt !== undefined && <span className="tl-insert" aria-hidden="true" style={{ left: insertLineX(moments, insertAt, pxPerSecond) }}/>}
    </div>
  );
}
