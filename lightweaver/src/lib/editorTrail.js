import { beginCardAction, finishCardAction, noteCardAction } from './cardActionTrail.js';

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

export function storedByCard(id, cardId, config, bootId) {
  const receipt = { cardId, projectId: config.projectId || config.piece?.id, revision: config.projectRevision, bootId };
  noteCardAction(id, 'verified', receipt);
  return finishCardAction(id, 'ok', { ...receipt, code: 'stored' });
}

// Only an actual rendered frame from this press may settle its preview.
// The association is local to this page and goes nowhere on the wire.
const framePress = new WeakMap();
export const pressForFrame = pixels => framePress.get(pixels);

export function beginCompAction(link, projectId, patternId, previousSegments, separate) {
  const target = { ...actionTarget(link), projectId, patternId, screen: 'pattern' };
  const id = beginCardAction('pattern', target);
  let pending = true;
  let timerAvailable = !separate && previousSegments != null;
  let source;
  const finish = (outcome, code) => {
    if (!pending) return;
    pending = false;
    finishCardAction(id, outcome, { code });
  };
  const press = {
    finish,
    takeTimer(status) {
      if (!timerAvailable) return null;
      timerAvailable = false;
      return target.cardId && target.bootId && projectId && status?.cardId === target.cardId
        && status.bootId === target.bootId && status.projectId === projectId && status.projectRevision === target.revision ? id : null;
    },
    tag(pixels, segments) {
      if (!pending || !pixels || segments === previousSegments) return;
      if (!source) {
        if (!segments?.some(s => s.sourcePatternId === patternId)) return;
        source = segments;
        noteCardAction(id, 'preview', target);
      }
      if (segments === source) framePress.set(pixels, press);
    },
    accepted(token) {
      if (!pending || !target.cardId || !target.bootId || token.cardId !== target.cardId
        || token.bootId !== target.bootId || token.projectId !== projectId) return;
      if (separate) noteCardAction(id, 'reply', { ...target, code: 'frame-accepted' });
      finish('ok', separate ? 'preview-only' : 'frame-accepted');
    },
  };
  return press;
}
