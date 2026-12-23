import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clipLibrary, clipsInProject, overlayClips } from '../../../lib/overlayClips.js';
import { readOverlayMediaFile } from '../../../lib/overlayMediaLoad.js';
import { clipTileSwatches } from '../../../lib/placedSwatches.js';

/**
 * Your videos in the Overlays panel. `place(swatch)` puts a freshly read clip
 * over the artwork and says whether there was room; a clip without room is
 * still in the list. `onLoad()` runs first, to bring the panel into view.
 */
export function useOverlayClips({ groupings, place, onLoad }) {
  const stored = useSyncExternalStore(overlayClips.subscribe, overlayClips.getClips, overlayClips.getClips);
  const inProject = useMemo(() => clipsInProject(groupings), [groupings]);
  const clips = useMemo(() => clipTileSwatches(clipLibrary(stored, inProject)), [stored, inProject]);
  const [clipState, setClipState] = useState({ busy: false, error: false, message: '' });
  const latest = useRef(null);
  latest.current = { place, onLoad };
  const busy = useRef(false);

  const onFiles = useCallback(async files => {
    if (!files?.length || busy.current) return;
    busy.current = true;
    latest.current.onLoad?.();
    const notes = [];
    let failed = false;
    for (const file of files) {
      setClipState({ busy: true, error: false, message: `Reading ${file.name}...` });
      try {
        const media = await readOverlayMediaFile(file, { onNote: note => notes.push(note) });
        const clip = await overlayClips.add(media);
        const [swatch] = clipTileSwatches([clip]);
        if (!latest.current.place(swatch)) notes.push(`${swatch.label} is in Your videos. A comp plays up to 4 overlays, so remove one to add it.`);
      } catch (error) {
        failed = true;
        notes.push(error?.message || 'This browser could not read that file.');
      }
    }
    busy.current = false;
    setClipState({ busy: false, error: failed, message: [...new Set(notes)].join(' ') });
  }, []);

  // A video dropped on the artwork (hooks/useLayoutImport.js).
  useEffect(() => {
    const dropped = event => { event.preventDefault(); void onFiles(event.detail?.files); };
    window.addEventListener('lw:overlay-files', dropped);
    return () => window.removeEventListener('lw:overlay-files', dropped);
  }, [onFiles]);

  return { clips, clipState, onFiles, removeClip: id => overlayClips.remove(id) };
}
