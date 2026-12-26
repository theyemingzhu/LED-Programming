// One clock for a place: the app hands each piece a clock value so the same
// look shows the same phase on every piece, or arrives a little later the
// further a piece is from a chosen start piece (a ripple).
//
// What this is not: it holds no timer and runs nothing by itself. A person
// pressed something; this is one round of requests, sent in the same tick so
// the pieces are as close together as the network allows. The card never
// contacts the internet (docs/place-shared-clock.md).
//
// Only a piece whose card says capabilities.sharedClock is ever sent the field.
// An older card is left alone and named in the sentence.
import { MAX_CLOCK_MS, sendToOne } from './placeSession.js';

const wholeMs = value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(MAX_CLOCK_MS, Math.max(0, Math.round(number))) : 0;
};

const canTakeClock = piece => piece?.reachable === true && piece.sharedClock === true;

// The clock value for each piece that can take one, in the order given.
//   stepMs 0 (or no start piece): every piece gets baseMs, so they are in step.
//   stepMs > 0 and a start piece: a piece N places from the start (distance in
//   the order given, counting pieces that cannot take a clock) gets
//   baseMs - N * stepMs, never below 0. The same look reaches the farther
//   piece later by N steps.
// Answers [{ artworkId, name, clockMs }].
export function clockPlan(pieces, { startArtworkId = null, stepMs = 0, baseMs = 0 } = {}) {
  const list = Array.isArray(pieces) ? pieces : [];
  const base = wholeMs(baseMs);
  const step = wholeMs(stepMs);
  const startIndex = startArtworkId === null ? -1 : list.findIndex(piece => piece?.artworkId === startArtworkId);
  const plan = [];
  list.forEach((piece, index) => {
    if (!canTakeClock(piece)) return;
    const distance = startIndex < 0 || step === 0 ? 0 : Math.abs(index - startIndex);
    plan.push({ artworkId: piece.artworkId, name: piece.name, clockMs: wholeMs(base - distance * step) });
  });
  return plan;
}

// Send every clock value in one round. All sends start in the same tick.
// Answers { results, spreadMs, roundMs } with one result per piece, in order:
//   { artworkId, name, status: 'changed' | 'failed' | 'not-found' | 'needs-update', reason?, clockMs? }
// spreadMs is the time between the first and the last send starting; roundMs is
// the time until every answer is in.
export async function sendClock(pieces, plan, {
  send = sendToOne,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  ...options
} = {}) {
  const list = Array.isArray(pieces) ? pieces : [];
  const byId = new Map((Array.isArray(plan) ? plan : []).map(entry => [entry.artworkId, entry]));
  const startedAt = [];
  const began = now();
  const settled = await Promise.allSettled(list.map(async piece => {
    if (!piece.reachable) return { status: 'not-found' };
    const entry = byId.get(piece.artworkId);
    if (!canTakeClock(piece)) return { status: 'needs-update' };
    if (!entry) return { status: 'skipped' };
    startedAt.push(now());
    const result = await send(piece, { kind: 'clock', clockMs: entry.clockMs }, options);
    return { status: result?.status || 'failed', ...(result?.reason ? { reason: result.reason } : {}), clockMs: entry.clockMs };
  }));
  const results = settled.map((entry, index) => {
    const base = { artworkId: list[index].artworkId, name: list[index].name };
    if (entry.status === 'fulfilled') return { ...base, ...entry.value };
    return { ...base, status: 'failed', reason: entry.reason?.reason || 'failed' };
  });
  const spreadMs = startedAt.length > 1 ? Math.max(...startedAt) - Math.min(...startedAt) : 0;
  return { results, spreadMs, roundMs: now() - began };
}

const joinNames = names => (names.length <= 1
  ? (names[0] || '')
  : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// The pieces that did not take the clock, one short sentence per reason.
export function clockProblems(results) {
  const list = Array.isArray(results) ? results : [];
  const named = status => list.filter(result => result.status === status).map(result => result.name);
  const rest = [];
  const old = named('needs-update');
  if (old.length) rest.push(`${joinNames(old)} ${old.length === 1 ? 'needs' : 'need'} a card update first.`);
  const missing = named('not-found');
  if (missing.length) rest.push(`${joinNames(missing)} ${missing.length === 1 ? 'was' : 'were'} not found on this network.`);
  const failed = named('failed');
  if (failed.length) rest.push(`${joinNames(failed)} did not answer.`);
  return rest;
}

// One sentence after a send, for example "3 pieces are in step." or
// "In step on 2 of 3. Rings needs a card update first."
// { ripple: true } says "playing as a ripple" where it would say "in step".
export function clockSentence(results, total = Array.isArray(results) ? results.length : 0, { ripple = false } = {}) {
  const list = Array.isArray(results) ? results : [];
  const changed = list.filter(result => result.status === 'changed').length;
  const how = ripple ? 'playing as a ripple' : 'in step';
  const rest = clockProblems(list);
  if (changed === total && total > 0 && !rest.length) {
    return `${total} ${total === 1 ? 'piece is' : 'pieces are'} ${how}.`;
  }
  const lead = ripple ? `Ripple on ${changed} of ${total}.` : `In step on ${changed} of ${total}.`;
  return [lead, ...rest].join(' ');
}
