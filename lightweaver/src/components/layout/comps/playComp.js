import { activeColumnId, selectColumn } from '../../../lib/compColumns.js';
import { startCrossfade } from './compsGridStore.js';
import { releaseTimeline } from '../timeline/timelineEngagement.js';

/** Play a comp: the canvas fades from the one playing to it over the chosen fade, and the Timeline lets go of the canvas. */
export function playComp(update, grouping, columnId) {
  if (!grouping || !columnId) return;
  releaseTimeline();
  const from = activeColumnId(grouping);
  if (from !== columnId) startCrossfade(from, columnId);
  update(current => selectColumn(current, grouping.id, columnId));
}
