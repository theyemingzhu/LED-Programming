import { useEffect, useRef, useState } from 'react';
import { KEEP_QUIET_MS, KEEP_TRIES, canSettleKeep, keepIsDue, readKeepOwed, setKeepOwed } from '../lib/keepOnPiece.js';
import { editorPaused, resumeEditor, useEditorPaused } from '../lib/installedLook.js';
import { claimEditor, editorLeads, editorMaySend, hasEditorInput, takeEditorRename, useEditorController } from '../lib/editorControl.js';
import { getFollow, useFollow } from '../lib/followState.js';
import { getCardController } from '../lib/cardController.js';

const quietMs = () => Number(window.__LW_KEEP_QUIET_MS_FOR_TEST__) || KEEP_QUIET_MS;
// Shared by Layout and Patterns in this window, never by another window or
// a later controller. Storage remembers the draft, not permission to send.
const editedUnder = new Map();

// Stores the open design on the piece it belongs to once the owner has been
// still for two minutes (lib/keepOnPiece.js). `editKey` changes with every edit
// and `loadKey` with every project load, so a load is never taken for an edit.
// `pending` is true only while the piece holds an older version of this design,
// `stored` only while it holds this one: a card that drops out is neither.
export function useKeepOnPiece({ active = true, screen = 'pattern', cardId = '', projectId = '', projectName, editKey, loadKey, pending, stored = false, held = false, saving = false, save }) {
  const paused = useEditorPaused(cardId, projectId);
  const control = useEditorController(cardId);
  const follow = useFollow();
  const key = JSON.stringify([cardId, projectId]);
  const [owed, setOwed] = useState(readKeepOwed);
  const [tries, setTries] = useState(0);
  const seen = useRef({ projectId, loadKey, editKey });
  const saveRef = useRef(null);
  const savingEdit = useRef(null);
  const marker = editedUnder.get(key);
  useEffect(() => { if (active) setOwed(readKeepOwed()); }, [active, key]);
  useEffect(() => {
    const before = seen.current;
    seen.current = { projectId, loadKey, editKey };
    if (before.projectId !== projectId || before.loadKey !== loadKey) { setTries(0); return; }
    if (before.editKey === editKey || !active) return;
    const rename = takeEditorRename(cardId, projectId, screen, projectName);
    if (rename !== null) {
      if (editorPaused(cardId, projectId)) return;
    } else {
      if (!hasEditorInput(cardId, projectId, screen)) return;
      resumeEditor(cardId, projectId);
    }
    setTries(0);
    if (!projectId || !cardId) return;
    const change = { cardId, screen, generation: rename,
      token: globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random() };
    editedUnder.set(key, change);
    setOwed(setKeepOwed(projectId, true, undefined, change));
    if (rename !== null) return;
    const edit = seen.current;
    void claimEditor(cardId, projectId, screen).then(generation => {
      if (generation === null || edit !== seen.current || editedUnder.get(key) !== change
        || !editorMaySend(cardId, projectId, screen, generation)) return;
      change.generation = generation;
      setOwed(readKeepOwed());
    });
  }, [active, cardId, key, projectId, projectName, screen, loadKey, editKey]);
  const eligible = (controller, status) => marker && marker === editedUnder.get(key) && !controller.busy && editorLeads(controller)
    && keepIsDue({ pending, owed, projectId, held, saving, tries, follow: status.state,
      generation: controller.generation, editGeneration: marker.generation });
  const due = active && !paused && eligible(control, follow);
  saveRef.current = due ? save : null;
  useEffect(() => {
    if (!due) return undefined;
    const timer = setTimeout(() => {
      // The owner's press can precede React's timer cleanup.
      if (!saveRef.current || editorPaused(cardId, projectId) || !eligible(getCardController(cardId), getFollow())
        || !editorMaySend(cardId, projectId, screen, control.generation)) return;
      setTries(count => count + 1);
      saveRef.current();
    }, quietMs());
    return () => clearTimeout(timer);
  }, [due, cardId, projectId, screen, control.generation, loadKey, editKey, tries, marker]);
  // Only a save begun in this editor may finish across a restart. A viewer
  // can see a clean copy while another window has an unsaved change.
  useEffect(() => {
    if (!active || savingEdit.current?.key !== key) savingEdit.current = null;
    if (active && saving && !savingEdit.current) savingEdit.current = { key, marker };
    if (active && !saving && stored && !pending && marker === editedUnder.get(key) && owed.includes(projectId)
      && canSettleKeep(marker, { screen, generation: control.generation, savingEdit: savingEdit.current?.marker })) {
      editedUnder.delete(key);
      setOwed(setKeepOwed(projectId, false, undefined, marker)); setTries(0);
    }
    if (!saving && (pending || stored)) savingEdit.current = null;
  }, [active, key, stored, pending, owed, projectId, screen, control.generation, saving, marker]);
  return { failed: Boolean(pending && !saving && tries >= KEEP_TRIES) };
}
