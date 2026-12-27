// What Studio does by itself after a card joined Wi-Fi during a piece setup:
// reach the card, load the piece, see it playing, add it to the pieces. The
// person asked for all of it with one press ("Install Tree on this card").
//
// Each line is finished only by an answer: from the card, or from the library.
// Anything else stops the list at that line. Every outside act is handed in,
// so this file never touches a card, a store or the network itself.
import { classifyCardReadiness } from './cardReadiness.js';
import { inspectUsbStation } from './usbWifiProvisioning.js';
import { finishPieceStep, getPieceSetup, patchPieceSetup, startPieceStep, stopPieceStep } from './pieceSetup.js';

const REACH_WAIT_MS = 45000;
const REACH_EVERY_MS = 1500;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class PieceSetupStop extends Error {
  constructor(sentence) { super(sentence); this.name = 'PieceSetupStop'; }
}

// The card is held in "just joined" until something on its new network answers
// it. Studio does that only after the card itself has shown the same card id,
// card software, start-up id and address that the cable reported.
export async function reachJoinedCard(card, { readStatus, acknowledge, reread = false, wait = sleep, now = Date.now, limitMs = REACH_WAIT_MS } = {}) {
  const until = now() + limitMs;
  let denied = false;
  let ackSent = false;
  for (let first = true; first || now() < until; first = false) {
    if (!first) await wait(REACH_EVERY_MS);
    let status = null;
    try { status = await readStatus(card.host); } catch (error) { denied = error?.reason === 'network-denied'; }
    if (denied) break;
    if (!status) continue;
    const check = inspectUsbStation(card, card.host, status, ackSent, reread);
    if (check.problem) throw new PieceSetupStop(`${check.problem} Try again.`);
    if (check.ready) return { bootId: status.bootId, status };
    if (check.ack) {
      ackSent = true;
      await acknowledge(card.host, check.ack);
    }
  }
  throw new PieceSetupStop(denied
    ? 'This browser is not allowed to reach devices on your network. Allow it in the site settings, then try again.'
    : `The card joined Wi-Fi, but Studio cannot reach it at ${card.host}. Put this computer on the same Wi-Fi, then try again.`);
}

const LIT_WAIT_MS = 10000;

// A card can hold the piece and still be dark. "Lights on" is said only once
// the card reports that it is sending light. A card that is starting up fades
// in, so it gets a moment.
export async function waitForLight(card, { readStatus, project, wait = sleep, now = Date.now, limitMs = LIT_WAIT_MS } = {}) {
  const until = now() + limitMs;
  let answered = false;
  for (let first = true; first || now() < until; first = false) {
    if (!first) await wait(REACH_EVERY_MS);
    const status = await readStatus(card.host);
    if (status?.cardId !== card.cardId) continue;
    answered = true;
    // A lit output alone could belong to another project loaded meanwhile.
    if (project && (status.safeMode || status.knownGoodProject === false
      || (project.projectId && (status.projectId ?? status.piece?.id) !== project.projectId)
      || (project.projectRevision != null && status.projectRevision !== project.projectRevision)
      || (project.projectFingerprint && status.projectFingerprint !== project.projectFingerprint))) {
      throw new PieceSetupStop('Studio could not confirm the same project on this card. Check what it holds before you try again.');
    }
    if (status.currentPatternId !== 'blackout' && Number(status.lwOutput?.brightnessByte) > 0) return status;
  }
  throw new PieceSetupStop(answered
    ? 'The piece is on the card, but the card says its lights are off. Turn the lights on from the bottom of this page, then try again.'
    : 'The piece is on the card, but the card stopped answering before Studio saw its lights on. Try again.');
}

let running = false;
export function pieceRunActive() { return running; }

// deps: reach(card), connect(card, bootId), save(), register(), resume(piece)
// Picks up at the first line that is not done, so "Try again" never repeats
// what the card already holds.
export async function runPieceSetup(deps) {
  if (running) return false;
  running = true;
  let step = 'load';
  try {
    const done = name => getPieceSetup().done.includes(name);
    if (!done('load') || !done('lights')) {
      const { card, problem } = getPieceSetup();
      const loaded = done('load');
      if (loaded) step = 'lights';
      startPieceStep(step);
      const { bootId, status } = await deps.reach(card, { reread: Boolean(problem?.step) });
      // A save with a lost reply may already have landed. Only a positively
      // empty card can take a first write. A retry of Lights is read-only
      // even if someone subsequently emptied this same card.
      const blank = status && classifyCardReadiness(status, { expectedCard: card }).blank === true
        && !status.projectHead && !status.projectRevision && !status.piece?.id && !status.hasProject && !status.provisionalSetup;
      await deps.connect(card, bootId);
      const saved = await deps.save({ verifyOnly: loaded || !blank, onLoaded: () => { finishPieceStep('load'); step = 'lights'; startPieceStep('lights'); } });
      if (saved?.cardId !== card.cardId) throw new PieceSetupStop('Studio could not confirm which card took the piece.');
      finishPieceStep('load');
      finishPieceStep('lights');
    }
    if (!done('piece')) {
      step = 'piece';
      startPieceStep('piece');
      const made = await deps.register(getPieceSetup());
      patchPieceSetup({ artworkId: made.artworkId, placeId: made.placeId, recordFor: made.artworkId,
        pieces: [...getPieceSetup().pieces.filter(piece => piece.artworkId !== made.artworkId), made] });
      finishPieceStep('piece');
      // What the piece was playing on its last card. The piece plays either way.
      const resumed = await Promise.resolve(deps.resume?.(made)).catch(() => null);
      patchPieceSetup({ resumed: resumed || null });
    }
    patchPieceSetup({ phase: 'lit' });
    return true;
  } catch (error) {
    stopPieceStep(step, error?.message || 'That did not work. Try again.');
    return false;
  } finally {
    running = false;
  }
}
