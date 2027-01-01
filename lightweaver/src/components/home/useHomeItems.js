import { useEffect, useMemo, useState } from 'react';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { PROJECT_FILES_CHANGED_EVENT, listProjectFiles } from '../../lib/projectFileHandles.js';
import { buildHomeItems } from '../../lib/homeItems.js';

// Every project the owner can open, from the three places they live: the
// online library, this browser, and files remembered on this computer. One
// hook so Home and the quick switcher read the same list.
export function useHomeItems({ active = true, warmOnly = false } = {}) {
  const library = useCloudLibrary();
  // The library already listens for local and cross-tab changes. Check its
  // snapshot on open too, even when a storage event has yet to arrive.
  const { readRecentBrowserProjects, recentBrowserProjects } = library;
  const records = useMemo(() => warmOnly ? [] : readRecentBrowserProjects(),
    // A changed provider snapshot also retires the list in an open menu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [warmOnly, readRecentBrowserProjects, recentBrowserProjects]);
  const [files, setFiles] = useState([]);

  // Another tab can update IndexedDB without notifying this window. Keep
  // the warm list for first paint, then check it again when the menu opens.
  useEffect(() => {
    if (!active) return undefined;
    let request = 0;
    const syncFiles = () => {
      const id = ++request;
      Promise.resolve()
        .then(() => listProjectFiles())
        .then(list => { if (request === id) setFiles(Array.isArray(list) ? list : []); })
        .catch(() => { if (request === id) setFiles([]); });
    };
    syncFiles();
    window.addEventListener(PROJECT_FILES_CHANGED_EVENT, syncFiles);
    return () => {
      request++;
      window.removeEventListener(PROJECT_FILES_CHANGED_EVENT, syncFiles);
    };
  }, [active, warmOnly]);

  const signedIn = library.session.status === 'authenticated';
  const items = useMemo(() => warmOnly ? [] : buildHomeItems({
    onlineProjects: signedIn ? library.activeProjects : [],
    archivedProjects: signedIn && library.session.role !== 'customer' ? library.archivedProjects : [],
    browserRecords: records,
    fileEntries: files,
  }), [warmOnly, signedIn, library.activeProjects, library.archivedProjects, library.session.role, records, files]);

  return { items, records, files, library };
}
