import { useCallback, useMemo } from 'react';
import { useIsolatedLayoutFrame } from '../hooks/useIsolatedLayoutFrame.js';
import { lightLines, mixFrames, planSourcesKey, resolvedGroupingForSource, stripLayerMap } from '../../../lib/timelinePreview.js';

const sourceKey = source => (source ? JSON.stringify(source) : '');

// The picture at the playhead: up to two arrangements rendered by the same
// isolated renderer the canvas uses, then mixed (lib/timelinePreview.js).
// Keep the failed renderer with the picture so the canvas can retry it in place.
export function useTimelineFrame({ plan, buildInputs, groupings, enabled, wiringOrder = null, savedLooks = [] }) {
  const keyA = sourceKey(plan?.a);
  const keyB = sourceKey(plan?.b);
  const build = source => {
    if (!source) return null;
    const resolved = source.kind === 'comp' || source.kind === 'pattern' ? resolvedGroupingForSource(groupings, source) : null;
    const savedLook = source.kind === 'look' ? (savedLooks || []).find(look => look.id === source.lookId) || null : null;
    return { inputs: buildInputs(resolved, { patternId: source.kind === 'pattern' ? source.patternId : undefined, savedLook }), resolved };
  };
  const built = useMemo(() => (enabled && plan ? build(plan.b) : null), [enabled, keyB, buildInputs, groupings, savedLooks]); // eslint-disable-line react-hooks/exhaustive-deps
  const builtA = useMemo(() => (enabled && plan?.a ? build(plan.a) : null), [enabled, keyA, buildInputs, groupings, savedLooks]); // eslint-disable-line react-hooks/exhaustive-deps
  const b = useIsolatedLayoutFrame(built?.inputs || null, plan?.tB ?? 0, plan?.tB ?? 0);
  const a = useIsolatedLayoutFrame(builtA?.inputs || null, plan?.tA ?? 0, plan?.tA ?? 0);
  const layerOfStrip = useMemo(() => (built?.resolved ? stripLayerMap(built.resolved, wiringOrder) : new Map()), [built, wiringOrder]);
  const lights = useMemo(() => (built?.resolved ? lightLines(built.resolved, wiringOrder) : null), [built, wiringOrder]);
  const frame = useMemo(() => {
    if (!enabled || !plan || !built || !b.frame?.size) return null;
    return mixFrames(builtA ? a.frame : null, b.frame, plan, layerOfStrip, lights);
  }, [enabled, plan, built, builtA, a.frame, b.frame, layerOfStrip, lights]);
  // A second source is active only inside a transition. Never restart a
  // hidden source or disturb the healthy half of a blend on Retry.
  const errorA = builtA && a.error;
  const errorB = built && b.error;
  const retryA = errorA && a.retry;
  const retryB = errorB && b.retry;
  const retry = useCallback(() => { retryA?.(); retryB?.(); }, [retryA, retryB]);
  const error = errorB || errorA;
  return { frame, error, retry: error ? retry : null };
}

export { planSourcesKey };
