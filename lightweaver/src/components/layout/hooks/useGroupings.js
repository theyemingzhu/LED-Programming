import { useCallback, useEffect, useMemo, useRef } from 'react';
import { editorGroupings, editGroupingView } from '../../../lib/editorGroupings.js';
import { groupingsAreEmpty, normalizeGroupings } from '../../../lib/groupings.js';
import { useProject } from '../../../state/ProjectContext.jsx';

// The record lives in the project (`layout.groupings`), so it is saved with the
// piece and Undo/Redo step through it together with every other layout edit.
// Until 2026-11 it was kept in this browser under the key below; a project that
// has none of its own adopts that copy once, then the old key is removed.
const legacyStorageName = projectId => `lw_layout_groupings_v1:${String(projectId || 'default')}`;

function readLegacy(projectId) {
  try {
    const raw = JSON.parse(window.localStorage.getItem(legacyStorageName(projectId)) || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch { return null; }
}

function dropLegacy(projectId) {
  try { window.localStorage.removeItem(legacyStorageName(projectId)); } catch { /* Nothing to clean up. */ }
}

export function useGroupings(projectId, strips, editor = null) {
  const { layoutGroupings, updateLayoutGroupings } = useProject();
  // The newest value we know of. `update` reads it, not the last render, so two
  // changes made in the same event both build on each other. A render always
  // brings it back in line with the project (Undo and Redo arrive that way).
  const latest = useRef(layoutGroupings);
  latest.current = layoutGroupings;
  const stripsRef = useRef(strips);
  stripsRef.current = strips;

  // Strips that no longer exist fall out of their folders here, on read.
  const stripList = strips.map(strip => strip.id).join('|');
  const saved = useMemo(() => normalizeGroupings(layoutGroupings, strips), [layoutGroupings, stripList]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the editable layer tree and grid ask for suggested rows. Preview,
  // playback, and saves continue to use the actual layout until an edit.
  const gpioColors = editor?.gpioColors;
  const layers = editor?.layers;
  const shown = useMemo(() => gpioColors || layers ? editorGroupings(saved, strips, gpioColors, layers) : saved,
    [saved, strips, gpioColors, layers]);

  const update = useCallback((change, { history = true } = {}, view = null) => {
    const current = normalizeGroupings(latest.current, stripsRef.current);
    const next = editGroupingView(current, view ? editorGroupings(current, stripsRef.current, view.gpioColors, view.layers) : current, change);
    if (next === current) return;
    latest.current = next;
    updateLayoutGroupings(next, { history });
  }, [updateLayoutGroupings]);
  const edit = useCallback((change, options) => update(change, options, { gpioColors, layers }), [update, gpioColors, layers]);

  // One-time adoption of the browser copy. It is not an edit, so no Undo step.
  // The key is removed whether or not anything was adopted, so it cannot repeat.
  const adopted = useRef(null);
  useEffect(() => {
    if (adopted.current === projectId) return;
    adopted.current = projectId;
    const legacy = readLegacy(projectId);
    if (!legacy) { dropLegacy(projectId); return; }
    if (layoutGroupings == null) {
      const record = normalizeGroupings(legacy, stripsRef.current);
      if (!groupingsAreEmpty(record)) update(record, { history: false });
    }
    dropLegacy(projectId);
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  return [shown, shown === saved ? update : edit, saved];
}
