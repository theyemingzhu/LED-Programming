// The Join tool: two strips become one, the second following the first on the
// first one's wire. The inverse of a cut (lib/stripSplit.js). Pure helpers: the
// strip list, the wiring draft and the names; LayoutScreen's hooks apply them.
import { LED_COUNT_MAX } from './controlScale.js';
import { pathSegment } from './stripSplit.js';
import { isTwin, twinsOfStrip } from './stripTwins.js';

const runsOf = (wiring, stripId) => (wiring?.runs || []).filter(run => run.type === 'strip' && run.source?.stripId === stripId);

// A strip's LEDs in the order the data meets them.
export function wireOrderPixels(strip, wiring) {
  const pixels = strip?.pixels || [];
  return runsOf(wiring, strip?.id)[0]?.physicalDirection === 'source-reverse' ? [...pixels].reverse() : pixels;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Which end of the second strip the first one's last LED meets: the nearer one.
// A strip with a fixed direction keeps it.
export function joinMeets(first, second, wiring) {
  const from = wireOrderPixels(first, wiring).at(-1);
  const pixels = wireOrderPixels(second, wiring);
  if (!from || !pixels.length) return null;
  const fixed = runsOf(wiring, second.id)[0]?.directionPolicy === 'fixed';
  const turned = !fixed && distance(from, pixels.at(-1)) < distance(from, pixels[0]);
  return { from, to: turned ? pixels.at(-1) : pixels[0], turned };
}

// Why these two cannot be joined, in words for the owner, or ''.
export function joinProblem(strips, wiring, firstId, secondId) {
  const pair = [firstId, secondId].map(id => (strips || []).find(strip => strip.id === id));
  if (!pair[0] || !pair[1] || firstId === secondId) return 'Click two different strips to join them';
  for (const strip of pair) {
    const name = strip.name || 'This strip';
    if (isTwin(strip)) return `${name} is a twin. Make it a real strip first`;
    if (twinsOfStrip(strips, strip.id).length) return `${name} has a twin. Remove the twin first`;
    if (!strip.pixels?.length) return `${name} has no LEDs yet`;
    if (runsOf(wiring, strip.id).length !== 1) return `${name} is split across runs, so it cannot be joined`;
  }
  if (pair[0].pixels.length + pair[1].pixels.length > LED_COUNT_MAX) {
    return `A strip cannot have more than ${LED_COUNT_MAX.toLocaleString('en-US')} LEDs`;
  }
  return '';
}

// "Strip 2A" + "Strip 2B" is "Strip 2" again when that name is free. Any other
// pair keeps the first strip's name.
export function joinedName(firstName, secondName, takenNames = []) {
  const first = String(firstName || 'Strip');
  const cut = name => /^(.*\d) ?([A-Z])$/.exec(name) || /^(.*) ([A-Z])$/.exec(name) || /^(.*\d[A-Z]+)(\d+)$/.exec(name);
  const a = cut(first);
  const b = cut(String(secondName || ''));
  return a && b && a[1] === b[1] && !takenNames.includes(a[1]) ? a[1] : first;
}

// The same drawing traced from its other end. A path in several pieces (a strip
// joined before) keeps its gaps.
export function reversePathData(pathData, segment = pathSegment) {
  const traced = segment(pathData, 0, 1);
  if (!traced) return null;
  return traced.split(/(?=M)/).map(piece => piece.replace('M', '').split('L').map(point => point.trim()).filter(Boolean))
    .reverse().map(points => `M ${points.reverse().join(' L ')}`).join(' ');
}

// The joined strip: the first one's record with both drawings and both sets of
// LEDs, stored in wire order. LEDs keep their exact places.
export function makeJoinedStrip(first, second, wiring, { name, translate, measure, segment = pathSegment }) {
  const meets = joinMeets(first, second, wiring);
  if (!meets) return null;
  const part = (strip, turned) => {
    const wire = wireOrderPixels(strip, wiring);
    const backwards = runsOf(wiring, strip.id)[0]?.physicalDirection === 'source-reverse';
    // Drawing order and LED order differ when an odd number of these turn it round.
    const against = [Boolean(strip.reversed), backwards, turned].filter(Boolean).length % 2 === 1;
    const placed = translate(strip.pathData, strip.x || 0, strip.y || 0);
    return { pixels: turned ? [...wire].reverse() : wire, path: against ? reversePathData(placed, segment) : placed };
  };
  const a = part(first, false);
  const b = part(second, meets.turned);
  if (!a.path || !b.path) return null;
  const { pathPlaybackFlipped: _flip, kaleidoscope: _points, reflectionPointDraft: _draft, ...rest } = first;
  const pathData = `${a.path} ${b.path}`;
  const pixels = [...a.pixels, ...b.pixels];
  return {
    ...rest, name, pathData, svgLength: measure(pathData), pixels, pixelCount: pixels.length,
    x: 0, y: 0, reversed: false, closed: false, isClosed: undefined,
    // It no longer follows one piece of the artwork.
    sourceLayerId: null, sourcePathId: null, svgWiringLayerId: undefined,
    mergedFrom: [first, second].map(strip => ({ id: strip.id, name: strip.name, pixelCount: strip.pixelCount })),
  };
}

// The first strip's run carries every LED; the second one's leaves its output,
// and an output left with nothing on it goes. Mutates the wiring draft.
export function joinRuns(draft, firstId, secondId, count) {
  draft.locked = false;
  draft.verified = false;
  draft.runs.forEach(run => { run.verified = false; });
  const [run] = runsOf(draft, firstId);
  const [gone] = runsOf(draft, secondId);
  run.source = { ...run.source, from: 0, to: count - 1 };
  run.physicalDirection = 'source-forward';
  run.seamLed = null;
  draft.runs = draft.runs.filter(item => item !== gone);
  const left = draft.outputs.find(output => output.runIds.includes(gone.id));
  draft.outputs.forEach(output => { output.runIds = output.runIds.filter(id => id !== gone.id); });
  if (left && !left.runIds.length && draft.outputs.length > 1) draft.outputs = draft.outputs.filter(output => output !== left);
}
