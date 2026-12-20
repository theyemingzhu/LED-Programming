// The jumper: a short cable from the end of one strip to the start of the next.
// Pure helpers over the compiled wiring (what the card will drive) and over a
// wiring draft (what an edit changes). The Wire tool drags a jumper; the wire
// bar and the faint wires on the artwork read the same rows.

// A strip is jumpered only when it is one run: a strip split across runs has no
// single "start" to land on.
function singleStripRuns(compiled) {
  const byStrip = new Map();
  for (const run of compiled?.runs || []) {
    if (run.type !== 'strip' || !(run.count > 0)) continue;
    const list = byStrip.get(run.source?.stripId) || [];
    list.push(run);
    byStrip.set(run.source?.stripId, list);
  }
  return new Set([...byStrip].filter(([, list]) => list.length === 1).map(([id]) => id));
}

// Compiled pixels list a run in drawing order; a reversed run is driven from its
// drawn end, so its wire LED 1 is the last drawn pixel.
function runEnds(compiled) {
  const drawnFirst = new Map();
  const drawnLast = new Map();
  for (const pixel of compiled?.pixels || []) {
    if (pixel.inactive || !pixel.runId) continue;
    if (!drawnFirst.has(pixel.runId)) drawnFirst.set(pixel.runId, pixel);
    drawnLast.set(pixel.runId, pixel);
  }
  const first = new Map();
  const last = new Map();
  for (const run of compiled?.runs || []) {
    const reversed = run.physicalDirection === 'source-reverse';
    first.set(run.id, (reversed ? drawnLast : drawnFirst).get(run.id));
    last.set(run.id, (reversed ? drawnFirst : drawnLast).get(run.id));
  }
  return { first, last };
}

// Both ends of every jumperable strip, in drawing coordinates. `which` is in the
// current wire order: 'first' is the strip's LED 1 now, 'last' its far end.
export function jumperEnds(compiled) {
  const ok = singleStripRuns(compiled);
  const { first, last } = runEnds(compiled);
  const ends = [];
  for (const run of compiled?.runs || []) {
    if (run.type !== 'strip' || !(run.count > 0) || !ok.has(run.source?.stripId)) continue;
    const a = first.get(run.id);
    const b = last.get(run.id);
    if (!a || !b) continue;
    ends.push({ runId: run.id, stripId: run.source.stripId, outputId: run.outputId, which: 'first', x: a.x, y: a.y });
    ends.push({ runId: run.id, stripId: run.source.stripId, outputId: run.outputId, which: 'last', x: b.x, y: b.y });
  }
  return ends;
}

// The nearest end within `radius` (drawing units), or null. `skipRunId` leaves a run out.
export function nearestJumperEnd(ends, point, radius, skipRunId = null) {
  let best = null;
  for (const end of ends) {
    if (end.runId === skipRunId) continue;
    const distance = Math.hypot(end.x - point.x, end.y - point.y);
    if (distance <= radius && (!best || distance < best.distance)) best = { ...end, distance };
  }
  return best;
}

// Make `targetRunId` follow `sourceRunId` on the source's output, with the end
// named by `targetEnd` ('first' or 'last' in the current wire order) as its LED 1.
// Mutates the draft; throws a plain sentence when it cannot.
export function connectJumper(draft, { sourceRunId, targetRunId, targetEnd }) {
  if (sourceRunId === targetRunId) throw new Error('A strip cannot be jumpered to itself.');
  const source = draft.runs.find(run => run.id === sourceRunId);
  const target = draft.runs.find(run => run.id === targetRunId);
  if (!source || !target || source.type !== 'strip' || target.type !== 'strip') throw new Error('Both ends must be strips.');
  const sourceOutput = draft.outputs.find(output => output.runIds.includes(sourceRunId));
  if (!sourceOutput) throw new Error('That strip is not on an output yet.');
  const flip = targetEnd === 'last';
  if (flip && target.directionPolicy === 'fixed') throw new Error('This strip has a fixed direction.');
  for (const output of draft.outputs) output.runIds = output.runIds.filter(id => id !== targetRunId);
  const at = sourceOutput.runIds.indexOf(sourceRunId);
  sourceOutput.runIds.splice(at + 1, 0, targetRunId);
  if (flip) target.physicalDirection = target.physicalDirection === 'source-reverse' ? 'source-forward' : 'source-reverse';
  // An output left with nothing on it goes, unless it is the only one.
  if (draft.outputs.length > 1) draft.outputs = draft.outputs.filter(output => output.runIds.length > 0);
}

// The jumpers on the artwork: from each strip's last LED to the next strip's LED 1 on the same output.
export function jumperLines(compiled) {
  const { first, last } = runEnds(compiled);
  const lines = [];
  for (const output of compiled?.outputs || []) {
    const runs = (compiled.runs || []).filter(run => run.outputId === output.id && run.type === 'strip' && run.count > 0);
    for (let index = 0; index + 1 < runs.length; index++) {
      const from = last.get(runs[index].id);
      const to = first.get(runs[index + 1].id);
      if (!from || !to) continue;
      lines.push({
        outputId: output.id, pin: output.pin, fromRunId: runs[index].id, toRunId: runs[index + 1].id,
        x1: from.x, y1: from.y, x2: to.x, y2: to.y, length: Math.hypot(to.x - from.x, to.y - from.y),
      });
    }
  }
  return lines;
}

// One row per output for the wire bar: strips in wire order with their LED counts.
export function wireBarRows(compiled, strips = []) {
  const names = new Map((strips || []).map(strip => [strip.id, strip.name || strip.id]));
  const lines = jumperLines(compiled);
  return (compiled?.outputs || []).map(output => {
    const runs = (compiled.runs || []).filter(run => run.outputId === output.id && run.type === 'strip' && run.count > 0);
    const segments = runs.map((run, index) => ({
      runId: run.id, stripId: run.source.stripId, name: names.get(run.source.stripId) || run.source.stripId, count: run.count,
      jumpAfter: lines.find(line => line.fromRunId === run.id && line.toRunId === runs[index + 1]?.id) || null,
    }));
    return { outputId: output.id, pin: output.pin, total: segments.reduce((sum, item) => sum + item.count, 0), segments };
  }).filter(row => row.segments.length > 0);
}
