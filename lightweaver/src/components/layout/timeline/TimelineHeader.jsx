import { formatClock, formatSeconds } from '../../../lib/timelineLayout.js';
import { momentName, momentTint } from './timelineColours.js';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { SectionCueButton } from './SectionCueButton.jsx';
import { takeFadeLabel } from '../../../lib/performTake.js';

const Icon = {
  chevron: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  prev: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 2v8M10 2 5 6l5 4z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/></svg>,
  next: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M9 2v8M2 2l5 4-5 4z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/></svg>,
  play: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 1.8 10 6l-7 4.2z" fill="currentColor"/></svg>,
  pause: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 2h2.2v8H3zM6.8 2H9v8H6.8z" fill="currentColor"/></svg>,
  loop: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2.5 6a3.5 3.5 0 0 1 6-2.4L9.5 4.5M9.5 2v2.5H7M9.5 6a3.5 3.5 0 0 1-6 2.4L2.5 7.5M2.5 10V7.5H5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  end: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2 3.5h6.5a1.7 1.7 0 0 1 0 3.4H3.5M5 4.5 3.2 6.2 5 8M10 9H2.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  plus: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>,
  record: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><circle className="tl-rec-ring" cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5"/><circle className="tl-rec-dot" cx="8" cy="8" r="3.2"/></svg>,
  blend: <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false"><path d="M1 2.5 6 6 1 9.5zM11 2.5 6 6l5 3.5z" fill="currentColor" fillOpacity="0.8"/></svg>,
  magnet: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M3 13V7a5 5 0 0 1 10 0v6M3 10.5h3.2M9.8 10.5H13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  sparkle: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M6 1.2 7.3 4.7 10.8 6 7.3 7.3 6 10.8 4.7 7.3 1.2 6 4.7 4.7z" fill="currentColor"/></svg>,
};

export const END_STATES = {
  repeat: { label: 'Start again', hint: 'At the end: start again' },
  shuffle: { label: 'New order each time', hint: 'At the end: a new order each time' },
  hold: { label: 'Stay on the last', hint: 'At the end: stay on the last Moment' },
};
export const nextEnd = end => ({ repeat: 'shuffle', shuffle: 'hold', hold: 'repeat' }[end] || 'shuffle');

function MiniStrip({ moments, arrangements, onOpen, nowId, share }) {
  if (!moments.length) return <span className="tl-mini is-empty" aria-hidden="true"/>;
  return (
    <button type="button" className="tl-mini" data-testid="timeline-mini" onClick={onOpen} aria-label="Open the Timeline" tabIndex={-1}>
      {moments.map(moment => (
        <span key={moment.id} className="tl-mini-cell" data-now={moment.id === nowId ? 'true' : undefined} title={`${moment.label || moment.id} ${formatSeconds(moment.seconds)}`}
                     style={{ flexGrow: moment.lengthMs, background: momentTint(moment, arrangements) }}>
          <i className="tl-mini-name">{momentName(moment, arrangements)}</i>
        </span>
      ))}
      <span className="tl-mini-head" aria-hidden="true" style={{ left: `${share * 100}%` }}/>
    </button>
  );
}

