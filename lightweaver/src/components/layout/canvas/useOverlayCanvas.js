import { useCallback, useMemo } from 'react';
import { activeGrouping } from '../../../lib/groupings.js';
import { useGroupings } from '../hooks/useGroupings.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { overlaysOf, setOverlayLocked, updateOverlay } from '../../../lib/overlays.js';
import { overlayStripCurve } from '../../../lib/overlayStripColour.js';
import { overlayHistoryStep, selectOverlay, selectedOverlayIn, useSelectedOverlay } from '../layers/overlayStore.js';

// What the Layout canvas needs to draw the open arrangement's overlays: the
// ones showing (top first), the one selected (its frame is shown for dragging
// and sizing), and a writer for that frame. A drag is one Undo step.
export function useOverlayCanvas({ strips, enabled }) {
  const { projectId, standaloneController } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const selection = useSelectedOverlay();
  const all = overlaysOf(grouping);
  const showing = useMemo(() => all.filter(overlay => !overlay.hidden), [all]);
  const selected = selectedOverlayIn(grouping, selection);
  const groupingId = grouping?.id || null;
  const selectedId = selected?.id || null;
  const onFrameChange = useCallback(picture => {
    if (!groupingId || !selectedId) return;
    update(current => updateOverlay(current, groupingId, selectedId, { picture }), { history: overlayHistoryStep(selectedId) });
  }, [update, groupingId, selectedId]);
  const onLockChange = useCallback(locked => {
    if (!groupingId || !selectedId) return;
    update(current => setOverlayLocked(current, groupingId, selectedId, locked), { history: overlayHistoryStep(selectedId) });
  }, [update, groupingId, selectedId]);
  // Pressing an overlay's picture on the canvas selects it; dragging moves that overlay.
  const onPick = useCallback(overlayId => { if (groupingId) selectOverlay(groupingId, overlayId); }, [groupingId]);
  const onMoveOverlay = useCallback((overlayId, picture) => {
    if (!groupingId) return;
    update(current => updateOverlay(current, groupingId, overlayId, { picture }), { history: overlayHistoryStep(overlayId) });
  }, [update, groupingId]);
  const active = Boolean(enabled) && (showing.length > 0 || Boolean(selected));
  // On a strip that plays raw values, what goes to the lights is converted here; the drawing is not.
  const stripCurve = overlayStripCurve(standaloneController?.led);
  return { active, stripCurve, showing, selected, onFrameChange, onLockChange, onPick, onMoveOverlay, grouping };
}
