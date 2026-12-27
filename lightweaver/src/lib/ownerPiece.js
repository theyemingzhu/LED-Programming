// The owner's looks and playlists, onto the piece. Everything here happens on a
// person's press, over the local network, to the one card of the open artwork.
//
//   putLooks      the maker's project with the owner's looks laid over it, by the
//                 same write and the same read back as loading a version. The card
//                 restarts (about 15 seconds).
//   playPlaylist  the order and times, through the card's own playlist route. No
//                 restart. The card keeps it and plays it with no phone near.
//   heldPlaylist  the playlist the card holds now, so a change made on the card's
//                 own page is seen here (adoptCardPlaylist in ownerSet.js).
//   startTry      "See it on my piece": the made look is streamed. Nothing is
//                 stored, and the card goes back to its look by itself.
//   streamToPiece the same for any light: a breathing session uses it (docs/breathe.md).
//
// docs/owner-looks.md
import { ClientLoadError, loadVersionOntoCard, prepareClientLoad } from '../client/clientProjectLoad.js';
import { connectClient } from '../client/clientTransport.js';
import { CARD_TRANSPORTS, createTransportAuthority, probeCardTransport } from './cardTransport.js';
import { FRAME_MS, createPlaySender, defaultCreateTransport, frameHex } from '../client/clientPlay.js';
import { renderBuiltPattern } from './builtPattern.js';
import { applyOwnerSet, cardPlaylist, ownerLooks, pieceDifference } from './ownerSet.js';
import { makeRecipe } from './ownerMake.js';

export const MADE_NEEDS_UPDATE = 'Your piece needs a card update before it can play looks you made. The maker can do that.';
export const LIST_NEEDS_UPDATE = 'Your piece needs a card update before it can play your playlists. The maker can do that.';
const FULL = 'Your piece is full. Take a look or two off, then try again.';

export const canPlayMade = capabilities => Number(capabilities?.layerRecipes) >= 1;

/** One plain sentence for the person, whatever went wrong. */
export function pieceSentence(cause) {
  if (cause?.code === 'storage-full') return FULL;
  if (cause instanceof ClientLoadError) return cause.message;
  if (cause?.reason === 'controller-held') return 'Another window has control. Release control there, then press Play again.';
  if (cause?.reason === 'controller-required') return 'This window does not have control. Check the piece before playing.';
  if (cause?.reason === 'controller-storage') return 'Allow site storage so this browser can check which window has control.';
  if (cause?.reason === 'wifi-pending') return 'The piece is still joining Wi-Fi. Try again when it is connected.';
  if (cause?.reason === 'wrong-card') return 'A different card answered. Check the piece before playing.';
  if (cause?.reason === 'controller-busy') return 'A save or test is in progress. Let it finish first.';
  if (['controller-changed', 'card-restarted', 'binding-changed', 'preview-changed'].includes(cause?.reason)) return 'The piece or its controls changed. Open it again before playing.';
  if (['controller-unconfirmed', 'unconfirmed'].includes(cause?.reason)) return 'Studio could not confirm playback. Check the piece before pressing Play again.';
  if (/different card/i.test(cause?.message || '')) return cause.message;
  return 'Your piece did not answer. Check it has power and is on this Wi-Fi, then try again.';
}

// The piece is spoken to on its own, never through Studio's shared card link:
// that link follows one paired card and takes its authority back when it sees
// the restart that a save causes.
export async function connectPiece(host, { expectedCardId }) {
  const probe = await probeCardTransport({ host, expectedCardId });
  if (!probe.connected) {
    if (probe.reason === 'wrong-card') throw new ClientLoadError('wrong-card', 'A different card answered. Your piece has not been changed.');
    throw new Error('no answer');
  }
  return connectClient(host, { expectedCardId, authority: createTransportAuthority({ transport: CARD_TRANSPORTS.DIRECT, host, status: probe.readiness, card: probe.card }) });
}

const open = (piece, connect) => connect(piece.host, { expectedCardId: piece.cardId, expectedPiece: piece });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// A card that just restarted answers before it can play. Try until it can.
async function openAgain(piece, connect, sleep = pause) {
  for (let tries = 0; ; tries += 1) {
    try { return await open(piece, connect); } catch (cause) { if (tries >= 20) throw cause; }
    await sleep(600);
  }
}

function assertFits(piece, looks) {
  if (looks.some(look => look.from === 'made') && !canPlayMade(piece.capabilities)) throw new ClientLoadError('needs-card-update', MADE_NEEDS_UPDATE);
  if (looks.length > piece.lookLimit) {
    const over = looks.length - piece.lookLimit;
    throw new ClientLoadError('too-many', `Your piece holds ${piece.lookLimit} looks. Take ${over} off, then try again.`);
  }
  if (!looks.length) throw new ClientLoadError('no-looks', 'Keep at least one look on your piece.');
}

/** Put these looks on the piece, then play again what was playing. `resumed` is false when only that last part failed. */
export async function putLooks({ piece, project, set, onStep, connect = connectPiece, wait = {} }) {
  const looks = ownerLooks(project, set);
  assertFits(piece, looks);
  await loadVersionOntoCard({ session: await open(piece, connect), project: applyOwnerSet(project, set), fromStudio: true, onStep, ...wait });
  // A card that restarted plays its first look. A project write also resets the
  // card's playlist, so the owner's is sent again. The looks are already on the
  // piece: a miss here is not a failure of the save, and the first look plays.
  try {
    const playlist = set.playlists.find(item => item.id === set.playing);
    const session = await openAgain(piece, connect, wait.sleep);
    const wasPlaying = Boolean(playlist && piece.playing);
    // Kept on the card even when it is not playing: the card's own page shows it.
    const sent = playlist && playlist.entries.length ? await sendPlaylist(session, playlist, { play: wasPlaying }).catch(cause => { if (wasPlaying) throw cause; return null; }) : null;
    if (!wasPlaying && looks.some(look => look.id === piece.currentLookId)) await session.write('/api/control', { patternId: piece.currentLookId, syncZones: true });
    return { resumed: true, sent };
  } catch { return { resumed: false, sent: null }; }
}

