// The daily check in plain sentences (docs/card-daily-check.md, "What Studio
// shows"). Pure: the artwork's `dailyCheck` as the library answers it, and a clock.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NUMBERS = ['', '', 'both', 'all three', 'all four', 'all five', 'all six'];

const startOfDay = ms => new Date(ms).setHours(0, 0, 0, 0);
const daysApart = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / DAY);
const clock = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function day(at, now) {
  const apart = daysApart(at, now);
  if (apart === 0) return 'today';
  if (apart === -1) return 'yesterday';
  if (apart === 1) return 'tomorrow';
  return Math.abs(apart) < 7 ? new Date(at).toLocaleDateString('en', { weekday: 'long' })
    : `on ${new Date(at).toLocaleDateString('en', { day: 'numeric', month: 'short' })}`;
}

const dayTime = (iso, now) => `${day(Date.parse(iso), now)} at ${clock(Date.parse(iso))}`;

// Night where the piece hangs may be the afternoon where its maker is.
function comes(iso, now) {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at) || at < now) return 'at its next check';
  if (at - now < DAY && new Date(at).getHours() < 7) return 'tonight';
  return dayTime(iso, now);
}

const PROBLEMS = {
  'wiring-changed': 'changes how the lights are wired, so it does not go by itself. Load it with this piece connected.',
  recordings: 'has recordings, so it does not go by itself. Load it with this piece connected.',
  'different-project': 'belongs to another project than the one on the card. Load it once with this piece connected.',
  'card-unsupported': 'needs a card update first.',
  'storage-full': 'does not fit on this card. Take a look or two out of the project.',
  'invalid-project': 'could not be prepared. Save the project again, then send it once more.',
};

const TROUBLE = {
  'safe-mode': 'The piece had a problem when it started, so it shows its plain safe light.',
  lights: 'The card is on, but its lights did not start.',
  power: 'The power dropped for a moment before the last restart. Its power supply may be too small.',
};

const WAITS = {
  silent: item => (item.askedAt ? `has not asked since ${item.since}` : 'has not asked yet'),
  off: () => 'does not check once a day',
  'gave-up': () => 'could not take what was sent',
  resting: () => 'could not take it yet and tries again',
  problem: () => 'has a version that cannot go by itself',
  unprepared: () => 'has a version that is still being prepared',
};

const isSilent = (check, now) => Boolean(check.askedAt) && now - Date.parse(check.askedAt) > 26 * HOUR;

function waitingLine(check, now) {
  const { waiting } = check;
  const several = waiting.pieces > 1;
  if (check.inTheWay.length) {
    const names = check.inTheWay.map(item => `${item.name} ${WAITS[item.why]({ ...item, since: item.askedAt ? day(Date.parse(item.askedAt), now) : '' })}`);
    return `${names.join(' and ')}, so the ${waiting.pieces - check.inTheWay.length > 1 ? 'others are' : 'other is'} waiting.`;
  }
  const what = waiting.kind === 'software' ? `Card software ${waiting.build}` : waiting.ownLooks ? 'The owner’s looks' : `Version ${waiting.revision}`;
  const plural = waiting.ownLooks && waiting.kind === 'project';
  if (Date.parse(waiting.switchAt || '') > now) return `${what} ${plural ? 'start' : 'starts'} ${dayTime(waiting.switchAt, now)}.`;
  const when = comes(check.nextAt, now);
  return several ? `${what} ${plural ? 'go' : 'goes'} to ${NUMBERS[waiting.pieces] || `all ${waiting.pieces}`} ${when}.`
    : `${what} ${plural ? 'arrive' : 'arrives'} ${when}.`;
}

/** The sentences for a maker, most important first. `published` is the version that was sent. */
export function dailyCheckLines(check, { published = null, now = Date.now(), preparing = false } = {}) {
  if (!check?.on) return [];
  const lines = [];
  const version = `Version ${published}`;
  if (check.trouble) lines.push(TROUBLE[check.trouble]);
  if (!check.askedAt) lines.push('It asks for the first time a few minutes after it is on.');
  else if (isSilent(check, now)) lines.push(`Not heard since ${day(Date.parse(check.askedAt), now)}. Check that it has power and Wi-Fi.`);
  else lines.push(`Last asked ${dayTime(check.askedAt, now)}.`);

  if (check.waiting) lines.push(waitingLine(check, now));
  else if (check.looks === 'problem') lines.push(`${version} ${PROBLEMS[check.problem]}`);
  else if (check.looks === 'gave-up' || check.softwareStatus === 'gave-up') {
    const what = check.last?.kind === 'software' ? `card software ${check.software}` : `version ${published}`;
    lines.push(`This piece could not take ${what}${check.last?.reason ? ` (${check.last.reason})` : ''}. It keeps what it had.`);
  } else if (check.looks === 'resting' || check.softwareStatus === 'resting') lines.push('The last try did not work. It tries again at its next check.');
  else if (check.looks === 'unprepared') {
    lines.push(!check.askedAt ? `${version} follows after that.` : preparing ? `Preparing version ${published}…` : `${version} is not prepared yet. Studio does that while it is open.`);
  } else if (check.last?.result === 'installed' && now - Date.parse(check.last.at) < 7 * DAY) {
    const what = check.last.kind === 'software' ? 'New card software' : 'What you sent';
    lines.push(`${what} arrived ${dayTime(check.last.at, now)}.`);
  } else if (check.looks === 'holds') lines.push('It holds what you sent.');

  if (check.softwareStatus === 'replaced') lines.push(`You chose card software ${check.software}, but a newer one was released since. Send the newer one or stop.`);
  if (check.softwareStatus === 'cannot') lines.push('This card cannot take card software by itself. Update it nearby.');
  return lines;
}

/** One short line for the Artworks list, or '' when the check is off. */
export function dailyCheckRowLine(check, options = {}) {
  const lines = dailyCheckLines(check, options);
  if (!lines.length) return '';
  if (check.trouble || isSilent(check, options.now ?? Date.now()) || lines.length === 1) return lines[0];
  return lines[1];
}

/** Someone who lives with a piece sees one line, or none. */
export function customerCheckLine(check) {
  if (!check?.on) return '';
  return { 'up-to-date': 'Up to date', tonight: 'New looks arrive tonight' }[check.line] || '';
}

/** The card software this piece could be sent, or 0. */
export function cardSoftwareToSend(check, release) {
  const build = Number(release?.buildNumber) || 0;
  return check?.on && check.canSelfInstall && build > (check.build || 0) && check.software !== build ? build : 0;
}

export const softwareQuestion = (name, build) => `Send card software ${build} to ${name}? It takes it at its next check and restarts. If it does not start well, it goes back to what it has now.`;

/** Why the switch cannot be turned on here, or ''. `connectedCardId` is the card Studio is connected to now, or ''. */
export function turnOnBlocker({ artwork, link, connectedCardId }) {
  if (!artwork.cardId) return 'This piece has no card yet.';
  if (connectedCardId !== artwork.cardId) return 'Connect this piece’s card to turn this on.';
  if (!link.readiness?.dailyCheck) return 'This card needs a card update before it can do this.';
  if (link.state !== 'connected-direct') return 'Connect this card directly to turn this on. Its own page cannot pass this along.';
  return '';
}
