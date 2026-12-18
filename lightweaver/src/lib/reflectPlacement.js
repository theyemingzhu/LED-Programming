// Where a strip made from another strip lands: right after its source, on the
// source's output, in the source's layer. Reflect "New strip" and "Make it a
// strip of its own" (a twin turned real) both use these. Pure: the wiring
// helper edits a draft the way updateWiring hands one over.

// "Strip 2" -> "Strip 2 reflected", then "Strip 2 reflected 2" when taken.
export function uniqueReflectedName(sourceName, taken = []) {
  const base = `${String(sourceName || 'Strip').trim() || 'Strip'} reflected`;
  const used = new Set((taken || []).map(name => String(name)));
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

// Put a strip run for each pair directly after the last run of its source on
// the source's output. `pairs` is [{ sourceId, newId, pixelCount }]. A source with
// no run on any output sends the new run to the end of the first output.
export function placeRunsAfterSources(draft, pairs) {
  for (const { sourceId, newId, pixelCount } of pairs) {
    const sourceRuns = draft.runs.filter(run => run.type === 'strip' && run.source?.stripId === sourceId);
    const lead = sourceRuns[0];
    const run = {
      id: `run-${newId}`,
      type: 'strip',
      source: { stripId: newId, from: 0, to: Math.max(0, Number(pixelCount) - 1) },
      directionPolicy: lead?.directionPolicy || 'flexible',
      physicalDirection: lead?.physicalDirection || 'source-forward',
      seamLed: null,
      verified: false,
    };
    let suffix = 2;
    while (draft.runs.some(item => item.id === run.id)) run.id = `run-${newId}-${suffix++}`;
    draft.runs.push(run);
    let placed = false;
    for (const output of draft.outputs) {
      const at = Math.max(-1, ...sourceRuns.map(item => output.runIds.indexOf(item.id)));
      if (at >= 0) { output.runIds.splice(at + 1, 0, run.id); placed = true; break; }
    }
    if (!placed) (draft.outputs[0] || {}).runIds?.push(run.id);
  }
  return draft;
}

// Layer groups (the older members list): the new strip right after its source.
export function placeMembersAfterSources(groups, pairs) {
  return (groups || []).map(group => {
    let members = group.members || [];
    for (const { sourceId, newId } of pairs) {
      const at = members.findIndex(member => (member.stripId || member.pathId) === sourceId);
      if (at < 0) continue;
      const added = { ...members[at], stripId: newId, pathId: newId, layerId: newId };
      members = [...members.slice(0, at + 1), added, ...members.slice(at + 1)];
    }
    return members === group.members ? group : { ...group, members };
  });
}
