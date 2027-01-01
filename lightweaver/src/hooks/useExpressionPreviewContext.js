import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { sha256Canonical } from '../lib/projectRepository.js';

export function useExpressionPreviewContext({ view, showSceneEditorOpen, previewActive, serializeProject, projectLifecycle, cardLink, connected }) {
  const editorHostActive = view === 'pattern-lab' || (view === 'show' && showSceneEditorOpen);
  // Navigation still needs the full identity while stopping a live rehearsal.
  const needsKey = editorHostActive || previewActive;
  const key = useMemo(() => needsKey ? sha256Canonical({
    project: serializeProject(),
    generation: projectLifecycle.generation,
    revision: projectLifecycle.editedRevision,
    cardId: cardLink.card?.id || cardLink.readiness?.cardId || '',
    connected,
  }) : null, [needsKey, cardLink.card?.id, cardLink.readiness?.cardId, connected, projectLifecycle.editedRevision, projectLifecycle.generation, serializeProject]);

  // A delayed start belongs to one visit, even if the editor is reopened
  // with exactly the same document and card before a read answers.
  const visit = useMemo(() => editorHostActive ? { view, key } : null, [editorHostActive, view, key]);
  const live = useRef(null);
  useLayoutEffect(() => {
    live.current = visit;
    return () => { live.current = null; };
  }, [visit]);
  const canStart = useCallback(currentKey => Boolean(visit && visit.key === currentKey && live.current === visit), [visit]);
  return { key, editorHostActive, canStart };
}
