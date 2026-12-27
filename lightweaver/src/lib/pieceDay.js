// The day of a piece, read from and written to its card over the local network.
// The card holds the day; the website keeps no copy, so there is nothing to fall
// out of step. No restart. docs/day-light.md
import { connectPiece } from './ownerPiece.js';
import { canControlCard, cardControlGeneration } from './cardController.js';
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
 * An automatic check is only for an existing owner. The explicit button
 * uses the same exact-target checks and reports a refused or lost request.
 */
export async function keepTime({ piece, connect = connectPiece, now = Date.now(), deliberate = false, current = () => true, signal }) {
  if (!canFollowDay(piece?.capabilities) || !piece.day?.on || !needsTime(piece.day, now)) return null;
  if (!deliberate && !canControlCard({ host: piece.host, cardId: piece.cardId, readiness: piece })) return null;
  const generation = cardControlGeneration(piece.cardId);
  try {
    const session = await connect(piece.host, { expectedCardId: piece.cardId });
    if (!current() || signal?.aborted || generation !== cardControlGeneration(piece.cardId)) throw new Error('The piece changed. Check it again.');
    return await session.keepTime(piece, { deliberate, current, signal });
  } catch (error) {
    if (deliberate) throw error;
    return null;
  }
}
