import { useCallback, useEffect, useState } from 'react';

// The maker's check results for every piece. Read when a page that shows them
// opens and after a save, never on a timer. null until the first answer.
export function usePieceChecks(library, enabled) {
  const [checks, setChecks] = useState(null);
  const [failed, setFailed] = useState(false);
  const { listPieceChecks, recordCheck, addOwnCheck, removeOwnCheck } = library;

  const refresh = useCallback(async () => {
    if (!enabled || !listPieceChecks) return;
    const result = await listPieceChecks();
    if (result.ok) { setChecks(result.value); setFailed(false); }
    else if (result.reason !== 'stale-session') setFailed(true);
  }, [enabled, listPieceChecks]);
  useEffect(() => { void refresh(); }, [refresh]);

  const record = useCallback(async (artworkId, checkId, done, detail = {}) => {
    const result = await recordCheck(artworkId, checkId, { done, detail });
    if (result.ok) {
      setChecks(current => ({
        own: [], claimed: [], ...current,
        results: { ...current?.results, [artworkId]: { ...current?.results?.[artworkId], [checkId]: result.value } },
      }));
    }
    return result;
  }, [recordCheck]);

  const addOwn = useCallback(async label => {
    const result = await addOwnCheck(label);
    if (result.ok) await refresh();
    return result;
  }, [addOwnCheck, refresh]);

  const removeOwn = useCallback(async id => {
    const result = await removeOwnCheck(id);
    if (result.ok) await refresh();
    return result;
  }, [removeOwnCheck, refresh]);

  return { checks, failed, refresh, record, addOwn, removeOwn };
}
