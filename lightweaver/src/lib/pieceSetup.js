// From a blank card to a saved piece playing: what this page remembers while
// one or more cards are set up in a row. Contract: docs/blank-card-path.md.
//
// Two things live here, and neither is ever written anywhere:
//   - the setup itself (which piece, how far it got, the pieces made so far),
//     so the screen can be rebuilt while a card restarts and still be right;
//   - the Wi-Fi network and password, only after a card really joined with
//     them, and only until the page is closed or the tick is turned off. They
//     are kept apart from the setup so no screen, log or report reads them by
//     accident.

import { physicalStrips } from './stripTwins.js';
import { MAX_NAME } from './artworkSetup.js';

// ---- Wi-Fi, for this page only ----------------------------------------------

let rememberedWifi = null;
let keepWifi = true;

export function keepsPageWifi() { return keepWifi; }

export function setKeepPageWifi(keep) {
  keepWifi = keep === true;
  if (!keepWifi) rememberedWifi = null;
  notify();
}

// Call only after a card has joined with exactly these details.
export function rememberPageWifi({ ssid = '', password = '', openNetwork = false } = {}) {
  if (!keepWifi || !ssid || (!openNetwork && !password)) return false;
  rememberedWifi = { ssid, password: openNetwork ? '' : password, openNetwork: openNetwork === true };
  notify();
  return true;
}

export function pageWifi() { return rememberedWifi ? { ...rememberedWifi } : null; }
export function pageWifiName() { return rememberedWifi?.ssid || ''; }

export function forgetPageWifi() {
  if (!rememberedWifi) return;
  rememberedWifi = null;
  notify();
}

// ---- The setup ----------------------------------------------------------------

// The five lines, in order. A line is done only after a card or the library
// answered for it (docs/blank-card-path.md, "What each line waits for").
export const PIECE_STEPS = Object.freeze(['software', 'wifi', 'load', 'lights', 'piece']);

export function pieceStepState(step, setup, wifiState = '') {
  if (setup.problem?.step === step) return 'stopped';
  if (setup.done.includes(step)) return 'done';
  if (setup.step !== step) return 'later';
  // USB verification and joining have their own retry controls below the list.
  if ((step === 'software' || step === 'wifi') && ['error', 'failed', 'configured', 'save-pending'].includes(wifiState)) return 'stopped';
  return 'now';
}

export function pieceStepLabel(step, { state = 'later', name = '', network = '', percent = null, wifiState = '' } = {}) {
  if (step === 'software') {
    if (state === 'done') return 'Card software installed';
    if (state === 'stopped') return 'Card software not confirmed';
    if (state !== 'now') return 'Install card software';
    // The last byte is written before the running card can verify the install.
    if (percent === null || percent >= 1) return 'Checking card software…';
    const amount = percent > 0 ? ` ${Math.min(99, Math.round(percent * 100))}%` : '';
    return `Installing card software…${amount}`;
  }
  if (step === 'wifi') {
    if (state === 'done') return network ? `Joined ${network}` : 'Joined Wi-Fi';
    if (state === 'stopped') return 'Wi-Fi setup paused';
    if (state !== 'now') return 'Join Wi-Fi';
    if (wifiState === 'joining') return 'Joining Wi-Fi…';
    if (['connecting', 'joined', 'saving-progress'].includes(wifiState)) return 'Checking the Wi-Fi connection…';
    return wifiState === 'ready' ? 'Waiting for Wi-Fi details' : 'Setting up Wi-Fi…';
  }
  if (step === 'load') return {
    later: `Load ${name}`, now: `Loading ${name} with its layout, wiring and looks…`,
    stopped: `Could not confirm ${name} on the card`, done: `Loaded ${name}`,
  }[state];
  if (step === 'lights') return {
    later: 'Check the lights', now: 'Checking the lights…', stopped: 'Light check paused', done: 'Lights on',
  }[state];
  return {
    later: 'Save to your pieces', now: 'Saving to your pieces…', stopped: 'Save not confirmed', done: 'Saved in your pieces',
  }[state];
}

// A replacement can keep the artwork's name even if the chosen project has another title.
export function pieceArtworkName(setup) {
  if (!setup.artworkId || !setup.card?.cardId) return '';
  const artwork = setup.pieces.find(item => item.artworkId === setup.artworkId && item.cardId === setup.card.cardId);
  return artwork?.name && artwork.name !== setup.name ? artwork.name : '';
}

// phase:
//   ''        nothing chosen; the screen decides what to show
//   'pick'    the person asked to set up a card
//   'finding' the cable is being checked
//   'erase'   the card is not blank and waits for the erase tick
//   'working' installing, joining, loading (see `steps`)
//   'lit'     the card plays the piece
const EMPTY = Object.freeze({
  phase: '', project: null, name: '', takeover: null, card: null, network: '',
  done: Object.freeze([]), step: '', problem: null, handReason: '', artworkId: '', placeId: '', recordFor: '', resumed: null,
});

let state = { ...EMPTY, pieces: [] };
const listeners = new Set();
function notify() { for (const listener of [...listeners]) listener(); }

export function getPieceSetup() { return state; }
// The USB join has finished, but the new station address still has to
// answer. Only the target of this running setup may show that progress.
export function checkingJoinedPieceId(setup = state) {
  return setup.phase === 'working' && setup.step === 'load' && !setup.problem
    && setup.done.includes('wifi') && setup.card?.host && setup.card.bootId
    ? setup.card.cardId || '' : '';
}

