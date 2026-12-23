import { useState } from 'react';
import { formatClock, formatFade, reorderTarget } from '../../../lib/timelineLayout.js';
import { momentName, momentTint } from './timelineColours.js';
import { trackPointer } from './trackPointer.js';
import { MomentPicture } from './MomentPicture.jsx';

const STILL_SECONDS = 4;

// The Moments as a list, for narrow screens: a swatch chip, name, length and
// fade, a handle to drag the row to a new place, a tap to select.
export function MomentList({ moments, arrangements, selectedId, onSelect, onMenu, actions, piece = null }) {
  const [hint, setHint] = useState(null); // { id, to }
  const startDrag = (event, moment, index) => {
    event.stopPropagation();
    const list = event.currentTarget.closest('[role="listbox"]');
    const rows = () => [...list.querySelectorAll('[data-moment-row]')];
    const targetAt = y => {
      const found = rows().findIndex(row => y < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2);
      return found < 0 ? moments.length : found;
    };
    trackPointer(event, {
      threshold: 4,
      onMove: (_dx, _dy, next) => setHint({ id: moment.id, to: targetAt(next.clientY) }),
      onEnd: ({ event: next, moved, cancelled }) => {
        setHint(null);
        if (cancelled || !moved) return;
        const target = reorderTarget(index, targetAt(next.clientY));
        if (target !== index) actions.move(moment.id, target);
      },
    });
  };
  return (
    <div className="tl-list" role="listbox" aria-label="Moments" data-testid="timeline-list" data-timeline-drop="moments" data-drop-axis="y">
      {moments.map((moment, index) => {
        const name = momentName(moment, arrangements);
        const selected = moment.id === selectedId;
        return (
          <div key={moment.id} className={`tl-list-row${selected ? ' is-selected' : ''}${hint?.to === index ? ' is-before' : ''}${hint?.id === moment.id ? ' is-dragging' : ''}`}
               data-moment-row role="option" aria-selected={selected} tabIndex={0} data-testid={`timeline-row-${moment.id}`}
               onClick={() => onSelect(moment.id, moment.startMs)}
               onKeyDown={event => {
                 if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(moment.id, moment.startMs); }
                 else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                   event.preventDefault();
                   event.currentTarget.parentElement.querySelectorAll('[data-moment-row]')[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
                 } else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); actions.remove(moment.id); }
               }}
               onContextMenu={event => { event.preventDefault(); onSelect(moment.id); onMenu(moment.id, event.clientX, event.clientY); }}>
            <span className="tl-chip" style={{ background: momentTint(moment, arrangements) }} aria-hidden="true">
              {moment.type === 'comp' && Boolean(piece?.strips?.length) && <MomentPicture moment={moment} arrangements={arrangements} piece={piece} seconds={STILL_SECONDS}/>}
            </span>
            <span className="tl-list-name">{name}</span>
            <span className="tl-list-len">{formatClock(moment.lengthMs)}</span>
            <span className="tl-list-fade">{moment.fadeKind === 'cut' ? 'Cut' : `Fade ${formatFade(moment.fadeMs)} s`}</span>
            <button type="button" className="tl-more is-shown" aria-label={`${name} actions`}
                    onClick={event => { event.stopPropagation(); onSelect(moment.id); const box = event.currentTarget.getBoundingClientRect(); onMenu(moment.id, box.left, box.bottom); }}>{'⋯'}</button>
            <span className="tl-handle" role="button" tabIndex={-1} aria-label={`Drag ${name} to move it`} title="Drag to reorder"
                  onClick={event => event.stopPropagation()} onPointerDown={event => startDrag(event, moment, index)}>{'⋮⋮'}</span>
          </div>
        );
      })}
      {hint?.to === moments.length && <span className="tl-list-end" aria-hidden="true"/>}
    </div>
  );
}
