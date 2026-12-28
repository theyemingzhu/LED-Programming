// After Studio wrote a project to a piece's card: put back what the piece was
// playing, say so in one quiet line, and offer to start fresh. The rules are in
// lib/pieceResume.js. Contract: docs/owner-looks.md.
import { getCardLinkState, isCardLinkConnected } from '../lib/cardLink.js';
import { cardSwitchPending } from '../lib/cardSwitch.js';
import { activeLightTestPhase } from '../lib/lightTestActivity.js';
import { dismissNoticeKey, publishNotice } from '../lib/noticeLayer.js';
import { resumeAfterWrite, sameSetupInstallation, saveResume, sendStart } from '../lib/pieceResume.js';

const KEY = 'piece-resume';

// The owner's playlist, when the card holds its looks. A project write empties the card's own list.
async function startPlaylist(piece, set, current) {
  const playlist = set.playlists.find(item => item.id === set.playing);
  const entries = playlist?.entries.filter(entry => piece.looks.some(look => look.id === entry.lookId)) || [];
  if (!entries.length) return false;
  const { playPlaylist } = await import('../lib/ownerPiece.js');
  if (current && !current()) return false;
  await playPlaylist({ piece, playlist: { ...playlist, entries } });
  return true;
}

function where(library) {
  const link = getCardLinkState();
  const cardId = isCardLinkConnected(link) ? String(link.card?.id || link.readiness?.cardId || '') : '';
  return { cards: library.cards || [], connected: cardId ? { cardId, host: link.host || '' } : null };
}

/** An unconfirmed setup gets only a sentence. Only a confirmed resume offers Start fresh. */
export async function resumePiece({ library, artwork, keepOn = false, current, setup = null }) {
  if (!artwork?.cardId || library?.session?.status !== 'authenticated') return null;
  const options = where(library);
  const selected = setup ? () => {
    const link = getCardLinkState();
    return current() && !cardSwitchPending() && isCardLinkConnected(link)
      && link.card?.id === setup.cardId && link.validatedBootId === setup.bootId
      && sameSetupInstallation(setup, link.readiness);
  } : current;
  const busy = () => Boolean(activeLightTestPhase());
  const controls = setup ? { ...options, guardControllers: true, current: () => selected() && !busy() } : options;
  const done = await resumeAfterWrite({
    library, artwork, options, keepOn, setup, current: selected, busy,
    startPlaylist: (piece, set) => startPlaylist(piece, set, controls.current),
  });
  if (!done?.piece) return done;
  return {
    sentence: done.sentence,
    fresh: `${artwork.name} starts fresh`,
    startFresh: async () => {
      if (setup && !controls.current()) return false;
      const cleared = await saveResume(library, artwork.id, null, setup && { current: controls.current, expected: done.record });
      if (setup && !cleared) return false;
      return sendStart(done, { options: controls, setup });
    },
  };
}

/** The same, said where the person is now. */
export async function resumePieceWithNotice(ask) {
  dismissNoticeKey(KEY);
  const done = await resumePiece(ask).catch(() => null);
  if (!done) return;
  const say = (title, action = null) => publishNotice({ key: KEY, testId: KEY, tone: 'info', source: KEY, title, action });
  say(done.sentence, { label: 'Start fresh instead', onSelect: () => { say(done.fresh); void done.startFresh(); } });
}
