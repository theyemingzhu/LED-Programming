import { timelineCardSentences } from '../../../lib/cardTimeline.js';
import { compNeedsRecording } from '../../../lib/compOverlayRecording.js';
import { resolveGrouping } from '../../../lib/groupings.js';
import { columnView } from '../../../lib/compColumns.js';

/** The sentences for what the connected card cannot play yet (lib/cardTimeline.js), for the card menu. */
export function cardWaitSentences({ playlist, timing, arrangements, capabilities }) {
  const recorded = (playlist || [])
    .filter(entry => entry?.type === 'comp')
    .filter(entry => {
      const grouping = arrangements?.groupings ? columnView(arrangements, entry.groupingId, entry.columnId || null) : null;
      return grouping && compNeedsRecording(resolveGrouping(arrangements, grouping));
    })
    .map(entry => entry.id);
  return timelineCardSentences({ playlist, timing, capabilities, recorded });
}
