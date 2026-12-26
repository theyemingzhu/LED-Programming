import { useCallback, useEffect, useRef, useState } from 'react';

// The list could not be read: the pieces play as they hang, and nobody is
// offered a change that could not be shown back to them.
const NOT_READ = { linked: null, canChange: false };

// Which pieces of a place play together, as the library keeps it, so a phone and
// a laptop agree. Read once for each place in `placeIds`, and again for the place
// that is opened. Never on a timer. Contract: docs/place-set.md.
//   linkOf(id): undefined until it was read, then { linked: [id] | null, canChange }
//   memoryOf(id): what usePlaceResume.js needs to remember what they play
//   save(id, linked): the library's answer, { ok, value | error }
export function usePlaceLinks({ readPlaceLink, savePlaceLink, savePlacePlaying, readOwnerSet, saveOwnerSet }, placeIds, openId = '') {
  const [links, setLinks] = useState({});
  const saves = useRef(0);
  const read = useCallback(async id => {
    const before = saves.current;
    const result = await readPlaceLink?.(id);
    // An answer that is older than a save would put the old list back.
    if (before !== saves.current) return;
    setLinks(now => ({ ...now, [id]: result?.ok ? result.value : now[id] || NOT_READ }));
  }, [readPlaceLink]);
  const key = placeIds.join('|');
  useEffect(() => { for (const id of key.split('|').filter(Boolean)) void read(id); }, [key, read]);
  useEffect(() => { if (openId) void read(openId); }, [openId, read]);
  const save = useCallback(async (id, linked) => {
    const result = await savePlaceLink(id, linked);
    if (result?.ok) {
      saves.current += 1;
      setLinks(now => ({ ...now, [id]: result.value }));
    }
    return result;
  }, [savePlaceLink]);
  // What the linked pieces were last told to play (usePlaceResume.js). Someone who
  // may not change the list may not write this either. A miss is not said: the next
  // press saves again.
  const memoryOf = id => (readOwnerSet && saveOwnerSet ? {
    playing: links[id]?.playing || null,
    savePlaying: links[id]?.canChange && savePlacePlaying ? async playing => {
      let result = await savePlacePlaying(id, playing);
      if (result?.error?.code === 'link_changed') result = await savePlacePlaying(id, playing);
      if (result?.ok) { saves.current += 1; setLinks(now => ({ ...now, [id]: result.value })); }
      return result;
    } : null,
    readOwnerSet, saveOwnerSet,
  } : null);
  return { linkOf: id => links[id], save, memoryOf };
}
