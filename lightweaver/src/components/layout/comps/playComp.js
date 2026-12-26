import { activeColumnId, selectColumn } from '../../../lib/compColumns.js';
import { startCrossfade } from './compsGridStore.js';
import { releaseTimeline } from '../timeline/timelineEngagement.js';

/** Play a comp: the canvas fades from the one playing to it over the chosen fade, and the Timeline lets go of the canvas. */
export function playComp(update, grouping, columnId, { otherArrangement = false } = {}) {
  if (!grouping || !columnId) return;
  releaseTimeline();
  const from = activeColumnId(grouping);
  // The fade is between comps of the arrangement on the canvas.
  if (from !== columnId && !otherArrangement) startCrossfade(from, columnId);
  update(current => selectColumn(current, grouping.id, columnId));
}
