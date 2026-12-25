// When a piece goes dark: what the person sees and what it most likely means.
// Shared by the owner's screens, the Artworks list and the email the maker
// gets, so all three say the same thing. Pure functions and words only.
//
// Two facts find the cause. Only the person can say whether it is lit; only the
// phone can say whether the card answers.
//   lit,  answers      nothing is wrong
//   lit,  silent       the Wi-Fi changed; the piece plays on without it
//   dark, answers      switched off, else the strip has lost power or a wire is loose
//   dark, silent       no power at the card: the plug, the switch or the supply
// The card never reports by itself. A person presses Send.

export const SAW = Object.freeze(['dark', 'part', 'weak']);
export const NOTE_MAX = 1000;
export const PLUG_NOTE_MAX = 120;
export const PHOTO_MAX_BYTES = 1_500_000;

// A capital, and a full stop, for the plug note read as part of a sentence.
export function plugSentence(note) {
  const text = String(note || '').trim().replace(/[.\s]+$/, '');
  return text ? `Its plug is ${text[0].toLowerCase()}${text.slice(1)}.` : '';
}

export function reportTitle({ name, saw }) {
  const piece = name || 'A piece';
  if (saw === 'part') return `${piece} is partly dark`;
  if (saw === 'weak') return `${piece} keeps losing power`;
  return `${piece} is dark`;
}

// answered: true, false, or null when the phone could not ask.
export function likelyCause({ saw, answered }) {
  if (saw === 'weak') return 'Its power supply is likely wearing out. Send a new one before it goes dark.';
  if (saw === 'part') return 'Most likely a loose wire, or one strip that has failed.';
  if (answered === true) return 'The card has power, so most likely the strip has lost its power or a wire is loose.';
  if (answered === false) return 'Most likely no power is reaching it. Check the power supply first.';
  return 'Check the power supply first. This phone could not ask the card.';
}

export const triedText = report => (report.restarted ? 'Restarting its power' : 'Nothing yet');
export const cardText = report => (report.answered === true ? 'Answering' : report.answered === false ? 'Not answering' : 'Not asked');

// The screens' words. A headline and a line, together under the guide's word
// limit (lib/ownerGuide.js MAX_CARD_WORDS); each button is the real control.
export function helpWords(name) {
  const piece = name || 'your piece';
  const Piece = name || 'Your piece';
  return {
    lit: { headline: `Look at ${piece}. Is it lit?`, line: 'It isn\u2019t answering this phone.' },
    silent: { headline: `${Piece} is fine.`, line: 'This phone is on different Wi-Fi.' },
    cords: { headline: 'Follow its cord.', line: 'Push every plug in firmly.' },
    restart: { headline: 'Unplug it. Count to ten.', line: 'Then plug it back in.' },
    waking: { headline: 'Give it a minute.', line: 'Is it lit now?' },
    socket: { headline: 'Try another socket.', line: 'One where a lamp works.' },
    back: { headline: `${Piece} is back.`, line: 'It\u2019s playing its saved look.' },
    off: { headline: 'The lights are turned off.', line: `${Piece} is well. Someone switched them off.` },
    weak: { headline: `${Piece} keeps losing power.`, line: 'It restarts by itself. Its supply may be wearing out.' },
    tell: { headline: 'Tell the maker.', line: 'You don\u2019t have to fix this.' },
    sent: { headline: 'It\u2019s with the maker now.', line: `Leave ${piece} unplugged until you hear back.` },
    // Part of it lit, or only losing power: there is no reason to unplug it.
    sentOn: { headline: 'It\u2019s with the maker now.', line: 'You can leave it on.' },
  };
}

// What to try before asking for help, in order. Another socket comes last, and
// only when the card is silent: a card that answers has power.
export const triesFor = answered => (answered === true ? ['cords', 'restart'] : ['cords', 'restart', 'socket']);

// The report has no field of its own for the socket, so it goes in the note.
const SOCKET_NOTE = 'Tried another socket.';
export const noteRoom = socket => (socket ? NOTE_MAX - SOCKET_NOTE.length - 1 : NOTE_MAX);
export const noteWithTries = (note, socket) => [String(note || '').trim(), socket ? SOCKET_NOTE : ''].filter(Boolean).join('\n');

// The line under the note on the send screen: what goes along with it.
export function sentWithIt({ saw, answered, restarted, socket = false }, { asksEmail = false } = {}) {
  const first = saw === 'part' ? 'Only part of it is lit.'
    : saw === 'weak' ? 'It keeps losing power.'
      : socket ? 'Dark after restarting its power and trying another socket.'
        : restarted ? 'Dark after restarting its power.' : 'It is dark.';
  const second = answered === true ? 'It answers this phone.' : answered === false ? 'Not answering this phone.' : '';
  return [first, second, asksEmail ? '' : 'Your email, so the maker can reply.'].filter(Boolean).join(' ');
}

// How many of the card's last kept crash records are power losses under load.
// One can be a storm. Two or more is a pattern worth telling someone about.
export const WEAK_AFTER = 2;
export function brownoutCount(crashLog) {
  const records = Array.isArray(crashLog?.records) ? crashLog.records : [];
  return records.filter(record => record?.reason === 'brownout').length;
}

// The mark of this warning, so "Not now" is remembered until the card records
// another crash. '' when there is nothing to warn about.
export function weakPowerMark(crashLog, cardId) {
  const count = brownoutCount(crashLog);
  const total = Number(crashLog?.total);
  return count >= WEAK_AFTER && cardId ? `${cardId}:${Number.isInteger(total) ? total : count}` : '';
}
const WEAK_KEY = 'lightweaver.weakPowerNotNow.v1';
export function weakPowerDismissed(mark, storage = globalThis.localStorage) {
  try { return storage?.getItem(WEAK_KEY) === mark; } catch { return true; }
}
export function dismissWeakPower(mark, storage = globalThis.localStorage) {
  try { storage?.setItem(WEAK_KEY, mark); } catch { /* it is offered again next time */ }
}

// #screen=help&plate=AR-...&name=Lotus : the way in from the plate, no account.
// The name is only words on the screen, so it is cut short and kept plain.
export function readHelpHash(hash) {
  const body = String(hash || '').replace(/^#/, '');
  const params = new URLSearchParams(body.includes('=') ? body : '');
  if (String(params.get('screen') || '').toLowerCase() !== 'help') return null;
  const plate = params.get('plate') || '';
  const name = (params.get('name') || '').replace(/[^\p{L}\p{N} .,'’&-]/gu, '').trim().slice(0, 60);
  return { plate: /^AR-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(plate) ? plate : '', name };
}