export function subscribePieceSetup(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function patchPieceSetup(patch) {
  state = { ...state, ...patch };
  notify();
}

export function startPieceStep(step) { patchPieceSetup({ step, problem: null }); }
export function finishPieceStep(step) {
  patchPieceSetup({
    done: state.done.includes(step) ? state.done : [...state.done, step],
    step: state.step === step ? '' : state.step,
    problem: null,
  });
}
// Stop at this line. `sentence` is plain words for the person.
export function stopPieceStep(step, sentence) { patchPieceSetup({ step, problem: { step, sentence } }); }

// The pieces made so far stay; everything about the last card goes.
export function nextPieceCard() { patchPieceSetup({ ...EMPTY, phase: 'pick' }); }
export function leavePieceSetup(handReason = '') { patchPieceSetup({ ...EMPTY, handReason }); }

// Another person signed in, or nobody is: nothing of the last one stays.
export function clearPieceSetup() {
  rememberedWifi = null;
  keepWifi = true;
  state = { ...EMPTY, pieces: [] };
  notify();
}

// ---- Rules ----------------------------------------------------------------------

// Setting up a piece is for the people who make them.
export function makesPieces(session) {
  return session?.status === 'authenticated' && !session.mustChangePassword && (session.role === 'owner' || session.role === 'worker');
}

// The saved piece another screen already chose, or the one this card last held.
// `wanted` comes from the address (studioRoute.js, pieceSetupFromHash).
export function suggestedPiece(wanted, projects = [], lastPiece = null) {
  if (wanted.another) return null;
  if (wanted.projectId) return projects.find(project => projectKeys(project).includes(wanted.projectId)) || null;
  return projects.find(project => project.id === lastPiece?.item?.id) || null;
}

// Every strip of the project is on a pin, so the card can be told exactly where
// each light is. Anything less goes to the light check, never past it.
export function wiringIsComplete({ strips = [], wiring, compiledWiring, patchBoard } = {}) {
  const ids = new Set(physicalStrips(strips).map(strip => strip.id));
  if (!ids.size || compiledWiring?.ok !== true || patchBoard?.dataWireCountNeedsReview) return false;
  const runs = (wiring?.runs || []).filter(run => run.type === 'strip');
  const mapped = new Set(runs.map(run => run.source?.stripId).filter(id => ids.has(id)));
  return mapped.size === ids.size && runs.every(run => ids.has(run.source?.stripId));
}

export function wiringSentence(name) {
  return `The wiring of ${name} is not finished: not every strip has a pin. The card software and Wi-Fi are on. Continue with the steps below and check the lights yourself.`;
}

const projectKeys = project => [project?.id, project?.embeddedProjectId].filter(Boolean);

// What already plays this project. An artwork with a card asks the question;
// an artwork without one simply gets this card.
export function pieceTie(project, { artworks = [], cards = [], cardId = '' } = {}) {
  const own = artworks.filter(artwork => artwork.projectId === project?.id);
  const other = own.find(artwork => artwork.cardId && artwork.cardId !== cardId);
  if (other) return { ask: true, name: other.name, artworkId: other.id };
  const open = own.find(artwork => artwork.cardId === cardId) || own.find(artwork => !artwork.cardId);
  if (open) return { ask: false, name: open.name, artworkId: open.id };
  const keys = projectKeys(project);
  const card = cards.find(row => row?.projectId && keys.includes(row.projectId) && row.cardId !== cardId
    && !artworks.some(artwork => artwork.cardId === row.cardId));
  if (card) return { ask: true, name: card.name || card.projectTitle || project.title, artworkId: '' };
  return { ask: false, name: '', artworkId: '' };
}

// The piece a card already is, when that is not the piece being installed.
export function otherPieceOnCard(cardId, artworks = [], targetId = '') {
  const held = artworks.find(artwork => artwork.cardId && artwork.cardId === cardId);
  return held && held.id !== targetId ? held : null;
}

// "Tree" is taken, so the second one is "Tree 2".
export function secondName(name, taken = []) {
  const used = new Set(taken.map(item => String(item || '').trim().toLowerCase()));
  const base = String(name || '').trim().slice(0, MAX_NAME - 4);
  let number = 2;
  while (used.has(`${base} ${number}`.toLowerCase())) number += 1;
  return `${base} ${number}`;
}

// The place a new piece goes in: the one used last on this page when it is on
// the same Wi-Fi, else a place already named after the network, else a new one.
export function choosePlace({ network = '', places = [], pieces = [] } = {}) {
  const last = [...pieces].reverse().find(piece => piece.network === network && places.some(place => place.id === piece.placeId));
  if (last) return { placeId: last.placeId, newName: '' };
  const named = network && places.find(place => place.name.trim().toLowerCase() === network.trim().toLowerCase());
  if (named) return { placeId: named.id, newName: '' };
  return { placeId: '', newName: (network || 'New place').slice(0, MAX_NAME) };
}

// Pieces of this page that share a place and a network with the last one.
export function piecesTogether(pieces = []) {
  const last = pieces.at(-1);
  if (!last) return [];
  const seen = new Set();
  const same = pieces.filter(piece => {
    if (piece.placeId !== last.placeId || piece.network !== last.network || seen.has(piece.artworkId)) return false;
    seen.add(piece.artworkId);
    return true;
  });
  return same.length > 1 ? same : [];
}

export function namesSentence(names = []) {
  if (names.length < 2) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