// The title bar: the one row that stays when the Timeline is closed.
export function TimelineHeader({
  open, onToggle, engaged, onLeave, playing, onPlay, onPrev, onNext, displayMs, totalMs, loopOne, onLoop, end, onEnd,
  onAdd, onMake, makeOpen, zoom, onZoom, moments, arrangements, cardLabel, cardWaits = 0, onCardMenu, hasMoments, onOpen,
  perform = null, nowId = null,
}) {
  const phase = perform?.phase || 'idle';
  const recording = phase === 'recording';
  const armed = phase === 'armed';
  const button = (props, children) => <button type="button" className="tl-btn" {...props}>{children}</button>;
  return (
    <div className="pnl-bar tl-bar" data-testid="timeline-bar" data-engaged={engaged ? '' : undefined} data-recording={recording ? '' : undefined}>
      {button({ 'aria-expanded': open, 'aria-controls': 'timeline-body', 'aria-label': open ? 'Close the Timeline' : 'Open the Timeline', title: open ? 'Close the Timeline' : 'Open the Timeline', 'data-testid': 'timeline-toggle', onClick: onToggle, className: `tl-btn tl-disclose${open ? ' is-open' : ''}` }, Icon.chevron)}
      <span className="pnl-title tl-title">Timeline</span>
      <span className="tl-group">
      {button({ 'aria-label': 'Previous Moment', title: 'Previous Moment', 'data-testid': 'timeline-prev', onClick: onPrev, disabled: !hasMoments }, Icon.prev)}
      {button({ 'aria-label': playing ? 'Pause' : 'Play', title: playing ? 'Pause (Space)' : 'Play (Space)', 'data-testid': 'timeline-play', 'aria-pressed': playing, onClick: onPlay, disabled: !hasMoments }, playing ? Icon.pause : Icon.play)}
      {button({ 'aria-label': 'Next Moment', title: 'Next Moment', 'data-testid': 'timeline-next', onClick: onNext, disabled: !hasMoments }, Icon.next)}
      </span>
      {perform && <span className="tl-group">
        {button({
          'aria-label': recording || armed ? 'Stop recording' : 'Record', title: recording ? 'Stop recording' : armed ? 'Armed: the first click starts the clock. Press to cancel.' : 'Record the comps you click',
          'aria-pressed': recording || armed, 'data-testid': 'timeline-record', 'data-phase': phase, onClick: perform.onRecord,
          className: `tl-btn tl-rec${recording ? ' is-recording' : ''}${armed ? ' is-armed' : ''}${perform.full ? ' is-full' : ''}`,
        }, Icon.record)}
        {perform.countLabel && <b className="tl-rec-count" data-testid="timeline-take-count" title="Close to what the card holds">{perform.countLabel}</b>}
        <button type="button" className="tl-fade-chip" data-testid="timeline-fade-chip" onClick={perform.onFade}
                aria-label={`Fade for each click: ${takeFadeLabel(perform.fadeMs)}`} title={`Every click fades in over ${takeFadeLabel(perform.fadeMs)}. Press to change.`}>
          {Icon.blend}<span>{takeFadeLabel(perform.fadeMs)}</span>
        </button>
        {perform.canTidy && !recording && button({ 'aria-label': 'Tidy the take', title: 'Snap the take to 5 seconds', 'data-testid': 'timeline-tidy', onClick: perform.onTidy }, Icon.magnet)}
        {perform.canUndo && !recording && button({ 'aria-label': 'Undo the take', title: 'Undo the last take step', 'data-testid': 'timeline-take-undo', onClick: perform.onUndo }, <LwIcon name="undo" size={14}/>)}
      </span>}
      <span className="tl-time" data-testid="timeline-time" aria-label="Playhead time">{formatClock(displayMs)} / {formatClock(totalMs)}</span>
      <span className="tl-group">
      {button({ 'aria-label': 'Make a timeline for me', title: 'Make a timeline for me', 'aria-haspopup': 'dialog', 'aria-expanded': Boolean(makeOpen), 'data-testid': 'timeline-make', onClick: onMake, disabled: recording }, Icon.sparkle)}
      {open && <>
        {button({ 'aria-label': 'Loop this Moment', title: loopOne ? 'Looping the selected Moment. Press to play on through.' : 'Loop the selected Moment', 'aria-pressed': loopOne, 'data-testid': 'timeline-loop', onClick: onLoop, className: `tl-btn${loopOne ? ' is-on' : ''}` }, Icon.loop)}
        {button({ 'aria-label': `At the end: ${END_STATES[end].label}`, title: `${END_STATES[end].hint}. Press to change.`, 'data-testid': 'timeline-end', 'data-end': end, onClick: onEnd }, Icon.end)}
        {button({ 'aria-label': 'Add a Moment', title: 'Add a Moment', 'aria-haspopup': 'menu', 'data-testid': 'timeline-add', onClick: onAdd, disabled: recording }, Icon.plus)}
        <SectionCueButton/>
      </>}
      </span>
      {open && <>
        <label className="tl-zoom" title="Zoom">
          <input type="range" min="0" max="100" step="1" value={zoom} aria-label="Zoom the Timeline" data-testid="timeline-zoom" onChange={event => onZoom(Number(event.target.value))}/>
          <span>{zoom === 0 ? 'fit' : ''}</span>
        </label>
      </>}
      {!open && <MiniStrip moments={moments} arrangements={arrangements} onOpen={onOpen}
                             nowId={nowId} share={totalMs > 0 ? Math.min(1, displayMs / totalMs) : 0}/>}
      {open && <span className="pnl-fill tl-fill"/>}
      {engaged && (
        <button type="button" className="tl-btn tl-eye is-on" aria-pressed="true" aria-label="Showing on the canvas. Stop showing the Timeline" data-testid="timeline-engaged"
                title="The canvas shows the Timeline. Press to go back to editing (Escape)." onClick={onLeave}><LwIcon name="eye" size={14}/></button>
      )}
      {cardLabel && (
        <button type="button" className={`tl-card${cardLabel === 'On the card' ? ' is-on' : ''}`} aria-haspopup="menu"
                aria-label={cardLabel === 'Card' ? 'Card playback options for this timeline' : undefined}
                title="Timeline playback on the card" data-testid="timeline-card" onClick={onCardMenu}>
          <i className="tl-dot" aria-hidden="true"/>{cardLabel}
          {cardWaits > 0 && <b className="tl-card-mark" data-testid="timeline-card-mark" title="Some of this waits for the card" aria-label="Some of this waits for the card">!</b>}
        </button>
      )}
    </div>
  );
}
