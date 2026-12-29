import { takeFadeLabel } from '../../../lib/performTake.js';
import { END_STATES } from './TimelineHeader.jsx';
import { MenuHead, MenuItem, MenuRule, PopMenu } from './TimelineMenus.jsx';
import { useSectionCues } from './SectionCueButton.jsx';

/** What the Timeline's bar has no room for on a small touch screen, in words. */
export function TimelineMoreMenu({ at, onClose, onGlance = null, loopOne, onLoop, end, onEnd, perform, hasMoments, recording, engaged, onLeave, onCue, onMake, onCard, cardWaits, cardLabel }) {
  const { targets } = useSectionCues();
  const go = action => () => { onClose(); action(); };
  return (
    <PopMenu at={at} label="More for the Timeline" onClose={onClose} testId="timeline-more-menu">
      {onGlance && <MenuItem testId="timeline-more-glance" disabled={recording} onClick={go(onGlance)}>The whole show in 20 seconds</MenuItem>}
      <MenuItem testId="timeline-more-make" disabled={recording} onClick={go(onMake)}>Make a timeline for me</MenuItem>
      {targets.length > 0 && <MenuItem testId="timeline-more-cue" disabled={recording} onClick={go(onCue)}>Light only one section</MenuItem>}
      <MenuItem testId="timeline-more-card" onClick={go(onCard)}>{cardLabel}{cardWaits > 0 && ' (some of it waits)'}</MenuItem>
      <MenuRule/>
      <MenuItem testId="timeline-more-loop" checked={loopOne} onClick={go(onLoop)}>Loop this Moment</MenuItem>
      <MenuItem testId="timeline-more-fade" onClick={perform.onFade}>{`Fade for each click: ${takeFadeLabel(perform.fadeMs)}`}</MenuItem>
      {perform.canTidy && !recording && <MenuItem testId="timeline-more-tidy" onClick={go(perform.onTidy)}>Tidy the take</MenuItem>}
      {perform.canUndo && !recording && <MenuItem testId="timeline-more-undo" onClick={go(perform.onUndo)}>Undo the take</MenuItem>}
      {hasMoments && <>
        <MenuRule/>
        <MenuHead>At the end</MenuHead>
        {Object.entries(END_STATES).map(([value, { label }]) => (
          <MenuItem key={value} testId={`timeline-more-end-${value}`} checked={end === value} onClick={go(() => onEnd(value))}>{label}</MenuItem>
        ))}
      </>}
      {engaged && <><MenuRule/><MenuItem testId="timeline-more-leave" onClick={go(onLeave)}>Stop showing the Timeline</MenuItem></>}
    </PopMenu>
  );
}
