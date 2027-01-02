import { useSyncExternalStore } from 'react';
import { normalizeCardHost } from './cardConnection.js';
import { isCardTransportConnected } from './cardConnectionFlow.js';
import { getCardLinkState } from './cardLink.js';
import { cardRequiresExactWrites, readPersistedCardIdentity } from './cardIdentity.js';
import { readCardStatusEnvelope } from './cardPushClient.js';
import { cardSwitchPending } from './cardSwitch.js';
import { editorLeads } from './editorControl.js';
import { getCardController } from './cardController.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { cardHoldsDesign } from './keepOnPiece.js';
import { currentInstallation } from './projectLifecycle.js';
import { getLightsDirector } from './lightsDirector.js';

// Layout and Patterns share this decision, even when one of them unmounts.
// Leave the draft and its outstanding save alone until the next real edit.
const pauses = new Map();
const listeners = new Set();
function subscribeEditorPause(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changePause(id, next) {
  if (next) pauses.set(id, next);
  else pauses.delete(id);
  for (const listener of listeners) {
    try { listener(); } catch { /* A display cannot change a command's outcome. */ }
  }
}
export function editorPaused(cardId, projectId) {
  const pause = pauses.get(cardId);
  return Boolean(cardId && projectId && pause?.projectId === projectId && (!pause.current || pause.current()));
}
export function useEditorPaused(cardId, projectId) {
  return useSyncExternalStore(subscribeEditorPause, () => editorPaused(cardId, projectId), () => false);
}
export function resumeEditor(cardId, projectId) {
  if (editorPaused(cardId, projectId)) changePause(cardId, null);
}

function parkPreview({ cardId, projectId, generation, untilEdit }, controlFor, applies = () => true) {
  const current = () => {
    const control = controlFor(cardId);
    return control.generation === generation && editorLeads(control) && applies();
  };
  if (!current()) return false;
  // A library open outlasts an earlier wait for an install receipt. Keep
  // any explicit installed-look hold, which has no controller predicate.
  if (!editorPaused(cardId, projectId) || (untilEdit && pauses.get(cardId)?.current)) {
    changePause(cardId, { projectId, generation, current });
  }
  return true;
}

// A quick return can still own the lights. That grant can follow the same
// open document or the verified installation, never a different draft that
// happened to have the same project ID. Check before releasing the switch.
export function guardSwitchedEditor(link, readLifecycle, controlFor = getCardController) {
  const readiness = link?.readiness;
  const cardId = readiness?.cardId;
  const projectId = installedProjectIdFromCardStatus(readiness);
  if (!cardId || !projectId) return () => {};
  const control = controlFor(cardId);
  const before = readLifecycle().generation;
  return ({ untilEdit = false } = {}) => {
    if (readLifecycle().generation === before || !editorLeads(control)) return;
    const target = { cardId, projectId, generation: control.generation };
    if (untilEdit) return parkPreview({ ...target, untilEdit }, controlFor);
    // A later replacement alone cannot release the hold. A matching
    // receipt can settle after React commits, and retires it for good.
    let verified = false;
    parkPreview(target, controlFor, () => {
      verified ||= cardHoldsDesign({ installation: currentInstallation(readLifecycle()), readiness, cardId, projectId });
      return !verified;
    });
  };
}

// An edit to the same open composition on B replaces the picture A was
// following. A's lease can still be valid on a quick return. Keep its
// unsaved marker, but don't use that old press for B's picture or save.
export function supersedeOtherEdits(edits, change, controlFor, previews = []) {
  const shared = entry => entry.cardId !== change.cardId && entry.projectId === change.projectId
    && entry.documentGeneration === change.documentGeneration;
  const park = entry => parkPreview(entry, controlFor);
  for (const edit of edits) {
    if (!shared(edit)) continue;
    edit.superseded = true;
    park(edit);
  }
  for (const [id, preview] of previews) {
    if (preview.documentGeneration !== change.documentGeneration || (shared(preview) && !park(preview))) previews.delete(id);
  }
}

// Auditioning the selected tile may resume this preview only. Never undo
// the existing pause for an installed look from Card or All together.
export function resumeSharedPreview(cardId, projectId, generation) {
  const pause = pauses.get(cardId);
  if (!pause || pause.projectId !== projectId || pause.generation !== generation || !pause.current?.()) return false;
  changePause(cardId, null);
  return true;
}

const matches = (status, piece) => status?.cardId === piece.cardId && status.bootId === piece.bootId
  && (status.projectId || status.piece?.id) === piece.projectId;

export function confirmsInstalledLook(piece, patternId, status) {
  return Boolean(patternId && piece.exact && piece.cardId && piece.bootId && piece.projectId
    && matches(status, piece) && status.currentPatternId === patternId
    && (!status.currentLookId || status.currentLookId === patternId)
    && !status.streaming && !status.blackout && !status.safeMode
    && !['artnet', 'e131', 'external'].includes(status.lwOutput?.sourceClass || status.outputSourceClass));
}

const selected = (link, piece) => isCardTransportConnected(link) && !cardSwitchPending()
  && link.card?.id === piece.cardId && (link.validatedBootId || link.readiness?.bootId) === piece.bootId
  && normalizeCardHost(link.host) === normalizeCardHost(piece.host) && matches(link.readiness, piece);

// Older direct drawers can play installed looks even on a card without
// physical frame support. Never downgrade a pairing that requires exact writes.
const canYield = (link, piece) => selected(link, piece) && (piece.exact || (
  piece.exact === false && link.state === 'connected-direct' && link.expectedCard?.id === piece.cardId
  && readPersistedCardIdentity()?.id === piece.cardId && !cardRequiresExactWrites(piece.cardId)
));

// Only the editor of the exact piece may yield its preview. Other pieces in
// All continue independently. Do not turn a rejected stop into a pattern POST.
export async function withInstalledLook(piece, write, {
  getLink = getCardLinkState, director = getLightsDirector(), readStatus = readCardStatusEnvelope,
} = {}) {
  const link = getLink();
  const ours = piece.cardId && piece.bootId && piece.projectId && canYield(link, piece);
  const release = director.releaseEditorForLook(ours ? piece : { ...piece, projectId: '' });
  if (!ours) return write();
  const previous = pauses.get(piece.cardId);
  const pause = { projectId: piece.projectId };
  changePause(piece.cardId, pause);
  let keepPaused = false;
  try {
    if (release) {
      const stillFree = await release;
      // The stop itself could have straddled a restart, before the next poll.
      const status = await readStatus({ host: piece.host, transport: link.transport, timeoutMs: 1800 });
      const now = getLink();
      if (!stillFree() || pauses.get(piece.cardId) !== pause || !matches(status, piece)
        || !canYield(now, piece) || now.operationGeneration !== link.operationGeneration) {
        throw Object.assign(new Error('The card or its project changed. Check the connection and try again.'), { reason: 'preview-changed' });
      }
      // Stop releases our lease only. A different source may already be
      // playing. Neither a pattern command nor a resumed preview may cover it.
      const streaming = status.streaming === true || status.studioStream === true;
      const reportsStreaming = piece.reportsStreaming || piece.firmwareBuild >= 3500
        || [link.readiness, status].some(report => report.buildNumber >= 3500 || report.capabilities?.studioStreamPriority === 1);
      if (streaming || (reportsStreaming && status.streaming !== false)) {
        keepPaused = true;
        const message = streaming ? 'A live stream is driving this card. Stop it at its source, then try again.'
          : 'Studio could not confirm the preview stopped. Check the card again.';
        throw Object.assign(new Error(message), { reason: streaming ? 'stream-active' : 'preview-stop', requestSent: false });
      }
    }
    return await write();
  } catch (error) {
    if (!keepPaused && error?.reason !== 'installed-look-uncertain' && pauses.get(piece.cardId) === pause) changePause(piece.cardId, previous);
    throw error;
  }
}
