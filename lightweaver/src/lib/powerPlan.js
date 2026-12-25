// Where to feed power into a piece, worked out from its wiring. Advice only
// (Adrian, 2026-12-02): nothing here blocks a save, dims a light or reaches the
// card. Every assumption is returned in words, so the sheet can print them.
//
// The model. A strip's own copper drops voltage along its length. For lights
// spread evenly, the drop at distance L from a feed is I x R x L squared / 2,
// with I the amps each meter draws and R the copper, plus and minus together.
// Solving for the drop that still looks right gives the reach of one feed. R of
// 0.2 ohm a meter reproduces the published reach of 5 V strip (60 lights a
// meter, all white: 1 to 1.5 m from one end). A piece fed at two points shares
// the lights between them, so the gap may be twice the reach.
import { DEFAULT_CONTROLLER_POWER } from './controllerProfiles.js';
import { normalizeCardLedType } from './cardHardwareContract.js';
import { readPowerSupplySettings } from './powerSupplySettings.js';
import { formatAmps, recommendPowerRange, TYPICAL_FULL_WHITE_SHARE } from './powerRecommendation.js';
import { isTwin, physicalStrips } from './stripTwins.js';

export const STRIP_OHMS_PER_METER = 0.2;
export const DROP_SHARE = 0.1; // of the supply's voltage, at the light furthest from a feed
export const FEED_EDGE_AMPS = 4; // what one solder joint should push one way along a strip
export const FEED_WIRE_METERS = 2; // length of a feed wire the sizes are worked out for
const FEED_WIRE_DROP = 0.05;
const COPPER = 0.0175; // ohm mm2 per meter
const WIRES = [0.5, 0.75, 1, 1.5, 2.5, 4, 6];
const FUSES = [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30];
// The fuse protects the wire, so each wire has a largest fuse.
const FUSE_MAX = { 0.5: 5, 0.75: 7.5, 1: 10, 1.5: 15, 2.5: 20, 4: 25, 6: 30 };
const FALLBACK_DENSITY = 60;

export const CHIPSET_POWER = Object.freeze({
  WS2815: { volts: 12, milliamps: 12 },
  WS2812B: { volts: 5, milliamps: 50 },
});

// The draw of one light at full white. The app-wide default (12 mA) is a 12 V
// figure and far too low for 5 V strip, so it counts as "not set" there.
function lightDraw(controller, chipset) {
  const set = readPowerSupplySettings(controller).milliampsPerPixel;
  return chipset === 'WS2812B' && set === DEFAULT_CONTROLLER_POWER.milliampsPerPixel ? CHIPSET_POWER.WS2812B.milliamps : set;
}

// How far, in lights, one feed carries one way.
export function feedReach({ volts, milliamps, density, share = 1 }) {
  const amps = milliamps / 1000 * share;
  const meters = Math.sqrt((2 * volts * DROP_SHARE) / (amps * density * STRIP_OHMS_PER_METER));
  return Math.max(1, Math.floor(Math.min(meters * density, FEED_EDGE_AMPS / amps)));
}

// Adds feeds until no light is further than `reach` from one. Positions are
// boundaries between lights: 0 is before the first light, `total` after the
// last. A feed goes on a joint between strips where one is near enough, since
// there is already something to solder to.
export function placeFeeds({ total, joints = [], reach, start = [0] }) {
  const feeds = [...new Set(start)].sort((a, b) => a - b);
  for (let index = 0; index < feeds.length; index++) {
    const from = feeds[index];
    const next = feeds[index + 1];
    if (next === undefined ? total - from <= reach : next - from <= 2 * reach) continue;
    const far = from + 2 * reach;
    if (next === undefined && total <= far) { feeds.push(total); break; }
    const joint = joints.filter(at => at > from + reach / 2 && at <= far && (next === undefined || at < next)).at(-1);
    feeds.splice(index + 1, 0, joint ?? (next !== undefined && next <= far + 2 * reach ? Math.round((from + next) / 2) : far));
  }
  return feeds;
}

// Lights each feed carries: half of every gap beside it, all of an open end.
function feedLoads(feeds, total) {
  return feeds.map((at, index) => {
    const before = index === 0 ? at : (at - feeds[index - 1]) / 2;
    const after = index === feeds.length - 1 ? total - at : (feeds[index + 1] - at) / 2;
    return before + after;
  });
}

export function feedWire({ amps, volts }) {
  const fuse = FUSES.find(size => size >= amps * 1.25) ?? FUSES.at(-1);
  const need = (2 * COPPER * FEED_WIRE_METERS * amps) / (volts * FEED_WIRE_DROP);
  const wire = WIRES.find(size => size >= need && FUSE_MAX[size] >= fuse) ?? WIRES.at(-1);
  return { fuse, wire };
}

