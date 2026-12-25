// Stage, "music by instrument". Each part of the sound has its own place on the
// piece: drums travel out from the centre, bass lights the inner rings, a melody
// note lights one of eight parts, and the highs are sparks on the rim.
//
// Pure: levels and times in, colours out. `render` adds light ([r, g, b] 0..255
// per place, places from stagePlaces()). The safety rule every input keeps
// holds for every light here: it never rises more than three times a second.

import { MAX_FLASHES_PER_SECOND, createLevelFollower } from './lightInputs.js';

export const MUSIC_QUIET_MS = 1500;
const MIN_GAP_MS = 1000 / MAX_FLASHES_PER_SECOND + 1;
const RING_MS = 800;
const RING_REACH = 0.45;
const RING_WIDTH = 0.09;
const SECTORS = 8;
const NOTE_FADE_S = 0.25; // time constant: gone to the eye in about 0.7 s
const SPARK_MS = 250;
const SPARKS_PER_S = 24; // at full highs
const RISE_STEP = 4; // of 255: less than this is noise, not a flash
const QUIET = 0.04;

export const WARM_PALETTE = Object.freeze([[255, 176, 72], [255, 116, 84], [255, 120, 150]]);

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);
const luma = rgb => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
const top = rgb => Math.max(rgb[0], rgb[1], rgb[2]);

// A small seeded hash, so the sparks are scattered and still the same every run.
function hash(n) {
  let x = (n + 0x6d2b79f5) | 0;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return (x ^ (x >>> 14)) >>> 0;
}

/** Which of the eight parts a place is in; part 0 sits at the top of the piece. */
export function sectorOf(place) {
  const turn = Math.PI * 2;
  const angle = (((place.a + Math.PI / 2 + Math.PI / SECTORS) % turn) + turn) % turn;
  return Math.floor(angle / (turn / SECTORS)) % SECTORS;
}

export const sectorOfNote = note => Math.round((note * SECTORS) / 12) % SECTORS;

// A colour from around the palette, 0..1 once round.
function around(palette, turn) {
  const at = (((turn % 1) + 1) % 1) * palette.length;
  const i = Math.floor(at) % palette.length;
  const next = palette[(i + 1) % palette.length];
  const k = at - Math.floor(at);
  return palette[i].map((value, c) => value + (next[c] - value) * k);
}

