// The day of a piece, read from and written to its card over the local network.
// The card holds the day; the website keeps no copy, so there is nothing to fall
// out of step. No restart. docs/day-light.md
import { connectPiece } from './ownerPiece.js';
import { DEFAULT_DAY, cleanDay, deviceTime, needsTime } from './dayLight.js';

export const canFollowDay = capabilities => Number(capabilities?.dayLight) >= 1;

const answered = body => {
  if (body?.ok !== true || !body.report) throw new Error('no answer');
  // A card that was never given a day starts from the usual one, switched off.
  return { day: cleanDay(body.day) || { ...DEFAULT_DAY, on: false }, report: body.report };
};

export async function readDay({ piece, connect = connectPiece }) {
  return answered(await (await connect(piece.host, { expectedCardId: piece.cardId })).request('/api/day'));
}

/** `patch`: any of { day, previewAt, follow }. The time always goes with it: the person's own device knows it. */
export async function writeDay({ piece, patch, connect = connectPiece }) {
  const session = await connect(piece.host, { expectedCardId: piece.cardId });
  return answered(await session.write('/api/day', { ...patch, time: deviceTime(), expectedCardId: piece.cardId }));
}

/**
 * Hand the time to a piece that follows the day and has lost it, or runs off.
 * Called when a person opens the piece. Answers the card's new report, or null
 * when there was nothing to do or nothing answered: the page works either way.
 */
export async function keepTime({ piece, connect = connectPiece, now = Date.now() }) {
  if (!canFollowDay(piece?.capabilities) || !piece.day?.on || !needsTime(piece.day, now)) return null;
  try { return (await writeDay({ piece, patch: {}, connect })).report; } catch { return null; }
}
