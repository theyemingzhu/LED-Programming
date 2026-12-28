// The checks of one piece: build it, test it, hand it over. A status, not a
// staircase: nothing here is a gate, and every row can be done at any time.
// Rows that can be known tick themselves from the artwork. Only what a person
// or the overnight test found is stored (functions/.../pieceChecks.js).
import { overnightWords } from './overnightTest.js';

export const CHECK_GROUPS = [
  { id: 'build', label: 'Build' },
  { id: 'test', label: 'Test' },
  { id: 'hand', label: 'Hand over' },
];

const plural = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`;

function day(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? new Date(time).toLocaleDateString([], { day: 'numeric', month: 'short' }) : '';
}

function lightsRow(summary) {
  const { leds = 0, strips = 0, gpios = [] } = summary || {};
  const counted = leds > 0 && strips > 0;
  const wired = counted && gpios.length > 0;
  return {
    id: 'lights', title: 'Lights wired and counted', done: wired, action: 'layout',
    detail: wired ? `${plural(leds, 'light')} on ${plural(strips, 'strip')}`
      : counted ? `${plural(leds, 'light')} counted. Give the strips an output.` : 'Draw the strips and count the lights.',
  };
}

function looksRow(artwork) {
  const online = artwork.latestRevision ?? null;
  const card = artwork.installedRevision ?? null;
  const done = card !== null && online !== null && card >= online;
  return {
    id: 'looks', title: 'Version on the card', done, action: 'card',
    next: card === null || online === null ? 'check the version on the card' : '',
    detail: card === null ? 'No installation has been reported for this piece.'
      : online === null ? `Version ${card} reported installed.`
        : card === online ? `Version ${card} reported installed. It matches the online project.`
          : `Version ${card} reported installed. The online project is at version ${online}.`,
  };
}

function updateRow(artwork, release) {
  const has = artwork.buildNumber ?? null;
  const latest = Number.isSafeInteger(release?.buildNumber) ? release.buildNumber : null;
  const done = has !== null && latest !== null && has >= latest;
  return {
    id: 'update', title: 'Card is up to date', done, action: 'card', next: has === null ? 'connect its card once' : '',
    detail: done ? `Card build ${has}`
      : has === null ? 'Connect the card once and Studio reads it.'
        : latest === null ? `Card build ${has}. The newest build could not be read.` : `Card build ${has}. The newest is ${latest}.`,
  };
}

function stripsRow(result, summary) {
  const seen = result?.done ? result.detail || {} : null;
  const same = seen && seen.leds === (summary?.leds ?? 0) && seen.strips === (summary?.strips ?? 0);
  return {
    id: 'strips', title: 'Every strip runs the right way', done: Boolean(same), action: 'wiring', byHand: true,
    detail: same ? `You looked, ${day(result.updatedAt)}`
      : seen ? 'The strips have changed since you looked.' : 'Light each strip and see its first light at the right end.',
  };
}

function overnightRow(result, artwork, now) {
  // A test belongs to the card it ran on. A new card starts again.
  const record = result?.detail?.cardId === artwork.cardId && artwork.cardId ? result.detail : null;
  return {
    id: 'overnight', ...overnightWords(record, now), record, action: 'overnight',
    done: record?.phase === 'passed', failed: record?.phase === 'failed',
  };
}

function plateRow(artwork) {
  return {
    id: 'plate', title: 'Plate number', done: Boolean(artwork.registryCode), action: 'plate',
    detail: artwork.registryCode || 'Goes on the brass plate and the card in the box.',
  };
}

// What a printed card said, kept so a later change of name or plate shows.
export function printedDetail(artwork) {
  return { name: artwork.name, plate: artwork.registryCode || '' };
}

function cardRow(result, artwork) {
  const printed = result?.done ? result.detail || {} : null;
  const same = printed && printed.name === artwork.name && (printed.plate || '') === (artwork.registryCode || '');
  return {
    id: 'card', title: 'Card for the box', done: Boolean(same), action: 'print',
    detail: same ? `Printed ${day(result.updatedAt)}`
      : printed ? 'The name or plate has changed since. Print it again.' : 'Name, plate number and the code that opens the lights.',
  };
}

function ownerRow(artwork, claimed) {
  return {
    id: 'owner', title: 'Invite the owner', done: claimed, action: 'invite',
    detail: claimed ? 'They have claimed the piece.'
      : artwork.registryCode ? 'Ticks when they have claimed the piece.' : 'Needs the plate number first.',
  };
}

// summary: the project's stored summary. checks: { own, results, claimed } from
// the library. release: the newest card software, or null when unknown.
export function pieceCheckGroups({ artwork, summary = null, checks = null, release = null, now = Date.now() }) {
  const results = checks?.results?.[artwork.id] || {};
  const rows = {
    build: [lightsRow(summary), looksRow(artwork), updateRow(artwork, release)],
    test: [
      stripsRow(results.strips, summary),
      overnightRow(results.overnight, artwork, now),
      ...(checks?.own || []).map(check => ({
        id: check.id, own: true, byHand: true, title: check.label, done: results[check.id]?.done === true,
        detail: results[check.id]?.done ? `Done ${day(results[check.id].updatedAt)}` : 'Asked of every piece.',
      })),
    ],
    hand: [plateRow(artwork), cardRow(results.card, artwork), ownerRow(artwork, (checks?.claimed || []).includes(artwork.id))],
  };
  return CHECK_GROUPS.map(group => {
    const list = rows[group.id];
    const done = list.filter(row => row.done).length;
    return { ...group, rows: list, done, total: list.length, complete: done === list.length };
  });
}

// The first check still open, in the order a piece is usually made.
export function nextCheck(groups) {
  for (const group of groups) {
    const row = group.rows.find(item => !item.done);
    if (row) return row;
  }
  return null;
}

const NEXT_WORDS = {
  lights: 'wire and count the lights', looks: 'put your looks on the card', update: 'update the card',
  strips: 'check each strip', plate: 'choose its plate number', card: 'print the card for the box', owner: 'invite the owner',
};

export function nextSentence(groups) {
  const row = nextCheck(groups);
  if (!row) return 'Ready. Everything is done.';
  if (row.id === 'overnight') {
    if (row.failed) return 'Next: the overnight test again';
    if (row.record?.phase === 'running') return 'The overnight test is running';
    return 'Next: the overnight test';
  }
  return `Next: ${row.next || NEXT_WORDS[row.id] || row.title}`;
}

// The strip of three under a piece: done, now, or not yet.
export function groupState(group, groups) {
  if (group.complete) return 'done';
  return groups.find(item => !item.complete) === group || group.done > 0 ? 'now' : 'later';
}
