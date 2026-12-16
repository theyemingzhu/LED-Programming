import { useEffect, useMemo, useState } from 'react';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { PROJECT_LIBRARY_CHANGED_EVENT, listProjectLibraryRecords } from '../../lib/projectStorage.js';
import { PROJECT_FILES_CHANGED_EVENT, listProjectFiles } from '../../lib/projectFileHandles.js';
import { buildHomeItems } from '../../lib/homeItems.js';

// Every project the owner can open, from the three places they live: the
// online library, this browser, and files remembered on this computer. One
// hook so Home and the quick switcher read the same list.
export function useHomeItems({ active = true } = {}) {
  const library = useCloudLibrary();
  const [records, setRecords] = useState(() => listProjectLibraryRecords());
  const [files, setFiles] = useState([]);

  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const syncRecords = () => setRecords(listProjectLibraryRecords());
    const syncFiles = () => {
      Promise.resolve()
        .then(() => listProjectFiles())
        .then(list => { if (alive) setFiles(Array.isArray(list) ? list : []); })
        .catch(() => { if (alive) setFiles([]); });
    };
    syncRecords();
    syncFiles();
    window.addEventListener(PROJECT_LIBRARY_CHANGED_EVENT, syncRecords);
    window.addEventListener('storage', syncRecords);
    window.addEventListener(PROJECT_FILES_CHANGED_EVENT, syncFiles);
    return () => {
      alive = false;
      window.removeEventListener(PROJECT_LIBRARY_CHANGED_EVENT, syncRecords);
      window.removeEventListener('storage', syncRecords);
      window.removeEventListener(PROJECT_FILES_CHANGED_EVENT, syncFiles);
    };
  }, [active]);

  const signedIn = library.session.status === 'authenticated';
  const items = useMemo(() => buildHomeItems({
    onlineProjects: signedIn ? library.activeProjects : [],
    archivedProjects: signedIn && library.session.role !== 'customer' ? library.archivedProjects : [],
    browserRecords: records,
    fileEntries: files,
  }), [signedIn, library.activeProjects, library.archivedProjects, library.session.role, records, files]);

  return { items, records, files, library };
}
