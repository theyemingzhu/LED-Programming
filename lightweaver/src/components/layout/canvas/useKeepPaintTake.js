import { FULL_OVERLAYS_SENTENCE, placeTakeCell } from '../../../lib/compGrid.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { addTake, nextTakeIdentity, takePicture } from '../../../lib/paintTake.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { selectOverlay } from '../layers/overlayStore.js';
import { markGridCell } from '../comps/compsGridStore.js';
import { sayPaint, stopPaintRecording } from './paintLiveStore.js';

/** Stop the Paint live recording and keep the take on the open comp (Paint live's bar and Stage). */
export function useKeepPaintTake(strips) {
  const { projectId } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  return () => {
    const take = stopPaintRecording();
    if (!take || !grouping) return;
    let placed = null;
    update(current => {
      const made = addTake(current, { ...take, ...nextTakeIdentity(current) });
      if (!made.takeId) return current;
      // The first empty overlay row of the open comp, else a new row; the take is kept either way.
      placed = placeTakeCell(made.state, grouping.id, { picture: takePicture(made.takeId, take.fold, 0), blend: 'add', amount: 1 });
      return placed.state;
    });
    if (placed?.rowId) {
      selectOverlay(grouping.id, placed.rowId);
      markGridCell({ groupingId: grouping.id, columnId: placed.columnId, rowId: placed.rowId });
    } else if (placed?.full) sayPaint(FULL_OVERLAYS_SENTENCE);
  };
}
