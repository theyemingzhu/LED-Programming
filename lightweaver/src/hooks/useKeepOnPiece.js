import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { KEEP_QUIET_MS, KEEP_TRIES, canSettleKeep, holdUpdateForCardSave, keepIsDue, readKeepOwed, setKeepOwed } from '../lib/keepOnPiece.js';
import { editorPaused, resumeEditor, supersedeOtherEdits, useEditorPaused } from '../lib/installedLook.js';
import { useProject } from '../state/ProjectContext.jsx';
import { claimEditor, editorLeads, editorMaySend, hasEditorInput, takeEditorRename, useEditorController } from '../lib/editorControl.js';
import { getFollow, useFollow } from '../lib/followState.js';
import { getCardController } from '../lib/cardController.js';
import { getCardLinkState } from '../lib/cardLink.js';
import { subscribeCardSwitch } from '../lib/cardSwitch.js';
import { getLightsDirector } from '../lib/lightsDirector.js';
import { keepQuietTarget, nextKeepQuietTime, quietDeliveryCurrent, quietTimerReason } from '../lib/keepQuietTime.js';
import { beginCardAction, frameCountDelta, noteCardTimer, startPreviewCounts } from '../lib/cardActionTrail.js';
import { actionTarget } from '../lib/editorTrail.js';

const quietMs = () => Number(window.__LW_KEEP_QUIET_MS_FOR_TEST__) || KEEP_QUIET_MS;
// Shared by Layout and Patterns in this window, never by another window or
// a later controller. Storage remembers the draft, not permission to send.
const editedUnder = new Map();
// Saving clears the edit, but the same editor can still have the lights.
// A repeated tile can also preview without creating an edit at all.
const previewedUnder = new Map();

