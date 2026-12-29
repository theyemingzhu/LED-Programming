import { useEffect, useMemo, useState } from 'react';
import { columnView } from '../../../lib/compColumns.js';
import { swatchOf } from '../../../lib/groupings.js';
import { compFrame } from '../../../lib/compFrame.js';
import { swatchColours } from '../timeline/timelineColours.js';

/** A slow clock in seconds while `enabled`, `fps` times a second. */
export function useCompClock(enabled, fps = 8) {
  const [t, setT] = useState(() => performance.now() / 1000);
  useEffect(() => {
    if (!enabled) return undefined;
    const id = window.setInterval(() => setT(performance.now() / 1000), Math.round(1000 / fps));
    return () => window.clearInterval(id);
  }, [enabled, fps]);
  return t;
}

/** The picture of one comp at time t (see lib/compFrame.js). */
export function frameOfColumn(groupings, groupingId, columnId, strips, t) {
  const view = columnView(groupings, groupingId, columnId);
  return compFrame({ view, strips, colours: swatchId => swatchColours(groupings, swatchId), level: swatchId => swatchOf(groupings, swatchId)?.brightness ?? 1, t });
}

/** Map columnId -> frame for every comp, redrawn at `fps` while `enabled`. */
export function useCompFrames({ groupings, groupingId, columns, strips, enabled = true, fps = 8 }) {
  const t = useCompClock(enabled, fps);
  return useMemo(
    () => new Map(columns.map(column => [column.id, frameOfColumn(groupings, groupingId, column.id, strips, t)])),
    [groupings, groupingId, columns, strips, t],
  );
}
