// A ripple: the same change reaches the pieces of a place one ring at a time,
// starting from one piece and travelling outward in the order of the place.
//
// It is ordinary writes, spaced by this page. The cards are not changed and
// know nothing about it. It runs only because a person pressed something in the
// open panel: the waits belong to that one press and nothing is scheduled
// beyond it. Every write goes through placeSession.js, so the binding to the
// card and the brightness ceiling are the same as for "all at once".
import { recallScene, sendToOne } from './placeSession.js';
import { withPlaceDispatch } from './placeController.js';

export const RIPPLE_STEP_MS = 600;
export const RIPPLE_STEP_MIN_MS = 200;
export const RIPPLE_STEP_MAX_MS = 2000;

// A glow dips each piece to this share of its own brightness, then returns it.
export const GLOW_DIP_FACTOR = 0.35;
export const GLOW_HOLD_MS = 500;
// Below this a piece is too dim to dip: the card never goes under 2 percent,
// so a dip could land above where the piece started.
export const GLOW_MIN_BRIGHTNESS = 0.06;

export function clampStepMs(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return RIPPLE_STEP_MS;
  return Math.min(RIPPLE_STEP_MAX_MS, Math.max(RIPPLE_STEP_MIN_MS, Math.round(number)));
}

// The pieces that can be written to, in place order.
const reached = pieces => (Array.isArray(pieces) ? pieces : []).filter(piece => piece?.reachable);

// The middle reachable piece. With an even count, the left of the two middle ones.
export function middlePiece(pieces) {
  const list = reached(pieces);
  return list.length ? list[Math.floor((list.length - 1) / 2)] : null;
}

// For the reachable pieces in place order: how many steps each is from the
// start piece. An unknown or unreachable start falls back to the middle.
export function rippleOrder(pieces, startArtworkId) {
  const list = reached(pieces);
  if (!list.length) return [];
  let start = list.findIndex(piece => piece.artworkId === startArtworkId);
  if (start < 0) start = Math.floor((list.length - 1) / 2);
  return list.map((piece, index) => ({ artworkId: piece.artworkId, steps: Math.abs(index - start) }));
}

// The wait before each piece, in milliseconds: steps times the step.
export function rippleDelays(order, stepMs = RIPPLE_STEP_MS) {
  const step = clampStepMs(stepMs);
  return (Array.isArray(order) ? order : []).map(entry => ({ ...entry, delayMs: entry.steps * step }));
}

const defaultWait = ms => new Promise(resolve => setTimeout(resolve, ms));
// A wait that ends early when the panel was closed.
const waitOrStop = (wait, ms, signal) => {
  if (!signal) return wait(ms);
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const stop = () => resolve();
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(wait(ms)).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
};
const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// Run one task per piece, ring by ring. The start piece goes first; each ring
// waits until its delay, then all pieces of the ring go together. Pieces that
// are not reachable run at once so the task can answer "not found"; the tasks
// for those make no request. A task that throws becomes a failed result.
// When the signal stops the run (the panel was closed), rings that have not
// started yet are never written to and answer 'skipped'; a ring that already
// started finishes, so a glow still puts its brightness back.
// Answers { results, spreadMs } with one result per piece, in the pieces' order.
function rippleRun(pieces, task, { reservation, ...options }) {
  return withPlaceDispatch(reservation, () => playRings(pieces, task, options));
}

async function playRings(pieces, task, { startArtworkId, stepMs, signal = null, wait = defaultWait, now = defaultNow }) {
  const list = Array.isArray(pieces) ? pieces : [];
  const delays = rippleDelays(rippleOrder(list, startArtworkId), stepMs);
  const delayOf = new Map(delays.map(entry => [entry.artworkId, entry.delayMs]));
  const started = [];
  const guarded = async (piece, counted = true) => {
    if (counted) started.push(now());
    try {
      return await task(piece);
    } catch (error) {
      return { artworkId: piece.artworkId, name: piece.name, status: 'failed', reason: error?.reason || 'failed' };
    }
  };
  const running = new Map();
  for (const piece of list) {
    if (!piece.reachable) running.set(piece.artworkId, guarded(piece, false));
  }
  const rings = [...new Set(delays.map(entry => entry.delayMs))].sort((a, b) => a - b);
  let waited = 0;
  for (const delayMs of rings) {
    if (delayMs > waited) { await waitOrStop(wait, delayMs - waited, signal); waited = delayMs; }
    if (signal?.aborted) break;
    for (const piece of list) {
      if (piece.reachable && delayOf.get(piece.artworkId) === delayMs) running.set(piece.artworkId, guarded(piece));
    }
  }
  const results = await Promise.all(list.map(piece => running.get(piece.artworkId)
    || { artworkId: piece.artworkId, name: piece.name, status: 'skipped', actions: [] }));
  const spreadMs = started.length > 1 ? Math.max(...started) - Math.min(...started) : 0;
  return { results, spreadMs };
}

