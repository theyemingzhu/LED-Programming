import { useEffect, useMemo } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { activeColumnId } from '../../../lib/compColumns.js';
import { compStageFrames } from '../../../lib/compFrame.js';
import { clearCrossfade, useAudition, useCrossfade } from './compsGridStore.js';
import { frameOfColumn, useCompClock } from './useCompFrames.js';

/**
 * What the Layout canvas shows instead of its own frame for a moment: a comp
 * hovered in the Comps strip (an audition, never saved), or the fade from the
 * comp that was playing to the one just chosen. Null when neither is going on.
 */
export function useCompStage({ strips, base, enabled }) {
  const { projectId } = useProject();
  const [groupings] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const audition = useAudition();
  const crossfade = useCrossfade();
  const openId = grouping ? activeColumnId(grouping) : null;
  const auditioning = enabled && Boolean(grouping) && audition && audition !== openId ? audition : null;
  const fading = enabled && crossfade?.to === openId ? crossfade : null;
  const t = useCompClock(Boolean(auditioning || fading), 20);
  useEffect(() => {
    if (!crossfade) return undefined;
    const timer = window.setTimeout(clearCrossfade, Math.max(0, crossfade.at + crossfade.ms - Date.now()) + 60);
    return () => window.clearTimeout(timer);
  }, [crossfade]);
  return useMemo(() => {
    if (!grouping || (!auditioning && !fading)) return null;
    return compStageFrames(base, auditioning, fading, id => frameOfColumn(groupings, grouping.id, id, strips, t));
  }, [grouping, groupings, auditioning, fading, strips, base, t]);
}
