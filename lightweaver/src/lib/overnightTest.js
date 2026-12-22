// The overnight test of a piece: pull the plug, plug it back in, leave it on.
// It proves two things at once: the piece comes back by itself, and it stays on.
// Everything is read from the card's own /api/status, before and after. The
// card is never asked by anyone but a person's open Studio, and nothing is
// written to it. Pure functions; the result is kept as one small flat record.
import { parseCardCrashReport } from './cardCrashReport.js';

export const OVERNIGHT_MS = 8 * 60 * 60 * 1000;
// esp_reset_reason(): 1 is a real power-on, the only one that proves the plug was pulled.
const RESET_POWER_ON = 1;
const HOUR = 60 * 60 * 1000;

const count = value => (Number.isFinite(value) && value >= 0 ? value : null);

// What the test needs from a status answer, or null when the card is too old
// to say, or is not the piece's card.
export function overnightFacts(status, cardId) {
  const uptimeMs = count(status?.uptimeMs);
  const bootId = typeof status?.bootId === 'string' ? status.bootId.slice(0, 80) : '';
  if (!bootId || uptimeMs === null || !Number.isInteger(status?.resetReason)) return null;
  if (String(status.cardId || '').toLowerCase() !== String(cardId || '').toLowerCase()) return null;
  const report = parseCardCrashReport(status);
  return {
    cardId: String(cardId).toLowerCase(),
    bootId,
    uptimeMs,
    resetReason: status.resetReason,
    crashes: report.crash?.sequence ?? 0,
    crashReason: report.crash?.reason ?? '',
  };
}

export function startOvernight(facts, now = Date.now()) {
  return { phase: 'waiting', cardId: facts.cardId, bootId: facts.bootId, crashes: facts.crashes, askedAt: now };
}

function causeOf(record, facts) {
  if (facts.crashes > (record.crashes || 0) && facts.crashReason) return facts.crashReason;
  return facts.resetReason === RESET_POWER_ON ? 'power' : 'restart';
}

// The record after one more look at the card. The same object comes back when
// nothing changed, so a caller saves only when there is something new.
export function advanceOvernight(record, facts, now = Date.now()) {
  if (!record || !facts || record.cardId !== facts.cardId) return record;
  if (record.phase === 'waiting') {
    if (facts.bootId === record.bootId) return record;
    // It restarted without losing power (a save does that). The plug is still to be pulled.
    if (facts.resetReason !== RESET_POWER_ON) {
      return { ...record, bootId: facts.bootId, crashes: facts.crashes, notUnplugged: true };
    }
    return { phase: 'running', cardId: record.cardId, bootId: facts.bootId, crashes: facts.crashes, startedAt: Math.round(now - facts.uptimeMs) };
  }
  if (record.phase !== 'running') return record;
  if (facts.bootId === record.bootId) {
    return facts.uptimeMs >= OVERNIGHT_MS ? { ...record, phase: 'passed', ranMs: Math.round(facts.uptimeMs) } : record;
  }
  return { ...record, phase: 'failed', restartedAt: Math.round(now - facts.uptimeMs), cause: causeOf(record, facts) };
}

export function ranFor(ms) {
  const minutes = Math.max(0, Math.floor((Number(ms) || 0) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

const CAUSES = {
  brownout: ['because the power dipped', 'Try a stronger supply or a thicker cable, then run it again tonight.'],
  power: ['because it lost power', 'Check the plug and the socket, then run it again tonight.'],
  restart: ['because it was restarted, for example by a save', 'Leave it alone overnight, then look again.'],
};
const CRASHED = ['because its software stopped', 'Open Card Home for the crash details, then run it again tonight.'];

// { title, detail } for the row. clock(ms) writes a time the way the browser does.
export function overnightWords(record, now = Date.now(), clock = defaultClock) {
  if (!record?.phase) {
    return { title: 'Pull the plug, then leave it on overnight', detail: 'About a minute of your time. Studio reads the result tomorrow.' };
  }
  if (record.phase === 'waiting') {
    return {
      title: 'Pull the plug. Count to ten. Plug it back in.',
      detail: record.notUnplugged
        ? 'The card restarted, but it did not lose power. Pull the plug at the wall.'
        : 'Studio notices by itself when the card comes back.',
    };
  }
  if (record.phase === 'running') {
    const ready = record.startedAt + OVERNIGHT_MS;
    return {
      title: 'It came back by itself. Leave it on.',
      detail: now >= ready
        ? 'It has had its night. Look at the card for the result.'
        : `You can close Studio. The result is ready after ${clock(ready)}.`,
    };
  }
  if (record.phase === 'passed') {
    return { title: `On for ${ranFor(record.ranMs)} without a restart`, detail: 'It came back by itself after the plug was pulled.' };
  }
  const [why, advice] = CAUSES[record.cause] || CRASHED;
  return { title: `It restarted at ${clock(record.restartedAt)} ${why}`, detail: advice };
}

function defaultClock(ms) {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return Math.abs(ms - Date.now()) > 20 * HOUR ? `${time} on ${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}` : time;
}
