import { beginCardAction, finishCardAction, noteCardAction, layoutIssueFor } from './cardActionTrail.js';

// Snapshot only the target of this gesture. A later selection must not
// supply the identity for an earlier command, save or callback.
export function actionTarget(link) {
  const state = link?.readiness || link;
  return { cardId: link?.card?.id || state?.cardId, bootId: state?.bootId, projectId: state?.projectId,
    revision: state?.projectRevision, transport: link?.transport };
}

export function beginGroupLook(action) {
  return ['look', 'look-id'].includes(action?.kind) ? beginCardAction('group', { screen: 'group' }) : null;
}

export function finishGroupLook(id, results, pieces, current) {
  if (!id) return;
  if (!current) return finishCardAction(id, 'cancelled', { code: 'superseded' });
  const changed = results.filter(result => result.status === 'changed');
  if (changed.length !== pieces.length || !changed.length) {
    return finishCardAction(id, 'failed', { code: changed.length ? 'partial' : 'unconfirmed' });
  }
  finishCardAction(id, 'ok', { code: pieces.every(piece => piece.exact) ? 'all-verified' : 'command-accepted' });
}

export function beginEditorSave(link, screen, automatic) {
  return beginCardAction('save', { ...actionTarget(link), screen, code: automatic ? 'quiet-save' : 'manual-save' });
}

export function storedByCard(id, cardId, config, bootId, projectGeneration) {
  const receipt = { cardId, projectId: config.projectId || config.piece?.id, revision: config.projectRevision, bootId };
  noteCardAction(id, 'verified', receipt);
  return finishCardAction(id, 'ok', { ...receipt, code: 'stored', projectFingerprint: config.projectFingerprint, projectGeneration });
}

// A background read can establish which installation is open, but only
// the writer's own readback establishes whether it verified its copy.
export function manualLayoutIssue(link, projectId, installation, projectGeneration) {
  const status = link?.readiness;
  const expected = link?.expectedCard?.id || link?.expectedCard?.cardId;
  if (!installation?.verified || !status?.cardId || !status.bootId || !status.projectFingerprint || !projectId
    || (expected && expected !== status.cardId) || !Number.isSafeInteger(status.projectRevision) || status.projectRevision < 0
    || link.card?.id !== status.cardId || link.validatedBootId !== status.bootId || status.projectId !== projectId
    || installation.cardId !== status.cardId || installation.projectRevision !== status.projectRevision
    || installation.projectFingerprint !== status.projectFingerprint) return '';
  return layoutIssueFor(status, projectGeneration);
}

// Only an actual rendered frame from this press may settle its preview.
// The association is local to this page and goes nowhere on the wire.
const framePress = new WeakMap();
export const pressForFrame = pixels => framePress.get(pixels);

export function beginCompAction(link, projectId, patternId, previousSegments, separate) {
  return beginPreview(link, projectId, previousSegments, { patternId, separate });
}

// Composition names, grouping IDs and layer contents stay in this editor.
// Multiple patterns can make up a single choice, so it has no pattern ID.
export function beginCompositionSwitch(link, projectId, choice, previousSegments) {
  return beginPreview(link, projectId, previousSegments, { choice });
}

function beginPreview(link, projectId, previousSegments, { patternId, separate, choice }) {
  const target = { ...actionTarget(link), projectId, patternId, screen: 'pattern' };
  const id = beginCardAction(choice ? 'composition' : 'pattern', target);
  let pending = true;
  let timerAvailable = !separate && previousSegments != null;
  let source, selectedEdit;
  const finish = (outcome, code) => {
    if (!pending) return;
    pending = false;
    finishCardAction(id, outcome, { code });
  };
  const press = {
    finish,
    get awaitingFrame() { return pending && !source; },
    get awaitingReply() { return pending && Boolean(source); },
    selectedGroup: choice?.groupingId,
    takeTimer(status, edit) {
      if (!timerAvailable) {
        if (choice && selectedEdit !== edit) finish('cancelled', 'superseded');
        return null;
      }
      timerAvailable = false;
      const same = target.cardId && target.bootId && projectId && status?.cardId === target.cardId
        && status.bootId === target.bootId && status.projectId === projectId && status.projectRevision === target.revision;
      if (choice) {
        if (!same || !pending || !edit || edit.groupingId !== choice.groupingId || edit.columnId !== choice.columnId
          || choice.current?.() === false) {
          finish('cancelled', 'superseded');
          return null;
        }
        selectedEdit = edit;
      }
      return same ? id : null;
    },
    tag(pixels, segments, edit) {
      if (!pending || !pixels || segments === previousSegments) return;
      if (choice && (!selectedEdit || edit !== selectedEdit)) return;
      if (!source) {
        if (!segments?.length || (!choice && !segments.some(s => s.sourcePatternId === patternId))) return;
        source = segments;
        noteCardAction(id, 'preview', target);
      }
      if (segments === source) framePress.set(pixels, press);
    },
    accepted(token) {
      if (!pending || (choice && !source) || !target.cardId || !target.bootId || token.cardId !== target.cardId
        || token.bootId !== target.bootId || token.projectId !== projectId) return;
      if (separate) noteCardAction(id, 'reply', { ...target, code: 'frame-accepted' });
      finish('ok', separate ? 'preview-only' : 'frame-accepted');
    },
  };
  return press;
}