// Stores the open design on the piece it belongs to once the owner has been
// still for two minutes (lib/keepOnPiece.js). `editKey` changes with every edit
// and `loadKey` with every project load, so a load is never taken for an edit.
// `pending` is true only while the piece holds an older version of this design,
// `stored` only while it holds this one: a card that drops out is neither.
export function useKeepOnPiece({ active = true, screen = 'pattern', cardId = '', projectId = '', projectName, editKey, loadKey, pending, stored = false, held = false, rendererWaiting = false, saving = false, save, compAction, compEdit }) {
  const paused = useEditorPaused(cardId, projectId);
  const { projectLifecycle: { generation: documentGeneration } } = useProject();
  const control = useEditorController(cardId);
  const follow = useFollow();
  const key = JSON.stringify([cardId, projectId]);
  const [owed, setOwed] = useState(readKeepOwed);
  const [tries, setTries] = useState(0);
  const seen = useRef({ projectId, loadKey, editKey });
  const saveRef = useRef(null);
  const savingEdit = useRef(null);
  const observed = useRef(null);
  const marker = editedUnder.get(key);
  useEffect(() => {
    if (active && !paused && editorLeads(control) && editorMaySend(cardId, projectId, screen, control.generation)) {
      previewedUnder.set(cardId, { cardId, projectId, documentGeneration, generation: control.generation });
    }
  }, [active, paused, cardId, projectId, documentGeneration, screen, control.generation, control.state, control.reason, control.busy, follow.state]);
  // Navigation can occur while another window is still updating the list.
  // Refresh the new editor when this edit reaches storage, without waiting
  // for the lock before requesting control on the original gesture.
  const refresh = () => setOwed(readKeepOwed());
  useEffect(() => {
    if (!active) return;
    const writing = editedUnder.get(key)?.writing;
    if (writing) void writing.then(refresh);
    else refresh();
  }, [active, key]);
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
    const change = { cardId, projectId, documentGeneration, screen, generation: rename,
      token: globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random() };
    supersedeOtherEdits(editedUnder.values(), change, getCardController, previewedUnder);
    editedUnder.set(key, change);
    // Keep the receipt in this editor only. Never persist it with the edit
    // marker or use a previous tile's click for a subsequent edit.
    const link = getCardLinkState();
    const binding = screen === 'layout' && keepQuietTarget(link, cardId, projectId);
    const id = binding ? beginCardAction('layout-edit', { ...actionTarget(link), screen })
      : compAction?.current?.takeTimer?.(link?.readiness, compEdit);
    observed.current = id ? { id, marker: change, binding } : null;
    change.writing = setKeepOwed(projectId, true, undefined, change);
    void change.writing.then(() => {
      change.writing = null;
      if (editedUnder.get(key) === change) refresh();
    });
    if (rename !== null) return;
    const edit = seen.current;
    void claimEditor(cardId, projectId, screen).then(generation => {
      if (generation === null || change.superseded || edit !== seen.current || editedUnder.get(key) !== change
        || !editorMaySend(cardId, projectId, screen, generation)) return;
      change.generation = generation;
      refresh();
    });
  }, [active, cardId, key, projectId, projectName, documentGeneration, screen, loadKey, editKey]);
  const eligible = (controller, status) => marker && !marker.superseded && marker.documentGeneration === documentGeneration
    && marker === editedUnder.get(key) && !controller.busy && editorLeads(controller)
    && keepIsDue({ pending, owed, projectId, held, saving, tries, follow: status.state,
      generation: controller.generation, editGeneration: marker.generation });
  const due = active && !paused && !rendererWaiting && eligible(control, follow);
  // An unrelated hold, a new edit or a different attempt retires the
  // entire scope, even while waiting for a picture or its acknowledgement.
  const clock = useRef(null);
  const link = active && !paused && eligible(control, {}) && getCardLinkState();
  const target = link && keepQuietTarget(link, cardId, projectId);
  const route = globalThis.location?.hash;
  const scope = useMemo(() => target ? { screen } : null,
    [target, route, screen, cardId, projectId, control.generation, loadKey, editKey, marker, tries, follow.who]);
  // A late backup head restarts the real clock above. It needn't hide
  // earlier observations for the same press on the same installed edit.
  const selection = useRef(null);
  selection.current = useMemo(() => screen === 'pattern' && compEdit ? {} : null,
    [screen, compEdit, route, cardId, projectId, control.generation, loadKey, editKey, marker, tries,
      link?.operationGeneration, link?.disconnectGeneration, link?.expectedCard?.pickerSelectionId,
      link?.host, link?.transport, link?.validatedBootId, link?.readiness?.buildId,
      link?.readiness?.projectRevision, link?.readiness?.projectFingerprint]);
  saveRef.current = due ? { scope, save } : null;
  // An owed draft alone has no authority. Only a live edit in its current
  // editor can hold the update, including short waits for a fresh frame.
  useLayoutEffect(() => {
    if (scope) return holdUpdateForCardSave();
  }, [scope]);
  // Layout edits, including Undo, have no tile receipt. Keep this local
  // observation strictly separate from permission to send or start a clock.
  useEffect(() => {
    const receipt = observed.current;
    if (!active || scope || saving || !receipt?.binding || receipt.marker !== marker
      || marker.superseded || marker.documentGeneration !== documentGeneration || marker.writing
      || !owed.includes(projectId) || receipt.binding !== keepQuietTarget(getCardLinkState(), cardId, projectId)) return;
    noteCardTimer(receipt.id, held ? 'save-held' : paused || !editorLeads(control) || control.generation !== marker.generation
      ? 'control-unverified' : 'no-deadline');
  }, [active, scope, saving, marker, documentGeneration, owed, projectId, cardId, held, paused, control]);
  const deliveryFor = status => {
    if (status.detail || !(screen === 'pattern' && status.who === 'patterns'
      || screen === 'layout' && status.who === 'arrange')) return null;
    const link = getCardLinkState();
    return getLightsDirector().patternDelivery({ cardId, projectId, host: link.host,
      bootId: link.validatedBootId, controllerGeneration: control.generation }, screen);
  };
  useEffect(() => {
    const note = (reason, pausedMs, counts, earlierCounts) => {
      const receipt = observed.current;
      if (!reason || !receipt || receipt.marker !== marker) return;
      if (receipt.binding ? receipt.binding !== keepQuietTarget(getCardLinkState(), cardId, projectId)
        || marker.superseded || marker.documentGeneration !== documentGeneration : !compAction?.current) return;
      noteCardTimer(receipt.id, reason, pausedMs, counts, earlierCounts, earlierCounts ? receipt.betweenCounts : undefined);
    };
    if (!scope) {
      note(quietTimerReason(clock.current, null, follow.state, due));
      clock.current = null;
      return;
    }
    let timer, cancelFrame;
    const clear = () => {
      clearTimeout(timer);
      cancelFrame?.();
      cancelFrame = null;
    };
    const current = () => {
      const link = getCardLinkState();
      return route === globalThis.location?.hash && target === keepQuietTarget(link, cardId, projectId)
        && !editorPaused(cardId, projectId) && editorMaySend(cardId, projectId, screen, control.generation, link);
    };
    const schedule = () => {
      clear();
      if (!current()) {
        if (clock.current || due) note(document.hidden ? 'hidden' : 'no-deadline');
        clock.current = null;
        return;
      }
      // A child may have published a fresh frame since this render. Read
      // both the status and its eligibility from the same publication.
      const status = getFollow();
      const { who, state } = status;
      const now = performance.now();
      const delivery = deliveryFor(status);
      const next = nextKeepQuietTime(clock.current, { scope, who, state, delivery, waiting: rendererWaiting,
        due: !rendererWaiting && eligible(getCardController(cardId), status), now, quietMs: quietMs() });
      const receipt = observed.current;
      if (receipt && receipt.marker === marker && next?.stream && delivery?.delivered && delivery.counts
        && (receipt.scope !== scope || receipt.stream !== next.stream)) {
        startPreviewCounts(receipt, scope, delivery, selection.current);
      }
      note(quietTimerReason(clock.current, next, state, due, delivery));
      clock.current = next;
      if (next?.deadline == null) return;
      const finish = () => {
        // The owner's press can precede React's timer cleanup.
        const latest = getFollow();
        if (saveRef.current?.scope !== scope || clock.current !== next || !current()
          || latest.who !== who || latest.state !== state || !eligible(getCardController(cardId), latest)) {
          if (clock.current === next) note(document.hidden ? 'hidden' : 'no-deadline');
          return;
        }
        clock.current = null;
        const finalDelivery = deliveryFor(latest);
        if (!quietDeliveryCurrent(next, finalDelivery)) { note('frame-unverified'); schedule(); return; }
        const sameStream = receipt && receipt === observed.current && receipt.scope === scope && next.stream
          && receipt.stream === next.stream && next.stream === finalDelivery?.stream;
        const earlier = receipt?.earlierCounts;
        const incomplete = earlier && (!sameStream || receipt.selection !== selection.current);
        note('timer-due', Math.round(next.spent), sameStream ? frameCountDelta(receipt.startCounts, finalDelivery.counts) : undefined,
          incomplete ? null : earlier);
        setTries(count => count + 1);
        saveRef.current.save();
      };
      timer = setTimeout(() => {
        // A recent reply can predate a handoff inside the stall grace.
        // Let the live editor's next ordinary picture prove its lease.
        // The existing follow, switch and visibility listeners cancel
        // this wait on a stall, takeover or change of target.
        if (next.following) cancelFrame = getLightsDirector().afterNextEditorFrame(finish);
        else finish();
      }, Math.ceil(next.deadline - now));
    };
    schedule();
    const unsubscribe = subscribeCardSwitch(schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clear();
      unsubscribe();
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [scope, due, rendererWaiting, follow.state]);
  // Only a save begun in this editor may finish across a restart. A viewer
  // can see a clean copy while another window has an unsaved change.
  useEffect(() => {
    if (!active || savingEdit.current?.key !== key) savingEdit.current = null;
    if (active && saving && !savingEdit.current) savingEdit.current = { key, marker };
    if (active && !saving && stored && !pending && marker === editedUnder.get(key) && (marker?.writing || owed.includes(projectId))
      && (!marker?.superseded || marker === savingEdit.current?.marker)
      && canSettleKeep(marker, { screen, generation: control.generation, savingEdit: savingEdit.current?.marker })) {
      editedUnder.delete(key);
      void setKeepOwed(projectId, false, undefined, marker).then(refresh);
      setTries(0);
    }
    if (!saving && (pending || stored)) savingEdit.current = null;
  }, [active, key, stored, pending, owed, projectId, screen, control.generation, saving, marker]);
  // The pending edit survives a delivery gap, but its clock cannot write.
  // Describe that gap only for the current edit and its own preview.
  const waitingFor = scope && screen === 'pattern' && follow.who === 'patterns'
    ? rendererWaiting || follow.state === 'preview-waiting' ? 'preview' : follow.state === 'reconnecting' ? 'card' : ''
    : '';
  // The director distinguishes a still-open stream awaiting a reply
  // from a connection that is really being re-established.
  const frameDelayed = waitingFor === 'card' && deliveryFor(follow)?.delivered === false;
  return { waiting: Boolean(due), waitingFor, frameDelayed, failed: Boolean(pending && !saving && tries >= KEEP_TRIES) };
}