function chainsOf(compiled, strips) {
  const names = new Map(strips.map(strip => [strip.id, strip.name || strip.id]));
  const chains = [];
  (compiled?.ok ? compiled.outputs || [] : []).forEach((output, index) => {
    const parts = [];
    for (const run of compiled.runs || []) {
      if (run.outputId !== output.id || !(run.count > 0) || run.type === 'cable') continue;
      const points = compiled.pixels.slice(run.start, run.start + run.count).map(({ x, y, inactive }) => ({ x, y, inactive }));
      // Wire order, as the wires in Wiring are drawn (lib/wireJumper.js).
      if (run.physicalDirection === 'source-reverse') points.reverse();
      parts.push({ stripId: run.source?.stripId ?? null, name: names.get(run.source?.stripId) || 'Unused lights', count: run.count, points });
    }
    if (parts.length) chains.push({ id: output.id, output: index + 1, pin: output.pin, parts });
  });
  // A twin has no data line of its own, but its lights draw real current.
  for (const strip of strips.filter(isTwin)) {
    const source = chains.find(chain => chain.parts.some(part => part.stripId === strip.twinOf));
    const points = (strip.pixels || []).map(point => ({ x: Number(point.x || 0) + Number(strip.offsetX || strip.x || 0), y: Number(point.y || 0) + Number(strip.offsetY || strip.y || 0) }));
    if (!source || !points.length) continue;
    chains.push({ id: `twin-${strip.id}`, output: source.output, pin: source.pin, twinOf: names.get(strip.twinOf), parts: [{ stripId: strip.id, name: strip.name || strip.id, count: points.length, points }] });
  }
  return chains;
}

const plain = value => String(Math.round(value * 100) / 100);

// "Start of Halo", "After light 120 on Halo", "End of Halo".
function feedWords(parts, at) {
  let start = 0;
  for (const [index, part] of parts.entries()) {
    const end = start + part.count;
    if (at === start) return index === 0 ? `Start of ${part.name}` : `Between ${parts[index - 1].name} and ${part.name}`;
    if (at < end) return `${part.name}, after light ${at - start}`;
    start = end;
  }
  return `End of ${parts.at(-1).name}`;
}

function feedPoint(points, at, joint) {
  const shown = points.filter(point => !point.inactive);
  if (!shown.length) return null;
  const after = points[Math.min(at, points.length - 1)];
  const before = points[Math.max(0, at - 1)];
  const [a, b] = [before, after].map(point => (point.inactive ? shown[0] : point));
  // Between two strips the solder goes on the start of the next one.
  if (at === 0 || at >= points.length || joint) return at >= points.length ? { x: a.x, y: a.y } : { x: b.x, y: b.y };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * The plan: { chains, feeds, supply, assumptions, ... }, or null with no lights.
 * `densityOf(stripId)` gives the lights a meter of a strip's reel.
 */
export function buildPowerPlan({ strips = [], compiledWiring = null, controller = null, densityOf = null } = {}) {
  const chipset = normalizeCardLedType(controller?.led?.type, 'WS2815');
  const { volts } = CHIPSET_POWER[chipset] || CHIPSET_POWER.WS2815;
  const milliamps = lightDraw(controller, chipset);
  const usedDensities = new Set();
  const feeds = [];
  const chains = chainsOf(compiledWiring, strips).map(chain => {
    // The densest strip on the wire has the shortest reach, so it sets it for all.
    const densities = chain.parts.map(part => {
      const value = Number(densityOf?.(part.stripId));
      return Number.isFinite(value) && value > 0 ? value : FALLBACK_DENSITY;
    });
    densities.forEach(value => usedDensities.add(value));
    const total = chain.parts.reduce((sum, part) => sum + part.count, 0);
    const points = chain.parts.flatMap(part => part.points);
    const joints = [];
    chain.parts.reduce((sum, part) => { if (sum) joints.push(sum); return sum + part.count; }, 0);
    // The most lights within reach, whichever strip they are on.
    const reachAt = share => Math.min(...densities.map(density => feedReach({ volts, milliamps, density, share })));
    const everyday = placeFeeds({ total, joints, reach: reachAt(TYPICAL_FULL_WHITE_SHARE) });
    const all = placeFeeds({ total, joints, reach: reachAt(1), start: everyday });
    const everydayLoad = new Map(feedLoads(everyday, total).map((load, index) => [everyday[index], load]));
    const fullLoad = feedLoads(all, total);
    all.forEach((at, index) => {
      const needed = everydayLoad.has(at);
      // A feed people fit without the extra ones carries more, so size for that.
      const amps = Math.max(fullLoad[index], needed ? everydayLoad.get(at) * TYPICAL_FULL_WHITE_SHARE : 0) * milliamps / 1000;
      feeds.push({ number: 0, chainId: chain.id, output: chain.output, at, needed, amps, ...feedWire({ amps, volts }), words: feedWords(chain.parts, at), point: feedPoint(points, at, joints.includes(at)) });
    });
    return { ...chain, total };
  });
  if (!chains.length) return null;
  // Solid circles first in number, so "fit 1 to 3" is a whole instruction.
  feeds.sort((a, b) => Number(b.needed) - Number(a.needed));
  feeds.forEach((feed, index) => { feed.number = index + 1; });
  const total = chains.reduce((sum, chain) => sum + chain.total, 0);
  const range = recommendPowerRange({ ledCount: total, milliampsPerPixel: milliamps });
  const densities = [...usedDensities].sort((a, b) => a - b);
  return {
    chains, feeds, total, chipset, volts, milliamps, range,
    ledsWired: physicalStrips(strips).reduce((sum, strip) => sum + (strip.pixels?.length || 0), 0),
    assumptions: [
      `${chipset} strip on a ${volts} volt supply.`,
      `${plain(milliamps)} mA for one light at full white. Most looks use about ${Math.round(TYPICAL_FULL_WHITE_SHARE * 100)}% of that.`,
      `Strip with ${densities.map(plain).join(' and ')} lights a meter.`,
      `The furthest light may lose up to ${Math.round(DROP_SHARE * 100)}% of the voltage, with ${STRIP_OHMS_PER_METER} ohm of copper in each meter of strip. Cheap strip has less copper and needs more feeds.`,
      `Feed wires up to ${FEED_WIRE_METERS} m long, and short wires between strips.`,
    ],
  };
}

export { formatAmps };