export function createStageMusic({ strength = 0.7 } = {}) {
  let power = clamp01(strength);
  let now = null; // the last feed
  let heard = Number.NEGATIVE_INFINITY;
  let kicks = [];
  let lastKick = Number.NEGATIVE_INFINITY;
  let previousKick = 0;
  const bass = createLevelFollower({ riseS: 0.08, fallS: 0.4 });
  const sectors = Array.from({ length: SECTORS }, () => ({ level: 0, note: null }));
  let sector = 0;
  let sectorAt = Number.NEGATIVE_INFINITY;
  let midAverage = 0;
  let highs = 0;
  // Sparks and the flash guard belong to the lights, so render keeps them.
  let sparks = new Map(); // light index -> when it began
  const sparked = new Map();
  let sparkOwed = 0;
  let sparkCount = 0;
  let renderedAt = null;
  let seen = []; // per light: { luma, rising, roseAt }

  function feed(nowMs, { bass: low = 0, mid = 0, hi = 0, kick = 0, note = null } = {}) {
    const dt = now === null ? 1 / 30 : Math.max(0, Math.min(0.5, (nowMs - now) / 1000));
    now = nowMs;
    const hit = clamp01(kick);
    if (hit >= 0.5 && hit - previousKick > 0.25 && nowMs - lastKick >= MIN_GAP_MS) {
      lastKick = nowMs;
      kicks.push({ at: nowMs, level: hit });
    }
    previousKick = hit;
    kicks = kicks.filter(ring => nowMs - ring.at < RING_MS);
    bass.step(clamp01(low), nowMs / 1000, dt);
    highs += (clamp01(hi) - highs) * (1 - Math.exp(-dt / 0.08));

    const middle = clamp01(mid);
    const named = Number.isInteger(note) && note >= 0 && note < 12 ? note : null;
    if (named !== null) sector = sectorOfNote(named);
    else if (middle > 0.12 && middle - midAverage > 0.08 && nowMs - sectorAt >= MIN_GAP_MS) {
      sector = (sector + 1) % SECTORS;
      sectorAt = nowMs;
    }
    midAverage += (middle - midAverage) * (1 - Math.exp(-dt / 0.3));
    const target = named !== null ? Math.max(0.6, middle) : middle > 0.08 ? middle : 0;
    sectors.forEach((part, i) => {
      if (i === sector && target > part.level) { part.level += (target - part.level) * (1 - Math.exp(-dt / 0.06)); part.note = named; }
      else if (i !== sector || target < part.level) part.level *= Math.exp(-dt / NOTE_FADE_S);
      if (part.level < 0.01) part.level = 0;
    });

    if (Math.max(clamp01(low), middle, clamp01(hi)) > QUIET || hit > 0.05 || named !== null) heard = nowMs;
  }

  function spawnSparks(places, nowMs) {
    const dt = renderedAt === null ? 1 / 30 : Math.max(0, Math.min(0.2, (nowMs - renderedAt) / 1000));
    for (const [index, at] of sparks) if (nowMs - at >= SPARK_MS) sparks.delete(index);
    if (highs <= 0.1) { sparkOwed = 0; return; }
    const rim = places.filter(place => place.r > 0.85);
    if (!rim.length) return;
    sparkOwed = Math.min(6, sparkOwed + highs * SPARKS_PER_S * dt);
    while (sparkOwed >= 1) {
      sparkOwed -= 1;
      sparkCount += 1;
      const place = rim[hash(sparkCount) % rim.length];
      if (nowMs - (sparked.get(place.index) ?? Number.NEGATIVE_INFINITY) < MIN_GAP_MS) continue;
      sparked.set(place.index, nowMs);
      sparks.set(place.index, nowMs);
    }
  }

  // However the parts add up, a light that rose a moment ago waits its turn.
  function guard(rgb, index, nowMs) {
    const last = seen[index] || (seen[index] = { luma: 0, rising: false, roseAt: Number.NEGATIVE_INFINITY });
    let level = top(rgb);
    if (level > last.luma + RISE_STEP) {
      if (!last.rising) {
        if (nowMs - last.roseAt < MIN_GAP_MS) {
          const k = level > 0 ? last.luma / level : 0;
          return rgb.map(value => Math.round(value * k));
        }
        last.rising = true;
        last.roseAt = nowMs;
      }
      last.luma = level;
    } else if (level < last.luma - RISE_STEP) {
      last.rising = false;
      last.luma = level;
    }
    return rgb;
  }

  function render(places, nowMs, palette = WARM_PALETTE) {
    if (!places?.length || power <= 0 || nowMs - heard > MUSIC_QUIET_MS) { seen = []; renderedAt = null; return null; }
    const colours = palette?.length ? palette : WARM_PALETTE;
    const lightest = colours.reduce((best, rgb) => (luma(rgb) > luma(best) ? rgb : best), colours[0]);
    spawnSparks(places, nowMs);
    renderedAt = nowMs;
    // Levels only move with what is heard: a feed that stops lets them fall.
    const stale = Math.exp(-Math.max(0, nowMs - now - 100) / 300);
    return places.map((place, i) => {
      const out = [0, 0, 0];
      const add = (rgb, level) => { out[0] += rgb[0] * level; out[1] += rgb[1] * level; out[2] += rgb[2] * level; };

      let drum = 0;
      for (const ring of kicks) {
        const age = (nowMs - ring.at) / RING_MS;
        if (age < 0 || age >= 1) continue;
        const off = (place.r - RING_REACH * age) / RING_WIDTH;
        drum = Math.max(drum, ring.level * Math.exp(-off * off) * (1 - age));
      }
      if (drum > 0.01) add(lightest, drum);

      if (place.r >= 0.15 && place.r <= RING_REACH && bass.value > 0.02) add(colours[0], bass.value * 0.75 * stale);

      if (place.r >= 0.4 && place.r <= 0.85) {
        const k = sectorOf(place);
        const part = sectors[k];
        if (part.level > 0) {
          const shape = 0.4 + 0.6 * Math.sin((Math.PI * (place.r - 0.4)) / 0.45);
          const colour = part.note === null ? colours[k % colours.length] : around(colours, part.note / 12);
          add(colour, part.level * shape * stale);
        }
      }

      const spark = sparks.get(place.index);
      if (spark !== undefined && place.r > 0.85) add(lightest, Math.max(0, 1 - (nowMs - spark) / SPARK_MS));

      // Whole numbers first, so the guard judges exactly what is shown.
      return guard(out.map(value => Math.max(0, Math.min(255, Math.round(value * power)))), i, nowMs);
    });
  }

  function levels() {
    if (now === null) return { drums: 0, bass: 0, melody: 0, highs: 0 };
    const drums = kicks.reduce((most, ring) => Math.max(most, ring.level * Math.max(0, 1 - (now - ring.at) / RING_MS)), 0);
    return {
      drums: clamp01(drums),
      bass: bass.value,
      melody: sectors.reduce((most, part) => Math.max(most, part.level), 0),
      highs: clamp01(highs),
    };
  }

  return { feed, render, levels, setStrength(value) { power = clamp01(value); } };
}
