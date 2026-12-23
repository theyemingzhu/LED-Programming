import { useCallback, useEffect, useMemo } from 'react';
import { activeGrouping, parseRef, stripIdsIn, findLayer } from '../../../lib/groupings.js';
import { useGroupings } from '../hooks/useGroupings.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { overlayStripIds, overlaysOf, removeOverlay, setOverlayLocked, updateOverlay } from '../../../lib/overlays.js';
import { withoutColour } from '../../../lib/overlayColourLooks.js';
import { fitFrame } from '../../../lib/overlayFrame.js';
import { overlayStripCurve } from '../../../lib/overlayStripColour.js';
import {
  overlayHistoryStep, selectOverlay, selectedOverlayIn, setOverlayRemover, useOverlayBefore, useOverlayTrial, useSelectedOverlay,
} from '../layers/overlayStore.js';

// What the Layout canvas needs to draw the open arrangement's overlays: the
// ones showing (top first, a picture being tried above them), the one selected
// (its frame and its bar are shown on the artwork), and the writers for both.
// A drag is one Undo step.
export function useOverlayCanvas({ strips, enabled }) {
  const { projectId, standaloneController } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const selection = useSelectedOverlay();
  const tried = useOverlayTrial();
  const before = useOverlayBefore();
  const all = overlaysOf(grouping);
  const trial = tried?.groupingId === grouping?.id ? tried?.overlay || null : null;
  const placed = useMemo(() => all.filter(overlay => !overlay.hidden), [all]);
  const showing = useMemo(() => {
    const list = before ? placed.map(overlay => (overlay.id === before ? { ...overlay, effects: withoutColour(overlay.effects) } : overlay)) : placed;
    return trial ? [trial, ...list] : list;
  }, [placed, trial, before]);
  const selected = selectedOverlayIn(grouping, selection);
  const groupingId = grouping?.id || null;
  const selectedId = selected?.id || null;
  // Change the selected overlay; `drag` makes many writes in a row one Undo step.
  const onPatch = useCallback((patch, { drag = false } = {}) => {
    if (!groupingId || !selectedId) return;
    update(current => updateOverlay(current, groupingId, selectedId, patch), drag ? { history: overlayHistoryStep(selectedId) } : undefined);
  }, [update, groupingId, selectedId]);
  const onFrameChange = useCallback(picture => onPatch({ picture }, { drag: true }), [onPatch]);
  const onLockChange = useCallback(locked => {
    if (!groupingId || !selectedId) return;
    update(current => setOverlayLocked(current, groupingId, selectedId, locked), { history: overlayHistoryStep(selectedId) });
  }, [update, groupingId, selectedId]);
  const onRemove = useCallback(() => {
    if (!groupingId || !selectedId) return;
    selectOverlay(null);
    update(current => removeOverlay(current, groupingId, selectedId));
  }, [update, groupingId, selectedId]);
  const selectedName = selected?.name || 'the overlay';
  useEffect(() => {
    if (!enabled || !selectedId) return undefined;
    setOverlayRemover(() => { onRemove(); return selectedName; });
    return () => setOverlayRemover(null);
  }, [enabled, selectedId, selectedName, onRemove]);
  // Fit: the frame goes round a layer or a strip and the overlay plays there
  // only; `null` is the whole artwork, `undefined` what it plays on already.
  const onFit = useCallback(ref => {
    if (!selected) return;
    const parsed = ref ? parseRef(ref) : null;
    const ids = ref === undefined ? overlayStripIds(selected, grouping)
      : !parsed ? null : new Set(parsed.type === 'strip' ? [parsed.id] : stripIdsIn(findLayer(grouping, parsed.id)));
    const on = ids ? strips.filter(strip => ids.has(strip.id)) : strips;
    if (!on.some(strip => strip.pixels?.length)) return;
    onPatch({ picture: fitFrame(selected.picture, on), ...(ref === undefined ? {} : { targets: ref ? [ref] : [] }) });
  }, [selected, grouping, strips, onPatch]);
  // Pressing an overlay's picture on the canvas selects it; dragging moves that overlay.
  const onPick = useCallback(overlayId => { if (groupingId) selectOverlay(groupingId, overlayId); }, [groupingId]);
  const onMoveOverlay = useCallback((overlayId, picture) => {
    if (!groupingId) return;
    update(current => updateOverlay(current, groupingId, overlayId, { picture }), { history: overlayHistoryStep(overlayId) });
  }, [update, groupingId]);
  const active = Boolean(enabled) && (showing.length > 0 || Boolean(selected));
  // On a strip that plays raw values, what goes to the lights is converted here; the drawing is not.
  const stripCurve = overlayStripCurve(standaloneController?.led);
  return {
    active, stripCurve, showing, placed, selected, grouping,
    onPatch, onFrameChange, onLockChange, onRemove, onFit, onPick, onMoveOverlay,
  };
}
