import { formatClock, formatSeconds } from '../../../lib/timelineLayout.js';
import { momentName, momentTint } from './timelineColours.js';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { SectionCueButton } from './SectionCueButton.jsx';
import { takeFadeLabel } from '../../../lib/performTake.js';

const icon = (name, size = 16) => <LwIcon name={name} size={size}/>;
const Icon = {
  more: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="currentColor"><circle cx="3.2" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="12.8" cy="8" r="1.4"/></svg>,
  chevron: <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  record: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><circle className="tl-rec-ring" cx="8" cy="8" r="6.3" fill="none" stroke="currentColor"/><circle className="tl-rec-dot" cx="8" cy="8" r="3.7"/></svg>,
};
// What happens after the last Moment has its own picture for each choice.
const END_ICON = { repeat: 'endRepeat', shuffle: 'endShuffle', hold: 'endHold' };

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
// `compact` is a touch screen without room for all of it: the play controls stay
// and the rest is in the More menu (TimelineMore.jsx).
export function TimelineHeader({
  open, onToggle, engaged, onLeave, playing, onPlay, glancing = false, onGlance = null, onPrev, onNext, displayMs, totalMs, loopOne, onLoop, end, onEnd,
  onAdd, onMake, makeOpen, zoom, onZoom, moments, arrangements, cardLabel, cardWaits = 0, onCardMenu, hasMoments, onOpen,
  perform = null, nowId = null, compact = false, onMore = null, moreOpen = false,
}) {
  const phase = perform?.phase || 'idle';
  const recording = phase === 'recording';
  const armed = phase === 'armed';
  const showTransport = open || !compact || hasMoments || armed || recording || playing;
  const button = (props, children) => <button type="button" className="tl-btn" {...props}>{children}</button>;
  return (
    <div className="pnl-bar tl-bar" data-testid="timeline-bar" data-engaged={engaged ? '' : undefined} data-recording={recording ? '' : undefined}>
      {button({ 'aria-expanded': open, 'aria-controls': 'timeline-body', 'aria-label': open ? 'Close the Timeline' : 'Open the Timeline', title: open ? 'Close the Timeline' : 'Open the Timeline', 'data-testid': 'timeline-toggle', onClick: onToggle, className: `tl-btn tl-disclose${open ? ' is-open' : ''}` }, Icon.chevron)}
      <span className="pnl-title tl-title">Timeline</span>
      {showTransport && <>
        <span className="tl-group">
        {button({ 'aria-label': 'Previous Moment', title: 'Previous Moment', 'data-testid': 'timeline-prev', onClick: onPrev, disabled: !hasMoments }, icon('prevMoment'))}
        {button({ 'aria-label': playing ? 'Pause' : 'Play', title: playing ? 'Pause (Space)' : 'Play (Space)', 'data-testid': 'timeline-play', 'aria-pressed': playing, className: 'tl-btn tl-play', onClick: onPlay, disabled: !hasMoments }, icon(playing ? 'pause' : 'playFill', 14))}
        {button({ 'aria-label': 'Next Moment', title: 'Next Moment', 'data-testid': 'timeline-next', onClick: onNext, disabled: !hasMoments }, icon('nextMoment'))}
        {onGlance && !compact && <button type="button" className={`tl-fade-chip tl-glance${glancing ? ' is-on' : ''}`} data-testid="timeline-glance" onClick={onGlance} disabled={recording} aria-pressed={glancing}
                  aria-label={glancing ? 'Stop here' : 'Play the whole show in 20 seconds'} title={glancing ? 'Stop here, on this Moment' : 'The whole show in 20 seconds. Stop where it feels wrong.'}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" fill="currentColor">{glancing ? <rect x="4" y="4" width="8" height="8" rx="1"/> : <path d="M2.500 4v8l5-4zM8.500 4v8l5-4z"/>}</svg><span>20 s</span>
        </button>}
        </span>
        <span className="tl-time" data-testid="timeline-time" aria-label="Playhead time"><b>{formatClock(displayMs)}</b><i> / {formatClock(totalMs)}</i></span>
      </>}
      {perform && <span className="tl-group">
        {button({
          'aria-label': recording || armed ? 'Stop recording' : 'Record', title: recording ? 'Stop recording' : armed ? 'Armed: the first click starts the clock. Press to cancel.' : 'Record the comps you click',
          'aria-pressed': recording || armed, 'data-testid': 'timeline-record', 'data-phase': phase, onClick: perform.onRecord,
          className: `tl-btn tl-rec${recording ? ' is-recording' : ''}${armed ? ' is-armed' : ''}${perform.full ? ' is-full' : ''}`,
        }, Icon.record)}
        {perform.countLabel && <b className="tl-rec-count" data-testid="timeline-take-count" title="Close to what the card holds">{perform.countLabel}</b>}
        {!compact && <button type="button" className="tl-fade-chip" data-testid="timeline-fade-chip" onClick={perform.onFade}
                aria-label={`Fade for each click: ${takeFadeLabel(perform.fadeMs)}`} title={`Every click fades in over ${takeFadeLabel(perform.fadeMs)}. Press to change.`}>
          {icon('crossfade', 14)}<span>{takeFadeLabel(perform.fadeMs)}</span>
        </button>}
        {!compact && perform.canTidy && !recording && button({ 'aria-label': 'Tidy the take', title: 'Snap the take to 5 seconds', 'data-testid': 'timeline-tidy', onClick: perform.onTidy }, icon('magnet'))}
        {!compact && perform.canUndo && !recording && button({ 'aria-label': 'Undo the take', title: 'Undo the last take step', 'data-testid': 'timeline-take-undo', onClick: perform.onUndo }, icon('undo'))}
      </span>}
      {open && !compact && <span className="tl-group">
        {button({ 'aria-label': 'Loop this Moment', title: loopOne ? 'Looping the selected Moment. Press to play on through.' : 'Loop the selected Moment', 'aria-pressed': loopOne, 'data-testid': 'timeline-loop', onClick: onLoop, className: `tl-btn${loopOne ? ' is-on' : ''}` }, icon('loopOne'))}
        {button({ 'aria-label': `At the end: ${END_STATES[end].label}`, title: `${END_STATES[end].hint}. Press to change.`, 'data-testid': 'timeline-end', 'data-end': end, onClick: onEnd }, icon(END_ICON[end] || 'endRepeat'))}
      </span>}
      {(open || !compact) && <span className="tl-group">
        {open && button({ 'aria-label': 'Add a Moment', title: 'Add a Moment', 'aria-haspopup': 'menu', 'data-testid': 'timeline-add', onClick: onAdd, disabled: recording }, icon('plus'))}
        {open && !compact && <SectionCueButton/>}
        {!compact && button({ 'aria-label': 'Make a timeline for me', title: 'Make a timeline for me', 'aria-haspopup': 'dialog', 'aria-expanded': Boolean(makeOpen), 'data-testid': 'timeline-make', onClick: onMake, disabled: recording }, icon('wand'))}
      </span>}
      {!open && <MiniStrip moments={moments} arrangements={arrangements} onOpen={onOpen}
                             nowId={nowId} share={totalMs > 0 ? Math.min(1, displayMs / totalMs) : 0}/>}
      {open && <span className="pnl-fill tl-fill"/>}
      {open && <span className="tl-zoom">
        <input className="lw" type="range" min="0" max="100" step="1" value={zoom} title="Zoom" aria-label="Zoom the Timeline" data-testid="timeline-zoom"
               style={{ '--fill': `${zoom}%` }} onChange={event => onZoom(Number(event.target.value))}/>
        {button({ 'aria-label': 'Fit the whole show', title: 'Fit the whole show', 'data-testid': 'timeline-zoom-fit', disabled: zoom === 0, onClick: () => onZoom(0) }, icon('fitWidth'))}
      </span>}
      {engaged && !compact && (
        <button type="button" className="tl-btn tl-eye is-on" aria-pressed="true" aria-label="Showing on the canvas. Stop showing the Timeline" data-testid="timeline-engaged"
                title="The canvas shows the Timeline. Press to go back to editing (Escape)." onClick={onLeave}>{icon('eye')}</button>
      )}
      {compact && button({ 'aria-label': 'More', title: 'More for the Timeline', 'aria-haspopup': 'menu', 'aria-expanded': moreOpen, 'data-testid': 'timeline-more', className: 'tl-btn tl-more-bar', onClick: onMore }, Icon.more)}
      {cardLabel && !compact && (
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