async function sendPlaylist(session, playlist, { play = true } = {}) {
  let held;
  try { held = await session.request('/api/client-playlist'); } catch { throw new ClientLoadError('needs-card-update', LIST_NEEDS_UPDATE); }
  if (typeof held?.revision !== 'string') throw new ClientLoadError('needs-card-update', LIST_NEEDS_UPDATE);
  await session.write('/api/client-playlist', { ...cardPlaylist(playlist), expectedCardId: session.identity.cardId, expectedRevision: held.revision });
  const kept = await session.request('/api/client-playlist');
  if (play) await session.write('/api/control', { playlist: 'play' });
  return { id: playlist.id, revision: kept.revision };
}

/** The playlist the card holds, or null when it cannot say. Reads only. */
export async function heldPlaylist({ piece, connect = connectPiece }) {
  try { return await (await open(piece, connect)).request('/api/client-playlist'); } catch { return null; }
}

export async function playPlaylist({ piece, playlist, connect = connectPiece }) {
  return sendPlaylist(await open(piece, connect), playlist);
}

/**
 * One press from a phone that reaches the piece only through its own page
 * (pieceWindow.js): whatever is missing on the piece goes on, then `lookId` or
 * `playlist` plays. The save, and its restart, is left out when nothing changed.
 */
export async function sendThroughPage({ piece, project, set, lookId = '', playlist = null, newVersion = false, onStep, connect, wait }) {
  const same = !newVersion && pieceDifference(ownerLooks(project, set), piece.looks).same;
  if (!same) {
    const from = playlist ? { ...piece, playing: true } : lookId ? { ...piece, playing: false, currentLookId: lookId } : piece;
    const { resumed, sent } = await putLooks({ piece: from, project, set, onStep, connect, wait });
    if (!resumed) throw new ClientLoadError('not-playing', 'Your looks are on the piece, but it did not start to play. Press once more.');
    return { sent, saved: true };
  }
  onStep('playing');
  if (playlist) return { sent: await playPlaylist({ piece, playlist, connect }), saved: false };
  if (lookId) await playPageLook(piece, lookId, connect);
  return { sent: null, saved: false };
}

// Use the popup's checked session, just like a playlist. The card's own
// page is a message relay, not a direct HTTP exact-write endpoint.
export async function playPageLook(piece, lookId, connect) {
  if (!lookId || !piece.looks.some(look => look.id === lookId)) throw new Error('unavailable look');
  const session = await open(piece, connect);
  await session.write('/api/control', { patternId: lookId, syncZones: true });
}

/**
 * Stream light to the piece until stop(). `getPixels({ zones, seconds })` is asked
 * for every frame: [r, g, b] for each light in the card's own order; a light it
 * leaves out is dark. Never brighter than the piece is set (`getBrightness`, read
 * for every frame). Nothing is stored.
 */
export async function streamToPiece({ piece, project, getPixels, getBrightness = () => piece.brightness, onStop = () => {}, connect = connectPiece, createTransport = defaultCreateTransport }) {
  if (piece.brightness === null) throw new ClientLoadError('no-answer', 'Your piece did not say how bright it is. Look again, then try once more.');
  const session = await open(piece, connect);
  const current = await session.request('/api/firmware-info');
  // The parts of the piece as the card plays them, from the maker's project alone.
  const { prepared } = await prepareClientLoad({ project, status: session.status, current, fromStudio: true });
  const { zones, led } = prepared.runtimePackage.config;
  const total = led.pixels;
  const began = performance.now();
  const frame = () => {
    const lit = getPixels({ zones, seconds: (performance.now() - began) / 1000 });
    return frameHex(Array.from({ length: total }, (_, i) => lit[i] || [0, 0, 0]), Math.min(getBrightness() ?? 0, piece.ceiling ?? 1));
  };
  const sender = createPlaySender({ authority: session.playAuthority, host: session.host, createTransport });
  let stopped = false;
  let timer = 0;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    await sender.stop();
  };
  try { await sender.send(frame()); } catch (cause) { await stop(); throw cause; }
  const next = async () => {
    const at = performance.now();
    try { await sender.send(frame()); } catch (cause) { await stop(); onStop(pieceSentence(cause)); return; }
    if (!stopped) timer = setTimeout(next, Math.max(0, FRAME_MS - (performance.now() - at)));
  };
  timer = setTimeout(next, FRAME_MS);
  return { stop };
}

/** See a made look on the piece. `getMake` is read for every frame, so moving a slider shows at once. */
export const startTry = ({ getMake, ...rest }) => streamToPiece({
  ...rest,
  getPixels: ({ zones, seconds }) => {
    const recipe = makeRecipe(getMake());
    const pixels = [];
    for (const zone of zones) {
      const spots = zone.ranges.flatMap(({ start, count }) => Array.from({ length: count }, (_, i) => start + i));
      const bytes = renderBuiltPattern(recipe, spots.length, seconds);
      spots.forEach((spot, i) => { pixels[spot] = [bytes[i * 3], bytes[i * 3 + 1], bytes[i * 3 + 2]]; });
    }
    return pixels;
  },
});
