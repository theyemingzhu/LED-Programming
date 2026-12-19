import { activeColumnId, selectColumn } from '../../../lib/compColumns.js';
import { startCrossfade } from './compsGridStore.js';

/** Play a comp: the canvas fades from the one playing to it over the chosen fade. */
export function playComp(update, grouping, columnId) {
  if (!grouping || !columnId) return;
  const from = activeColumnId(grouping);
  if (from !== columnId) startCrossfade(from, columnId);
  update(current => selectColumn(current, grouping.id, columnId));
}
