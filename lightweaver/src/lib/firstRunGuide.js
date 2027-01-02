// "Start here": the shortest road from a card in a box to lights playing, shown
// on Card Home to a browser that holds only the untouched starter project. Three
// drawn steps, each with one real door: plug in the card, open what it plays,
// turn on the lights. It never owns a gate: every door is an ordinary action
// that stays available elsewhere. "Not now" puts it away for good.
// This file is pure data; components/card/FirstRunGuide.jsx draws it.
import { cardTabHosts } from './cardDiscoveryHints.js';

export const FIRST_RUN_GUIDE_KEY = 'lw_first_run_guide_v1';
// Set for the rest of this browser session once the guide has shown, so that
// opening the card's project (which ends the starter state) does not remove
// the third step from under the person.
export const FIRST_RUN_GUIDE_SESSION_KEY = 'lw_first_run_guide_active_v1';

// A step's headline and line together stay under this many words.
export const MAX_START_WORDS = 14;
export const MAX_HEADLINE_WORDS = 4;
export const MAX_LINE_WORDS = 8;

export const START_SIGN_IN = Object.freeze({ line: 'Saved projects online?', door: 'Sign in' });
export const START_SUCCESS = Object.freeze({
  headline: 'Your lights are on.',
  layoutDoor: 'Draw your layout',
  looksDoor: 'Change the look',
  doneDoor: 'Done',
});

// A library entry or a remembered address alone is not a connection. Offer
// only the same installed document that a live Wi-Fi tab can open by hand.
export function firstVisitCards(library, tabs = []) {
  const session = library?.session;
  if (session?.status !== 'authenticated' || session.mustChangePassword || !['owner', 'worker'].includes(session.role)) return [];
  return tabs.filter(tab => {
    const { answer, saved, record, projectId } = tab;
    if (tab.dot !== 'on' || tab.isLive || tab.wifiPending || tab.empty || tab.linkedOnly || !tab.piece || !projectId) return false;
    if (!answer?.reachable || !answer.exact || !answer.bootId || answer.cardId !== tab.id || answer.projectId !== projectId
      || !answer.host || record?.id !== tab.id || !cardTabHosts(record).includes(answer.host)) return false;
    if (saved?.item?.source !== 'online' || !saved.item.id || saved.partial || saved.projectId !== projectId) return false;
    const account = library.cards?.find(row => row.cardId === tab.id);
    return Boolean(account && (!account.projectId || account.projectId === projectId))
      && !library.artworks?.some(row => row.cardId === tab.id && row.projectId && row.projectId !== saved.item.id);
  });
}

export function readFirstRunGuideDone(storage = globalThis.localStorage) {
  try { return storage?.getItem(FIRST_RUN_GUIDE_KEY) === 'done'; } catch { return false; }
}

export function markFirstRunGuideDone(storage = globalThis.localStorage) {
  try { storage?.setItem(FIRST_RUN_GUIDE_KEY, 'done'); } catch { /* It just shows again next visit. */ }
}

export function readFirstRunGuideActive(storage = globalThis.sessionStorage) {
  try { return storage?.getItem(FIRST_RUN_GUIDE_SESSION_KEY) === '1'; } catch { return false; }
}

export function markFirstRunGuideActive(storage = globalThis.sessionStorage) {
  try { storage?.setItem(FIRST_RUN_GUIDE_SESSION_KEY, '1'); } catch { /* Nothing to keep. */ }
}

const words = text => String(text || '').trim().split(/\s+/).filter(Boolean).length;

/** Words in a step's headline and line together (the rule is under MAX_START_WORDS). */
export function startStepWords(step) {
  return words(step?.headline) + words(step?.line);
}

/**
 * @param {object} input
 * @param {boolean} input.starterPending    this browser holds only the untouched starter project
 * @param {boolean} input.signedIn
 * @param {boolean} input.cardAnswering     a card is answering Studio
 * @param {'matches'|'blank'|'other'|''} [input.projectState]  how the open project relates to the card's
 * @param {'open'|'setup'|'none'} [input.projectDoor]  what step 2 can offer: open the card's project,
 *        the setup screen for a card with nothing on it, or nothing (then the step is not needed)
 * @param {boolean} [input.canPlay]         the card can be told to play a look right now
 * @param {boolean} [input.lightsOn]        a look was played from step 3
 * @param {boolean} [input.done]            put away for good
 */
export function deriveFirstRunGuide({
  starterPending = false, signedIn = false, cardAnswering = false, canUseUsb = true,
  projectState = '', projectDoor = 'open', canPlay = false, lightsOn = false, done = false,
} = {}) {
  const connected = Boolean(cardAnswering);
  const blank = projectState === 'blank' || projectDoor === 'setup';
  // The installed looks work even when the editable copy lives in a
  // signed-out library. Opening that copy remains available in Card status.
  const projectDone = !blank && (projectState === 'matches' || (connected && (canPlay || projectDoor === 'none')));
  const steps = [
    {
      id: 'card', number: 1, art: canUseUsb ? 'plug' : 'wifi', done: connected,
      headline: connected ? 'Card connected' : canUseUsb ? 'Connect by USB' : 'Connect by Wi-Fi',
      line: canUseUsb ? 'USB data cable. Two sockets? Use COM.' : 'Join the same Wi-Fi as your card.',
      door: 'Find my card',
    },
    {
      id: 'project', number: 2, art: 'open', done: projectDone,
      headline: blank ? 'Give it a project' : 'Open what it plays',
      line: blank ? 'It is empty. Set it up once.' : 'Open the project the card holds.',
      door: blank ? 'Set it up' : 'Open it',
    },
    {
      id: 'lights', number: 3, art: 'lights', done: Boolean(lightsOn),
      headline: 'Turn on the lights',
      line: canPlay ? 'Pick a look. It plays at once.' : 'Needs the card and its project.',
      door: 'Turn on',
    },
  ];
  const current = steps.find(step => !step.done)?.id || '';
  return {
    steps: steps.map(step => ({ ...step, current: step.id === current })),
    currentId: current,
    complete: steps.every(step => step.done),
    showSignIn: !signedIn,
    // Visible from the starter state until put away. Finishing never hides it
    // by itself: the success card stays until the person presses a door.
    visible: starterPending === true && !done,
  };
}
