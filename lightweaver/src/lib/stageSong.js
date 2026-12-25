// Stage, "a whole song becomes a plan". The song is cut into parts (quiet,
// build, peak, rest) from how loud it is over time, and each kind of part gets
// one look. The browser decodes the file; this only sees plain numbers.
//
// Parts are never shorter than a few seconds, so a change of look is never a
// flash. Pure: numbers and arrays in, plain data out.

export const SONG_PART_NAMES = Object.freeze({ quiet: 'Quiet', build: 'Build', peak: 'Peak', rest: 'Rest' });

const SMOOTH_S = 4;
const PEAK_ABOVE = 0.7; // of the smoothed range
const LOW_BELOW = 0.35;
const RISING_PER_S = 0.03; // a climb this steep is a build, even from low down
const FLAT_RANGE = 0.15; // a song that moves less than this is one level all through

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);
const mean = values => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

/** Loudness 0..1, one value per window. The song's 95th percentile reads as 1. */
export function songEnvelope(samples, sampleRate, { windowS = 0.5 } = {}) {
  const size = Math.max(1, Math.round(sampleRate * windowS));
  if (!samples?.length || !(sampleRate > 0)) return [];
  const rms = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    if (end - start < size / 2 && rms.length) break; // a scrap at the end says nothing
    let sum = 0;
    for (let i = start; i < end; i += 1) { const v = Number(samples[i]) || 0; sum += v * v; }
    rms.push(Math.sqrt(sum / (end - start)));
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const top = sorted[Math.floor((sorted.length - 1) * 0.95)] || sorted[sorted.length - 1] || 0;
  return rms.map(value => (top > 0 ? clamp01(value / top) : 0));
}

function smooth(values, radius) {
  return values.map((_, i) => mean(values.slice(Math.max(0, i - radius), i + radius + 1)));
}

// Neighbours of one kind become one part.
function mergeSame(parts) {
  const out = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last && last.kind === part.kind) last.to = part.to;
    else out.push({ ...part });
  }
  return out;
}

// The shortest part that is too short joins its longer neighbour, until none is left.
function absorbShort(parts, minWindows) {
  let out = mergeSame(parts);
  while (out.length > 1) {
    let at = -1;
    out.forEach((part, i) => {
      const length = part.to - part.from;
      if (length < minWindows && (at < 0 || length < out[at].to - out[at].from)) at = i;
    });
    if (at < 0) break;
    const before = out[at - 1];
    const after = out[at + 1];
    const host = !after || (before && before.to - before.from >= after.to - after.from) ? before : after;
    out[at] = { ...out[at], kind: host.kind };
    out = mergeSame(out);
  }
  return out;
}

/** { durationS, parts: [{ kind, startS, endS, level }] }, covering the whole song in order. */
export function planSong(envelope, { windowS = 0.5, minPartS = 8 } = {}) {
  const values = Array.from(envelope || [], value => clamp01(Number(value)));
  const count = values.length;
  const durationS = count * windowS;
  if (!count) return { durationS: 0, parts: [] };
  const radius = Math.max(1, Math.round(SMOOTH_S / 2 / windowS));
  const level = smooth(values, radius);
  let low = Infinity;
  let high = -Infinity;
  for (const value of level) { low = Math.min(low, value); high = Math.max(high, value); }
  const range = high - low;

  let seenPeak = false;
  const labels = level.map((value, i) => {
    if (range < FLAT_RANGE) return 'build';
    const rel = (value - low) / range;
    if (rel > PEAK_ABOVE) { seenPeak = true; return 'peak'; }
    const from = Math.max(0, i - radius);
    const to = Math.min(count - 1, i + radius);
    const slope = to > from ? (level[to] - level[from]) / range / ((to - from) * windowS) : 0;
    if (slope > RISING_PER_S) return 'build';
    if (rel < LOW_BELOW) return seenPeak ? 'rest' : 'quiet';
    return 'build';
  });

  let parts = absorbShort(labels.map((kind, i) => ({ kind, from: i, to: i + 1 })), minPartS / windowS);
  // A peak too short to keep is no peak, so nothing can "rest" after it.
  let peaked = false;
  parts = mergeSame(parts.map(part => {
    if (part.kind === 'peak') peaked = true;
    return part.kind === 'rest' && !peaked ? { ...part, kind: 'quiet' } : part;
  }));

  return {
    durationS,
    parts: parts.map(({ kind, from, to }) => ({
      kind, startS: from * windowS, endS: to * windowS, level: clamp01(mean(level.slice(from, to))),
    })),
  };
}

/** The part playing at `timeS`: the first before the start, the last past the end. */
export function partAt(plan, timeS) {
  const parts = plan?.parts;
  if (!parts?.length) return null;
  const time = Number(timeS) || 0;
  return parts.find(part => time < part.endS) || parts[parts.length - 1];
}

// Which look (by its place in the list) each kind takes, by how many there are.
const KIND_LOOK = [
  { quiet: 0, build: 0, peak: 0, rest: 0 },
  { quiet: 0, build: 1, peak: 1, rest: 0 },
  { quiet: 0, build: 1, peak: 2, rest: 0 },
  { quiet: 0, build: 1, peak: 2, rest: 3 },
];

/** { partIndex: lookId }. Every part of one kind gets the same look. */
export function assignLooks(plan, lookIds) {
  const ids = Array.isArray(lookIds) ? lookIds : [];
  if (!ids.length) return {};
  const table = KIND_LOOK[Math.min(ids.length, KIND_LOOK.length) - 1];
  return Object.fromEntries((plan?.parts || []).map((part, i) => [i, ids[table[part.kind]]]));
}
