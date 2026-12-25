import { Fragment, useState } from 'react';
import { formatClock, formatFade, reorderTarget } from '../../../lib/timelineLayout.js';
import { momentName, momentTint } from './timelineColours.js';
import { trackPointer } from './trackPointer.js';
import { MomentPicture } from './MomentPicture.jsx';

const STILL_SECONDS = 4;

// One number of the selected Moment: less, the value in its box, more.
function SecondsField({ label, value, min, max, step, onChange, testId }) {
  const [typed, setTyped] = useState(null);
  const set = next => onChange(Math.max(min, Math.min(max, next)));
  const commit = () => {
    const next = Number.parseFloat(typed);
    if (typed !== null && Number.isFinite(next)) set(next);
    setTyped(null);
  };
  return (
    <span className="tl-seconds" role="group" aria-label={label}>
      <span className="tl-seconds-name">{label}</span>
      <button type="button" className="tl-seconds-step" aria-label={`Less ${label.toLowerCase()}`} disabled={value <= min} onClick={() => set(value - step)}>−</button>
      <input className="tl-seconds-box" type="text" inputMode="decimal" aria-label={`${label} in seconds`} data-testid={testId}
             value={typed ?? String(value)} onChange={event => setTyped(event.target.value)} onBlur={commit}
             onFocus={event => event.target.select()}
             onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/>
      <span className="tl-seconds-unit">s</span>
      <button type="button" className="tl-seconds-step" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => set(value + step)}>+</button>
    </span>
  );
}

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
        const lengthS = Math.round(moment.lengthMs / 1000);
        const fadeS = moment.fadeKind === 'cut' ? 0 : Math.round(moment.fadeMs / 100) / 10;
        return (
          <Fragment key={moment.id}>
          <div className={`tl-list-row${selected ? ' is-selected' : ''}${hint?.to === index ? ' is-before' : ''}${hint?.id === moment.id ? ' is-dragging' : ''}`}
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
          {selected && (
            <div className="tl-list-edit" role="presentation" data-testid="timeline-row-edit">
              <SecondsField label="Length" testId="timeline-row-length" value={lengthS} min={1} max={3600} step={lengthS >= 60 ? 10 : 5} onChange={seconds => actions.setLength(moment.id, Math.round(seconds))}/>
              <SecondsField label="Fade" testId="timeline-row-fade" value={fadeS} min={0} max={Math.min(60, lengthS)} step={fadeS >= 5 ? 1 : 0.5}
                            onChange={seconds => actions.setFade(moment.id, { ms: Math.round(seconds * 1000), kind: seconds === 0 ? 'cut' : moment.fadeKind === 'cut' ? 'blend' : moment.fadeKind, dir: moment.fadeDir })}/>
            </div>
          )}
          </Fragment>
        );
      })}
      {hint?.to === moments.length && <span className="tl-list-end" aria-hidden="true"/>}
    </div>
  );
}
