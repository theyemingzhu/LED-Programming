import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_OWNER_SET, normalizeOwnerSet } from '../../lib/ownerSet.js';

// The owner's looks and playlists of one piece. The account keeps them; this
// browser keeps a copy so a change made while the internet is away is not lost.
const keyOf = (session, artworkId) => `lw_owner_set_v1:${session?.username || session?.email || 'me'}:${artworkId}`;
function readCopy(key) {
  try {
    const copy = JSON.parse(localStorage.getItem(key));
    return copy && Number.isSafeInteger(copy.version) ? { set: normalizeOwnerSet(copy.set), version: copy.version, unsaved: copy.unsaved === true } : null;
  } catch { return null; }
}
function writeCopy(key, copy) {
  try { localStorage.setItem(key, JSON.stringify(copy)); } catch { /* The account still has it. */ }
}

/**
 * { set, ready, read, saved, change }. `read`: the account itself has answered, so
 * this is not only the browser's copy. `change(edit)` takes a function from set to
 * set, shows it at once and saves it. When another device changed the set in
 * between, the edits are made again on top of what it saved.
 */
export function useOwnerSet(artworkId, library) {
  const key = artworkId ? keyOf(library.session, artworkId) : '';
  const [state, setState] = useState({ set: EMPTY_OWNER_SET, ready: false, read: false, saved: true });
  const work = useRef(null);
  const libraryRef = useRef(library);
  libraryRef.current = library;

  const save = useCallback(async mine => {
    if (mine.saving) return;
    mine.saving = true;
    let clashes = 0;
    while (mine.edits.length || mine.unsaved) {
      const sent = mine.edits.length;
      const set = mine.set;
      const result = await libraryRef.current.saveOwnerSet(mine.artworkId, set, mine.version);
      if (result.ok) {
        mine.version = result.value.version;
        mine.base = set;
        mine.edits.splice(0, sent);
        mine.unsaved = false;
      } else if (result.error?.code === 'set_changed' && clashes < 3) {
        clashes += 1;
        const fresh = await libraryRef.current.readOwnerSet(mine.artworkId);
        if (!fresh.ok) break;
        mine.version = fresh.value.version;
        mine.base = normalizeOwnerSet(fresh.value.set);
        mine.set = mine.edits.reduce((value, edit) => edit(value), mine.base);
        mine.unsaved = false;
      } else break;
    }
    mine.saving = false;
    const unsaved = mine.edits.length > 0 || mine.unsaved;
    writeCopy(mine.key, { set: mine.set, version: mine.version, unsaved });
    if (work.current === mine) setState(current => ({ ...current, set: mine.set, ready: true, saved: !unsaved }));
  }, []);

  useEffect(() => {
    if (!key) return undefined;
    const copy = readCopy(key);
    const mine = { artworkId, key, set: copy?.set || EMPTY_OWNER_SET, version: copy?.version || 0, edits: [], unsaved: copy?.unsaved || false, saving: false };
    mine.base = mine.set;
    work.current = mine;
    setState({ set: mine.set, ready: Boolean(copy), read: false, saved: true });
    void libraryRef.current.readOwnerSet(artworkId).then(result => {
      if (work.current !== mine) return;
      // Changes this browser could not send stand, unless the account moved on.
      if (result.ok && !(mine.unsaved && result.value.version === mine.version)) {
        mine.version = result.value.version;
        mine.base = normalizeOwnerSet(result.value.set);
        mine.set = mine.edits.reduce((value, edit) => edit(value), mine.base);
        mine.unsaved = false;
      }
      setState({ set: mine.set, ready: true, read: result.ok, saved: result.ok });
      if (mine.edits.length || mine.unsaved) void save(mine);
      else if (result.ok) writeCopy(key, { set: mine.set, version: mine.version, unsaved: false });
    });
    return () => { work.current = null; };
  }, [artworkId, key, save]);

  const change = useCallback(edit => {
    const mine = work.current;
    if (!mine) return EMPTY_OWNER_SET;
    const next = edit(mine.set);
    if (next === mine.set) return next;
    mine.set = next;
    mine.edits.push(edit);
    writeCopy(mine.key, { set: next, version: mine.version, unsaved: true });
    setState(current => ({ ...current, set: next, ready: true }));
    void save(mine);
    return next;
  }, [save]);

  return { ...state, change };
}
