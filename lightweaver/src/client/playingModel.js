// What the Playing screen shows, as pure functions of a card status.
// Words and wire contract: docs/timeline.md (sections 2 and 4).
// Old cards (firmware 1.5.x) report playlist { configured, playing, entryIndex, entryCount, patternId, remainingSeconds }.
// Cards that advertise capabilities.timeline >= 1 add elapsedMs, held, momentId, position, momentCount.

export const NO_TIMELINE_SENTENCE = 'This piece has no timeline yet.';

const finite = value => typeof value === 'number' && Number.isFinite(value);

// 132 -> "2:12". Never negative, never fractional.
export function clock(seconds) {
  const whole = finite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const cardHasTimeline = status => Number(status?.capabilities?.timeline) >= 1;

// moments: [{ patternId, label, dwellSeconds }] in play order (the saved playlist).
// activePatternId and activeLabel say which look is on the lights, for a card that is staying.
export function playingView({ status, moments = [], activePatternId = '', activeLabel = '' } = {}) {
  const pl = status?.playlist;
  const count = moments.length;
  if (!pl?.configured || !count) return { kind: 'none', sentence: NO_TIMELINE_SENTENCE, moments: [], segments: [] };
  const timeline = cardHasTimeline(status);
  const total = moments.reduce((sum, moment) => sum + moment.dwellSeconds, 0);
  const guess = Number.isInteger(pl.position) ? pl.position : Number.isInteger(pl.entryIndex) ? pl.entryIndex : 0;
  const wanted = timeline && pl.momentId ? pl.momentId : (!pl.playing && activePatternId ? activePatternId : moments[Math.min(Math.max(guess, 0), count - 1)]?.patternId);
  let index = moments[guess]?.patternId === wanted ? guess : moments.findIndex(moment => moment.patternId === wanted);
  // A card that is staying on a look that is not a Moment has no place in the loop.
  const outside = index < 0 && !timeline && !pl.playing && Boolean(activePatternId);
  if (index < 0 && !outside) index = Math.min(Math.max(guess, 0), count - 1);

  const current = index >= 0 ? moments[index] : null;
  const dwell = current?.dwellSeconds ?? 0;
  const elapsed = !current ? null
    : timeline && finite(pl.elapsedMs) ? Math.min(dwell, Math.max(0, pl.elapsedMs / 1000))
      : finite(pl.remainingSeconds) && pl.playing ? Math.min(dwell, Math.max(0, dwell - pl.remainingSeconds)) : 0;
  const left = !current ? null
    : timeline && finite(pl.elapsedMs) ? Math.max(0, Math.ceil(dwell - pl.elapsedMs / 1000))
      : finite(pl.remainingSeconds) ? Math.max(0, pl.remainingSeconds) : Math.max(0, Math.ceil(dwell - (elapsed || 0)));

  let kind;
  if (timeline) {
    // A card whose timeline holds at its end reports playing: true and ended: true once the last
    // Moment's timer has run out; that is a hold, never "0:00 left".
    if (pl.ended === true) kind = 'ended';
    else if (pl.playing === true && pl.held !== true) kind = 'playing';
    else if (pl.held === true) kind = index === count - 1 && finite(pl.elapsedMs) && pl.elapsedMs >= dwell * 1000 ? 'ended' : 'held';
    else kind = 'idle';
  } else kind = pl.playing === true ? 'playing' : 'held';

  let start = 0;
  const segments = moments.map((moment, position) => {
    const segment = { index: position, patternId: moment.patternId, label: moment.label, seconds: moment.dwellSeconds, start, fraction: total ? moment.dwellSeconds / total : 1 / count, current: position === index };
    start += moment.dwellSeconds;
    return segment;
  });
  const marker = current && elapsed !== null && total ? (segments[index].start + elapsed) / total : null;
  const following = index >= 0 ? moments[(index + 1) % count] : null;
  return {
    kind, timeline, index, moments, segments, totalSeconds: total,
    current: current ? { patternId: current.patternId, label: current.label, seconds: dwell } : { patternId: activePatternId, label: activeLabel || activePatternId, seconds: null },
    left: kind === 'playing' ? left : null,
    elapsedTotal: current && elapsed !== null ? Math.floor(segments[index].start + elapsed) : null,
    marker,
    // The last Moment of a card that holds at its end has nothing after it; cards say so by holding, never before.
    next: kind === 'playing' && following ? { patternId: following.patternId, label: following.label, again: count === 1 } : null,
  };
}

// The line under a Moment's name: "2:12 left, then Moss walk".
export function leftLine(view) {
  if (view?.kind !== 'playing' || view.left === null) return '';
  if (!view.next) return `${clock(view.left)} left`;
  return `${clock(view.left)} left, then ${view.next.again ? 'again' : view.next.label}`;
}

export function playingHeading(view) {
  if (view?.kind === 'held') return `Staying on ${view.current.label}`;
  if (view?.kind === 'ended') return 'The timeline has finished';
  if (view?.kind === 'idle') return 'Ready to start';
  return 'Playing';
}

export function playingSubheading(view) {
  if (view?.kind === 'playing') return 'The piece runs its timeline and starts again.';
  if (view?.kind === 'held' || view?.kind === 'ended') return 'The timeline waits here until you say.';
  if (view?.kind === 'idle') return 'Carry on to start the timeline.';
  return '';
}

// One line for the dock and the piece remote: "Tide, 2:12 left" or "Staying on Tide".
export function nowLine(view) {
  if (view?.kind === 'playing') return view.left === null ? view.current.label : `${view.current.label}, ${clock(view.left)} left`;
  if (view?.kind === 'held') return `Staying on ${view.current.label}`;
  return '';
}

// The control to send for a press. intent: 'stay' | 'carry' | 'next' | { goto: index }.
// Going to a Moment needs the card's own command; an older card is sent the look, which stays on it.
export function playingControl(view, intent) {
  if (intent === 'stay') return { key: 'playlist', value: 'pause' };
  if (intent === 'carry') return { key: 'playlist', value: 'play' };
  if (intent === 'next') return { key: 'playlist', value: 'next' };
  const index = intent?.goto;
  const moment = view?.moments?.[index];
  if (!Number.isInteger(index) || !moment) throw new Error('That Moment is not on the timeline.');
  return view.timeline ? { key: 'playlistGoto', value: index } : { key: 'patternId', value: moment.patternId };
}

// The same line from a bare playlist block, for a screen that has no Moment list (the piece remote).
export function nowLineFromStatus(playlist, nameOf = id => id) {
  if (!playlist?.configured) return '';
  const id = playlist.momentId || playlist.patternId;
  const name = id ? nameOf(id) : '';
  if (!name) return '';
  // Only a running timer counts down: a Stay, or the end of a timeline that holds, names the Moment alone.
  if (playlist.playing === true && playlist.held !== true && playlist.ended !== true) {
    return finite(playlist.remainingSeconds) ? `${name}, ${clock(playlist.remainingSeconds)} left` : name;
  }
  return `Staying on ${name}`;
}