// Send one instruction as a ripple. Same answer as sendToAll:
//   { results, spreadMs } with { artworkId, name, status: 'changed' | 'skipped' | 'failed' | 'not-found', reason? }
// actionFor(piece) answers the action for that piece, or null to skip it.
// One card that fails does not stop the others. A piece that was not found
// gets no request.
export async function sendRipple(pieces, actionFor, { startArtworkId, stepMs, signal, send = sendToOne, wait, now, ...options } = {}) {
  return rippleRun(pieces, async piece => {
    const base = { artworkId: piece.artworkId, name: piece.name };
    if (!piece.reachable) return { ...base, status: 'not-found' };
    const action = actionFor(piece);
    if (!action) return { ...base, status: 'skipped' };
    const result = await send(piece, action, options);
    return { ...base, status: result?.status || 'failed', ...(result?.reason ? { reason: result.reason } : {}) };
  }, { startArtworkId, stepMs, signal, wait, now, reservation: options.reservation });
}

// Recall a mood as a ripple. Each piece gets its own writes from sceneActions
// (via recallScene, one piece at a time), in order, when its ring comes.
// Answers { results, spreadMs } where results are recallScene's results, one
// per piece the mood names, in the mood's order.
export async function recallRipple(scene, pieces, { startArtworkId, stepMs, signal, wait, now, ...options } = {}) {
  const entries = Array.isArray(scene?.pieces) ? scene.pieces : [];
  const named = (Array.isArray(pieces) ? pieces : [])
    .filter(piece => entries.some(entry => entry.artworkId === piece.artworkId))
    .map(piece => options.reservation?.failures.has(piece.artworkId) ? { ...piece, reachable: false } : piece);
  const { results, spreadMs } = await rippleRun(named, async piece => {
    const refusal = options.reservation?.failures.get(piece.artworkId);
    if (refusal) return { artworkId: piece.artworkId, name: piece.name, actions: [], ...refusal };
    const mine = entries.filter(entry => entry.artworkId === piece.artworkId);
    const [result] = await recallScene({ ...scene, pieces: mine }, [piece], options);
    return result || { artworkId: piece.artworkId, name: piece.name, status: 'skipped', actions: [] };
  }, { startArtworkId, stepMs, signal, wait, now, reservation: options.reservation });
  const byId = new Map(results.map(result => [result.artworkId, result]));
  return { results: entries.map(entry => byId.get(entry.artworkId)).filter(Boolean), spreadMs };
}

// A glow: each piece, in ripple order, dips to a share of its own brightness
// and returns to exactly the value it had, a moment later. It never sets a
// value above the one the piece had, and it always tries to put the old value
// back, also when the dip failed. A piece with no known brightness, or one too
// dim to dip, is left alone.
// refresh(piece), when given, reads the piece again just before its dip, so the
// value put back is the one the piece has now, not the one the panel last saw
// (the dial or another phone may have changed it). A piece that does not answer
// that read is not written to.
export async function sendGlow(pieces, { startArtworkId, stepMs, signal, holdMs = GLOW_HOLD_MS, refresh = null, send = sendToOne, wait = defaultWait, now, ...options } = {}) {
  return rippleRun(pieces, async seen => {
    const base = { artworkId: seen.artworkId, name: seen.name };
    if (!seen.reachable) return { ...base, status: 'not-found' };
    let piece = seen;
    if (refresh) {
      try { piece = await refresh(seen); } catch { piece = null; }
      if (!piece?.reachable) return { ...base, status: 'failed', reason: 'not-found' };
    }
    const before = piece.brightness;
    if (typeof before !== 'number' || !Number.isFinite(before) || before < GLOW_MIN_BRIGHTNESS) return { ...base, status: 'skipped' };
    // Parts set to different brightnesses could not all be put back with one write.
    if (piece.mixedBrightness) return { ...base, status: 'skipped' };
    // A write is clamped to the card's ceiling, so a value above it could not be put back exactly.
    if (typeof piece.ceiling === 'number' && before > piece.ceiling) return { ...base, status: 'skipped' };
    let dipped;
    try {
      dipped = await send(piece, { kind: 'brightness', value: Math.min(before, before * GLOW_DIP_FACTOR) }, options);
    } catch (error) {
      dipped = { status: 'failed', reason: error?.reason || 'failed' };
    }
    let restored;
    try {
      await wait(holdMs);
    } finally {
      try {
        restored = await send(piece, { kind: 'brightness', value: before }, options);
      } catch (error) {
        restored = { status: 'failed', reason: error?.reason || 'failed' };
      }
    }
    const ok = dipped?.status === 'changed' && restored?.status === 'changed';
    return { ...base, status: ok ? 'changed' : 'failed', ...(ok ? {} : { reason: (dipped?.status !== 'changed' ? dipped?.reason : restored?.reason) || 'failed' }) };
  }, { startArtworkId, stepMs, signal, wait, now, reservation: options.reservation });
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// One plain sentence after a glow, for example "The glow went through 3 of 3 pieces."
export function glowSentence(results) {
  const total = results.length;
  const done = results.filter(result => result.status === 'changed').length;
  const parts = [`The glow went through ${done} of ${total} ${total === 1 ? 'piece' : 'pieces'}.`];
  const missing = results.filter(result => result.status === 'not-found').map(result => result.name);
  if (missing.length) parts.push(`${joinNames(missing)} ${missing.length === 1 ? 'was' : 'were'} not found on this network.`);
  const failed = results.filter(result => result.status === 'failed').map(result => result.name);
  if (failed.length) parts.push(`${joinNames(failed)} did not answer.`);
  const left = results.filter(result => result.status === 'skipped').map(result => result.name);
  if (left.length) parts.push(`${joinNames(left)} ${left.length === 1 ? 'was' : 'were'} left as ${left.length === 1 ? 'it is' : 'they are'}.`);
  return parts.join(' ');
}
