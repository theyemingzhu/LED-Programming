import { readOnlyArtworkFrom } from '../lib/artworkSend.js';
import { useOptionalCloudLibrary } from './CloudLibraryContext.jsx';
import { useProject } from './ProjectContext.jsx';

// { artworkId, revision } while the open project is an artwork's version held
// read-only (a customer), else null. Derived from the open project's own
// origin marker, so it survives a reload and ends when another project opens.
export function useReadOnlyArtwork() {
  const { origin } = useProject();
  const role = useOptionalCloudLibrary()?.session?.role || null;
  return readOnlyArtworkFrom(origin, role);
}
