import { useEffect, useRef, useState } from 'react';
import { KEEP_QUIET_MS, KEEP_TRIES, keepIsDue, readKeepOwed, setKeepOwed, takeStudioChange } from '../lib/keepOnPiece.js';

const quietMs = () => Number(window.__LW_KEEP_QUIET_MS_FOR_TEST__) || KEEP_QUIET_MS;

// Stores the open design on the piece it belongs to once the owner has been
// still for two minutes (lib/keepOnPiece.js). `editKey` changes with every edit
// and `loadKey` with every project load, so a load is never taken for an edit.
// `pending` is true only while the piece holds an older version of this design,
// `stored` only while it holds this one: a card that drops out is neither.
export function useKeepOnPiece({ active = true, projectId = '', editKey, loadKey, pending, stored = false, held = false, saving = false, save }) {
  const [owed, setOwed] = useState(readKeepOwed);
  const [tries, setTries] = useState(0);
  const seen = useRef({ projectId, loadKey, editKey });
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const before = seen.current;
    seen.current = { projectId, loadKey, editKey };
    if (before.projectId !== projectId || before.loadKey !== loadKey) { setTries(0); return; }
    if (before.editKey === editKey || !active || takeStudioChange()) return;
    setTries(0);
    if (projectId) setOwed(setKeepOwed(projectId, true));
  }, [active, projectId, loadKey, editKey]);
  const due = active && keepIsDue({ pending, owed, projectId, held, saving, tries });
  useEffect(() => {
    if (!due) return undefined;
    const timer = setTimeout(() => { setTries(count => count + 1); saveRef.current?.(); }, quietMs());
    return () => clearTimeout(timer);
  }, [due, editKey, tries]);
  // Stored: nothing is owed until the next edit.
  useEffect(() => {
    if (stored && !pending && owed.includes(projectId)) { setOwed(setKeepOwed(projectId, false)); setTries(0); }
  }, [stored, pending, owed, projectId]);
  return { failed: Boolean(pending && !saving && tries >= KEEP_TRIES) };
}
