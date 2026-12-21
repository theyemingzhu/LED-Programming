import { useMemo } from 'react';
import { useIsolatedLayoutFrame } from '../hooks/useIsolatedLayoutFrame.js';
import { lightLines, mixFrames, planSourcesKey, resolvedGroupingForSource, stripLayerMap } from '../../../lib/timelinePreview.js';

const sourceKey = source => (source ? JSON.stringify(source) : '');

// The picture at the playhead: up to two arrangements rendered by the same
// isolated renderer the canvas uses, then mixed (lib/timelinePreview.js).
// Returns the frame (a Map of strip id -> { leds }) or null until it exists.
export function useTimelineFrame({ plan, buildInputs, groupings, enabled, wiringOrder = null }) {
  const keyA = sourceKey(plan?.a);
  const keyB = sourceKey(plan?.b);
  const build = source => {
    if (!source) return null;
    const resolved = source.kind === 'comp' || source.kind === 'pattern' ? resolvedGroupingForSource(groupings, source) : null;
    return { inputs: buildInputs(resolved, { patternId: source.kind === 'pattern' ? source.patternId : undefined }), resolved };
  };
  const built = useMemo(() => (enabled && plan ? build(plan.b) : null), [enabled, keyB, buildInputs, groupings]); // eslint-disable-line react-hooks/exhaustive-deps
  const builtA = useMemo(() => (enabled && plan?.a ? build(plan.a) : null), [enabled, keyA, buildInputs, groupings]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = useIsolatedLayoutFrame(built?.inputs || null, plan?.tB ?? 0, plan?.tB ?? 0);
  const a = useIsolatedLayoutFrame(builtA?.inputs || null, plan?.tA ?? 0, plan?.tA ?? 0);
  const layerOfStrip = useMemo(() => (built?.resolved ? stripLayerMap(built.resolved) : new Map()), [built]);
  const lights = useMemo(() => (built?.resolved ? lightLines(built.resolved, wiringOrder) : null), [built, wiringOrder]);
  return useMemo(() => {
    if (!enabled || !plan || !built || !b.frame?.size) return null;
    return mixFrames(builtA ? a.frame : null, b.frame, plan, layerOfStrip, lights);
  }, [enabled, plan, built, builtA, a.frame, b.frame, layerOfStrip, lights]);
}

export { planSourcesKey };
